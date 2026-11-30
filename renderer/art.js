'use strict';
/* 16bit 像素素材（渲染层与主进程共用）：DeepSeek 鲸鱼标 + 调色板 */
(function (root, factory) {
  const art = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = art;
  if (typeof window !== 'undefined') window.Art = art;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // B 身体 / d 暗部 / W 白肚白 / K 眼 / S 水花
  const WHALE = [
    '................',
    '....S......BB...',
    '...S.S.....BB...',
    '....S.....BB....',
    '....BBBBBBBB....',
    '..BBBBBBBBBBB...',
    '.BBBBBBBBBBBB...',
    '.BBWWBBBBBBBB...',
    '.BBWKBBBBBBBB...',
    '..BBBBBBBBBB....',
    '...dddddddd.....',
    '................',
  ];
  const ARROW = [
    '..K..',
    '.KKK.',
    'KKKKK',
    '.KKK.',
    '..K..',
  ];
  const PAL = {
    B: '#4D6BFE',
    d: '#2B3BB8',
    W: '#FFF1E8',
    K: '#0B1024',
    S: '#5FD2FF',
  };
  return { WHALE, ARROW, PAL };
});
