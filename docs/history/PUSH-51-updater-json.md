# PUSH-51 — 自动更新器接通：TAURI_SIGNING_PRIVATE_KEY 入 Secrets + includeUpdaterJson 改 true

功能名：自动更新器接通：更新器私钥经 sealed-box 加密上传为仓库 Secret，工作流四处 includeUpdaterJson 改 true，发版产出 latest.json 与 .sig

commit message 建议：`feat(updater): 更新器私钥入 Secrets，includeUpdaterJson 改 true`

涉及文件：

- .github/workflows/release.yml — 四处 `includeUpdaterJson: false` 全部改成 `true`（Linux、Windows、macOS 签名构建、macOS 无签名兜底各一处；文档之前写“三处”是数错了，macOS 有两个 tauri-action 步骤）；文件头注释同步更新（Secret 已加，includeUpdaterJson 已开）。
- docs/RELEASE.md — 更新器准备第 2 步（加 Secret）与第 4 步（改 includeUpdaterJson）标记完成；「目前状态」段更新为四步全部完成，待验证改为打 tag 后检查 latest.json 与 .sig 产出 + 真机点按验证。
- CHANGELOG.md — 「新增」补自动更新器接通条目；同时记 `APPLE_CERTIFICATE` 已不在仓库 Secrets 里。
- STATUS.md — 追加 PUSH-51 一节；下一步更新为：打 tag 验证 latest.json 与 .sig + 真机验证。

不列入清单（不推）：PUSH-51 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`~/.tauri/agent-cut-updater.key` 私钥（绝对保密）；`/tmp/seal-venv/` 与 `/tmp/seal-upload.py`（本次上传用的临时 venv 与脚本，不进仓库）。

验证：本轮无 Rust 与前端代码改动，cargo / npm 门禁未重跑；工作流 YAML 经 `python3 -c "import yaml"` 校验通过；Secret 上传：PUT 201，GET 核查确认 `TAURI_SIGNING_PRIVATE_KEY` 存在（created_at 2026-11-29T02:26:05Z）；`APPLE_CERTIFICATE`：GET 查无此 Secret（404），仓库 Secrets 列表现仅剩 `TAURI_SIGNING_PRIVATE_KEY` 一个。

未做（留待下一步）：打 tag 发版后检查 Release 里是否产出 `latest.json` 与 `.sig`；在真机 Tauri 应用内点按验证检查更新全流程（需等发版）；真机验证桌面端与移动端；再下一个功能待定（字幕批量操作，或转场类型选择）。
