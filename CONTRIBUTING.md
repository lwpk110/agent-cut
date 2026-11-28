# 贡献指南

## 开发流程

1. 先看 `README.md`、`docs/ARCHITECTURE.md` 和 `skills/grill/SKILL.md`：问清楚再写代码，先写 spec、拆 ticket，再实现。
2. 一个功能一个分支、一个提交。做完一个功能就提交推送，不要把多个功能混在一个提交里。
3. 提交前必须本地通过三道门：
   - `cargo fmt --all -- --check`
   - `cargo test -p agent-cut-core`
   - `cargo clippy -p agent-cut-core -- -D warnings`
   - 有工作区改动时再跑 `cargo test --workspace`
4. 提 PR 时写清楚：改了什么、为什么改、怎么验证的（贴测试通过数）、有没有改 timeline JSON 字段。

## Commit 规范

- 中文简短，一行写完，格式：`类型(范围): 一句话`
- 类型：`feat` 新功能、`fix` 修复、`docs` 文档、`test` 测试、`ci` 持续集成、`chore` 杂项
- 例子：`feat(core): timeline 结构与 FFmpeg 命令生成`、`fix(core): 修复 fmt 与 clippy 警告`
- 不要在 commit message 里写 key、token、密码、真实路径。

## 测试要求

- 新逻辑必须有测试；修 bug 要先写能复现 bug 的失败测试，再修。
- timeline 的边界测试是必备项：空 clips、时长为 0、字幕越界、转场超长、aspect 非法都要拒绝。
- 测试只测纯逻辑，不联网、不读用户素材、不执行 ffmpeg。

## 不要做的事

- 不要改 timeline JSON 字段名。字段要和 Python 原型保持字节级兼容，改字段必须先讨论并同步更新原型和文档。
- 不要改用户控制权原则：timeline 是唯一事实来源、原素材不动、只本地导出不发布、随时能停能改能接管。
- 不要加真实 key、token、密码，不要提交 `config/llm.toml`（只提交 `config/llm.example.toml`）。
- 不要把剪映的版权音乐、付费模板、云端模型搬进来。逆向只做 clean-room 格式分析，见 `skills/rea/SKILL.md`。
- 不要在仓库里放用户素材、大体积视频、音乐文件。用小样例或生成数据做测试。

## 本地环境

- Rust stable（见 `STATUS.md` 记录的版本），Node 24、Python 3.12、FFmpeg 8.1.2。
- Tauri Linux 开发依赖缺失时先看 `STATUS.md`：`libwebkit2gtk-4.1-dev`、`libappindicator3-dev`、`libsoup-3.0-dev`、`librsvg2-dev`、`libgtk-3-dev` 需要系统包，移动端打包走 CI。
