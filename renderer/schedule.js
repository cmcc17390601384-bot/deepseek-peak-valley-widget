'use strict';
/** 峰谷时段计算（本地时间，跨午夜窗口安全） */
(function (global) {
  function toMin(s) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim());
    if (!m) return null;
    const h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }

  function ranges(windows) {
    const out = [];
    (Array.isArray(windows) ? windows : []).forEach((w) => {
      if (!Array.isArray(w)) return;
      const a = toMin(w[0]), b = toMin(w[1]);
      if (a == null || b == null || a === b) return;
      out.push([a, b]);
    });
    return out;
  }

  function isOffAt(rs, sec) {
    const min = sec / 60;
    for (const [a, b] of rs) {
      if (a < b) { if (min >= a && min < b) return true; }
      else if (min >= a || min < b) return true; // 跨午夜
    }
    return false;
  }

  /** 返回 {off, remainSec, segStartSec, nextBoundarySec} */
  function phase(windows, date) {
    const d = date || new Date();
    const rs = ranges(windows);
    const nowSec = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
    if (!rs.length) return { off: false, remainSec: 86400, nextBoundarySec: 86400, nowSec, off_defined: false };
    const off = isOffAt(rs, nowSec);
    const bounds = [];
    rs.forEach(([a, b]) => { bounds.push(a * 60, b * 60); });
    bounds.sort((x, y) => x - y);
    let next = null, prev = null;
    for (const b of bounds) {
      if (b > nowSec) { next = b; break; }
      prev = b;
    }
    if (next == null) next = bounds[0] + 86400;
    if (prev == null) prev = bounds[bounds.length - 1] - 86400;
    return { off, remainSec: Math.max(0, next - nowSec), nextBoundarySec: next, prevBoundarySec: prev, nowSec, off_defined: true };
  }

  function fmtCountdown(totalSec) {
    let s = Math.max(0, Math.floor(totalSec));
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    const p = (n) => String(n).padStart(2, '0');
    return `${p(h)}:${p(m)}:${p(s)}`;
  }

  /** 把 24h 秒数格式化成 HH:MM */
  function fmtClock(sec) {
    const s = ((Math.round(sec) % 86400) + 86400) % 86400;
    const p = (n) => String(n).padStart(2, '0');
    return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}`;
  }

  global.Schedule = { phase, fmtCountdown, fmtClock, toMin, ranges };
})(window);
