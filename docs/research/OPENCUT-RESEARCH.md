# OpenCut 对标调研

2026-12-14。依据官方仓库、更新日志、Classic 源码与 agent-cut 当前工作树。未运行 OpenCut，未比较两者的实际帧率或导出速度。

## 参考版本

官方主仓库说明线上应用仍运行 Classic。新版把 Rust 核心、Editor API、插件、MCP 和无界面运行列为重写方向。当前交互以 Classic 为准。agent-cut 已有本地 Rust、FFmpeg 和 MCP 接口，建议保留这些能力。

## 以剪掉一句口误为例

用户在 10 秒素材中听出第 3 到第 5 秒是口误。理想操作是在音轨波形上找到停顿，逐帧确认两端，在 3 秒和 5 秒处分割，删除中间一段并让后续片段前移，回放检查接缝。全程留在时间线和监视器中。

| 环节 | Classic 依据 | agent-cut 当前实现 | 建议 |
| --- | --- | --- | --- |
| 定位与切分 | use-editor-actions.ts 读取当前播放时间，支持逐帧定位和按选区切分 | main.ts:1496、2488 固定时间比例，中点分割，已有右侧时长手柄和跨轨移动 | 统一标尺、播放头、预览与分割使用的工程时间。先支持选中片段，边界禁用切分 |
| 检查成片 | renderer-manager.ts 从场景轨道和素材构建导出场景，按当前时间抓帧 | main.ts:2114、2195 按片段顺序预览单个素材 | 按工程时间求出可见层和声音，先验证字幕、叠轨、音乐，再验证转场和变速 |
| 找到声音 | 官方更新日志记录可见范围波形绘制 | shell.ts:103 波形在独立面板 | 波形贴合音轨，随缩放更新，裁剪后同步素材入点 |
| 工程与素材 | 独立素材管理，SaveManager 合并连续修改并排队保存 | project-media.ts:140 素材卡片来自片段，main.ts:3472、3511 有手动保存和离开提示 | 素材独立于片段。自动写恢复副本，保留用户最后一次手动保存 |
| 面板 | 属性分标签，轨道高亮，多选与拖动后保持选中 | shell.ts 包含片段表格、批量参数、更新与导出设置 | 左侧素材，中间监视器，右侧只显示当前选择的属性，底部时间线。批量表格保留为可切换视图，更新移入设置，导出按需展开 |

## 建议实施顺序与验收

1. 先实现工程时间定位和精确分割。普通速度下从源视频第 20 秒取 10 秒，按上述步骤剪完，得到源区间 [20,23) 和 [25,30)，总长 8 秒。缩放后切点不漂移，撤销删除恢复原位置。Rust 命令和前端降级路径结果相同，旧工程仍可打开。
2. 用固定工程验证预览。两条重叠视频轨配字幕、音乐和转场，在进入、重叠和退出处分别比对暂停画面、连续播放和导出。记录不支持的效果并提示用户。定位时取消过期解码，避免快速拖动后显示上一帧请求的结果。
3. 完善素材与恢复。导入三段只使用一段，删除最后一段后素材仍可用。模拟异常退出后恢复最近草稿，原工程文件保持不变。素材改名后允许重新关联。
4. 沿用同一套编辑命令接入 Agent。批量粗剪先显示变更区间，确认后一次应用、一次撤销。继续保留导出确认。

## 复核入口

- GitHub 仓库 OpenCut-app/OpenCut 的 README，Status 节
- 官网 opencut.app 的 Changelog，Editor foundation、Motion & effects 及后续交互记录
- OpenCut-app/opencut-classic 源码树 cf5e79e919144200294fb9fed22a222592a0aeea，以下均相对 apps/web/src
  - actions/use-editor-actions.ts
  - commands/timeline/element/split-elements.ts
  - timeline/controllers/playhead-controller.ts
  - core/managers/renderer-manager.ts
  - core/managers/save-manager.ts
  - core/managers/media-manager.ts
- 本地源码路径相对 apps/agent-cut/src，MCP 接口见 docs/MCP.md
