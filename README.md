# 深潜计量局 · 桌面版

DeepSeek API 的 16-bit 像素仪表盘（Electron 桌面小组件）。界面沿用「深潜计量局」原画：夜色城市、月亮、蓝西装角色，左右两块 CRT（`RADAR` / `RATE`）实时显示吞吐与花费柱状图；下方一条 30px 数据横条显示**余额 / 今日开销 / 今日 TOKEN / 峰谷**。

场景区会按事件播放五段原画动画（换挡 / 雷扫 / 爆气 / 入袋 / 告急），下方横条的数据始终实时刷新，互不遮挡。

![峰时](shot-peak.png) ![谷时](shot-valley.png)

---

## 功能

- **峰谷时段**：按 DeepSeek 官方口径判定（北京时间周一至周五 9:00–12:00、14:00–18:00 为高峰，其余含周末与法定节假日为空闲），横条右侧显示当前时段与距离切换的时长。
- **官方单价**：从官方文档价格页解析缓存命中 / 缓存未命中 / 输出三档 × 峰谷两价，覆盖 `deepseek-flash` 与 `deepseek-v4-pro`，随页面更新自动刷新。
- **真实用量**：内置本地计费代理，客户端把 `base_url` 指过来即可，逐次抓取官方响应里的 `usage`（含 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`，兼容流式 SSE）。
- **余额与开销**：余额取官方 `/user/balance`；今日开销按北京时间 00:00 起算的余额下降量累计，每日零点自动打一次基准快照。
- **实时监视器**：`RADAR` 显示近 60 秒每 5 秒的 token 吞吐，`RATE` 显示近 60 分钟每 5 分钟的花费，柱状图为真实数据。
- **原画动画**：换挡 / 雷扫 / 爆气 / 入袋 / 告急五段动画，触发条件见下文。
- **桌面行为**：只驻留通知区（不占任务栏）、总在最前、滚轮缩放、拖边角吸附整数倍、位置与尺寸记忆、全屏游戏时自动让位。
- **轻量**：静态场景一次贴图 + 1bit 文字横条，静止约 0.9% 单核，内存约 290 MB（四进程合计）。
- **自动更新**：electron-updater + GitHub Releases，安装版可静默升级。

---

## 快速开始

**直接运行发行版**

从 [Releases](https://github.com/cmcc17390601384-bot/deepseek-peak-valley-widget/releases) 下载：

| 文件 | 说明 |
| --- | --- |
| `DeepSeekPeakValley-Setup-<ver>.exe` | NSIS 安装版，支持自动更新（推荐） |
| `DeepSeekPeakValley-<ver>-portable.exe` | 免安装单文件 |

未做代码签名，首次运行 Windows SmartScreen 会提示"未知发布者"，选择「更多信息 → 仍要运行」。

**从源码运行**

```bash
npm install
npm start          # 开发运行
npm run dist       # 打包 exe（输出到 dist/）
```

需要 Node.js 18+ 与 Windows（全屏检测与开机自启使用 Win32 接口）。

首次启动后点击界面右下角 ⚙ 或按 `F2`，填入 API Key 即可。

---

## 界面与读数

```
┌──────────────────────────────────────────────┐
│  夜色城市 / 月亮 / 蓝西装角色                 │  ← 320×148 场景（事件动画在这里播放）
│  RADAR ▁▂▅▇ 实时吞吐    RATE ▁▃▅▇ 实时花费   │  ← 两块 CRT 上的柱状图是活的
├──────────┬───────────┬───────────┬───────────┤
│ 余额      │ 今日开销   │ 今日 TOKEN │ 峰谷       │  ← 30px 数据横条
│ ¥128.00  │ ¥3.6900   │ 203.1万    │ 峰时 00:23 │
└──────────┴───────────┴───────────┴───────────┘
```

- **今日 TOKEN**：只统计经过本地代理的调用（官方 `usage`）；未接入时显示 `—`，不做估算。
- **峰谷**：`峰时 / 谷时` + 距下次切换的时长，峰时珊瑚色、谷时薄荷色。
- 横条每刷新一次更新，鼠标滚轮整窗缩放。

---

## 动画特效（原画逐帧）

五段动画来自「深潜计量局」原画，按 2x 最近邻还原为 320×148 逐帧 PNG，触发时在场景区播放一遍：

| 动画 | 触发条件 | 画面 |
| --- | --- | --- |
| `refresh` 雷达扫账 | 余额轮询成功、手动刷新、代理收到新调用 | 屏幕扫描 + 扫描结果 |
| `switch` 峰谷换挡 | 北京时间 峰 ↔ 谷 切换 | 场景换色 + `PEAK` / `OFF-PEAK` 横幅 |
| `token` 百万爆气 | 今日 token 每跨过 100 万 | 角色爆发 + `1M TOKEN!` + 星火 |
| `spend` 十元入袋 | 今日开销每跨过 ¥10 | 入袋演出 |
| `low` 钱包告急 | 余额跌破 ¥10（回升后再次跌破会再触发） | 告警演出 |

播放期间数据横条不受影响，仍在实时刷新；多个事件同时到达时按队列依次播放。

- 里程碑基于「今日」累计值，跨过阈值才触发一次；重开应用不会重复播放已过的里程碑。
- 设置窗口的「动画特效」可以整体关闭（`fx: false`），关闭后场景保持静态，只有数据横条刷新。
## 数据来源与口径

| 项目 | 来源 | 说明 |
| --- | --- | --- |
| 峰谷规则 | 官方价格页脚注 | 北京时间周一至周五（不含中国法定节假日）9:00–12:00、14:00–18:00 为高峰；其余时段、周末、法定节假日为空闲 |
| 单元价格 | 官方价格页表格 | 6 档（3 类 token × 峰谷），空闲价 = 高峰价一半；解析失败时回退内置快照 |
| 法定节假日 | 国务院放假安排（`timor.tech/api/holiday`） | 含调休上班日；跨年缓存，按年匹配 |
| Token 用量 | 官方响应 `usage` | 经本地代理逐次采集，含缓存命中/未命中拆分 |
| 余额 | 官方 `GET /user/balance` | 只读接口，不产生推理、不扣 token |
| 今日开销 | 余额下降量 | 以北京时间 00:00 为界累计；充值抬高基准，不计为消耗 |

价格与节假日启动时同步、之后每 12 小时刷新，也可通过右键菜单「同步官方价格」手动触发。同步结果可在设置窗口的「官方价格表」中查看，含同步时间与 6 档单价。

### 关于「今日」

「今日」指**北京时间自然日**（与计费口径一致），不是应用启动以来的累计：

- 跨重启保留：`state.json` 记录当日的基准余额与累计消耗，重开应用不会归零。
- 零点快照：每天 00:00:05 自动采一次余额作为当日基准，因此整夜运行的应用能覆盖全天消耗。
- 跨天连续运行：若上一次采样距零点不超过 15 分钟，则直接以该次余额作为当日基准，第二天同样得到全天数据。
- 应用在当天中途启动、且零点前没有采样时，基准只能从启动时刻开始，此时数值带 `*` 标记，窗口标题会写明「自 HH:MM 起」。

Token 用量同理受采集窗口限制：只有经过本地代理的调用才能被统计。要拿到完整的一天，需要应用全天在线（开启「开机启动」并把客户端 `base_url` 指向代理）。

---

## 计费代理

DeepSeek 未开放用量查询接口，官方只在每次响应的 `usage` 字段中给出真实 token 数。应用在 `127.0.0.1:7789` 启动一个转发代理，把这些字段落盘。

```python
from openai import OpenAI
client = OpenAI(api_key="sk-...", base_url="http://127.0.0.1:7789/v1")
```

```js
const res = await fetch('http://127.0.0.1:7789/v1/chat/completions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
  body: JSON.stringify({ model: 'deepseek-flash', messages: [...] }),
});
```

- 请求原样转发到 `https://api.deepseek.com`，Header、参数、流式均透传；
- 普通响应与 SSE 都能采集，流式请求会自动补 `stream_options.include_usage`；
- 客户端未携带 Key 时可使用配置中的 Key 兜底（仅监听回环地址，可在设置中关闭）；
- 每次调用写入一行 `usage.jsonl`（含 `phase`、`cost`、`price`），界面实时刷新。

也可不经过代理，直接向 `POST http://127.0.0.1:7788/usage` 上报：

```bash
curl -X POST http://127.0.0.1:7788/usage -H "Content-Type: application/json" \
     -d '{"in":1200,"out":800,"model":"deepseek-flash"}'
```

---

## 刷新率与缩放

- 界面刷新默认 **1000ms**，可在 `250ms / 500ms / 1s / 2s / 5s / 10s / 30s` 之间切换（右键菜单或设置窗口）。
- 余额同步为独立节奏，默认 30s，与界面刷新解耦。
- 逻辑分辨率固定 **320×178**（场景 320×148 + 数据横条 30），整数倍放大：

| 缩放 | 窗口尺寸 |
| --- | --- |
| 1x | 320×178 |
| 2x（默认） | 640×356 |
| 3x | 960×534 |
| 4x | 1280×712 |

- 鼠标滚轮直接缩放；拖窗口边角自由调整，松手吸附到最近的整数倍。
- 通知区菜单与设置窗口的「像素放大」同步生效，选择会写进 `config.json`。

---

## 通知区图标与关闭唤回

- **只出现在通知区（系统托盘）**，任务栏主区域不会出现窗口按钮（`skipTaskbar`），不占位置。
- 标题栏右上角 `✕`（悬停变红）= 收进通知区；**双击通知区图标**还原窗口。首次收起会弹一次气泡提示图标在哪。
- 通知区图标右键弹出应用菜单：隐藏窗口、刷新余额、刷新率、像素放大、总在最前、开机启动、游戏让位、设置、同步官方价格、检查更新、数据目录、退出。
- 小组件上右键弹出同一份菜单。
- 鼠标悬停图标即可看到状态：`梁文峰 · 峰时 剩 00:55:08 · 余额 ¥128.00 · 今日开销 ¥0.1842 · 今日 184320 tok`。
- 图标被 Windows 折叠时：点任务栏 `^` 展开，或右键图标「固定到任务栏」/「任务栏设置 → 其他系统托盘图标」中打开。
- 兜底：图标实在找不到时，重新运行一次 exe 即可唤回窗口（单实例锁会把已有窗口显示出来，不会开第二个进程）。

---

## 开机启动与游戏让位

- 开机启动写 HKCU Run 项（`app.setLoginItemSettings`）；portable 版写入 `PORTABLE_EXECUTABLE_FILE` 指向的真实路径，不会写到临时解包目录。启动时按系统实际状态回填勾选。
- 全屏守护由常驻的 `tools/fullscreen-watch.ps1` 完成（单进程，默认 3s 轮询，仅状态变化时输出），通过前台窗口是否铺满监视器判断，并排除桌面、任务栏、开始菜单、输入法等窗口：
  - 取消置顶（默认）：全屏游戏时摘下置顶，退出后恢复；
  - 隐藏窗口：全屏时隐藏，退出后还原且不抢焦点；
  - 不检测：始终置顶。
- 探测器随主进程退出而结束，不留孤儿进程。

---

## 性能

实测（打包版、1s 刷新、窗口可见、无动画播放）：

| 指标 | 数值 |
| --- | --- |
| CPU | 约 0.9% 单核（拆包版实测；portable 首次解压时会被杀毒扫描拉高） |
| 内存 | 约 290 MB（四进程合计） |
| 窗口被遮挡 / 最小化 | 定时器与绘制全部暂停 |
| 动画播放期间 | 按 45ms/帧 播放一次原画序列，播完立即停 |

实现要点：

- 场景是单张 320×148 图，每次重绘只做一次 `drawImage`，两块监视器柱状图只重画各自的 37×11 像素区域；
- 1bit 文字按字符精灵缓存，浮点步进排布，缓存量恒定；
- `setTimeout` 对齐整秒，避免空转；
- 关闭 GPU 合成（`app.disableHardwareAcceleration()`），`DS_GPU=1` 可强制开启；
- IPC 视图做内容去重；余额请求串行化，余额 30s 一次。

---

## 构建与打包

```bash
npm run icon     # 生成 build/icon.ico / icon.png（16bit 鲸鱼，代码绘制）
npm run dist     # NSIS 安装包 + portable 单文件 + latest.yml
```

图标由 `tools/make-icon.js` 现场生成：像素网格 → 8 倍最近邻放大 → PNG 编码 → 内嵌进 ICO 头，无外部素材。

## 发布与自动更新

`build.publish` 指向 GitHub Releases（`provider: github`）。发布新版本的流程：

```bash
npm version patch          # 或 minor / major
git push --follow-tags     # 推 tag 触发 CI 打包与发布
```

仓库内置 `.github/workflows/release.yml`：在 `windows-latest` 上安装依赖、生成图标、`electron-builder --publish always`，上传安装包与 `latest.yml`。客户端启动 12 秒后静默检查更新，发现新版本会询问是否下载与重启安装；右键菜单「检查更新…」可手动触发。

无签名证书时自动更新仍可用，但安装时会触发 UAC 与"未知发布者"提示；portable 版为自解压结构，建议使用安装版接收更新。

手动发布（不走 CI）：

```bash
npm run dist
gh release create v1.2.2 dist/*.exe dist/latest.yml --notes-file CHANGELOG.md
```

---

## 数据位置

```
%APPDATA%\deepseek-peak-valley-widget\
├── config.json     配置（含 API Key，明文，仅本机）
├── state.json      当日余额基准 / 累计消耗
├── usage.jsonl     逐次调用记录（官方 usage + 按官方单价计算的费用）
├── pricing.json    最近一次同步的官方价格表
└── holidays.json   法定节假日与调休表
```

删除 `state.json` 可重置「今日开销」；删除 `usage.jsonl` 可清空当日 token 统计。

---

## 常见问题

- **余额显示 `--`**：检查网络或代理；标题栏时间与「同步」秒数正常说明定时器在工作。
- **今日 TOKEN 显示「无数据」**：调用没有经过代理（`127.0.0.1:7789`），或使用手动上报口。
- **今日开销带 `*`**：应用当天中途启动且零点前无采样，余额差只覆盖启动之后；保持全天在线即可获得完整数据。
- **KEY 无效**：在设置窗口重新粘贴并「保存并应用」；Key 需要具备余额查询权限。
- **字体太糙 / 太小**：滚轮或右键菜单调整像素放大；整数倍缩放保证像素锐利。
- **不想要置顶**：右键菜单取消「总在最前」。
- **开机没自启**：任务管理器 → 启动 中确认未禁用；便携版需保持 exe 路径不变。
- **游戏里仍有窗口**：将「游戏全屏时」改为「隐藏窗口」；独占全屏游戏本身会覆盖置顶窗口。

---

## 目录结构

```
main.js                      主进程：窗口 / 菜单 / 自启 / 全屏守护 / 余额 / 统计 / 代理 / 更新
preload.js                   IPC 桥
renderer/index.html          小组件骨架（320×178 画布）
renderer/settings.html       设置窗口
renderer/billing.js          官方峰谷规则、单价与费用计算（主进程与渲染层共用）
renderer/art.js              内置鲸鱼像素素材（通知区图标等）
renderer/pixel.js            1bit 文字光栅化、逐字缓存
renderer/ui.js               场景 + 数据横条 + 动画播放器
renderer/settings.js         设置窗口逻辑
renderer/style.css           窗口与设置窗口样式
assets/scene.png             320×148 静态场景（由原画 2x 下采样还原）
assets/anim/<name>/fNNN.png  五段动画的逐帧 PNG
assets/anim/manifest.js      帧数、时序与尺寸清单
assets/liang*.png            角色透明 PNG（供图标等复用）
tools/prepare-assets.ps1     从「深潜计量局」原画生成上述 1x 资源
tools/fullscreen-watch.ps1   全屏 / 游戏探测器（常驻单进程，输出 JSON 行）
tools/make-icon.js           icon.ico / icon.png 生成
tools/report-usage.js        手动用量上报命令行
tools/mock-shot.js           把任意 HTML 渲染成 PNG（截图/预览工具）
.github/workflows/release.yml tag 触发的打包与发布流水线
```

---

## 素材来源

- 场景、角色与五段动画取自同人项目 **深潜计量局**（`deepseek-16bit`）：`assets/liang.png`、`liang-flex.png` 与 `animations/*.gif`，本项目按 2x 最近邻还原成 320×148 的原始像素。
- 角色原型为网络蓝西装肌肉梗的二创；余额、Token 与峰谷计费依据 [余额 API](https://api-docs.deepseek.com/zh-cn/api/get-user-balance/)、[Token 用量](https://api-docs.deepseek.com/zh-cn/quick_start/token_usage/) 与 [峰谷计费规则](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)。

---

## License

MIT
