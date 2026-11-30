'use strict';
/* 深潜计量局 · 桌面版渲染层
 * 320×178 逻辑像素：上方 320×148 场景（深潜计量局原画），下方 30px 数据横条。
 * 场景动画使用 assets/anim 下按 2x 下采样还原的逐帧 PNG。
 */
(function () {
  const W = 320, H = 178, SCENE_H = 148;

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

  /* ---------------- 场景 + 监视器 ---------------- */
  const SCREENS = [
    { bx: 22, by: 105, bw: 37, bh: 10, key: 'tok', color: C.mint, dim: '#2a5c4a' },
    { bx: 258, by: 105, bw: 37, bh: 10, key: 'cost', color: C.amber, dim: '#5a4a2a' },
  ];

  function drawMonitors() {
    const t = (S.view && S.view.today) || {};
    const series = t.series || {};
    for (const sc of SCREENS) {
      const data = series[sc.key] || new Array(12).fill(0);
      // 清空原画里的静态柱
      o.fillStyle = C.screen;
      o.fillRect(sc.bx - 2, sc.by - sc.bh - 1, sc.bw + 4, sc.bh + 2);
      const max = Math.max(1, ...data);
      for (let i = 0; i < 12; i++) {
        const v = Number(data[i]) || 0;
        const h = v ? Math.max(1, Math.round((v / max) * sc.bh)) : 0;
        const x = sc.bx + i * 3;
        if (h > 0) {
          o.fillStyle = sc.dim;
          o.fillRect(x, sc.by - h + 1, 2, h - 1);
          o.fillStyle = sc.color;
          o.fillRect(x, sc.by - h, 2, 1);
        } else {
          o.fillStyle = '#1b3350';
          o.fillRect(x, sc.by, 2, 1);
        }
      }
    }
  }

  /* ---------------- 数据横条 ---------------- */
  const P = () => window.Pixel;

  function drawStrip(now) {
    const { rect, hline, vline, text } = P();
    const v = S.view || {};
    const t = v.today || {};
    const bal = v.balance || {};
    const phase = window.Billing.phase(
      (v.pricing) || { windows: window.Billing.FALLBACK_PRICING.windows, models: {} },
      v.holidays, now);
    const peak = phase.peak;
    const sign = bal.currency === 'USD' ? '$' : '¥';

    const y0 = SCENE_H;
    rect(o, 0, y0, W, H - y0, C.bg);
    hline(o, 0, y0, W, C.edge);
    hline(o, 0, H - 1, W, '#1b1d37');
    vline(o, 0, y0, H - y0, '#1b1d37');
    vline(o, W - 1, y0, H - y0, '#1b1d37');

    const cells = [
      {
        label: '余额',
        value: bal.ok ? sign + money(bal.total, 2) : '未连接',
        color: bal.ok ? C.amber : C.dim,
      },
      {
        label: '今日开销',
        value: sign + money(Number(t.spend) || 0, 4),
        color: C.mint,
      },
      {
        label: t.tokensSource === 'official' ? '官方 TOKEN' : '今日 TOKEN',
        value: t.tokens ? compact(t.tokens) : '—',
        color: t.tokensSource === 'official' ? C.mint : C.ice,
      },
      {
        label: '峰谷',
        value: (peak ? '峰时 ' : '谷时 ') + window.Billing.fmtClock(phase.remainSec),
        color: peak ? C.coral : C.mint,
        size: 13,
        led: true,
      },
    ];

    const cw = Math.floor(W / 4);
    for (let i = 0; i < 4; i++) {
      const x = i * cw;
      const c = cells[i];
      if (i > 0) vline(o, x, y0 + 3, H - y0 - 6, '#262a45');
      text(o, c.label, x + 7, y0 + 3, C.dim, 10, { family: P().CJK });
      text(o, c.value, x + 7, c.size ? y0 + 14 : y0 + 13, c.color, c.size || 15, { family: P().CJK });
      if (c.led) {
        const on = Math.floor(now / 500) % 2 === 0;
        rect(o, x + cw - 10, y0 + 5, 3, 3, on ? c.color : '#3a3f63');
        rect(o, x + cw - 10, y0 + 10, 3, 3, on ? '#3a3f63' : c.color);
      }
    }

    // 扫描线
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
    drawMonitors();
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
