const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/app-CAhxwKPi.js","assets/core-CwBWH9_g.js","assets/dist-js-DE9Ux1YK.js"])))=>i.map(i=>d[i]);
(function(){let e=document.createElement(`link`).relList;if(e&&e.supports&&e.supports(`modulepreload`))return;for(let e of document.querySelectorAll(`link[rel="modulepreload"]`))n(e);new MutationObserver(e=>{for(let t of e)if(t.type===`childList`)for(let e of t.addedNodes)e.tagName===`LINK`&&e.rel===`modulepreload`&&n(e)}).observe(document,{childList:!0,subtree:!0});function t(e){let t={};return e.integrity&&(t.integrity=e.integrity),e.referrerPolicy&&(t.referrerPolicy=e.referrerPolicy),t.credentials=e.crossOrigin===`use-credentials`?`include`:e.crossOrigin===`anonymous`?`omit`:`same-origin`,t}function n(e){if(e.ep)return;e.ep=!0;let n=t(e);fetch(e.href,n)}})();function e(e){let t=e.clips.reduce((e,t)=>e+(Number(t.duration)||0),0),n=e.transitions.slice(0,Math.max(0,e.clips.length-1)).reduce((e,t)=>e+Math.min(Number(t.duration)||0,1),0);return Math.max(0,t-n)}function t(e){return e==null||!Number.isFinite(e)?`—`:`${e.toFixed(1)} 秒`}function n(e,t){if(e===`audio`||e===`unknown`)return null;if(typeof t==`object`&&t){let e=t.duration_secs;if(typeof e==`number`&&Number.isFinite(e)&&e>0)return Math.round(e*10)/10}return e===`video`?5:3}function r(e,t,n){if(!Number.isFinite(n)||n===0)return{ok:!1,error:`请输入大于 0 的平移秒数。`};if(e.length===0)return{ok:!1,error:`暂无字幕可平移。`};let r=e.map(e=>({...e,start:Math.round((e.start+n)*10)/10,end:Math.round((e.end+n)*10)/10})),i=r.findIndex(e=>e.start<0||e.end>t);return i>=0?{ok:!1,error:r[i].start<0?`第 ${i+1} 条字幕前移后会早于 0 秒，整批未平移。`:`第 ${i+1} 条字幕后移后会超出总时长 ${t.toFixed(1)} 秒，整批未平移。`}:{ok:!0,shifted:r}}function i(t){let n=[];(!t.fps||t.fps<=0)&&n.push(`fps 必须大于 0，当前 ${t.fps}`),t.clips.length===0&&n.push(`timeline 没有片段（clips 为空）`),t.clips.forEach((e,t)=>{e.src&&e.src.trim()||n.push(`片段 ${t+1} 的 src 为空`),(!Number.isFinite(e.duration)||e.duration<=0)&&n.push(`片段 ${t+1} 的时长必须大于 0，当前 ${e.duration}`)}),t.transitions.forEach((e,r)=>{if(!Number.isFinite(e.duration)||e.duration<=0)n.push(`转场 ${r+1} 的时长必须大于 0，当前 ${e.duration}`);else if(r+1<t.clips.length){let i=Math.min(t.clips[r].duration,t.clips[r+1].duration);e.duration>=i&&n.push(`转场 ${r+1} 的时长 ${e.duration} 必须小于相邻片段时长（${i}）`)}}),t.bgm&&((!Number.isFinite(t.bgm.volume)||t.bgm.volume<0||t.bgm.volume>1)&&n.push(`bgm 音量必须在 0 到 1 之间，当前 ${t.bgm.volume}`),t.bgm.src&&t.bgm.src.trim()||n.push(`bgm 的 src 为空`));let r=e(t);return t.subtitles.forEach((e,t)=>{(!Number.isFinite(e.start)||!Number.isFinite(e.end)||e.start<0||e.start>=e.end||e.end>r)&&n.push(`字幕 ${t+1} 的时间范围无效（${e.start}..${e.end}，总时长 ${r.toFixed(1)} 秒）`)}),{ok:n.length===0,errors:n,total_duration_secs:n.length===0?r:null,shot_list:n.length===0?t.clips.map((e,t)=>{let n=(e.caption??``).trim();return n?`${t+1}: ${e.src} (${e.duration.toFixed(1)}s) — ${n}`:`${t+1}: ${e.src} (${e.duration.toFixed(1)}s)`}):[]}}function a(e){if(typeof e!=`object`||!e||Array.isArray(e))throw Error(`timeline.json 顶层必须是一个对象`);let t=e,n=Array.isArray(t.clips)?t.clips:[],r=Array.isArray(t.transitions)?t.transitions:[],i=Array.isArray(t.subtitles)?t.subtitles:[],a=null;return Array.isArray(t.bgm)?a=t.bgm[0]??null:t.bgm&&typeof t.bgm==`object`&&(a=t.bgm),{title:typeof t.title==`string`?t.title:`未命名时间线`,aspect:t.aspect===`16:9`?`16:9`:`9:16`,fps:typeof t.fps==`number`?t.fps:30,clips:n.map(e=>{let t=e;return{src:typeof t.src==`string`?t.src:``,duration:typeof t.duration==`number`?t.duration:0,caption:typeof t.caption==`string`?t.caption:void 0}}),transitions:r.map(e=>{let t=e;return{type:typeof t.type==`string`?t.type:`fade`,duration:typeof t.duration==`number`?t.duration:.5}}),bgm:a,subtitles:i.map(e=>{let t=e;return{start:typeof t.start==`number`?t.start:0,end:typeof t.end==`number`?t.end:0,text:typeof t.text==`string`?t.text:``}})}}function o(e){let t={title:e.title,aspect:e.aspect,fps:e.fps,clips:e.clips.map(e=>({src:e.src,duration:e.duration,...e.caption!==void 0&&e.caption!==null?{caption:e.caption}:{}})),transitions:e.transitions,bgm:e.bgm,subtitles:e.subtitles};return JSON.stringify(t,null,2)}var s={title:`《长生纪年》第一卷推书视频（测试版，10.5 秒）`,aspect:`9:16`,fps:30,clips:[{src:`/home/hatch/workspace/imagine_media/media-generation-qingxi-town-vol1-0-72368ec6-b2cd-4805-9754-394568e627ac.webp`,duration:3,caption:`青溪雪夜`},{src:`/home/hatch/workspace/imagine_media/media-generation-shen-qingya-vol1-0-694693cc-8b91-4d4b-b3ed-ed52572c70f0.webp`,duration:3,caption:`沈青崖，25 岁木匠`},{src:`/home/hatch/workspace/imagine_media/media-generation-su-wanqing-vol1-0-b607a15d-c809-4d4b-b3ed-ed52572c70f0.webp`,duration:3,caption:`苏晚晴，掌心写字`},{src:`/home/hatch/workspace/imagine_media/media-generation-oil-lamp-scene-vol1-0-be57980b-1d33-4992-bea2-f443146d2662.webp`,duration:3,caption:`油灯下补衣`}],transitions:[{type:`fade`,duration:.5},{type:`fade`,duration:.5},{type:`fade`,duration:.5}],bgm:null,subtitles:[{start:0,end:3,text:`雪夜青溪，一饭收留`},{start:3,end:6,text:`沈青崖给自己打了一口无钉棺`},{start:6,end:9,text:`哑妻苏晚晴，掌心写字`},{start:9,end:10.5,text:`陪故人走完一世`}]},ee=`modulepreload`,te=function(e){return`/agent-cut/`+e},ne={},re=function(e){return e.pathname.endsWith(`.css`)},ie=function(e,t,n){if(t in e)return e[t];let r=n();if(!r){e[t]=void 0;return}let i=r.then(()=>{e[t]=void 0},n=>{throw e[t]=void 0,n});return e[t]=i,i},c=function(e,t,n){let r=Promise.resolve();if(t&&t.length>0){let e,i=document.querySelector(`meta[property=csp-nonce]`),a=i?.nonce||i?.getAttribute(`nonce`);function o(e){return Promise.all(e.map(e=>Promise.resolve(e).then(e=>({status:`fulfilled`,value:e}),e=>({status:`rejected`,reason:e}))))}function s(e){return import.meta.resolve?new URL(import.meta.resolve(e)):new URL(e,import.meta.url)}r=o(t.map(t=>{t=te(t,n);let r=s(t),i=re(r);return ie(ne,r.href,()=>{if(e===void 0){e={all:new Set,styles:new Set};let t=document.getElementsByTagName(`link`);for(let n=t.length-1;n>=0;n--){let r=t[n];e.all.add(r.href),r.rel===`stylesheet`&&e.styles.add(r.href)}}if((i?e.styles:e.all).has(r.href))return;let t=document.createElement(`link`);if(t.rel=i?`stylesheet`:ee,i||(t.as=`script`),t.crossOrigin=``,t.href=r.href,a&&t.setAttribute(`nonce`,a),document.head.appendChild(t),i)return new Promise((e,n)=>{let i=a=>{t.removeEventListener(`load`,i),t.removeEventListener(`error`,i),a.type===`error`?n(Error(`Unable to preload CSS for ${r}`)):e(a)};t.addEventListener(`load`,i),t.addEventListener(`error`,i)})})}).filter(e=>e!==void 0))}function i(e){let t=new Event(`vite:preloadError`,{cancelable:!0});if(t.payload=e,window.dispatchEvent(t),!t.defaultPrevented)throw e}return r.then(t=>{for(let e of t||[])e.status===`rejected`&&i(e.reason);return e().catch(i)})},l=null;function u(){return typeof window<`u`&&`__TAURI_INTERNALS__`in window}var ae=null;async function oe(){return ae||(ae=(await c(()=>import(`./core-CwBWH9_g.js`),[])).invoke,ae)}async function d(e,t){if(!u())return l=!1,null;try{let n=await(await oe())(e,t);return l=!0,n}catch{return l=!1,null}}async function f(e,t){if(!u())return l=!1,{ok:!1,error:`Tauri 不可用`};try{let n=await(await oe())(e,t);return l=!0,{ok:!0,value:n}}catch(e){return{ok:!1,error:e instanceof Error?e.message:String(e)}}}var se=[{file:`monkeys-spinning-monkeys.mp3`,title:`Monkeys Spinning Monkeys`,artist:`Kevin MacLeod（incompetech.com）`,license:`CC BY 3.0`,durationLabel:`30 秒`,attribution:`Music: Monkeys Spinning Monkeys by Kevin MacLeod (incompetech.com) — CC BY 3.0`},{file:`industrial-revolution.mp3`,title:`Industrial Revolution`,artist:`Kevin MacLeod（incompetech.com）`,license:`CC BY 3.0`,durationLabel:`30 秒`,attribution:`Music: Industrial Revolution by Kevin MacLeod (incompetech.com) — CC BY 3.0`},{file:`handel-harmonious-blacksmith.mp3`,title:`The Harmonious Blacksmith`,artist:`George Frideric Handel（Musopen 录音）`,license:`CC0`,durationLabel:`30 秒`,attribution:null},{file:`carmen-prelude.mp3`,title:`Carmen — Prelude to Act 1`,artist:`Georges Bizet（Musopen 录音）`,license:`CC0`,durationLabel:`30 秒`,attribution:null},{file:`sneaky-snitch.mp3`,title:`Sneaky Snitch`,artist:`Kevin MacLeod（incompetech.com）`,license:`CC BY`,durationLabel:`30 秒`,attribution:`Music: Sneaky Snitch by Kevin MacLeod (incompetech.com) — CC BY`},{file:`fur-elise.mp3`,title:`Für Elise`,artist:`Ludwig van Beethoven（Gaodifan 演奏录音）`,license:`CC0`,durationLabel:`30 秒`,attribution:null},{file:`carefree.mp3`,title:`Carefree`,artist:`Kevin MacLeod（incompetech.com）`,license:`CC BY`,durationLabel:`30 秒`,attribution:`Music: Carefree by Kevin MacLeod (incompetech.com) — CC BY`},{file:`vivaldi-spring-allegro.mp3`,title:`The Four Seasons — Spring, RV 269, I. Allegro`,artist:`Antonio Vivaldi（The Modena Chamber Orchestra 演奏）`,license:`公有领域`,durationLabel:`30 秒`,attribution:null}],p=null,m=null,h=null,g=null,_=null,v=null,y=!1,b=[],x=null,S=null,C=null,ce=null,w=`agent-cut-output.mp4`,le,T=null,E=null,ue=null,D=null,O=null,k=null,A=null,j=!1,M=!1,N=0,P=null,F=.5,de=48,I=null,L,fe=0,pe=!1;function R(e){let t=document.getElementById(e);if(!t)throw Error(`缺少元素 #${e}`);return t}function z(e){return e.replace(/&/g,`&amp;`).replace(/</g,`&lt;`).replace(/>/g,`&gt;`).replace(/"/g,`&quot;`)}function B(e){let t=e.replace(/\\/g,`/`).split(`/`);return t[t.length-1]||e}function me(e){return/^[A-Za-z0-9_@%+=:,./-]+$/.test(e)?e:`'${e.replace(/'/g,`'\\''`)}'`}function he(){R(`app`).innerHTML=`
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true"></span>
          <h1>agent-cut · 时间轴</h1>
          <span id="tauri-badge" class="badge off">检测 Tauri 连接中…</span>
        </div>
        <p class="topbar-sub">时间线是唯一事实来源：先确认分镜，再规划渲染。</p>
        <div class="topbar-actions">
          <button id="download-btn" type="button" disabled>下载 timeline.json</button>
          <button id="clear-btn" type="button" disabled>清空</button>
        </div>
      </header>

      <div class="workbench">
        <aside class="panel-left">
          <section class="card" id="load-card">
            <h2>加载时间线</h2>
            <div class="row">
              <input id="file-input" type="file" accept=".json,application/json" />
              <button id="sample-btn" type="button">加载《长生纪年》测试时间线</button>
            </div>
            <p id="load-msg" class="note"></p>
          </section>

          <section class="card" id="media-card">
            <h2>本地素材（只索引你选的文件夹）</h2>
            <p class="note">输入本地文件夹路径并点「添加并索引」，只递归扫描该文件夹内的视频 / 图片 / 音频（按扩展名识别），不扫描其他目录，不上传。默认索引为空，搜索返回空列表。</p>
            <div class="row">
              <input id="media-root-input" type="text" placeholder="例如 /home/you/视频" aria-label="媒体文件夹路径" />
              <button id="add-root-btn" type="button" class="primary">添加并索引</button>
            </div>
            <p id="media-roots" class="note">尚未添加文件夹。</p>
            <div class="row">
              <input id="media-search-input" type="text" placeholder="按文件名搜索，留空为全部" aria-label="搜索文件名" />
              <select id="media-kind-select" aria-label="媒体类型">
                <option value="">全部类型</option>
                <option value="video">视频</option>
                <option value="image">图片</option>
                <option value="audio">音频</option>
              </select>
              <button id="media-search-btn" type="button">搜索</button>
            </div>
            <div id="media-result" style="margin-top:12px"></div>
            <div class="row" style="margin-top:12px">
              <button id="pick-mobile-btn" type="button">从手机相册选择</button>
              <span class="hint">仅移动端 Tauri 应用内可用：打开系统选择器，只返回你选中的文件，不扫描相册。</span>
            </div>
            <div id="pick-result" style="margin-top:12px"></div>
          </section>

          <section class="card" id="update-card">
            <h2>应用更新</h2>
            <p class="note">检查 GitHub Release 是否有新版本。只在 Tauri 应用内可用；有新版本时点「下载并安装」才会下载安装，安装完重启应用生效。更新包用签名密钥对校验（PUSH-33 接入的更新器插件）。</p>
            <div class="row">
              <button id="check-update-btn" type="button" class="primary">检查更新</button>
              <button id="install-update-btn" type="button" disabled>下载并安装</button>
              <span id="current-version" class="hint">当前版本：检测中…</span>
            </div>
            <div id="update-result" style="margin-top:12px"></div>
          </section>
        </aside>

        <main class="stage">
          <div class="stage-empty" id="stage-empty">
            <div class="stage-empty-title">还没有加载时间线</div>
            <p>从左侧选择 timeline.json，或加载内置的《长生纪年》测试时间线，预览与编辑面板会在这里出现。</p>
          </div>

          <section class="card" id="preview-card" hidden>
            <h2>预览播放（渲染前粗看）</h2>
            <p class="note">按时间线顺序逐个播片段：视频片段直接播，图片片段按时长停留显示。转场不做精确模拟，只做顺序粗看；以真实渲染结果为准。本地路径只在 Tauri 应用内能播，浏览器预览下可能播不出来。</p>
            <div class="row">
              <button id="preview-play-btn" type="button" class="primary">▶ 播放预览</button>
              <button id="preview-stop-btn" type="button" disabled>停止</button>
            </div>
            <div id="preview-stage" class="preview-stage">
              <img id="preview-img" alt="预览画面" hidden />
              <video id="preview-video" playsinline muted hidden></video>
            </div>
            <p id="preview-status" class="preview-status note">未开始预览</p>
          </section>

          <section class="card" id="editor-card" hidden>
            <h2>时间线信息</h2>
            <div class="meta-grid">
              <div>
                <label for="title-input">标题</label>
                <input id="title-input" type="text" />
              </div>
              <div>
                <label for="aspect-select">画幅</label>
                <select id="aspect-select">
                  <option value="9:16">9:16（竖屏）</option>
                  <option value="16:9">16:9（横屏）</option>
                </select>
              </div>
              <div>
                <label for="fps-input">帧率 fps</label>
                <input id="fps-input" type="number" min="1" step="1" />
              </div>
              <div>
                <label>总时长（片段之和 − 转场重叠）</label>
                <div class="total"><span id="total-duration">—</span></div>
              </div>
            </div>
            <p id="meta-summary" class="note"></p>

            <h3>片段（点击时长 / 字幕可直接编辑）</h3>
            <div class="row" id="batch-bar">
              <label for="batch-duration-input">批量改时长</label>
              <input id="batch-duration-input" type="number" min="0.1" step="0.1" value="3" aria-label="批量设置片段时长（秒）" /> 秒
              <button id="batch-all-btn" type="button" class="mini">全部设为此时长</button>
              <label for="batch-scale-input">按比例缩放</label>
              <input id="batch-scale-input" type="number" min="0.1" step="0.1" value="1" aria-label="批量缩放片段时长倍数" /> 倍
              <button id="batch-scale-btn" type="button" class="mini">按比例缩放</button>
              <label for="nudge-step-select">微调步进</label>
              <select id="nudge-step-select" aria-label="片段时长微调步进（秒）">
                <option value="0.1">0.1 秒</option>
                <option value="0.5" selected>0.5 秒</option>
                <option value="1">1 秒</option>
              </select>
              <span id="batch-msg" class="hint"></span>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th style="width:44px">序号</th><th>素材</th><th style="width:100px">时长（秒）</th><th>字幕 caption</th><th style="width:280px">操作</th></tr>
                </thead>
                <tbody id="clip-rows"></tbody>
              </table>
            </div>

            <h3>字幕</h3>
            <div class="row" id="subtitle-shift-bar">
              <label for="subtitle-shift-input">批量平移字幕</label>
              <input id="subtitle-shift-input" type="number" min="0.1" step="0.1" value="1" aria-label="字幕批量平移秒数" /> 秒
              <button id="shift-subtitles-back-btn" type="button" class="mini">整体前移</button>
              <button id="shift-subtitles-forward-btn" type="button" class="mini">整体后移</button>
              <span id="subtitle-shift-msg" class="hint"></span>
            </div>
            <div id="subtitle-rows"></div>
            <button id="add-subtitle-btn" type="button">+ 添加字幕</button>

            <h3>转场 / 背景音乐</h3>
            <p id="extra-summary" class="note"></p>
            <div id="transition-rows"></div>
            <p class="note">转场时长须小于相邻两片段的时长，否则校验不通过；改转场只影响总时长（片段之和 − 转场重叠），不改片段本身。</p>
          </section>
        </main>

        <aside class="panel-right">
          <section class="card" id="bgm-card" hidden>
            <h2>背景音乐（音乐库）</h2>
            <p class="note">从已入库的 8 首无版权曲目里选一首作 BGM（均为原曲前 30 秒截取）。点选后设为时间线的 bgm 并自动重校验；CC BY 曲目用在视频里时必须保留署名行。</p>
            <div id="bgm-tracks"></div>
            <div class="row" id="bgm-controls" hidden>
              <label for="bgm-volume-input">音量（0–1）</label>
              <input id="bgm-volume-input" type="number" min="0" max="1" step="0.05" value="0.8" />
              <button id="bgm-remove-btn" type="button">移除 BGM</button>
            </div>
            <p id="bgm-attribution" class="note"></p>
            <p id="bgm-msg" class="note"></p>
          </section>

          <section class="card" id="wave-card" hidden>
            <h2>波形</h2>
            <p class="note">用 Web Audio API 在本地解码音频画波形，只读本地文件，不上传。优先解码当前时间线的 BGM，没有 BGM 时可自选一个音频文件。</p>
            <div class="row">
              <input id="wave-file-input" type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac" />
              <button id="wave-bgm-btn" type="button">解码当前 BGM</button>
            </div>
            <canvas id="wave-canvas" class="wave-canvas" width="880" height="96"></canvas>
            <p id="wave-status" class="note">未加载音频</p>
          </section>

          <section class="card" id="validate-card" hidden>
            <h2>校验</h2>
            <div class="row">
              <button id="validate-btn" type="button" class="primary">校验时间线</button>
              <span id="validate-source" class="hint"></span>
            </div>
            <div id="validate-result" style="margin-top:12px"></div>
          </section>

          <section class="card" id="plan-card" hidden>
            <h2>渲染规划（只预览，不执行）</h2>
            <div class="row">
              <label for="output-input">输出文件名</label>
              <input id="output-input" type="text" value="agent-cut-output.mp4" />
              <button id="plan-btn" type="button" class="primary">生成 ffmpeg 参数预览</button>
            </div>
            <p class="note">只显示 plan_render 返回的 ffmpeg 参数，不执行渲染。真实渲染需在下方单独确认。</p>
            <div id="plan-result" style="margin-top:12px"></div>
          </section>

          <section class="card" id="render-card" hidden>
            <h2>渲染执行（先看计划，再确认）</h2>
            <p class="note">流程：上方「校验」通过且「渲染规划」已生成参数预览后，再点「确认渲染」才真正执行。未确认时不跑 ffmpeg、不写任何文件。执行完显示 ffprobe 校验结果。</p>
            <div class="row">
              <button id="render-btn" type="button" class="primary" disabled>确认渲染</button>
              <span id="render-hint" class="hint"></span>
            </div>
            <div id="render-result" style="margin-top:12px"></div>
          </section>
        </aside>

        <footer class="timeline-dock">
          <section class="card" id="track-card" hidden>
            <h2>时间轴（拖拽改时长）</h2>
            <p class="note">拖动片段右侧边缘改时长（48px = 1 秒，最短 0.1 秒），松手后自动重校验；表格里的时长输入框同步更新。</p>
            <div class="track-scroll"><div class="track" id="track"></div></div>
          </section>
        </footer>
      </div>
    </div>`}function V(){p&&(R(`title-input`).value=p.title,R(`aspect-select`).value=p.aspect,R(`fps-input`).value=String(p.fps),R(`meta-summary`).textContent=`${p.clips.length} 个片段 · ${p.transitions.length} 个转场 · ${p.subtitles.length} 条字幕 · `+(p.bgm?`BGM：${B(p.bgm.src)}（音量 ${p.bgm.volume}）`:`无 BGM`),ge(),_e(),H())}function ge(){p&&(R(`extra-summary`).textContent=p.transitions.length>0?`转场：${p.transitions.map((e,t)=>`${t+1}. ${e.type} ${e.duration}s`).join(`； `)}`:`无转场`)}function _e(){if(!p)return;let e=R(`transition-rows`);e.innerHTML=p.transitions.length===0?`<p class="empty">无转场（片段之间直接硬切）。</p>`:p.transitions.map((e,t)=>`<div class="sub-row">
        <span>转场 ${t+1}（片段 ${t+1} → ${t+2}）· ${z(e.type)}</span>
        <input type="number" min="0.1" step="0.1" value="${e.duration}"
          data-transition="${t}" aria-label="转场 ${t+1} 时长（秒）" /> 秒
      </div>`).join(``)}function H(){p&&(R(`total-duration`).textContent=t(e(p)))}function U(){if(!p)return;let e=R(`clip-rows`),t=p.clips;e.innerHTML=t.length===0?`<tr><td colspan="5" class="empty">暂无片段</td></tr>`:t.map((e,n)=>`<tr>
        <td>${n+1}</td>
        <td><span class="src" title="${z(e.src)}">${z(B(e.src))}</span></td>
        <td><input type="number" min="0.1" step="0.1" value="${e.duration}"
             data-clip="${n}" data-field="duration" aria-label="片段 ${n+1} 时长" /></td>
        <td><input type="text" value="${z(e.caption??``)}"
             data-clip="${n}" data-field="caption" placeholder="无字幕"
             aria-label="片段 ${n+1} 字幕" /></td>
        <td><button type="button" class="mini" data-move-clip="${n}" data-dir="-1" ${n===0?`disabled`:``} aria-label="片段 ${n+1} 上移">↑</button> <button type="button" class="mini" data-move-clip="${n}" data-dir="1" ${n===t.length-1?`disabled`:``} aria-label="片段 ${n+1} 下移">↓</button> <button type="button" class="mini" data-nudge-clip="${n}" data-step="${-F}" ${e.duration<=F?`disabled`:``} aria-label="片段 ${n+1} 时长减 ${F} 秒">−${F}s</button> <button type="button" class="mini" data-nudge-clip="${n}" data-step="${F}" ${e.duration>=60?`disabled`:``} aria-label="片段 ${n+1} 时长加 ${F} 秒">+${F}s</button> <button type="button" class="mini" data-dup-clip="${n}" aria-label="复制片段 ${n+1}">复制</button> <button type="button" class="mini" data-split-clip="${n}" aria-label="分割片段 ${n+1}">分割</button> <button type="button" class="del" data-del-clip="${n}" aria-label="移除片段 ${n+1}">移除</button></td>
      </tr>`).join(``)}function W(){if(!p)return;let e=R(`subtitle-rows`);e.innerHTML=p.subtitles.length===0?`<p class="empty">暂无字幕，可点击下方按钮添加。</p>`:p.subtitles.map((e,t)=>`<div class="sub-row">
        <span>${t+1}.</span>
        <input type="number" min="0" step="0.1" value="${e.start}"
          data-sub="${t}" data-field="start" aria-label="字幕 ${t+1} 开始时间" /> —
        <input type="number" min="0" step="0.1" value="${e.end}"
          data-sub="${t}" data-field="end" aria-label="字幕 ${t+1} 结束时间" />
        <input type="text" value="${z(e.text)}"
          data-sub="${t}" data-field="text" placeholder="字幕文本"
          aria-label="字幕 ${t+1} 文本" />
        <button type="button" class="del" data-del-sub="${t}">删除</button>
      </div>`).join(``)}function ve(){let e=B(p?.bgm?.src??``);return se.some(t=>t.file===e)?e:null}function G(){let e=R(`bgm-tracks`),t=ve();e.innerHTML=se.map(e=>{let n=t===e.file;return`<div class="bgm-track${n?` selected`:``}">
      <button type="button" data-bgm-track="${e.file}" aria-pressed="${n}">
        ${n?`✓ 已选 · `:``}${z(e.title)}
      </button>
      <span class="hint">${z(e.artist)} · ${z(e.license)} · ${e.durationLabel}</span>
    </div>`}).join(``);let n=R(`bgm-controls`),r=R(`bgm-attribution`);if(p?.bgm){n.hidden=!1,R(`bgm-volume-input`).value=String(p.bgm.volume);let e=se.find(e=>e.file===t);r.textContent=e?.attribution?`署名（用在视频里时保留这行）：${e.attribution}`:e?`${e.license}曲目，无需署名。`:`当前 BGM 不是音乐库曲目：${B(p.bgm.src)}`}else n.hidden=!0,r.textContent=``;R(`bgm-msg`).textContent=T??``}async function ye(e){if(!p)return;T=null;let t=p.bgm?.volume??.8;if(u()){let n=await f(`resolve_bundled_music`,{file:e});if(Q(),!n.ok){T=`设置 BGM 失败：${n.error}`,G();return}p.bgm={src:n.value,volume:t}}else p.bgm={src:`assets/music/${e}`,volume:t},T=`浏览器预览模式：BGM 路径为相对路径，仅作选择演示；在 Tauri 应用内选择时会解析为打包资源的绝对路径，渲染才用得到。`;V(),G(),$()}function K(){let e=R(`track`),t=p;if(!t){e.innerHTML=``;return}let n=[];t.clips.forEach((e,r)=>{let i=Math.max(24,e.duration*de),a=!Number.isFinite(e.duration)||e.duration<=0,o=(e.caption??``).trim()||B(e.src);if(n.push(`<div class="clip-block${a?` invalid`:``}" style="width:${i}px" data-track-clip="${r}" title="${z(B(e.src))}"><span>${z(o)}</span><span class="clip-dur" data-track-dur="${r}">${e.duration.toFixed(1)}s</span><div class="clip-handle" data-handle="${r}" title="拖动改时长"></div></div>`),r<t.transitions.length){let e=t.transitions[r];n.push(`<div class="transition-mark" title="转场 ${z(e.type)}">${z(e.type)}<br>${e.duration}s</div>`)}}),e.innerHTML=n.join(``)}function be(e){if(!I||!p)return;let t=p.clips[I.index];if(!t)return;let n=I.startDuration+(e.clientX-I.startX)/de,r=Math.min(60,Math.max(.1,Math.round(n*10)/10));t.duration=r;let i=document.querySelector(`[data-track-clip="${I.index}"]`);i&&(i.style.width=`${Math.max(24,r*de)}px`);let a=document.querySelector(`[data-track-dur="${I.index}"]`);a&&(a.textContent=`${r.toFixed(1)}s`);let o=document.querySelector(`input[data-clip="${I.index}"][data-field="duration"]`);o&&(o.value=String(r)),H()}function xe(){I&&(I=null,U(),V(),$())}function Se(e,t,n){let r=R(`wave-canvas`),i=r.getContext(`2d`);if(!i)return;let a=r.width,o=r.height;i.clearRect(0,0,a,o);let s=a/e.length;i.fillStyle=n?`#565863`:`#5aa2ff`,e.forEach((e,t)=>{let n=Math.max(2,e*(o-8));i.fillRect(t*s+1,(o-n)/2,Math.max(1,s-2),n)}),R(`wave-status`).textContent=t+(n?`（占位波形，未成功解码音频）`:``)}function q(e){Se(Array.from({length:160},(e,t)=>.25+.2*Math.abs(Math.sin(t*.35))+.15*Math.abs(Math.sin(t*.11))),e,!0)}async function Ce(e,t){let n=null;try{n=new AudioContext;let r=await n.decodeAudioData(e),i=r.getChannelData(0),a=[],o=Math.max(1,Math.floor(i.length/160));for(let e=0;e<160;e++){let t=0,n=e*o;for(let e=0;e<o;e+=8){let r=Math.abs(i[n+e]??0);r>t&&(t=r)}a.push(Math.min(1,t))}Se(a,`${t} · ${r.duration.toFixed(1)} 秒 · ${r.sampleRate} Hz`,!1)}catch{q(`${t}：无法解码该音频`)}finally{n&&n.close()}}async function we(){let e=p?.bgm;if(!e){R(`wave-status`).textContent=`当前时间线没有 BGM，请自选一个音频文件。`;return}let t=e.src;if(u()){try{let{convertFileSrc:e}=await c(async()=>{let{convertFileSrc:e}=await import(`./core-CwBWH9_g.js`);return{convertFileSrc:e}},[]),n=e(t),r=await fetch(n);if(!r.ok)throw Error(`读取失败：${r.status}`);await Ce(await r.arrayBuffer(),`BGM：${B(t)}`)}catch{q(`BGM：${B(t)} 无法读取或解码`)}Q()}else{let e=B(t);if(se.some(t=>t.file===e)){try{let t=await fetch(`/agent-cut/music/${e}`);if(!t.ok)throw Error(`读取失败：${t.status}`);await Ce(await t.arrayBuffer(),`BGM：${e}`)}catch{q(`BGM：${e} 无法读取或解码`)}return}R(`wave-status`).textContent=`浏览器预览模式读不到本地 BGM 路径，请自选音频文件。`}}function Te(e){return/\.(mp4|webm|mov|mkv|m4v)$/i.test(e)}async function Ee(e){if(!u())return e;try{let{convertFileSrc:t}=await c(async()=>{let{convertFileSrc:e}=await import(`./core-CwBWH9_g.js`);return{convertFileSrc:e}},[]);return t(e)}catch{return e}}function J(){pe=!1,window.clearTimeout(L),L=void 0;let e=R(`preview-video`);e.pause(),e.removeAttribute(`src`),e.load(),R(`preview-play-btn`).disabled=!1,R(`preview-stop-btn`).disabled=!0,R(`preview-status`).textContent=fe>0?`预览已停止`:`未开始预览`}async function De(){p&&p.clips.length!==0&&!pe&&(pe=!0,fe=0,R(`preview-play-btn`).disabled=!0,R(`preview-stop-btn`).disabled=!1,await Oe(0))}async function Oe(e){if(!p||!pe)return;if(e>=p.clips.length){J(),R(`preview-status`).textContent=`预览播放完毕（顺序粗看，不含精确转场）。`;return}fe=e;let t=p.clips[e];R(`preview-stage`).classList.toggle(`wide`,p.aspect===`16:9`);let n=R(`preview-img`),r=R(`preview-video`),i=Math.max(100,t.duration*1e3),a=`第 ${e+1}/${p.clips.length} 片段 · ${(t.caption??``).trim()||B(t.src)} · ${t.duration.toFixed(1)} 秒`;R(`preview-status`).textContent=`正在预览：${a}`;let o=await Ee(t.src);if(window.clearTimeout(L),L=void 0,Te(t.src)){n.hidden=!0,r.hidden=!1,r.src=o;try{await r.play()}catch{}}else r.pause(),r.hidden=!0,n.hidden=!1,n.src=o;L=window.setTimeout(()=>void Oe(e+1),i)}function ke(){let e=R(`validate-result`),n=R(`validate-source`);m?(n.textContent=l===!1?`浏览器预览模式：Tauri 命令不可用，以下为本地同规则校验结果`:`由 Tauri 命令 validate_timeline 校验`,e.innerHTML=m.ok?`
      <div class="status-ok">✓ 校验通过 · 总时长 ${t(m.total_duration_secs)}</div>
      <ul class="shots">${m.shot_list.map(e=>`<li>${z(e)}</li>`).join(``)}</ul>`:`
      <div class="status-bad">✗ 校验未通过</div>
      <ul class="errors">${m.errors.map(e=>`<li>${z(e)}</li>`).join(``)}</ul>`):(e.innerHTML=``,n.textContent=``)}function Ae(){let e=R(`plan-result`);g?e.innerHTML=`<div class="status-bad">✗ ${z(g)}</div>`:h?(e.innerHTML=`
    <p class="note">ffmpeg 参数预览（只读，不执行）：</p>
    <pre class="plan">ffmpeg ${h.map(me).join(` `)}</pre>`,Y()):e.innerHTML=``}function Y(){let e=R(`render-btn`),t=R(`render-hint`);p?l===!1?(e.disabled=!0,t.textContent=`浏览器预览模式：渲染需在 Tauri 应用内运行。`):y?(e.disabled=!0,t.textContent=`渲染进行中…`):m?.ok?h?(e.disabled=!1,t.textContent=`将输出到 ${w}，点按钮即执行。`):(e.disabled=!0,t.textContent=`请先点上方「生成 ffmpeg 参数预览」。`):(e.disabled=!0,t.textContent=`请先让上方校验通过。`):(e.disabled=!0,t.textContent=``)}function je(){let e=R(`render-result`);if(v){e.innerHTML=`<div class="status-bad">✗ ${z(v)}</div>`;return}if(y){e.innerHTML=`<div class="note">渲染进行中，请稍候…</div>`;return}if(!_){e.innerHTML=``;return}let n=_;e.innerHTML=n.success?`
      <div class="status-ok">✓ 渲染成功 · ffprobe 校验通过</div>
      <ul class="shots">
        <li>输出：${z(n.output)}</li>
        <li>时长：${t(n.duration_secs)}</li>
        <li>分辨率：${n.width??`—`}×${n.height??`—`}</li>
        <li>音频轨：${n.has_audio?`有`:`无`}</li>
        <li>ffmpeg 返回码：${n.ffmpeg_exit_code??`—`}</li>
      </ul>`:`
      <div class="status-bad">✗ 渲染失败</div>
      <ul class="errors"><li>${z(n.error??`未知错误`)}</li></ul>`}function Me(e){let t=e.toLowerCase();return/\.(mp4|mov|mkv|webm)$/.test(t)?`video`:/\.(png|jpg|jpeg|webp|gif)$/.test(t)?`image`:/\.(mp3|wav|aac|flac|ogg|m4a)$/.test(t)?`audio`:`unknown`}function Ne(e,t,r){if(!p)return`请先加载或新建一个时间线，再把素材加进来。`;let i=n(t,r);return i===null?t===`audio`?`音频素材请用作 BGM，不能直接加为视频片段。`:`无法识别该文件类型，暂不能加到时间线（可手动写进 timeline.json 再加载）。`:(p.clips.push({src:e,duration:i,caption:null}),U(),V(),K(),$(),`已把 ${B(e)} 加到时间线（第 ${p.clips.length} 个片段，${i.toFixed(1)} 秒），可在片段表里改时长。`)}function Pe(e){p&&Number.isInteger(e)&&p.clips[e]&&(J(),p.clips.splice(e,1),U(),V(),K(),$())}function Fe(e,t){if(!p)return;let n=e+t;Number.isInteger(e)&&p.clips[e]&&p.clips[n]&&(J(),[p.clips[e],p.clips[n]]=[p.clips[n],p.clips[e]],U(),V(),K(),$())}function Ie(e){p&&Number.isInteger(e)&&p.clips[e]&&(J(),p.clips.splice(e+1,0,{...p.clips[e]}),U(),V(),K(),$())}function Le(e){if(!p||!Number.isInteger(e)||!p.clips[e])return;J();let t=p.clips[e].duration/2;p.clips[e].duration=t,p.clips.splice(e+1,0,{...p.clips[e]}),U(),V(),K(),$()}function Re(){if(!p)return;let e=R(`batch-msg`),t=Number(R(`batch-duration-input`).value);if(!Number.isFinite(t)||t<=0)e.textContent=`请输入大于 0 的时长（秒）。`;else{e.textContent=``,J();for(let e of p.clips)e.duration=t;U(),V(),K(),$()}}function ze(){if(!p)return;let e=R(`batch-msg`),t=Number(R(`batch-scale-input`).value);if(!Number.isFinite(t)||t<=0){e.textContent=`请输入大于 0 的缩放倍数。`;return}let n=p.clips.map(e=>Math.round(e.duration*t*10)/10);n.some(e=>e<=0)?e.textContent=`缩放后有片段时长会变成 0 秒，请用更大的倍数。`:(e.textContent=``,J(),p.clips.forEach((e,t)=>{e.duration=n[t]}),U(),V(),K(),$())}function Be(t){if(!p)return;let n=R(`subtitle-shift-msg`),i=Number(R(`subtitle-shift-input`).value);if(!Number.isFinite(i)||i<=0){n.textContent=`请输入大于 0 的平移秒数。`;return}let a=r(p.subtitles,e(p),t*i);!a.ok||!a.shifted?n.textContent=a.error??`平移失败。`:(n.textContent=`已把 ${p.subtitles.length} 条字幕整体${t<0?`前移`:`后移`} ${i} 秒。`,p.subtitles=a.shifted,W(),V(),$())}function Ve(e,t){if(!p||!Number.isInteger(e)||!p.clips[e])return;let n=Math.round((p.clips[e].duration+t)*10)/10;n<=0||(J(),p.clips[e].duration=Math.min(60,n),U(),V(),K(),$())}function X(){R(`media-roots`).textContent=b.length===0?`尚未添加文件夹。`:`已索引文件夹（${b.length} 个）：${b.join(`； `)}`+(ce?` · ${ce}`:``);let e=R(`media-result`);e.innerHTML=S?`<div class="status-bad">✗ ${z(S)}</div>`:x===null?``:x.length===0?`<p class="empty">没有匹配的素材（索引为空或无匹配项）。</p>`:(C?`<p class="note">${z(C)}</p>`:``)+`<ul class="shots">${x.map((e,t)=>`<li>[${z(e.kind)}] ${z(B(e.path))} <span class="hint">${z(e.path)}</span>`+(e.kind===`video`||e.kind===`image`?` <button type="button" data-add-clip="${t}">加到时间线</button>`:` <span class="hint">音频请用作 BGM</span>`)+`</li>`).join(``)}</ul>`}async function He(){let e=R(`media-root-input`).value.trim();if(!e){S=`请先输入一个本地文件夹路径。`,x=null,X();return}let t=await d(`add_media_root`,{path:e});Q(),t===null?(S=`当前为浏览器预览模式，媒体索引需在 Tauri 应用内运行。`,x=null):(S=null,b.includes(e)||b.push(e),x=null,ce=`本次新增 ${t.indexed} 个，索引共 ${t.total_items} 个`+(t.skipped_roots.length>0?` · 跳过不存在的目录：${t.skipped_roots.join(`； `)}`:``)),X()}async function Ue(){let e=R(`media-search-input`).value,t=await d(`search_media`,{query:e,kind:R(`media-kind-select`).value||null});Q(),C=null,t===null?(S=`当前为浏览器预览模式，媒体搜索需在 Tauri 应用内运行。`,x=null):(S=null,x=t),X()}function We(){let e=R(`pick-result`);e.innerHTML=ue?`<div class="status-bad">✗ ${z(ue)}</div>`:E===null?``:E.length===0?`<p class="empty">未选择任何文件。</p>`:(D?`<p class="note">${z(D)}</p>`:``)+`<ul class="shots">${E.map((e,t)=>{if(!e.is_path)return`<li>${z(e.display)}（链接，复制到本地失败，暂无法用于渲染）</li>`;let n=Me(e.display),r=n===`video`||n===`image`?` <button type="button" data-add-pick="${t}">加到时间线</button>`:n===`audio`?` <span class="hint">音频请用作 BGM</span>`:` <span class="hint">未识别类型，暂不能一键加到时间线</span>`;return`<li>${z(e.display)}${r}</li>`}).join(``)}</ul>`}async function Ge(){let e=await f(`pick_mobile_media`,{});if(Q(),!e.ok)ue=e.error===`Tauri 不可用`?`当前为浏览器预览模式，手机相册选择需在 Tauri 移动端应用内运行。`:e.error,E=null,D=null;else{ue=null,E=e.value,D=null;let t=0,n=0,r=0,i=0;for(let e of E){if(e.is_path)continue;let a=await f(`copy_mobile_media_to_local`,{uri:e.display});a.ok?(e.display=a.value.local_path,e.is_path=!0,t+=1,(await f(`add_media_file`,{path:a.value.local_path})).ok?r+=1:i+=1):n+=1}if(t>0||n>0){let e=r>0?`其中 ${r} 个已加入媒体索引，可在媒体搜索中找到。`:``,a=i>0?`（${i} 个因无法识别文件类型未加入索引，但文件已在本地，可直接用于渲染。）`:``;D=n===0?`已把 ${t} 个手机链接复制到本地，可用于渲染。${e}${a}`:`已复制 ${t} 个，${n} 个复制失败（仍显示为链接，无法用于渲染）。${e}${a}`}}We()}function Z(){R(`current-version`).textContent=O===null?`当前版本：检测中…`:O===``?`当前版本：浏览器预览（Tauri 不可用）`:`当前版本：v${O}`;let e=R(`check-update-btn`),t=R(`install-update-btn`);e.disabled=j||M,t.disabled=A===null||j||M;let n=R(`update-result`),r=[];k&&r.push(`<div class="note">${z(k)}</div>`),A&&r.push(`<div class="status-ok">✓ 发现新版本 v${z(A.version)}（当前 v${z(O??`?`)}）</div>`+(A.body?`<p class="note">更新说明：</p><pre class="plan">${z(A.body)}</pre>`:`<p class="note">该版本没有附带更新说明。</p>`)+(M?`<p class="note">正在下载安装…`+(P===null?N>0?`已下载 ${N} 字节`:``:`已下载 ${N} / ${P} 字节`)+`</p>`:``)),n.innerHTML=r.join(``)}async function Ke(){if(!u())O=``,Z();else{try{let{getVersion:e}=await c(async()=>{let{getVersion:e}=await import(`./app-CAhxwKPi.js`);return{getVersion:e}},__vite__mapDeps([0,1]));O=await e()}catch{O=``}Z()}}async function qe(){if(!(j||M)){if(!u())k=`当前为浏览器预览模式，检查更新需在 Tauri 应用内运行。`,A=null,Z();else{j=!0,k=`正在检查更新…`,A=null,Z();try{let{check:e}=await c(async()=>{let{check:e}=await import(`./dist-js-DE9Ux1YK.js`);return{check:e}},__vite__mapDeps([2,1])),t=await e();t?(A={version:t.version,body:t.body??null},k=null,await t.close().catch(()=>{})):(k=`当前已是最新版本（v${O??`?`}）。`,A=null)}catch(e){k=`检查更新失败：${e instanceof Error?e.message:String(e)}`,A=null}finally{j=!1,Q(),Z()}}}}async function Je(){if(A===null||j||M)return;if(!u()){k=`当前为浏览器预览模式，下载安装需在 Tauri 应用内运行。`,Z();return}let e=A.version;M=!0,N=0,P=null,k=`正在下载 v${e}…`,Z();try{let{check:e}=await c(async()=>{let{check:e}=await import(`./dist-js-DE9Ux1YK.js`);return{check:e}},__vite__mapDeps([2,1])),t=await e();t?(await t.downloadAndInstall(e=>{e.event===`Started`?P=e.data.contentLength??null:e.event===`Progress`&&(N+=e.data.chunkLength),Z()}),k=`v${t.version} 已下载并安装，重启应用后生效。`,A=null,await t.close().catch(()=>{})):(k=`没有可安装的更新（可能已是最新版本），请重新检查更新。`,A=null)}catch(e){k=`下载安装失败：${e instanceof Error?e.message:String(e)}`}finally{M=!1,Q(),Z()}}function Q(){let e=R(`tauri-badge`);l===!0?(e.textContent=`Tauri 已连接`,e.classList.remove(`off`)):l===!1?(e.textContent=`浏览器预览：Tauri 不可用（编辑与本地校验可用）`,e.classList.add(`off`)):(e.textContent=`检测 Tauri 连接中…`,e.classList.add(`off`))}function Ye(e,t){p=e,m=null,h=null,g=null,_=null,v=null,y=!1,R(`stage-empty`).hidden=!0,R(`editor-card`).hidden=!1,R(`track-card`).hidden=!1,R(`bgm-card`).hidden=!1,R(`wave-card`).hidden=!1,R(`preview-card`).hidden=!1,R(`validate-card`).hidden=!1,R(`plan-card`).hidden=!1,R(`render-card`).hidden=!1,R(`download-btn`).disabled=!1,R(`clear-btn`).disabled=!1,R(`load-msg`).textContent=t,V(),U(),K(),G(),q(`未加载音频`),J(),W(),ke(),Ae(),je(),Y(),Xe()}async function Xe(){p&&(m=await d(`validate_timeline`,{json:o(p)})??i(p),Q(),ke(),Y())}async function Ze(){if(!p||y)return;y=!0,_=null,v=null,je(),Y();let e=await d(`render_timeline`,{json:o(p),output:w,confirm:!0});y=!1,Q(),e===null?v=`当前为浏览器预览模式，渲染需在 Tauri 应用内运行。编辑与本地校验不受影响。`:_=e,je(),Y()}function $(){window.clearTimeout(le),le=window.setTimeout(()=>void Xe(),400)}async function Qe(){if(!p)return;h=null,g=null,Ae();let e=await d(`plan_render`,{json:o(p),output:w});Q(),e===null?g=`当前为浏览器预览模式，plan_render 需要在 Tauri 应用内运行。编辑与本地校验不受影响。`:h=e,Ae()}function $e(){R(`file-input`).addEventListener(`change`,e=>{let t=e.target.files?.[0];if(!t)return;let n=new FileReader;n.onload=()=>{try{Ye(a(JSON.parse(String(n.result))),`已加载 ${t.name}`)}catch(e){R(`load-msg`).textContent=`加载失败：${e instanceof Error?e.message:String(e)}`}},n.onerror=()=>{R(`load-msg`).textContent=`读取文件失败，请重试。`},n.readAsText(t)}),R(`sample-btn`).addEventListener(`click`,()=>{Ye(JSON.parse(JSON.stringify(s)),`已加载内置《长生纪年》测试时间线（示例数据）`)}),R(`download-btn`).addEventListener(`click`,()=>{if(!p)return;let e=new Blob([o(p)],{type:`application/json`}),t=URL.createObjectURL(e),n=document.createElement(`a`);n.href=t,n.download=`timeline.json`,n.click(),URL.revokeObjectURL(t)}),R(`clear-btn`).addEventListener(`click`,()=>{p=null,m=null,h=null,g=null,_=null,v=null,y=!1,J(),R(`editor-card`).hidden=!0,R(`track-card`).hidden=!0,R(`bgm-card`).hidden=!0,R(`wave-card`).hidden=!0,R(`preview-card`).hidden=!0,R(`validate-card`).hidden=!0,R(`plan-card`).hidden=!0,R(`render-card`).hidden=!0,R(`stage-empty`).hidden=!1,R(`download-btn`).disabled=!0,R(`clear-btn`).disabled=!0,R(`load-msg`).textContent=``}),R(`title-input`).addEventListener(`input`,e=>{p&&(p.title=e.target.value,$())}),R(`aspect-select`).addEventListener(`change`,e=>{p&&(p.aspect=e.target.value,$())}),R(`fps-input`).addEventListener(`input`,e=>{if(!p)return;let t=Number(e.target.value);Number.isFinite(t)&&(p.fps=Math.trunc(t)),$()}),R(`clip-rows`).addEventListener(`input`,e=>{if(!p)return;let t=e.target,n=Number(t.dataset.clip),r=t.dataset.field;if(Number.isInteger(n)&&p.clips[n]){if(r===`duration`){let e=Number(t.value);Number.isFinite(e)&&(p.clips[n].duration=e),H(),K()}else r===`caption`&&(p.clips[n].caption=t.value);$()}}),R(`transition-rows`).addEventListener(`input`,e=>{if(!p)return;let t=e.target,n=Number(t.dataset.transition);if(!Number.isInteger(n)||!p.transitions[n])return;let r=Number(t.value);Number.isFinite(r)&&(p.transitions[n].duration=r),H(),K(),ge(),$()}),R(`clip-rows`).addEventListener(`click`,e=>{if(!p)return;let t=e.target.closest(`[data-move-clip]`);if(t){Fe(Number(t.dataset.moveClip),Number(t.dataset.dir)===-1?-1:1);return}let n=e.target.closest(`[data-nudge-clip]`);if(n){Ve(Number(n.dataset.nudgeClip),Number(n.dataset.step));return}let r=e.target.closest(`[data-dup-clip]`);if(r){Ie(Number(r.dataset.dupClip));return}let i=e.target.closest(`[data-split-clip]`);if(i){Le(Number(i.dataset.splitClip));return}let a=e.target.closest(`[data-del-clip]`);a&&Pe(Number(a.dataset.delClip))}),R(`batch-all-btn`).addEventListener(`click`,()=>Re()),R(`batch-scale-btn`).addEventListener(`click`,()=>ze()),R(`nudge-step-select`).addEventListener(`change`,e=>{let t=Number(e.target.value);[.1,.5,1].includes(t)&&(F=t,U())}),R(`subtitle-rows`).addEventListener(`input`,e=>{if(!p)return;let t=e.target,n=Number(t.dataset.sub),r=t.dataset.field;if(Number.isInteger(n)&&p.subtitles[n]){if(r===`start`||r===`end`){let e=Number(t.value);Number.isFinite(e)&&(p.subtitles[n][r]=e)}else r===`text`&&(p.subtitles[n].text=t.value);$()}}),R(`subtitle-rows`).addEventListener(`click`,e=>{if(!p)return;let t=e.target.closest(`[data-del-sub]`);t&&(p.subtitles.splice(Number(t.dataset.delSub),1),W(),V(),$())}),R(`add-subtitle-btn`).addEventListener(`click`,()=>{if(!p)return;let t=e(p);p.subtitles.push({start:0,end:Math.min(1,t),text:``}),W(),V(),$()}),R(`shift-subtitles-back-btn`).addEventListener(`click`,()=>Be(-1)),R(`shift-subtitles-forward-btn`).addEventListener(`click`,()=>Be(1)),R(`track`).addEventListener(`pointerdown`,e=>{if(!p)return;let t=e.target.closest(`[data-handle]`);if(!t)return;let n=Number(t.dataset.handle),r=p.clips[n];r&&(I={index:n,startX:e.clientX,startDuration:r.duration,pointerId:e.pointerId},t.setPointerCapture(e.pointerId),e.preventDefault())}),document.addEventListener(`pointermove`,e=>be(e)),document.addEventListener(`pointerup`,()=>xe()),document.addEventListener(`pointercancel`,()=>xe()),R(`bgm-tracks`).addEventListener(`click`,e=>{let t=e.target.closest(`[data-bgm-track]`);t&&ye(t.dataset.bgmTrack)}),R(`bgm-volume-input`).addEventListener(`input`,e=>{if(!p?.bgm)return;let t=Number(e.target.value);Number.isFinite(t)&&(p.bgm.volume=Math.min(1,Math.max(0,t))),V(),$()}),R(`bgm-remove-btn`).addEventListener(`click`,()=>{p&&(p.bgm=null,T=null,V(),G(),$())}),R(`wave-file-input`).addEventListener(`change`,e=>{let t=e.target.files?.[0];t&&(async()=>{await Ce(await t.arrayBuffer(),t.name)})()}),R(`wave-bgm-btn`).addEventListener(`click`,()=>void we()),R(`preview-play-btn`).addEventListener(`click`,()=>void De()),R(`preview-stop-btn`).addEventListener(`click`,()=>J()),R(`validate-btn`).addEventListener(`click`,()=>void Xe()),R(`output-input`).addEventListener(`input`,e=>{w=e.target.value.trim()||`agent-cut-output.mp4`}),R(`plan-btn`).addEventListener(`click`,()=>void Qe()),R(`render-btn`).addEventListener(`click`,()=>void Ze()),R(`add-root-btn`).addEventListener(`click`,()=>void He()),R(`media-search-btn`).addEventListener(`click`,()=>void Ue()),R(`pick-mobile-btn`).addEventListener(`click`,()=>void Ge()),R(`media-result`).addEventListener(`click`,e=>{let t=e.target.closest(`[data-add-clip]`);if(!t||!x)return;let n=x[Number(t.dataset.addClip)];n&&(C=Ne(n.path,n.kind,n.probe),X())}),R(`pick-result`).addEventListener(`click`,e=>{let t=e.target.closest(`[data-add-pick]`);if(!t||!E)return;let n=E[Number(t.dataset.addPick)];n&&n.is_path&&(D=Ne(n.display,Me(n.display),null),We())}),R(`check-update-btn`).addEventListener(`click`,()=>void qe()),R(`install-update-btn`).addEventListener(`click`,()=>void Je()),R(`media-search-input`).addEventListener(`keydown`,e=>{e.key===`Enter`&&Ue()})}he(),$e(),X(),Z(),Q(),Ke(),(async()=>{await d(`get_timeline`,{json:o(s)}),Q()})();