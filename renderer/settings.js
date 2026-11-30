'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  function renderPrices(pricing, holidaysYears) {
    const t = $('priceTable');
    if (!pricing || !pricing.models || !Object.keys(pricing.models).length) {
      t.textContent = '暂无价格数据';
      return;
    }
    const cur = pricing.currency === 'USD' ? '$' : '¥';
    const unit = pricing.currency === 'USD' ? 'USD / 1M tokens' : '元 / 百万 tokens';
    const win = (pricing.windows || []).map(([a, b]) => `${a}:00-${b}:00`).join('、');
    let html = '<table class="px">';
    html += `<tr><th>模型</th><th>缓存命中</th><th>输入(未命中)</th><th>输出</th></tr>`;
    for (const [model, row] of Object.entries(pricing.models)) {
      html += `<tr><td rowspan="2">${esc(model)}</td>`
        + `<td class="off">${cur}${row.off.hit}</td><td class="off">${cur}${row.off.miss}</td><td class="off">${cur}${row.off.out}</td></tr>`
        + `<tr><td class="peak">${cur}${row.peak.hit}</td><td class="peak">${cur}${row.peak.miss}</td><td class="peak">${cur}${row.peak.out}</td></tr>`;
    }
    html += '</table>';
    html += `<div class="line dim">高峰：北京时间 周一至周五（不含法定节假日）${win}；
      其余（含周末、节假日全天）为空闲时段，价格减半。</div>`;
    html += `<div class="line dim">单位：${unit} · 节假日表覆盖 ${holidaysYears} 年</div>`;
    t.innerHTML = html;
  }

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
    $('fx').checked = cfg.fx !== false;
    $('checkUpdateOnStart').checked = cfg.checkUpdateOnStart !== false;
    $('usagePort').value = cfg.usagePort || 7788;
    $('proxyPort').value = cfg.proxyPort || 7789;
    $('proxyKeyless').checked = cfg.proxyKeyless !== false;
    $('syncPricingHours').value = cfg.syncPricingHours || 12;
    $('usageLogPath').value = cfg.usageLogPath || '';
    $('pPort').textContent = String(cfg.usagePort || 7788);
    $('proxyUrl').textContent = `http://127.0.0.1:${cfg.proxyPort || 7789}/v1`;
    $('usageFile').textContent = pub.usageFilePath || '';
    $('dataDir').textContent = pub.dataDir || '';
    $('ver').textContent = pub.packaged ? `v${pub.version}` : `v${pub.version} · dev`;
    await showPrices();
  }

  async function showPrices() {
    const cfg = await window.DS.getConfig();
    const fresh = await window.DS.boot();
    const v = fresh && fresh.view;
    if (!v) return;
    renderPrices(v.pricing, v.pricing.holidaysYears || 0);
    const src = v.pricing.source === 'official'
      ? `· 官方页同步于 ${new Date(v.pricing.fetchedAt).toLocaleString()}`
      : '· 内置快照（未同步到官方页）';
    $('priceSrc').textContent = src;
    $('syncHint').textContent = v.pricing.error ? `上次同步失败：${v.pricing.error}` : '';

    try {
      const pe = await window.DS.proxyEnvGet();
      const set = Object.entries(pe.env || {}).filter(([, val]) => val);
      envLine.innerHTML = set.length
        ? '环境变量已指向代理：<code>' + set.map(([k]) => k).join(', ') + '</code>（新开的终端生效）'
        : '环境变量未设置。一键设置后，新开的终端里 <code>OPENAI_BASE_URL</code> 等会指向本地代理，调用才会被统计。';
    } catch {}
    // 官方抄录值
    try {
      const cu = await window.DS.cumGet();
      const c = cu.cum || {};
      if (c.day === cu.day && c.tok != null) {
        $('cumTok').value = c.tok;
        if (c.cost != null) $('cumCost').value = c.cost;
        $('cumLine').innerHTML = '已录入：今日 <code>' + Number(c.tok).toLocaleString('en-US') + '</code> tok'
          + (c.cost != null ? ' · ¥' + Number(c.cost).toFixed(4) : '')
          + '（' + new Date(c.at).toLocaleString() + '）';
      } else {
        $('cumLine').textContent = '尚未录入官方今日用量，界面显示的是代理统计值。';
      }
    } catch {}
    const t = v.today || {};
    const pctRaw = (t.coverage || 0) * 100;
    const pct = pctRaw > 0 && pctRaw < 1 ? pctRaw.toFixed(2) : String(Math.round(pctRaw));
    const implied = Math.round(t.impliedTokens || 0).toLocaleString('en-US');
    $('coverLine').innerHTML = t.entries
      ? `今日已统计 <code>${Number(t.tokens || 0).toLocaleString('en-US')}</code> tok，代理覆盖约 <code>${pct}%</code>`
        + `（按余额消耗推算全天约 <code>${implied}</code> tok）。未经过代理的调用不会出现在这里。`
      : `今日暂无代理记录：请把客户端 base_url 指向上面的地址，或使用 <code>POST /usage</code> 手动上报。`;
  }

  async function save() {
    await window.DS.setConfig({
      apiKey: $('apiKey').value,
      refreshMs: Number($('refreshMs').value) || 1000,
      apiPollMs: Number($('apiPollMs').value) || 30000,
      scale: Number($('scale').value) || 2,
      gameGuard: $('gameGuard').value,
      autoLaunch: $('autoLaunch').checked,
      alwaysOnTop: $('alwaysOnTop').checked,
      fx: $('fx').checked,
      checkUpdateOnStart: $('checkUpdateOnStart').checked,
      usagePort: Number($('usagePort').value) || 7788,
      proxyPort: Number($('proxyPort').value) || 7789,
      proxyKeyless: $('proxyKeyless').checked,
      syncPricingHours: Number($('syncPricingHours').value) || 12,
      usageLogPath: $('usageLogPath').value,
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
    $('btnCumSave').addEventListener('click', async () => {
      const tok = Number($('cumTok').value);
      const costRaw = $('cumCost').value.trim();
      const cost = costRaw === '' ? undefined : Number(costRaw);
      const r = await window.DS.cumSet(tok, cost);
      if (!r || !r.ok) {
        $('cumLine').textContent = '录入失败：' + ((r && r.error) || '未知错误');
        return;
      }
      const c = r.cum || {};
      $('cumLine').innerHTML = '已录入：今日 <code>' + Number(c.tok).toLocaleString('en-US') + '</code> tok'
        + (c.cost != null ? ' · ¥' + Number(c.cost).toFixed(4) : '') + '（' + new Date(c.at).toLocaleString() + '）';
    });
    $('btnCumClear').addEventListener('click', async () => {
      await window.DS.cumSet(null);
      $('cumTok').value = '';
      $('cumCost').value = '';
      $('cumLine').textContent = '已清除，界面回到代理统计值。';
    });
    $('btnSyncPrice').addEventListener('click', async () => {
      $('btnSyncPrice').textContent = '同步中…';
      const r = await window.DS.syncPricing();
      $('btnSyncPrice').textContent = '同步官方价格';
      await showPrices();
      $('syncHint').textContent = r && r.ok ? '已同步官方价格与节假日' : `同步失败：${(r && r.error) || '未知'}`;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') window.DS.closeSettings();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
    });
  });
})();
