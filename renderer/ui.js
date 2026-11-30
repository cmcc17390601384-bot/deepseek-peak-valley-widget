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

  function draw(opts = {}) {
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

    // 峰谷切换时放一次 PHASE SHIFT
    if (FX.lastPeak === null || FX.lastPeak === undefined) FX.lastPeak = phase.peak;
    else if (FX.lastPeak !== phase.peak) {
      FX.lastPeak = phase.peak;
      fxPush('shift', { label: phase.peak ? 'PEAK ▲' : 'VALLEY ▼' });
    }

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

    const nowP = performance.now();
    petSnapshot();
    drawPet(isOff, nowP);

    const cd = window.Billing.fmtCountdown(phase.remainSec);
    text(o, `→ ${window.Billing.fmtClock(phase.nextBoundarySec)} 切换`, W - 9, 20, PAL.violet, 12, { align: 'right' });
    run(o, cd, W - 9, 32, PAL.neon, 16, { align: 'right', shadow: PAL.hotDim });
    // 吞吐读数
    if (PET.rate > 0) {
      run(o, `${PET.rate} tok/s`, 10, 39, PET.overclock ? PAL.hot : PAL.neonDim, 10);
    }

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
    if (opts.present !== false) present();
  }

  function present() {
    const c = canvas.getContext('2d');
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.drawImage(off, 0, 0, canvas.width, canvas.height);
  }

  /* 角色绘制（供全量重绘与局部重绘共用） */
  function drawPet(isOff, nowP) {
    const { rect, text, run, art } = P();
    const ART = window.Art;
    /* --- 赛博鲸（角色）：呼吸浮动 / 眨眼 / 喷水 / 光环 / 过载闪电 --- */
    const petFrame = nowP < PET.spoutUntil ? ART.WHALE_SPOUT : (PET.blink ? ART.WHALE_BLINK : ART.WHALE);
    const petY = 20 + PET.bob;
    // 底部光环
    const auraCol = PET.overclock ? (Math.floor(nowP / 130) % 2 ? PAL.neon : PAL.hot)
      : (PET.low ? PAL.hot : (isOff ? PAL.acid : PAL.red));
    const auraDim = PET.overclock ? PAL.hotDim : (isOff ? PAL.greenDark : PAL.redDark);
    for (let i = -16; i <= 16; i++) {
      const y = 47 + Math.round(Math.abs(i) * 0.16);
      rect(o, 112 + i, y, 1, 1, i % 2 === 0 ? auraCol : auraDim);
    }
    art(o, petFrame, ART.PAL, 96, petY, 2);
    // 过载：两侧电弧
    if (PET.overclock) {
      const ph = Math.floor(nowP / 130) % 2;
      for (let i = 0; i < 6; i++) {
        rect(o, 92 - (i % 2 ? 2 : 0) + ph, 24 + i * 3, 1, 2, PAL.neon);
        rect(o, 132 + (i % 2 ? 0 : 2) - ph, 26 + i * 3, 1, 2, PAL.hot);
      }
    }
    // 余额不足：警示叹号
    if (PET.low && Math.floor(nowP / 400) % 2 === 0) {
      text(o, '!', 88, 22, PAL.hot, 14, { shadow: PAL.ink });
      text(o, 'LOW', 84, 36, PAL.hot, 10);
    }

  }

  /* 角色所在区域：局部重绘用，避免整屏重画 */
  const PET_RX = 82, PET_RY = 16, PET_RW = 60, PET_RH = 36;
  const petBase = document.createElement('canvas');
  petBase.width = PET_RW; petBase.height = PET_RH;
  const petBaseCtx = petBase.getContext('2d');

  function petSnapshot() {
    petBaseCtx.clearRect(0, 0, PET_RW, PET_RH);
    petBaseCtx.drawImage(off, PET_RX, PET_RY, PET_RW, PET_RH, 0, 0, PET_RW, PET_RH);
  }

  /** 只重画角色那一小块并推送到可见画布 */
  function petRepaint(isOff) {
    o.clearRect(PET_RX, PET_RY, PET_RW, PET_RH);
    o.drawImage(petBase, 0, 0, PET_RW, PET_RH, PET_RX, PET_RY, PET_RW, PET_RH);
    drawPet(isOff, performance.now());
    // 补上该区域的扫描线，保持纹理一致
    o.fillStyle = 'rgba(0,0,0,0.10)';
    for (let y = PET_RY; y < PET_RY + PET_RH; y += 3) o.fillRect(PET_RX, y, PET_RW, 1);
    const c = canvas.getContext('2d');
    c.imageSmoothingEnabled = false;
    const k = canvas.width / W;
    c.clearRect(PET_RX * k, PET_RY * k, PET_RW * k, PET_RH * k);
    c.drawImage(off, PET_RX, PET_RY, PET_RW, PET_RH, PET_RX * k, PET_RY * k, PET_RW * k, PET_RH * k);
  }

  /* ---------------- 16bit 赛博特效 ----------------
   * 静止时零开销：只有特效播放期间才跑 requestAnimationFrame。
   *   sweep    每次刷新：霓虹扫描线自上而下
   *   coins    每消耗 ¥10：金币粒子里爆 + 金额上浮 + 边框闪光
   *   million  每 100 万 token：画面撕裂 + 横幅 + 像素彩带
   *   shift    峰谷切换：整屏闪光 + PHASE 横幅
   */
  const FX_FRAME_MS = 40;   // 25fps 足够 16bit 动画，省一半 CPU
  const FX = {
    queue: [], cur: null, timer: 0,
    lastTok: null, lastSpend: null, lastSecond: -1, lastPeak: null,
  };
  const DUR = { sweep: 220, coins: 900, million: 1400, shift: 1000, burst: 700 };
  const baseSnapshot = document.createElement('canvas');
  baseSnapshot.width = W; baseSnapshot.height = H;
  const snapCtx = baseSnapshot.getContext('2d');

  const fxOn = () => !S.cfg || S.cfg.fx !== false;

  function fxPush(type, payload) {
    if (!fxOn()) return;
    if (FX.queue.length > 4) return;
    FX.queue.push({ type, payload: payload || {}, t0: 0, dur: DUR[type] || 600 });
    fxStart();
  }

  function fxStart() {
    if (FX.timer) return;
    const loop = () => {
      const now = performance.now();
      if (!FX.cur) {
        FX.cur = FX.queue.shift() || null;
        if (!FX.cur) { FX.timer = 0; draw(); return; }
        FX.cur.t0 = now;
        if (FX.cur.type === 'sweep') {
          snapCtx.clearRect(0, 0, W, H);
          snapCtx.drawImage(off, 0, 0);
        }
      }
      const p = (now - FX.cur.t0) / FX.cur.dur;
      if (p >= 1) {
        FX.cur = null;
        if (FX.queue.length) FX.timer = setTimeout(loop, FX_FRAME_MS);
        else { FX.timer = 0; draw(); }
        return;
      }
      if (FX.cur.type === 'sweep') {
        o.clearRect(0, 0, W, H);
        o.drawImage(baseSnapshot, 0, 0);
      } else {
        draw({ present: false });
      }
      fxPaint(FX.cur, p);
      present();
      FX.timer = setTimeout(loop, FX_FRAME_MS);
    };
    loop();
  }

  function fxPaint(fx, p) {
    const { rect, hline, vline, text } = P();
    const pal = P().PAL;
    const ease = (x) => 1 - (1 - x) * (1 - x);

    if (fx.type === 'sweep') {
      const y = 19 + Math.round(ease(p) * 102);
      for (let x = 5; x < W - 5; x++) {
        if ((x + y) % 2 === 0) rect(o, x, y, 1, 1, pal.neonDim);
      }
      for (let x = 8; x < W - 5; x += 3) rect(o, x, y, 1, 1, pal.neon);
      rect(o, 5, y, 2, 1, pal.white);
      rect(o, W - 7, y, 2, 1, pal.hot);
      return;
    }

    if (fx.type === 'coins') {
      const cx = 9, cy = 67, n = 14;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + 0.35;
        const r = 3 + 30 * ease(p);
        const x = Math.round(cx + Math.cos(a) * r);
        const y = Math.round(cy + Math.sin(a) * r * 0.7);
        if (p < 0.72) rect(o, x, y, 1, 1, i % 3 === 0 ? pal.white : pal.yellow);
        else if ((i + Math.floor(p * 24)) % 2 === 0) rect(o, x, y, 1, 1, pal.yellow);
      }
      // 横幅：-¥N CHARGE
      const slide = p < 0.15 ? p / 0.15 : p > 0.85 ? 1 - (p - 0.85) / 0.15 : 1;
      const bw = 122;
      const bx = Math.round((W - bw) / 2 + (1 - slide) * 70);
      rect(o, bx, 37, bw, 18, pal.ink);
      hline(o, bx, 37, bw, pal.yellow);
      hline(o, bx, 54, bw, pal.hot);
      vline(o, bx, 37, 18, pal.yellow);
      vline(o, bx + bw - 1, 37, 18, pal.hot);
      text(o, `-¥${fx.payload.amount || 10} CHARGE`, bx + bw / 2, 40, pal.yellow, 14, { align: 'center', shadow: pal.hotDim });
      if (p < 0.22) {
        hline(o, 2, 1, W - 4, pal.hot);
        hline(o, 2, H - 2, W - 4, pal.neon);
        vline(o, 1, 2, H - 4, pal.neon);
        vline(o, W - 2, 2, H - 4, pal.hot);
      }
      return;
    }

    if (fx.type === 'million') {
      // 水平撕裂 + 色差边
      if (p < 0.45) {
        const bands = [22, 40, 58, 78, 96];
        for (let i = 0; i < bands.length; i++) {
          const y = bands[i];
          const dx = (i % 2 ? 1 : -1) * Math.round(4 * (1 - p / 0.45));
          o.drawImage(off, 0, y, W, 5, dx, y, W, 5);
          hline(o, Math.max(0, dx), y, W, pal.neon);
          hline(o, Math.max(0, dx), y + 4, W, pal.hotDim);
        }
      }
      // 横幅
      const slide = p < 0.18 ? p / 0.18 : p > 0.82 ? 1 - (p - 0.82) / 0.18 : 1;
      const bx = W / 2 + (1 - slide) * 150;
      rect(o, 8, 45, W - 16, 20, pal.ink);
      hline(o, 8, 45, W - 16, pal.neon);
      hline(o, 8, 64, W - 16, pal.hot);
      text(o, '1M TOKENS', bx, 48, pal.white, 16, { align: 'center', shadow: pal.hot });
      for (let x = 10; x < W - 10; x++) {
        if ((x + Math.floor(p * 80)) % 6 < 3) rect(o, x, 62, 1, 1, pal.neonDim);
      }
      // 像素彩带
      const cols = [pal.neon, pal.hot, pal.yellow, pal.green, pal.white];
      for (let i = 0; i < 20; i++) {
        const seed = i * 41;
        const x = 6 + ((seed * 7) % (W - 12));
        const y = 16 + Math.round(((p * 110 + (seed % 47)) % 78));
        rect(o, x, y, 1, 2, cols[i % cols.length]);
      }
      return;
    }

    if (fx.type === 'burst') {
      // 从鲸鱼头顶射出的能量束 + 扩散环 + 火花
      const cx = 112;
      const headY = Math.max(20, 24 - Math.round(5 * p));
      for (let y = headY; y < 44; y++) {
        if ((y + Math.floor(p * 30)) % 3 === 0) rect(o, cx - 1, y, 1, 1, pal.neonDim);
        rect(o, cx, y, 1, 1, y % 2 ? pal.white : pal.neon);
        if (y > headY + 6) rect(o, cx + 1, y, 1, 1, pal.hotDim);
      }
      rect(o, cx - 1, headY - 2, 3, 2, pal.white);
      const r = 5 + p * 26;
      for (let a = 0; a < 26; a++) {
        const ang = (a / 26) * Math.PI * 2;
        const x = Math.round(cx + Math.cos(ang) * r);
        const y = Math.round(40 + Math.sin(ang) * r * 0.36);
        if (p < 0.8) rect(o, x, y, 1, 1, a % 2 ? pal.neon : pal.hot);
      }
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + 0.4;
        const rr = 8 + p * 34;
        rect(o, Math.round(cx + Math.cos(ang) * rr), Math.round(34 + Math.sin(ang) * rr * 0.5), 1, 1, pal.yellow);
      }
      return;
    }

    if (fx.type === 'shift') {
      if (p < 0.22) {
        for (let y = 3; y < H - 3; y += 3) hline(o, 2, y, W - 4, y % 6 ? pal.neonDim : pal.hotDim);
      }
      const slide = p < 0.2 ? p / 0.2 : p > 0.8 ? 1 - (p - 0.8) / 0.2 : 1;
      const bx = W / 2 + (1 - slide) * 140;
      rect(o, 10, 44, W - 20, 22, pal.ink);
      hline(o, 10, 44, W - 20, pal.hot);
      hline(o, 10, 65, W - 20, pal.neon);
      vline(o, 10, 44, 22, pal.hot);
      vline(o, W - 11, 44, 22, pal.neon);
      text(o, fx.payload.label || 'PHASE SHIFT', bx, 47, pal.white, 18, { align: 'center', shadow: pal.hot });
      for (let x = 12; x < W - 12; x++) {
        if ((x + Math.floor(p * 70)) % 5 < 2) rect(o, x, 63, 1, 1, pal.neonDim);
      }
      return;
    }
  }

  /** 数据变化时检查里程碑与角色状态 */
  function checkMilestones(v) {
    const t = (v && v.today) || {};
    const tok = Number(t.tokens) || 0;
    const spend = Number(t.spend) || 0;
    if (FX.lastTok === null) { FX.lastTok = tok; FX.lastSpend = spend; }
    if (Math.floor(tok / 1e6) > Math.floor((FX.lastTok || 0) / 1e6)) fxPush('million', {});
    if (Math.floor(spend / 10) > Math.floor((FX.lastSpend || 0) / 10)) {
      fxPush('coins', { amount: Math.floor(spend / 10) * 10 });
    }
    // 每来一次新调用：鲸鱼喷水 + 技能光束
    if (tok > (FX.lastTok || 0)) {
      PET.spoutUntil = performance.now() + 800;
      fxPush('burst', {});
    }
    FX.lastTok = tok;
    FX.lastSpend = spend;

    // 角色状态
    PET.rate = Number(t.rate60) || 0;
    PET.overclock = PET.rate >= 500;
    const bal = v && v.balance;
    PET.low = !!(bal && bal.ok && Number(bal.total) < 10);
  }

  /* ---------------- 角色循环：呼吸浮动 / 眨眼 / 过载帧 ---------------- */
  const PET = {
    bob: 0, blink: 0, blinkUntil: 0, nextBlink: 0, spoutUntil: 0,
    timer: 0, rate: 0, overclock: false, low: false, key: '',
  };

  function petTick() {
    PET.timer = setTimeout(petTick, 320);
    if (document.hidden) return;
    if (!fxOn()) return;                 // 动画特效关闭时角色静止
    const now = performance.now();
    const bob = Math.floor(now / 520) % 2;
    if (now > PET.nextBlink) {
      PET.blinkUntil = now + 150;
      PET.nextBlink = now + 3200 + Math.random() * 3200;
    }
    const blink = now < PET.blinkUntil ? 1 : 0;
    const phase = PET.overclock ? Math.floor(now / 130) % 2 : 0;
    const lowPh = PET.low ? Math.floor(now / 400) % 2 : 0;
    const key = `${bob}${blink}${phase}${lowPh}${PET.rate > 0 ? 1 : 0}`;
    if (key !== PET.key) {
      PET.key = key;
      PET.bob = bob;
      PET.blink = blink;
      if (!FX.timer) {
        const pricing = (S.view && S.view.pricing) || { windows: window.Billing.FALLBACK_PRICING.windows, models: {} };
        const ph = window.Billing.phase(pricing, S.view && S.view.holidays, Date.now());
        petRepaint(!ph.peak);            // 只重画角色所在的一小块
      }
    }
  }

  function tick() {
    if (!document.hidden) {
      const sec = Math.floor(Date.now() / 1000);
      if (sec !== FX.lastSecond) {
        FX.lastSecond = sec;
        fxPush('sweep');            // 每次刷新：霓虹扫描线
      }
      draw();
    }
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
      checkMilestones(v);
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
    window.DS.onFx && window.DS.onFx((type) => fxPush(type, { amount: 10, label: 'PEAK ▲' }));

    petTick();   // 角色循环：呼吸 / 眨眼 / 过载 / 低电

    document.addEventListener('keydown', (e) => {
      if (e.key === 'F2') { e.preventDefault(); openSettings(); }
      if (e.key === 'Escape') { /* 设置窗口自己处理 */ }
    });
  }

  window.addEventListener('DOMContentLoaded', boot);
  window.addEventListener('resize', () => setScale(S.scale));
})();
