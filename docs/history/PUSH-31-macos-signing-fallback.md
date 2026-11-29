# PUSH-31 — macOS 签名失败兜底（无效证书自动改无签名构建）

功能名：macOS 证书校验 + 无效时自动无签名构建，dev 预发布不再被坏证书拖垮

commit message 建议：`ci(release): macOS 证书先校验，无效时自动改无签名构建`

涉及文件：

- .github/workflows/release.yml — macOS 任务新增 `Validate Apple certificate` 步（id `apple-cert`）：base64 解码 + `openssl pkcs12 -info -nokeys` 校验，缺证书、非 base64、非 PKCS#12、密码不匹配、未配 `APPLE_SIGNING_IDENTITY` 时输出 `signing=false`；`tauri-action` 拆成 signed / unsigned 两步按条件执行，无签名步不传任何 Apple 环境变量；文件头注释写明兜底原因（run 46116642262）。
- docs/RELEASE.md — 签名检查清单开头与 macOS 第 4 步：写明无效证书时工作流打印 warning 并继续出未签名产物，修好 Secret 后下次打 tag 自动恢复签名。
- CHANGELOG.md — release 工作流条目补一句 macOS 证书校验兜底。
- STATUS.md — 追加 PUSH-31 一节，更新下一步最优先。

不列入清单（不推）：PUSH-31 清单本身；`target/`、`node_modules/`、`dist/`、`out/`；`/tmp` 下的日志与测试证书（已删）。

背景（根因）：dev 预发布 run 46116642262 结论 failure——verify、Linux、Windows 成功，macOS 在 `tauri build` 打包 codesign 时失败：`security import` 报 `SecKeychainItemImport: Unable to decode the provided data`，即 `APPLE_CERTIFICATE` Secret 是无效数据；`APPLE_SIGNING_IDENTITY` 为空。Release 已建（Pre-release），Linux 3 件 + Windows 2 件已上传，缺 macOS 产物。

验证：工作流 YAML 解析通过（4 个 job、macOS 8 步，signed/unsigned 条件与 env 键核对无误）；校验脚本逻辑本地实测 6/6（空证书、无效 base64、有效 base64 但非 p12、真自签 p12+正确密码+身份→true、真 p12+错密码、真 p12+正确密码但无身份），输出与预期一致，测试证书已删。本轮无 Rust/前端代码改动，CI verify 门禁随重发 tag 一起跑。

重发：推完后按 docs/RELEASE.md 覆盖重发流程删 Release（id 461356813）、删 tag `v0.1.0-dev`、重打 tag 到新 main，使 dev 预发布同时包含 PUSH-30 的 2 首新曲目与本次修复。
