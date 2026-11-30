'use strict';
/* 主界面：224x128 逻辑分辨率，整数倍放大到窗口 */
(function () {
  const W = 224, H = 128;
  const P = () => window.Pixel;
  const PAL = window.Pixel.PAL;

  const canvas = document.getElementById('screen');
  const off = document.createElement('canvas');
  off.width = W; off.height = H;
  const o = off.getContext('2d');
  o.imageSmoothingEnabled = false;

  const STEPS = [250, 500, 1000, 2000, 5000, 10000, 30000];

  const S = { view: null, cfg: null, fullCfg: {}, scale: 3, hit: [], timer: null, settingsOpen: false, hover: null };

  /* ---------------- 画布缩放 ---------------- */
  function setScale(scale) {
    S.scale = Math.max(1, Math.min(6, scale | 0));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(W * S.scale * dpr);
    canvas.height = Math.round(H * S.scale * dpr);
    canvas.style.width = W * S.scale + 'px';
    canvas.style.height = H * S.scale + 'px';
    canvas.getContext('2d').imageSmoothingEnabled = false;
    const stage = document.getElementById('stage');
    stage.style.width = W * S.scale + 'px';
    stage.style.height = H * S.scale + 'px';
    document.getElementById('dragbar').style.height = Math.round(18 * S.scale) + 'px';
    // 右侧给关闭按钮留出可点击区域（拖拽区不覆盖它）
    document.getElementById('dragbar').style.right = Math.round(22 * S.scale) + 'px';
  }

  /* ---------------- 工具 ---------------- */
  const p2 = (n) => String(n).padStart(2, '0');
  function fmtTokens(n) {
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 1e8) return (n / 1e8).toFixed(2) + '亿';
    if (n >= 1e10) return (n / 1e8).toFixed(0) + '亿';
    return Math.round(n).toLocaleString('en-US');
  }
  /** 页脚用的紧凑写法 */
  function fmtCompact(n) {
    if (!Number.isFinite(n) || n <= 0) return '0';
    if (n >= 1e8) return (n / 1e8).toFixed(2) + '亿';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
    return String(Math.round(n));
  }
  function fmtMoney(v, dec) {
    if (!Number.isFinite(v)) return '--';
    return v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  const moneySign = (cur) => (cur === 'USD' ? '$' : '¥');

  function errText(b) {
    if (!b) return 'INIT';
    if (b.ok) return '';
    const map = {
      NO_API_KEY: '未配置 KEY',
      AUTH_FAIL: 'KEY 无效',
      TIMEOUT: '请求超时',
      NET_ERROR: '网络错误',
      '尚未同步': '同步中…',
    };
    return map[b.error] || String(b.error || '错误');
  }

  const trimNum = (n) => {
    const v = Number(n) || 0;
    return String(Number.isInteger(v) ? v : Number(v.toFixed(2)));
  };

  const addHit = (x, y, w, h, action) => S.hit.push({ x, y, w, h, action });

  /* ---------------- 绘制 ---------------- */
  /* 静态层（外壳/标题栏底/面板/标签/按钮）只画一次，之后每帧只叠动态内容 */
  let bgCanvas = null;

  function buildBackground() {
    const { text, rect, hline, vline, dither, inset, button, icon } = P();
    const b = document.createElement('canvas');
    b.width = W; b.height = H;
    const g = b.getContext('2d');
    g.imageSmoothingEnabled = false;

    /* 底 + 霓虹渐隐边缘 */
    rect(g, 0, 0, W, H, PAL.ink);
    rect(g, 1, 1, W - 2, H - 2, '#0A0620');
    // 底部辉光（抖动递进，模拟霓虹衰减）
    dither(g, 2, H - 6, W - 4, 1, '#2A0B46', '#0A0620');
    dither(g, 2, H - 5, W - 4, 1, '#4A1058', PAL.hotDim);
    dither(g, 2, H - 4, W - 4, 1, PAL.hotDim, '#2A0B46');
    // 顶部扫描刻度
    for (let x = 8; x < W - 8; x += 6) rect(g, x, 0, 1, 1, PAL.neonDim);

    /* 双色霓虹边框：上左青、下右品红 */
    hline(g, 1, 1, W - 2, PAL.neon);
    vline(g, 1, 1, H - 2, PAL.neon);
    hline(g, 1, H - 2, W - 2, PAL.hot);
    vline(g, W - 2, 1, H - 2, PAL.hot);
    rect(g, 0, 0, W, 1, PAL.ink);
    rect(g, 0, H - 1, W, 1, PAL.ink);
    rect(g, 0, 0, 1, H, PAL.ink);
    rect(g, W - 1, 0, 1, H, PAL.ink);
    // 四角缺口装饰
    rect(g, 2, 2, 2, 1, PAL.neon); rect(g, 2, 2, 1, 2, PAL.neon);
    rect(g, W - 4, 2, 2, 1, PAL.hot); rect(g, W - 3, 2, 1, 2, PAL.hot);
    rect(g, 2, H - 3, 2, 1, PAL.neon); rect(g, 2, H - 4, 1, 2, PAL.neon);
    rect(g, W - 4, H - 3, 2, 1, PAL.hot); rect(g, W - 3, H - 4, 1, 2, PAL.hot);

    /* 标题栏 3..17 */
    dither(g, 3, 3, W - 6, 14, '#1A0730', PAL.hotDim);
    hline(g, 3, 17, W - 6, PAL.neon);
    vline(g, 3, 3, 14, PAL.hot);
    text(g, 'DEEPSEEK', 26, 4, PAL.neon, 12, { shadow: '#062A3A' });
    text(g, '峰谷终端', 92, 4, PAL.hot, 12, { shadow: '#2A0418' });
    // 关闭按钮（收进通知区）
    button(g, W - 22, 4, 14, 12, '');
    for (let i = 0; i < 5; i++) {
      rect(g, W - 20 + i, 8 + i, 1, 1, PAL.white);
      rect(g, W - 20 + (4 - i), 8 + i, 1, 1, PAL.white);
    }

    /* HERO 面板 */
    inset(g, 4, 18, W - 8, 39, { fill: '#120A28', dark: PAL.neon, light: PAL.hot });
    // 四角括号
    const brk = (x, y, dx, dy) => {
      rect(g, x, y, 4, 1, PAL.neon); rect(g, x, y, 1, 4, PAL.neon);
      rect(g, x + dx * 4, y, 1, 4, PAL.hot);
    };
    rect(g, 6, 20, 4, 1, PAL.neonDim); rect(g, 6, 20, 1, 4, PAL.neonDim);
    rect(g, W - 10, 20, 4, 1, PAL.hotDim); rect(g, W - 7, 20, 1, 4, PAL.hotDim);
    rect(g, 6, 54, 4, 1, PAL.neonDim); rect(g, 6, 51, 1, 4, PAL.neonDim);
    rect(g, W - 10, 54, 4, 1, PAL.hotDim); rect(g, W - 7, 51, 1, 4, PAL.hotDim);

    /* 分割线 */
    dither(g, 6, 58, W - 12, 1, PAL.violet, PAL.ink);
    dither(g, 6, 108, W - 12, 1, PAL.hotDim, PAL.ink);

    /* 固定标签 */
    icon(g, 'coin', 6, 64, PAL.yellow, 1);
    text(g, '余额', 17, 61, PAL.hot, 12);
    text(g, '今日 TOKEN', 8, 78, PAL.hot, 12);
    text(g, '今日开销', 8, 93, PAL.hot, 12);
    text(g, '刷新', 6, 110, PAL.violet, 12);

    /* 设置按钮（位置固定） */
    button(g, W - 22, 109, 14, 12, '');
    icon(g, 'gear', W - 20, 110, PAL.neon, 2);

    /* 底纹装饰：右下斜杠 */
    for (let i = 0; i < 6; i++) rect(g, 4 + i, 121 - i, 1, 1, PAL.violet);
    return b;
  }

  function draw() {
    const { text, run, rect, dither, button, icon, scanlines, width, art } = P();
    const now = Date.now();
    const d = new Date(now);
    const cfg = S.cfg || { refreshMs: 1000, apiPollMs: 30000 };
    const v = S.view;
    const pricing = (v && v.pricing) || { windows: window.Billing.FALLBACK_PRICING.windows, models: {} };
    const phase = window.Billing.phase(pricing, v && v.holidays, now);
    const isOff = !phase.peak;
    const accent = isOff ? PAL.green : PAL.red;
    const accentDark = isOff ? PAL.greenDark : PAL.redDark;
    const name = isOff ? '梁文谷' : '梁文峰';
    const blinkOn = Math.floor(now / 500) % 2 === 0;
    const ART = window.Art;

    if (!bgCanvas) bgCanvas = buildBackground();
    o.clearRect(0, 0, W, H);
    o.drawImage(bgCanvas, 0, 0);
    S.hit = [];

    /* --- 标题栏动态：鲸鱼水花 / 时钟（北京时间） --- */
    art(o, ART.WHALE, ART.PAL, 6, 4, 1, { hide: blinkOn ? null : (ty) => ty >= 1 && ty <= 3 });
    const bal0 = v && v.balance;
    const bt = window.Billing.bjt(now);
    const btSec = Math.floor(bt.sec);
    run(o, `${p2(Math.floor(btSec / 3600))}:${p2(Math.floor((btSec % 3600) / 60))}`,
      W - 30, 4, PAL.yellow, 12, { align: 'right', shadow: PAL.plumDark });
    addHit(W - 22, 4, 14, 12, 'close');
    // 关闭按钮悬停高亮
    if (S.hover === 'close') {
      button(o, W - 22, 4, 14, 12, '', { fill: PAL.red });
      for (let i = 0; i < 5; i++) {
        rect(o, W - 20 + i, 8 + i, 1, 1, PAL.white);
        rect(o, W - 20 + (4 - i), 8 + i, 1, 1, PAL.white);
      }
    }

    /* --- HERO 动态 --- */
    const nameSize = 24;
    const nameW = width(name, nameSize, P().HEAVY);
    // 霓虹描边：先画一圈暗色再叠主色，像素级发光
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      text(o, name, 11 + dx, 20 + dy, accentDark, nameSize, { family: P().HEAVY });
    }
    text(o, name, 11, 20, accent, nameSize, { family: P().HEAVY });
    if (blinkOn) icon(o, 'tri', 11 + nameW + 5, 30, accent, 1);
    art(o, ART.WHALE, ART.PAL, 96, 20, 2, { hide: blinkOn ? null : (ty) => ty >= 1 && ty <= 3 });

    const cd = window.Billing.fmtCountdown(phase.remainSec);
    text(o, `→ ${window.Billing.fmtClock(phase.nextBoundarySec)} 切换`, W - 9, 20, PAL.violet, 12, { align: 'right' });
    run(o, cd, W - 9, 32, PAL.neon, 16, { align: 'right', shadow: PAL.hotDim });

    const done = phase.segFrac;
    const barX = 10, barY = 50, barW = W - 19, barH = 4;
    rect(o, barX, barY, barW, barH, PAL.black);
    rect(o, barX + 1, barY + 1, barW - 2, barH - 2, PAL.navy);
    const fillW = Math.max(0, Math.round((barW - 2) * done));
    if (fillW > 0) dither(o, barX + 1, barY + 1, fillW, barH - 2, accent, accentDark);
    rect(o, barX, barY, 1, barH, accent);

    /* --- 余额 --- */
    const sign = moneySign(bal0 && bal0.currency);
    if (bal0 && bal0.ok) {
      run(o, sign + fmtMoney(bal0.total, 2), W - 9, 58, PAL.white, 18, { align: 'right', shadow: PAL.neonDim });
    } else {
      text(o, '-- ' + (errText(bal0) || ''), W - 9, 61, PAL.orange, 12, { align: 'right' });
    }

    /* --- 今日（全部来自官方：token=官方响应 usage，开销=官方余额差） --- */
    const t = (v && v.today) || { spend: 0, tokens: 0, entries: 0, hit: 0, miss: 0, out: 0, peakTokens: 0, offTokens: 0 };
    const hasData = t.entries > 0;
    const lw = width('今日 TOKEN', 12, P().CJK);
    if (hasData) {
      text(o, '代理', 8 + lw + 4, 79, PAL.acid, 10);
      run(o, fmtTokens(t.tokens), W - 9, 77, PAL.neon, 14, { align: 'right' });
    } else {
      text(o, '未接入', 8 + lw + 4, 79, PAL.line, 10);
      run(o, '--', W - 9, 77, PAL.line, 14, { align: 'right' });
    }

    // 当前生效的官方单价（元/百万：未命中/输出）
    const pn = (v && v.pricing && v.pricing.priceNow) || null;
    const lw2 = width('今日开销', 12, P().CJK);
    if (pn) {
      const unit = (v.pricing.currency === 'USD' ? '$' : '¥') + trimNum(pn.miss) + '/' + trimNum(pn.out);
      text(o, unit, 8 + lw2 + 4, 94, isOff ? PAL.green : PAL.peach, 10);
    } else if (!bal0 || !bal0.ok) {
      if (blinkOn) text(o, 'F2 设置', 8 + lw2 + 4, 94, PAL.pink, 10);
    }
    // 今日开销 = 官方余额下降量（真实扣费）；余额不可用时退回按单价计价
    const spendVal = (bal0 && bal0.ok) ? t.spend : (hasData ? t.cost : 0);
    const marked = t.baselineKnown === false ? '*' : '';
    run(o, sign + fmtMoney(spendVal, spendVal > 0 && spendVal < 0.1 ? 4 : 3) + marked, W - 9, 92, PAL.yellow, 14, { align: 'right' });

    /* --- 页脚动态 --- */
    const rl = cfg.refreshMs >= 1000 ? cfg.refreshMs / 1000 + 's' : cfg.refreshMs + 'ms';
    run(o, rl, 33, 110, PAL.yellow, 12);
    const bx = 33 + width(rl, 12, P().CJK) + 5;

    button(o, bx, 109, 12, 12, '', S.hover === 'refresh-minus' ? { fill: PAL.orange } : {});
    rect(o, bx + 3, 114, 6, 2, PAL.white);
    addHit(bx, 109, 12, 12, 'refresh-minus');

    button(o, bx + 14, 109, 12, 12, '', S.hover === 'refresh-plus' ? { fill: PAL.orange } : {});
    rect(o, bx + 17, 114, 6, 2, PAL.white);
    rect(o, bx + 19, 112, 2, 6, PAL.white);
    addHit(bx + 14, 109, 12, 12, 'refresh-plus');

    // 中段：今日峰/谷 token 拆分（官方 usage 归集）
    const midX = bx + 28;
    if (hasData) {
      run(o, `峰 ${fmtCompact(t.peakTokens)}`, midX, 111, PAL.peach, 10);
      run(o, `谷 ${fmtCompact(t.offTokens)}`, midX + 46, 111, PAL.blue, 10);
    } else if (bal0 && !bal0.ok && blinkOn) {
      text(o, `PORT ${cfg.usagePort || 7788}`, midX, 111, PAL.gray, 10);
    } else if (v && v.nextPollAt) {
      run(o, `同步 ${Math.max(0, Math.round((v.nextPollAt - now) / 1000))}s`, midX, 111, PAL.lavender, 10);
    }

    addHit(W - 22, 109, 14, 12, 'settings');
    if (S.hover === 'settings') {
      button(o, W - 22, 109, 14, 12, '', { fill: PAL.orange });
      icon(o, 'gear', W - 20, 110, PAL.deep, 2);
    }
    addHit(4, 18, W - 8, 39, 'refresh-now');

    /* --- CRT 扫描线 --- */
    scanlines(o, W, H, 0.10, 3);

    /* --- 上屏 --- */
    const c = canvas.getContext('2d');
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.drawImage(off, 0, 0, canvas.width, canvas.height);
  }

  function tick() {
    if (!document.hidden) draw();
    const ms = Math.max(120, (S.cfg && S.cfg.refreshMs) || 1000);
    // 对齐整秒：倒计时跳秒不抖，也不空转
    const wait = ms >= 1000 ? ms - (Date.now() % ms) : ms;
    S.timer = setTimeout(tick, wait);
  }
  function restart() {
    if (S.timer) clearTimeout(S.timer);
    tick();
  }
  // 窗口被隐藏/最小化/被全屏覆盖时完全停笔，零绘制开销
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (S.timer) { clearTimeout(S.timer); S.timer = null; }
    } else {
      draw();
      restart();
    }
  });

  /* ---------------- 交互 ---------------- */
  function hitAt(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    const x = (clientX - r.left) / S.scale;
    const y = (clientY - r.top) / S.scale;
    for (let i = S.hit.length - 1; i >= 0; i--) {
      const h = S.hit[i];
      if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return h.action;
    }
    return null;
  }
  canvas.addEventListener('mousemove', (e) => {
    const a = hitAt(e.clientX, e.clientY);
    canvas.style.cursor = a ? 'pointer' : 'default';
    if (a !== S.hover) { S.hover = a; draw(); }
  });
  canvas.addEventListener('mouseleave', () => {
    if (S.hover) { S.hover = null; draw(); }
  });

  // 滚轮 = 整数倍缩放（1x…6x）
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    const next = Math.max(1, Math.min(6, S.scale + dir));
    if (next !== S.scale) window.DS.setConfig({ scale: next });
  }, { passive: false });
  canvas.addEventListener('click', async (e) => {
    const a = hitAt(e.clientX, e.clientY);
    if (!a) return;
    if (a === 'refresh-minus' || a === 'refresh-plus') {
      let i = STEPS.indexOf(S.cfg.refreshMs);
      if (i < 0) i = 2;
      i = Math.max(0, Math.min(STEPS.length - 1, i + (a === 'refresh-plus' ? 1 : -1)));
      await window.DS.setConfig({ refreshMs: STEPS[i] });
    } else if (a === 'settings') {
      window.DS.openSettings();
    } else if (a === 'close') {
      window.DS.hide();
    } else if (a === 'refresh-now') {
      const vw = await window.DS.refresh();
      if (vw) { S.view = vw; S.cfg = vw.cfg; draw(); }
    }
  });

  /* ---------------- 设置：独立窗口 ---------------- */
  const openSettings = () => window.DS.openSettings();


  /* ---------------- 启动 ---------------- */
  async function boot() {
    const b = await window.DS.boot();
    S.view = b.view;
    S.cfg = b.view.cfg;
    S.fullCfg = b.cfg || {};
    setScale(S.cfg.scale || 2);
    restart();

    window.DS.onView((v) => {
      const prevMs = S.cfg && S.cfg.refreshMs;
      S.view = v;
      S.cfg = v.cfg;
      setScale(v.cfg.scale || 2);
      if (prevMs !== S.cfg.refreshMs) restart(); else draw();
    });
    window.DS.onCfg((c) => {
      S.fullCfg = { ...S.fullCfg, ...c };
      S.cfg = { ...S.cfg, ...c };
      setScale(S.cfg.scale || 2);
      restart();
    });
    window.DS.onOpenSettings(() => openSettings());
    window.DS.onRedraw(() => { draw(); });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'F2') { e.preventDefault(); openSettings(); }
      if (e.key === 'Escape') { /* 设置窗口自己处理 */ }
    });
  }

  window.addEventListener('DOMContentLoaded', boot);
  window.addEventListener('resize', () => setScale(S.scale));
})();
