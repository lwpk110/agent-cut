//! 恢复副本独立于用户的工程文件，恢复后首次保存仍须选择位置。
use crate::project::{allow_media, atomic_write, parse_draft};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct Recovery(Mutex<Session>);

#[derive(Default)]
struct Session {
    last: Option<String>,
    closing: bool,
}

#[derive(Serialize, Deserialize)]
struct Copy {
    draft: String,
    media: Vec<PathBuf>,
}

fn location(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("autosave-v1.draft"))
}

fn read(path: &Path) -> Result<Option<Copy>, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| "恢复文件损坏，已保留原文件".to_owned()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn replace(path: &Path, previous: Option<&str>, copy: Option<&Copy>) -> Result<(), String> {
    let current = read(path)?;
    if current.as_ref().map(|c| c.draft.as_str()) != previous {
        return Err("恢复副本已在其他窗口更新，请先手动保存".into());
    }
    if let Some(copy) = copy {
        std::fs::create_dir_all(path.parent().ok_or("找不到恢复目录")?)
            .map_err(|e| e.to_string())?;
        atomic_write(
            path,
            &serde_json::to_string(copy).map_err(|e| e.to_string())?,
        )
    } else if current.is_some() {
        std::fs::remove_file(path).map_err(|e| e.to_string())
    } else {
        Ok(())
    }
}

#[tauri::command]
pub fn read_recovery(
    app: AppHandle,
    state: tauri::State<'_, Recovery>,
) -> Result<Option<String>, String> {
    let mut session = state.0.lock().map_err(|_| "恢复目录不可用")?;
    session.last = read(&location(&app)?)?.map(|copy| copy.draft);
    Ok(session.last.clone())
}

#[tauri::command]
pub async fn write_recovery(app: AppHandle, draft: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Recovery>();
        let mut session = state.0.lock().map_err(|_| "恢复目录不可用")?;
        if session.closing {
            return Ok(());
        }
        let copy = if let Some(draft) = draft {
            let data: serde_json::Value =
                serde_json::from_str(&draft).map_err(|e| e.to_string())?;
            let project = parse_draft(data["json"].as_str().ok_or("缺少工程内容")?)?;
            // 只记录此前经打开或导入授权的单个媒体文件，恢复内容不能申请任意新路径。
            let scope = app.asset_protocol_scope();
            let media = project
                .clips
                .iter()
                .map(|c| &c.src)
                .chain(project.bgm.iter().map(|b| &b.src))
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter()
                .filter_map(|s| Path::new(s).canonicalize().ok())
                .filter(|p| scope.is_allowed(p))
                .collect();
            Some(Copy { draft, media })
        } else {
            None
        };
        replace(&location(&app)?, session.last.as_deref(), copy.as_ref())?;
        session.last = copy.map(|c| c.draft);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn restore_media(app: AppHandle, state: tauri::State<'_, Recovery>) -> Result<(), String> {
    let session = state.0.lock().map_err(|_| "恢复目录不可用")?;
    let copy = read(&location(&app)?)?.ok_or("恢复副本不存在")?;
    if Some(&copy.draft) != session.last.as_ref() {
        return Err("恢复副本已经改变，请重新启动编辑器".into());
    }
    for path in copy.media {
        if path.canonicalize().is_ok_and(|p| p == path) {
            allow_media(&app, &path)?;
        }
    }
    Ok(())
}

// 用户确认放弃后，阻止仍在队列里的旧请求重新写出副本。
pub fn discard_on_close(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Recovery>();
    let mut session = state.0.lock().map_err(|_| "恢复目录不可用")?;
    session.closing = true;
    if session.last.is_some() {
        replace(&location(app)?, session.last.as_deref(), None)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolated_copy_preserves_original_and_rejects_stale_writes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("data/autosave-v1.draft");
        let project = dir.path().join("手工.json");
        std::fs::write(&project, "原文件").unwrap();
        let mut copy = Copy {
            draft: "编辑一".into(),
            media: vec!["/movie.mp4".into()],
        };
        replace(&path, None, Some(&copy)).unwrap();
        copy.draft = "编辑二".into();
        replace(&path, Some("编辑一"), Some(&copy)).unwrap();
        assert!(replace(&path, Some("编辑一"), None).is_err());
        let loaded = read(&path).unwrap().unwrap();
        assert_eq!(loaded.draft, "编辑二");
        assert_eq!(loaded.media, copy.media);
        replace(&path, Some("编辑二"), None).unwrap();
        assert!(read(&path).unwrap().is_none());
        assert_eq!(std::fs::read_to_string(project).unwrap(), "原文件");
        std::fs::write(&path, "{").unwrap();
        assert!(replace(&path, None, Some(&copy)).is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "{");
    }
}
