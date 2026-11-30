'use strict';
/**
 * DeepSeek 峰谷计费 · 16bit 桌面小组件
 * 主进程：无边框置顶窗口 / 配置持久化 / 余额拉取 / 今日开销与 token 统计 / 本地用量上报口 / 托盘
 */
const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, shell, dialog, powerMonitor } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const zlib = require('node:zlib');
const vm = require('node:vm');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const Art = require('./renderer/art.js');

/** 复用渲染层的峰谷算法，供托盘/悬浮提示使用 */
const ScheduleRef = { api: null };
function loadSchedule() {
  try {
    const ctx = { window: {} };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'renderer', 'schedule.js'), 'utf8'), ctx);
    ScheduleRef.api = ctx.window.Schedule;
  } catch (e) { console.error('schedule load failed', e.message); }
}

const RELOAD_ARG = process.argv.includes('--reload');
const SHOT = process.argv.includes('--shot');
const DEMO = process.argv.includes('--demo');
// 透明小组件用软件合成更省 CPU（GPU 进程对 448×256 纯属浪费），可用 DS_GPU=1 强制开启
const USE_GPU = process.env.DS_GPU === '1';
if (!USE_GPU) app.disableHardwareAcceleration();

/* ------------------------------------------------------------------ *
 * 配置
 * ------------------------------------------------------------------ */
const DEFAULT_CONFIG = {
  apiKey: '',
  refreshMs: 1000,          // 界面刷新（倒计时/时钟）间隔
  apiPollMs: 30000,         // 余额拉取间隔
  scale: 2,                 // 像素放大倍数（1x=224×128 … 6x）
  alwaysOnTop: true,
  autoLaunch: false,        // 开机启动（以系统实际状态为准同步）
  gameGuard: 'topmost',     // 全屏游戏时：off / topmost（取消置顶）/ hide（隐藏）
  gameGuardPollMs: 3000,    // 全屏检测轮询
  checkUpdateOnStart: true, // 启动后静默检查更新
  offPeak: [['00:30', '08:30']],  // 谷时窗口（本地时间 HH:MM），其余为峰时
  usageLogPath: '',         // 自定义 usage.jsonl 路径，空 = 应用数据目录
  usagePort: 7788,          // 本地用量上报端口 http://127.0.0.1:7788/usage
  price: { in: 2, out: 8, cacheHit: 0.5, offPeakFactor: 0.5 }, // 元 / 百万 token
  windowPos: null,
};
const REFRESH_STEPS = [250, 500, 1000, 2000, 5000, 10000, 30000];

let CONFIG = { ...DEFAULT_CONFIG };
let STATE = { day: '', spend: 0, lastBalance: null, currency: 'CNY' };
let BALANCE = { ok: false, error: '尚未同步', currency: 'CNY', total: 0, granted: 0, toppedUp: 0, at: 0 };
let lastPollAt = 0;
let nextPollAt = 0;
let pollTimer = null;
let usageCache = { key: '', tokensIn: 0, tokensOut: 0, entries: 0, total: 0 };

const fileCfg = () => path.join(app.getPath('userData'), 'config.json');
const fileState = () => path.join(app.getPath('userData'), 'state.json');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) { console.error('write failed', file, e.message); }
}

function loadConfig() {
  const raw = readJson(fileCfg(), {});
  CONFIG = { ...DEFAULT_CONFIG, ...raw, price: { ...DEFAULT_CONFIG.price, ...(raw.price || {}) } };
  if (!Array.isArray(CONFIG.offPeak) || !CONFIG.offPeak.length) CONFIG.offPeak = DEFAULT_CONFIG.offPeak.slice();
  CONFIG.refreshMs = clampNum(CONFIG.refreshMs, 250, 60000, 1000);
  CONFIG.apiPollMs = clampNum(CONFIG.apiPollMs, 5000, 3600000, 30000);
  CONFIG.scale = clampNum(CONFIG.scale, 1, 6, 2);
  CONFIG.gameGuardPollMs = clampNum(CONFIG.gameGuardPollMs, 1000, 30000, 3000);
  if (!['off', 'topmost', 'hide'].includes(CONFIG.gameGuard)) CONFIG.gameGuard = 'topmost';
  CONFIG.autoLaunch = !!CONFIG.autoLaunch;
  STATE = { ...STATE, ...readJson(fileState(), {}) };
}
function saveConfig() { if (DEMO) return; writeJson(fileCfg(), CONFIG); }
function saveState() { if (DEMO) return; writeJson(fileState(), STATE); }
function clampNum(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

function publicConfig() {
  return {
    hasKey: !!CONFIG.apiKey,
    refreshMs: CONFIG.refreshMs,
    apiPollMs: CONFIG.apiPollMs,
    scale: CONFIG.scale,
    alwaysOnTop: CONFIG.alwaysOnTop,
    autoLaunch: !!CONFIG.autoLaunch,
    gameGuard: CONFIG.gameGuard,
    offPeak: CONFIG.offPeak,
    price: CONFIG.price,
    usagePort: CONFIG.usagePort,
    usageLogPath: CONFIG.usageLogPath,
    usageFilePath: usageFile(),
    dataDir: app.getPath('userData'),
    version: app.getVersion(),
    packaged: app.isPackaged,
  };
}

/* ------------------------------------------------------------------ *
 * 今日用量（usage.jsonl）
 * ------------------------------------------------------------------ */
function usageFile() {
  return CONFIG.usageLogPath && CONFIG.usageLogPath.trim()
    ? path.resolve(CONFIG.usageLogPath.trim())
    : path.join(app.getPath('userData'), 'usage.jsonl');
}

function dayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function readUsageToday() {
  const file = usageFile();
  let st;
  try { st = fs.statSync(file); } catch { usageCache = { key: 'miss', tokensIn: 0, tokensOut: 0, entries: 0, total: 0 }; return usageCache; }
  const key = `${file}|${st.mtimeMs}|${st.size}|${dayKey()}`;
  if (usageCache.key === key) return usageCache;

  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    const size = st.size;
    const start = Math.max(0, size - 8 * 1024 * 1024); // 只读尾部 8MB
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    text = buf.toString('utf8');
  } catch { return usageCache; }

  const now = new Date();
  const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t1 = t0 + 86400000;
  let tokensIn = 0, tokensOut = 0, entries = 0;
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s[0] !== '{') continue;
    let rec; try { rec = JSON.parse(s); } catch { continue; }
    const t = Number(rec.t || rec.ts || 0);
    if (!(t >= t0 && t < t1)) continue;
    tokensIn += Number(rec.in || rec.input || 0) || 0;
    tokensOut += Number(rec.out || rec.output || 0) || 0;
    entries++;
  }
  usageCache = { key, tokensIn, tokensOut, entries, total: tokensIn + tokensOut };
  return usageCache;
}

/* ------------------------------------------------------------------ *
 * 余额
 * ------------------------------------------------------------------ */
async function fetchBalance() {
  if (!CONFIG.apiKey) {
    BALANCE = { ok: false, error: 'NO_API_KEY', currency: 'CNY', total: 0, granted: 0, toppedUp: 0, at: 0 };
    return BALANCE;
  }
  try {
    const res = await fetch('https://api.deepseek.com/user/balance', {
      headers: { Authorization: `Bearer ${CONFIG.apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      BALANCE = { ...BALANCE, ok: false, error: res.status === 401 ? 'AUTH_FAIL' : `HTTP_${res.status}`, at: Date.now() };
      return BALANCE;
    }
    const j = await res.json();
    const infos = Array.isArray(j.balance_infos) ? j.balance_infos : [];
    const info = infos.find((b) => b.currency === 'CNY') || infos[0] || {};
    BALANCE = {
      ok: true, error: '',
      currency: info.currency || 'CNY',
      total: Number(info.total_balance ?? 0) || 0,
      granted: Number(info.granted_balance ?? 0) || 0,
      toppedUp: Number(info.topped_up_balance ?? 0) || 0,
      isAvailable: !!j.is_available,
      at: Date.now(),
    };
    accountBalance(BALANCE.total, BALANCE.currency);
  } catch (e) {
    BALANCE = { ...BALANCE, ok: false, error: e.name === 'TimeoutError' ? 'TIMEOUT' : 'NET_ERROR', at: Date.now() };
  }
  return BALANCE;
}

/** 用余额差值推算今日消耗（充值导致余额上升时抬高基线，不计入消耗） */
function accountBalance(total, currency) {
  const today = dayKey();
  if (STATE.day !== today) {
    STATE = { day: today, spend: 0, lastBalance: total, currency };
  } else {
    if (typeof STATE.lastBalance === 'number' && Number.isFinite(STATE.lastBalance) && total < STATE.lastBalance - 1e-9) {
      STATE.spend = (Number(STATE.spend) || 0) + (STATE.lastBalance - total);
    }
    STATE.lastBalance = total;
    STATE.currency = currency;
  }
  saveState();
}

/* ------------------------------------------------------------------ *
 * 视图
 * ------------------------------------------------------------------ */
function buildView() {
  const u = readUsageToday();
  return {
    now: Date.now(),
    cfg: publicConfig(),
    balance: BALANCE,
    today: {
      day: dayKey(),
      spend: Number(STATE.spend) || 0,
      tokensIn: u.tokensIn,
      tokensOut: u.tokensOut,
      tokens: u.total,
      entries: u.entries,
    },
    lastPollAt,
    nextPollAt,
    game: gameActive ? (gameProc || 'fullscreen') : '',
    version: app.getVersion(),
  };
}

let lastViewSig = '';
function broadcast() {
  if (!win || win.isDestroyed()) return;
  const v = buildView();
  // 负载去重：内容没变就不发 IPC
  const sig = JSON.stringify([v.balance, v.today, v.cfg.refreshMs, v.cfg.scale, v.cfg.autoLaunch, v.cfg.gameGuard, v.game, v.nextPollAt > 0]);
  if (sig === lastViewSig) return;
  lastViewSig = sig;
  win.webContents.send('view', v);
}

let polling = false;
async function poll() {
  if (polling) return;
  polling = true;
  lastPollAt = Date.now();
  try {
    if (!DEMO) await fetchBalance();
  } finally {
    polling = false;
  }
  nextPollAt = lastPollAt + CONFIG.apiPollMs;
  scheduleNextPoll();
  lastViewSig = '';
  broadcast();
  if (tray) refreshTrayTooltip();
}

function scheduleNextPoll() {
  if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  pollTimer = setTimeout(() => poll(), Math.max(2000, CONFIG.apiPollMs));
}

/* ------------------------------------------------------------------ *
 * 本地用量上报口
 * ------------------------------------------------------------------ */
let usageServer = null;
function startUsageServer() {
  if (usageServer) { try { usageServer.close(); } catch {} usageServer = null; }
  const port = clampNum(CONFIG.usagePort, 1024, 65535, 7788);
  usageServer = http.createServer((req, res) => {
    const send = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(obj));
    };
    if (req.method === 'OPTIONS') { send(204, {}); return; }
    if (req.method === 'GET') {
      send(200, { ok: true, hint: 'POST /usage {"in":123,"out":456}', file: usageFile() });
      return;
    }
    if (req.method !== 'POST') { send(405, { ok: false }); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      let rec; try { rec = JSON.parse(body || '{}'); } catch { send(400, { ok: false, error: 'BAD_JSON' }); return; }
      const u = rec.usage && typeof rec.usage === 'object' ? rec.usage : rec;
      const pick = (names) => { for (const n of names) if (u[n] != null) return Number(u[n]) || 0; return 0; };
      const line = {
        t: Number(rec.t) || Date.now(),
        in: pick(['in', 'input', 'prompt_tokens', 'promptTokens']),
        out: pick(['out', 'output', 'completion_tokens', 'completionTokens']),
        cache: pick(['cache', 'cached', 'cache_hit', 'prompt_cache_hit_tokens']),
        model: String(rec.model || u.model || ''),
      };
      try {
        fs.mkdirSync(path.dirname(usageFile()), { recursive: true });
        fs.appendFileSync(usageFile(), JSON.stringify(line) + '\n', 'utf8');
      } catch (e) { send(500, { ok: false, error: 'WRITE_FAIL' }); return; }
      usageCache.key = '';
      broadcast();
      send(200, { ok: true, logged: line });
    });
  });
  usageServer.on('error', (e) => { console.error('usage server:', e.message); });
  usageServer.listen(port, '127.0.0.1');
}

/* ------------------------------------------------------------------ *
 * 窗口
 * ------------------------------------------------------------------ */
let win = null;
let tray = null;
let lastGoodPos = null;

function windowSize(scale) {
  return { width: 224 * scale, height: 128 * scale };
}

function createWindow() {
  const scale = CONFIG.scale;
  const { width, height } = windowSize(scale);
  let pos = CONFIG.windowPos;
  if (!pos || !Number.isFinite(pos.x)) {
    const wa = screen.getPrimaryDisplay().workAreaSize;
    pos = { x: wa.width - width - 28, y: wa.height - height - 28 };
  }

  win = new BrowserWindow({
    width, height, x: pos.x, y: pos.y,
    useContentSize: true,
    frame: false,
    transparent: process.env.DS_OPAQUE !== '1' ? true : false,
    backgroundColor: process.env.DS_OPAQUE === '1' ? '#000000' : '#00000000',
    hasShadow: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    alwaysOnTop: !!CONFIG.alwaysOnTop,
    title: '梁文峰/谷 · 峰谷终端',
    icon: trayIcon(64),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  if (CONFIG.alwaysOnTop) win.setAlwaysOnTop(true, 'floating');
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('moved', () => {
    const [x, y] = win.getPosition();
    CONFIG.windowPos = { x, y };
    lastGoodPos = { x, y };
    saveConfig();
  });
  // 拖边角缩放 → 吸附到整数倍
  win.on('resize', () => { if (!internalResize) scheduleSnap(); });
  win.on('closed', () => { win = null; });

  if (SHOT) {
    win.webContents.on('did-finish-load', () => {
      if (process.argv.includes('--settings')) {
        setTimeout(() => openSettingsWindow(), 600);
      } else {
        setTimeout(async () => {
          try {
            const img = await win.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, 'shot.png'), img.toPNG());
            console.log('SHOT_SAVED');
          } catch (e) { console.error('shot failed', e); }
          app.quit();
        }, 1500);
      }
    });
  }
}

let internalResize = false;
let snapTimer = null;

/** 按整数倍重设窗口大小（缩放时保持左上角） */
function applyScale(scale, opts = {}) {
  CONFIG.scale = clampNum(scale, 1, 6, 2);
  saveConfig();
  if (!win || win.isDestroyed()) return;
  const { width, height } = windowSize(CONFIG.scale);
  internalResize = true;
  const [x, y] = win.getPosition();
  win.setBounds({ x, y, width, height });
  setTimeout(() => { internalResize = false; }, 200);
  if (opts.keepOnScreen !== false) {
    const wa = screen.getDisplayNearestPoint({ x, y }).workAreaSize;
    win.setPosition(Math.min(x, Math.max(0, wa.width - width)), Math.min(y, Math.max(0, wa.height - height)));
  }
  if (win && !win.isDestroyed()) win.webContents.send('cfg', publicConfig());
  broadcast();
  if (tray && tray.__rebuild) tray.__rebuild();
}

function scheduleSnap() {
  if (snapTimer) clearTimeout(snapTimer);
  snapTimer = setTimeout(() => {
    if (!win || win.isDestroyed()) return;
    const [w] = win.getSize();
    const s = clampNum(Math.round(w / 224), 1, 6, CONFIG.scale);
    if (s !== CONFIG.scale) applyScale(s);
    else if (w !== 224 * s) applyScale(s);   // 归位到精确整数尺寸
  }, 180);
}

/* ------------------------------------------------------------------ *
 * 托盘图标（程序化生成的 16bit 像素 PNG，无外部资源）
 * ------------------------------------------------------------------ */
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = c ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function trayIcon(size = 32) {
  // 复用渲染层的 16bit 鲸鱼标
  const grid = Art.WHALE;
  const pal = Art.PAL;
  const rgbOf = (hex) => {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
  };
  const gw = grid[0].length, gh = grid.length;
  const scale = Math.max(1, Math.floor(size / gw));
  const offX = Math.floor((size - gw * scale) / 2);
  const offY = Math.floor((size - gh * scale) / 2);
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const ch = grid[y][x];
      if (ch === '.' || ch === ' ') continue;
      const hex = pal[ch];
      if (!hex) continue;
      const c = rgbOf(hex);
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const px2 = offX + x * scale + dx, py2 = offY + y * scale + dy;
          if (px2 < 0 || py2 < 0 || px2 >= size || py2 >= size) continue;
          const i = (py2 * size + px2) * 4;
          buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = 255;
        }
      }
    }
  }
  return nativeImage.createFromBuffer(encodePng(size, size, buf));
}

function refreshTrayTooltip() {
  if (!tray) return;
  const cur = BALANCE.ok ? `${BALANCE.currency === 'CNY' ? '¥' : '$'}${BALANCE.total.toFixed(2)}` : '未同步';
  const guard = gameActive ? ` · 游戏全屏(${gameProc || 'fs'})` : '';
  tray.setToolTip(`DeepSeek 峰谷终端 v${app.getVersion()} · ${phaseText()} · 余额 ${cur}${guard}`);
}

function createTray() {
  tray = new Tray(trayIcon(16));
  const rebuild = () => {
    const menu = Menu.buildFromTemplate([
      { label: `余额：${BALANCE.ok ? (BALANCE.currency === 'CNY' ? '¥' : '$') + BALANCE.total.toFixed(2) : '未同步'}`, enabled: false },
      { label: `时段：${phaseText()}`, enabled: false },
      { type: 'separator' },
      { label: '立即刷新余额', click: () => poll() },
      {
        label: '界面刷新率',
        submenu: REFRESH_STEPS.map((ms) => ({
          label: ms >= 1000 ? `${ms / 1000}s` : `${ms}ms`,
          type: 'radio',
          checked: CONFIG.refreshMs === ms,
          click: () => setRefreshMs(ms),
        })),
      },
      {
        label: '像素放大',
        submenu: [1, 2, 3, 4, 5].map((s) => ({
          label: `${s}x`,
          type: 'radio',
          checked: CONFIG.scale === s,
          click: () => applyScale(s),
        })),
      },
      {
        label: '总在最前',
        type: 'checkbox',
        checked: !!CONFIG.alwaysOnTop,
        click: (mi) => {
          CONFIG.alwaysOnTop = mi.checked;
          saveConfig();
          if (win) win.setAlwaysOnTop(mi.checked && !gameActive, 'floating');
          broadcast();
        },
      },
      {
        label: '开机启动',
        type: 'checkbox',
        checked: !!CONFIG.autoLaunch,
        click: (mi) => { applyAutoLaunch(mi.checked); broadcast(); },
      },
      {
        label: `游戏全屏时${gameActive ? `（${gameProc || 'fullscreen'}）` : ''}`,
        submenu: [
          { label: '让位 · 取消置顶', type: 'radio', checked: CONFIG.gameGuard === 'topmost', click: () => setGameGuard('topmost') },
          { label: '让位 · 隐藏窗口', type: 'radio', checked: CONFIG.gameGuard === 'hide', click: () => setGameGuard('hide') },
          { label: '不检测', type: 'radio', checked: CONFIG.gameGuard === 'off', click: () => setGameGuard('off') },
        ],
      },
      { type: 'separator' },
      { label: '设置…', click: () => openSettingsWindow() },
      { label: '立即刷新余额', click: () => poll() },
      { label: '检查更新…', click: () => checkUpdates(false) },
      { label: '打开数据目录', click: () => shell.openPath(app.getPath('userData')) },
      { label: '重新加载界面', click: () => win && win.webContents.reload() },
      { type: 'separator' },
      { label: `v${app.getVersion()}`, enabled: false },
      { label: '退出', click: () => app.quit() },
    ]);
    tray.setContextMenu(menu);
    refreshTrayTooltip();
  };
  rebuild();
  tray.on('double-click', () => { if (win) { win.show(); win.focus(); } });
  tray.on('right-click', () => { /* menu built on demand */ });
  tray.__rebuild = rebuild;
}

function setRefreshMs(ms) {
  CONFIG.refreshMs = clampNum(ms, 250, 60000, 1000);
  saveConfig();
  broadcast();
  if (tray && tray.__rebuild) tray.__rebuild();
}

/* ------------------------------------------------------------------ *
 * 开机自启
 * ------------------------------------------------------------------ */
function exePathForAutostart() {
  // portable 版运行时会解包到临时目录，注册表要写真实 exe 路径
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

function applyAutoLaunch(on) {
  CONFIG.autoLaunch = !!on;
  try {
    const opts = { openAtLogin: !!on, path: exePathForAutostart() };
    if (!app.isPackaged) opts.args = [path.resolve(__dirname)];
    app.setLoginItemSettings(opts);
  } catch (e) { console.error('autolaunch:', e.message); }
  saveConfig();
}

function syncAutoLaunchFromSystem() {
  try {
    const s = app.getLoginItemSettings({ path: exePathForAutostart() });
    if (typeof s.openAtLogin === 'boolean') CONFIG.autoLaunch = s.openAtLogin;
  } catch {}
}

/* ------------------------------------------------------------------ *
 * 全屏游戏守护：常驻 PowerShell 探测器（单进程，只在状态变化时说话）
 * ------------------------------------------------------------------ */
let gameWatcher = null;
let gameActive = false;
let gameProc = '';

function guardScriptPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'tools', 'fullscreen-watch.ps1')
    : path.join(__dirname, 'tools', 'fullscreen-watch.ps1');
}

function stopGameGuard() {
  if (gameWatcher) { try { gameWatcher.kill(); } catch {} gameWatcher = null; }
  if (gameActive) setGameActive(false, '');
}

function startGameGuard() {
  stopGameGuard();
  if (CONFIG.gameGuard === 'off') return;
  const script = guardScriptPath();
  if (!fs.existsSync(script)) { console.error('guard script missing:', script); return; }
  try {
    gameWatcher = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', script,
      '-IntervalMs', String(CONFIG.gameGuardPollMs),
      '-ParentPid', String(process.pid),
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    console.error('guard spawn:', e.message);
    return;
  }
  try {
    const rl = readline.createInterface({ input: gameWatcher.stdout });
    rl.on('line', (line) => {
      const s = String(line).trim();
      if (s[0] !== '{') return;
      try {
        const j = JSON.parse(s);
        setGameActive(!!j.fs, j.proc || '');
      } catch {}
    });
  } catch {}
  gameWatcher.on('error', () => { gameWatcher = null; });
  gameWatcher.on('exit', () => { gameWatcher = null; });
}

function setGameActive(on, proc) {
  if (on === gameActive) { if (on) gameProc = proc || gameProc; return; }
  gameActive = on;
  gameProc = on ? (proc || '') : '';
  if (win && !win.isDestroyed()) {
    if (CONFIG.gameGuard === 'hide') {
      if (on) win.hide(); else win.showInactive();
    } else if (CONFIG.gameGuard === 'topmost') {
      win.setAlwaysOnTop(on ? false : !!CONFIG.alwaysOnTop, 'floating');
    }
  }
  broadcast();
  refreshTrayTooltip();
}

/* ------------------------------------------------------------------ *
 * 自动更新（electron-updater + GitHub Releases）
 * ------------------------------------------------------------------ */
let updater = null;
let updateState = { status: 'idle', version: '', message: '' };

function setupUpdater() {
  if (!app.isPackaged) return;
  try {
    updater = require('electron-updater').autoUpdater;
  } catch (e) {
    console.error('updater unavailable:', e.message);
    return;
  }
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => { updateState = { status: 'checking', version: '', message: '' }; });
  updater.on('update-available', async (info) => {
    updateState = { status: 'available', version: info.version, message: '' };
    const { response } = await dialog.showMessageBox({
      type: 'question',
      title: '发现新版本',
      message: `发现新版本 v${info.version}，是否现在下载？`,
      detail: '下载完成后会提示重启安装。',
      buttons: ['下载并安装', '稍后'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      updateState = { status: 'downloading', version: info.version, message: '' };
      updater.downloadUpdate().catch(() => {});
    }
  });
  updater.on('update-not-available', () => {
    const manual = updateState.manual;
    updateState = { status: 'latest', version: app.getVersion(), message: '' };
    if (manual) dialog.showMessageBox({ type: 'info', title: '已是最新', message: `当前已是最新版本 v${app.getVersion()}` });
  });
  updater.on('download-progress', (p) => {
    updateState = { status: 'downloading', version: updateState.version, message: `${Math.round(p.percent)}%` };
  });
  updater.on('update-downloaded', async (info) => {
    updateState = { status: 'downloaded', version: info.version, message: '' };
    const { response } = await dialog.showMessageBox({
      type: 'question',
      title: '更新已就绪',
      message: `v${info.version} 已下载完成，重启后生效。`,
      buttons: ['立即重启安装', '退出时安装'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) { updater.quitAndInstall(false, true); }
  });
  updater.on('error', (e) => {
    updateState = { status: 'error', version: '', message: String((e && e.message) || e) };
    console.error('updater error:', updateState.message);
  });
  if (CONFIG.checkUpdateOnStart) setTimeout(() => checkUpdates(true), 12000);
}

function checkUpdates(silent) {
  if (!app.isPackaged) {
    if (!silent) dialog.showMessageBox({ type: 'info', title: '开发模式', message: '自动更新只在打包后的 exe 中可用。' });
    return;
  }
  if (!updater) {
    if (!silent) dialog.showMessageBox({ type: 'warning', title: '更新不可用', message: '未加载 electron-updater，或发布源未配置。' });
    return;
  }
  updateState = { status: 'checking', version: '', message: '', manual: !silent };
  updater.checkForUpdates().catch((e) => { console.error('check failed:', e.message); });
}

function openTrayMenu() {
  if (tray) tray.popUpContextMenu();
}

function phaseText() {
  try {
    if (!ScheduleRef.api) return '--';
    const p = ScheduleRef.api.phase(CONFIG.offPeak, new Date());
    return `${p.off ? '梁文谷 · 谷时' : '梁文峰 · 峰时'} 剩 ${ScheduleRef.api.fmtCountdown(p.remainSec)}`;
  } catch { return '--'; }
}

function setGameGuard(mode) {
  CONFIG.gameGuard = ['off', 'topmost', 'hide'].includes(mode) ? mode : 'topmost';
  saveConfig();
  if (CONFIG.gameGuard === 'off' && gameActive) setGameActive(false, '');
  startGameGuard();
  broadcast();
  if (tray && tray.__rebuild) tray.__rebuild();
}

/* ------------------------------------------------------------------ *
 * IPC
 * ------------------------------------------------------------------ */
ipcMain.handle('app:boot', () => ({ view: buildView(), cfg: CONFIG }));
ipcMain.handle('app:refresh', async () => { await poll(); return buildView(); });
ipcMain.handle('cfg:set', (e, patch) => {
  if (!patch || typeof patch !== 'object') return buildView();
  if ('apiKey' in patch) CONFIG.apiKey = String(patch.apiKey || '').trim();
  if ('refreshMs' in patch) CONFIG.refreshMs = clampNum(patch.refreshMs, 250, 60000, 1000);
  if ('apiPollMs' in patch) CONFIG.apiPollMs = clampNum(patch.apiPollMs, 5000, 3600000, 30000);
  if ('scale' in patch) CONFIG.scale = clampNum(patch.scale, 1, 6, 2);
  if ('alwaysOnTop' in patch) { CONFIG.alwaysOnTop = !!patch.alwaysOnTop; if (win) win.setAlwaysOnTop(CONFIG.alwaysOnTop, 'floating'); }
  if ('usagePort' in patch) CONFIG.usagePort = clampNum(patch.usagePort, 1024, 65535, 7788);
  if ('usageLogPath' in patch) CONFIG.usageLogPath = String(patch.usageLogPath || '');
  if ('autoLaunch' in patch) applyAutoLaunch(!!patch.autoLaunch);
  if ('checkUpdateOnStart' in patch) CONFIG.checkUpdateOnStart = !!patch.checkUpdateOnStart;
  if ('gameGuard' in patch) { setGameGuard(patch.gameGuard); }
  if (Array.isArray(patch.offPeak)) {
    const ok = patch.offPeak
      .map((p) => (Array.isArray(p) ? [String(p[0]), String(p[1])] : null))
      .filter((p) => p && /^\d{1,2}:\d{2}$/.test(p[0]) && /^\d{1,2}:\d{2}$/.test(p[1]));
    CONFIG.offPeak = ok.length ? ok : DEFAULT_CONFIG.offPeak.slice();
  }
  if (patch.price && typeof patch.price === 'object') {
    const p = { ...CONFIG.price };
    for (const k of ['in', 'out', 'cacheHit', 'offPeakFactor']) {
      const v = Number(patch.price[k]);
      if (Number.isFinite(v) && v >= 0) p[k] = v;
    }
    CONFIG.price = p;
  }
  saveConfig();
  usageCache.key = '';
  applyScale(CONFIG.scale);          // 会发 cfg/view 并刷新托盘
  poll();
  return true;
});
ipcMain.handle('app:quit', () => app.quit());
ipcMain.handle('app:openDataDir', () => shell.openPath(app.getPath('userData')));
ipcMain.handle('app:hide', () => win && win.hide());
ipcMain.handle('cfg:get', () => ({ ...CONFIG, pub: publicConfig() }));
ipcMain.handle('update:check', () => { checkUpdates(false); return true; });
ipcMain.handle('app:trayMenu', () => { openTrayMenu(); return true; });
ipcMain.handle('settings:open', () => { openSettingsWindow(); return true; });
ipcMain.handle('settings:close', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w) w.close();
});

/* ---- 设置窗口（独立窗口，不挤小部件） ---- */
let settingsWin = null;
function openSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  const { workAreaSize } = screen.getPrimaryDisplay();
  const width = Math.min(600, workAreaSize.width - 40);
  const height = Math.min(672, workAreaSize.height - 60);
  settingsWin = new BrowserWindow({
    width, height,
    frame: false,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#0B1024',
    title: '设置 · DeepSeek 峰谷终端',
    icon: trayIcon(64),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWin.setMenu(null);
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  if (SHOT && process.argv.includes('--settings')) {
    const tryShot = async (attempt) => {
      try {
        const img = await settingsWin.webContents.capturePage();
        if (img.isEmpty() && attempt < 6) return setTimeout(() => tryShot(attempt + 1), 400);
        fs.writeFileSync(path.join(__dirname, 'shot-settings.png'), img.toPNG());
        console.log('SHOT_SAVED settings', img.getSize());
      } catch (e) { console.error('shot failed', e); }
      app.quit();
    };
    settingsWin.webContents.on('did-finish-load', () => setTimeout(() => tryShot(0), 900));
  }
  settingsWin.on('closed', () => { settingsWin = null; });
}

/* ------------------------------------------------------------------ *
 * 生命周期
 * ------------------------------------------------------------------ */
const gotLock = DEMO || SHOT ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(() => {
    loadConfig();
    loadSchedule();
    if (DEMO) injectDemo();
    createWindow();
    createTray();
    startUsageServer();
    syncAutoLaunchFromSystem();
    startGameGuard();
    setupUpdater();
    poll();
    if (RELOAD_ARG) win.webContents.on('did-finish-load', () => win.webContents.reload());
    // 小部件上右键 = 托盘菜单
    if (win) win.webContents.on('context-menu', () => openTrayMenu());
    // 休眠/唤醒：停/起重绘，避免后台空转
    powerMonitor.on('suspend', () => { if (win) win.webContents.send('cfg', publicConfig()); });
    powerMonitor.on('resume', () => { poll(); });
  });
  app.on('window-all-closed', () => { if (!tray) app.quit(); });
  app.on('before-quit', () => {
    if (pollTimer) clearTimeout(pollTimer);
    stopGameGuard();
    if (usageServer) { try { usageServer.close(); } catch {} }
    if (win && !win.isDestroyed()) {
      const [x, y] = win.getPosition();
      CONFIG.windowPos = { x, y };
      saveConfig();
    }
  });
}

function injectDemo() {
  BALANCE = { ok: true, error: '', currency: 'CNY', total: 321.47, granted: 0, toppedUp: 321.47, at: Date.now() };
  STATE = { day: dayKey(), spend: 4.286, lastBalance: 321.47, currency: 'CNY' };
  if (process.argv.includes('--valley')) CONFIG.offPeak = [['00:00', '23:59']];
  lastPollAt = Date.now() - 4200;
  nextPollAt = lastPollAt + CONFIG.apiPollMs;
  const demoFile = path.join(app.getPath('userData'), 'usage-demo.jsonl');
  const t = Date.now();
  const rows = [];
  for (let i = 0; i < 6; i++) rows.push({ t: t - i * 600000, in: 210000 + i * 9000, out: 96000 + i * 4000, model: 'deepseek-chat' });
  try { fs.writeFileSync(demoFile, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8'); } catch {}
  CONFIG.usageLogPath = demoFile;
}
