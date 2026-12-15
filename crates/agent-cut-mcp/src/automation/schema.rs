use crate::{object_schema, Tool};
use serde_json::json;

pub(crate) fn tools() -> Vec<Tool> {
    let id = json!({"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$","description":"唯一任务 ID。同 ID 相同参数复用结果，修改内容须换 ID。"});
    let background = json!({"type":"boolean","default":false,"description":"立即返回 running，通过 job_status 查询。"});
    let speech = json!({
        "job_id":id, "background":background,
        "script":{"type":"string","minLength":1,"maxLength":1200,"description":"旁白文案，按句末标点和换行自动切分，最多 32 段。"},
        "voice":{"type":"string","pattern":"^[a-zA-Z0-9_.-]{1,160}$","description":format!("百炼系统音色或 create_voice 返回的 voice_id。云端配音默认 {}，已有旁白时请省略。",super::bailian::DEFAULT_VOICE)},
        "rate":{"type":"number","minimum":0.5,"maximum":2,"description":"云端配音默认语速 1，已有旁白时请省略。"},
        "instruction":{"type":"string","minLength":1,"maxLength":200,"description":"音色支持的语气、情感或方言指令。"}
    });
    let library = json!({"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$","description":"index_media 建立的持久化场景索引 ID。"});
    let candidates = |mut fields: serde_json::Value, produce: bool| {
        let mut sources = vec![
            json!({"required":["media_dir"]}),
            json!({"required":["library_id"]}),
        ];
        fields["library_id"] = library.clone();
        fields["style"] = json!({"type":"string","enum":["balanced","documentary","fast"],"description":"素材库导演风格，默认 balanced。影响重复镜头、连贯性和转场。"});
        fields["min_score"] = json!({"type":"number","minimum":-1,"maximum":1,"description":"素材库最低余弦相似度，默认 0.06。低分时返回缺口并停止成片。"});
        if produce {
            fields["media_dir"] = json!({"type":"string","minLength":1,"description":"media/ 下的子目录，递归增量建库并自动编排。与 library_id 二选一。"});
        } else {
            fields["media"] = json!({"type":"array","minItems":1,"maxItems":32,"items":{"type":"string","minLength":1},"description":"media/ 内的候选图片与视频相对路径。与 media_dir、library_id 三选一。"});
            fields["media_dir"] = json!({"type":"string","minLength":1,"description":"media/ 下的候选素材子目录，读取该层的 1 至 32 份图片和视频。"});
            sources.push(json!({"required":["media"]}));
        }
        let mut schema = object_schema(fields, &["job_id", "script"]);
        schema["oneOf"] = json!(sources);
        if !produce {
            schema["anyOf"] = json!([
                {"required":["library_id"]},
                {"not":{"anyOf":[{"required":["style"]},{"required":["min_score"]}]}}
            ]);
        }
        schema
    };
    let mut video = speech.clone();
    video["match_mode"] = json!({"type":"string","enum":["auto","semantic","ordered"],"default":"auto","description":"auto 在装有模型时自动按文案选镜。semantic 要求本地 AI 选镜，ordered 使用原顺序。"});
    video["narration"] = json!({"type":"string","description":"可选，media/ 下已有的旁白音频，使用时完全离线，不能同时传 voice、rate 或 instruction。"});
    video["narration_job_id"] = json!({"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$","description":"复用原任务旁白及时间点，script 与原任务一致，不可再传 narration、voice、rate 或 instruction。"});
    video["aspect"] = json!({"type":"string","enum":["9:16","16:9"],"default":"9:16"});
    video["bgm"] = json!({"type":"string","description":"可选，media/ 下的配乐相对路径。"});
    video["transition_ms"] = json!({"type":"integer","minimum":0,"maximum":1000,"description":"溶解时长上限，0 为硬切。默认 balanced 300、documentary 500、fast 80 毫秒。"});
    let mut produce = video.clone();
    produce.as_object_mut().unwrap().remove("match_mode");
    vec![
        Tool {
            name: "create_voice",
            description: "在百炼创建可复用的音色。设计传 prompt，复刻仅限本人或已获授权的录音，传 sample 和 authorized=true。可能计费。状态 deploying 时通过 job_status 等待 completed。",
            input_schema: object_schema(json!({
                "job_id":id, "background":background,
                "prefix":{"type":"string","pattern":"^[a-zA-Z0-9]{1,10}$"},
                "sample":{"type":"string","description":"voices/ 内的授权录音相对路径，5 到 60 秒，仅复刻时上传。"},
                "authorized":{"type":"boolean","const":true,"description":"平台已核实说话人授权复刻并同意上传至百炼。"},
                "prompt":{"type":"string","minLength":1,"maxLength":500,"description":"描述目标声音的音质、语气、风格。"},
                "preview_text":{"type":"string","minLength":15,"maxLength":200,"description":"设计音色试听文案。"}
            }), &["job_id","prefix"]),
        },
        Tool {
            name:"synthesize_speech",
            description:"通过百炼合成旁白并按逐句音频时长生成 WAV 和 SRT。会发送文案，可能计费。",
            input_schema:object_schema(speech.clone(), &["job_id","script"]),
        },
        Tool {
            name:"compose_video",
            description:"一键成片。可从候选素材中按文案语义选择画面和视频片段，按旁白时长自动剪辑、添加字幕、溶解与可选配乐，直接导出 MP4、工程、WAV 和 SRT。未传 narration 或 narration_job_id 时发送文案至百炼配音，可能计费。",
            input_schema:candidates(video,false),
        },
        Tool {
            name:"match_media",
            description:"用本地视觉模型逐句匹配候选图片和视频，返回选中素材、命中时刻、余弦相似度和备选。不合成旁白、不渲染、不上传。",
            input_schema:candidates(json!({"job_id":id,"background":background,"script":speech["script"]}),false),
        },
        Tool {
            name:"index_media",
            description:"递归扫描指定素材目录，检测镜头切点与画面质量，增量更新本机素材库，不配音或上传。每次传入完整目录集合。library_id 不能以 auto- 开头。",
            input_schema:object_schema(json!({
                "job_id":id,"background":background,"library_id":library,
                "media_dirs":{"type":"array","items":{"type":"string","minLength":1},"minItems":1,"maxItems":64},
                "rebuild":{"type":"boolean","default":false,"description":"忽略旧快照，重新分析所有素材。"}
            }), &["job_id","library_id","media_dirs"]),
        },
        Tool {
            name:"produce_video",
            description:"本地自动导演。传 media_dir 递归更新素材库或传 library_id 复用已有索引，按整篇文案规划镜头和节奏，素材不足时在配音前停止。未传已有旁白时会向百炼发送文案，可能计费。",
            input_schema:candidates(produce,true),
        },
        Tool {
            name:"job_status",
            description:"按 job_id 查询任务进度和产物，创建音色处于部署中时向百炼查询状态，不重复创建或合成。",
            input_schema:object_schema(json!({"job_id":id}), &["job_id"]),
        },
    ]
}
