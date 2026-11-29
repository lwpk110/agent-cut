# PUSH-24 — 桌面端发布流程：版本对齐、图标集、打包实录与签名步骤

功能名：`npm run tauri build` 首次跑通（.deb / .rpm / .AppImage），版本对齐与图标集

commit message 建议：`chore(release): Tauri 版本对齐、图标集与桌面打包流程`

涉及文件：

- apps/agent-cut/package.json — `@tauri-apps/api` 2.9.0 → 2.12.5，`@tauri-apps/cli` 2.9.4 → 2.12.6，与 Rust crate tauri 2.12.7 同属 2.12（之前主次版本不一致，`tauri build` 直接拒绝）。
- apps/agent-cut/package-lock.json — 随上条同步更新。
- apps/agent-cut/src-tauri/tauri.conf.json — `bundle.icon` 显式列出 6 个主图标（之前未声明，打包器发现不了 `src-tauri/icons/`，AppImage 打包 panic）；CSP 加 `media-src`（与 PUSH-23 共用改动，内容以最终版为准）。
- apps/agent-cut/src-tauri/icons/ — `tauri icon` 生成的完整图标集（52 个文件，除原有 icon.png 外均为新增；icon.png 本身被重绘）：
  - 根目录：32x32.png、64x64.png、128x128.png、128x128@2x.png、icon.png、icon.ico、icon.icns、StoreLogo.png、Square30x30Logo.png、Square44x44Logo.png、Square71x71Logo.png、Square89x89Logo.png、Square107x107Logo.png、Square142x142Logo.png、Square150x150Logo.png、Square284x284Logo.png、Square310x310Logo.png
  - android/：mipmap-anydpi-v26/ic_launcher.xml、mipmap-hdpi/mdpi/xhdpi/xxhdpi/xxxhdpi 各 ic_launcher.png、ic_launcher_foreground.png、ic_launcher_round.png、values/ic_launcher_background.xml（共 17 个）
  - ios/：AppIcon-20x20@1x.png、AppIcon-20x20@2x-1.png、AppIcon-20x20@2x.png、AppIcon-20x20@3x.png、AppIcon-29x29@1x.png、AppIcon-29x29@2x-1.png、AppIcon-29x29@2x.png、AppIcon-29x29@3x.png、AppIcon-40x40@1x.png、AppIcon-40x40@2x-1.png、AppIcon-40x40@2x.png、AppIcon-40x40@3x.png、AppIcon-512@2x.png、AppIcon-60x60@2x.png、AppIcon-60x60@3x.png、AppIcon-76x76@1x.png、AppIcon-76x76@2x.png、AppIcon-83.5x83.5@2x.png（共 18 个）
- .gitignore — 补上音乐库放行规则：只放行 4 首已入库曲目与 SOURCES.md，用户自传音乐仍忽略。（规则本身是本轮前期写的，PUSH-22 推送时依赖它但未把它列入推送文件，本轮补推，避免克隆后规则丢失。）
- docs/RELEASE.md — 新增「Linux 首次打包实录」（三件产物路径/大小/SHA256、冒烟结果、三处构建问题与修法），签名一节写具体（macOS Developer ID + notarize、Windows Authenticode、更新器密钥对、Linux 附 SHA256）。
- STATUS.md — 追加 PUSH-24 一节与下一步计划。
- CHANGELOG.md — 新增条目与「已知未完成」更新。

不列入清单（不推）：PUSH-24 清单本身；打包产物（`target/release/bundle/` 下的 .deb / .rpm / .AppImage，产物本身不进仓库，SHA256 已记在 docs/RELEASE.md）；`target/`、`node_modules/`、`dist/`、`out/`；`assets/music/`（PUSH-22 已推）。

验证：`npm run tauri build` 产出 .deb（2,995,818 字节）/ .rpm（3,000,731 字节）/ .AppImage（33,524,789 字节）；.deb 解包 `ldd` 无缺失依赖，xvfb 下启动 25 秒不退出；AppImage 解包后 AppRun 同样 25 秒稳定运行；`cargo fmt --all -- --check`、`cargo test --workspace`（51 个全过）、`cargo clippy --workspace --all-targets -- -D warnings`、`npm run build` 均通过。

已知未完成：签名未跑（无证书）；release 工作流仍是占位；拖拽/波形/预览需真机点按验证。
