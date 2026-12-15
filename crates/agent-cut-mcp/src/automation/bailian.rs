//! 百炼只接收合成文案、设计描述或明确授权的参考音频。音频走 SSE，避免跟随签名下载地址。
use std::{
    io::{BufRead, BufReader, Read},
    time::Duration,
};

use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::blocking::{Client, Response};
use serde_json::{json, Value};

use super::Result;

pub(super) const MODEL: &str = "qwen-audio-3.1-tts-flash";
pub(super) const DEFAULT_VOICE: &str = "longanhuan_v3.1";
pub(super) const SAMPLE_RATE: usize = 24_000;
const MAX_RESPONSE: u64 = 12 * 1024 * 1024;

pub(super) struct Bailian {
    endpoint: String,
    key: String,
}

impl Bailian {
    pub fn from_env() -> Result<Self> {
        let workspace = std::env::var("DASHSCOPE_WORKSPACE_ID").unwrap_or_default();
        let key = std::env::var("DASHSCOPE_API_KEY").unwrap_or_default();
        if workspace.is_empty()
            || workspace.len() > 63
            || workspace.starts_with('-')
            || workspace.ends_with('-')
            || !workspace
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err("请设置北京地域的 DASHSCOPE_WORKSPACE_ID".into());
        }
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("请通过服务进程环境设置 DASHSCOPE_API_KEY".into());
        }
        Ok(Self {
            endpoint: format!(
                "https://{workspace}.cn-beijing.maas.aliyuncs.com/api/v1/services/audio/tts"
            ),
            key,
        })
    }

    #[cfg(test)]
    pub fn mock(endpoint: String) -> Self {
        Self {
            endpoint,
            key: "mock-private-key".into(),
        }
    }

    pub fn connect(&self) -> Result<Session<'_>> {
        // 如宿主已配置密码库，沿用它；独立程序使用 ring。
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::ring::default_provider().install_default();
        }
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(90))
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .build()
            .map_err(|_| "无法初始化百炼客户端")?;
        Ok(Session {
            config: self,
            client,
        })
    }
}

pub(super) struct Session<'a> {
    config: &'a Bailian,
    client: Client,
}

impl Session<'_> {
    fn post(&self, path: &str, body: Value, sse: bool) -> Result<Response> {
        let mut req = self
            .client
            .post(format!("{}/{path}", self.config.endpoint))
            .bearer_auth(&self.config.key)
            .json(&body);
        if sse {
            req = req.header("X-DashScope-SSE", "enable");
        }
        let response = req
            .send()
            .map_err(|_| "百炼请求超时或连接失败，请先核对云端用量")?;
        let status = response.status();
        if !status.is_success() {
            // 云端错误正文可能包含用户文案、音频或凭据，不透传给 MCP 客户端。
            return Err(format!("百炼请求失败，HTTP {}", status.as_u16()));
        }
        Ok(response)
    }

    fn customize(&self, input: Value) -> Result<Value> {
        let response = self.post(
            "customization",
            json!({"model":"voice-enrollment", "input":input}),
            false,
        )?;
        let mut bytes = Vec::new();
        response
            .take(MAX_RESPONSE + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "无法读取音色响应")?;
        if bytes.len() as u64 > MAX_RESPONSE {
            return Err("音色响应过大".into());
        }
        let mut result: Value =
            serde_json::from_slice(&bytes).map_err(|_| "百炼音色响应格式错误")?;
        if !result["output"].is_object() {
            return Err("百炼未返回音色结果".into());
        }
        Ok(result["output"].take())
    }

    pub fn create(&self, prefix: &str, source: VoiceSource) -> Result<(String, Option<Vec<u8>>)> {
        let mut input = json!({"action":"create_voice", "target_model":MODEL, "prefix":prefix});
        match source {
            VoiceSource::Clone(wav) => {
                input["audio"] = json!(format!("data:audio/wav;base64,{}", STANDARD.encode(wav)));
            }
            VoiceSource::Design { prompt, preview } => {
                input["voice_prompt"] = json!(prompt);
                input["preview_text"] = json!(preview);
            }
        }
        let output = self.customize(input)?;
        let id = output["voice_id"]
            .as_str()
            .filter(|v| valid_voice(v))
            .ok_or("百炼未返回有效音色 ID")?;
        let preview = output
            .pointer("/preview_audio/data")
            .and_then(Value::as_str)
            .and_then(|s| STANDARD.decode(s).ok())
            .filter(|b| b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WAVE"));
        Ok((id.to_string(), preview))
    }

    pub fn voice_status(&self, voice: &str) -> Result<&'static str> {
        let output = self.customize(json!({"action":"query_voice", "voice_id":voice}))?;
        match output["status"].as_str() {
            Some("OK") => Ok("completed"),
            Some("DEPLOYING") => Ok("deploying"),
            Some("UNDEPLOYED") => Ok("rejected"),
            _ => Err("百炼音色状态未知".into()),
        }
    }

    pub fn speech(
        &self,
        text: &str,
        voice: &str,
        rate: f64,
        instruction: Option<&str>,
    ) -> Result<Vec<u8>> {
        let mut input = json!({"text":text, "voice":voice, "format":"pcm", "sample_rate":SAMPLE_RATE, "rate":rate});
        if let Some(instruction) = instruction {
            input["instruction"] = json!(instruction);
        }
        let response = self.post(
            "SpeechSynthesizer",
            json!({"model":MODEL, "input":input}),
            true,
        )?;
        read_speech(response)
    }
}

pub(super) enum VoiceSource {
    Clone(Vec<u8>),
    Design { prompt: String, preview: String },
}

pub(super) fn valid_voice(s: &str) -> bool {
    (1..=160).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

fn read_speech(reader: impl Read) -> Result<Vec<u8>> {
    let mut pcm = Vec::new();
    for line in BufReader::new(reader.take(MAX_RESPONSE)).lines() {
        let line = line.map_err(|_| "读取百炼音频失败")?;
        let Some(data) = line.strip_prefix("data:") else {
            continue;
        };
        let event: Value = serde_json::from_str(data.trim()).map_err(|_| "无法解析百炼音频事件")?;
        let out = &event["output"];
        if !out.is_object() || event.get("code").is_some_and(|v| !v.is_null() && v != "") {
            return Err("百炼合成失败，未收到完整音频".into());
        }
        if let Some(chunk) = out
            .pointer("/audio/data")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            STANDARD
                .decode_vec(chunk, &mut pcm)
                .map_err(|_| "百炼音频编码错误")?;
        }
        if out["finish_reason"] == "stop" {
            if pcm.len() < SAMPLE_RATE / 5 || pcm.len() % 2 != 0 {
                return Err("百炼音频太短或不完整".into());
            }
            return Ok(pcm);
        }
    }
    Err("百炼音频流中断或超过大小上限".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interrupted_stream_is_never_accepted_or_echoed() {
        let chunk = STANDARD.encode(vec![0; SAMPLE_RATE]);
        let event = format!("data: {{\"output\":{{\"audio\":{{\"data\":\"{chunk}\"}}}}}}\r\n\r\n");
        assert!(read_speech(event.as_bytes()).is_err());
        let error = read_speech(
            format!("{event}data: {{\"code\":\"bad\",\"message\":\"secret\"}}\n").as_bytes(),
        )
        .unwrap_err();
        assert!(!error.contains("secret"));
    }
}
