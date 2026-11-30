'use strict';
/** 低分辨率像素渲染层：文字二值化（无抗锯齿）+ 16bit 调色板绘图工具 */
(function (global) {
  const PAL = {
    black: '#07030F',
    navy: '#100726',
    deep: '#1A0B3A',
    plum: '#3A0F5E',
    plumDark: '#1A0730',
    forest: '#0E7A44',
    brown: '#7A1050',
    gray: '#3A1D6E',
    silver: '#00F0FF',
    white: '#E9F7FF',
    red: '#FF1F4B',
    redDark: '#8A0A24',
    orange: '#FFC400',
    yellow: '#FFC400',
    green: '#39FF14',
    greenDark: '#1C7A10',
    blue: '#FF2E88',
    lavender: '#7C5CFF',
    pink: '#FF2E88',
    peach: '#00F0FF',
    // 赛博朋克霓虹
    neon: '#00F0FF',
    neonDim: '#0A7C93',
    hot: '#FF2E88',
    hotDim: '#6E0C46',
    acid: '#39FF14',
    acidDim: '#1C7A10',
    violet: '#7C5CFF',
    ink: '#07030F',
    ink2: '#100726',
    ink3: '#1A0B3A',
    line: '#3A1D6E',
  };

  const CJK = '"SimSun","NSimSun","SimHei","Microsoft YaHei",sans-serif';
  const MONO = '"SimSun","NSimSun",sans-serif';
  /* 大字号用黑体，笔画实心，二值化后不散 */
  const HEAVY = '"SimHei","Microsoft YaHei","SimSun",sans-serif';

  const cache = new Map();
  let tmp = document.createElement('canvas');
  let tctx = tmp.getContext('2d', { willReadFrequently: true });

  function rgb(hex) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  /** 生成单色 1bit 精灵（带缓存） */
  function sprite(text, size, color, family) {
    const key = `${size}|${color}|${family}|${text}`;
    const hit = cache.get(key);
    if (hit) return hit;

    const pad = 2;
    tctx.font = `${size}px ${family}`;
    tctx.textBaseline = 'top';
    const twF = tctx.measureText(text).width;
    const tw = Math.max(1, Math.ceil(twF));
    const th = Math.ceil(size * 1.34) + 2;
    tmp.width = tw + pad * 2;
    tmp.height = th;
    tctx = tmp.getContext('2d', { willReadFrequently: true });
    tctx.font = `${size}px ${family}`;
    tctx.textBaseline = 'top';
    tctx.fillStyle = '#fff';
    tctx.fillText(text, pad, 1);

    const src = tctx.getImageData(0, 0, tmp.width, tmp.height);
    const out = document.createElement('canvas');
    out.width = tmp.width;
    out.height = tmp.height;
    const octx = out.getContext('2d');
    const id = octx.createImageData(out.width, out.height);
    const [r, g, b] = rgb(color);
    // 大字号用高阈值：只保留笔画主干，去掉抗锯齿碎边
    const thr = size >= 20 ? 72 : 116;
    for (let i = 0; i < src.data.length; i += 4) {
      if (src.data[i + 3] >= thr) {
        id.data[i] = r; id.data[i + 1] = g; id.data[i + 2] = b; id.data[i + 3] = 255;
      }
    }
    octx.putImageData(id, 0, 0);
    const rec = { canvas: out, w: out.width - pad * 2, adv: twF, h: out.height };
    if (cache.size > 700) cache.clear();
    cache.set(key, rec);
    return rec;
  }

  function width(text, size, family = MONO, art = 1) {
    return sprite(String(text), size, '#ffffff', family).w * art;
  }

  function text(ctx, str, x, y, color, size = 12, opts = {}) {
    const s = String(str);
    if (!s) return 0;
    const family = opts.family || MONO;
    const art = Math.max(1, (opts.art | 0) || 1);
    const sp = sprite(s, size, color, family);
    const w = sp.w * art;
    let dx = Math.round(x);
    if (opts.align === 'right') dx = Math.round(x - w);
    else if (opts.align === 'center') dx = Math.round(x - w / 2);
    const dy = Math.round(y);
    if (opts.shadow) {
      const sh = sprite(s, size, opts.shadow, family);
      ctx.drawImage(sh.canvas, dx + (opts.shadowDX ?? 1) * art, dy + (opts.shadowDY ?? 1) * art,
        sh.canvas.width * art, sh.canvas.height * art);
    }
    ctx.drawImage(sp.canvas, dx, dy, sp.canvas.width * art, sp.canvas.height * art);
    return w;
  }

  /** 逐字绘制：字符精灵按字缓存，缓存量恒定（不会随时钟/倒计时增长）
   *  用浮点步进排布，避免逐字取整导致的字距抖动 */
  function run(ctx, str, x, y, color, size = 12, opts = {}) {
    const s = String(str);
    if (!s) return 0;
    const family = opts.family || MONO;
    const parts = [];
    let total = 0;
    for (const ch of s) {
      const sp = sprite(ch, size, color, family);
      parts.push({ sp, ch });
      total += sp.adv;
    }
    let dx = x;
    if (opts.align === 'right') dx = x - total;
    else if (opts.align === 'center') dx = x - total / 2;
    const dy = Math.round(y);
    for (const { sp, ch } of parts) {
      const px = Math.round(dx);
      if (opts.shadow) {
        const sh = sprite(ch, size, opts.shadow, family);
        ctx.drawImage(sh.canvas, px + (opts.shadowDX ?? 1), dy + (opts.shadowDY ?? 1));
      }
      ctx.drawImage(sp.canvas, px, dy);
      dx += sp.adv;
    }
    return total;
  }

  function rect(ctx, x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function hline(ctx, x, y, w, color) { rect(ctx, x, y, w, 1, color); }
  function vline(ctx, x, y, h, color) { rect(ctx, x, y, 1, h, color); }

  /** 棋盘抖动填充，做 16bit 渐变/暗部 */
  function dither(ctx, x, y, w, h, c1, c2, cell = 1) {
    ctx.fillStyle = c1;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = c2;
    for (let yy = 0; yy < h; yy += cell) {
      for (let xx = ((yy / cell) % 2) * cell; xx < w; xx += cell * 2) {
        ctx.fillRect(x + xx, y + yy, cell, cell);
      }
    }
  }

  /** 立体凸起边框 */
  function bevel(ctx, x, y, w, h, opts = {}) {
    const light = opts.light || PAL.silver;
    const dark = opts.dark || PAL.gray;
    const fill = opts.fill || PAL.navy;
    if (fill) rect(ctx, x, y, w, h, fill);
    hline(ctx, x, y, w, light);
    vline(ctx, x, y, h, light);
    hline(ctx, x, y + h - 1, w, dark);
    vline(ctx, x + w - 1, y, h, dark);
    hline(ctx, x + 1, y + 1, w - 2, opts.light2 || light);
    vline(ctx, x + 1, y + 1, h - 2, opts.light2 || light);
    hline(ctx, x + 1, y + h - 2, w - 2, opts.dark2 || dark);
    vline(ctx, x + w - 2, y + 1, h - 2, opts.dark2 || dark);
  }

  /** 凹槽（输入区/面板内嵌） */
  function inset(ctx, x, y, w, h, opts = {}) {
    const dark = opts.dark || '#000000';
    const light = opts.light || PAL.gray;
    rect(ctx, x, y, w, h, opts.fill || PAL.deep);
    hline(ctx, x, y, w, dark);
    vline(ctx, x, y, h, dark);
    hline(ctx, x, y + h - 1, w, light);
    vline(ctx, x + w - 1, y, h, light);
  }

  /** 5px 高的小按钮 */
  function button(ctx, x, y, w, h, label, opts = {}) {
    bevel(ctx, x, y, w, h, { fill: opts.fill || PAL.plum, light: PAL.silver, dark: PAL.black });
    if (label) {
      const size = opts.size || 12;
      text(ctx, label, x + w / 2, y + (h - size) / 2 + 1, opts.color || PAL.white, size, { align: 'center' });
    }
  }

  /** 像素小图标：菱形/三角/星 */
  function icon(ctx, kind, x, y, color, scale = 1) {
    const set = (px, py) => rect(ctx, x + px * scale, y + py * scale, scale, scale, color);
    if (kind === 'diamond') {
      set(2, 0); set(1, 1); set(3, 1); set(0, 2); set(4, 2); set(1, 3); set(3, 3); set(2, 4);
    } else if (kind === 'tri') {
      set(0, 0); set(0, 1); set(1, 1); set(0, 2); set(1, 2); set(2, 2); set(0, 3); set(1, 3); set(0, 4);
    } else if (kind === 'coin') {
      for (let py = 0; py < 7; py++) for (let px = 0; px < 7; px++) {
        const d = Math.abs(px - 3) + Math.abs(py - 3);
        if (d === 2 || d === 3) set(px, py);
      }
    } else if (kind === 'gear') {
      set(2, 0); set(3, 0); set(2, 5); set(3, 5); set(0, 2); set(0, 3); set(5, 2); set(5, 3);
      for (let py = 1; py <= 4; py++) for (let px = 1; px <= 4; px++) set(px, py);
      rect(ctx, x + 2 * scale, y + 2 * scale, 2 * scale, 2 * scale, PAL.deep);
    }
  }

  /** 扫描线，铺满整屏 */
  function scanlines(ctx, w, h, alpha = 0.1, step = 3) {
    ctx.fillStyle = `rgba(0,0,0,${alpha})`;
    for (let y = 0; y < h; y += step) ctx.fillRect(0, y, w, 1);
  }

  /** 字符网格像素画：grid 每行等宽，'.' 透明，其余查 pal */
  function art(ctx, grid, pal, x, y, scale = 1, opts = {}) {
    const hide = opts.hide;
    const shade = opts.shade;
    for (let ty = 0; ty < grid.length; ty++) {
      if (hide && hide(ty)) continue;
      const row = grid[ty];
      for (let tx = 0; tx < row.length; tx++) {
        const ch = row[tx];
        if (ch === '.' || ch === ' ') continue;
        const c = (pal && pal[ch]) || null;
        if (!c) continue;
        ctx.fillStyle = c;
        ctx.fillRect(x + tx * scale, y + ty * scale, scale, scale);
      }
    }
    if (shade) shade(ctx, x, y, scale, grid);
  }

  global.Pixel = { PAL, CJK, MONO, HEAVY, text, run, width, rect, hline, vline, dither, bevel, inset, button, icon, scanlines, art };
})(window);
