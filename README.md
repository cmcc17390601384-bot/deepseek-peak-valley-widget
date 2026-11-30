# 梁文峰 / 梁文谷 · DeepSeek 峰谷计费终端

16bit 复古街机风桌面小组件：常驻置顶、无边框透明、像素级渲染（224×128 逻辑分辨率整数倍放大，PICO-8 十六色板 + CRT 扫描线 + 抖动渐变），实时显示 DeepSeek 当前处于**峰时/谷时**、距离切换还剩多久、账户余额、今日 token 与今日余额开销。

默认 2x（448×256），滚轮即可放大到 6x。

![peak](shot-peak.png)

峰时红色 **梁文峰**，谷时绿色 **梁文谷**（谷时价格行会标 `×0.5`）：

![valley](shot-valley.png)

```
┌────────────────────────────────────────┐
│ 🐳 DEEPSEEK 峰谷终端    ● 09:51:48     │
│ ┌────────────────────────────────────┐ │
│ │ 梁文峰 ▲   🐳    → 00:30 切换      │ │  ← 峰时红 / 谷时绿
│ │                  14:38:11          │ │  ← 距离切换
│ │ ▓░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  │ │  ← 本时段进度
│ └────────────────────────────────────┘ │
│ ◉ 余额                      ¥ 321.47   │
│  今日 TOKEN  LOG            2,031,000  │
│  今日开销  标准价              ¥ 4.286 │
│ 刷新 1s [-][+] IN 1.40M OUT 636.0K ⚙  │
└────────────────────────────────────────┘
```

| 状态 | 截图 |
| --- | --- |
| 峰时 | `shot-peak.png` |
| 谷时（绿色 + ×0.5） | `shot-valley.png` |
| 未配置 Key / 首次启动 | `shot-nokey.png` |
| 设置窗口 | `shot-settings.png` |

## 启动

```bat
启动.bat            :: 双击即可（首次自动装依赖）
:: 或
npm install
npm start
```

需要 Node.js 18+（本机 22 已满足）。拖标题栏移动，位置和尺寸都会记住。

## 数据全部来自官方（v1.2 重写）

| 数据 | 来源 | 说明 |
| --- | --- | --- |
| 峰谷时段 | 官方价格页说明 | 北京时间 **周一至周五（不含法定节假日）9:00–12:00、14:00–18:00 为高峰**；其余（含周末、节假日全天）为空闲时段 |
| 单价（峰/谷） | 官方价格页表格 | 6 项单价（缓存命中 / 缓存未命中 / 输出 × 峰/谷）按模型解析，空闲价 = 高峰价一半 |
| 法定节假日 | `timor.tech/api/holiday`（国务院放假安排） | 自动排除春节/国庆等，并处理调休上班日 |
| Token 用量 | 官方响应 `usage` | 经本地计费代理抓取，含 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`，真实到每一次调用 |
| 今日开销 | 官方 token × 官方单价 | 精确到 0.0001 元；同时用官方余额差值交叉校验（见窗口标题/任务栏悬停） |
| 余额 | 官方 `GET /user/balance` | 只读接口，不消耗 token |

- 价格与节假日启动时同步、之后每 12h 刷新一次（可在设置里改），也可点「同步官方价格」立即拉。
- 官方页解析失败/断网时，退回内置的官方快照（设置面板会标注"内置快照"）。
- 抓取到的价格表会写进设置窗口的「官方价格表」区域，包含 6 个档位与高峰时段说明。

### 计费代理（真实 token 的唯一途径）

DeepSeek 没有用量查询接口，官方只在**每次响应的 `usage` 字段**里给出真实 token 数。所以组件在
`127.0.0.1:7789` 起了一个**官方接口代理**，把 `usage` 抓下来落盘：

```python
# 就改一个 base_url，其它不用动
client = OpenAI(api_key="sk-...", base_url="http://127.0.0.1:7789/v1")
```

```js
const res = await fetch('http://127.0.0.1:7789/v1/chat/completions', { ... });
```

- 普通响应和 `stream: true` 的 SSE 都能抓；流式请求会自动补 `stream_options.include_usage`，保证官方在最后一帧吐 usage；
- 代理只是转发，鉴权/参数/超时全部透传；客户端没带 Key 时可用配置里的 Key 兜底（仅本地回环，可在设置里关）；
- 每处理一次调用就写一行 `usage.jsonl`（含 `phase`、`cost`、`price`），界面立刻更新；
- 没走代理的调用不会被统计——这是"真实数据"的代价：要统计就得经过代理。

界面上的 `今日 TOKEN` 后面跟 `LOG` 表示数据来自官方 usage，没有数据时显示 `无数据`，不再估算。

## 峰谷用量 / token / 开销的读法

```
梁文峰         ← 峰时红色（谷时为绿色「梁文谷」）
→ 12:00 切换   ← 下次官方时段切换点（北京时间）
01:21:37      ← 倒计时
余额  ¥42.37
今日 TOKEN  LOG  77        ← 官方 usage 合计
今日开销  ¥2/8   ¥0.0002   ← 左侧是当前生效的官方单价（元/百万：未命中/输出）
刷新 1s [-]  [+]  峰 77  谷 0   ⚙   ← 底部是今日 token 的峰/谷拆分
```

任务栏悬停标题同时给出：`今日 77 tok · 计价 ¥0.0002（余额差 ¥0.0000）`——两套账对得上就是准的。

## 一个要紧的问题：查余额会不会烧 token？

**不会。** 余额来自 `GET https://api.deepseek.com/user/balance`，这是个只读的账户信息接口，不产生推理、不计费、不消耗 token。它唯一的影响是**请求频率**（每次调用算一次 API 请求），所以默认 30s 拉一次（≈ 2880 次/天），嫌频繁可以在设置里调成 60s 或 120s。真正的 token 计费只发生在 `chat/completions` 这类推理调用上，本组件从不调用它们。

## 尺寸 / 缩放

- 逻辑分辨率固定 224×128，整数倍放大保证像素永不糊：
  `1x=224×128 / 2x=448×256（默认） / 3x=672×384 / 4x=896×512 / 5x=1120×640 / 6x=1344×768`
- **滚轮**在小部件上滚动 = 放大/缩小；
- **拖窗口边角** = 自由调整，松手后自动吸附到最近的整数倍；
- 设置窗口里「像素放大」下拉、小部件右键菜单「像素放大」同步生效。

## 显示内容

| 区域 | 说明 |
| --- | --- |
| 鲸鱼标 | `renderer/art.js` 里的 16bit 像素鲸鱼，水花随 0.5s 闪烁；窗口/任务栏图标复用同一张 |
| 大标题 | 峰时 = 红色 **梁文峰**，谷时 = 绿色 **梁文谷**；右侧三角闪烁 |
| 倒计时 | 距离下次峰谷切换的 `HH:MM:SS` + 切换时刻 `HH:MM` |
| 进度条 | 当前时段已经走过的比例（抖动像素填充） |
| 余额 | 官方 `/user/balance` 的 `total_balance`（含赠金） |
| 今日 TOKEN | 今日用量合计（`LOG`=真实日志；`~`+`EST`=按余额开销反推的估算） |
| 今日开销 | 今日余额下降量（充值会把基线抬高，不计为消耗） |

## 刷新率

- 界面刷新（时钟 + 倒计时 + 进度条）默认 **1000ms**，点 `[-]` `[+]` 在
  `250ms / 500ms / 1s / 2s / 5s / 10s / 30s` 之间切换，设置窗口与小部件右键菜单也能改。
- 余额同步是独立节奏（默认 30s），点 HERO 区域（名字/鲸鱼那块）会立即拉一次。
- 两个间隔都写进 `config.json`，重启保留。

## 峰谷时段

默认按 DeepSeek 错峰优惠：北京时间 **00:30–08:30 为谷时**，其余为峰时。
设置里「谷时时段」每行一个 `HH:MM-HH:MM`，支持多段、支持跨午夜：

```
00:30-08:30
```

改完即时生效（每次重绘都重新计算，跨午夜窗口也正确）。

## 今日 token 用量的三种来源

DeepSeek 没有开放用量查询接口，所以按优先级：

1. **本地上报口**（推荐）。组件在 `127.0.0.1:7788` 起了接收口，客户端调完 DeepSeek 后回传一行：

   ```powershell
   Invoke-RestMethod -Method Post http://127.0.0.1:7788/usage `
     -ContentType 'application/json' `
     -Body '{"in":1200,"out":800,"model":"deepseek-chat"}'
   ```

   也认 OpenAI 风格：`{"usage":{"prompt_tokens":1200,"completion_tokens":800}}`。

2. **日志文件**。设置里指定 `usageLogPath`（默认 `<数据目录>\usage.jsonl`），
   每行 `{"t":1699999999999,"in":1200,"out":800}`，统计 `t` 落在今天的行。

3. **估算**。没日志时按「今日开销 ÷ 单价」反推，界面显示 `~` + `EST`。

单价默认 `deepseek-chat`：输入 2 元/百万、输出 8 元/百万、缓存命中 0.5 元/百万、谷时折扣 0.5 —— 与实际账单价不同就在设置里改。

## 设置 / 快捷键

设置是**独立窗口**（600×672，可拖动标题栏），不会挤到小部件：

![settings](shot-settings.png)

- 小部件上点 ⚙ 或按 `F2` 打开；托盘菜单「设置…」同样。
- 内容：API Key、界面刷新率、余额同步间隔、像素放大、本地用量端口、谷时时段、四项单价、用量日志路径。
- `Ctrl+Enter` 保存并应用，`Esc` 取消。
- 右键菜单还有：最小化到任务栏、立即刷新余额、刷新率、像素放大、总在最前、开机启动、游戏让位、同步官方价格、检查更新、打开数据目录、退出。

## 数据位置

```
%APPDATA%\deepseek-peak-valley-widget\
├── config.json       配置（含 API Key，仅本机）
├── state.json        今日余额基线 / 今日开销
└── usage.jsonl       用量日志
```

> 想重置「今日开销」，删掉 `state.json` 即可。

## 任务栏 / 关闭与唤回

**v1.2.1 起不再显示托盘（菜单栏）图标**，只保留任务栏按钮。

- 界面右上角有 **✕ 关闭按钮**（悬停变红）：点它 = **收进任务栏**，桌面立刻清干净；
- 想再显示：**双击任务栏上的 DeepSeek 峰谷终端图标**即可还原（Windows 原生行为）；
- 在任务栏按钮上右键 → 「关闭窗口」才是真正退出程序；
- 在小组件上点右键弹出应用菜单：

```
余额：¥41.04
时段：梁文峰 · 峰时 剩 00:58:52
单价：¥2/8 每百万（峰·deepseek-flash）
────────────────
最小化到任务栏
立即刷新余额
界面刷新率      ▸ 250ms 500ms 1s 2s 5s 10s 30s
像素放大        ▸ 1x … 5x
总在最前        ☑
开机启动        ☐
游戏全屏时      ▸ 让位·取消置顶 / 让位·收进任务栏 / 不检测
────────────────
设置…   同步官方价格   检查更新…
打开数据目录   重新加载界面
v1.2.1
退出
```

窗口标题会被实时刷新成 `v1.2.1 · 梁文峰 · 峰时 剩 00:58:52 · ¥2/8 每百万 · 余额 ¥41.04 · 今日 112 tok`，
所以鼠标停在任务栏按钮上就能看到，不必展开窗口。

## 开机启动

菜单 / 设置里勾「开机启动」即可，写入的是 HKCU 的 Run 项（`app.setLoginItemSettings`）。
portable 版会写 `PORTABLE_EXECUTABLE_FILE` 指向的真实 exe 路径，不会写进临时解包目录。
启动时会用系统实际状态回填勾选状态（在任务管理器「启动」里禁用过也能同步）。

## 游戏全屏时让位

`tools/fullscreen-watch.ps1` 是一个常驻的 PowerShell 探测器（**单个进程**，默认 3s 一次，
只在状态变化时吐一行 JSON）：取前台窗口 → 比对是否铺满监视器 → 排除桌面/任务栏/开始菜单/输入法等假全屏。

- **让位 · 取消置顶**（默认）：检测到全屏游戏时把窗口从置顶摘下来，退出全屏自动恢复；
- **让位 · 隐藏窗口**：直接 `hide()`，退出全屏 `showInactive()`（不抢焦点）；
- **不检测**：始终保持置顶。

探测器父进程一退出就自杀；主进程 `before-quit` 也会 kill，不留孤儿进程。

## 性能

实测（打包版、默认 1s 刷新、窗口可见）：

| 指标 | 数值 |
| --- | --- |
| CPU | **≈0.8% 单核** |
| 内存 | ≈274 MB（Electron 四进程合计，单进程 35–110 MB） |
| 空闲时（窗口被遮挡/隐藏） | 计时器与绘制全部暂停 |

做法：
- **静态层预渲染**：外壳、标题栏底纹、面板、固定标签只画一次进离屏画布，每帧只叠动态内容（这一项把 CPU 从 2.3% 压到 0.7%）；
- **逐字缓存**：数字/时钟按字符精灵缓存（缓存量恒定），浮点步进排布，不抖字、不重建缓存；
- **对齐整秒**：`setTimeout` 对齐到下一个整秒，既准又不空转；
- **可见性暂停**：`visibilitychange` 隐藏即停表；
- **关掉 GPU 合成**：`app.disableHardwareAcceleration()`，448×256 的透明窗口用软件合成更省（`DS_GPU=1` 可强制开启）；
- **IPC 去重**：视图内容没变就不发消息；余额请求串行化，不叠加；
- **余额 30s 一拉**，与界面刷新解耦。

## 打包成 exe

```bat
npm install
npm run dist
```

产物在 `dist/`：

| 文件 | 说明 |
| --- | --- |
| `DeepSeekPeakValley-Setup-1.1.0.exe` | NSIS 安装版（80 MB），**自动更新只在这个版本上完整可用** |
| `DeepSeekPeakValley-1.1.0-portable.exe` | 免安装单文件（74 MB），双击即用 |
| `latest.yml` / `*.blockmap` | 自动更新元数据 |

图标由 `tools/make-icon.js` 现生成（16bit 像素鲸鱼 → 256×256 PNG → 内嵌进 ICO），零外部素材。
没配代码签名证书，所以首次运行 SmartScreen 可能提示「未知发布者」，点「更多信息 → 仍要运行」。

## 自动更新（GitHub Releases）

基于 `electron-updater`，发布源写的是 `package.json` 的 `build.publish`：

```json
"publish": [{ "provider": "github", "owner": "YOUR_GITHUB_NAME", "repo": "deepseek-peak-valley-widget" }]
```

把 `owner` 改成你的 GitHub 用户名后：

1. 启动 12s 后静默检查一次（可在设置里关掉「启动检查更新」）；
2. 有新版会弹窗问「是否下载」→ 下载完成再问「是否重启安装」；
3. 右键菜单「检查更新…」可手动触发。

发布新版：

```bat
npm version patch        :: 或 minor / major
git push --follow-tags
```

推 tag `v*` 会触发 `.github/workflows/release.yml`：在 windows-latest 上 `npm ci` → 生成图标 →
`electron-builder --win nsis portable --publish always`，自动把安装包与 `latest.yml` 传到 Release。
旧版本客户端就会收到更新。

> 无签名证书时，Windows 上自动更新仍可工作，但安装时会弹 UAC/未知发布者。
> portable 版属于自解压，替换自身不现实，建议用 NSIS 版接收更新。

## 上传 GitHub

已发布：**https://github.com/cmcc17390601384-bot/deepseek-peak-valley-widget**
Release v1.2.0（安装包 / 免安装包 / `latest.yml`）：<https://github.com/cmcc17390601384-bot/deepseek-peak-valley-widget/releases/tag/v1.2.0>

自动更新所需的 `build.publish.owner` 已经指向该账号，所以装好的 1.2.0 会从这个 Release 检查更新。

继续开发后推送：

```powershell
.\push-github.ps1 -RepoUrl https://github.com/<账号>/deepseek-peak-valley-widget.git
```

### 启用 CI 自动发布（一步）

仓库的构建工作流**暂时放在 `tools/github-release-workflow.yml`**：当前机器上的 GitHub 凭据是 OAuth App，
缺少 `workflow` scope，无法推送 `.github/workflows/*`。想启用打 tag 自动打包，执行：

```powershell
gh auth refresh -s workflow
git mv tools/github-release-workflow.yml .github/workflows/release.yml
git commit -m "ci: 启用 release workflow" && git push
```

之后 `git tag v1.2.1 && git push origin v1.2.1` 就会自动在 windows-latest 上打包并发布 Release。
（没有 CI 也能发版：`npm run dist` 后 `gh release create v1.2.1 dist/*.exe dist/latest.yml`。）


## 常见问题

- **KEY 无效**：粘贴后点「保存并应用」；Key 需能查询余额。
- **余额一直 `--`**：检查网络/代理；右下角同步秒数在走说明定时器正常。
- **字太小 / 太大**：滚轮，或右键 → 像素放大。
- **不想置顶**：右键 → 总在最前（取消）。
- **游戏里还有残影**：把「游戏全屏时」改成「隐藏窗口」；独占全屏游戏本来就会覆盖置顶窗口。
- **开机自启没生效**：任务管理器 → 启动 → 确认「DeepSeek峰谷终端」是启用状态。
- **任务栏悬停提示**：鼠标停在任务栏按钮上会显示「v1.2.1 · 梁文峰 · 峰时 剩 00:58 · ¥2/8 每百万 · 余额 ¥41.04 · 今日 112 tok」。

## 结构

```
main.js                    主进程：窗口/菜单/自启/游戏守护/余额/统计/代理/上报口/更新/像素 PNG 编码
preload.js                 IPC 桥
renderer/index.html        小部件骨架
renderer/settings.html     设置窗口
renderer/art.js            16bit 鲸鱼像素图（渲染层 / 窗口图标共用）
renderer/pixel.js          1bit 文字光栅化 + 逐字缓存 + 调色板 + 像素画/边框/抖动
renderer/schedule.js       峰谷时段计算（跨午夜安全）
renderer/ui.js             224×128 布局：静态层预渲染 + 动态层、交互、滚轮缩放
renderer/settings.js       设置窗口逻辑
renderer/style.css         外壳与设置窗口样式
tools/fullscreen-watch.ps1 全屏/游戏探测器（常驻单进程，输出 JSON 行）
tools/make-icon.js         icon.ico / icon.png 生成
.github/workflows/release.yml  tag 触发的打包 + 发布流水线
push-github.ps1            一键推送到 GitHub
```
