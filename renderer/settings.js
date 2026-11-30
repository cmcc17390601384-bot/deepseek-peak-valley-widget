'use strict';
(function () {
  const $ = (id) => document.getElementById(id);

  async function load() {
    const cfg = await window.DS.getConfig();
    const pub = cfg.pub || {};
    $('apiKey').value = cfg.apiKey || '';
    $('refreshMs').value = cfg.refreshMs || 1000;
    $('apiPollMs').value = cfg.apiPollMs || 30000;
    $('scale').value = String(cfg.scale || 2);
    $('gameGuard').value = cfg.gameGuard || 'topmost';
    $('autoLaunch').checked = !!cfg.autoLaunch;
    $('alwaysOnTop').checked = cfg.alwaysOnTop !== false;
    $('checkUpdateOnStart').checked = cfg.checkUpdateOnStart !== false;
    $('usagePort').value = cfg.usagePort || 7788;
    $('usageLogPath').value = cfg.usageLogPath || '';
    $('priceIn').value = (cfg.price && cfg.price.in) ?? 2;
    $('priceOut').value = (cfg.price && cfg.price.out) ?? 8;
    $('priceCache').value = (cfg.price && cfg.price.cacheHit) ?? 0.5;
    $('priceFactor').value = (cfg.price && cfg.price.offPeakFactor) ?? 0.5;
    $('offPeak').value = (cfg.offPeak || []).map((w) => `${w[0]}-${w[1]}`).join('\n');
    $('pPort').textContent = String(cfg.usagePort || 7788);
    $('usageFile').textContent = pub.usageFilePath || '';
    $('dataDir').textContent = pub.dataDir || '';
    $('ver').textContent = pub.packaged ? `v${pub.version}` : `v${pub.version} · dev`;
  }

  async function save() {
    const offPeak = $('offPeak').value.split(/\n+/).map((l) => l.trim()).filter(Boolean)
      .map((l) => l.split(/[-~—]/).map((s) => s.trim()))
      .filter((a) => a.length === 2);
    await window.DS.setConfig({
      apiKey: $('apiKey').value,
      refreshMs: Number($('refreshMs').value) || 1000,
      apiPollMs: Number($('apiPollMs').value) || 30000,
      scale: Number($('scale').value) || 2,
      gameGuard: $('gameGuard').value,
      autoLaunch: $('autoLaunch').checked,
      alwaysOnTop: $('alwaysOnTop').checked,
      checkUpdateOnStart: $('checkUpdateOnStart').checked,
      usagePort: Number($('usagePort').value) || 7788,
      usageLogPath: $('usageLogPath').value,
      offPeak,
      price: {
        in: Number($('priceIn').value),
        out: Number($('priceOut').value),
        cacheHit: Number($('priceCache').value),
        offPeakFactor: Number($('priceFactor').value),
      },
    });
    window.DS.closeSettings();
  }

  window.addEventListener('DOMContentLoaded', () => {
    load();
    $('btnSave').addEventListener('click', save);
    $('btnCancel').addEventListener('click', () => window.DS.closeSettings());
    $('btnClose').addEventListener('click', () => window.DS.closeSettings());
    $('btnData').addEventListener('click', () => window.DS.openDataDir());
    $('btnRefresh').addEventListener('click', () => window.DS.refresh());
    $('btnUpdate').addEventListener('click', () => window.DS.checkUpdates());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') window.DS.closeSettings();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
    });
  });
})();
