// ═══════════════════════════════════════════════════════════════
// 共享星光背景：首页与各二级页面（大厅 / 档案 / 玩法）统一使用，
// 营造连续的「星历之海」氛围。在给定 canvas 上绘制飘动星尘。
// 传入 AbortSignal，abort 时自动停止 rAF 并移除 resize 监听。
// ═══════════════════════════════════════════════════════════════

interface Star {
  x: number;
  y: number;
  r: number;
  drift: number;
  tw: number;
  gold: boolean;
}

export function startStarfield(
  canvas: HTMLCanvasElement | null, signal?: AbortSignal, options: { density?: number } = {},
) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d")!;
  const density = options.density || 26000; // 数值越小星越密
  let raf = 0;
  let w = 0;
  let h = 0;
  let stars: Star[] = [];

  function resize() {
    const cw = canvas!.clientWidth;
    const ch = canvas!.clientHeight;
    if (cw <= 0 || ch <= 0) {
      if (w > 1 || h > 1 || stars.length > 0) {
        w = canvas!.width = 1;
        h = canvas!.height = 1;
        stars = [];
      }
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas!.width = Math.max(1, Math.round(cw * dpr));
    h = canvas!.height = Math.max(1, Math.round(ch * dpr));
    const count = Math.round((cw * ch) / density);
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: Math.random() * 1.5 + 0.3,
      drift: Math.random() * 0.18 + 0.02,
      tw: Math.random() * Math.PI * 2,
      gold: Math.random() < 0.32,
    }));
  }
  resize();
  window.addEventListener("resize", resize, { signal });

  let t = 0;
  function frame() {
    if (canvas!.clientWidth <= 0 || canvas!.clientHeight <= 0) {
      // 大厅切入对战隐藏后释放离屏缓冲并跳过绘制，避免高分屏后台空转。
      if (w > 1 || h > 1 || stars.length > 0) {
        w = canvas!.width = 1;
        h = canvas!.height = 1;
        stars = [];
      }
      raf = requestAnimationFrame(frame);
      return;
    }
    if (w <= 1 || h <= 1) resize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    t += 0.016;
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      s.y += s.drift;
      if (s.y > h + 2) {
        s.y = -2;
        s.x = Math.random() * w;
      }
      const a = 0.35 + Math.sin(t * 1.6 + s.tw) * 0.3;
      ctx.globalAlpha = Math.max(0.05, a);
      ctx.fillStyle = s.gold ? "#f0d488" : "#d8e4ff";
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);

  if (signal) signal.addEventListener("abort", () => cancelAnimationFrame(raf));
}
