# PUSH-17 — 时间轴前端最小可用版

- 功能：agent-cut 时间轴界面最小可用版（原生 HTML/CSS/TS，无框架）
- Commit message：`feat(frontend): 时间轴界面最小可用版`
- 验证：`npm install` 与 `npm run build`（tsc + vite build）已真实跑过，均通过；
  `npm run preview` 冒烟验证页面、JS、CSS 均返回 200。

## 涉及文件（相对 apps/agent-cut/，清单本身、node_modules、dist 不列入）

- index.html（新增：入口，挂载 #app）
- vite.config.ts（新增：Vite 配置，dev 端口 1420，与 tauri.conf.json 一致）
- tsconfig.json（新增：tsc 严格配置，build 脚本需要）
- package.json（更新：去掉 React，依赖写死版本：@tauri-apps/api 2.9.0、@tauri-apps/cli 2.9.4、typescript 5.9.3、vite 6.4.1）
- package-lock.json（新增：npm install 生成）
- src/main.ts（重写：时间线界面逻辑）
- src/timeline.ts（新增：Timeline 类型、本地总时长/校验、内置《长生纪年》示例；后补：内置示例最后一条字幕 `end: 12` → `end: 10.5`，与字幕越界“严格拒绝 + 修数据”策略一致，见 PUSH-16 追加说明）
- src/style.css（新增：界面样式）
- src/vite-env.d.ts（新增：vite/client 类型引用）
- README.md（更新：补充前端使用说明与浏览器预览降级说明）

## 功能

- 加载 timeline.json（文件选择）+ 内置《长生纪年》测试时间线按钮
- 片段列表：序号、素材名、时长、字幕 caption；时长与字幕可编辑，改完总时长即时更新
- 标题 / 画幅 / 帧率可改；字幕起止时间与文本可改，可增删字幕；可下载编辑后的 timeline.json
- 调 Tauri 命令 validate_timeline 校验，显示通过/失败、错误列表与分镜清单
- 调 Tauri 命令 plan_render，只读显示 ffmpeg 参数预览，不执行渲染
- 浏览器预览降级：无 Tauri 时角标提示，校验改用本地同规则实现，ffmpeg 预览提示需在 Tauri 内查看

## 注意

- 后端 bgm 是单个对象或 null，不是数组；前端加载时若遇数组取第一项，序列化写回对象形式
- 未接真实渲染执行按钮（执行留在后端确认流程里）
- 未碰 ~/workspace/agent-cut/ 克隆目录，未跑 git 命令，未推代码
