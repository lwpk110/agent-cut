//! 平台模式只提供受工作目录约束的任务，不暴露交互模式的任意路径操作。
mod bailian;
mod compose;
mod director;
mod library;
mod scenes;
mod schema;
mod vision;

use bailian::{Bailian, VoiceSource, MODEL};
use fs4::{FileExt, TryLockError};
use ring::digest::{digest, SHA256};
pub(crate) use schema::tools;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::{
    env,
    fs::{self, File},
    io::Write,
    path::{Component, Path, PathBuf},
    sync::Arc,
};
use tokio::sync::Semaphore;

type Result<T> = std::result::Result<T, String>;

pub(crate) struct Automation {
    root: PathBuf,
    cloud: Option<Bailian>,
    vision: Option<PathBuf>,
    slots: Arc<Semaphore>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateVoice {
    prefix: String,
    sample: Option<String>,
    authorized: Option<bool>,
    prompt: Option<String>,
    preview_text: Option<String>,
}

struct Job {
    dir: PathBuf,
    // 整个执行期持锁，进程意外退出后由操作系统释放，便于区分运行和中断。
    lock: Option<File>,
    id: String,
    tool: String,
}

impl Drop for Job {
    fn drop(&mut self) {
        // 并发启动 FFmpeg 时，子进程在 exec 前可能暂时持有同一个文件描述。
        // 主动解锁，让任务返回后立刻重查也能读到已经写好的状态。
        if let Some(lock) = &self.lock {
            let _ = FileExt::unlock(lock);
        }
    }
}

impl Job {
    fn save(&self, value: &Value) -> Result<()> {
        let mut file =
            tempfile::NamedTempFile::new_in(&self.dir).map_err(|_| "无法创建任务记录")?;
        file.write_all(value.to_string().as_bytes())
            .map_err(|_| "无法写入任务记录")?;
        file.persist(self.dir.join("status.json"))
            .map_err(|_| "无法保存任务记录")?;
        Ok(())
    }

    fn progress(&self, progress: Value) -> Result<()> {
        let mut report = self.report("running");
        report["progress"] = progress;
        self.save(&report)
    }

    fn report(&self, status: &str) -> Value {
        json!({"job_id":self.id, "tool":self.tool, "ok":true, "status":status})
    }
}

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn ensure_dir(dir: &Path) -> Result<()> {
    if !dir.exists() {
        fs::create_dir_all(dir).map_err(|_| "无法创建工作目录")?;
    }
    if !dir.is_dir() || dir.is_symlink() {
        return Err("工作目录必须是实际目录".into());
    }
    Ok(())
}

impl Automation {
    pub fn from_env(cloud: bool) -> Result<Self> {
        let root = env::var_os("AGENT_CUT_WORKDIR")
            .filter(|p| !p.is_empty())
            .ok_or("请设置 AGENT_CUT_WORKDIR")?;
        let mut automation =
            Self::new(Path::new(&root), cloud.then(Bailian::from_env).transpose()?)?;
        automation.vision = vision::installation();
        Ok(automation)
    }

    fn new(root: &Path, cloud: Option<Bailian>) -> Result<Self> {
        let root = root
            .canonicalize()
            .map_err(|_| "AGENT_CUT_WORKDIR 必须指向已有目录")?;
        if root.to_str().is_none() || root.parent().is_none() || !root.is_dir() {
            return Err("请选择独立的 UTF-8 工作目录".into());
        }
        for name in ["media", "voices", "jobs"] {
            ensure_dir(&root.join(name))?;
        }
        Ok(Self {
            root,
            cloud,
            vision: None,
            slots: Arc::new(Semaphore::new(2)),
        })
    }

    fn input(&self, folder: &str, src: &str) -> Result<PathBuf> {
        let path = self.resolve_input(folder, src)?;
        if !path.is_file() {
            return Err("输入路径必须是普通文件".into());
        }
        Ok(path)
    }

    fn resolve_input(&self, folder: &str, src: &str) -> Result<PathBuf> {
        let base = self.root.join(folder);
        let p = Path::new(src);
        if !p.components().all(|c| matches!(c, Component::Normal(_)))
            || src.contains([':', '\\', '\0'])
        {
            return Err("只允许工作区内的相对路径".into());
        }
        let path = base
            .join(p)
            .canonicalize()
            .map_err(|_| format!("{folder} 内缺少指定的输入文件"))?;
        if !path.starts_with(&base) || path.to_str().is_none() {
            return Err("输入文件不在允许的目录内".into());
        }
        Ok(path)
    }

    fn cloud(&self) -> Result<&Bailian> {
        self.cloud
            .as_ref()
            .ok_or_else(|| "服务端未启用 --bailian，无法使用云端音色或配音".into())
    }

    fn create_voice(&self, job: &Job, args: Value) -> Result<Value> {
        let params: CreateVoice =
            serde_json::from_value(args).map_err(|_| "请检查 create_voice 参数")?;
        if !(1..=10).contains(&params.prefix.len())
            || !params.prefix.bytes().all(|b| b.is_ascii_alphanumeric())
        {
            return Err("prefix 只允许 1 到 10 位英文字母或数字".into());
        }
        let source = match (
            params.sample,
            params.prompt,
            params.preview_text,
            params.authorized,
        ) {
            (Some(src), None, None, Some(true)) => {
                let file = self.input("voices", &src)?;
                VoiceSource::Clone(compose::sample(&file)?)
            }
            (Some(_), _, _, _) => {
                return Err(
                    "仅限本人或已获授权的样音，复刻需 authorized=true 且不能混用设计参数".into(),
                )
            }
            (None, Some(prompt), preview, None)
                if (1..=500).contains(&prompt.trim().chars().count()) =>
            {
                let preview = preview
                    .unwrap_or_else(|| "你好，欢迎收听今天的故事，让我们一起出发吧。".into());
                if !(15..=200).contains(&preview.trim().chars().count()) {
                    return Err("preview_text 须为 15 到 200 字".into());
                }
                VoiceSource::Design {
                    prompt: prompt.trim().into(),
                    preview: preview.trim().into(),
                }
            }
            _ => return Err("设计音色请提供 1 到 500 字 prompt，复刻请提供授权样音".into()),
        };
        let session = self.cloud()?.connect()?;
        let (id, preview) = session.create(&params.prefix, source)?;
        let mut report = job.report("deploying");
        report["voice_id"] = json!(id);
        report["model"] = json!(MODEL);
        // 云端创建可能扣费，先持久化 ID。状态查询出错时可继续查询原音色。
        job.save(&report)?;
        if let Some(wav) = preview {
            let path = job.dir.join("preview.wav");
            if fs::write(&path, wav).is_ok() {
                report["preview"] = json!(path);
            }
        }
        if let Ok(status) = session.voice_status(&id) {
            report["status"] = json!(status);
            report["ok"] = json!(status != "rejected");
        }
        Ok(report)
    }

    pub async fn call(
        self: Arc<Self>,
        tool: String,
        mut args: Map<String, Value>,
    ) -> Result<Value> {
        let id = match args.remove("job_id") {
            Some(Value::String(id)) if valid_id(&id) => id,
            _ => return Err("job_id 仅允许 1 到 64 位英文字母、数字、下划线和连字符".into()),
        };
        let status_only = tool == "job_status";
        if status_only && !args.is_empty() {
            return Err("job_status 只接受 job_id".into());
        }
        let background = match args.remove("background") {
            None => false,
            Some(Value::Bool(b)) => b,
            _ => return Err("background 必须是布尔值".into()),
        };
        let (tx, rx) = tokio::sync::oneshot::channel();
        let handle =
            tokio::task::spawn_blocking(move || self.run(tool, id, Value::Object(args), tx));
        if background {
            if let Ok(ack) = rx.await {
                return Ok(ack);
            }
        }
        handle
            .await
            .map_err(|_| "任务进程异常，请通过 job_status 核对结果")?
    }

    fn run(
        &self,
        tool: String,
        id: String,
        mut args: Value,
        ack: tokio::sync::oneshot::Sender<Value>,
    ) -> Result<Value> {
        let jobs = self.root.join("jobs");
        ensure_dir(&jobs)?;
        let dir = jobs.join(&id);
        let query = tool == "job_status";
        if query && !dir.exists() {
            return Err("未找到任务".into());
        }
        ensure_dir(&dir)?;
        let lock_path = dir.join("job.lock");
        if lock_path.is_symlink() {
            return Err("任务锁路径无效".into());
        }
        let lock = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(lock_path)
            .map_err(|_| "无法打开任务锁")?;
        let running = match FileExt::try_lock(&lock) {
            Ok(()) => false,
            Err(TryLockError::WouldBlock) => true,
            Err(_) => return Err("工作区不支持任务锁".into()),
        };
        let job = Job {
            dir,
            lock: (!running).then_some(lock),
            id,
            tool,
        };
        let status_path = job.dir.join("status.json");
        let signature_path = job.dir.join("request.sha256");
        // 固定键顺序，平台调整 JSON 属性顺序或切换等待方式不应再次调用计费接口。
        args.sort_all_objects();
        let signature = digest(&SHA256, json!([job.tool, args]).to_string().as_bytes());
        if signature_path.is_symlink() || status_path.is_symlink() {
            return Err("任务记录路径无效".into());
        }
        if signature_path.exists() {
            let previous = fs::read(&signature_path).map_err(|_| "无法读取任务指纹")?;
            if !query && previous != signature.as_ref() {
                return Err("该 job_id 已用于其他参数，请另选 ID".into());
            }
            if running {
                if let Some(progress) = fs::read(&status_path)
                    .ok()
                    .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
                    .filter(|value| value["status"] == "running")
                {
                    return Ok(progress);
                }
                return Ok(json!({"ok":true,"job_id":job.id,"status":"running"}));
            }
            let Some(mut report) = fs::read(status_path)
                .ok()
                .and_then(|data| serde_json::from_slice::<Value>(&data).ok())
                .filter(|value| value["status"] != "running")
            else {
                return Ok(
                    json!({"ok":false, "job_id":job.id, "status":"interrupted","errors":["任务中断，请核对云端用量和本地文件"]}),
                );
            };
            if report["status"] == "completed"
                && ["audio", "video", "timeline", "subtitles", "match_report"]
                    .iter()
                    .filter_map(|key| report[*key].as_str())
                    .chain(report["index"]["report"].as_str())
                    .any(|p| !Path::new(p).is_file())
            {
                return Ok(
                    json!({"ok":false, "job_id":job.id, "status":"missing","errors":["任务产物已移动或删除，不自动重新计费"]}),
                );
            }
            if report["status"] == "deploying" && query {
                let voice = report["voice_id"].as_str().ok_or("任务缺少音色 ID")?;
                let status = self.cloud()?.connect()?.voice_status(voice)?;
                report["status"] = json!(status);
                report["ok"] = json!(status != "rejected");
                job.save(&report)?;
            }
            return Ok(report);
        }
        if query || running || status_path.exists() {
            return Err("任务尚未就绪或记录不完整".into());
        }
        if fs::read_dir(&job.dir)
            .map_err(|_| "无法检查任务目录")?
            .any(|e| !e.is_ok_and(|entry| entry.file_name() == "job.lock"))
        {
            return Err("任务目录已有其他文件，请换用新的 job_id".into());
        }
        let _slot = self
            .slots
            .clone()
            .try_acquire_owned()
            .map_err(|_| "当前任务已满，请稍后用相同 job_id 重试")?;
        fs::write(signature_path, signature.as_ref()).map_err(|_| "无法写入任务指纹")?;
        let _ = ack.send(job.report("running"));
        let result = match job.tool.as_str() {
            "index_media" => self.index_media(&job, args),
            "create_voice" => self.create_voice(&job, args),
            "match_media" | "compose_video" | "produce_video" | "synthesize_speech" => {
                self.compose(&job, args)
            }
            _ => Err("未识别的工具".into()),
        };
        let report = result.unwrap_or_else(|error| json!({"ok":false, "job_id":job.id, "tool":job.tool, "status":"failed", "errors":[error]}));
        job.save(&report)?;
        Ok(report)
    }
}

#[cfg(test)]
mod tests;
