'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('DS', {
  boot: () => ipcRenderer.invoke('app:boot'),
  refresh: () => ipcRenderer.invoke('app:refresh'),
  setConfig: (patch) => ipcRenderer.invoke('cfg:set', patch),
  getConfig: () => ipcRenderer.invoke('cfg:get'),
  checkUpdates: () => ipcRenderer.invoke('update:check'),
  syncPricing: () => ipcRenderer.invoke('pricing:sync'),
  cumGet: () => ipcRenderer.invoke('usage:cumGet'),
  cumSet: (tok, cost) => ipcRenderer.invoke('usage:cumSet', tok, cost),
  proxyEnvGet: () => ipcRenderer.invoke('proxy:envGet'),
  proxyEnvSet: (on) => ipcRenderer.invoke('proxy:envSet', on),
  minimize: () => ipcRenderer.invoke('app:hide'),
  hide: () => ipcRenderer.invoke('app:hide'),
  menu: () => ipcRenderer.invoke('app:menu'),
  openSettings: () => ipcRenderer.invoke('settings:open'),
  closeSettings: () => ipcRenderer.invoke('settings:close'),
  quit: () => ipcRenderer.invoke('app:quit'),
  openDataDir: () => ipcRenderer.invoke('app:openDataDir'),
  onView: (cb) => ipcRenderer.on('view', (_e, v) => cb(v)),
  onCfg: (cb) => ipcRenderer.on('cfg', (_e, v) => cb(v)),
  onOpenSettings: (cb) => ipcRenderer.on('open-settings', () => cb()),
  onRedraw: (cb) => ipcRenderer.on('redraw', () => cb()),
  onFx: (cb) => ipcRenderer.on('fx', (_e, type) => cb(type)),
});
