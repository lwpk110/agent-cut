# PUSH-29 — dev 预发布（可覆盖的 v0.1.0-dev）

功能名：dev 预发布支持，浮动 tag 自动标 Pre-release

commit message 建议：`ci(release): dev tag 自动标 Pre-release，支持覆盖重发`

涉及文件：

- .github/workflows/release.yml — 三个 tauri-action 步骤加 `prerelease: ${{ contains(github.ref_name, '-dev') }}`；头部注释说明 dev tag 规则与覆盖方法。
- docs/RELEASE.md — 新增「dev 预发布（可覆盖）」一节：浮动 tag `v0.1.0-dev`、自动 Pre-release、首次发布链接、覆盖重发的两步（先删 Release 再删 tag）。
- STATUS.md — 追加 PUSH-29 一节，更新下一步最优先。

不列入清单（不推）：PUSH-29 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`github.py` 的改动（helper 工具，不进 agent-cut 仓库）。

验证：YAML 校验通过；三个 `prerelease` 行已确认都在各自的 tauri-action `with:` 块内；无代码改动，cargo 测试不受影响，发布前复核即可。工作流本身需打 tag 后实测。

注意：本清单推上 main 之后，才能建 tag `v0.1.0-dev`（tag 指到的提交树里必须已含新工作流）。
