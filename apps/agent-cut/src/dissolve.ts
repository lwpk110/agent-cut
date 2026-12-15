// 与 FFmpeg xfade 的 frand(x, y) 使用相同的单精度运算顺序。
// 阈值只依赖画面坐标，倒放和定位时不会重新随机撒点。
function thresholds(width: number, height: number) {
  const values = new Uint16Array(width * height);
  const f = Math.fround;
  const dx = f(12.9898), dy = f(78.233), scale = f(43758.545);
  for (let y = 0, i = 0; y < height; y++) {
    const row = f(y * dy);
    for (let x = 0; x < width; x++, i++) {
      const r = f(f(Math.sin(f(f(x * dx) + row))) * scale);
      values[i] = (r - Math.floor(r)) * 65536;
    }
  }
  return values;
}

export function createDissolve(plane: HTMLElement, node: HTMLImageElement | HTMLVideoElement, solid: boolean) {
  const canvas = document.createElement("canvas");
  canvas.className = "monitor-dissolve";
  canvas.setAttribute("aria-hidden", "true");
  plane.append(canvas);
  const ctx = canvas.getContext("2d")!;
  const matte = document.createElement("canvas");
  const alpha = matte.getContext("2d")!;
  let mask: ImageData | undefined;
  let noise: Uint16Array;
  let progress = 0;
  let color = "";
  let lastThreshold = -1;

  function redraw() {
    if (!mask || !canvas.isConnected) return;
    const threshold = progress * 65536;
    if (threshold !== lastThreshold) {
      const bytes = mask.data;
      for (let i = 0; i < noise.length; i++) bytes[i * 4 + 3] = noise[i] < threshold ? 255 : 0;
      alpha.putImageData(mask, 0, 0);
      lastThreshold = threshold;
    }
    const { width, height } = canvas;
    // WebKitGTK 的视频直绘可能忽略 source-in。先画视频、后用普通画布裁切，
    // 不需要读回视频像素，也不会把透明处的上一帧留在结果里。
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, width, height);
    if (solid && color) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
    } else {
      const w = node instanceof HTMLVideoElement ? node.videoWidth : node.naturalWidth;
      const h = node instanceof HTMLVideoElement ? node.videoHeight : node.naturalHeight;
      if (node.hidden || !w || !h || (node instanceof HTMLVideoElement && node.readyState < 2)) return;
      const scale = Math.max(width / w, height / h);
      ctx.drawImage(node, (width - w * scale) / 2, (height - h * scale) / 2, w * scale, h * scale);
    }
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(matte, 0, 0);
  }

  // 以显示尺寸为准，竖屏和横屏均限制在约 52 万像素，避免高分屏每帧重绘原片。
  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (!width || !height || !canvas.isConnected) return;
    const scale = Math.min(window.devicePixelRatio || 1, Math.sqrt(518400 / (width * height)));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    matte.width = canvas.width;
    matte.height = canvas.height;
    mask = ctx.createImageData(canvas.width, canvas.height);
    noise = thresholds(canvas.width, canvas.height);
    lastThreshold = -1;
    redraw();
  });
  resize.observe(solid ? plane : node);

  function paint(value: number, fill: string) {
    if (mask && value === progress && color === fill && !(node instanceof HTMLVideoElement)) return;
    progress = value;
    color = fill;
    redraw();
  }
  function dispose() {
    resize.disconnect();
    canvas.remove();
  }
  return { paint, redraw, dispose };
}
