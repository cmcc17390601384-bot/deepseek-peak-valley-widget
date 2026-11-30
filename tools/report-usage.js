#!/usr/bin/env node
'use strict';
/**
 * 把一次调用的 token 用量上报给小组件（让「今日 TOKEN」从 EST 估算变成 LOG 真实值）
 *
 *   node tools/report-usage.js 1200 800
 *   node tools/report-usage.js 1200 800 deepseek-reasoner
 *
 * 在你的 DeepSeek 调用处拿到 usage 后跑一行即可：
 *   const { prompt_tokens, completion_tokens } = res.usage;
 *   fetch('http://127.0.0.1:7788/usage', { method:'POST',
 *     headers:{'Content-Type':'application/json'},
 *     body: JSON.stringify({ in: prompt_tokens, out: completion_tokens }) });
 */
const [inTok, outTok, model] = process.argv.slice(2);
const body = {
  in: Number(inTok) || 0,
  out: Number(outTok) || 0,
  model: model || 'deepseek-chat',
};

fetch('http://127.0.0.1:7788/usage', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
  .then((r) => r.json())
  .then((j) => {
    if (j && j.ok) console.log('已记录:', JSON.stringify(j.logged));
    else { console.error('上报被拒绝:', j); process.exitCode = 1; }
  })
  .catch((e) => {
    console.error('上报失败（小组件没在运行，或端口被占用）:', e.message);
    process.exitCode = 1;
  });
