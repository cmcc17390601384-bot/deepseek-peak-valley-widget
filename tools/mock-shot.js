'use strict';
/* 截图小工具：把一个 HTML 页面按指定尺寸渲染成 PNG
 * 用法：electron tools/mock-shot.js <html路径> <输出png> [宽] [高] [缩放]
 */
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const [htmlArg, outArg, wArg, hArg, zArg] = process.argv.slice(2);
const W = Number(wArg) || 640;
const H = Number(hArg) || 356;
const Z = Number(zArg) || 1;

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: W,
    height: H,
    show: false,
    frame: false,
    backgroundColor: '#0b0c1a',
    webPreferences: { offscreen: false, zoomFactor: Z },
  });
  await win.loadFile(path.resolve(htmlArg));
  await new Promise((r) => setTimeout(r, 700));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.resolve(outArg), img.toPNG());
  console.log('saved', outArg, img.getSize());
  app.quit();
});
