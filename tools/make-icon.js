'use strict';
/**
 * 生成 build/icon.ico + build/icon.png（16bit 像素鲸鱼标，256×256）
 * 纯手工 PNG/ICO 编码，零依赖。
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const Art = require('../renderer/art.js');

const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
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
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
}

/* 32×32 底图 */
const S = 32;
const grid = new Array(S * S).fill(null);
const put = (x, y, c) => { if (x >= 0 && y >= 0 && x < S && y < S) grid[y * S + x] = c; };

const NAVY = '#1D2B53';
const DEEP = '#0B1024';
const SILVER = '#C2C3C7';
const PLUM = '#7E2553';

for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) put(x, y, NAVY);
// 外框
for (let i = 0; i < S; i++) {
  put(i, 0, DEEP); put(i, S - 1, DEEP);
  put(0, i, DEEP); put(S - 1, i, DEEP);
  put(i, 1, SILVER); put(1, i, SILVER);
  put(i, S - 2, PLUM); put(S - 2, i, PLUM);
}
// 鲸鱼居中
const whale = Art.WHALE;
const gw = whale[0].length, gh = whale.length;
const ox = Math.floor((S - gw) / 2), oy = Math.floor((S - gh) / 2) + 1;
for (let y = 0; y < gh; y++) {
  for (let x = 0; x < gw; x++) {
    const ch = whale[y][x];
    if (ch === '.' || ch === ' ') continue;
    const c = Art.PAL[ch];
    if (c) put(ox + x, oy + y, c);
  }
}

/* 8 倍最近邻放大 → 256×256 */
const K = 8;
const outW = S * K, outH = S * K;
const rgba = Buffer.alloc(outW * outH * 4);
for (let y = 0; y < outH; y++) {
  for (let x = 0; x < outW; x++) {
    const c = grid[Math.floor(y / K) * S + Math.floor(x / K)] || NAVY;
    const [r, g, b, a] = hexToRgb(c);
    const i = (y * outW + x) * 4;
    rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = a;
  }
}

const png = encodePng(outW, outH, rgba);

/* ICO（PNG 内嵌，Vista+） */
const ico = Buffer.alloc(6 + 16);
ico.writeUInt16LE(0, 0);
ico.writeUInt16LE(1, 2);
ico.writeUInt16LE(1, 4);
ico[6] = 0;           // 256
ico[7] = 0;           // 256
ico[8] = 0;
ico[9] = 0;
ico.writeUInt16LE(1, 10);
ico.writeUInt16LE(32, 12);
ico.writeUInt32LE(png.length, 14);
ico.writeUInt32LE(22, 18);

const buildDir = path.join(__dirname, '..', 'build');
fs.mkdirSync(buildDir, { recursive: true });
fs.writeFileSync(path.join(buildDir, 'icon.ico'), Buffer.concat([ico, png]));
fs.writeFileSync(path.join(buildDir, 'icon.png'), png);
console.log('icon.ico / icon.png ->', buildDir, `(${png.length} bytes png)`);
