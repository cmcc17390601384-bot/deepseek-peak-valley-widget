'use strict';
/* 深潜计量局 · 桌面版渲染层
 * 320×178 逻辑像素：上方 320×148 场景（深潜计量局原画），下方 30px 数据横条。
 * 场景动画使用 assets/anim 下按 2x 下采样还原的逐帧 PNG。
 */
(function () {
  const W = 320, H = 184, SCENE_H = 148;   // 148 场景 + 24 时间轴横条

  const canvas = document.getElementById('screen');
  const off = document.createElement('canvas');
  off.width = W; off.height = H;
  const o = off.getContext('2d');
  o.imageSmoothingEnabled = false;

  const S = {
    view: null, cfg: null, scale: 2, hit: [], timer: null, hover: null,
    anim: null, animQueue: [], lastTok: null, lastSpend: null, lastPeak: null, lastPoll: null,
    lowArmed: true, lastSecond: -1,
  };

  /* ---------------- 配色（沿用深潜计量局） ---------------- */
  const C = {
    bg: '#0e1020', edge: '#353958', dim: '#5c6087', muted: '#a4a8c8',
    ink: '#f3f1ff', mint: '#a3f8cf', amber: '#ffd68f', coral: '#ff9caa',
    violet: '#c4afff', ice: '#a6dcff', screen: '#0e1e33', barDim: '#26505c',
  };

  /* ---------------- 资源 ---------------- */
  const imgScene = new Image();
  imgScene.src = '../assets/scene.png';
  const animCache = {};

  function manifest() { return window.ANIM_MANIFEST || { anims: [] }; }
  function animMeta(name) {
    return (manifest().anims || []).find((a) => a.name === name) || null;
  }
  function loadAnim(name) {
    if (animCache[name]) return animCache[name];
    const meta = animMeta(name);
    if (!meta) return null;
    const rec = { frames: [], i: 0, meta };
    for (let i = 0; i < meta.frames; i++) {
      const im = new Image();
      im.src = `../assets/anim/${name}/f${String(i).padStart(3, '0')}.png`;
      rec.frames.push(im);
    }
    animCache[name] = rec;
    return rec;
  }

  /* ---------------- 缩放 ---------------- */
  /** 画布始终铺满窗口：窗口尺寸由主进程决定，这里按实际客户区对齐，
   *  避免 DPI 变化/拖动后出现黑边（黑边问题由「手动改大小就恢复正常」暴露出来）。 */
  function fitToWindow() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(W, window.innerWidth || W);
    const h = Math.max(H, window.innerHeight || H);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    canvas.getContext('2d').imageSmoothingEnabled = false;
    const stage = document.getElementById('stage');
    stage.style.width = w + 'px';
    stage.style.height = h + 'px';
    const bar = document.getElementById('dragbar');
    bar.style.height = Math.round(h * 0.36) + 'px';
    S.scale = Math.max(1, Math.min(8, Math.round(w / W)));
  }

  function setScale(scale) {
    S.scale = Math.max(1, Math.min(4, scale | 0));
    fitToWindow();
  }

  /* ---------------- 工具 ---------------- */
  const p2 = (n) => String(n).padStart(2, '0');
  const money = (v, d) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '--');
  function compact(n) {
    const v = Number(n) || 0;
    if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿';
    if (v >= 1e4) return (v / 1e4).toFixed(1) + '万';
    return String(Math.round(v));
  }

﻿  /* 3×5 像素小字库：CRT 屏幕只有 42×18，普通字形在这个尺寸会糊成一团 */
  const TINY = {
    '0': ['111', '101', '101', '101', '111'],
    '1': ['010', '110', '010', '010', '111'],
    '2': ['111', '001', '111', '100', '111'],
    '3': ['111', '001', '111', '001', '111'],
    '4': ['101', '101', '111', '001', '001'],
    '5': ['111', '100', '111', '001', '111'],
    '6': ['111', '100', '111', '101', '111'],
    '7': ['111', '001', '001', '001', '001'],
    '8': ['111', '101', '111', '101', '111'],
    '9': ['111', '101', '111', '001', '111'],
    '.': ['000', '000', '000', '000', '010'],
    ',': ['000', '000', '000', '010', '100'],
    '-': ['000', '000', '111', '000', '000'],
    'Y': ['101', '101', '010', '111', '010'],   // ¥
    'B': ['110', '101', '110', '101', '110'],
    'A': ['010', '101', '111', '101', '101'],
    'L': ['100', '100', '100', '100', '111'],
    'S': ['111', '100', '111', '001', '111'],
    'P': ['111', '101', '111', '100', '100'],
    'E': ['111', '100', '110', '100', '111'],
    'N': ['101', '111', '111', '111', '101'],
    'D': ['110', '101', '101', '101', '110'],
    'O': ['111', '101', '101', '101', '111'],
    'K': ['101', '101', '110', '101', '101'],
    ' ': ['000', '000', '000', '000', '000'],
  };

  function tinyWidth(str, s = 1) { return str.length * 4 * s - s; }

  function tiny(str, x, y, color, s = 1) {
    o.fillStyle = color;
    for (let i = 0; i < str.length; i++) {
      const g = TINY[str[i]] || TINY[' '];
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 3; c++) {
          if (g[r][c] === '1') o.fillRect(x + i * 4 * s + c * s, y + r * s, s, s);
        }
      }
    }
  }

  /* ---------------- 场景里的两块 CRT：直接显示余额与开销 ---------------- */
  const SCREENS = [
    { x: 19, y: 89, w: 42, h: 18, key: 'bal', label: '余额' },
    { x: 255, y: 89, w: 42, h: 18, key: 'spend', label: '开销' },
  ];

﻿  function drawScreens() {
    const { rect } = P();
    const v = S.view || {};
    const bal = v.balance || {};
    const spend = Number((v.today || {}).spend) || 0;
    const ok = !!bal.ok;
    const total = ok ? Number(bal.total) || 0 : 0;

    for (const sc of SCREENS) {
      rect(o, sc.x, sc.y, sc.w, sc.h, '#0a1a26');
      rect(o, sc.x, sc.y, sc.w, 1, '#1d4657');
      rect(o, sc.x, sc.y + sc.h - 1, sc.w, 1, '#1d4657');
      rect(o, sc.x, sc.y, 1, sc.h, '#1d4657');
      rect(o, sc.x + sc.w - 1, sc.y, 1, sc.h, '#1d4657');

      let label;
      let text2;
      let color;
      let ratio;
      if (sc.key === 'bal') {
        label = 'BAL';
        text2 = ok ? 'Y' + total.toFixed(2) : '--';
        color = !ok ? '#5c6087' : total < 10 ? C.coral : total < 30 ? C.amber : C.mint;
        ratio = Math.min(1, total / 100);
      } else {
        label = 'SPEND';
        text2 = 'Y' + spend.toFixed(3);
        color = C.mint;
        ratio = Math.min(1, (spend % 10) / 10);
      }
      tiny(label, sc.x + 3, sc.y + 2, '#3f8f7f', 1);
      const tx = sc.x + sc.w - 3 - tinyWidth(text2, 1);
      tiny(text2, Math.max(sc.x + 2, tx), sc.y + 8, color, 1);

      const bw = sc.w - 6;
      rect(o, sc.x + 3, sc.y + 14, bw, 2, '#153040');
      rect(o, sc.x + 3, sc.y + 14, Math.max(1, Math.round(bw * ratio)), 2, color);
    }
  }

  /* ---------------- 底部横条：一条贯穿全宽的 24 小时时间轴 ---------------- */
  const P = () => window.Pixel;

  function drawStrip(now) {
    const { rect, hline, vline, text } = P();
    const v = S.view || {};
    const pricing = v.pricing || { windows: window.Billing.FALLBACK_PRICING.windows };
    const windows = pricing.windows || [[9, 12], [14, 18]];
    const phase = window.Billing.phase(pricing, v.holidays, now);
    const peak = phase.peak;
    const col = peak ? C.coral : C.mint;

    const y0 = SCENE_H;
    rect(o, 0, y0, W, H - y0, C.bg);
    hline(o, 0, y0, W, C.edge);
    hline(o, 0, H - 1, W, '#1b1d37');
    vline(o, 0, y0, H - y0, '#1b1d37');
    vline(o, W - 1, y0, H - y0, '#1b1d37');

    text(o, (peak ? '峰时' : '谷时'), 6, y0 + 3, col, 11, { family: P().CJK });
    text(o, window.Billing.fmtClock(phase.remainSec), 6 + 26, y0 + 3, '#f3f1ff', 11, { family: P().MONO });
    const right = peak ? '峰价 1x' : '谷价 5折';
    text(o, right, W - 8 - P().width(right, 9, P().CJK), y0 + 4, C.dim, 9, { family: P().CJK });

    // 24 小时时间轴（贯穿全宽）
    const bx = 6, bw = W - 12, bh = 6, by = y0 + 15;
    const t = window.Billing.bjt(now);
    const workday = window.Billing.isWorkday(t, v.holidays);
    for (let i = 0; i < bw; i++) {
      const hour = (i / bw) * 24;
      let isPeak = false;
      if (workday) for (const [a, b] of windows) if (hour >= a && hour < b) isPeak = true;
      rect(o, bx + i, by, 1, bh, isPeak ? '#7c2f47' : '#173049');
      if (isPeak) rect(o, bx + i, by + 2, 1, bh - 2, C.coral);
    }
    for (let hh = 0; hh <= 24; hh += 6) {
      const tx = bx + Math.round((hh / 24) * bw);
      rect(o, Math.min(tx, bx + bw - 1), by + bh, 1, 2, '#3a3f63');
      const lbl = String(hh % 24).padStart(2, '0');
      const lw = P().width(lbl, 7, P().MONO);
      const lx = Math.min(W - 8 - lw, Math.max(6, tx - Math.round(lw / 2)));
      text(o, lbl, lx, by + bh + 2, '#4d5378', 6, { family: P().MONO });
    }
    const mx = bx + Math.min(bw - 1, Math.round((t.sec / 86400) * bw));
    rect(o, mx - 1, by - 2, 2, bh + 4, '#ffffff');
    rect(o, mx - 1, by - 3, 2, 1, col);

    o.fillStyle = 'rgba(0,0,0,0.10)';
    for (let y = y0 + 2; y < H; y += 3) o.fillRect(1, y, W - 2, 1);
  }


  /* ---------------- 动画播放 ---------------- */
  const FRAME_MS = 45;

  function playAnim(name, force) {
    if (!S.cfg || S.cfg.fx === false) return;
    if (!force && S.animQueue.includes(name)) return;
    const rec = loadAnim(name);
    if (!rec) return;
    if (!S.anim) startAnim(name);
    else if (S.anim.name !== name) S.animQueue.push(name);
  }

  function startAnim(name) {
    const rec = loadAnim(name);
    if (!rec) return;
    S.anim = { name, rec, i: 0 };
    if (S.animTimer) clearTimeout(S.animTimer);
    stepAnim();
  }

  function stepAnim() {
    if (!S.anim) return;
    const { rec } = S.anim;
    const img = rec.frames[S.anim.i];
    draw();
    if (S.anim.i >= rec.frames.length - 1) {
      S.anim = null;
      const next = S.animQueue.shift();
      if (next) startAnim(next);
      else draw();
      return;
    }
    S.anim.i++;
    S.animTimer = setTimeout(stepAnim, FRAME_MS);
  }

  /* ---------------- 待机动画：星空闪烁 / 月亮微光 / 城市灯火 ---------------- */
  const TWINKLES = [
    [18, 12], [46, 26], [74, 9], [96, 30], [120, 18], [148, 8],
    [176, 24], [204, 14], [232, 28], [258, 10], [286, 22], [306, 34],
    [34, 40], [66, 44], [252, 40], [292, 44],
  ];
  const CITY_LIGHTS = [
    [40, 120], [52, 124], [66, 118], [88, 126], [104, 122],
    [216, 120], [232, 124], [248, 118], [268, 126], [288, 121],
  ];
  let idleTickNo = 0;
  let idleTimer = 0;

  function drawIdle(now) {
    if (!imgScene.complete) return;
    // 星星：每隔 3 帧亮起一批
    for (let i = 0; i < TWINKLES.length; i++) {
      const [x, y] = TWINKLES[i];
      const on = ((i + idleTickNo) % 4) === 0;
      o.fillStyle = on ? '#fdf3ff' : '#6a6a9a';
      o.fillRect(x, y, 1, 1);
    }
    // 月亮边缘微光：两帧交替
    const moon = [[216, 26], [224, 22], [231, 30], [219, 34]];
    for (let i = 0; i < moon.length; i++) {
      if ((i + idleTickNo) % 2 === 0) {
        o.fillStyle = '#efe6ff';
        o.fillRect(moon[i][0], moon[i][1], 1, 1);
      }
    }
    // 城市灯火：错峰亮灭
    for (let i = 0; i < CITY_LIGHTS.length; i++) {
      const [x, y] = CITY_LIGHTS[i];
      if (((i * 3 + idleTickNo) % 6) < 2) {
        o.fillStyle = '#ffd68f';
        o.fillRect(x, y, 1, 1);
      }
    }
  }

  /** 待机节拍：与 1s 刷新共用同一次重绘，不额外增加帧 */
  function idleStep() {
    if (document.hidden || S.anim) return;
    idleTickNo++;
  }

  /* ---------------- 主绘制 ---------------- */
  function draw() {
    const now = Date.now();
    o.clearRect(0, 0, W, H);
    // 场景：动画中显示当前帧，否则显示静态图
    if (S.anim && S.anim.rec.frames[S.anim.i] && S.anim.rec.frames[S.anim.i].complete) {
      o.drawImage(S.anim.rec.frames[S.anim.i], 0, 0);
    } else if (imgScene.complete) {
      o.drawImage(imgScene, 0, 0);
      drawIdle(now);
    } else {
      o.fillStyle = '#1b1d37';
      o.fillRect(0, 0, W, SCENE_H);
    }
    drawScreens();
    drawStrip(now);
    present();
  }

  function present() {
    const c = canvas.getContext('2d');
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.drawImage(off, 0, 0, canvas.width, canvas.height);
  }

  /* ---------------- 触发 ---------------- */
  function checkTriggers(v, prev) {
    const t = (v && v.today) || {};
    const tok = Number(t.tokens) || 0;
    const spend = Number(t.spend) || 0;
    if (S.lastTok === null) { S.lastTok = tok; S.lastSpend = spend; }
    if (tok > S.lastTok) playAnim('refresh');
    if (Math.floor(tok / 1e6) > Math.floor((S.lastTok || 0) / 1e6)) playAnim('token');
    if (Math.floor(spend / 10) > Math.floor((S.lastSpend || 0) / 10)) playAnim('spend');
    S.lastTok = tok;
    S.lastSpend = spend;

    // 峰谷切换
    const ph = window.Billing.phase(v.pricing || { windows: window.Billing.FALLBACK_PRICING.windows }, v.holidays, Date.now());
    if (S.lastPeak === null) S.lastPeak = ph.peak;
    else if (S.lastPeak !== ph.peak) { S.lastPeak = ph.peak; playAnim('switch'); }

    // 余额告急
    const bal = v.balance;
    if (bal && bal.ok) {
      const low = Number(bal.total) < 10;
      if (low && S.lowArmed) { S.lowArmed = false; playAnim('low'); }
      if (!low) S.lowArmed = true;
    }

    // 轮询成功 → 雷达扫账
    if (v.lastPollAt && v.lastPollAt !== S.lastPoll) {
      if (S.lastPoll !== null) playAnim('refresh');
      S.lastPoll = v.lastPollAt;
    }
  }

  /* ---------------- 交互 ---------------- */
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    const next = Math.max(1, Math.min(4, S.scale + dir));
    if (next !== S.scale) window.DS.setConfig({ scale: next });
  }, { passive: false });

  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left) / S.scale;
    const y = (e.clientY - r.top) / S.scale;
    const over = y < 20 && x > W - 26;
    canvas.style.cursor = over ? 'pointer' : 'default';
    if (over !== (S.hover === 'menu')) { S.hover = over ? 'menu' : null; }
  });

  canvas.addEventListener('click', (e) => {
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left) / S.scale;
    const y = (e.clientY - r.top) / S.scale;
    if (y < 20 && x > W - 26) { window.DS.menu(); return; }
    if (y < SCENE_H) { window.DS.refresh(); }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'F2') { e.preventDefault(); window.DS.openSettings(); }
  });

  /* ---------------- 循环 ---------------- */
  function tick() {
    if (!document.hidden) {
      const sec = Math.floor(Date.now() / 1000);
      if (sec !== S.lastSecond) { S.lastSecond = sec; idleStep(); if (!S.anim) draw(); }
    }
    S.timer = setTimeout(tick, Math.max(200, (S.cfg && S.cfg.refreshMs) || 1000));
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { draw(); }
  });

  /* ---------------- 启动 ---------------- */
  async function boot() {
    const b = await window.DS.boot();
    S.view = b.view;
    S.cfg = b.view.cfg;
    setScale(S.cfg.scale || 2);
    fitToWindow();
    checkTriggers(S.view, null);
    draw();
    tick();

    imgScene.onload = () => { if (!S.anim) draw(); };
    loadAnim('refresh');
    loadAnim('switch');

    window.DS.onView((v) => {
      const prevMs = S.cfg && S.cfg.refreshMs;
      const prevScale = S.cfg && S.cfg.scale;
      S.view = v;
      S.cfg = v.cfg;
      if (v.cfg.scale !== prevScale) setScale(v.cfg.scale);
      checkTriggers(v, null);
      if (prevMs !== S.cfg.refreshMs) { if (S.timer) clearTimeout(S.timer); tick(); }
      if (!S.anim) draw();
    });
    window.DS.onCfg((c) => {
      S.cfg = { ...S.cfg, ...c };
      setScale(S.cfg.scale || 2);
      draw();
    });
    window.DS.onRedraw(() => { if (!S.anim) draw(); });
    window.DS.onFx && window.DS.onFx((type) => playAnim(type, true));
  }

  window.addEventListener('DOMContentLoaded', boot);
  window.addEventListener('resize', () => { fitToWindow(); draw(); });
})();
