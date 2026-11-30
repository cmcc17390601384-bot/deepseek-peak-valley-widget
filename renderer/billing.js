'use strict';
/**
 * 官方计费规则（渲染层与主进程共用）
 *
 * 价格来源：https://api-docs.deepseek.com/zh-cn/quick_start/pricing
 * 规则来源：同上「(2) 空闲时段价格为高峰时段价格的一半。北京时间周一至周五（不含中国法定节假日）
 *          9:00 - 12:00、14:00 - 18:00 为高峰时段；其余时段，包括周末及中国法定节假日全天均为空闲时段。」
 */
(function (root, factory) {
  const m = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = m;
  if (typeof window !== 'undefined') window.Billing = m;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const BJT_OFFSET_MS = 8 * 3600 * 1000;
  const pad = (n) => String(n).padStart(2, '0');

  /** 页面取不到时的内置兜底（2026-11 官方页快照，元 / 百万 token） */
  const FALLBACK_PRICING = {
    source: 'builtin',
    fetchedAt: 0,
    currency: 'CNY',
    windows: [[9, 12], [14, 18]],
    peakDays: '周一至周五（不含中国法定节假日）',
    models: {
      'deepseek-flash': {
        peak: { hit: 0.04, miss: 2, out: 8 },
        off: { hit: 0.02, miss: 1, out: 4 },
      },
      'deepseek-v4-pro': {
        peak: { hit: 0.3, miss: 9, out: 27 },
        off: { hit: 0.15, miss: 4.5, out: 13.5 },
      },
    },
  };

  /** 任意毫秒 → 北京时间字段 */
  function bjt(ms) {
    const d = new Date(ms + BJT_OFFSET_MS);
    const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, da = d.getUTCDate();
    return {
      y, mo, da,
      dow: d.getUTCDay(),
      sec: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds() + d.getUTCMilliseconds() / 1000,
      dateKey: `${y}-${pad(mo)}-${pad(da)}`,
      mmdd: `${pad(mo)}-${pad(da)}`,
    };
  }

  /** 节假日表：{ '2026': { rest:['01-01',...], makeup:['01-04',...] } } */
  function isWorkday(t, holidays) {
    const y = holidays && holidays[String(t.y)];
    if (y) {
      if (Array.isArray(y.makeup) && y.makeup.includes(t.mmdd)) return true;
      if (Array.isArray(y.rest) && y.rest.includes(t.mmdd)) return false;
    }
    return t.dow >= 1 && t.dow <= 5;
  }

  function peakAt(windows, holidays, t, sec) {
    if (!isWorkday(t, holidays)) return false;
    for (const [a, b] of windows) {
      if (sec >= a * 3600 && sec < b * 3600) return true;
    }
    return false;
  }

  function dayStartMs(ms) {
    const t = bjt(ms);
    return ms - (t.sec * 1000);
  }

  /** 北京时间某天的 [起, 止) 毫秒 */
  function dayRange(ms) {
    const d = new Date(ms + BJT_OFFSET_MS);
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - BJT_OFFSET_MS;
    return [start, start + 86400000];
  }

  /** 北京时间日期键 YYYY-MM-DD */
  function dateKey(ms) {
    return bjt(ms === undefined ? Date.now() : ms).dateKey;
  }

  function boundaries(windows) {
    const out = [0];
    for (const [a, b] of windows) out.push(a * 3600, b * 3600);
    return out.sort((x, y) => x - y);
  }

  function stateAt(windows, holidays, ms) {
    const t = bjt(ms);
    return peakAt(windows, holidays, t, t.sec);
  }

  /**
   * 计算当前处于峰/谷、距下次切换多久、本段多长
   * @returns {{peak:boolean, remainSec:number, nextBoundarySec:number, prevBoundarySec:number, segFrac:number, workday:boolean}}
   */
  function phase(pricing, holidays, ms) {
    const now = ms || Date.now();
    const windows = (pricing && pricing.windows) || FALLBACK_PRICING.windows;
    const base = dayStartMs(now);
    const bounds = boundaries(windows);
    const cur = stateAt(windows, holidays, now);

    let nextMs = null, prevMs = null;
    for (let off = -1; off <= 3 && nextMs === null; off++) {
      for (const b of bounds) {
        const cand = base + off * 86400000 + b * 1000;
        if (cand <= now + 500) continue;
        if (stateAt(windows, holidays, cand + 1000) !== cur) { nextMs = cand; break; }
      }
    }
    for (let off = 0; off >= -3 && prevMs === null; off--) {
      for (let i = bounds.length - 1; i >= 0; i--) {
        const cand = base + off * 86400000 + bounds[i] * 1000;
        if (cand >= now - 500) continue;
        if (stateAt(windows, holidays, cand - 1000) !== cur) { prevMs = cand; break; }
      }
    }
    if (nextMs === null) nextMs = now + 86400000;
    if (prevMs === null) prevMs = nextMs - 86400000;

    const tNow = bjt(now);
    return {
      peak: cur,
      workday: isWorkday(tNow, holidays),
      remainSec: Math.max(0, (nextMs - now) / 1000),
      nextBoundarySec: ((bjt(nextMs).sec) % 86400),
      prevBoundarySec: ((bjt(prevMs).sec) % 86400),
      nextAt: nextMs,
      segFrac: Math.min(1, Math.max(0, (now - prevMs) / Math.max(1, nextMs - prevMs))),
    };
  }

  /** 模型名归一：flash / pro，找不到就退回第一个 */
  function resolveModelKey(models, model) {
    const keys = Object.keys(models || {});
    if (!keys.length) return null;
    const m = String(model || '').toLowerCase();
    if (models[m]) return m;
    for (const k of keys) if (m && (m.includes(k) || k.includes(m))) return k;
    if (/pro/.test(m)) {
      const k = keys.find((x) => /pro/.test(x));
      if (k) return k;
    }
    if (/flash|chat|reasoner|lite/.test(m)) {
      const k = keys.find((x) => /flash|chat|reasoner|lite/.test(x));
      if (k) return k;
    }
    return keys[0];
  }

  function priceFor(pricing, model, isPeak) {
    const models = (pricing && pricing.models) || FALLBACK_PRICING.models;
    const key = resolveModelKey(models, model);
    if (!key) return { key: null, hit: 0, miss: 0, out: 0 };
    const row = models[key][isPeak ? 'peak' : 'off'];
    return { key, hit: row.hit, miss: row.miss, out: row.out };
  }

  /** 一次调用的费用（元），按官方分项价格精确计算 */
  function costOf(pricing, model, isPeak, hit, miss, out) {
    const p = priceFor(pricing, model, isPeak);
    const c = ((hit || 0) * p.hit + (miss || 0) * p.miss + (out || 0) * p.out) / 1e6;
    return { cost: c, price: p };
  }

  function fmtCountdown(totalSec) {
    let s = Math.max(0, Math.floor(totalSec));
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  function fmtClock(sec) {
    const s = ((Math.round(sec) % 86400) + 86400) % 86400;
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}`;
  }

  return {
    FALLBACK_PRICING,
    bjt, phase, isWorkday, priceFor, costOf, resolveModelKey,
    dayRange, dateKey, dayStartMs,
    fmtCountdown, fmtClock,
  };
});
