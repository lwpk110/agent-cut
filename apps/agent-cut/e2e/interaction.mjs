// agent-cut 前端交互测试（无头浏览器真实点按）。
//
// 跑法：先 `npm run build`，再 `npm run test:e2e`。
// 用 puppeteer-core + 系统 Firefox（WebDriver BiDi 协议）驱动
// `vite preview` 的构建产物，不用 Playwright 下载的浏览器
// （本机出口代理拦 cdn.playwright.dev，见 e2e/README.md）。
// Firefox 二进制位置：环境变量 AGENT_CUT_FIREFOX_BIN，
// 未设置时依次试 ~/.cache/e2e/firefox/firefox 与 `which firefox`。
//
// 三十七件事：
//  1. 拖动第一个片段的右边缘 +48px（= +1 秒），总时长 10.5 → 11.5 秒，
//     表格里的时长输入框同步变成 4；
//  2. 在 BGM 选择器里点一首 CC BY 曲目，署名行出现，点「解码当前 BGM」
//     后波形画布画出真实波形（非占位条）；
//  3. 点「播放预览」，预览状态先后推进到第 2/4 片段、播完。
//  4. 点「检查更新」，浏览器预览下只显示“需在 Tauri 应用内运行”
//     的提示，不联网；「下载并安装」按钮保持禁用。
//  5. 点第 3 个片段的「移除」，片段数 4 → 3，涉及它的转场丢
//     弃、其余休眠不变，总时长按 live 重叠变化，信息区同步
//     更新（放最后：前面的预览测试假定 4 个片段）。
//  6. 点第 3 个片段的「下移」，第 3、4 行素材互换；PUSH-101：
//     换位后只有边界 0 的转场仍生效，其余两条休眠，总时长
//     +1 秒；首行 ↑ 与末行 ↓ 置灰（放在移除测试之前）。
//  7. 点第 2 个片段的「复制」，克隆一份插在它之后，片段数 3 → 4，
//     第 2、3 行素材相同，总时长按复制片段时长增加（放最后）。
//  8. 改第 1 个转场时长 0.5 → 1 秒，总时长随转场重叠变化；改成
//     3 秒（不小于相邻片段最短 3 秒）时校验报错，改回 0.5 秒
//     后校验通过（放在复制测试之后）。
//  9. 批量设置片段时长：在片段表上方的批量条里填 4 秒点
//     「全部设为此时长」，行数不变、每行时长都变成 4 秒，
//     总时长按“各片段时长之和 − 转场重叠”同步变化；再填 0
//     与空值点按钮，总时长不变（放在转场测试之后）。
// 10. 中点分割片段：点第 2 个片段的「分割」，该片段在中点
//     切成两段（各为原时长一半），片段数 4 → 5，第 2、3 行
//     素材相同、时长各为原时长一半，总时长不变（片段时长
//     之和不变，转场列表不新增；放在批量测试之后）。
// 11. 批量缩放片段时长：在批量条里填倍数 0.5 点「按比例缩放」，
//     每行时长都变成原来的一半（毫秒取整），行数不
//     变，总时长按“各片段时长之和 − 转场重叠”同步变化；再
//     填 0 点按钮，总时长不变并给出提示（放在分割测试之后）。
// 12. 片段时长微调：点第 2 个片段的「+0.5s」，该行时长 +0.5 秒，
//     总时长同步 +0.5 秒；再点「−0.5s」改回原值，总时长恢复；
//     点第 3 个片段的「−0.5s」把它从 1 秒减到 0.5 秒后，该行
//     的「−0.5s」置灰（再减会 ≤ 0 秒），总时长不变（放在缩放
//     测试之后）。
// 13. 微调步进可配：把批量条里的步进下拉框改成 1 秒，微调按钮文
//     案变成「−1s / +1s」，0.5 秒的片段「−1s」置灰；点第 2 个
//     片段的「+1s」时长 +1 秒、总时长 +1 秒，再点「−1s」改回；
//     步进改成 0.1 秒后 0.5 秒片段的「−0.1s」恢复可用，点第 2
//     个片段的「+0.1s」时长 +0.1 秒、总时长 +0.1 秒，再点
//     「−0.1s」改回；最后把步进恢复成 0.5 秒（放在微调测试之后）。
// 14. 字幕批量平移：重载示例时间线（4 条字幕 0–3 / 3–6 / 6–9 /
//     9–10.5，总时长 10.5 秒），加载后刷新会同时禁用两个平移按
//     钮（默认 1 秒前后都越界）；先把第 1 条开始时间改成 1 秒腾
//     出前移空间，行内改字幕会刷新平移按钮，前移按钮随之可用；
//     点「整体前移」1 秒后 4 条字幕都 −1 秒，再点「整体后移」
//     1 秒改回；再点一次「整体后移」前先恢复按钮可用（即时校验
//     已禁用它），走提交时拒绝分支、字幕不变并提示；平移秒数填
//     0 同样先恢复按钮可用再点按，只提示不改（放在微调步进测试
//     之后）。
// 15. 批量缩放同步缩放字幕：重载示例时间线，先批量设 4 秒
//     （总时长 14.5 秒），再 ×0.5 缩放：片段都变 2 秒、总时长
//     6.5 秒，字幕同步减半（开始 0/1.5/3/4.5、结束 1.5/3/4.5/
//     5.25），校验通过；界面上所有时长显示都最多 3 位小数；再
//     ×0.5 时第 4 条字幕会超出新总时长 2.5 秒，整批拒绝、片段
//     与字幕都不变并提示（放在字幕平移测试之后）。
// 16. 快照式撤销 / 重做：重载示例时间线；空栈时撤销/重做按钮
//     置灰、Ctrl+Z 无操作；移除片段后撤销回到改前（4 行、10.5
//     秒）、重做回到改后（3 行、8.5 秒）；Ctrl+Z / Ctrl+Shift+Z
//     同样生效；新操作清空重做栈；轨道拖拽改时长也能撤销
//     （放在批量缩放同步字幕测试之后）。
// 17. 转场类型选择：重载示例时间线；把第 1 个转场类型改成左擦除，
//     总时长不变（10.5 秒）、校验通过、摘要与轨道标记同步；再改
//     成淡入黑场同样不变；点两次撤销依次回到左擦除、交叉淡化
//     （放在撤销 / 重做测试之后）。
// 18. 拖拽毫秒精度：重载示例时间线；第 1 个片段手柄右移 5px
//     （≈ +0.104 秒），时长应变成 3.104 秒、总时长 10.604 秒——
//     不再吸附到 0.1 秒网格（旧行为会变成 3.1 秒，总时长 10.6 秒）
//     （放在转场类型测试之后）。
// 19. 多轨道时间线：上传双轨 timeline.json（v1 主轨 3+3 秒、转场
//     0.5 秒，v2 叠加轨 10 秒），轨道区两行、总时长只计主轨 5.5 秒；
//     片段表“轨道”下拉框把第 3 个片段（v2，无转场）换到 v1 后总时长
//     变成 15.5 秒、v2 行变空，撤销后回到 5.5 秒；把第 1 个片段
//     （带转场）往下拖到 v2 行时被拒绝、总时长与轨道分布不变
//     （放在拖拽毫秒精度测试之后）。
// 20. 新增轨道入口：点「＋ 新增轨道」多一行空视频轨 v3、总时长
//     不变，撤销后回到两行；再新增复用 v3，改名“叠加二”后删除回
//     到两行；删有片段的 v2 被拒绝、总时长与分布不变；主轨没有删
//     除按钮（放在多轨道测试之后）。
// 21. 落点拖拽：把 v2 上无转场的第 3 个片段向右拖 96px（+2 秒），
//     落到 v2 的 2 秒处：块前留出 96px 空白、总时长不变，撤销后
//     空白消失（放在多轨道测试之后、新增轨道测试之前）。
// 22. 主轨落点拖拽：把 v2 上无转场的第 3 个片段向主轨行拖、再向
//     右 288px（+6 秒），落到主轨 6 秒处（主轨原在 5.5 秒结束，
//     留 0.5 秒空隙）：v1 行 3 个片段、v2 行变空，总时长 5.5 →
//     16 秒，v1 行出现空隙块；撤销后回到 5.5 秒、两行 2,1
//     （放在落点拖拽测试之后、新增轨道测试之前）。
// 23. 拖拽幽灵块：同轨右拖 96px（+2 秒）时 v2 行出现幽灵块，
//     左偏移 96px、宽 480px（10 秒），松手后幽灵块消失、块前留出
//     96px 空白，总时长仍 5.5 秒；撤销后空白消失。再向主轨行拖、
//     向右 288px（+6 秒）时幽灵块出现在 v1 行 342px 处，松手落到
//     主轨 6 秒处、总时长 16 秒、幽灵块消失；撤销后回到 5.5 秒。
//     带转场的第 1 个片段往下拖到 v2 行时幽灵块变红虚线框，松手
//     被拒绝、分布与总时长不变；只挪 2px 时不出现幽灵块。
//     （放在主轨落点拖拽测试之后、新增轨道测试之前）。
// 24. 空白段底色：颜色选择器改成 #1a2b3c 后校验仍通过；点「恢复
//     黑色」后选择器回到 #000000、校验通过（放在幽灵块测试之后、
//     新增轨道测试之前）。
// 25. 空白段底色 hex 输入：文本框输合法 #ff8800 后颜色选择器同步、
//     校验通过；输非法值文本框标红、选择器不变；失焦后恢复为当前值；
//     点「恢复黑色」后两框都回到 #000000（放在底色测试之后、新增
//     轨道测试之前）。
// 26. 标题卡底色：颜色选择器改成 #1a2b3c 后校验仍通过；文本框输合法
//     #ff8800 后选择器同步、校验通过；输非法值文本框标红、选择器不
//     变；失焦后恢复为当前值；点「清除底色」后两框都回到 #000000
//     （放在底色 hex 输入测试之后、新增轨道测试之前）。
// 27. 字幕底色：与标题卡底色同交互——颜色选择器改成 #1a2b3c 后校验
//     仍通过；文本框输合法 #ff8800 后选择器同步、校验通过；输非法
//     值文本框标红、选择器不变；失焦后恢复为当前值；点「清除底色」
//     后两框都回到 #000000（放在标题卡底色测试之后、新增轨道测试
//     之前）。
// 28. 字幕底框透明度：滑杆拖到 50 后百分比显示 50%、校验通过；
//     拖到 0 后显示 0%、校验通过；点「清除底色」后滑杆值保留
//     （仍为 0%）；最后滑杆拖回 100（放在字幕底色测试之后、新增
//     轨道测试之前）。
// 29. 添加 / 删除转场：重载示例时间线；点第 2 条转场的「删除」
//     后总时长 10.5 → 11 秒、该边界出现「＋ 添加转场」按钮；点
//     它加回 0.5 秒交叉淡化，总时长回到 10.5 秒、转场数回到 3；
//     撤销回到 11 秒、重做回到 10.5 秒（放在最后）。
// 30. 新建转场自选时长 / 类型（PUSH-99）：接第 29 项的 10.5 秒
//     状态；再删第 2 条转场后总时长 11 秒，空边界行有时长输入与
//     类型下拉框；时长填 3 秒即时提示、添加按钮禁用且点按无效
//     （PUSH-103；旧行为点添加被后端拒绝已被按钮禁用取代）、总
//     时长仍 11 秒；改填 1 秒、类型选淡入黑场再点添加，总时长
//     11 → 10 秒、转场数回到 3、类型是淡入黑场；撤销回到 11 秒、
//     重做回到 10 秒（放在最后）。
// 31. 休眠转场在转场区可编辑可删（PUSH-102）：接第 30 项的 10 秒
//     状态；把第 2 个片段下移成 [a, c, b, d]，三条转场都休眠、
//     总时长 10 → 12 秒，转场区出现 3 行“休眠转场”；改第 1 行
//     休眠转场类型为淡入白场，摘要同步、总时长仍 12 秒；点第 1
//     行休眠转场的「删除」，转场数 3 → 2、总时长仍 12 秒；撤销
//     回到 3 个转场（放在最后）。
// 32. 转场时长即时校验（PUSH-103）：重载示例时间线；已有转场行
//     输 3 秒即时红框 + 行内提示，改回 0.5 秒后提示清空，再输
//     3 秒后失焦不提交、恢复 0.5 秒并提示被拒绝；删第 2 条转场
//     后新建行输 3 秒提示出现、添加按钮禁用且点按无效，改回
//     0.5 秒后按钮恢复、点添加回到 10.5 秒；把第 2 个片段下移
//     成 [a, c, b, d]，首行休眠时长输 99 秒即时提示，失焦后恢
//     复 0.5 秒并提示被拒绝、总时长仍 12 秒（放在最后）。
// 33. 片段时长与字幕起止即时校验（PUSH-105）：重载示例时间线；
//     片段 1 时长输 0 即时红框 + 行内提示“片段时长必须大于 0”，
//     改回 3 秒后提示清空；再输 0 后失焦不提交、恢复 3 秒并提示
//     被拒绝、总时长仍 10.5 秒；字幕 1 开始输 5 秒（结束 3 秒）
//     即时提示开始须小于结束、两框都红框，改回 0 秒后提示清空；
//     字幕 4 结束输 12 秒即时提示不能超出总时长（10.5 秒），失焦
//     后恢复 10.5 秒并提示被拒绝、总时长仍 10.5 秒（放在最后）。
// 34. 批量输入框即时校验（PUSH-106）：重载示例时间线；批量改时长
//     输 0 即时红框 + #batch-msg 提示“批量时长必须大于 0”、“全部
//     设为此时长”禁用，改回 3 秒后提示清空、按钮恢复；按比例缩放
//     倍数 0.0001 提示第 1 个片段会变成 0 秒、倍数 0.5 提示字幕越
//     界，按钮都禁用，倍数 2 提示清空、按钮恢复；字幕平移先把第
//     1 条开始改成 1 秒、第 4 条结束改成 10 秒，平移 1 秒时前移可
//     用、后移禁用并提示超出总时长，平移 0.5 秒时两边都可用、提
//     示清空，平移 2 秒时两边都禁用、输入框红框、提示前移原因，
//     平移 0 秒提示秒数原因，改回 0.5 秒后恢复（放在最后）。
// 35. 批量输入框即时校验在时间线变化后也刷新（PUSH-107）：重载
//     示例时间线，加载后刷新同时禁用两个平移按钮、提示前移原因，
//     批量条按钮可用；倍数 0.5 在示例时间线下非法、批量设 4 秒
//     成功后同一倍数变合法（按钮恢复、提示清空），再 ×0.5 成功
//     后同一倍数又变非法（按钮禁用、提示字幕越界 2.5 秒）；撤销
//     回 4 秒状态后按钮恢复、重做回 2 秒状态后按钮又禁用；字幕
//     平移前移 / 后移成功后按钮与提示随新字幕重算；上传无字幕文
//     件换时间线后同一倍数变合法、平移提示“暂无字幕可平移”
//     （放在最后）。
// 36. 幽灵块位置精确（PUSH-109）：上传双轨文件（v1 3+3 秒、转场
//     0.5 秒，v2 10 秒）；把 v2 的第 3 个片段向主轨行拖、再向右
//     336px（+7 秒），拖动中 v1 行幽灵块左偏移 390px（144 块 +
//     30 转场标记 + 144 块 + 72 空白）；松手后片段块左缘与幽灵块
//     左缘一致（390px）、总时长 17 秒、幽灵块消失；撤销后回到
//     5.5 秒（放在最后）。
// 37. 歧义转场加载拒绝（PUSH-110）：上传含重复 id clip-0 且转场
//     用 left / right 指 clip-0 的文件，提示“加载失败”并点名
//     clip-0、时间线不被替换（仍是上传前的 5.5 秒）；再上传同
//     文件但转场改成 index 形式，正常加载、总时长 8.5 秒、重复
//     id 被重命名（放在最后）。
//
// 只测浏览器预览模式：Tauri 命令不可用，渲染按钮保持禁用，
// 真机 Tauri 点按仍需另行验证。退出码 0 = 全部通过。

import { spawn, execSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { formatSecs } from "../src/timeline.ts";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const PREVIEW_PORT = 4173;
// 注意：vite preview 默认只绑 [::1]（见 e2e/README.md），所以用
// localhost 而不是 127.0.0.1，否则连不上。
const PREVIEW_URL = `http://localhost:${PREVIEW_PORT}/`;

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name} — ${detail}`);
}

function findFirefox() {
  if (process.env.AGENT_CUT_FIREFOX_BIN) return process.env.AGENT_CUT_FIREFOX_BIN;
  const cached = join(homedir(), ".cache", "e2e", "firefox", "firefox");
  if (existsSync(cached)) return cached;
  try {
    const found = execSync("which firefox", { encoding: "utf8" }).trim();
    if (found) return found;
  } catch {
    // ignore
  }
  return null;
}

async function waitForPreviewReady(timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(PREVIEW_URL);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const firefoxBin = findFirefox();
  if (!firefoxBin) {
    console.log("FAIL  未找到 Firefox：设置 AGENT_CUT_FIREFOX_BIN，或把 Firefox 放到 ~/.cache/e2e/firefox/firefox");
    process.exitCode = 1;
    return;
  }
  console.log(`Firefox: ${firefoxBin}`);

  const preview = spawn("npx", ["vite", "preview", "--port", String(PREVIEW_PORT), "--strictPort"], {
    cwd: APP_DIR,
    stdio: "ignore",
  });
  let browser = null;
  try {
    if (!(await waitForPreviewReady())) {
      record("preview 启动", false, "vite preview 20 秒内未就绪");
      process.exitCode = 1;
      return;
    }
    record("preview 启动", true, `构建产物在 ${PREVIEW_URL} 返回 200`);

    browser = await puppeteer.launch({
      browser: "firefox",
      executablePath: firefoxBin,
      protocol: "webDriverBiDi",
      headless: true,
      args: ["--no-sandbox"],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    page.on("pageerror", (err) => console.log("页面错误：", String(err).slice(0, 200)));
    await page.goto(PREVIEW_URL, { waitUntil: "networkidle0", timeout: 30000 });

    // 加载示例时间线。
    await page.click("#sample-btn");
    await page.waitForSelector("#track-card:not([hidden])", { timeout: 5000 });
    const totalBefore = await page.$eval("#total-duration", (e) => e.textContent);
    record("加载示例时间线", totalBefore === "10.5 秒", `总时长初始值：${totalBefore}`);

    // 1. 拖拽改时长：第一个片段手柄右移 48px（= +1 秒）。
    // 手柄在折叠线以下，先滚进视口再取坐标，否则 BiDi 拒绝视口外坐标。
    const handle = await page.$('[data-handle="0"]');
    await handle.scrollIntoView();
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 48, box.y + box.height / 2, { steps: 12 });
    await page.mouse.up();
    await sleep(700); // 等 400ms 防抖校验跑完
    const totalAfter = await page.$eval("#total-duration", (e) => e.textContent);
    const durInput = await page.$eval('input[data-clip="0"][data-field="duration"]', (e) => e.value);
    record(
      "拖拽改时长",
      totalAfter === "11.5 秒" && durInput === "4",
      `总时长 ${totalBefore} → ${totalAfter}，表格时长输入框 = ${durInput}（期望 11.5 秒 / 4）`,
    );

    // 2. BGM 选择 + 波形：点 CC BY 曲目，署名行出现；解码后画布有真实波形。
    await page.click('[data-bgm-track="monkeys-spinning-monkeys.mp3"]');
    await page.waitForFunction(
      () => document.querySelector("#bgm-attribution")?.textContent?.includes("署名"),
      { timeout: 5000 },
    );
    const attribution = await page.$eval("#bgm-attribution", (e) => e.textContent);
    const metaSummary = await page.$eval("#meta-summary", (e) => e.textContent);
    record(
      "BGM 选择与署名",
      attribution.includes("Kevin MacLeod") && metaSummary.includes("monkeys-spinning-monkeys.mp3"),
      `署名行：${attribution}；信息区：${metaSummary}`,
    );
    await page.click("#wave-bgm-btn");
    await page.waitForFunction(
      () => {
        const s = document.querySelector("#wave-status")?.textContent ?? "";
        return s.includes("秒") && !s.includes("占位");
      },
      { timeout: 15000 },
    );
    const waveStatus = await page.$eval("#wave-status", (e) => e.textContent);
    const nonWhite = await page.evaluate(() => {
      const c = document.querySelector("#wave-canvas");
      const ctx = c.getContext("2d");
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250) n++;
      }
      return n;
    });
    record(
      "BGM 波形解码",
      nonWhite > 100,
      `波形状态：${waveStatus}；画布非白像素 ${nonWhite} 个（>100 为真波形）`,
    );

    // 3. 预览播放：状态先后推进到第 2/4 片段、播完。
    // 注意：前面拖拽已把第 1 个片段改成 4 秒，所以不等固定 3.6 秒，
    // 而是等状态文字本身推进到第 2 个片段。
    await page.click("#preview-play-btn");
    await page.waitForFunction(
      () => document.querySelector("#preview-status")?.textContent?.includes("第 2/4 片段"),
      { timeout: 15000 },
    );
    const statusMid = await page.$eval("#preview-status", (e) => e.textContent);
    const midOk = statusMid.includes("第 2/4 片段");
    await page.waitForFunction(
      () => document.querySelector("#preview-status")?.textContent?.includes("预览播放完毕"),
      { timeout: 15000 },
    );
    const statusEnd = await page.$eval("#preview-status", (e) => e.textContent);
    record(
      "预览播放推进",
      midOk && statusEnd.includes("预览播放完毕"),
      `推进到第 2 个片段时：${statusMid}；播完时：${statusEnd}`,
    );

    // 4. 检查更新：浏览器预览下只提示不可用，不联网；安装按钮保持禁用。
    const versionLabel = await page.$eval("#current-version", (e) => e.textContent);
    await page.click("#check-update-btn");
    await page.waitForFunction(
      () => document.querySelector("#update-result")?.textContent?.includes("浏览器预览模式"),
      { timeout: 5000 },
    );
    const updateResult = await page.$eval("#update-result", (e) => e.textContent);
    const installDisabled = await page.$eval("#install-update-btn", (e) => e.disabled);
    record(
      "检查更新（浏览器预览）",
      versionLabel.includes("浏览器预览") &&
        updateResult.includes("需在 Tauri 应用内运行") &&
        installDisabled,
      `当前版本栏：${versionLabel}；检查结果：${updateResult}；安装按钮禁用：${installDisabled}`,
    );

    // 6. 片段下移：点第 3 个片段的「下移」，第 3、4 行素材互换，
    //    片段数不变；PUSH-101 起相邻换位不再丢弃转场——换位后
    //    只有边界 0 的转场仍相邻生效，(b,c) 与 (c,d) 休眠，
    //    总时长 +1.0 秒（少计两个 0.5 秒重叠）；首行 ↑ 与末行
    //    ↓ 置灰（放移除测试之前）。
    const thirdSrcBefore = await page.$eval("#clip-rows tr:nth-child(3) .src", (e) => e.textContent);
    const fourthSrcBefore = await page.$eval(
      "#clip-rows tr:nth-child(4) .src",
      (e) => e.textContent,
    );
    const totalBeforeMove = await page.$eval("#total-duration", (e) => e.textContent);
    const upDisabledFirst = await page.$eval('[data-move-clip="0"][data-dir="-1"]', (e) => e.disabled);
    const downDisabledLast = await page.$eval('[data-move-clip="3"][data-dir="1"]', (e) => e.disabled);
    const downBtn = await page.$('[data-move-clip="2"][data-dir="1"]');
    await downBtn.scrollIntoView();
    await page.click('[data-move-clip="2"][data-dir="1"]');
    await page.waitForFunction(
      (expected) =>
        document.querySelector("#clip-rows tr:nth-child(3) .src")?.textContent === expected,
      { timeout: 5000 },
      fourthSrcBefore,
    );
    const thirdSrcAfter = await page.$eval("#clip-rows tr:nth-child(3) .src", (e) => e.textContent);
    const fourthSrcAfter = await page.$eval("#clip-rows tr:nth-child(4) .src", (e) => e.textContent);
    const totalAfterMove = await page.$eval("#total-duration", (e) => e.textContent);
    const metaAfterMove = await page.$eval("#meta-summary", (e) => e.textContent);
    // 相邻换位后转场 (a,b) 仍在边界 0，(b,c)、(c,d) 休眠：
    // 只剩一个 0.5 秒重叠，总时长 +1.0 秒（PUSH-101：转场
    // 按 id 对跟随、暂时不相邻的保留不丢）。
    const expectedMoveTotal = formatSecs(parseFloat(totalBeforeMove) + 1);
    record(
      "片段下移换位",
      thirdSrcAfter === fourthSrcBefore &&
        fourthSrcAfter === thirdSrcBefore &&
        totalAfterMove === expectedMoveTotal &&
        metaAfterMove.includes("4 个片段") &&
        upDisabledFirst &&
        downDisabledLast,
      `第 3 行 ${thirdSrcBefore} ↔ 第 4 行 ${fourthSrcBefore} 互换，总时长 ${totalBeforeMove} → ${totalAfterMove}（期望 ${expectedMoveTotal}，换位后两条转场休眠、只剩边界 0 一个重叠）；首行 ↑ 与末行 ↓ 置灰：${upDisabledFirst}/${downDisabledLast}`,
    );

    // 5. 从时间线移除：点第 3 个片段的「移除」，片段数 4 → 3，
    //    总时长减去该片段时长，信息区同步更新。删第 3 个片段
    //    （d；PUSH-101：涉及它的转场丢弃，(a,b) 仍在边界 0
    //    留给第 8 步改时长，(b,c) 休眠）。
    const rowsBefore = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const removedDur = await page.$eval('input[data-clip="2"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    const totalBeforeRemove = await page.$eval("#total-duration", (e) => e.textContent);
    const removeBtn = await page.$('[data-del-clip="2"]');
    await removeBtn.scrollIntoView();
    await page.click('[data-del-clip="2"]');
    await page.waitForFunction(() => document.querySelectorAll("#clip-rows tr").length === 3, {
      timeout: 5000,
    });
    const totalAfterRemove = await page.$eval("#total-duration", (e) => e.textContent);
    const metaAfterRemove = await page.$eval("#meta-summary", (e) => e.textContent);
    // 总时长 = 片段之和 − 转场重叠：删第 3 个片段（d）后 b、c
    // 重新相邻，(b,c) 恢复生效——live 重叠从 1 个变 2 个，
    // (c,d) 随 d 丢弃，所以总时长减 3.0 + 0.5 = 3.5 秒
    //（12.5 → 9.0；PUSH-101：休眠转场恢复相邻即恢复）。
    const expectedTotal = formatSecs(parseFloat(totalBeforeRemove) - removedDur - 0.5);
    record(
      "从时间线移除片段",
      rowsBefore === 4 && totalAfterRemove === expectedTotal && metaAfterRemove.includes("3 个片段"),
      `片段行 ${rowsBefore} → 3，总时长 ${totalBeforeRemove} → ${totalAfterRemove}（期望 ${expectedTotal}，移除了 ${removedDur} 秒的片段）`,
    );

    // 7. 复制片段：点第 2 个片段的「复制」，克隆一份插在它之后，
    //    片段数 3 → 4，第 2、3 行素材相同，总时长按复制片段时长增加。
    const rowsBeforeDup = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const dupDur = await page.$eval('input[data-clip="1"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    const dupSrc = await page.$eval("#clip-rows tr:nth-child(2) .src", (e) => e.textContent);
    const totalBeforeDup = await page.$eval("#total-duration", (e) => e.textContent);
    const dupBtn = await page.$('[data-dup-clip="1"]');
    await dupBtn.scrollIntoView();
    await page.click('[data-dup-clip="1"]');
    await page.waitForFunction(() => document.querySelectorAll("#clip-rows tr").length === 4, {
      timeout: 5000,
    });
    const totalAfterDup = await page.$eval("#total-duration", (e) => e.textContent);
    const metaAfterDup = await page.$eval("#meta-summary", (e) => e.textContent);
    const secondSrcAfterDup = await page.$eval("#clip-rows tr:nth-child(2) .src", (e) => e.textContent);
    const thirdSrcAfterDup = await page.$eval("#clip-rows tr:nth-child(3) .src", (e) => e.textContent);
    // 插 1 个片段：复制的片段右边界没有转场、左边界保留，
    // 副本把 b、c 隔开使 (b,c) 休眠——live 重叠从 2 个变 1 个，
    // 总时长加 dupDur + 0.5 秒（PUSH-101：副本不带转场、
    // 原对暂时不相邻即休眠）。
    const expectedDupTotal = formatSecs(parseFloat(totalBeforeDup) + dupDur + 0.5);
    record(
      "复制片段",
      rowsBeforeDup === 3 &&
        totalAfterDup === expectedDupTotal &&
        metaAfterDup.includes("4 个片段") &&
        secondSrcAfterDup === dupSrc &&
        thirdSrcAfterDup === dupSrc,
      `片段行 ${rowsBeforeDup} → 4，总时长 ${totalBeforeDup} → ${totalAfterDup}（期望 ${expectedDupTotal}，复制了 ${dupDur} 秒的 ${dupSrc}）`,
    );

    // 8. 转场时长编辑：改第 1 个转场 0.5 → 1 秒，总时长随转场重叠
    //    变化；改成 3 秒（不小于相邻片段最短时长）时校验报错；
    //    改回 0.5 秒后总时长与校验都恢复。期望值按改前总时长动态算，
    //    不写死：前面移除/复制测到哪两个片段，改前总时长会跟着变。
    const setTransition = (value) =>
      page.$eval(
        'input[data-transition="0"]',
        (input, v) => {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          ).set;
          setter.call(input, v);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        value,
      );
    const transitionInput = await page.$('input[data-transition="0"]');
    await transitionInput.scrollIntoView();
    const totalBeforeTr = await page.$eval("#total-duration", (e) => e.textContent);
    await setTransition("1");
    // 转场 0.5 → 1 秒：重叠多 0.5 秒，总时长少 0.5 秒。
    const expectedTrTotal = formatSecs(parseFloat(totalBeforeTr) - 0.5);
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      expectedTrTotal,
    );
    const totalAfterTr1 = await page.$eval("#total-duration", (e) => e.textContent);
    const extraAfterTr1 = await page.$eval("#extra-summary", (e) => e.textContent);
    const markAfterTr1 = await page.$eval(".transition-mark", (e) => e.textContent);
    // 转场 1 接片段 1 与片段 2，改成 3 秒（不小于两者最短时长）时
    // 本地校验（400ms 防抖）应报“必须小于相邻片段时长”。
    await setTransition("3");
    await page.waitForFunction(
      () => document.querySelector("#validate-result")?.textContent?.includes("片段 1 → 片段 2）的时长 3"),
      { timeout: 5000 },
    );
    const validationBad = await page.$eval("#validate-result", (e) => e.textContent);
    await setTransition("0.5");
    await page.waitForFunction(
      (expected) =>
        document.querySelector("#total-duration")?.textContent === expected &&
        document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
      totalBeforeTr,
    );
    const totalAfterTrBack = await page.$eval("#total-duration", (e) => e.textContent);
    const validationOk = await page.$eval("#validate-result", (e) => e.textContent);
    record(
      "转场时长编辑",
      totalAfterTr1 === expectedTrTotal &&
        extraAfterTr1.includes("1. cross-fade 1s") &&
        markAfterTr1.includes("1s") &&
        validationBad.includes("校验未通过") &&
        validationBad.includes("必须小于相邻片段时长") &&
        totalAfterTrBack === totalBeforeTr &&
        validationOk.includes("校验通过"),
      `转场 0.5 → 1 秒：总时长 ${totalBeforeTr} → ${totalAfterTr1}（期望 ${expectedTrTotal}），摘要 ${extraAfterTr1}，轨道标记 ${markAfterTr1}；改 3 秒校验报错：${validationBad.slice(0, 60)}……；改回 0.5 秒：总时长 ${totalAfterTrBack}，${validationOk.slice(0, 30)}`,
    );

    // 9. 批量设置片段时长：填 4 秒点「全部设为此时长」，行数不变、
    //    每行时长都变成 4 秒，总时长按“各片段时长之和 − 转场重叠”
    //    同步变化；再填 0 与空值点按钮，总时长不变。期望值按改前
    //    行数与转场重叠动态算，不写死。
    const setBatch = (value) =>
      page.$eval(
        "#batch-duration-input",
        (input, v) => {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          ).set;
          setter.call(input, v);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        value,
      );
    const batchBtn = await page.$("#batch-all-btn");
    await batchBtn.scrollIntoView();
    const rowsBeforeBatch = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const totalBeforeBatch = await page.$eval("#total-duration", (e) => e.textContent);
    const overlapBeforeBatch = await page.$$eval('input[data-transition]', (inputs) =>
      inputs.reduce((sum, input) => sum + Number(input.value), 0),
    );
    await setBatch("4");
    await page.click("#batch-all-btn");
    // 全部片段 4 秒：总时长 = 4 × 行数 − 转场重叠。
    const expectedBatchTotal = formatSecs(4 * rowsBeforeBatch - overlapBeforeBatch);
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      expectedBatchTotal,
    );
    const rowsAfterBatch = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const totalAfterBatch = await page.$eval("#total-duration", (e) => e.textContent);
    const dursAfterBatch = await page.$$eval(
      'input[data-field="duration"]',
      (inputs) => inputs.map((input) => input.value),
    );
    const metaAfterBatch = await page.$eval("#meta-summary", (e) => e.textContent);
    // 非法输入：0 与空值点按钮后总时长不变，并给出提示。
    await setBatch("0");
    await page.click("#batch-all-btn");
    await sleep(700);
    const totalAfterZero = await page.$eval("#total-duration", (e) => e.textContent);
    const batchMsgZero = await page.$eval("#batch-msg", (e) => e.textContent);
    await setBatch("");
    await page.click("#batch-all-btn");
    await sleep(700);
    const totalAfterEmpty = await page.$eval("#total-duration", (e) => e.textContent);
    record(
      "批量设置片段时长",
      rowsAfterBatch === rowsBeforeBatch &&
        totalAfterBatch === expectedBatchTotal &&
        dursAfterBatch.length === rowsBeforeBatch &&
        dursAfterBatch.every((v) => v === "4") &&
        metaAfterBatch.includes(`${rowsBeforeBatch} 个片段`) &&
        totalAfterZero === totalAfterBatch &&
        batchMsgZero.includes("大于 0") &&
        totalAfterEmpty === totalAfterBatch,
      `批量设 4 秒：片段行 ${rowsBeforeBatch} → ${rowsAfterBatch}，每行时长 ${dursAfterBatch.join("/")}，总时长 ${totalBeforeBatch} → ${totalAfterBatch}（期望 ${expectedBatchTotal}，转场重叠 ${overlapBeforeBatch} 秒）；填 0 后总时长 ${totalAfterZero}、提示“${batchMsgZero}”；填空后总时长 ${totalAfterEmpty}`,
    );

    // 10. 中点分割片段：点第 2 个片段的「分割」，该片段在中点切
    //     成两段（各为原时长一半），片段数 4 → 5，第 2、3 行素材
    //     相同、时长各为原时长一半；总时长不变（片段时长之和不
    //     变，转场列表不新增，只计前 n−1 个重叠）。
    const rowsBeforeSplit = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const splitDur = await page.$eval('input[data-clip="1"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    const splitSrc = await page.$eval("#clip-rows tr:nth-child(2) .src", (e) => e.textContent);
    const totalBeforeSplit = await page.$eval("#total-duration", (e) => e.textContent);
    const splitBtn = await page.$('[data-split-clip="1"]');
    await splitBtn.scrollIntoView();
    await page.click('[data-split-clip="1"]');
    await page.waitForFunction(() => document.querySelectorAll("#clip-rows tr").length === 5, {
      timeout: 5000,
    });
    const rowsAfterSplit = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const totalAfterSplit = await page.$eval("#total-duration", (e) => e.textContent);
    const metaAfterSplit = await page.$eval("#meta-summary", (e) => e.textContent);
    const secondSrcAfterSplit = await page.$eval("#clip-rows tr:nth-child(2) .src", (e) => e.textContent);
    const thirdSrcAfterSplit = await page.$eval("#clip-rows tr:nth-child(3) .src", (e) => e.textContent);
    const secondDurAfterSplit = await page.$eval('input[data-clip="1"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    const thirdDurAfterSplit = await page.$eval('input[data-clip="2"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    record(
      "中点分割片段",
      rowsBeforeSplit === 4 &&
        rowsAfterSplit === 5 &&
        totalAfterSplit === totalBeforeSplit &&
        metaAfterSplit.includes("5 个片段") &&
        secondSrcAfterSplit === splitSrc &&
        thirdSrcAfterSplit === splitSrc &&
        secondDurAfterSplit === splitDur / 2 &&
        thirdDurAfterSplit === splitDur / 2,
      `片段行 ${rowsBeforeSplit} → ${rowsAfterSplit}，第 2、3 行同为 ${splitSrc}、时长 ${secondDurAfterSplit}/${thirdDurAfterSplit} 秒（原 ${splitDur} 秒一半），总时长 ${totalBeforeSplit} → ${totalAfterSplit}（不变）`,
    );

    // 11. 批量缩放片段时长：填倍数 0.5 点「按比例缩放」，每行
    //     时长都变成原来的一半（毫秒取整），行数不变，
    //     总时长按“各片段时长之和 − 转场重叠”同步变化；再填 0
    //     点按钮，总时长不变并给出提示。期望值按改前各行时长
    //     与转场重叠动态算，不写死。
    const setScale = (value) =>
      page.$eval(
        "#batch-scale-input",
        (input, v) => {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          ).set;
          setter.call(input, v);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        value,
      );
    const scaleBtn = await page.$("#batch-scale-btn");
    await scaleBtn.scrollIntoView();
    const rowsBeforeScale = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const dursBeforeScale = await page.$$eval(
      'input[data-field="duration"]',
      (inputs) => inputs.map((input) => Number(input.value)),
    );
    const totalBeforeScale = await page.$eval("#total-duration", (e) => e.textContent);
    const overlapBeforeScale = await page.$$eval('input[data-transition]', (inputs) =>
      inputs.reduce((sum, input) => sum + Number(input.value), 0),
    );
    await setScale("0.5");
    await page.click("#batch-scale-btn");
    // 每行时长 × 0.5（毫秒取整）：总时长 = 缩放后各行
    // 时长之和 − 转场重叠。
    const scaledDurs = dursBeforeScale.map((d) => Math.round(d * 0.5 * 1000) / 1000);
    const expectedScaleTotal = formatSecs(scaledDurs.reduce((a, b) => a + b, 0) - overlapBeforeScale);
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      expectedScaleTotal,
    );
    const rowsAfterScale = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const totalAfterScale = await page.$eval("#total-duration", (e) => e.textContent);
    const dursAfterScale = await page.$$eval(
      'input[data-field="duration"]',
      (inputs) => inputs.map((input) => Number(input.value)),
    );
    const metaAfterScale = await page.$eval("#meta-summary", (e) => e.textContent);
    // 非法输入：填 0 点按钮后总时长不变，并给出提示。
    await setScale("0");
    await page.click("#batch-scale-btn");
    await sleep(700);
    const totalAfterScaleZero = await page.$eval("#total-duration", (e) => e.textContent);
    const scaleMsgZero = await page.$eval("#batch-msg", (e) => e.textContent);
    record(
      "批量缩放片段时长",
      rowsAfterScale === rowsBeforeScale &&
        totalAfterScale === expectedScaleTotal &&
        dursAfterScale.length === dursBeforeScale.length &&
        dursAfterScale.every((v, i) => v === scaledDurs[i]) &&
        metaAfterScale.includes(`${rowsBeforeScale} 个片段`) &&
        totalAfterScaleZero === totalAfterScale &&
        scaleMsgZero.includes("大于 0"),
      `倍数 0.5：片段行 ${rowsBeforeScale} → ${rowsAfterScale}，每行时长 ${dursBeforeScale.join("/")} → ${dursAfterScale.join("/")}，总时长 ${totalBeforeScale} → ${totalAfterScale}（期望 ${expectedScaleTotal}，转场重叠 ${overlapBeforeScale} 秒）；填 0 后总时长 ${totalAfterScaleZero}、提示“${scaleMsgZero}”`,
    );

    // 12. 片段时长微调：点第 2 个片段的「+0.5s」，该行时长 +0.5 秒，
    //     总时长同步 +0.5 秒；再点「−0.5s」改回原值，总时长恢复；
    //     点第 3 个片段的「−0.5s」把它从 1 秒减到 0.5 秒后，该行的
    //     「−0.5s」置灰（再减会 ≤ 0 秒）。期望值按改前读数动态算。
    const totalBeforeNudge = await page.$eval("#total-duration", (e) => e.textContent);
    const dur2Before = await page.$eval('input[data-clip="1"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    const nudgeUpBtn = await page.$('[data-nudge-clip="1"][data-step="0.5"]');
    await nudgeUpBtn.scrollIntoView();
    await page.click('[data-nudge-clip="1"][data-step="0.5"]');
    const expectedNudgeUpTotal = formatSecs(parseFloat(totalBeforeNudge) + 0.5);
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      expectedNudgeUpTotal,
    );
    const dur2AfterUp = await page.$eval('input[data-clip="1"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    const totalAfterNudgeUp = await page.$eval("#total-duration", (e) => e.textContent);
    await page.click('[data-nudge-clip="1"][data-step="-0.5"]');
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      totalBeforeNudge,
    );
    const dur2AfterDown = await page.$eval('input[data-clip="1"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    const totalAfterNudgeDown = await page.$eval("#total-duration", (e) => e.textContent);
    // 第 3 个片段 1 秒 → 点「−0.5s」变 0.5 秒，总时长 −0.5 秒，
    // 随后该行的「−0.5s」置灰（0.5 秒再减会 ≤ 0 秒）。
    const totalBeforeHalf = await page.$eval("#total-duration", (e) => e.textContent);
    await page.click('[data-nudge-clip="2"][data-step="-0.5"]');
    const expectedHalfTotal = formatSecs(parseFloat(totalBeforeHalf) - 0.5);
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      expectedHalfTotal,
    );
    const dur3AfterHalf = await page.$eval('input[data-clip="2"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    const minusDisabled = await page.$eval(
      '[data-nudge-clip="2"][data-step="-0.5"]',
      (e) => e.disabled,
    );
    const metaAfterNudge = await page.$eval("#meta-summary", (e) => e.textContent);
    record(
      "片段时长微调",
      dur2AfterUp === dur2Before + 0.5 &&
        totalAfterNudgeUp === expectedNudgeUpTotal &&
        dur2AfterDown === dur2Before &&
        totalAfterNudgeDown === totalBeforeNudge &&
        dur3AfterHalf === 0.5 &&
        minusDisabled &&
        metaAfterNudge.includes("5 个片段"),
      `第 2 行 +0.5s：时长 ${dur2Before} → ${dur2AfterUp}，总时长 ${totalBeforeNudge} → ${totalAfterNudgeUp}（期望 ${expectedNudgeUpTotal}）；−0.5s 改回：时长 ${dur2AfterDown}，总时长 ${totalAfterNudgeDown}；第 3 行 −0.5s：时长 1 → ${dur3AfterHalf}，总时长 ${totalBeforeHalf} → ${expectedHalfTotal}，随后「−0.5s」置灰：${minusDisabled}`,
    );

    // 13. 微调步进可配：步进改 1 秒后按钮文案与置灰边界跟着变，
    //     +1s / −1s 加减 1 秒；步进改 0.1 秒后 +0.1s / −0.1s 加减
    //     0.1 秒；最后恢复 0.5 秒。期望值按改前读数动态算。
    const totalBeforeStep = await page.$eval("#total-duration", (e) => e.textContent);
    const dur2BeforeStep = await page.$eval('input[data-clip="1"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    await page.select("#nudge-step-select", "1");
    await page.waitForFunction(
      () => document.querySelector('[data-nudge-clip="1"][data-step="1"]') !== null,
      { timeout: 5000 },
    );
    const step1Label = await page.$eval('[data-nudge-clip="1"][data-step="1"]', (e) =>
      e.textContent.trim(),
    );
    // 第 3 个片段 0.5 秒 ≤ 步进 1 秒，「−1s」应置灰。
    const minus1Disabled = await page.$eval(
      '[data-nudge-clip="2"][data-step="-1"]',
      (e) => e.disabled,
    );
    await page.click('[data-nudge-clip="1"][data-step="1"]');
    const expectedStep1Total = formatSecs(parseFloat(totalBeforeStep) + 1);
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      expectedStep1Total,
    );
    const dur2AfterStep1 = await page.$eval('input[data-clip="1"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    await page.click('[data-nudge-clip="1"][data-step="-1"]');
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      totalBeforeStep,
    );
    const dur2AfterStep1Back = await page.$eval(
      'input[data-clip="1"][data-field="duration"]',
      (e) => Number(e.value),
    );
    await page.select("#nudge-step-select", "0.1");
    await page.waitForFunction(
      () => document.querySelector('[data-nudge-clip="1"][data-step="0.1"]') !== null,
      { timeout: 5000 },
    );
    // 步进 0.1 秒时 0.5 秒片段的「−0.1s」应恢复可用（0.5 > 0.1）。
    const minus01Disabled = await page.$eval(
      '[data-nudge-clip="2"][data-step="-0.1"]',
      (e) => e.disabled,
    );
    await page.click('[data-nudge-clip="1"][data-step="0.1"]');
    const expectedStep01Total = formatSecs(parseFloat(totalBeforeStep) + 0.1);
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      expectedStep01Total,
    );
    const dur2AfterStep01 = await page.$eval('input[data-clip="1"][data-field="duration"]', (e) =>
      Number(e.value),
    );
    await page.click('[data-nudge-clip="1"][data-step="-0.1"]');
    await page.waitForFunction(
      (expected) => document.querySelector("#total-duration")?.textContent === expected,
      { timeout: 5000 },
      totalBeforeStep,
    );
    const dur2AfterStep01Back = await page.$eval(
      'input[data-clip="1"][data-field="duration"]',
      (e) => Number(e.value),
    );
    await page.select("#nudge-step-select", "0.5");
    await page.waitForFunction(
      () => document.querySelector('[data-nudge-clip="1"][data-step="0.5"]') !== null,
      { timeout: 5000 },
    );
    record(
      "微调步进可配",
      step1Label === "+1s" &&
        minus1Disabled &&
        dur2AfterStep1 === dur2BeforeStep + 1 &&
        dur2AfterStep1Back === dur2BeforeStep &&
        !minus01Disabled &&
        dur2AfterStep01 === Math.round((dur2BeforeStep + 0.1) * 1000) / 1000 &&
        dur2AfterStep01Back === dur2BeforeStep,
      `步进 1 秒：按钮文案「${step1Label}」，第 3 行「−1s」置灰：${minus1Disabled}；第 2 行 +1s：时长 ${dur2BeforeStep} → ${dur2AfterStep1}，总时长 ${totalBeforeStep} → ${expectedStep1Total}，−1s 改回 ${dur2AfterStep1Back}；步进 0.1 秒：第 3 行「−0.1s」置灰：${minus01Disabled}；第 2 行 +0.1s：时长 ${dur2BeforeStep} → ${dur2AfterStep01}，总时长 → ${expectedStep01Total}，−0.1s 改回 ${dur2AfterStep01Back}`,
    );

    // 14. 字幕批量平移：重载示例时间线（4 条字幕 0–3 / 3–6 / 6–9 /
    //     9–10.5，总时长 10.5 秒）。PUSH-107：加载后刷新会同时禁
    //     用两个平移按钮（默认 1 秒前后都越界，提示前移原因）；
    //     先把第 1 条开始时间改成 1 秒腾出前移空间，行内改字幕会
    //     刷新平移按钮，前移按钮随之可用；前移 1 秒、后移 1 秒改
    //     回；再后移 1 秒与秒数填 0 时，即时校验已禁用后移按钮，
    //     点按前先恢复按钮可用，才能走到提交时拒绝分支（最后一
    //     道防线）、字幕不变并提示。
    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const readShiftState14 = () =>
      page.$eval("#subtitle-shift-input", (input) => ({
        value: input.value,
        invalid: input.classList.contains("invalid"),
        msg: document.querySelector("#subtitle-shift-msg")?.textContent ?? "",
        backDisabled: document.querySelector("#shift-subtitles-back-btn")?.disabled ?? null,
        fwdDisabled: document.querySelector("#shift-subtitles-forward-btn")?.disabled ?? null,
      }));
    // 加载后刷新：默认 1 秒前后都越界，两个平移按钮都被禁用、
    // 输入框红框、提示位写前移的原因。
    const shiftOnLoad14 = await readShiftState14();
    const readSubStarts = () =>
      page.$$eval('#subtitle-rows input[data-field="start"]', (els) =>
        els.map((e) => Number(e.value)),
      );
    const readSubEnds = () =>
      page.$$eval('#subtitle-rows input[data-field="end"]', (els) =>
        els.map((e) => Number(e.value)),
      );
    await page.$eval('input[data-sub="0"][data-field="start"]', (e) => {
      e.value = "1";
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await sleep(700); // 等防抖校验跑完
    // 行内改字幕后刷新：前移 1 秒变合法，前移按钮恢复可用。
    const shiftAfterEdit14 = await readShiftState14();
    const subsBefore = await readSubStarts();
    await page.click("#shift-subtitles-back-btn");
    await page.waitForFunction(
      () => document.querySelector('input[data-sub="0"][data-field="start"]')?.value === "0",
      { timeout: 5000 },
    );
    const subsAfterBack = await readSubStarts();
    const endsAfterBack = await readSubEnds();
    await page.click("#shift-subtitles-forward-btn");
    await page.waitForFunction(
      () => document.querySelector('input[data-sub="0"][data-field="start"]')?.value === "1",
      { timeout: 5000 },
    );
    const subsAfterForward = await readSubStarts();
    const endsAfterForward = await readSubEnds();
    // 再后移 1 秒：第 4 条 end 会到 11.5 > 10.5，整批拒绝、字幕不变。
    // 即时校验已禁用后移按钮：先恢复可用再点按，才能走到提交时
    // 拒绝分支（点按本身不是测试目标，拒绝提示才是）。
    await page.$eval("#shift-subtitles-forward-btn", (b) => {
      b.disabled = false;
    });
    await page.click("#shift-subtitles-forward-btn");
    await sleep(700);
    const subsAfterReject = await readSubStarts();
    const shiftMsg = await page.$eval("#subtitle-shift-msg", (e) => e.textContent);
    // 秒数填 0：只提示，不改。同样先恢复按钮可用再点按。
    await page.$eval("#subtitle-shift-input", (e) => {
      e.value = "0";
    });
    await page.$eval("#shift-subtitles-forward-btn", (b) => {
      b.disabled = false;
    });
    await page.click("#shift-subtitles-forward-btn");
    await sleep(300);
    const subsAfterZero = await readSubStarts();
    const shiftMsgZero = await page.$eval("#subtitle-shift-msg", (e) => e.textContent);
    record(
      "字幕批量平移",
      shiftOnLoad14.backDisabled === true &&
        shiftOnLoad14.fwdDisabled === true &&
        shiftOnLoad14.invalid &&
        shiftOnLoad14.msg.includes("第 1 条字幕前移后会早于 0 秒") &&
        shiftAfterEdit14.backDisabled === false &&
        shiftAfterEdit14.fwdDisabled === true &&
        JSON.stringify(subsBefore) === "[1,3,6,9]" &&
        JSON.stringify(subsAfterBack) === "[0,2,5,8]" &&
        JSON.stringify(endsAfterBack) === "[2,5,8,9.5]" &&
        JSON.stringify(subsAfterForward) === "[1,3,6,9]" &&
        JSON.stringify(endsAfterForward) === "[3,6,9,10.5]" &&
        JSON.stringify(subsAfterReject) === "[1,3,6,9]" &&
        shiftMsg.includes("超出总时长") &&
        JSON.stringify(subsAfterZero) === "[1,3,6,9]" &&
        shiftMsgZero.includes("大于 0"),
      `加载后刷新：前移禁用 ${shiftOnLoad14.backDisabled}、后移禁用 ${shiftOnLoad14.fwdDisabled}、提示「${shiftOnLoad14.msg}」；改第 1 条开始为 1 秒后：${JSON.stringify(subsBefore)}，前移禁用 ${shiftAfterEdit14.backDisabled}、后移禁用 ${shiftAfterEdit14.fwdDisabled}；前移 1 秒：开始 ${JSON.stringify(subsAfterBack)}、结束 ${JSON.stringify(endsAfterBack)}；后移 1 秒改回：开始 ${JSON.stringify(subsAfterForward)}、结束 ${JSON.stringify(endsAfterForward)}；再后移被拒：${JSON.stringify(subsAfterReject)}，提示「${shiftMsg}」；秒数填 0：${JSON.stringify(subsAfterZero)}，提示「${shiftMsgZero}」`,
    );

    // 15. 批量缩放同步缩放字幕：重载示例时间线，先批量设 4 秒
    //     （总时长 14.5 秒），再 ×0.5：片段 2 秒、总时长 6.5 秒，
    //     字幕同步减半且校验通过；界面时长显示最多 3 位小数；
    //     再 ×0.5 时第 4 条字幕会超出新总时长 2.5 秒，整批拒绝。
    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const setBatch15 = (value) =>
      page.$eval(
        "#batch-duration-input",
        (input, v) => {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          ).set;
          setter.call(input, v);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        value,
      );
    await setBatch15("4");
    await page.click("#batch-all-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "14.5 秒",
      { timeout: 5000 },
    );
    await setScale("0.5");
    await page.click("#batch-scale-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "6.5 秒",
      { timeout: 5000 },
    );
    const dursAfterScaleSubs = await page.$$eval(
      'input[data-field="duration"]',
      (inputs) => inputs.map((input) => Number(input.value)),
    );
    const subsStartsAfterScale = await readSubStarts();
    const subsEndsAfterScale = await readSubEnds();
    await page.waitForFunction(
      () =>
        document.querySelector("#validate-result")?.textContent.includes("校验通过") &&
        document.querySelector("#validate-result")?.textContent.includes("总时长 6.5 秒"),
      { timeout: 5000 },
    );
    const validationAfterScale = await page.$eval("#validate-result", (e) => e.textContent);
    // 界面上所有时长显示：片段/转场/字幕输入框、轨道时长标记、
    // 转场摘要、总时长——都不应出现 4 位以上小数。
    const shownDurations = await page.$$eval(
      'input[data-field="duration"], input[data-transition], #subtitle-rows input[data-field="start"], #subtitle-rows input[data-field="end"]',
      (inputs) => inputs.map((i) => i.value),
    );
    const trackDurTexts = await page.$$eval(".clip-dur", (els) =>
      els.map((e) => e.textContent),
    );
    const extraSummaryAfterScale = await page.$eval("#extra-summary", (e) => e.textContent);
    const totalAfterScaleSubs = await page.$eval("#total-duration", (e) => e.textContent);
    const badFormat = [...shownDurations, ...trackDurTexts, extraSummaryAfterScale, totalAfterScaleSubs].filter(
      (s) => /\d+\.\d{4,}/.test(s),
    );
    // 再 ×0.5：片段会变 1 秒、总时长 2.5 秒，第 4 条字幕按倍数
    // 缩放后末尾 2.625 秒（5.25 × 0.5 → 2.625）> 2.5 秒，整批拒绝。
    await setScale("0.5");
    await page.click("#batch-scale-btn");
    await sleep(700);
    const dursAfterRejectScale = await page.$$eval(
      'input[data-field="duration"]',
      (inputs) => inputs.map((input) => Number(input.value)),
    );
    const totalAfterRejectScale = await page.$eval("#total-duration", (e) => e.textContent);
    const subsStartsAfterReject = await readSubStarts();
    const subsEndsAfterReject = await readSubEnds();
    const scaleRejectMsg = await page.$eval("#batch-msg", (e) => e.textContent);
    record(
      "批量缩放同步缩放字幕",
      JSON.stringify(dursAfterScaleSubs) === "[2,2,2,2]" &&
        JSON.stringify(subsStartsAfterScale) === "[0,1.5,3,4.5]" &&
        JSON.stringify(subsEndsAfterScale) === "[1.5,3,4.5,5.25]" &&
        validationAfterScale.includes("校验通过") &&
        validationAfterScale.includes("总时长 6.5 秒") &&
        badFormat.length === 0 &&
        JSON.stringify(dursAfterRejectScale) === "[2,2,2,2]" &&
        totalAfterRejectScale === "6.5 秒" &&
        JSON.stringify(subsStartsAfterReject) === "[0,1.5,3,4.5]" &&
        JSON.stringify(subsEndsAfterReject) === "[1.5,3,4.5,5.25]" &&
        scaleRejectMsg.includes("超出总时长"),
      `批量设 4 秒后 ×0.5：片段 ${JSON.stringify(dursAfterScaleSubs)}，总时长 ${totalAfterScaleSubs}，字幕开始 ${JSON.stringify(subsStartsAfterScale)}、结束 ${JSON.stringify(subsEndsAfterScale)}，校验「${validationAfterScale.trim().slice(0, 20)}」，超 3 位小数显示：${JSON.stringify(badFormat)}；再 ×0.5 被拒：片段 ${JSON.stringify(dursAfterRejectScale)}、总时长 ${totalAfterRejectScale}、字幕不变，提示「${scaleRejectMsg}」`,
    );

    // 16. 快照式撤销 / 重做：重载示例时间线；空栈时撤销/重做按钮
    //     置灰、Ctrl+Z 无操作；移除片段后撤销回到改前（4 行、10.5
    //     秒）、重做回到改后（3 行、8.5 秒）；Ctrl+Z / Ctrl+Shift+Z
    //     同样生效；新操作清空重做栈；轨道拖拽改时长也能撤销。
    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const undoDisabled0 = await page.$eval("#undo-btn", (e) => e.disabled);
    const redoDisabled0 = await page.$eval("#redo-btn", (e) => e.disabled);
    // 空栈按 Ctrl+Z：无操作、不报错。
    await page.keyboard.down("Control");
    await page.keyboard.press("z");
    await page.keyboard.up("Control");
    await sleep(300);
    const totalEmptyUndo = await page.$eval("#total-duration", (e) => e.textContent);
    const rowsEmptyUndo = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    // 移除第 2 个片段：4 行 → 3 行，总时长 10.5 → 8.5 秒。
    const removeBtn16 = await page.$('[data-del-clip="1"]');
    await removeBtn16.scrollIntoView();
    await page.click('[data-del-clip="1"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "8.5 秒",
      { timeout: 5000 },
    );
    const undoEnabledAfterRemove = await page.$eval("#undo-btn", (e) => !e.disabled);
    const redoDisabledAfterRemove = await page.$eval("#redo-btn", (e) => e.disabled);
    // 点「撤销」：回到 4 行、10.5 秒；重做按钮可用。
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const rowsAfterUndo = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const redoEnabledAfterUndo = await page.$eval("#redo-btn", (e) => !e.disabled);
    // 点「重做」：回到 3 行、8.5 秒。
    await page.click("#redo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "8.5 秒",
      { timeout: 5000 },
    );
    const rowsAfterRedo = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    // Ctrl+Z 撤销、Ctrl+Shift+Z 重做。
    await page.keyboard.down("Control");
    await page.keyboard.press("z");
    await page.keyboard.up("Control");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    await page.keyboard.down("Control");
    await page.keyboard.down("Shift");
    await page.keyboard.press("z");
    await page.keyboard.up("Shift");
    await page.keyboard.up("Control");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "8.5 秒",
      { timeout: 5000 },
    );
    const rowsAfterKeys = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    // 新操作清空重做栈：先撤销回 4 行，再复制第 1 个片段，
    // 重做按钮应重新置灰。
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const redoEnabledBeforeDup = await page.$eval("#redo-btn", (e) => !e.disabled);
    const dupBtn16 = await page.$('[data-dup-clip="0"]');
    await dupBtn16.scrollIntoView();
    await page.click('[data-dup-clip="0"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "14 秒",
      { timeout: 5000 },
    );
    const rowsAfterDup16 = await page.$$eval("#clip-rows tr", (rows) => rows.length);
    const redoDisabledAfterDup = await page.$eval("#redo-btn", (e) => e.disabled);
    // 轨道拖拽改时长也能撤销：拖第 1 个片段手柄 +48px（+1 秒），
    // 总时长 14 → 15 秒；撤销后回到 14 秒。
    const handle16 = await page.$('[data-handle="0"]');
    await handle16.scrollIntoView();
    const box16 = await handle16.boundingBox();
    await page.mouse.move(box16.x + box16.width / 2, box16.y + box16.height / 2);
    await page.mouse.down();
    await page.mouse.move(box16.x + box16.width / 2 + 48, box16.y + box16.height / 2, { steps: 12 });
    await page.mouse.up();
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "15 秒",
      { timeout: 5000 },
    );
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "14 秒",
      { timeout: 5000 },
    );
    const totalAfterDragUndo = await page.$eval("#total-duration", (e) => e.textContent);
    record(
      "快照式撤销 / 重做",
      undoDisabled0 &&
        redoDisabled0 &&
        totalEmptyUndo === "10.5 秒" &&
        rowsEmptyUndo === 4 &&
        undoEnabledAfterRemove &&
        redoDisabledAfterRemove &&
        rowsAfterUndo === 4 &&
        redoEnabledAfterUndo &&
        rowsAfterRedo === 3 &&
        rowsAfterKeys === 3 &&
        redoEnabledBeforeDup &&
        rowsAfterDup16 === 5 &&
        redoDisabledAfterDup &&
        totalAfterDragUndo === "14 秒",
      `初载入：撤销/重处置灰 ${undoDisabled0}/${redoDisabled0}；空栈 Ctrl+Z：总时长 ${totalEmptyUndo}、行数 ${rowsEmptyUndo}；移除后撤销可用 ${undoEnabledAfterRemove}、重处置灰 ${redoDisabledAfterRemove}；按钮撤销 → ${rowsAfterUndo} 行、重做可用 ${redoEnabledAfterUndo}；按钮重做 → ${rowsAfterRedo} 行；键盘 Ctrl+Z / Ctrl+Shift+Z → ${rowsAfterKeys} 行；撤销后重做可用 ${redoEnabledBeforeDup}，新复制 → ${rowsAfterDup16} 行、重处置灰 ${redoDisabledAfterDup}；拖拽 +1 秒后撤销 → 总时长 ${totalAfterDragUndo}`,
    );

    // 17. 转场类型选择：重载示例时间线；第 1 个转场改成左擦除后
    //     总时长不变、校验通过、摘要与轨道标记同步；再改成淡入
    //     黑场同样不变；点两次撤销依次回到左擦除、交叉淡化。
    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const setTransitionType = (value) =>
      page.$eval(
        'select[data-transition-type="0"]',
        (select, v) => {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLSelectElement.prototype,
            "value",
          ).set;
          setter.call(select, v);
          select.dispatchEvent(new Event("change", { bubbles: true }));
        },
        value,
      );
    const typeOptions = await page.$$eval(
      'select[data-transition-type="0"] option',
      (opts) => opts.map((o) => o.value),
    );
    await setTransitionType("wipe-left");
    await page.waitForFunction(
      () =>
        document.querySelector("#extra-summary")?.textContent?.includes("wipe-left") &&
        document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const extraAfterWipe = await page.$eval("#extra-summary", (e) => e.textContent);
    const markAfterWipe = await page.$eval(".transition-mark", (e) => e.textContent);
    await page.waitForFunction(
      () => document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
    );
    const validationAfterWipe = await page.$eval("#validate-result", (e) => e.textContent);
    await setTransitionType("fade-black");
    await page.waitForFunction(
      () => document.querySelector("#extra-summary")?.textContent?.includes("fade-black"),
      { timeout: 5000 },
    );
    const extraAfterBlack = await page.$eval("#extra-summary", (e) => e.textContent);
    const totalAfterBlack = await page.$eval("#total-duration", (e) => e.textContent);
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#extra-summary")?.textContent?.includes("wipe-left"),
      { timeout: 5000 },
    );
    const extraAfterUndo1 = await page.$eval("#extra-summary", (e) => e.textContent);
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#extra-summary")?.textContent?.includes("cross-fade"),
      { timeout: 5000 },
    );
    const extraAfterUndo2 = await page.$eval("#extra-summary", (e) => e.textContent);
    record(
      "转场类型选择",
      typeOptions.length === 6 &&
        typeOptions.includes("cross-fade") &&
        typeOptions.includes("fade-black") &&
        typeOptions.includes("wipe-left") &&
        extraAfterWipe.includes("1. wipe-left 0.5s") &&
        markAfterWipe.includes("wipe-left") &&
        validationAfterWipe.includes("校验通过") &&
        extraAfterBlack.includes("1. fade-black 0.5s") &&
        totalAfterBlack === "10.5 秒" &&
        extraAfterUndo1.includes("wipe-left") &&
        extraAfterUndo2.includes("cross-fade"),
      `下拉框选项：${typeOptions.join("/")}；改左擦除：摘要 ${extraAfterWipe}，轨道标记 ${markAfterWipe}，${validationAfterWipe.slice(0, 20)}；改淡入黑场：摘要 ${extraAfterBlack}，总时长 ${totalAfterBlack}；两次撤销 → ${extraAfterUndo1} → ${extraAfterUndo2}`,
    );

    // 18. 拖拽毫秒精度：重载示例时间线；第 1 个片段手柄右移 5px
    //     （≈ +0.104 秒），时长应变成 3.104 秒、总时长 10.604 秒——
    //     不再吸附到 0.1 秒网格（旧行为会变成 3.1 秒）。
    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const handle18 = await page.$('[data-handle="0"]');
    await handle18.scrollIntoView();
    const box18 = await handle18.boundingBox();
    await page.mouse.move(box18.x + box18.width / 2, box18.y + box18.height / 2);
    await page.mouse.down();
    await page.mouse.move(box18.x + box18.width / 2 + 5, box18.y + box18.height / 2, { steps: 12 });
    await page.mouse.up();
    await sleep(700); // 等 400ms 防抖校验跑完
    const totalAfterMsDrag = await page.$eval("#total-duration", (e) => e.textContent);
    const durInput18 = await page.$eval('input[data-clip="0"][data-field="duration"]', (e) => e.value);
    record(
      "拖拽毫秒精度",
      totalAfterMsDrag === "10.604 秒" && durInput18 === "3.104",
      `总时长 10.5 秒 → ${totalAfterMsDrag}，表格时长输入框 = ${durInput18}（期望 10.604 秒 / 3.104）`,
    );

    // 19. 多轨道时间线：上传双轨 timeline.json。
    const twoTrackFile = join(tmpdir(), "agent-cut-two-track.json");
    writeFileSync(
      twoTrackFile,
      JSON.stringify({
        "agent-cut-project": 1,
        title: "双轨测试",
        aspect: "9:16",
        fps: 30,
        tracks: [
          { id: "v1", kind: "video", name: "V1" },
          { id: "v2", kind: "video", name: "V2" },
        ],
        clips: [
          { src: "a.webp", duration: 3, track: "v1", caption: "主轨1" },
          { src: "b.webp", duration: 3, track: "v1", caption: "主轨2" },
          { src: "c.webp", duration: 10, track: "v2", caption: "叠加" },
        ],
        transitions: [{ type: "cross-fade", duration: 0.5 }],
        bgm: null,
        subtitles: [],
      }),
    );
    const fileInput = await page.$("#file-input");
    await fileInput.uploadFile(twoTrackFile);
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "5.5 秒",
      { timeout: 5000 },
    );
    const laneIds = await page.$$eval("[data-lane]", (els) => els.map((e) => e.dataset.lane));
    const laneHeads = await page.$$eval(".track-lane-head", (els) => els.map((e) => e.textContent));
    const laneCounts = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    record(
      "多轨道：双轨加载后两行、总时长只计主轨",
      laneIds.join(",") === "v1,v2" &&
        laneHeads[0].includes("V1") &&
        laneHeads[0].includes("主轨") &&
        laneHeads[1].includes("V2") &&
        laneCounts.join(",") === "2,1",
      `轨道行：${laneIds.join(",")}（${laneHeads.join(" / ")}），每行片段数：${laneCounts.join(",")}，总时长 5.5 秒（v2 的 10 秒不计入）`,
    );

    // 下拉框把第 3 个片段（v2，无转场）换到 v1：总时长 5.5 → 15.5 秒。
    await page.select('select[data-clip-track="2"]', "v1");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "15.5 秒",
      { timeout: 5000 },
    );
    const laneCountsAfterMove = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    const emptyHint = await page.$eval('[data-lane="v2"] .lane-empty', (e) => e.textContent);
    record(
      "多轨道：下拉框跨轨移动",
      laneCountsAfterMove.join(",") === "3,0" && emptyHint.includes("空轨道"),
      `换轨后每行片段数：${laneCountsAfterMove.join(",")}，总时长 15.5 秒，v2 行显示“${emptyHint}”`,
    );

    // 撤销回到双轨状态。
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "5.5 秒",
      { timeout: 5000 },
    );
    const laneCountsAfterUndo = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    record(
      "多轨道：跨轨移动可撤销",
      laneCountsAfterUndo.join(",") === "2,1",
      `撤销后每行片段数：${laneCountsAfterUndo.join(",")}，总时长回到 5.5 秒`,
    );

    // 拖拽第 1 个片段（带转场）到 v2 行：应被拒绝，分布与总时长不变。
    const block0 = await page.$('[data-track-clip="0"]');
    await block0.scrollIntoView();
    const box0 = await block0.boundingBox();
    const laneV2 = await page.$('[data-lane="v2"]');
    await laneV2.scrollIntoView();
    const boxV2 = await laneV2.boundingBox();
    await page.mouse.move(box0.x + box0.width / 2, box0.y + box0.height / 2);
    await page.mouse.down();
    await page.mouse.move(boxV2.x + boxV2.width / 2, boxV2.y + boxV2.height / 2, { steps: 12 });
    await page.mouse.up();
    await sleep(700);
    const loadMsgAfterDrag = await page.$eval("#load-msg", (e) => e.textContent);
    const totalAfterReject = await page.$eval("#total-duration", (e) => e.textContent);
    const laneCountsAfterReject = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    record(
      "多轨道：带转场的片段拖拽跨轨被拒绝",
      loadMsgAfterDrag.includes("被拒绝") &&
        loadMsgAfterDrag.includes("转场") &&
        totalAfterReject === "5.5 秒" &&
        laneCountsAfterReject.join(",") === "2,1",
      `提示：“${loadMsgAfterDrag}”，总时长仍 ${totalAfterReject}，每行片段数仍 ${laneCountsAfterReject.join(",")}`,
    );

    // 落点拖拽：第 3 个片段（v2 叠加轨 10 秒，无转场）向右拖 96px
    // （= +2 秒），落到 v2 的 2 秒处：块前留出 96px 空白，总时长
    // 仍 5.5 秒；撤销后空白消失。
    const block2 = await page.$('[data-track-clip="2"]');
    await block2.scrollIntoView();
    const box2 = await block2.boundingBox();
    const clipsBoxBefore = await (
      await page.$('[data-lane="v2"] .track-lane-clips')
    ).boundingBox();
    const gapBefore = box2.x - clipsBoxBefore.x;
    await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
    await page.mouse.down();
    await page.mouse.move(box2.x + box2.width / 2 + 96, box2.y + box2.height / 2, { steps: 12 });
    await page.mouse.up();
    await sleep(700);
    const box2After = await (await page.$('[data-track-clip="2"]')).boundingBox();
    const clipsBoxAfter = await (
      await page.$('[data-lane="v2"] .track-lane-clips')
    ).boundingBox();
    const gapAfter = box2After.x - clipsBoxAfter.x;
    const totalAfterPlace = await page.$eval("#total-duration", (e) => e.textContent);
    await page.click("#undo-btn");
    await sleep(500);
    const box2Undo = await (await page.$('[data-track-clip="2"]')).boundingBox();
    const clipsBoxUndo = await (
      await page.$('[data-lane="v2"] .track-lane-clips')
    ).boundingBox();
    const gapUndo = box2Undo.x - clipsBoxUndo.x;
    record(
      "多轨道：落点拖拽 +2 秒",
      Math.abs(gapBefore) < 3 &&
        Math.abs(gapAfter - 96) < 3 &&
        totalAfterPlace === "5.5 秒" &&
        Math.abs(gapUndo) < 3,
      `拖前空白 ${gapBefore.toFixed(1)}px，拖后空白 ${gapAfter.toFixed(1)}px（期望 96px），总时长 ${totalAfterPlace}，撤销后空白 ${gapUndo.toFixed(1)}px`,
    );

    // 22. 主轨落点拖拽：第 3 个片段（v2 叠加轨 10 秒，无转场）向
    // 下拖到 v1 行、再向右 288px（= +6 秒），落到主轨 6 秒处：
    // 主轨原在 5.5 秒结束，留 0.5 秒空隙（24px）；v1 行 3 个片
    // 段、v2 行变空，总时长 5.5 → 16 秒；撤销后回到 5.5 秒。
    const block2Main = await page.$('[data-track-clip="2"]');
    await block2Main.scrollIntoView();
    const box2Main = await block2Main.boundingBox();
    const laneV1 = await page.$('[data-lane="v1"]');
    await laneV1.scrollIntoView();
    const boxV1 = await laneV1.boundingBox();
    await page.mouse.move(box2Main.x + box2Main.width / 2, box2Main.y + box2Main.height / 2);
    await page.mouse.down();
    await page.mouse.move(box2Main.x + box2Main.width / 2 + 288, boxV1.y + boxV1.height / 2, {
      steps: 12,
    });
    await page.mouse.up();
    await sleep(700);
    const totalAfterMainPlace = await page.$eval("#total-duration", (e) => e.textContent);
    const laneCountsAfterMainPlace = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    const gapV1 = await page.$('[data-lane="v1"] .clip-gap');
    const gapV1Width = gapV1
      ? await page.$eval('[data-lane="v1"] .clip-gap', (e) => e.getBoundingClientRect().width)
      : -1;
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "5.5 秒",
      { timeout: 5000 },
    );
    const laneCountsAfterMainUndo = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    record(
      "多轨道：落点拖拽到主轨 6 秒处、留 0.5 秒空隙",
      totalAfterMainPlace === "16 秒" &&
        laneCountsAfterMainPlace.join(",") === "3,0" &&
        gapV1 !== null &&
        Math.abs(gapV1Width - 24) < 3 &&
        laneCountsAfterMainUndo.join(",") === "2,1",
      `拖后总时长 ${totalAfterMainPlace}，每行片段数：${laneCountsAfterMainPlace.join(",")}，v1 行空隙块宽 ${gapV1Width.toFixed(1)}px（期望 24px），撤销后每行片段数：${laneCountsAfterMainUndo.join(",")}、总时长回到 5.5 秒`,
    );

    // 23. 拖拽幽灵块：同轨右拖时幽灵块跟随在落点处，松手即消失；
    //     跨轨拖到主轨时幽灵块出现在主轨行；带转场的片段拖跨轨时
    //     幽灵块变红虚线框、松手被拒绝；只挪 2px 时不出现幽灵块。
    // A. 同轨：v2 上第 3 个片段（10 秒）向右拖 96px（+2 秒），拖动
    //    中 v2 行幽灵块左偏移 96px、宽 480px；松手后幽灵块消失、
    //    块前留出 96px 空白，总时长仍 5.5 秒；撤销后空白消失。
    const ghostBlock = await page.$('[data-track-clip="2"]');
    await ghostBlock.scrollIntoView();
    const ghostBox = await ghostBlock.boundingBox();
    const ghostClipsV2 = await (
      await page.$('[data-lane="v2"] .track-lane-clips')
    ).boundingBox();
    await page.mouse.move(ghostBox.x + ghostBox.width / 2, ghostBox.y + ghostBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(ghostBox.x + ghostBox.width / 2 + 96, ghostBox.y + ghostBox.height / 2, {
      steps: 12,
    });
    await sleep(300);
    const ghostMid = await page.$('[data-lane="v2"] .drag-ghost');
    const ghostMidBox = ghostMid ? await ghostMid.boundingBox() : null;
    const ghostMidLeft = ghostMidBox ? ghostMidBox.x - ghostClipsV2.x : -1;
    const ghostMidWidth = ghostMidBox ? ghostMidBox.width : -1;
    await page.mouse.up();
    await sleep(700);
    const ghostAfterDrop = await page.$(".drag-ghost");
    const ghostBoxAfter = await (await page.$('[data-track-clip="2"]')).boundingBox();
    const ghostClipsAfter = await (
      await page.$('[data-lane="v2"] .track-lane-clips')
    ).boundingBox();
    const ghostGapAfter = ghostBoxAfter.x - ghostClipsAfter.x;
    const ghostTotalAfter = await page.$eval("#total-duration", (e) => e.textContent);
    await page.click("#undo-btn");
    await sleep(500);
    const ghostBoxUndo = await (await page.$('[data-track-clip="2"]')).boundingBox();
    const ghostClipsUndo = await (
      await page.$('[data-lane="v2"] .track-lane-clips')
    ).boundingBox();
    const ghostGapUndo = ghostBoxUndo.x - ghostClipsUndo.x;
    record(
      "拖拽幽灵块：同轨右拖 96px 时幽灵块在落点处、松手消失",
      ghostMid !== null &&
        Math.abs(ghostMidLeft - 96) < 3 &&
        Math.abs(ghostMidWidth - 480) < 3 &&
        ghostAfterDrop === null &&
        Math.abs(ghostGapAfter - 96) < 3 &&
        ghostTotalAfter === "5.5 秒" &&
        Math.abs(ghostGapUndo) < 3,
      `拖动中幽灵块左偏移 ${ghostMidLeft.toFixed(1)}px（期望 96px）、宽 ${ghostMidWidth.toFixed(1)}px（期望 480px），松手后幽灵块：${ghostAfterDrop === null ? "已消失" : "还在"}，块前空白 ${ghostGapAfter.toFixed(1)}px，总时长 ${ghostTotalAfter}，撤销后空白 ${ghostGapUndo.toFixed(1)}px`,
    );

    // B. 跨轨：同一片段向下拖到 v1 行、再向右 288px（+6 秒），拖动
    //    中幽灵块出现在 v1 行 342px 处（144 块 + 30 转场标记 + 144
    //    块 + 24 空白；PUSH-109 前的 秒数 × 48 近似会给 288px）；松手落到
    //    主轨 6 秒处，总时长 5.5 → 16 秒，幽灵块消失；撤销后回到 5.5 秒、两行 2,1。
    const ghostBlockMain = await page.$('[data-track-clip="2"]');
    await ghostBlockMain.scrollIntoView();
    const ghostBoxMain = await ghostBlockMain.boundingBox();
    const laneV1Ghost = await page.$('[data-lane="v1"]');
    await laneV1Ghost.scrollIntoView();
    const boxV1Ghost = await laneV1Ghost.boundingBox();
    const clipsV1Ghost = await (
      await page.$('[data-lane="v1"] .track-lane-clips')
    ).boundingBox();
    await page.mouse.move(
      ghostBoxMain.x + ghostBoxMain.width / 2,
      ghostBoxMain.y + ghostBoxMain.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(ghostBoxMain.x + ghostBoxMain.width / 2 + 288, boxV1Ghost.y + boxV1Ghost.height / 2, {
      steps: 12,
    });
    await sleep(300);
    const ghostMainMid = await page.$('[data-lane="v1"] .drag-ghost');
    const ghostMainMidBox = ghostMainMid ? await ghostMainMid.boundingBox() : null;
    const ghostMainMidLeft = ghostMainMidBox ? ghostMainMidBox.x - clipsV1Ghost.x : -1;
    await page.mouse.up();
    await sleep(700);
    const ghostMainAfter = await page.$(".drag-ghost");
    const ghostTotalMain = await page.$eval("#total-duration", (e) => e.textContent);
    const ghostCountsMain = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "5.5 秒",
      { timeout: 5000 },
    );
    record(
      "拖拽幽灵块：跨轨拖到主轨 6 秒处时幽灵块在 v1 行 342px 处",
      ghostMainMid !== null &&
        Math.abs(ghostMainMidLeft - 342) < 3 &&
        ghostMainAfter === null &&
        ghostTotalMain === "16 秒" &&
        ghostCountsMain.join(",") === "3,0",
      `拖动中 v1 行幽灵块左偏移 ${ghostMainMidLeft.toFixed(1)}px（期望 342px），松手后幽灵块：${ghostMainAfter === null ? "已消失" : "还在"}，总时长 ${ghostTotalMain}，每行片段数：${ghostCountsMain.join(",")}，撤销后回到 5.5 秒`,
    );

    // C. 无效落点：带转场的第 1 个片段往下拖到 v2 行，幽灵块变红虚
    //    线框；松手被拒绝、分布与总时长不变，幽灵块消失。
    const ghostBlockBad = await page.$('[data-track-clip="0"]');
    await ghostBlockBad.scrollIntoView();
    const ghostBoxBad = await ghostBlockBad.boundingBox();
    const laneV2Ghost = await page.$('[data-lane="v2"]');
    await laneV2Ghost.scrollIntoView();
    const boxV2Ghost = await laneV2Ghost.boundingBox();
    await page.mouse.move(ghostBoxBad.x + ghostBoxBad.width / 2, ghostBoxBad.y + ghostBoxBad.height / 2);
    await page.mouse.down();
    await page.mouse.move(ghostBoxBad.x + ghostBoxBad.width / 2, boxV2Ghost.y + boxV2Ghost.height / 2, {
      steps: 12,
    });
    await sleep(300);
    const ghostBadMid = await page.$('[data-lane="v2"] .drag-ghost.ghost-invalid');
    await page.mouse.up();
    await sleep(500);
    const ghostBadMsg = await page.$eval("#load-msg", (e) => e.textContent);
    const ghostBadTotal = await page.$eval("#total-duration", (e) => e.textContent);
    const ghostBadCounts = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    const ghostBadAfter = await page.$(".drag-ghost");
    record(
      "拖拽幽灵块：带转场的片段拖跨轨时幽灵块变红、松手被拒绝",
      ghostBadMid !== null &&
        ghostBadMsg.includes("被拒绝") &&
        ghostBadMsg.includes("转场") &&
        ghostBadTotal === "5.5 秒" &&
        ghostBadCounts.join(",") === "2,1" &&
        ghostBadAfter === null,
      `拖动中 v2 行红虚线幽灵块：${ghostBadMid === null ? "无" : "有"}，提示：“${ghostBadMsg}”，总时长仍 ${ghostBadTotal}，每行片段数仍 ${ghostBadCounts.join(",")}，松手后幽灵块：${ghostBadAfter === null ? "已消失" : "还在"}`,
    );

    // D. 只挪 2px（4px 阈值内）：不出现幽灵块，松手后什么都不变。
    const ghostBlockTiny = await page.$('[data-track-clip="2"]');
    await ghostBlockTiny.scrollIntoView();
    const ghostBoxTiny = await ghostBlockTiny.boundingBox();
    await page.mouse.move(
      ghostBoxTiny.x + ghostBoxTiny.width / 2,
      ghostBoxTiny.y + ghostBoxTiny.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(ghostBoxTiny.x + ghostBoxTiny.width / 2 + 2, ghostBoxTiny.y + ghostBoxTiny.height / 2, {
      steps: 4,
    });
    await sleep(300);
    const ghostTinyMid = await page.$(".drag-ghost");
    await page.mouse.up();
    await sleep(500);
    const ghostTinyTotal = await page.$eval("#total-duration", (e) => e.textContent);
    const ghostTinyBox = await (await page.$('[data-track-clip="2"]')).boundingBox();
    const ghostTinyClips = await (
      await page.$('[data-lane="v2"] .track-lane-clips')
    ).boundingBox();
    const ghostTinyGap = ghostTinyBox.x - ghostTinyClips.x;
    record(
      "拖拽幽灵块：只挪 2px 时不出现幽灵块、松手无变化",
      ghostTinyMid === null &&
        ghostTinyTotal === "5.5 秒" &&
        Math.abs(ghostTinyGap) < 3,
      `拖动中幽灵块：${ghostTinyMid === null ? "无" : "有"}，松手后总时长 ${ghostTinyTotal}、块前空白 ${ghostTinyGap.toFixed(1)}px`,
    );

    // 24. 空白段底色（PUSH-90）：颜色选择器改成 #1a2b3c 后校验
    //     仍通过；点「恢复黑色」后选择器回到 #000000、校验通过。
    await page.$eval("#gap-color-input", (e) => {
      const input = e;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "#1a2b3c");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      () =>
        document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
    );
    const gapColorAfterSet = await page.$eval("#gap-color-input", (e) => e.value);
    const validationAfterGapSet = await page.$eval("#validate-result", (e) => e.textContent);
    await page.click("#gap-color-clear-btn");
    await sleep(600);
    const gapColorAfterClear = await page.$eval("#gap-color-input", (e) => e.value);
    const validationAfterGapClear = await page.$eval("#validate-result", (e) => e.textContent);
    record(
      "空白段底色：选色 #1a2b3c 后校验通过、恢复黑色后回到 #000000",
      gapColorAfterSet === "#1a2b3c" &&
        validationAfterGapSet.includes("校验通过") &&
        gapColorAfterClear === "#000000" &&
        validationAfterGapClear.includes("校验通过"),
      `选色后输入框 ${gapColorAfterSet}、${validationAfterGapSet.slice(0, 20)}；恢复后输入框 ${gapColorAfterClear}、${validationAfterGapClear.slice(0, 20)}`,
    );

    // 25. 空白段底色 hex 输入（PUSH-91）：文本框输合法 #ff8800 后
    //     颜色选择器同步、校验通过；输非法值文本框标红、选择器不变；
    //     失焦（change）后恢复为当前值；点「恢复黑色」后两框都回到
    //     #000000。
    const setHex = async (v) => {
      await page.$eval(
        "#gap-color-hex-input",
        (e, val) => {
          const input = e;
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          )?.set;
          setter?.call(input, val);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        v,
      );
    };
    await setHex("#ff8800");
    await page.waitForFunction(
      () =>
        document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
    );
    const pickerAfterHex = await page.$eval("#gap-color-input", (e) => e.value);
    const validationAfterHex = await page.$eval("#validate-result", (e) => e.textContent);
    await setHex("red");
    await sleep(600);
    const hexInvalid = await page.$eval("#gap-color-hex-input", (e) =>
      e.classList.contains("invalid"),
    );
    const pickerAfterBadHex = await page.$eval("#gap-color-input", (e) => e.value);
    await page.$eval("#gap-color-hex-input", (e) => {
      e.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const hexAfterRevert = await page.$eval("#gap-color-hex-input", (e) => e.value);
    const hexInvalidAfterRevert = await page.$eval("#gap-color-hex-input", (e) =>
      e.classList.contains("invalid"),
    );
    await page.click("#gap-color-clear-btn");
    await sleep(600);
    const hexAfterClear = await page.$eval("#gap-color-hex-input", (e) => e.value);
    const pickerAfterHexClear = await page.$eval("#gap-color-input", (e) => e.value);
    record(
      "空白段底色 hex 输入：输 #ff8800 同步选择器、非法标红且不写入、失焦恢复、恢复黑色同步",
      pickerAfterHex === "#ff8800" &&
        validationAfterHex.includes("校验通过") &&
        hexInvalid === true &&
        pickerAfterBadHex === "#ff8800" &&
        hexAfterRevert === "#ff8800" &&
        hexInvalidAfterRevert === false &&
        hexAfterClear === "#000000" &&
        pickerAfterHexClear === "#000000",
      `合法后选择器 ${pickerAfterHex}；非法标红 ${hexInvalid}、选择器仍 ${pickerAfterBadHex}；失焦恢复 ${hexAfterRevert}；清除后 hex ${hexAfterClear}、选择器 ${pickerAfterHexClear}`,
    );

    // 26. 标题卡底色（PUSH-92）：颜色选择器改成 #1a2b3c 后校验
    //     仍通过；hex 文本框输合法 #ff8800 后选择器同步、校验通过；
    //     输非法值文本框标红、选择器不变；失焦（change）后恢复为
    //     当前值；点「清除底色」后两框都回到 #000000。
    await page.$eval("#title-card-color-input", (e) => {
      const input = e;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "#1a2b3c");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      () =>
        document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
    );
    const titleCardAfterSet = await page.$eval("#title-card-color-input", (e) => e.value);
    const validationAfterTitleCardSet = await page.$eval("#validate-result", (e) => e.textContent);
    const setTitleCardHex = async (v) => {
      await page.$eval(
        "#title-card-color-hex-input",
        (e, val) => {
          const input = e;
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          )?.set;
          setter?.call(input, val);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        v,
      );
    };
    await setTitleCardHex("#ff8800");
    await page.waitForFunction(
      () =>
        document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
    );
    const titlePickerAfterHex = await page.$eval("#title-card-color-input", (e) => e.value);
    const validationAfterTitleHex = await page.$eval("#validate-result", (e) => e.textContent);
    await setTitleCardHex("red");
    await sleep(600);
    const titleHexInvalid = await page.$eval("#title-card-color-hex-input", (e) =>
      e.classList.contains("invalid"),
    );
    const titlePickerAfterBadHex = await page.$eval("#title-card-color-input", (e) => e.value);
    await page.$eval("#title-card-color-hex-input", (e) => {
      e.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const titleHexAfterRevert = await page.$eval("#title-card-color-hex-input", (e) => e.value);
    const titleHexInvalidAfterRevert = await page.$eval("#title-card-color-hex-input", (e) =>
      e.classList.contains("invalid"),
    );
    await page.click("#title-card-color-clear-btn");
    await sleep(600);
    const titleHexAfterClear = await page.$eval("#title-card-color-hex-input", (e) => e.value);
    const titlePickerAfterClear = await page.$eval("#title-card-color-input", (e) => e.value);
    record(
      "标题卡底色：选色 #1a2b3c 校验通过、输 #ff8800 同步选择器、非法标红且不写入、失焦恢复、清除底色同步",
      titleCardAfterSet === "#1a2b3c" &&
        validationAfterTitleCardSet.includes("校验通过") &&
        titlePickerAfterHex === "#ff8800" &&
        validationAfterTitleHex.includes("校验通过") &&
        titleHexInvalid === true &&
        titlePickerAfterBadHex === "#ff8800" &&
        titleHexAfterRevert === "#ff8800" &&
        titleHexInvalidAfterRevert === false &&
        titleHexAfterClear === "#000000" &&
        titlePickerAfterClear === "#000000",
      `选色后 ${titleCardAfterSet}；合法 hex 后选择器 ${titlePickerAfterHex}；非法标红 ${titleHexInvalid}、选择器仍 ${titlePickerAfterBadHex}；失焦恢复 ${titleHexAfterRevert}；清除后 hex ${titleHexAfterClear}、选择器 ${titlePickerAfterClear}`,
    );

    // 27. 字幕底色（PUSH-93，与标题卡底色同交互）：颜色选择器改成
    //     #1a2b3c 后校验仍通过；hex 文本框输合法 #ff8800 后选择器同
    //     步、校验通过；输非法值文本框标红、选择器不变；失焦
    //     （change）后恢复为当前值；点「清除底色」后两框都回到
    //     #000000。
    await page.$eval("#subtitle-bg-color-input", (e) => {
      const input = e;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "#1a2b3c");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.waitForFunction(
      () =>
        document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
    );
    const subtitleBgAfterSet = await page.$eval("#subtitle-bg-color-input", (e) => e.value);
    const validationAfterSubtitleBgSet = await page.$eval("#validate-result", (e) => e.textContent);
    const setSubtitleBgHex = async (v) => {
      await page.$eval(
        "#subtitle-bg-color-hex-input",
        (e, val) => {
          const input = e;
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          )?.set;
          setter?.call(input, val);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        v,
      );
    };
    await setSubtitleBgHex("#ff8800");
    await page.waitForFunction(
      () =>
        document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
    );
    const subtitleBgPickerAfterHex = await page.$eval("#subtitle-bg-color-input", (e) => e.value);
    const validationAfterSubtitleBgHex = await page.$eval("#validate-result", (e) => e.textContent);
    await setSubtitleBgHex("red");
    await sleep(600);
    const subtitleBgHexInvalid = await page.$eval("#subtitle-bg-color-hex-input", (e) =>
      e.classList.contains("invalid"),
    );
    const subtitleBgPickerAfterBadHex = await page.$eval("#subtitle-bg-color-input", (e) => e.value);
    await page.$eval("#subtitle-bg-color-hex-input", (e) => {
      e.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const subtitleBgHexAfterRevert = await page.$eval("#subtitle-bg-color-hex-input", (e) => e.value);
    const subtitleBgHexInvalidAfterRevert = await page.$eval("#subtitle-bg-color-hex-input", (e) =>
      e.classList.contains("invalid"),
    );
    await page.click("#subtitle-bg-color-clear-btn");
    await sleep(600);
    const subtitleBgHexAfterClear = await page.$eval("#subtitle-bg-color-hex-input", (e) => e.value);
    const subtitleBgPickerAfterClear = await page.$eval("#subtitle-bg-color-input", (e) => e.value);
    record(
      "字幕底色：选色 #1a2b3c 校验通过、输 #ff8800 同步选择器、非法标红且不写入、失焦恢复、清除底色同步",
      subtitleBgAfterSet === "#1a2b3c" &&
        validationAfterSubtitleBgSet.includes("校验通过") &&
        subtitleBgPickerAfterHex === "#ff8800" &&
        validationAfterSubtitleBgHex.includes("校验通过") &&
        subtitleBgHexInvalid === true &&
        subtitleBgPickerAfterBadHex === "#ff8800" &&
        subtitleBgHexAfterRevert === "#ff8800" &&
        subtitleBgHexInvalidAfterRevert === false &&
        subtitleBgHexAfterClear === "#000000" &&
        subtitleBgPickerAfterClear === "#000000",
      `选色后 ${subtitleBgAfterSet}；合法 hex 后选择器 ${subtitleBgPickerAfterHex}；非法标红 ${subtitleBgHexInvalid}、选择器仍 ${subtitleBgPickerAfterBadHex}；失焦恢复 ${subtitleBgHexAfterRevert}；清除后 hex ${subtitleBgHexAfterClear}、选择器 ${subtitleBgPickerAfterClear}`,
    );

    // 28. 字幕底框透明度（PUSH-94）：滑杆拖到 50 后百分比显示
    //     50%、校验通过；拖到 0 后显示 0%、校验通过；点「清除底
    //     色」后滑杆值保留（仍为 0%）；最后拖回 100。
    const setSubtitleBgOpacity = async (v) => {
      await page.$eval(
        "#subtitle-bg-opacity-input",
        (e, val) => {
          const input = e;
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          )?.set;
          setter?.call(input, String(val));
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        v,
      );
    };
    const opacityValue = () =>
      page.$eval("#subtitle-bg-opacity-value", (e) => e.textContent);
    await setSubtitleBgOpacity(50);
    await page.waitForFunction(
      () =>
        document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
    );
    const opacityAfter50 = await opacityValue();
    const validationAfterOpacity50 = await page.$eval("#validate-result", (e) => e.textContent);
    await setSubtitleBgOpacity(0);
    await page.waitForFunction(
      () =>
        document.querySelector("#validate-result")?.textContent?.includes("校验通过"),
      { timeout: 5000 },
    );
    const opacityAfter0 = await opacityValue();
    const validationAfterOpacity0 = await page.$eval("#validate-result", (e) => e.textContent);
    await page.click("#subtitle-bg-color-clear-btn");
    await sleep(600);
    const opacityAfterClear = await page.$eval("#subtitle-bg-opacity-input", (e) => e.value);
    const opacityTextAfterClear = await opacityValue();
    await setSubtitleBgOpacity(100);
    await sleep(600);
    const opacityAfter100 = await opacityValue();
    record(
      "字幕底框透明度：滑杆 50 显示 50% 且校验通过、滑杆 0 显示 0% 且校验通过、清除底色后滑杆值保留、拖回 100",
      opacityAfter50 === "50%" &&
        validationAfterOpacity50.includes("校验通过") &&
        opacityAfter0 === "0%" &&
        validationAfterOpacity0.includes("校验通过") &&
        opacityAfterClear === "0" &&
        opacityTextAfterClear === "0%" &&
        opacityAfter100 === "100%",
      `滑杆 50 后 ${opacityAfter50}；滑杆 0 后 ${opacityAfter0}；清除底色后滑杆 ${opacityAfterClear}（${opacityTextAfterClear}）；拖回 100 后 ${opacityAfter100}`,
    );

    // 20. 新增轨道入口：点「＋ 新增轨道」多一行空视频轨 v3，
    // 总时长仍 5.5 秒；撤销后回到两行。
    await page.click("#add-track-btn");
    await page.waitForFunction(
      () => document.querySelectorAll("[data-lane]").length === 3,
      { timeout: 5000 },
    );
    const laneIdsAfterAdd = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.dataset.lane),
    );
    const totalAfterAdd = await page.$eval("#total-duration", (e) => e.textContent);
    const emptyHintV3 = await page.$eval('[data-lane="v3"] .lane-empty', (e) => e.textContent);
    record(
      "新增轨道：点按钮多一行空视频轨 v3、总时长不变",
      laneIdsAfterAdd.join(",") === "v1,v2,v3" &&
        totalAfterAdd === "5.5 秒" &&
        emptyHintV3.includes("空轨道"),
      `轨道行：${laneIdsAfterAdd.join(",")}，总时长 ${totalAfterAdd}，v3 行显示“${emptyHintV3}”`,
    );

    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelectorAll("[data-lane]").length === 2,
      { timeout: 5000 },
    );
    record(
      "新增轨道：撤销后回到两行",
      (await page.$$eval("[data-lane]", (els) => els.map((e) => e.dataset.lane))).join(",") ===
        "v1,v2",
      "撤销后轨道行回到 v1,v2",
    );

    // 再新增一次：复用 v3；改名“叠加二”；再删掉，回到两行。
    await page.click("#add-track-btn");
    await page.waitForFunction(
      () => document.querySelectorAll("[data-lane]").length === 3,
      { timeout: 5000 },
    );
    const laneIdsAfterReAdd = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.dataset.lane),
    );
    await page.click('[data-rename-track="v3"]');
    await page.waitForSelector(".lane-rename-input", { timeout: 5000 });
    await page.click(".lane-rename-input");
    await page.keyboard.down("Control");
    await page.keyboard.press("a");
    await page.keyboard.up("Control");
    await page.type(".lane-rename-input", "叠加二");
    await page.keyboard.press("Enter");
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-lane="v3"] .track-lane-head')
          ?.textContent.includes("叠加二"),
      { timeout: 5000 },
    );
    const headV3 = await page.$eval('[data-lane="v3"] .track-lane-head', (e) => e.textContent);
    await page.click('[data-delete-track="v3"]');
    await page.waitForFunction(
      () => document.querySelectorAll("[data-lane]").length === 2,
      { timeout: 5000 },
    );
    record(
      "新增轨道：复用 v3、改名、删除后回到两行",
      laneIdsAfterReAdd.join(",") === "v1,v2,v3" && headV3.includes("叠加二"),
      `再新增后轨道行：${laneIdsAfterReAdd.join(",")}，v3 表头改成“${headV3.trim()}”，删除后回到两行`,
    );

    // 删有片段的 v2：被拒绝，分布与总时长不变；主轨没有删除按钮。
    await page.click('[data-delete-track="v2"]');
    await sleep(500);
    const loadMsgAfterDel = await page.$eval("#load-msg", (e) => e.textContent);
    const totalAfterDelReject = await page.$eval("#total-duration", (e) => e.textContent);
    const laneCountsAfterDelReject = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    const mainDelBtn = await page.$('[data-delete-track="v1"]');
    record(
      "新增轨道：删有片段的轨道被拒绝、主轨无删除按钮",
      loadMsgAfterDel.includes("被拒绝") &&
        loadMsgAfterDel.includes("片段") &&
        totalAfterDelReject === "5.5 秒" &&
        laneCountsAfterDelReject.join(",") === "2,1" &&
        mainDelBtn === null,
      `提示：“${loadMsgAfterDel}”，总时长仍 ${totalAfterDelReject}，每行片段数仍 ${laneCountsAfterDelReject.join(",")}，主轨删除按钮：${mainDelBtn === null ? "无" : "有"}`,
    );
    // 29. 添加 / 删除转场（PUSH-98）：重载示例时间线（3 条转场，
    //     总时长 10.5 秒）；点第 2 条转场的「删除」，总时长 10.5 →
    //     11 秒、该边界出现「＋ 添加转场」按钮；点它加回 0.5 秒
    //     交叉淡化，总时长回到 10.5 秒、转场数回到 3；撤销回到
    //     11 秒、重做回到 10.5 秒。
    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const rowsBeforeAddRemove = await page.$$eval("#transition-rows .sub-row", (els) =>
      els.map((e) => e.textContent),
    );
    await page.click('[data-remove-transition="1"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "11 秒",
      { timeout: 5000 },
    );
    const addBtnAfterRemove = await page.$('[data-add-transition="1"]');
    const metaAfterTrRemove = await page.$eval("#meta-summary", (e) => e.textContent);
    await page.click('[data-add-transition="1"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const metaAfterTrAdd = await page.$eval("#meta-summary", (e) => e.textContent);
    record(
      "添加 / 删除转场：删第 2 条转场后总时长 11 秒、空边界出现添加按钮；点添加后回到 10.5 秒、3 个转场",
      rowsBeforeAddRemove.length === 3 &&
        addBtnAfterRemove !== null &&
        metaAfterTrRemove.includes("2 个转场") &&
        metaAfterTrAdd.includes("3 个转场"),
      `删除前转场行 ${rowsBeforeAddRemove.length} 行；删除后添加按钮：${addBtnAfterRemove === null ? "无" : "有"}，信息区“${metaAfterTrRemove}”；添加后信息区“${metaAfterTrAdd}”`,
    );

    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "11 秒",
      { timeout: 5000 },
    );
    await page.click("#redo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    record(
      "添加 / 删除转场：撤销回到 11 秒、重做回到 10.5 秒",
      true,
      "撤销后总时长 11 秒、重做后总时长 10.5 秒",
    );

    // 30. 新建转场自选时长 / 类型（PUSH-99）：接第 29 项的
    //     10.5 秒状态；再删第 2 条转场，总时长回到 11 秒，空边界
    //     行出现新建时长输入（默认 0.5）与类型下拉框（默认交叉
    //     淡化）；时长填 3 秒（不短于 3 秒的片段）点添加被拒绝、
    //     总时长仍 11 秒；改填 1 秒、类型选淡入黑场再点添加，
    //     总时长 11 → 10 秒、转场数回到 3、类型是淡入黑场；撤销
    //     回到 11 秒、重做回到 10 秒。
    await page.click('[data-remove-transition="1"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "11 秒",
      { timeout: 5000 },
    );
    const setNewTransitionDuration = (value) =>
      page.$eval(
        'input[data-add-transition-duration="1"]',
        (input, v) => {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          ).set;
          setter.call(input, v);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        value,
      );
    const setNewTransitionType = (value) =>
      page.$eval(
        'select[data-add-transition-type="1"]',
        (select, v) => {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLSelectElement.prototype,
            "value",
          ).set;
          setter.call(select, v);
          select.dispatchEvent(new Event("change", { bubbles: true }));
        },
        value,
      );
    const newDurationDefault = await page.$eval(
      'input[data-add-transition-duration="1"]',
      (e) => e.value,
    );
    const newTypeDefault = await page.$eval(
      'select[data-add-transition-type="1"]',
      (e) => e.value,
    );
    // 非法时长先被拦在按钮上（PUSH-103：填 3 秒即时提示、添加按钮
    // 禁用，点按无事发生；旧行为“点添加被后端拒绝”已被按钮禁用取代）。
    await setNewTransitionDuration("3");
    const newHintAfterBad30 = await page.$eval(
      'input[data-add-transition-duration="1"]',
      (input) => input.closest(".sub-row")?.querySelector(".field-hint")?.textContent ?? "",
    );
    const addBtnDisabled30 = await page.$eval('[data-add-transition="1"]', (b) => b.disabled);
    await page.click('[data-add-transition="1"]');
    await sleep(500);
    const totalAfterBadAdd = await page.$eval("#total-duration", (e) => e.textContent);
    const addBtnAfterBadAdd = await page.$('[data-add-transition="1"]');
    record(
      "新建转场自选时长：时长填 3 秒即时提示带上限（上限 3 秒）、添加按钮禁用且点按无效、总时长仍 11 秒",
      newDurationDefault === "0.5" &&
        newTypeDefault === "cross-fade" &&
        newHintAfterBad30.includes("小于相邻片段") &&
        newHintAfterBad30.includes("上限 3 秒") &&
        addBtnDisabled30 &&
        totalAfterBadAdd === "11 秒" &&
        addBtnAfterBadAdd !== null,
      `新建行默认时长 ${newDurationDefault}、默认类型 ${newTypeDefault}；非法时提示“${newHintAfterBad30}”、按钮禁用 ${addBtnDisabled30}、点按后总时长 ${totalAfterBadAdd}，添加按钮仍在`,
    );
    // 自选 1 秒淡入黑场：总时长 11 → 10 秒、转场数回到 3。
    await setNewTransitionDuration("1");
    await setNewTransitionType("fade-black");
    await page.click('[data-add-transition="1"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10 秒",
      { timeout: 5000 },
    );
    const metaAfterCustomAdd = await page.$eval("#meta-summary", (e) => e.textContent);
    const extraAfterCustomAdd = await page.$eval("#extra-summary", (e) => e.textContent);
    record(
      "新建转场自选时长 / 类型：改填 1 秒淡入黑场添加后总时长 10 秒、3 个转场",
      metaAfterCustomAdd.includes("3 个转场") &&
        extraAfterCustomAdd.includes("fade-black"),
      `添加后信息区“${metaAfterCustomAdd}”，摘要含 fade-black：${extraAfterCustomAdd.includes("fade-black")}`,
    );

    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "11 秒",
      { timeout: 5000 },
    );
    await page.click("#redo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10 秒",
      { timeout: 5000 },
    );
    record(
      "新建转场自选时长 / 类型：撤销回到 11 秒、重做回到 10 秒",
      true,
      "撤销后总时长 11 秒、重做后总时长 10 秒",
    );

    // 31. 休眠转场在转场区可编辑可删（PUSH-102）：接第 30 项的
    //     10 秒状态（4 片 [a, b, c, d]，转场 a→b 0.5 交叉淡化、
    //     b→c 1 秒淡入黑场、c→d 0.5 交叉淡化）。把第 2 个片段
    //     下移成 [a, c, b, d]：三条转场都休眠、总时长 10 → 12 秒，
    //     转场区出现 3 行“休眠转场”（边界行变成 3 个添加入口）。
    const downBtn31 = await page.$('[data-move-clip="1"][data-dir="1"]');
    await downBtn31.scrollIntoView();
    await page.click('[data-move-clip="1"][data-dir="1"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "12 秒",
      { timeout: 5000 },
    );
    const rowsAfterMove31 = await page.$$eval("#transition-rows .sub-row", (els) =>
      els.map((e) => e.textContent),
    );
    const dormantRows31 = rowsAfterMove31.filter((t) => t.includes("休眠转场"));
    const metaAfterMove31 = await page.$eval("#meta-summary", (e) => e.textContent);
    record(
      "休眠转场：下移片段后三条转场都休眠、转场区出现 3 行休眠转场、总时长 12 秒",
      dormantRows31.length === 3 &&
        dormantRows31[0].includes("休眠转场（片段 1 → 3）") &&
        metaAfterMove31.includes("3 个转场"),
      `转场行 ${rowsAfterMove31.length} 行，其中休眠行 ${dormantRows31.length} 行，首行“${dormantRows31[0]?.trim()}”，信息区“${metaAfterMove31}”`,
    );
    // 改第 1 行休眠转场的类型：交叉淡化 → 淡入白场，摘要同步、
    // 总时长仍 12 秒（休眠转场不扣重叠）。
    await page.select("select[data-dormant-transition-type]", "fade-white");
    await page.waitForFunction(
      () =>
        document.querySelector("#extra-summary")?.textContent.includes("休眠 fade-white"),
      { timeout: 5000 },
    );
    const totalAfterDormantType = await page.$eval("#total-duration", (e) => e.textContent);
    const extraAfterDormantType = await page.$eval("#extra-summary", (e) => e.textContent);
    record(
      "休眠转场：改第 1 行类型为淡入白场，摘要同步、总时长仍 12 秒",
      extraAfterDormantType.includes("休眠 fade-white") && totalAfterDormantType === "12 秒",
      `摘要“${extraAfterDormantType}”，总时长 ${totalAfterDormantType}`,
    );
    // 删第 1 行休眠转场：转场数 3 → 2、总时长仍 12 秒；撤销回到 3 个转场。
    await page.click("[data-remove-dormant-transition]");
    await page.waitForFunction(
      () => document.querySelector("#meta-summary")?.textContent.includes("2 个转场"),
      { timeout: 5000 },
    );
    const dormantRowsAfterDel31 = await page.$$eval("#transition-rows .sub-row", (els) =>
      els.map((e) => e.textContent).filter((t) => t.includes("休眠转场")),
    );
    const totalAfterDormantDel = await page.$eval("#total-duration", (e) => e.textContent);
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#meta-summary")?.textContent.includes("3 个转场"),
      { timeout: 5000 },
    );
    const totalAfterDormantUndo = await page.$eval("#total-duration", (e) => e.textContent);
    record(
      "休眠转场：删第 1 行后转场数 3 → 2、总时长仍 12 秒；撤销回到 3 个转场",
      dormantRowsAfterDel31.length === 2 &&
        totalAfterDormantDel === "12 秒" &&
        totalAfterDormantUndo === "12 秒",
      `删除后休眠行 ${dormantRowsAfterDel31.length} 行、总时长 ${totalAfterDormantDel}；撤销后总时长 ${totalAfterDormantUndo}`,
    );

    // 32. 转场时长即时校验（PUSH-103）：重载示例时间线（4 片各 3 秒、
    //     3 条 0.5 秒转场、总时长 10.5 秒）。已有转场行：输 3 秒
    //     （不短于 3 秒的片段）即时红框 + 行内提示，改回 0.5 秒
    //     后提示清空；再输 3 秒后失焦，不提交、恢复 0.5 秒并提示
    //     被拒绝。新建行：删第 2 条转场后空边界出现新建行，输 3 秒
    //     时提示出现、「＋ 添加转场」禁用且点按无事发生，改回 0.5
    //     秒后按钮恢复、点添加回到 10.5 秒。休眠行：把第 2 个片段
    //     下移成 [a, c, b, d]，三条转场都休眠，首行休眠时长输 99
    //     秒即时提示，失焦后恢复 0.5 秒并提示被拒绝。
    const setDurationInput32 = (selector, value) =>
      page.$eval(
        selector,
        (input, v) => {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype,
            "value",
          ).set;
          setter.call(input, v);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        value,
      );
    const durationHintState32 = (selector) =>
      page.$eval(selector, (input) => {
        const hint = input.closest(".sub-row")?.querySelector(".field-hint");
        return {
          value: input.value,
          invalid: input.classList.contains("invalid"),
          ariaInvalid: input.getAttribute("aria-invalid"),
          hint: hint?.textContent ?? "",
        };
      });
    // 失焦提交：这台 Firefox 上程序改值后 blur() 不触发 change
    // （实测 change 计数为 0），按既有 hex 测试同一模式显式派发
    // change 事件模拟失焦提交；真人打字改值后失焦时浏览器自会
    // 触发 change，不受影响。
    const blurDurationInput32 = (selector) =>
      page.$eval(selector, (input) => {
        input.blur();
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    const hintHasRule32 = (sel) =>
      document
        .querySelector(sel)
        ?.closest(".sub-row")
        ?.querySelector(".field-hint")
        ?.textContent?.includes("小于相邻片段") &&
      document
        .querySelector(sel)
        ?.closest(".sub-row")
        ?.querySelector(".field-hint")
        ?.textContent?.includes("上限 3 秒");

    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    // A. 已有转场行即时提示：输 3 秒 → 红框 + 行内提示；改回 0.5 秒 → 提示清空。
    const boundaryInput32 = 'input[data-transition="0"]';
    const boundaryInputEl32 = await page.$(boundaryInput32);
    await boundaryInputEl32.scrollIntoView();
    await page.click(boundaryInput32);
    await setDurationInput32(boundaryInput32, "3");
    await page.waitForFunction(hintHasRule32, { timeout: 5000 }, boundaryInput32);
    const badState32 = await durationHintState32(boundaryInput32);
    await setDurationInput32(boundaryInput32, "0.5");
    await page.waitForFunction(
      (sel) =>
        document.querySelector(sel)?.closest(".sub-row")?.querySelector(".field-hint")
          ?.textContent === "" && !document.querySelector(sel)?.classList.contains("invalid"),
      { timeout: 5000 },
      boundaryInput32,
    );
    const okState32 = await durationHintState32(boundaryInput32);
    record(
      "转场时长即时校验：已有转场行输 3 秒即时红框 + 提示，改回 0.5 秒后提示清空",
      badState32.invalid &&
        badState32.ariaInvalid === "true" &&
        badState32.hint.includes("小于相邻片段") &&
        okState32.hint === "" &&
        !okState32.invalid &&
        okState32.ariaInvalid === null,
      `非法时红框 ${badState32.invalid}、aria-invalid ${badState32.ariaInvalid}、提示“${badState32.hint}”；合法时提示“${okState32.hint}”、红框 ${okState32.invalid}`,
    );
    // B. 已有转场行失焦回滚：再输 3 秒后失焦，不提交、恢复 0.5 秒、提示被拒绝，总时长仍 10.5 秒。
    await setDurationInput32(boundaryInput32, "3");
    await blurDurationInput32(boundaryInput32);
    await page.waitForFunction(
      () =>
        document.querySelector("#load-msg")?.textContent?.includes("操作被拒绝") &&
        document.querySelector('input[data-transition="0"]')?.value === "0.5",
      { timeout: 5000 },
    );
    const loadMsgAfterBlur32 = await page.$eval("#load-msg", (e) => e.textContent);
    const totalAfterBlur32 = await page.$eval("#total-duration", (e) => e.textContent);
    const rolledBack32 = await durationHintState32(boundaryInput32);
    record(
      "转场时长即时校验：已有转场行非法值失焦后不提交、恢复 0.5 秒并提示被拒绝",
      loadMsgAfterBlur32.includes("操作被拒绝") &&
        rolledBack32.value === "0.5" &&
        rolledBack32.hint === "" &&
        totalAfterBlur32 === "10.5 秒",
      `提示“${loadMsgAfterBlur32}”，输入值回到 ${rolledBack32.value}，总时长 ${totalAfterBlur32}`,
    );
    // C. 新建行即时校验：删第 2 条转场，总时长 10.5 → 11 秒，空边界
    //     出现新建行；时长输 3 秒 → 提示出现、「＋ 添加转场」禁用，
    //     点按无事发生；改回 0.5 秒 → 按钮恢复，点添加回到 10.5 秒。
    await page.click('[data-remove-transition="1"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "11 秒",
      { timeout: 5000 },
    );
    const newInput32 = 'input[data-add-transition-duration="1"]';
    const newInputEl32 = await page.$(newInput32);
    await newInputEl32.scrollIntoView();
    await page.click(newInput32);
    await setDurationInput32(newInput32, "3");
    await page.waitForFunction(hintHasRule32, { timeout: 5000 }, newInput32);
    const newBadState32 = await durationHintState32(newInput32);
    const addBtnDisabled32 = await page.$eval('[data-add-transition="1"]', (b) => b.disabled);
    await page.click('[data-add-transition="1"]');
    const totalAfterDisabledAdd32 = await page.$eval("#total-duration", (e) => e.textContent);
    const metaAfterDisabledAdd32 = await page.$eval("#meta-summary", (e) => e.textContent);
    await setDurationInput32(newInput32, "0.5");
    await page.waitForFunction(
      (sel) => !document.querySelector(sel)?.disabled,
      { timeout: 5000 },
      '[data-add-transition="1"]',
    );
    const addBtnEnabled32 = await page.$eval('[data-add-transition="1"]', (b) => !b.disabled);
    const newOkState32 = await durationHintState32(newInput32);
    await page.click('[data-add-transition="1"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const metaAfterAdd32 = await page.$eval("#meta-summary", (e) => e.textContent);
    record(
      "转场时长即时校验：新建行输 3 秒提示出现、添加按钮禁用且点按无效；改回 0.5 秒后按钮恢复、点添加回到 10.5 秒",
      newBadState32.hint.includes("小于相邻片段") &&
        newBadState32.invalid &&
        addBtnDisabled32 &&
        totalAfterDisabledAdd32 === "11 秒" &&
        metaAfterDisabledAdd32.includes("2 个转场") &&
        addBtnEnabled32 &&
        newOkState32.hint === "" &&
        metaAfterAdd32.includes("3 个转场"),
      `非法时提示“${newBadState32.hint}”、按钮禁用 ${addBtnDisabled32}、点按后总时长仍 ${totalAfterDisabledAdd32}；合法时按钮恢复 ${addBtnEnabled32}、添加后信息区“${metaAfterAdd32}”`,
    );
    // D. 休眠行即时校验：把第 2 个片段下移成 [a, c, b, d]，三条转场
    //     都休眠、总时长 10.5 → 12 秒；首行休眠时长输 99 秒 → 即时
    //     提示，失焦后恢复 0.5 秒并提示被拒绝、总时长仍 12 秒。
    await page.click('[data-move-clip="1"][data-dir="1"]');
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "12 秒",
      { timeout: 5000 },
    );
    const dormantRows32 = await page.$$eval("#transition-rows .sub-row", (els) =>
      els.map((e) => e.textContent).filter((t) => t.includes("休眠转场")),
    );
    const dormantInput32 = "input[data-dormant-transition]";
    const dormantInputEl32 = await page.$(dormantInput32);
    await dormantInputEl32.scrollIntoView();
    await page.click(dormantInput32);
    await setDurationInput32(dormantInput32, "99");
    await page.waitForFunction(hintHasRule32, { timeout: 5000 }, dormantInput32);
    const dormantBadState32 = await durationHintState32(dormantInput32);
    await blurDurationInput32(dormantInput32);
    await page.waitForFunction(
      (sel) =>
        document.querySelector("#load-msg")?.textContent?.includes("操作被拒绝") &&
        document.querySelector(sel)?.value === "0.5",
      { timeout: 5000 },
      dormantInput32,
    );
    const dormantRolledBack32 = await durationHintState32(dormantInput32);
    const totalAfterDormantBlur32 = await page.$eval("#total-duration", (e) => e.textContent);
    record(
      "转场时长即时校验：休眠行输 99 秒即时提示，失焦后恢复 0.5 秒并提示被拒绝、总时长仍 12 秒",
      dormantRows32.length === 3 &&
        dormantBadState32.hint.includes("小于相邻片段") &&
        dormantBadState32.invalid &&
        dormantRolledBack32.value === "0.5" &&
        dormantRolledBack32.hint === "" &&
        totalAfterDormantBlur32 === "12 秒",
      `休眠行 ${dormantRows32.length} 行；非法时提示“${dormantBadState32.hint}”；失焦后值回到 ${dormantRolledBack32.value}，总时长 ${totalAfterDormantBlur32}`,
    );

    // 33. 片段时长与字幕起止即时校验（PUSH-105）：重载示例时间线
    //     （4 片各 3 秒、总时长 10.5 秒、字幕 0–3 / 3–6 / 6–9 /
    //     9–10.5）。片段 1 时长输 0 即时红框 + 行内提示，改回 3 秒
    //     后提示清空；再输 0 后失焦不提交、恢复 3 秒并提示被拒绝。
    //     字幕 1 开始输 5 秒（结束 3 秒）即时提示开始须小于结束、
    //     两框都红框，改回 0 秒后提示清空；字幕 4 结束输 12 秒即
    //     时提示不能超出总时长（10.5 秒），失焦后恢复 10.5 秒并
    //     提示被拒绝、总时长仍 10.5 秒。
    const clipHintState33 = (selector) =>
      page.$eval(selector, (input) => {
        const hint = input.closest("tr")?.querySelector(".field-hint");
        return {
          value: input.value,
          invalid: input.classList.contains("invalid"),
          ariaInvalid: input.getAttribute("aria-invalid"),
          hint: hint?.textContent ?? "",
        };
      });
    const subHintState33 = (selector) =>
      page.$eval(selector, (input) => {
        const row = input.closest(".sub-row");
        const hint = row?.querySelector(".field-hint");
        const startInput = row?.querySelector('input[data-field="start"]');
        const endInput = row?.querySelector('input[data-field="end"]');
        return {
          value: input.value,
          invalid: input.classList.contains("invalid"),
          ariaInvalid: input.getAttribute("aria-invalid"),
          startInvalid: startInput?.classList.contains("invalid") ?? false,
          endInvalid: endInput?.classList.contains("invalid") ?? false,
          hint: hint?.textContent ?? "",
        };
      });
    const clipHintHasRule33 = (sel) =>
      document
        .querySelector(sel)
        ?.closest("tr")
        ?.querySelector(".field-hint")
        ?.textContent?.includes("片段时长必须大于 0");
    const subHintHas33 = (sel, text) =>
      document
        .querySelector(sel)
        ?.closest(".sub-row")
        ?.querySelector(".field-hint")
        ?.textContent?.includes(text);

    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    // A. 片段时长即时提示：片段 1 输 0 → 红框 + 行内提示；改回 3 秒 → 提示清空。
    const clipDur33 = 'input[data-clip="0"][data-field="duration"]';
    const clipDurEl33 = await page.$(clipDur33);
    await clipDurEl33.scrollIntoView();
    await page.click(clipDur33);
    await setDurationInput32(clipDur33, "0");
    await page.waitForFunction(clipHintHasRule33, { timeout: 5000 }, clipDur33);
    const clipBad33 = await clipHintState33(clipDur33);
    await setDurationInput32(clipDur33, "3");
    await page.waitForFunction(
      (sel) =>
        document.querySelector(sel)?.closest("tr")?.querySelector(".field-hint")
          ?.textContent === "" && !document.querySelector(sel)?.classList.contains("invalid"),
      { timeout: 5000 },
      clipDur33,
    );
    const clipOk33 = await clipHintState33(clipDur33);
    record(
      "片段时长即时校验：片段 1 输 0 即时红框 + 提示，改回 3 秒后提示清空",
      clipBad33.invalid &&
        clipBad33.ariaInvalid === "true" &&
        clipBad33.hint === "片段时长必须大于 0" &&
        clipOk33.hint === "" &&
        !clipOk33.invalid &&
        clipOk33.ariaInvalid === null,
      `非法时红框 ${clipBad33.invalid}、aria-invalid ${clipBad33.ariaInvalid}、提示“${clipBad33.hint}”；合法时提示“${clipOk33.hint}”、红框 ${clipOk33.invalid}`,
    );
    // B. 片段时长失焦回滚：再输 0 后失焦，不提交、恢复 3 秒并提示被拒绝，总时长仍 10.5 秒。
    await setDurationInput32(clipDur33, "0");
    await blurDurationInput32(clipDur33);
    await page.waitForFunction(
      () =>
        document.querySelector("#load-msg")?.textContent?.includes("操作被拒绝") &&
        document.querySelector('input[data-clip="0"][data-field="duration"]')?.value === "3",
      { timeout: 5000 },
    );
    const loadMsgAfterClipBlur33 = await page.$eval("#load-msg", (e) => e.textContent);
    const totalAfterClipBlur33 = await page.$eval("#total-duration", (e) => e.textContent);
    const clipRolledBack33 = await clipHintState33(clipDur33);
    record(
      "片段时长即时校验：片段 1 非法值失焦后不提交、恢复 3 秒并提示被拒绝",
      loadMsgAfterClipBlur33.includes("操作被拒绝") &&
        loadMsgAfterClipBlur33.includes("片段 1") &&
        clipRolledBack33.value === "3" &&
        clipRolledBack33.hint === "" &&
        totalAfterClipBlur33 === "10.5 秒",
      `提示“${loadMsgAfterClipBlur33}”，输入值回到 ${clipRolledBack33.value}，总时长 ${totalAfterClipBlur33}`,
    );
    // C. 字幕起止即时提示：字幕 1 开始输 5 秒（结束 3 秒）→ 两框红框 + 行内提示；改回 0 秒 → 提示清空。
    const subStart33 = 'input[data-sub="0"][data-field="start"]';
    const subStartEl33 = await page.$(subStart33);
    await subStartEl33.scrollIntoView();
    await page.click(subStart33);
    await setDurationInput32(subStart33, "5");
    await page.waitForFunction(subHintHas33, { timeout: 5000 }, subStart33, "必须小于结束时间");
    const subBad33 = await subHintState33(subStart33);
    await setDurationInput32(subStart33, "0");
    await page.waitForFunction(
      (sel) =>
        document.querySelector(sel)?.closest(".sub-row")?.querySelector(".field-hint")
          ?.textContent === "" && !document.querySelector(sel)?.classList.contains("invalid"),
      { timeout: 5000 },
      subStart33,
    );
    const subOk33 = await subHintState33(subStart33);
    record(
      "字幕起止即时校验：字幕 1 开始输 5 秒即时红框 + 提示，改回 0 秒后提示清空",
      subBad33.invalid &&
        subBad33.startInvalid &&
        subBad33.endInvalid &&
        subBad33.hint.includes("必须小于结束时间") &&
        subBad33.hint.includes("5 秒") &&
        subOk33.hint === "" &&
        !subOk33.invalid,
      `非法时提示“${subBad33.hint}”、开始框红框 ${subBad33.startInvalid}、结束框红框 ${subBad33.endInvalid}；合法时提示“${subOk33.hint}”`,
    );
    // D. 字幕结束失焦回滚：字幕 4 结束输 12 秒（总时长 10.5 秒）→ 即时提示，失焦后恢复 10.5 秒并提示被拒绝、总时长仍 10.5 秒。
    const subEnd33 = 'input[data-sub="3"][data-field="end"]';
    const subEndEl33 = await page.$(subEnd33);
    await subEndEl33.scrollIntoView();
    await page.click(subEnd33);
    await setDurationInput32(subEnd33, "12");
    await page.waitForFunction(subHintHas33, { timeout: 5000 }, subEnd33, "不能超出总时长");
    const subEndBad33 = await subHintState33(subEnd33);
    await blurDurationInput32(subEnd33);
    await page.waitForFunction(
      () =>
        document.querySelector("#load-msg")?.textContent?.includes("操作被拒绝") &&
        document.querySelector('input[data-sub="3"][data-field="end"]')?.value === "10.5",
      { timeout: 5000 },
    );
    const loadMsgAfterSubBlur33 = await page.$eval("#load-msg", (e) => e.textContent);
    const totalAfterSubBlur33 = await page.$eval("#total-duration", (e) => e.textContent);
    const subEndRolledBack33 = await subHintState33(subEnd33);
    record(
      "字幕起止即时校验：字幕 4 结束输 12 秒即时提示，失焦后恢复 10.5 秒并提示被拒绝、总时长仍 10.5 秒",
      subEndBad33.hint.includes("不能超出总时长") &&
        subEndBad33.hint.includes("10.5 秒") &&
        loadMsgAfterSubBlur33.includes("操作被拒绝") &&
        loadMsgAfterSubBlur33.includes("字幕 4") &&
        subEndRolledBack33.value === "10.5" &&
        subEndRolledBack33.hint === "" &&
        totalAfterSubBlur33 === "10.5 秒",
      `非法时提示“${subEndBad33.hint}”；失焦后提示“${loadMsgAfterSubBlur33}”、值回到 ${subEndRolledBack33.value}，总时长 ${totalAfterSubBlur33}`,
    );

    // 34. 批量输入框即时校验（PUSH-106）：重载示例时间线（4 片各 3 秒、
    //     总时长 10.5 秒、字幕 0–3 / 3–6 / 6–9 / 9–10.5）。
    //     A 批量改时长：先把缩放倍数拨回 1（示例时间线下 0.5 会让
    //     字幕越界、提示位被占），时长输 0 → 红框 + #batch-msg 提
    //     示“批量时长必须大于 0”、“全部设为此时长”禁用，改回 3 秒
    //     后提示清空、按钮恢复。B 按比例缩放：倍数 0.0001 → 提示
    //     第 1 个片段会变成 0 秒、按钮禁用；倍数 0.5 → 字幕越界
    //     提示、按钮仍禁用；倍数 2 → 提示清空、按钮恢复。C 字幕
    //     平移：先把第 1 条开始改成 1 秒、第 4 条结束改成 10 秒（前
    //     移留 1 秒、后移留 0.5 秒），平移 1 秒时前移可用、后移禁
    //     用并提示超出总时长，输入框不红；平移 0.5 秒时两边都可
    //     用、提示清空。D 平移 2 秒时两边都禁用、输入框红框、提示
    //     前移原因；平移 0 秒时提示秒数原因、两边都禁用；改回
    //     0.5 秒后提示清空、按钮恢复。
    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const batchState34 = (inputSel, btnSel, msgSel) =>
      page.$eval(
        inputSel,
        (input, btn, msg) => ({
          value: input.value,
          invalid: input.classList.contains("invalid"),
          ariaInvalid: input.getAttribute("aria-invalid"),
          msg: document.querySelector(msg)?.textContent ?? "",
          btnDisabled: document.querySelector(btn)?.disabled ?? null,
        }),
        btnSel,
        msgSel,
      );
    const batchMsgHas34 = (text) =>
      document.querySelector("#batch-msg")?.textContent?.includes(text);
    const shiftMsgHas34 = (text) =>
      document.querySelector("#subtitle-shift-msg")?.textContent?.includes(text);
    const shiftState34 = () =>
      page.$eval("#subtitle-shift-input", (input) => ({
        value: input.value,
        invalid: input.classList.contains("invalid"),
        ariaInvalid: input.getAttribute("aria-invalid"),
        msg: document.querySelector("#subtitle-shift-msg")?.textContent ?? "",
        backDisabled: document.querySelector("#shift-subtitles-back-btn")?.disabled ?? null,
        fwdDisabled: document.querySelector("#shift-subtitles-forward-btn")?.disabled ?? null,
      }));
    // A. 批量改时长：先把缩放倍数拨回 1（示例时间线下 0.5 会让字幕
    //     越界、提示位被占），再测时长框。
    await setDurationInput32("#batch-scale-input", "1");
    await page.waitForFunction(
      () => document.querySelector("#batch-msg")?.textContent === "",
      { timeout: 5000 },
    );
    await setDurationInput32("#batch-duration-input", "0");
    await page.waitForFunction(batchMsgHas34, { timeout: 5000 }, "批量时长必须大于 0");
    const batchDurBad34 = await batchState34(
      "#batch-duration-input",
      "#batch-all-btn",
      "#batch-msg",
    );
    await setDurationInput32("#batch-duration-input", "3");
    await page.waitForFunction(
      () => document.querySelector("#batch-msg")?.textContent === "",
      { timeout: 5000 },
    );
    const batchDurOk34 = await batchState34(
      "#batch-duration-input",
      "#batch-all-btn",
      "#batch-msg",
    );
    record(
      "批量改时长即时校验：输 0 即时红框 + 提示、按钮禁用，改回 3 秒后提示清空、按钮恢复",
      batchDurBad34.invalid &&
        batchDurBad34.ariaInvalid === "true" &&
        batchDurBad34.msg === "批量时长必须大于 0" &&
        batchDurBad34.btnDisabled === true &&
        batchDurOk34.msg === "" &&
        !batchDurOk34.invalid &&
        batchDurOk34.ariaInvalid === null &&
        batchDurOk34.btnDisabled === false,
      `非法时红框 ${batchDurBad34.invalid}、aria-invalid ${batchDurBad34.ariaInvalid}、提示“${batchDurBad34.msg}”、按钮禁用 ${batchDurBad34.btnDisabled}；合法时提示“${batchDurOk34.msg}”、按钮禁用 ${batchDurOk34.btnDisabled}`,
    );
    // B. 按比例缩放：倍数 0.0001 → 第 1 个片段变 0 秒；倍数 0.5 →
    //     字幕越界；倍数 2 → 合法。
    await setDurationInput32("#batch-scale-input", "0.0001");
    await page.waitForFunction(batchMsgHas34, { timeout: 5000 }, "会变成 0 秒");
    const scaleZero34 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    await setDurationInput32("#batch-scale-input", "0.5");
    await page.waitForFunction(batchMsgHas34, { timeout: 5000 }, "超出总时长");
    const scaleSub34 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    await setDurationInput32("#batch-scale-input", "2");
    await page.waitForFunction(
      () => document.querySelector("#batch-msg")?.textContent === "",
      { timeout: 5000 },
    );
    const scaleOk34 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    record(
      "批量缩放即时校验：倍数 0.0001 提示片段变 0 秒、倍数 0.5 提示字幕越界，按钮都禁用；倍数 2 提示清空、按钮恢复",
      scaleZero34.invalid &&
        scaleZero34.msg.includes("第 1 个片段缩放后会变成 0 秒") &&
        scaleZero34.msg.includes("当前 3 秒") &&
        scaleZero34.btnDisabled === true &&
        scaleSub34.invalid &&
        scaleSub34.msg.includes("第 4 条字幕缩放后会超出总时长 4.5 秒") &&
        scaleSub34.btnDisabled === true &&
        scaleOk34.msg === "" &&
        !scaleOk34.invalid &&
        scaleOk34.btnDisabled === false,
      `0.0001 时提示“${scaleZero34.msg}”；0.5 时提示“${scaleSub34.msg}”；2 时提示“${scaleOk34.msg}”、按钮禁用 ${scaleOk34.btnDisabled}`,
    );
    // C. 字幕平移：先把第 1 条开始改成 1 秒、第 4 条结束改成 10 秒
    //     （前移留 1 秒、后移留 0.5 秒），再测平移框。
    await page.$eval('input[data-sub="0"][data-field="start"]', (e) => {
      e.value = "1";
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.$eval('input[data-sub="3"][data-field="end"]', (e) => {
      e.value = "10";
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await sleep(700); // 等防抖校验跑完
    await setDurationInput32("#subtitle-shift-input", "1");
    await page.waitForFunction(shiftMsgHas34, { timeout: 5000 }, "超出总时长");
    const shiftOne34 = await shiftState34();
    await setDurationInput32("#subtitle-shift-input", "0.5");
    await page.waitForFunction(
      () => document.querySelector("#subtitle-shift-msg")?.textContent === "",
      { timeout: 5000 },
    );
    const shiftHalf34 = await shiftState34();
    record(
      "字幕平移即时校验：平移 1 秒时前移可用、后移禁用并提示超出总时长；平移 0.5 秒时两边都可用、提示清空",
      shiftOne34.backDisabled === false &&
        shiftOne34.fwdDisabled === true &&
        !shiftOne34.invalid &&
        shiftOne34.msg.includes("第 4 条字幕后移后会超出总时长 10.5 秒") &&
        shiftHalf34.msg === "" &&
        shiftHalf34.backDisabled === false &&
        shiftHalf34.fwdDisabled === false,
      `1 秒时前移禁用 ${shiftOne34.backDisabled}、后移禁用 ${shiftOne34.fwdDisabled}、提示“${shiftOne34.msg}”；0.5 秒时提示“${shiftHalf34.msg}”、前移禁用 ${shiftHalf34.backDisabled}、后移禁用 ${shiftHalf34.fwdDisabled}`,
    );
    // D. 平移 2 秒时两边都禁用、输入框红框、提示前移原因；平移
    //     0 秒时提示秒数原因、两边都禁用；改回 0.5 秒后恢复。
    await setDurationInput32("#subtitle-shift-input", "2");
    await page.waitForFunction(shiftMsgHas34, { timeout: 5000 }, "早于 0 秒");
    const shiftTwo34 = await shiftState34();
    await setDurationInput32("#subtitle-shift-input", "0");
    await page.waitForFunction(shiftMsgHas34, { timeout: 5000 }, "大于 0 的平移秒数");
    const shiftZero34 = await shiftState34();
    await setDurationInput32("#subtitle-shift-input", "0.5");
    await page.waitForFunction(
      () => document.querySelector("#subtitle-shift-msg")?.textContent === "",
      { timeout: 5000 },
    );
    const shiftBack34 = await shiftState34();
    record(
      "字幕平移即时校验：平移 2 秒两边都禁用、输入框红框；平移 0 秒提示秒数原因；改回 0.5 秒后提示清空、按钮恢复",
      shiftTwo34.invalid &&
        shiftTwo34.ariaInvalid === "true" &&
        shiftTwo34.backDisabled === true &&
        shiftTwo34.fwdDisabled === true &&
        shiftTwo34.msg.includes("第 1 条字幕前移后会早于 0 秒") &&
        shiftZero34.invalid &&
        shiftZero34.msg === "请输入大于 0 的平移秒数。" &&
        shiftZero34.backDisabled === true &&
        shiftZero34.fwdDisabled === true &&
        shiftBack34.msg === "" &&
        !shiftBack34.invalid &&
        shiftBack34.backDisabled === false &&
        shiftBack34.fwdDisabled === false,
      `2 秒时提示“${shiftTwo34.msg}”、红框 ${shiftTwo34.invalid}；0 秒时提示“${shiftZero34.msg}”；0.5 秒时提示“${shiftBack34.msg}”、按钮恢复`,
    );
    // 35. 批量输入框即时校验在时间线变化后也刷新（PUSH-107）：
    //     A 加载后刷新；B 批量提交成功后同一输入值重算（批量设
    //     时长成功后倍数 0.5 从非法变合法、再 ×0.5 成功后同一倍
    //     数又变非法）；C 撤销 / 重做后重算；D 字幕平移提交成功
    //     后重算；E 上传无字幕文件换时间线后重算。
    // A. 加载后刷新：重载示例时间线（4 片各 3 秒、总时长 10.5 秒、
    //     字幕 0–3 / 3–6 / 6–9 / 9–10.5）。平移值先拨回 1 秒。
    await setDurationInput32("#subtitle-shift-input", "1");
    await page.click("#sample-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "10.5 秒",
      { timeout: 5000 },
    );
    const shiftOnLoad35 = await shiftState34();
    const batchOnLoad35 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    record(
      "加载后即时校验刷新：示例时间线默认平移 1 秒前后都越界，两个平移按钮禁用、提示前移原因；批量条按钮可用",
      shiftOnLoad35.backDisabled === true &&
        shiftOnLoad35.fwdDisabled === true &&
        shiftOnLoad35.invalid &&
        shiftOnLoad35.msg.includes("第 1 条字幕前移后会早于 0 秒") &&
        batchOnLoad35.btnDisabled === false &&
        batchOnLoad35.msg === "",
      `平移：前移禁用 ${shiftOnLoad35.backDisabled}、后移禁用 ${shiftOnLoad35.fwdDisabled}、提示“${shiftOnLoad35.msg}”；缩放：按钮禁用 ${batchOnLoad35.btnDisabled}、提示“${batchOnLoad35.msg}”`,
    );
    // B. 批量提交成功后重算：倍数拨到 0.5（示例时间线下字幕越界、
    //     按钮禁用），再批量设 4 秒成功（总时长 14.5 秒）——同一
    //     倍数 0.5 变合法，按钮恢复、提示清空；再 ×0.5 成功（总
    //     时长 6.5 秒）——同一倍数又变非法，按钮禁用、提示字幕
    //     越界 2.5 秒。
    await setDurationInput32("#batch-scale-input", "0.5");
    await page.waitForFunction(
      () => document.querySelector("#batch-msg")?.textContent?.includes("超出总时长 4.5 秒"),
      { timeout: 5000 },
    );
    const scaleBad35 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    await setDurationInput32("#batch-duration-input", "4");
    await page.click("#batch-all-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "14.5 秒",
      { timeout: 5000 },
    );
    const scaleAfterDur35 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    await page.click("#batch-scale-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "6.5 秒",
      { timeout: 5000 },
    );
    const scaleAfterScale35 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    record(
      "批量提交成功后即时校验重算：倍数 0.5 批量设 4 秒成功后变合法、再 ×0.5 成功后又变非法",
      scaleBad35.btnDisabled === true &&
        scaleBad35.msg === "第 4 条字幕缩放后会超出总时长 4.5 秒，整批未缩放。" &&
        scaleAfterDur35.btnDisabled === false &&
        scaleAfterDur35.msg === "" &&
        scaleAfterScale35.btnDisabled === true &&
        scaleAfterScale35.msg === "第 4 条字幕缩放后会超出总时长 2.5 秒，整批未缩放。",
      `0.5 在示例时间线下：按钮禁用 ${scaleBad35.btnDisabled}、提示“${scaleBad35.msg}”；批量设 4 秒成功后：按钮禁用 ${scaleAfterDur35.btnDisabled}、提示“${scaleAfterDur35.msg}”；再 ×0.5 成功后：按钮禁用 ${scaleAfterScale35.btnDisabled}、提示“${scaleAfterScale35.msg}”`,
    );
    // C. 撤销 / 重做后重算：撤销回 4 秒状态（总时长 14.5 秒），
    //     同一倍数 0.5 恢复合法；重做回 2 秒状态（总时长 6.5 秒），
    //     同一倍数又非法。
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "14.5 秒",
      { timeout: 5000 },
    );
    const scaleAfterUndo35 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    await page.click("#redo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "6.5 秒",
      { timeout: 5000 },
    );
    const scaleAfterRedo35 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    record(
      "撤销 / 重做后即时校验重算：撤销回 4 秒状态倍数 0.5 恢复合法、重做回 2 秒状态又非法",
      scaleAfterUndo35.btnDisabled === false &&
        scaleAfterUndo35.msg === "" &&
        scaleAfterRedo35.btnDisabled === true &&
        scaleAfterRedo35.msg === "第 4 条字幕缩放后会超出总时长 2.5 秒，整批未缩放。",
      `撤销后：按钮禁用 ${scaleAfterUndo35.btnDisabled}、提示“${scaleAfterUndo35.msg}”；重做后：按钮禁用 ${scaleAfterRedo35.btnDisabled}、提示“${scaleAfterRedo35.msg}”`,
    );
    // D. 字幕平移提交成功后重算：当前 2 秒片段、总时长 6.5 秒、
    //     字幕 0–1.5 / 1.5–3 / 3–4.5 / 4.5–5.25。先把第 1 条开
    //     始改成 0.5 秒、平移值拨到 0.5 秒（两边都合法），前移
    //     0.5 秒成功后同一秒数前移变非法（按钮禁用、提示前移原
    //     因），后移 0.5 秒成功后两边都合法（提示清空）。
    await page.$eval('input[data-sub="0"][data-field="start"]', (e) => {
      e.value = "0.5";
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await sleep(700); // 等防抖校验跑完
    await setDurationInput32("#subtitle-shift-input", "0.5");
    await page.waitForFunction(
      () => document.querySelector("#subtitle-shift-msg")?.textContent === "",
      { timeout: 5000 },
    );
    const shiftReady35 = await shiftState34();
    await page.click("#shift-subtitles-back-btn");
    await page.waitForFunction(
      () => document.querySelector('input[data-sub="0"][data-field="start"]')?.value === "0",
      { timeout: 5000 },
    );
    const shiftAfterBack35 = await shiftState34();
    const subsAfterBack35 = await readSubStarts();
    await page.click("#shift-subtitles-forward-btn");
    await page.waitForFunction(
      () => document.querySelector('input[data-sub="0"][data-field="start"]')?.value === "0.5",
      { timeout: 5000 },
    );
    const shiftAfterFwd35 = await shiftState34();
    const subsAfterFwd35 = await readSubStarts();
    record(
      "字幕平移提交成功后即时校验重算：前移成功后同一秒数前移变非法、后移成功后两边都合法",
      shiftReady35.backDisabled === false &&
        shiftReady35.fwdDisabled === false &&
        shiftReady35.msg === "" &&
        JSON.stringify(subsAfterBack35) === "[0,1,2.5,4]" &&
        shiftAfterBack35.backDisabled === true &&
        shiftAfterBack35.fwdDisabled === false &&
        shiftAfterBack35.msg.includes("第 1 条字幕前移后会早于 0 秒") &&
        JSON.stringify(subsAfterFwd35) === "[0.5,1.5,3,4.5]" &&
        shiftAfterFwd35.backDisabled === false &&
        shiftAfterFwd35.fwdDisabled === false &&
        shiftAfterFwd35.msg === "",
      `平移 0.5 秒就绪：前移禁用 ${shiftReady35.backDisabled}、后移禁用 ${shiftReady35.fwdDisabled}；前移成功：开始 ${JSON.stringify(subsAfterBack35)}，前移禁用 ${shiftAfterBack35.backDisabled}、后移禁用 ${shiftAfterBack35.fwdDisabled}、提示“${shiftAfterBack35.msg}”；后移成功：开始 ${JSON.stringify(subsAfterFwd35)}，提示“${shiftAfterFwd35.msg}”`,
    );
    // E. 换时间线后重算：上传无字幕文件（2 片各 3 秒、转场 0.5 秒、
    //     总时长 5.5 秒），同一倍数 0.5 在无字幕时间线下合法（按
    //     钮恢复、提示清空），平移因无字幕两边都非法、提示
    //     “暂无字幕可平移”。
    const noSubFile35 = join(tmpdir(), "agent-cut-no-subtitles.json");
    writeFileSync(
      noSubFile35,
      JSON.stringify({
        "agent-cut-project": 1,
        title: "无字幕测试",
        aspect: "9:16",
        fps: 30,
        tracks: [{ id: "v1", kind: "video", name: "V1" }],
        clips: [
          { src: "a.webp", duration: 3, track: "v1", caption: "一" },
          { src: "b.webp", duration: 3, track: "v1", caption: "二" },
        ],
        transitions: [{ type: "cross-fade", duration: 0.5 }],
        bgm: null,
        subtitles: [],
      }),
    );
    const fileInput35 = await page.$("#file-input");
    await fileInput35.uploadFile(noSubFile35);
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "5.5 秒",
      { timeout: 5000 },
    );
    const shiftOnFile35 = await shiftState34();
    const batchOnFile35 = await batchState34(
      "#batch-scale-input",
      "#batch-scale-btn",
      "#batch-msg",
    );
    record(
      "换时间线后即时校验重算：上传无字幕文件后倍数 0.5 变合法、平移提示暂无字幕",
      shiftOnFile35.backDisabled === true &&
        shiftOnFile35.fwdDisabled === true &&
        shiftOnFile35.invalid &&
        shiftOnFile35.msg === "暂无字幕可平移。" &&
        batchOnFile35.btnDisabled === false &&
        batchOnFile35.msg === "",
      `平移：前移禁用 ${shiftOnFile35.backDisabled}、后移禁用 ${shiftOnFile35.fwdDisabled}、提示“${shiftOnFile35.msg}”；缩放：按钮禁用 ${batchOnFile35.btnDisabled}、提示“${batchOnFile35.msg}”`,
    );

    // 36. 幽灵块位置精确（PUSH-109）：上传双轨文件（v1 3+3 秒、转场
    //     0.5 秒，v2 10 秒）；把 v2 的第 3 个片段向主轨行拖、再向右
    //     336px（+7 秒），拖动中 v1 行幽灵块左偏移 390px（144 块 +
    //     30 转场标记 + 144 块 + 72 空白）；松手后片段块左缘与幽灵块
    //     左缘一致（390px）、总时长 17 秒、幽灵块消失；撤销后回到
    //     5.5 秒。
    const ghostFile36 = join(tmpdir(), "agent-cut-ghost-exact.json");
    writeFileSync(
      ghostFile36,
      JSON.stringify({
        "agent-cut-project": 1,
        title: "幽灵块精确定位",
        aspect: "9:16",
        fps: 30,
        tracks: [
          { id: "v1", kind: "video", name: "V1" },
          { id: "v2", kind: "video", name: "V2" },
        ],
        clips: [
          { src: "a.webp", duration: 3, track: "v1", caption: "一" },
          { src: "b.webp", duration: 3, track: "v1", caption: "二" },
          { src: "c.webp", duration: 10, track: "v2", caption: "三" },
        ],
        transitions: [{ type: "cross-fade", duration: 0.5 }],
        bgm: null,
        subtitles: [],
      }),
    );
    const fileInput36 = await page.$("#file-input");
    await fileInput36.uploadFile(ghostFile36);
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "5.5 秒",
      { timeout: 5000 },
    );
    const ghostBlock36 = await page.$('[data-track-clip="2"]');
    await ghostBlock36.scrollIntoView();
    const ghostBox36 = await ghostBlock36.boundingBox();
    const laneV1Ghost36 = await page.$('[data-lane="v1"]');
    await laneV1Ghost36.scrollIntoView();
    const boxV1Ghost36 = await laneV1Ghost36.boundingBox();
    const clipsV1Ghost36 = await (
      await page.$('[data-lane="v1"] .track-lane-clips')
    ).boundingBox();
    await page.mouse.move(
      ghostBox36.x + ghostBox36.width / 2,
      ghostBox36.y + ghostBox36.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      ghostBox36.x + ghostBox36.width / 2 + 336,
      boxV1Ghost36.y + boxV1Ghost36.height / 2,
      { steps: 12 },
    );
    await sleep(300);
    const ghostMid36 = await page.$('[data-lane="v1"] .drag-ghost');
    const ghostMidBox36 = ghostMid36 ? await ghostMid36.boundingBox() : null;
    const ghostMidLeft36 = ghostMidBox36 ? ghostMidBox36.x - clipsV1Ghost36.x : -1;
    const ghostMidWidth36 = ghostMidBox36 ? ghostMidBox36.width : -1;
    await page.mouse.up();
    await sleep(700);
    const ghostAfter36 = await page.$(".drag-ghost");
    const ghostBoxAfter36 = await (await page.$('[data-track-clip="2"]')).boundingBox();
    const ghostClipsAfter36 = await (
      await page.$('[data-lane="v1"] .track-lane-clips')
    ).boundingBox();
    const ghostGapAfter36 = ghostBoxAfter36.x - ghostClipsAfter36.x;
    const ghostTotal36 = await page.$eval("#total-duration", (e) => e.textContent);
    const ghostCounts36 = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    await page.click("#undo-btn");
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "5.5 秒",
      { timeout: 5000 },
    );
    record(
      "幽灵块位置精确：带转场标记的轨道上幽灵块左缘与松手后片段块左缘一致（390px）",
      ghostMid36 !== null &&
        Math.abs(ghostMidLeft36 - 390) < 3 &&
        Math.abs(ghostMidWidth36 - 480) < 3 &&
        ghostAfter36 === null &&
        Math.abs(ghostGapAfter36 - 390) < 3 &&
        Math.abs(ghostGapAfter36 - ghostMidLeft36) < 3 &&
        ghostTotal36 === "17 秒" &&
        ghostCounts36.join(",") === "3,0",
      `拖动中 v1 行幽灵块左偏移 ${ghostMidLeft36.toFixed(1)}px（期望 390px）、宽 ${ghostMidWidth36.toFixed(1)}px（期望 480px），松手后片段块左缘 ${ghostGapAfter36.toFixed(1)}px、总时长 ${ghostTotal36}、每行片段数 ${ghostCounts36.join(",")}，幽灵块：${ghostAfter36 === null ? "已消失" : "还在"}，撤销后回到 5.5 秒`,
    );

    // 37. 歧义转场加载拒绝（PUSH-110）：上传含重复 id clip-0 且
    //     转场用 left / right 指 clip-0 的文件——提示“加载失败”
    //     并点名 clip-0，时间线不被替换（仍是上传前的 5.5 秒）；
    //     再上传同文件但转场改成 index 形式——正常加载、总时长
    //     8.5 秒（3+3+3 − 0.5 转场重叠）、三片都在主轨行。
    const ambiguousFile37 = join(tmpdir(), "agent-cut-ambiguous-transition.json");
    const ambiguousJson37 = {
      "agent-cut-project": 1,
      title: "歧义转场测试",
      aspect: "9:16",
      fps: 30,
      tracks: [{ id: "v1", kind: "video", name: "V1" }],
      clips: [
        { id: "clip-0", src: "a.webp", duration: 3, track: "v1", caption: "一" },
        { id: "clip-0", src: "b.webp", duration: 3, track: "v1", caption: "二" },
        { id: "clip-2", src: "c.webp", duration: 3, track: "v1", caption: "三" },
      ],
      transitions: [{ left: "clip-0", right: "clip-2", type: "cross-fade", duration: 0.5 }],
      bgm: null,
      subtitles: [],
    };
    writeFileSync(ambiguousFile37, JSON.stringify(ambiguousJson37));
    const fileInput37 = await page.$("#file-input");
    await fileInput37.uploadFile(ambiguousFile37);
    await page.waitForFunction(
      () => document.querySelector("#load-msg")?.textContent?.includes("加载失败"),
      { timeout: 5000 },
    );
    const loadMsgAmbiguous37 = await page.$eval("#load-msg", (e) => e.textContent);
    const totalAfterAmbiguous37 = await page.$eval("#total-duration", (e) => e.textContent);
    const byIndexJson37 = structuredClone(ambiguousJson37);
    byIndexJson37.transitions = [{ index: 0, type: "cross-fade", duration: 0.5 }];
    const byIndexFile37 = join(tmpdir(), "agent-cut-ambiguous-transition-index.json");
    writeFileSync(byIndexFile37, JSON.stringify(byIndexJson37));
    const fileInput37b = await page.$("#file-input");
    await fileInput37b.uploadFile(byIndexFile37);
    await page.waitForFunction(
      () => document.querySelector("#total-duration")?.textContent === "8.5 秒",
      { timeout: 5000 },
    );
    const loadMsgByIndex37 = await page.$eval("#load-msg", (e) => e.textContent);
    const countsByIndex37 = await page.$$eval("[data-lane]", (els) =>
      els.map((e) => e.querySelectorAll("[data-track-clip]").length),
    );
    record(
      "歧义转场加载拒绝：转场指重复 id 时提示加载失败并点名该 id、时间线不被替换，改 index 后正常加载",
      loadMsgAmbiguous37.includes("加载失败") &&
        loadMsgAmbiguous37.includes("clip-0") &&
        totalAfterAmbiguous37 === "5.5 秒" &&
        loadMsgByIndex37.includes("已加载") &&
        !loadMsgByIndex37.includes("加载失败") &&
        countsByIndex37.join(",") === "3",
      `歧义文件提示“${loadMsgAmbiguous37}”，总时长仍 ${totalAfterAmbiguous37}；index 形式提示“${loadMsgByIndex37}”、每行片段数 ${countsByIndex37.join(",")}`,
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
    preview.kill("SIGTERM");
  }

  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} 通过`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("测试脚本异常：", err);
  process.exitCode = 1;
});
