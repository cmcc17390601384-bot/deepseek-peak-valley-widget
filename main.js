'use strict';
/**
 * DeepSeek 峰谷计费 · 16bit 桌面小组件
 * 主进程：无边框置顶窗口 / 配置持久化 / 余额拉取 / 今日开销与 token 统计 / 本地用量上报口 / 托盘
 */
const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, screen, shell, dialog, powerMonitor } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const Art = require('./renderer/art.js');
const Billing = require('./renderer/billing.js');

const RELOAD_ARG = process.argv.includes('--reload');
const SHOT = process.argv.includes('--shot');
const DEMO = process.argv.includes('--demo');
if (SHOT) app.commandLine.appendSwitch('force-device-scale-factor', '1');
// 透明小组件用软件合成更省 CPU（GPU 进程对 448×256 纯属浪费），可用 DS_GPU=1 强制开启
const USE_GPU = process.env.DS_GPU === '1';
// 防止窗口被其他窗口遮挡时渲染进程被降级/暂停，导致画布区域短暂空白
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
if (!USE_GPU) app.disableHardwareAcceleration();

/* ------------------------------------------------------------------ *
 * 配置
 * ------------------------------------------------------------------ */
const DEFAULT_CONFIG = {
  apiKey: '',
  refreshMs: 1000,          // 界面刷新（倒计时/时钟）间隔
  apiPollMs: 30000,         // 余额拉取间隔
  scale: 2,                 // 像素放大倍数（1x=320×178 … 4x=1280×712）
  alwaysOnTop: true,
  autoLaunch: false,        // 开机启动（以系统实际状态为准同步）
  gameGuard: 'topmost',     // 全屏游戏时：off / topmost（取消置顶）/ hide（隐藏）
  gameGuardPollMs: 3000,    // 全屏检测轮询
  checkUpdateOnStart: true, // 启动后静默检查更新
  fx: true,                 // 16bit 动画特效（刷新扫描线 / ¥10 / 1M token）
  hideHintShown: false,     // 首次收进通知区时的提示只弹一次
  offPeak: [['00:30', '08:30']],  // 谷时窗口（本地时间 HH:MM），其余为峰时
  usageLogPath: '',         // 自定义 usage.jsonl 路径，空 = 应用数据目录
  usagePort: 7788,          // 手动上报口 http://127.0.0.1:7788/usage
  proxyPort: 7789,          // 官方计费代理 http://127.0.0.1:7789/v1（客户端指这里）
  proxyKeyless: true,       // 客户端没带 Key 时自动补上配置里的 Key
  syncPricingHours: 12,     // 官方价格/节假日同步周期
  price: { in: 2, out: 8, cacheHit: 0.5, offPeakFactor: 0.5 }, // 旧版估算用，现由官方价格接管
  windowPos: null,
};
const REFRESH_STEPS = [250, 500, 1000, 2000, 5000, 10000, 30000];

let CONFIG = { ...DEFAULT_CONFIG };
let STATE = { day: '', spend: 0, lastBalance: null, lastAt: 0, baseline: null, baselineAt: 0, baselineKnown: false, currency: 'CNY' };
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
  CONFIG.scale = clampNum(CONFIG.scale, 1, 4, 2);
  CONFIG.gameGuardPollMs = clampNum(CONFIG.gameGuardPollMs, 1000, 30000, 3000);
  CONFIG.proxyPort = clampNum(CONFIG.proxyPort, 1024, 65535, 7789);
  CONFIG.syncPricingHours = clampNum(CONFIG.syncPricingHours, 1, 168, 12);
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
    fx: CONFIG.fx !== false,
    gameGuard: CONFIG.gameGuard,
    offPeak: CONFIG.offPeak,
    price: CONFIG.price,
    usagePort: CONFIG.usagePort,
    usageLogPath: CONFIG.usageLogPath,
    proxyPort: CONFIG.proxyPort,
    usageFilePath: usageFile(),
    dataDir: app.getPath('userData'),
    version: app.getVersion(),
    packaged: app.isPackaged,
  };
}

/* ------------------------------------------------------------------ *
 * 官方价格 / 峰谷规则 / 法定节假日
 *   价格页：https://api-docs.deepseek.com/zh-cn/quick_start/pricing
 *   节假日：https://timor.tech/api/holiday/year/{year}（国务院放假安排）
 * ------------------------------------------------------------------ */
let PRICING = JSON.parse(JSON.stringify(Billing.FALLBACK_PRICING));
let HOLIDAYS = {};
let syncState = { pricingAt: 0, holidaysAt: 0, error: '' };

const filePricing = () => path.join(app.getPath('userData'), 'pricing.json');
const fileHolidays = () => path.join(app.getPath('userData'), 'holidays.json');

/* ---- 平台用量页抄录的「今日」官方数字 ---- */
let CUM = { day: '', tok: null, cost: null, at: 0 };
const fileCum = () => path.join(app.getPath('userData'), 'cumulative.json');

function loadCum() {
  const raw = readJson(fileCum(), null);
  if (raw && typeof raw === 'object') CUM = { ...CUM, ...raw };
}

function setCumulative(tokens, cost) {
  const t = Number(tokens);
  const c = Number(cost);
  if (!Number.isFinite(t) || t < 0) return { ok: false, error: 'TOKEN 需要一个非负数字' };
  CUM = {
    day: dayKey(),
    tok: Math.round(t),
    cost: Number.isFinite(c) && c >= 0 ? c : (CUM.day === dayKey() ? CUM.cost : null),
    at: Date.now(),
  };
  writeJson(fileCum(), CUM);
  usageCache.key = '';
  broadcast();
  return { ok: true, cum: CUM };
}

function stripTags(s) {
  return String(s)
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 从官方价格页解析模型价格表 */
function parsePriceTable(html) {
  const tables = html.match(/<table[\s\S]*?<\/table>/g) || [];
  const t = tables[0];
  if (!t) return null;
  const rows = (t.match(/<tr[\s\S]*?<\/tr>/g) || []).map((tr) =>
    (tr.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g) || []).map(stripTags));
  const header = rows.find((r) => r.some((c) => /deepseek-/.test(c)));
  if (!header) return null;
  const models = header.filter((c) => /deepseek-/.test(c)).map((c) => c.replace(/\(\d+\)/g, '').trim());
  if (!models.length) return null;
  const out = {};
  models.forEach((m) => { out[m] = { peak: {}, off: {} }; });

  const num = (s) => {
    const m = String(s).match(/([\d.]+)/);
    return m ? Number(m[1]) : null;
  };

  let metric = null;
  for (const r of rows) {
    const flat = r.join('|');
    if (/缓存命中/.test(flat) || /CACHE HIT/i.test(flat)) metric = 'hit';
    else if (/缓存未命中/.test(flat) || /CACHE MISS/i.test(flat)) metric = 'miss';
    else if (/(tokens\s*输出|输出)/.test(flat) || /OUTPUT TOKENS/i.test(flat)) metric = 'out';
    if (!metric) continue;
    const isOff = /空闲时段|OFF-PEAK/i.test(flat);
    const isPeak = /高峰时段|PEAK/i.test(flat) && !isOff;
    if (!isOff && !isPeak) continue;
    const vals = r.filter((c) => /[\d.]/.test(c) && /[元$¥]/.test(c)).map(num);
    if (vals.length < models.length) continue;
    models.forEach((m, i) => {
      const v = vals[i];
      if (v != null) out[m][isOff ? 'off' : 'peak'][metric] = v;
    });
  }
  for (const m of models) {
    for (const ph of ['peak', 'off']) {
      const row = out[m][ph];
      if (row.hit == null || row.miss == null || row.out == null) return null;
    }
  }
  return out;
}

/** 解析「9:00 - 12:00、14:00 - 18:00 为高峰时段」 */
function parseWindows(html) {
  const text = stripTags(html);
  const idx = text.indexOf('为高峰时段') >= 0 ? text.indexOf('为高峰时段') : text.indexOf('PEAK');
  const seg = idx >= 0 ? text.slice(Math.max(0, idx - 160), idx + 30) : text;
  const found = [...seg.matchAll(/(\d{1,2})\s*[:：]\s*(\d{2})\s*[-–—~]\s*(\d{1,2})\s*[:：]\s*(\d{2})/g)]
    .map((m) => [Number(m[1]), Number(m[3])])
    .filter(([a, b]) => a >= 0 && a < 24 && b > a && b <= 24);
  return found.length ? found : null;
}

function loadPricingState() {
  const p = readJson(filePricing(), null);
  if (p && p.models && p.fetchedAt) {
    PRICING = p;
    syncState.pricingAt = p.fetchedAt;
  }
  const h = readJson(fileHolidays(), null);
  if (h && h.years) {
    HOLIDAYS = h.years;
    syncState.holidaysAt = h.at || 0;
  }
  applyPricingCurrency();
}

function applyPricingCurrency() {
  const usd = BALANCE && BALANCE.currency === 'USD';
  if (usd && PRICING.modelsUsd) {
    PRICING.models = PRICING.modelsUsd;
    PRICING.currency = 'USD';
  } else if (PRICING.modelsCny) {
    PRICING.models = PRICING.modelsCny;
    PRICING.currency = 'CNY';
  }
}

async function syncPricing(force) {
  const now = Date.now();
  const every = CONFIG.syncPricingHours * 3600000;
  if (!force && syncState.pricingAt && now - syncState.pricingAt < every) return false;
  try {
    const zhRes = await fetch('https://api-docs.deepseek.com/zh-cn/quick_start/pricing', {
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': 'deepseek-peak-widget' },
    });
    const zhHtml = zhRes.ok ? await zhRes.text() : '';
    let enHtml = '';
    try {
      const enRes = await fetch('https://api-docs.deepseek.com/quick_start/pricing', {
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': 'deepseek-peak-widget' },
      });
      if (enRes.ok) enHtml = await enRes.text();
    } catch {}
    const cny = zhHtml ? parsePriceTable(zhHtml) : null;
    const usd = enHtml ? parsePriceTable(enHtml) : null;
    const windows = (zhHtml && parseWindows(zhHtml)) || (enHtml && parseWindows(enHtml)) || PRICING.windows;
    if (cny) {
      PRICING = {
        source: 'official',
        fetchedAt: now,
        url: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing',
        currency: 'CNY',
        windows: windows || Billing.FALLBACK_PRICING.windows,
        models: cny,
        modelsCny: cny,
        modelsUsd: usd || PRICING.modelsUsd || null,
      };
      syncState.pricingAt = now;
      syncState.error = '';
      writeJson(filePricing(), PRICING);
    } else {
      syncState.error = '官方价格页解析失败';
    }
  } catch (e) {
    syncState.error = String(e.message || e);
    console.error('pricing sync:', syncState.error);
  }
  applyPricingCurrency();
  broadcast();
  return true;
}

async function syncHolidays(force) {
  const now = Date.now();
  const every = CONFIG.syncPricingHours * 3600000;
  if (!force && syncState.holidaysAt && now - syncState.holidaysAt < every) return false;
  const bjYear = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric' }).format(new Date()));
  const years = { ...HOLIDAYS };
  for (const y of [bjYear, bjYear + 1]) {
    try {
      const r = await fetch(`https://timor.tech/api/holiday/year/${y}`, {
        signal: AbortSignal.timeout(12000),
        headers: { 'User-Agent': 'deepseek-peak-widget' },
      });
      if (!r.ok) continue;
      const j = await r.json();
      const rest = [], makeup = [];
      for (const [k, v] of Object.entries(j.holiday || {})) (v && v.holiday ? rest : makeup).push(k);
      if (rest.length) years[String(y)] = { rest, makeup };
    } catch {}
  }
  if (Object.keys(years).length) {
    HOLIDAYS = years;
    syncState.holidaysAt = now;
    writeJson(fileHolidays(), { at: now, years });
  }
  return true;
}

function phaseNow(ms) {
  return Billing.phase(PRICING, HOLIDAYS, ms || Date.now());
}

/* ------------------------------------------------------------------ *
 * 今日用量（usage.jsonl）
 * ------------------------------------------------------------------ */
function usageFile() {
  return CONFIG.usageLogPath && CONFIG.usageLogPath.trim()
    ? path.resolve(CONFIG.usageLogPath.trim())
    : path.join(app.getPath('userData'), 'usage.jsonl');
}

/** 计费日按北京时间切分（官方按北京时间计费） */
function dayKey(d = Date.now()) {
  return Billing.dateKey(d === undefined ? Date.now() : (d instanceof Date ? d.getTime() : d));
}

function readUsageToday() {
  const file = usageFile();
  let st;
  try { st = fs.statSync(file); } catch {
    usageCache = {
      key: 'miss', hit: 0, miss: 0, out: 0, tokens: 0, entries: 0, cost: 0,
      peakTokens: 0, offTokens: 0, peakCost: 0, offCost: 0, models: {},
      recent60: 0, lastAt: 0,
      series: { tok: new Array(12).fill(0), cost: new Array(12).fill(0) },
    };
    return usageCache;
  }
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

  const now = Date.now();
  const [t0, t1] = Billing.dayRange(now);
  const agg = {
    key, hit: 0, miss: 0, out: 0, tokens: 0, entries: 0, cost: 0,
    peakTokens: 0, offTokens: 0, peakCost: 0, offCost: 0, models: {},
    recent60: 0, lastAt: 0,
    series: { tok: new Array(12).fill(0), cost: new Array(12).fill(0) },
  };
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s[0] !== '{') continue;
    let rec; try { rec = JSON.parse(s); } catch { continue; }
    const t = Number(rec.t || rec.ts || 0);
    if (!(t >= t0 && t < t1)) continue;
    const inTok = Number(rec.in || rec.input || 0) || 0;
    const outTok = Number(rec.out || rec.output || 0) || 0;
    const hitTok = Number(rec.hit || 0) || 0;
    const missTok = Number(rec.miss != null ? rec.miss : Math.max(0, inTok - hitTok)) || 0;
    // 老记录没有 cost：按当时的官方价格补算
    let cost = Number(rec.cost);
    if (!Number.isFinite(cost)) {
      const ph = rec.phase || (Billing.phase(PRICING, HOLIDAYS, t).peak ? 'peak' : 'off');
      cost = Billing.costOf(PRICING, rec.model, ph === 'peak', hitTok, missTok, outTok).cost;
    }
    const phaseName = rec.phase === 'peak' ? 'peak' : 'off';
    agg.hit += hitTok;
    agg.miss += missTok;
    agg.out += outTok;
    agg.tokens += hitTok + missTok + outTok || inTok + outTok;
    // 最近 60 秒的吞吐
    if (t >= Date.now() - 60000) agg.recent60 += hitTok + missTok + outTok;
    if (t > (agg.lastAt || 0)) agg.lastAt = t;
    // 监视器柱状图数据：RADAR=近 60s 每 5s 的 token；RATE=近 60min 每 5min 的花费
    const tokTotal = hitTok + missTok + outTok;
    const bi = Math.floor((Date.now() - t) / 5000);
    if (bi >= 0 && bi < 12) agg.series.tok[11 - bi] += tokTotal;
    const ci = Math.floor((Date.now() - t) / 300000);
    if (ci >= 0 && ci < 12) agg.series.cost[11 - ci] += cost;
    agg.cost += cost;
    agg.entries++;
    if (phaseName === 'peak') { agg.peakTokens += hitTok + missTok + outTok; agg.peakCost += cost; }
    else { agg.offTokens += hitTok + missTok + outTok; agg.offCost += cost; }
    const mk = rec.model || 'unknown';
    agg.models[mk] = (agg.models[mk] || 0) + 1;
  }
  usageCache = agg;
  return agg;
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

/** 用余额差值推算今日消耗（北京时间 00:00 为界；充值抬高基线，不计入消耗） */
function accountBalance(total, currency) {
  const now = Date.now();
  const today = dayKey(now);
  if (STATE.day !== today) {
    const [dayStart] = Billing.dayRange(now);
    const prevAt = Number(STATE.lastAt) || 0;
    const prevBal = Number(STATE.lastBalance);
    // 上次采样是否紧贴今日 00:00（<=15 分钟）：能覆盖整天的消耗
    const carry = prevAt > 0 && Number.isFinite(prevBal) && dayStart - prevAt >= 0 && dayStart - prevAt <= 15 * 60000;
    const baseline = carry ? prevBal : total;
    STATE = {
      day: today,
      spend: carry ? Math.max(0, prevBal - total) : 0,
      baseline,
      baselineAt: carry ? prevAt : now,
      baselineKnown: carry,
      lastBalance: total,
      lastAt: now,
      currency,
    };
  } else {
    if (typeof STATE.lastBalance === 'number' && Number.isFinite(STATE.lastBalance) && total < STATE.lastBalance - 1e-9) {
      STATE.spend = (Number(STATE.spend) || 0) + (STATE.lastBalance - total);
    }
    STATE.lastBalance = total;
    STATE.lastAt = now;
    STATE.currency = currency;
  }
  saveState();
}

/** 每天 00:00:05（北京时间）打一次余额快照，保证「今日开销」从零点起算 */
let midnightTimer = null;
function scheduleMidnightSnapshot() {
  if (midnightTimer) clearTimeout(midnightTimer);
  const now = Date.now();
  const [start] = Billing.dayRange(now);
  const next = start + 86400000 + 5000;
  midnightTimer = setTimeout(() => {
    poll();
    scheduleMidnightSnapshot();
  }, Math.max(1000, next - now));
}

/* ------------------------------------------------------------------ *
 * 视图
 * ------------------------------------------------------------------ */
function buildView() {
  const u = readUsageToday();  const ph = phaseNow();
  const models = PRICING.models || {};
  const modelKeys = Object.keys(models);
  // 今日用得最多的模型，没有就用第一个
  let topModel = modelKeys[0] || null;
  let best = -1;
  for (const [m, n] of Object.entries(u.models || {})) {
    if (n > best) { best = n; topModel = Billing.resolveModelKey(models, m) || m; }
  }
  const priceNow = topModel ? Billing.priceFor(PRICING, topModel, ph.peak) : null;
  // 用代理观测到的 hit/miss/out 比例，把余额消耗折算成 token，估算代理覆盖率
  let impliedTokens = 0, coverage = 0;
  if (priceNow) {
    const total = u.tokens || 0;
    const mix = total > 0
      ? { hit: u.hit / total, miss: u.miss / total, out: u.out / total }
      : { hit: 0, miss: 0.5, out: 0.5 };
    const perTok = (mix.hit * priceNow.hit + mix.miss * priceNow.miss + mix.out * priceNow.out) / 1e6;
    const spend = Number(STATE.spend) || 0;
    if (perTok > 0 && spend > 0) {
      impliedTokens = spend / perTok;
      coverage = Math.max(0, Math.min(1, total / impliedTokens));
    } else if (total > 0) {
      coverage = 1;
    }
  }
  lastCoverage = coverage;
  // 「今日 TOKEN」取值：优先用平台用量页抄录的官方数字，其次本地代理统计
  const cumToday = CUM.day === dayKey() && Number.isFinite(CUM.tok);
  const effSource = cumToday ? 'official' : (u.entries ? 'proxy' : 'none');
  const effTokens = cumToday ? Number(CUM.tok) : u.tokens;
  // 最近 60 秒的 token 速率（用于角色「过载」状态）
  const nowMs = Date.now();
  const rate60 = u.recent60 || 0;
  const lastUsageAt = u.lastAt || 0;
  return {
    now: Date.now(),
    cfg: publicConfig(),
    balance: BALANCE,
    pricing: {
      source: PRICING.source,
      fetchedAt: PRICING.fetchedAt,
      currency: PRICING.currency || 'CNY',
      windows: (PRICING.windows || Billing.FALLBACK_PRICING.windows),
      models,
      topModel,
      priceNow,
      holidaysYears: Object.keys(HOLIDAYS || {}).length,
      holidaysAt: syncState.holidaysAt,
      error: syncState.error,
    },
    today: {
      day: dayKey(),
      spend: Number(STATE.spend) || 0,
      baselineKnown: !!STATE.baselineKnown,
      baselineAt: Number(STATE.baselineAt) || 0,
      tokens: effTokens,
      tokensSource: effSource,
      proxyTokens: u.tokens,
      hit: u.hit,
      miss: u.miss,
      out: u.out,
      cost: u.cost,
      cum: {
        tok: CUM.tok, cost: CUM.cost, at: CUM.at, day: CUM.day,
      },
      entries: u.entries,
      peakTokens: u.peakTokens,
      offTokens: u.offTokens,
      peakCost: u.peakCost,
      offCost: u.offCost,
      impliedTokens,
      coverage,
      rate60,
      lastUsageAt,
      series: u.series || { tok: new Array(12).fill(0), cost: new Array(12).fill(0) },
      models: u.models || {},
    },
    proxy: { port: CONFIG.proxyPort, url: `http://127.0.0.1:${CONFIG.proxyPort}/v1` },
    lastPollAt,
    nextPollAt,
    game: gameActive ? (gameProc || 'fullscreen') : '',
    version: app.getVersion(),
  };
}

let lastViewSig = '';
let lastCoverage = 0;   // 代理覆盖率，由 buildView 计算
function broadcast() {
  if (!win || win.isDestroyed()) return;
  const v = buildView();
  // 负载去重：内容没变就不发 IPC
  const sig = JSON.stringify([v.balance, v.today, v.pricing.source, v.pricing.models, v.pricing.priceNow, v.cfg.refreshMs, v.cfg.scale, v.cfg.autoLaunch, v.cfg.gameGuard, v.game, v.nextPollAt > 0]);
  if (sig === lastViewSig) return;
  lastViewSig = sig;
  win.webContents.send('view', v);
  refreshTitle();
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
  refreshTitle();
}

function scheduleNextPoll() {
  if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
  pollTimer = setTimeout(() => poll(), Math.max(2000, CONFIG.apiPollMs));
}

/* ------------------------------------------------------------------ *
 * 用量落盘（代理与手动上报共用）
 * ------------------------------------------------------------------ */
function appendUsage(rec) {
  const t = Number(rec.t) || Date.now();
  const ph = phaseNow(t);
  const hit = Number(rec.hit || 0) || 0;
  const miss = Number(rec.miss != null ? rec.miss : rec.in) || 0;
  const out = Number(rec.out || 0) || 0;
  const { cost, price } = Billing.costOf(PRICING, rec.model, ph.peak, hit, miss, out);
  const line = {
    t,
    model: String(rec.model || ''),
    phase: ph.peak ? 'peak' : 'off',
    hit, miss, out,
    in: hit + miss,
    cost: Number(cost.toFixed(6)),
    price: `${price.miss}/${price.out}`,
    status: rec.status || 200,
    ms: rec.ms || 0,
  };
  try {
    fs.mkdirSync(path.dirname(usageFile()), { recursive: true });
    fs.appendFileSync(usageFile(), JSON.stringify(line) + '\n', 'utf8');
    usageCache.key = '';
    broadcast();
  } catch (e) { console.error('usage write:', e.message); }
  return line;
}

/* ------------------------------------------------------------------ *
 * 官方计费代理：客户端把 base_url 指到 http://127.0.0.1:7789/v1
 *   请求原样转发到 api.deepseek.com，从官方响应里取 usage 落盘
 * ------------------------------------------------------------------ */
let proxyServer = null;

function extractUsage(obj) {
  const u = (obj && obj.usage) || (obj && obj.message && obj.message.usage) || null;
  if (!u) return null;
  const hit = Number(u.prompt_cache_hit_tokens ?? u.cache_read_input_tokens ?? 0) || 0;
  const prompt = Number(u.prompt_tokens ?? u.input_tokens ?? 0) || 0;
  const miss = Number(u.prompt_cache_miss_tokens != null ? u.prompt_cache_miss_tokens : Math.max(0, prompt - hit)) || 0;
  const out = Number(u.completion_tokens ?? u.output_tokens ?? 0) || 0;
  if (!prompt && !out) return null;
  return { hit, miss, out };
}

function startProxy() {
  if (proxyServer) { try { proxyServer.close(); } catch {} proxyServer = null; }
  const port = clampNum(CONFIG.proxyPort, 1024, 65535, 7789);
  proxyServer = http.createServer(async (req, res) => {
    const send = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(obj));
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      });
      res.end();
      return;
    }
    if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) {
      send(200, {
        ok: true,
        hint: '把客户端 base_url 指到 http://127.0.0.1:' + port + '/v1',
        proxy: `http://127.0.0.1:${port}/v1`,
        usageFile: usageFile(),
      });
      return;
    }

    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      let raw = Buffer.concat(chunks);
      let payload = null;
      try { payload = raw.length ? JSON.parse(raw.toString('utf8')) : null; } catch {}

      // 流式请求补上 include_usage，确保官方在最后一块吐出 usage
      if (payload && payload.stream === true && !payload.stream_options) {
        payload.stream_options = { include_usage: true };
        raw = Buffer.from(JSON.stringify(payload), 'utf8');
      }

      const headers = {};
      for (const [k, v] of Object.entries(req.headers)) {
        const lk = k.toLowerCase();
        if (['host', 'content-length', 'connection', 'accept-encoding', 'transfer-encoding',
          'expect', 'keep-alive', 'upgrade', 'te', 'trailer', 'proxy-connection'].includes(lk)) continue;
        if (lk.startsWith('sec-') || lk.startsWith('x-forwarded-')) continue;
        headers[k] = v;
      }
      const hasAuth = Object.keys(headers).some((k) => k.toLowerCase() === 'authorization');
      if (!hasAuth && CONFIG.proxyKeyless && CONFIG.apiKey) {
        headers.Authorization = `Bearer ${CONFIG.apiKey}`;
      }

      const started = Date.now();
      let upstream;
      try {
        upstream = await fetch('https://api.deepseek.com' + req.url, {
          method: req.method,
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : raw,
          signal: AbortSignal.timeout(600000),
        });
      } catch (e) {
        const cause = (e && e.cause && (e.cause.message || e.cause.code)) || '';
        console.error('proxy upstream:', e.message, cause);
        send(502, { error: { message: 'proxy upstream failed: ' + e.message + (cause ? ` (${cause})` : ''), type: 'proxy_error' } });
        return;
      }

      const ctype = upstream.headers.get('content-type') || '';
      const isStream = /text\/event-stream/i.test(ctype);

      if (!isStream) {
        const text = await upstream.text();
        let model = (payload && payload.model) || '';
        try {
          const j = JSON.parse(text);
          model = j.model || model;
          const u = extractUsage(j);
          if (u) appendUsage({ t: started, model, hit: u.hit, miss: u.miss, out: u.out, status: upstream.status, ms: Date.now() - started });
        } catch {}
        res.writeHead(upstream.status, {
          'Content-Type': ctype || 'application/json',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(text);
        return;
      }

      // SSE：边转发边扫 usage
      res.writeHead(upstream.status, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      let tail = '';
      let model = (payload && payload.model) || '';
      let recorded = false;
      try {
        for await (const chunk of upstream.body) {
          res.write(chunk);
          const s = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
          tail = (tail + s).slice(-8192);
          if (!recorded) {
            const lines = tail.split('\n');
            for (let i = lines.length - 1; i >= 0; i--) {
              const ln = lines[i].trim();
              if (!ln.startsWith('data:')) continue;
              const body = ln.slice(5).trim();
              if (body === '[DONE]' || !body.startsWith('{')) continue;
              try {
                const j = JSON.parse(body);
                if (j.model) model = j.model;
                const u = extractUsage(j);
                if (u) {
                  appendUsage({ t: started, model, hit: u.hit, miss: u.miss, out: u.out, status: upstream.status, ms: Date.now() - started });
                  recorded = true;
                  break;
                }
              } catch {}
            }
          }
        }
      } catch (e) {
        console.error('proxy stream:', e.message);
      }
      res.end();
    });
  });
  proxyServer.on('error', (e) => console.error('proxy server:', e.message));
  proxyServer.listen(port, '127.0.0.1');
}

/* ------------------------------------------------------------------ *
 * 手动上报口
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
      const inTok = pick(['in', 'input', 'prompt_tokens', 'promptTokens']);
      const outTok = pick(['out', 'output', 'completion_tokens', 'completionTokens']);
      const hitTok = pick(['hit', 'cache', 'cached', 'cache_hit', 'prompt_cache_hit_tokens']);
      const line = appendUsage({
        t: Number(rec.t) || Date.now(),
        model: String(rec.model || u.model || ''),
        hit: hitTok,
        miss: Math.max(0, inTok - hitTok),
        out: outTok,
        status: 200,
      });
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
let quitting = false;
let lastGoodPos = null;

function windowSize(scale) {
  return { width: 320 * scale, height: 190 * scale };
}

/* ---------- 位置：固定预设 + 多屏失效回退 ---------- */
const POS_PRESETS = [
  ['bl', '左下'], ['bc', '下中'], ['br', '右下'],
  ['tl', '左上'], ['tc', '上中'], ['tr', '右上'],
];

function primaryWorkArea() {
  return screen.getPrimaryDisplay().workArea;
}

function positionFor(preset, width, height) {
  const wa = primaryWorkArea();
  const m = 24;
  let x = wa.x + wa.width - width - m;
  let y = wa.y + wa.height - height - m;
  if (preset === 'tl') { x = wa.x + m; y = wa.y + m; }
  else if (preset === 'tc') { x = wa.x + Math.round((wa.width - width) / 2); y = wa.y + m; }
  else if (preset === 'tr') { x = wa.x + wa.width - width - m; y = wa.y + m; }
  else if (preset === 'bl') { x = wa.x + m; y = wa.y + wa.height - height - m; }
  else if (preset === 'bc') { x = wa.x + Math.round((wa.width - width) / 2); y = wa.y + wa.height - height - m; }
  return { x: Math.round(x), y: Math.round(y) };
}

/** 位置是否还落在某个显示器上（多屏拔掉后可能悬空） */
function isOnSomeDisplay(x, y, w, h) {
  return screen.getAllDisplays().some((d) => {
    const b = d.workArea;
    return x + w > b.x && x < b.x + b.width && y + h > b.y && y < b.y + b.height;
  });
}

function applyPosPreset(key) {
  CONFIG.posPreset = key;
  saveConfig();
  if (!win || win.isDestroyed()) return;
  const { width, height } = windowSize(CONFIG.scale);
  const p = positionFor(key, width, height);
  win.setPosition(p.x, p.y);
  CONFIG.windowPos = p;
  saveConfig();
}

/** 显示器变化 / 启动时：把窗口拉回可见区域，默认主屏 */
function ensureVisible(force) {
  if (!win || win.isDestroyed()) return;
  const { width, height } = windowSize(CONFIG.scale);
  const [x, y] = win.getPosition();
  if (force || !isOnSomeDisplay(x, y, width, height)) {
    const p = positionFor(CONFIG.posPreset || 'br', width, height);
    win.setPosition(p.x, p.y);
    CONFIG.windowPos = p;
    saveConfig();
  }
}

function createWindow() {
  const scale = CONFIG.scale;
  const { width, height } = windowSize(scale);
  let pos = CONFIG.windowPos;
  if (CONFIG.posPreset) {
    pos = positionFor(CONFIG.posPreset, width, height);
  } else if (!pos || !Number.isFinite(pos.x)
    || !isOnSomeDisplay(pos.x, pos.y, width, height)) {
    // 上次的位置不在任何显示器上（换屏 / 拔掉外接屏）→ 回到主屏右下
    pos = positionFor('br', width, height);
  }

  win = new BrowserWindow({
    width, height, x: pos.x, y: pos.y,
    useContentSize: true,
    frame: false,
    // 画布铺满整个矩形，不需要 alpha 层；不透明窗口在前后景切换时不会闪
    transparent: process.env.DS_OPAQUE === '0',
    backgroundColor: '#0A0620',
    hasShadow: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,          // 不在任务栏主区域出现按钮，只留通知区图标
    alwaysOnTop: !!CONFIG.alwaysOnTop,
    title: '深潜计量局',
    icon: appIcon(64),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  if (CONFIG.alwaysOnTop) win.setAlwaysOnTop(true, 'floating');
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // 前后景切换 / 从通知区唤回时强制重绘一帧，避免出现空白
  const nudge = () => {
    if (win && !win.isDestroyed()) win.webContents.send('redraw');
  };
  win.on('focus', nudge);
  win.on('blur', nudge);
  win.on('show', nudge);
  win.on('restore', nudge);
  win.on('moved', () => {
    const [x, y] = win.getPosition();
    CONFIG.windowPos = { x, y };
    CONFIG.posPreset = null;      // 手动拖动后不再受固定位置约束
    lastGoodPos = { x, y };
    saveConfig();
  });
  // 拖边角缩放 → 吸附到整数倍
  win.on('resize', () => { if (!internalResize) scheduleSnap(); });
  win.on('closed', () => { win = null; });
  // 关闭按钮 / Alt+F4 → 收进通知区（托盘图标双击恢复），退出走菜单
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });

  if (SHOT) {
    win.webContents.on('did-finish-load', () => {
      if (process.argv.includes('--settings')) {
        setTimeout(() => openSettingsWindow(), 600);
      } else {
        // --fx=coins|million|shift|sweep：截图时把特效定格在播放中途
        const fxArg = process.argv.find((a) => a.startsWith('--fx='));
        if (fxArg) {
          const type = fxArg.split('=')[1];
          setTimeout(() => win.webContents.send('fx', type), 900);
        }
        setTimeout(async () => {
          try {
            const img = await win.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, 'shot.png'), img.toPNG());
            console.log('SHOT_SAVED');
          } catch (e) { console.error('shot failed', e); }
          app.quit();
        }, fxArg ? 1250 : 1500);
      }
    });
  }
}

let internalResize = false;
let snapTimer = null;

/** 按整数倍重设窗口大小（缩放时保持左上角） */
function applyScale(scale, opts = {}) {
  CONFIG.scale = clampNum(scale, 1, 4, 2);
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
}

function scheduleSnap() {
  if (snapTimer) clearTimeout(snapTimer);
  snapTimer = setTimeout(() => {
    if (!win || win.isDestroyed()) return;
    const [w] = win.getSize();
    const s = clampNum(Math.round(w / 320), 1, 4, CONFIG.scale);
    if (s !== CONFIG.scale) applyScale(s);
    else if (w !== 320 * s) applyScale(s);   // 归位到精确整数尺寸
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
function appIcon(size = 32) {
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

/** 任务栏悬停提示：把状态写进窗口标题（没有托盘图标了） */
function refreshTitle() {
  if (!win || win.isDestroyed()) return;
  const cur = BALANCE.ok ? `${BALANCE.currency === 'CNY' ? '¥' : '$'}${BALANCE.total.toFixed(2)}` : '未同步';
  const t = readUsageToday();
  const tail = t.entries ? ` · 今日 ${t.tokens} tok` : '';
  const guard = gameActive ? ' · 游戏全屏' : '';
  const spent = `¥${Number(STATE.spend || 0).toFixed(4)}${STATE.baselineKnown ? '' : '(部分)'}`;
  win.setTitle(`深潜计量局 v${app.getVersion()} · ${phaseText()} · ${priceText()} · 余额 ${cur} · 今日开销 ${spent}${tail} · 代理覆盖 ${Math.round(lastCoverage * 100)}%`);
  refreshTrayTip();
}

/** 右键菜单：既可从通知区图标弹出，也可在小部件上右键弹出 */
function buildAppMenu() {
  return Menu.buildFromTemplate([
    { label: `余额：${BALANCE.ok ? (BALANCE.currency === 'CNY' ? '¥' : '$') + BALANCE.total.toFixed(2) : '未同步'}`, enabled: false },
    { label: `时段：${phaseText()}`, enabled: false },
    { label: `单价：${priceText()}`, enabled: false },
    { type: 'separator' },
    { label: '隐藏窗口（托盘图标双击恢复）', click: () => hideWidget() },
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
      label: '固定位置',
      submenu: [
        ...POS_PRESETS.map(([k, name]) => ({
          label: name,
          type: 'radio',
          checked: CONFIG.posPreset === k,
          click: () => applyPosPreset(k),
        })),
        { type: 'separator' },
        { label: '回到主屏右下', click: () => applyPosPreset('br') },
      ],
    },
    {
      label: '像素放大',
      submenu: [1, 2, 3, 4].map((s) => ({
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
    { label: '同步官方价格', click: () => { syncPricing(true).then(() => syncHolidays(true)).then(() => broadcast()); } },
    { label: '检查更新…', click: () => checkUpdates(false) },
    { label: '打开数据目录', click: () => shell.openPath(app.getPath('userData')) },
    { label: '重新加载界面', click: () => win && win.webContents.reload() },
    { type: 'separator' },
    { label: `v${app.getVersion()}`, enabled: false },
    { label: '退出', click: () => app.quit() },
  ]);
}

/** 关闭按钮：收进通知区（双击托盘图标恢复） */
function hideWidget() {
  if (!win || win.isDestroyed()) return;
  win.hide();
  // 首次收起时提示一次去哪里找回
  if (tray && !CONFIG.hideHintShown) {
    CONFIG.hideHintShown = true;
    saveConfig();
    try {
      tray.displayBalloon({
        title: '已收进通知区',
        content: '双击通知区里的「深潜计量局」图标可再次显示；若图标被折叠，请点任务栏的 ^ 展开，\n或在「任务栏设置 → 其他系统托盘图标」中把它固定出来。',
      });
    } catch {}
  }
}

/** 通知区图标：双击恢复窗口，右键应用菜单 */
function createTray() {
  if (tray) return;
  tray = new Tray(appIcon(16));
  tray.setToolTip('深潜计量局');
  tray.on('double-click', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  tray.on('right-click', () => openAppMenu());
  tray.on('click', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isVisible() && !win.isMinimized()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  refreshTrayTip();
}

function refreshTrayTip() {
  if (!tray) return;
  const cur = BALANCE.ok ? `${BALANCE.currency === 'CNY' ? '¥' : '$'}${BALANCE.total.toFixed(2)}` : '未同步';
  const t = readUsageToday();
  const spendTxt = `¥${Number(STATE.spend || 0).toFixed(4)}${STATE.baselineKnown ? '' : '(部分)'}`;
  const tok = t.entries ? ` · 今日 ${t.tokens} tok` : '';
  tray.setToolTip(`深潜计量局 · ${phaseText()} · 余额 ${cur} · 今日开销 ${spendTxt}${tok}`);
}

function openAppMenu() {
  if (tray) tray.popUpContextMenu(buildAppMenu());
  else if (win && !win.isDestroyed()) buildAppMenu().popup({ window: win });
}


function setRefreshMs(ms) {
  CONFIG.refreshMs = clampNum(ms, 250, 60000, 1000);
  saveConfig();
  broadcast();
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
      // 收进任务栏而不是 hide()：没有托盘图标了，隐藏会找不回来
      if (on) win.minimize(); else win.restore();
    } else if (CONFIG.gameGuard === 'topmost') {
      win.setAlwaysOnTop(on ? false : !!CONFIG.alwaysOnTop, 'floating');
    }
  }
  broadcast();
  refreshTitle();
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

function phaseText() {
  try {
    const p = phaseNow();
    return `${p.peak ? '梁文峰 · 峰时' : '梁文谷 · 谷时'} 剩 ${Billing.fmtCountdown(p.remainSec)}`;
  } catch { return '--'; }
}

/** 菜单/提示里的当前官方单价 */
function priceText() {
  try {
    const p = phaseNow();
    const models = PRICING.models || {};
    const key = Billing.resolveModelKey(models, 'deepseek-flash');
    if (!key) return '--';
    const pr = Billing.priceFor(PRICING, key, p.peak);
    const cur = PRICING.currency === 'USD' ? '$' : '¥';
    return `${cur}${pr.miss}/${pr.out} 每百万（${p.peak ? '峰' : '谷'}·${key}）`;
  } catch { return '--'; }
}

function setGameGuard(mode) {
  CONFIG.gameGuard = ['off', 'topmost', 'hide'].includes(mode) ? mode : 'topmost';
  saveConfig();
  if (CONFIG.gameGuard === 'off' && gameActive) setGameActive(false, '');
  startGameGuard();
  broadcast();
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
  if ('scale' in patch) CONFIG.scale = Math.round(clampNum(patch.scale, 1, 4, 2));
  if ('alwaysOnTop' in patch) { CONFIG.alwaysOnTop = !!patch.alwaysOnTop; if (win) win.setAlwaysOnTop(CONFIG.alwaysOnTop, 'floating'); }
  if ('usagePort' in patch) CONFIG.usagePort = clampNum(patch.usagePort, 1024, 65535, 7788);
  if ('proxyPort' in patch) CONFIG.proxyPort = clampNum(patch.proxyPort, 1024, 65535, 7789);
  if ('proxyKeyless' in patch) CONFIG.proxyKeyless = !!patch.proxyKeyless;
  if ('syncPricingHours' in patch) CONFIG.syncPricingHours = clampNum(patch.syncPricingHours, 1, 168, 12);
  if ('usageLogPath' in patch) CONFIG.usageLogPath = String(patch.usageLogPath || '');
  if ('autoLaunch' in patch) applyAutoLaunch(!!patch.autoLaunch);
  if ('checkUpdateOnStart' in patch) CONFIG.checkUpdateOnStart = !!patch.checkUpdateOnStart;
  if ('fx' in patch) CONFIG.fx = !!patch.fx;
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
  startUsageServer();
  startProxy();
  poll();
  return true;
});
ipcMain.handle('usage:cumGet', () => ({ day: dayKey(), cum: CUM }));
ipcMain.handle('usage:cumSet', (e, tokens, cost) => setCumulative(tokens, cost));
ipcMain.handle('pricing:sync', async () => {
  await syncPricing(true);
  await syncHolidays(true);
  broadcast();
  return { ok: !syncState.error, error: syncState.error, pricingAt: syncState.pricingAt, holidaysAt: syncState.holidaysAt };
});

/* ---- 一键把客户端指向本地代理（用户级环境变量） ---- */
const PROXY_ENV_KEYS = ['OPENAI_BASE_URL', 'OPENAI_API_BASE', 'ANTHROPIC_BASE_URL', 'DEEPSEEK_BASE_URL'];

function proxyUrl() {
  return `http://127.0.0.1:${CONFIG.proxyPort}/v1`;
}

function readProxyEnv() {
  const out = {};
  for (const k of PROXY_ENV_KEYS) {
    let v = process.env[k] || '';
    if (!v) {
      try {
        const r = require('node:child_process').execSync(`reg query HKCU\\Environment /v ${k}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
        const m = r.match(/REG_\w+\s+(.+)/);
        if (m) v = m[1].trim();
      } catch {}
    }
    out[k] = v;
  }
  return out;
}

function setProxyEnv(on) {
  const url = proxyUrl();
  const results = [];
  for (const k of PROXY_ENV_KEYS) {
    try {
      if (on) {
        process.env[k] = url;
        require('node:child_process').execFileSync('setx', [k, url], { stdio: 'ignore' });
      } else {
        delete process.env[k];
        require('node:child_process').execFileSync('reg', ['delete', 'HKCU\\Environment', '/v', k, '/f'], { stdio: 'ignore' });
      }
      results.push({ key: k, ok: true });
    } catch (e) {
      results.push({ key: k, ok: false, error: String(e.message || e) });
    }
  }
  return { url, results };
}
ipcMain.handle('app:quit', () => app.quit());
ipcMain.handle('app:openDataDir', () => shell.openPath(app.getPath('userData')));
ipcMain.handle('cfg:get', () => ({ ...CONFIG, pub: publicConfig() }));
ipcMain.handle('update:check', () => { checkUpdates(false); return true; });
ipcMain.handle('proxy:envGet', () => ({ url: proxyUrl(), env: readProxyEnv() }));
ipcMain.handle('proxy:envSet', (e, on) => setProxyEnv(!!on));
ipcMain.handle('app:menu', () => { openAppMenu(); return true; });
ipcMain.handle('app:hide', () => { hideWidget(); return true; });
ipcMain.handle('app:minimize', () => { hideWidget(); return true; });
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
    title: '设置 · 深潜计量局',
    icon: appIcon(64),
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
    loadPricingState();
    loadCum();
    if (DEMO) injectDemo();
    createWindow();
    startUsageServer();
    startProxy();
    syncAutoLaunchFromSystem();
    startGameGuard();
    setupUpdater();
    poll();
    scheduleMidnightSnapshot();
    syncPricing(false).then(() => syncHolidays(false)).then(() => { broadcast(); refreshTitle(); });
    if (RELOAD_ARG) win.webContents.on('did-finish-load', () => win.webContents.reload());
    // 小部件上右键 = 应用菜单（已无托盘图标）
    if (win) win.webContents.on('context-menu', () => openAppMenu());
    createTray();
    // 显示器变化：拔掉外接屏 / 改缩放后，把窗口拉回可见区域
    const onDisplayChange = () => setTimeout(() => ensureVisible(false), 400);
    screen.on('display-removed', onDisplayChange);
    screen.on('display-added', onDisplayChange);
    screen.on('display-metrics-changed', onDisplayChange);
    // 休眠/唤醒：停/起重绘，避免后台空转
    powerMonitor.on('suspend', () => { if (win) win.webContents.send('cfg', publicConfig()); });
    powerMonitor.on('resume', () => { poll(); });
  });
  app.on('window-all-closed', () => { if (quitting) app.quit(); });
  app.on('before-quit', () => {
    quitting = true;
    if (pollTimer) clearTimeout(pollTimer);
    stopGameGuard();
    if (usageServer) { try { usageServer.close(); } catch {} }
    if (proxyServer) { try { proxyServer.close(); } catch {} }
    if (win && !win.isDestroyed()) {
      const [x, y] = win.getPosition();
      CONFIG.windowPos = { x, y };
      saveConfig();
    }
  });
}

function injectDemo() {
  BALANCE = { ok: true, error: '', currency: 'CNY', total: 321.47, granted: 0, toppedUp: 321.47, at: Date.now() };
  STATE = { day: dayKey(), spend: 4.286, lastBalance: 321.47, lastAt: Date.now(), baselineKnown: true, baselineAt: Billing.dayRange(Date.now())[0], currency: 'CNY' };
  if (process.argv.includes('--valley')) PRICING.windows = [[0, 1]];   // 演示：把头一小时设成高峰，其余全为谷时
  lastPollAt = Date.now() - 4200;
  nextPollAt = lastPollAt + CONFIG.apiPollMs;
  const demoFile = path.join(app.getPath('userData'), 'usage-demo.jsonl');
  const t = Date.now();
  const rows = [];
  for (let i = 0; i < 6; i++) rows.push({ t: t - i * 600000, in: 210000 + i * 9000, out: 96000 + i * 4000, model: 'deepseek-chat' });
  try { fs.writeFileSync(demoFile, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8'); } catch {}
  CONFIG.usageLogPath = demoFile;
}
