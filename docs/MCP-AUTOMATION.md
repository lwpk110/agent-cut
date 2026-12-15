# 百炼配音、本地语义选镜与 MCP 自动剪辑

平台通过本机 stdio 启动一个常驻进程，向共享目录写入素材。日常调用一次 `produce_video` 即可完成场景切分、按整篇文案选镜、配音、按时长剪辑、字幕、溶解、配乐混音和 MP4 导出。需要专属音色时，先创建一次音色并将返回的 `voice_id` 存在平台的讲述人配置里。全程不需要打开桌面编辑器。

## 1. 配置进程

在项目根目录构建。运行主机需提供 `ffmpeg` 和 `ffprobe`，FFmpeg 需支持 libx264、AAC、libass、xfade、scdet、metadata 和 tpad。为中文渲染安装 Noto Sans CJK SC 字体。

```sh
cargo build -p agent-cut-mcp --release --locked
mkdir -p "$HOME/agent-cut-data"/{media,voices,jobs}
export AGENT_CUT_WORKDIR="$HOME/agent-cut-data"
```

### 安装本地视觉模型

在服务账户下用 Python 3.11 或更高版本执行一次安装脚本，下方示例在 Python 3.11 下验证过。需要能创建 venv，并能访问 PyPI 和 Hugging Face。脚本创建独立虚拟环境，安装 CPU 推理依赖，下载约 412 MB 的模型和分词器，核对 SHA-256，测试两个模型均能初始化后才写入就绪标记。安装完成后重启 MCP。

```sh
python3 scripts/install-vision.py
```

默认安装在 `~/.local/share/agent-cut/vision-siglip2`。需要切换目录时，请在安装脚本和服务进程中设置相同的 `AGENT_CUT_VISION_DIR` 绝对路径。使用受信任的本机目录，由服务管理员管理，避免放入可被素材上传方改写的目录。模型使用 [SigLIP 2](https://huggingface.co/google/siglip2-base-patch16-224) 的 [ONNX 量化版](https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/tree/dedd1e35000301332db9d8d769b3c0f9d5af72ad)，模型仓库标注 Apache-2.0。运行时仅通过本机 FFmpeg 和 ONNX Runtime 处理，选镜无需 API Key。

### 启动服务

以下是平台支持 `mcpServers` 配置时的示例。请把命令路径改成构建产物的绝对路径，使用平台的环境变量或密钥管理功能向子进程注入配置。

```json
{
  "mcpServers": {
    "agent-cut": {
      "command": "/opt/agent-cut/target/release/agent-cut-mcp",
      "args": ["--automation", "--bailian"]
    }
  }
}
```

| 变量 | 来源及用途 |
| --- | --- |
| `AGENT_CUT_WORKDIR` | 已存在的独立本机目录或挂载目录。运行账户须有读写权限。 |
| `DASHSCOPE_WORKSPACE_ID` | 百炼华北 2 北京地域的业务空间 ID。只填 ID，无需域名。 |
| `DASHSCOPE_API_KEY` | 同一地域、可调用目标模型的 API Key。仅注入服务进程环境。 |

- 只传 `--automation` 可完全离线运行，不需要百炼的两个变量。此时 `produce_video` 和 `compose_video` 需要 `narration` 或 `narration_job_id`，请求云端的操作会失败。
- 追加 `--bailian` 后允许将文案、语气指令、音色参数或授权复刻样音发给百炼，可能产生费用。画面、配乐和成片留在本地。密钥不要写入 MCP 参数、工程、聊天或仓库。
- 不传启动参数时保留[交互模式](MCP.md)，只开放八个离线工具，`render` 仍需展示计划和明确确认。平台模式只开放七个工具，在启动时预先授权在 `jobs/` 内渲染。
- 每个受信任的平台或租户使用独立目录与进程。`media/` 存放已准备好的图片、视频、配乐和录音，`voices/` 仅放有复刻授权的样音。素材传相对路径，子目录统一用 `/` 分隔。`jobs/`、`.scene-libraries/` 和 `.vision-cache-v1/` 由服务管理，需支持文件锁和原子重命名。平台应在素材复制完成后才提交，处理时勿替换文件，不接受来自不可信来源的任意文件。

## 2. 日常一键成片

下面是 MCP `tools/call` 的 `params`。平台使用 SDK 时直接传工具名和 `arguments`。省略 `voice` 时使用系统音色 `longanhuan_v3.1`，也可替换为已就绪的 `voice_id`。

```json
{
  "name": "produce_video",
  "arguments": {
    "job_id": "travel-042-v1",
    "script": "晨雾散去，白帆驶出山谷。风把小船送到了灯塔旁。",
    "media_dir": "travel",
    "style": "documentary",
    "min_score": 0.06,
    "voice": "longanhuan_v3.1",
    "rate": 1.0,
    "aspect": "9:16",
    "bgm": "music/piano.mp3",
    "background": true
  }
}
```

传 `background=true` 后收到 `running` 表示已接收，平台每隔 1 到 3 秒调用 `job_status`。保持 stdio 子进程存活。省略 `background` 时通常直接等待处理结果，长视频建议后台模式。

```json
{"name":"job_status","arguments":{"job_id":"travel-042-v1"}}
```

读取 `result.structuredContent`，同时检查协议层的 `error` 和工具层的 `isError`。成功时返回 `status=completed`、`duration_ms`、`segments`、`shots`、`width`、`height` 和以下服务端绝对路径。平台可直接从工作目录取文件。工程引用本机绝对路径，重开工程时需保留对应素材。

| 返回字段 | 文件 |
| --- | --- |
| `video` | `jobs/<job_id>/video.mp4`，H.264 与 AAC，已烧录字幕 |
| `timeline` | `jobs/<job_id>/timeline.json`，可在 agent-cut 中打开 |
| `audio` | `jobs/<job_id>/narration.wav`，24 kHz 单声道旁白 |
| `subtitles` | `jobs/<job_id>/subtitles.srt`，可单独交付 |
| `match_report` | 语义模式额外返回 `jobs/<job_id>/matches.json`，含逐句画面、备选和采样信息 |
| `index.report` | 自动刷新目录时返回 `jobs/<job_id>/index.json`，含逐文件切点、采样区间与筛选计数 |

### 选择入库方式

| 需求 | 平台调用 |
| --- | --- |
| 每次处理一个素材子目录 | `produce_video` 传 `media_dir`，自动递归刷新并成片。返回以 `auto-` 开头的 `library_id`，按相同目录再次生产会增量更新。 |
| 多个目录共用一个素材池 | 先用 `index_media` 传 `media_dirs` 和自定义 `library_id`，之后传 `library_id` 给 `produce_video` 或 `compose_video`。 |
| 只需要预检 | `match_media` 传 `library_id`、`script` 和可选的 `style`、`min_score`，不配音、不渲染。 |
| 按指定顺序剪辑 | `compose_video` 传 `media` 和 `match_mode=ordered`，可省略视觉模型。 |

`produce_video` 必须在 `media_dir` 和 `library_id` 中选一个，自动做语义匹配，不接收 `media` 或 `match_mode`。`match_media` 与 `compose_video` 可在 `library_id`、`media_dir` 和 `media` 中选一个，只有传 `library_id` 时才启用下列场景库规则。库模式必须安装模型，不支持 `ordered`。

**建立命名库**。`media_dirs` 是 `media/` 下 1 到 64 个子目录的完整集合。以下请求会读取 `media/travel/` 与 `media/archive/coast/` 中的多层文件。

```json
{
  "name": "index_media",
  "arguments": {
    "job_id": "travel-scan-01",
    "library_id": "travel",
    "media_dirs": ["travel", "archive/coast"],
    "background": true
  }
}
```

- `library_id` 使用 1 到 64 位英文字母、数字、下划线或连字符，自定义名称不能以 `auto-` 开头。每次更新使用新 `job_id`，目录参数仍须包含所有希望保留的根目录。漏掉的目录会从新快照移除。索引操作不会删除原文件。
- 支持 JPG、PNG、WebP、MP4、MOV、MKV、WebM。递归时跳过符号链接、音频及其他类型。重叠目录按路径去重，同内容副本只分析一次。每个库最多 10,000 个画面文件，最多保存 50,000 个采样，每个视频最多 4,096 个采样区间。超限需拆库或拆片。
- 首次入库用 FFmpeg 检测硬切，给每个区间取代表帧，长镜头约每 6 秒补采样。按亮度、清晰度和画面指纹过滤黑场、严重模糊和重复画面。快速运动、闪光、渐变或有意虚化的画面可能误判。同一场景可有多个采样点。
- `index` 返回 `files`、`unique_files`、`analyzed`、`reused`、`removed`、`cuts`、`candidates`、`filtered` 和 `report`。新增分析和复用按去重后的内容统计，移除按旧路径统计。`filtered` 的 `dark`、`blurred`、`repeated` 统计采样，`duplicate_files` 统计文件。空目录可以清空库，此时 `candidates=0`。
- 快照位于 `.scene-libraries/<library_id>.json`，含相对路径、文件元信息、SHA-256、模型版本和画面向量。先比对大小和修改时间，Unix 还比对状态变更时间，再对变更项计算摘要。相同内容可复用。`"rebuild":true` 会忽略旧快照，底层仍可命中像素缓存。显式库损坏或版本不兼容时用此方式重建，自动库在下次按目录生产时重新生成。
- 同一库只允许一个写入者。扫描、解码或推理出错时保留原快照，成功后原子替换。按 `library_id` 检索只复核文件元信息，失效文件会跳过并计入 `stale_files`，新增和替换内容须重新入库。共享目录须支持可靠的文件锁和原子重命名。停服后可删除快照和像素缓存，再用新任务重建。将索引、任务报告和原素材按同等权限管理。

**预检与成片**。等待入库任务 `completed` 后即可提交。已有旁白可完全离线处理。

```json
{"name":"match_media","arguments":{"job_id":"travel-preview","library_id":"travel","script":"晨雾散去，白帆驶出山谷。风把小船送到了灯塔旁。","style":"documentary","min_score":0.06}}
```

```json
{"name":"produce_video","arguments":{"job_id":"travel-local","library_id":"travel","script":"晨雾散去，白帆驶出山谷。风把小船送到了灯塔旁。","style":"documentary","min_score":0.06,"narration":"voice.wav","aspect":"16:9","background":true}}
```

### 整篇选镜与缺口处理

本地 SigLIP 2 编码每句文案，规划器按逐句分数筛出至多 16 个不同场景，结合全文主题、相邻句和重复代价，在每步保留至多 32 种编排方案。保留原文与句序，不自动改写或联网补素材。`style` 控制连续镜头的取舍和默认转场上限。

| `style` | 编排偏好 | 默认溶解 |
| --- | --- | --- |
| `balanced` | 兼顾相关性与多样性 | 300 毫秒 |
| `documentary` | 允许更长的连续画面，偏好同一视频中顺序推进的镜头 | 500 毫秒 |
| `fast` | 更积极地更换相似画面 | 80 毫秒 |

- `min_score` 是每句原始余弦相似度下限，范围 -1 到 1，默认 0.06。分数无法换算成命中概率，需用业务文案校准。抽象句仍可能误选。`director` 返回 `style`、`min_score`、`candidates`、`stale_files`、`ready`、`gaps`。`gaps` 内为从 0 开始的句子序号。
- `match_media` 预检完成可能出现 `status=completed` 且 `director.ready=false`。缺口行的 `media` 为 `null`，`reason` 是 `below_min_score` 或 `no_usable_scene`。`produce_video` 和库模式 `compose_video` 此时返回 `status=failed`、`ok=false`，保留 `matches.json`，不会发起配音或渲染。平台可根据缺口补充素材、更新库再用新任务重试。
- `matches` 每行包含 `segment`、`text`、`media`，命中时含 `sample_ms`、`scene_start_ms`、`scene_end_ms`、`score`、`context_score` 与 `reason`。视频区间左闭右开，图片区间为空。`best_match` 为本句最高分，`story_plan` 表示结合上下文、风格与重复代价后改选。`alternatives` 可列出两个备选，包括门槛以下的候选。库模式的 `sampled_frames` 和 `cached_frames` 均按本次从快照读出的有效候选统计，新入库的计算量见 `index`。
- 成片报告追加 `clip_id`、`in_point_ms`、`timeline_start_ms`、`duration_ms` 和 `transition_ms`。时长包含与下一镜头的溶解重叠。连续句命中同一采样点时共用镜头。若场景不足以覆盖旁白、转场和尾帧余量，服务生成 `scene-N.mp4`，仅延展选中场景的最后一帧，标记 `extended=true`。此时 `source_in_point_ms` 指向原片，工程的 `in_point_ms` 指向延展副本。

### 兼容原有的直接选材方式

下列规则只适用于 `match_media` 或 `compose_video` 直接传 `media_dir` 或 `media`。`"media_dir":"travel"` 会将 `$AGENT_CUT_WORKDIR/media/travel/` 下的图片和视频按文件名排列为候选，跳过子目录、软链接、音频和其他类型。也可以传 `"media":["travel/tower.webp","travel/lake.mp4"]` 指定候选范围。每次 1 到 32 份，支持 JPG、PNG、WebP、MP4、MOV、MKV、WebM。超过上限会明确报错，候选须可解码。

| `compose_video.match_mode` | 行为 |
| --- | --- |
| `semantic` | 要求本地语义选镜。适合无人值守的自动剪辑。缺少模型、推理或读图失败会在请求云端配音前终止。 |
| `auto`（默认） | 服务检测到已安装模型时使用语义选镜。默认目录未安装时按顺序编排，返回 `match_mode=ordered` 和 `match_note`。已配置模型后发生推理错误将直接报错。 |
| `ordered` | 按 `media` 顺序或目录文件名依次使用，单个素材连续播放，多个素材按句轮换。素材多于句子时拆分较长镜头。 |

`compose_video` 一次调用即可选镜和成片。若平台只需查看匹配结果，单独调用 `match_media`，它要求本地模型且只接收文案、候选素材、任务 ID 和可选的后台参数。它不会调用配音或渲染。后续成片须使用新任务 ID，素材未变化时可以复用已缓存的图像特征。

```json
{
  "name": "match_media",
  "arguments": {
    "job_id": "travel-preview-01",
    "script": "晨雾散去，白帆驶出山谷。风把小船送到了灯塔旁。",
    "media_dir": "travel",
    "background": true
  }
}
```

- 按文案分句，每张图片分析一次，每段视频按时长等距取区间中点，约每 2 秒一帧，每段最多 8 帧。每句话与全部候选帧比较。同一视频中近乎静止的连续帧会先合并特征来评估场景，减少压缩噪声的影响，再用原始帧得分定位采样时刻。每份素材保留一个最佳候选，结合前后句减少相近分数下的重复取景。无需用完所有素材。长视频可能漏掉短暂事件，抽象描述或相近场景（例如晨雾和晚霞）可能误选。所有候选都不相关时仍会选出相对合适的一项。
- 两个工具的语义结果均含 `vision_model`、`sampled_frames`、`cached_frames`、`match_report` 和 `matches`。每个匹配项含从 0 起算的 `segment`、原文 `text`、相对路径 `media`、原素材内采样时刻 `sample_ms`（图片为 0）、余弦相似度 `score` 和最多两个其他素材的 `alternatives`。分数只用于候选排序，不能作为准确率或概率。`reason=best_match` 表示该句得分最高，`diversity` 表示为减少重复选择了接近的备选。
- 成片时围绕命中帧按句长确定入点，并预留溶解时长。连续相似画面足够长时，将剪辑限制在估算的场景边界内，边界精度受抽帧间隔影响。相邻句选中完全相同的采样点会合并成连续镜头。`matches` 额外返回工程中的 `clip_id` 和实际入点 `in_point_ms`，可能与 `sample_ms` 不同。视频短于所需时长时生成无声循环副本。
- 服务在 `$AGENT_CUT_WORKDIR/.vision-cache-v1/` 内按解码后像素的 SHA-256 缓存特征向量。重新选镜仍会抽帧，缓存命中时跳过该帧的模型计算。缓存不保存原图或文案，按素材数据管理，可停服后清理。`jobs/` 内的选镜报告包含文案和文件名。

### 编排规则

- `script` 为完整文案，最多 1200 字，按句末标点、换行和 60 字上限切分，最多 32 段。云端逐段请求，按实际 PCM 样本数排句级时间点，`timing=sentence`。长句分屏的字幕在句内按长度分配时间，未做逐字对齐。
- 画幅默认 `9:16`，也支持 `16:9`。画面原声静音，配乐可选，循环混入、音量为 12%。`transition_ms` 为溶解时长上限，可显式设为 0 至 1000 毫秒，覆盖风格默认值。服务根据相邻镜头时长缩短转场，并为上一镜补足重叠时长。0 为硬切。
- `rate` 为 0.5 至 2.0，默认 1。可选的 `instruction` 最多 200 字，适用范围取决于音色，例如“语气平静自然”。合成或输入旁白最长 10 分钟，成片检查两路流时长和音频存在性。
- 已有整段旁白时传 `"narration":"travel/voice.wav"`，按字数估算句界，返回 `timing=estimated`。已有配音任务时传 `"narration_job_id":"speech-042"`，复用原始句界并核对文案。两者互斥，均须省略 `voice`、`rate`、`instruction`，均不发起云端请求。

## 3. 创建或复用声音

每次 `create_voice` 都会在百炼创建音色。平台应保存返回的 ID 和授权记录，避免每条视频重新创建。只有 `completed` 状态可以使用。如果返回 `deploying` 则继续查询相同的 `job_id`，服务会向百炼查询审核结果。

**复刻已授权的声音**。平台须先核实说话人同意上传样音并授权用途，之后才传 `authorized=true`。样音路径相对于 `voices/`。使用 5 至 60 秒的清晰单人朗读，推荐 10 至 20 秒，采样率至少 16 kHz，WAV、MP3 或 M4A，不超过 10 MB。服务只上传解码并重新封装的单声道 WAV。授权字段由平台负责核实，服务不会验证说话人的身份。

```json
{"name":"create_voice","arguments":{"job_id":"host-enroll-01","prefix":"host01","sample":"host.wav","authorized":true}}
```

**设计新声音**。`prefix` 为 1 到 10 位英文字母或数字。中英文声音描述最多 500 字，可选试听文本 15 到 200 字。云端返回试听数据时服务保存 `preview.wav` 并返回 `preview` 路径。

```json
{"name":"create_voice","arguments":{"job_id":"host-design-01","prefix":"guide","prompt":"年轻女声，吐字清晰，语调松弛，适合自然纪录片。","preview_text":"天色渐渐亮了，远处的山和湖面一起醒来。"}}
```

**只配音**。`synthesize_speech` 生成 WAV 和 SRT，可供平台单独使用。需要重剪时新建视频任务，保持文案一致并引用原任务 ID。

```json
{"name":"synthesize_speech","arguments":{"job_id":"speech-042","script":"白帆驶出山谷。","voice":"longanhuan_v3.1"}}
```

```json
{"name":"compose_video","arguments":{"job_id":"travel-042-v2","script":"白帆驶出山谷。","media":["travel/lake.mp4"],"narration_job_id":"speech-042"}}
```

## 4. 状态与重试

后台任务可能返回 `progress.stage`，分别为 `indexing`、`planning`、`narration` 或 `rendering`。入库过程中 `processed` 和 `total` 表示文件数，单个长视频处理时可能较久没有变化。以最终 `status` 判断任务结果。

- `job_id` 只允许 1 到 64 位英文字母、数字、下划线或连字符。全工作区共用 ID。相同 ID、工具和参数重发只查询已有结果，参数顺序与 `background` 不影响匹配。改参数、更换素材内容、增删目录候选、切换模型或改音色需新 ID。请求指纹不跟踪文件内容。
- 每进程最多同时运行两个生成任务，满载时返回错误，可稍后以原 ID 重试。失败任务的结果也会保存。平台不要在网络超时后自动换新 ID，以免重复计费。
- `running`、`deploying` 需要继续查询，`completed` 表示成功。`failed`、`rejected`、`interrupted`、`missing` 分别表示执行失败、音色未通过、中断未确认、产物缺失。IO 或参数错误也可能直接返回 `ok=false` 和 `errors`。中断后先核对云端用量和文件，服务不会自动重新发起合成。删除任务目录会清除其去重记录。
- 如果视频渲染失败但已有完整的 `timing.json` 和 `narration.wav`，用新的 `job_id` 和原 `narration_job_id` 可以只重做剪辑。任务目录含文案和媒体，应按平台数据保留策略管理。删除本地任务不会删除云端音色。

## 5. 本机联调

仓库提供 [Python 标准库示例](../scripts/mcp-platform.py)，包含初始化、通知、工具调用与后台轮询。将上面示例的 `arguments` 对象单独保存为 `request.json`。以下命令用已有录音离线验证，无需 API Key。

```sh
mkdir -p "$AGENT_CUT_WORKDIR/media"
cp apps/agent-cut/public/sample/01.webp "$AGENT_CUT_WORKDIR/media/"
ffmpeg -n -v error -f lavfi -i 'sine=frequency=440:duration=2' "$AGENT_CUT_WORKDIR/media/check.wav"
echo '{"job_id":"check-1","script":"离线测试。","media":["01.webp"],"narration":"check.wav"}' > "$AGENT_CUT_WORKDIR/check.json"
python3 scripts/mcp-platform.py "$AGENT_CUT_WORKDIR/check.json"
```

安装模型后，可在项目根目录对打乱的样例素材做离线选镜。下面的命令只返回匹配报告。将 `match_media` 改为 `compose_video` 时，另传新的 `job_id`、`match_mode` 和已有的 `narration` 即可离线成片。

```sh
mkdir -p "$AGENT_CUT_WORKDIR/media/scene"
cp apps/agent-cut/public/sample/04.webp "$AGENT_CUT_WORKDIR/media/scene/a.webp"
cp apps/agent-cut/public/sample/03.webp "$AGENT_CUT_WORKDIR/media/scene/b.webp"
echo '{"job_id":"check-vision","script":"落日把湖面染成了金色。夜空中，一轮明月高悬。","media_dir":"scene"}' > "$AGENT_CUT_WORKDIR/preview.json"
python3 scripts/mcp-platform.py --tool match_media "$AGENT_CUT_WORKDIR/preview.json"
```

也可以接着用上述目录和旁白离线验证一键入库、选镜和成片。

```sh
echo '{"job_id":"check-produce","script":"落日把湖面染成了金色。夜空中，一轮明月高悬。","media_dir":"scene","style":"fast","narration":"check.wav"}' > "$AGENT_CUT_WORKDIR/produce.json"
python3 scripts/mcp-platform.py --tool produce_video "$AGENT_CUT_WORKDIR/produce.json"
```

可用以下测试验证真实模型、场景切分、快照更新、低分停止、视频内倒序选镜和导出像素。第二条单独使用 10,000 条合成向量和占位文件验证检索规模，计时不包括媒体解码和模型推理。常规测试默认跳过这些测试。

```sh
cargo test -p agent-cut-mcp --locked --test stdio_protocol -- --ignored
cargo test -p agent-cut-mcp --locked --release --lib search_ten_thousand -- --ignored --nocapture
```

真实云端联调时先从服务器密钥管理注入两个百炼变量，准备好对应素材，将请求切换为云端配音参数。以下命令会请求百炼并可能计费。

```sh
python3 scripts/mcp-platform.py --bailian --tool produce_video request.json
```

设计决策见 [ADR-001 本地场景索引与整篇文案编排](decisions/ADR-001-local-scene-library.md)。

## 百炼接口依据

当前固定使用北京业务空间域名和 `qwen-audio-3.1-tts-flash`。音色 ID 必须与创建时的目标模型匹配。服务用 `voice-enrollment` 创建和查询音色，经 `SpeechSynthesizer` 的 SSE 获取 PCM 音频。核对参数时可查阅阿里云百炼官方文档。

- [地域与接入域名](https://help.aliyun.com/zh/model-studio/regions)
- [音色复刻 HTTP API](https://help.aliyun.com/zh/model-studio/voice-clone-design-http-api)
- [音色设计 API](https://help.aliyun.com/zh/model-studio/voice-design-api-references)
- [语音合成 HTTP API](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api)
- [系统音色列表](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list)
