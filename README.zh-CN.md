<div align="center">

<img src="apps/desktop/app-icon.png" alt="VoxFoundry" width="112" height="112" />

# VoxFoundry

**轻量级（~5.3 MB）开源 AI 语音、播客与视频配音工作站 —— 纯 Rust + Tauri 原生打造。**  
MIT 协议开源的桌面级语音创作平台：免显卡零 Key 开箱畅用 310+ 免费神经音色，自带 Key 聚合 **fal.ai**、**豆包语音大模型 3.0**、**ElevenLabs**、**MiniMax**、**Fish Audio**、**OpenAI**、**Azure**，支持一次录音多引擎一键克隆、文字捏声音（Voice Design）、AI 播客多轨时间轴、视频 SRT 翻译配音、多皮肤聊天对话 MP4 工坊、全局划词朗读与原生 MCP 协议。

[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg?style=flat-square)](LICENSE)
[![Voices](https://img.shields.io/badge/语音引擎-本地克隆%20%2B%20豆包3.0%20%2B%20ElevenLabs%20%2B%20fal.ai%20%2B%20310%2B免费-0F766E.svg?style=flat-square)](https://github.com/TideSparrow/VoxFoundry/releases/latest)
[![Release](https://img.shields.io/badge/下载-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20Android-2563EB.svg?style=flat-square)](https://github.com/TideSparrow/VoxFoundry/releases/latest)
[![Bundle Size](https://img.shields.io/badge/macOS%20DMG-~5.3%20MB-18181B.svg?style=flat-square)](https://github.com/TideSparrow/VoxFoundry/releases/latest)
[![GitHub Stars](https://img.shields.io/github/stars/TideSparrow/VoxFoundry?style=flat-square&color=18181B)](https://github.com/TideSparrow/VoxFoundry/stargazers)
[![请我喝杯咖啡](https://img.shields.io/badge/请我喝杯咖啡-FFDD00?style=flat-square&logo=buymeacoffee&logoColor=000000)](https://buymeacoffee.com/marklongpcm)

<br />

[English](README.md) · **简体中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Français](README.fr.md)

<br /><br />

<img src="docs/screenshots/zh-CN.webp" alt="VoxFoundry 桌面端工作站界面" width="100%" />

</div>

---

## 核心创作场景一览

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>🎙️ AI 播客多轨工作台</strong><br />
      动态多人波形时间轴、负值插话重叠（-2500ms）、-16 LUFS 响度标准、BGM 自动压低（Ducking）、音效轨与离线 Shownotes 网页一键导出。
    </td>
    <td width="50%" valign="top">
      <strong>🎬 视频翻译配音工作台</strong><br />
      导入本地视频与翻译后的 SRT 字幕，按时间码精准合成全引擎配音，支持原片音量混音同步预览与对齐 WAV 音轨导出。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>🧬 多引擎一键克隆 & 文字捏声音</strong><br />
      10 秒录音同时多选克隆至本地离线模型（F5-TTS / Qwen3-TTS）与 ElevenLabs / MiniMax / Fish Audio / fal.ai；也支持用文字描述直接生成定制音色（Voice Design）。
    </td>
    <td width="50%" valign="top">
      <strong>💬 聊天对话视频工坊 & 全局划词朗读</strong><br />
      微信 / iMessage / Discord 6 套皮肤一键导出 9:16 竖屏 MP4；全局划词悬浮球随时听文档；内置 MCP 协议让 AI Agent 直接驱动配音。
    </td>
  </tr>
</table>

## 视频简介

https://github.com/user-attachments/assets/5642ef42-5501-4df9-b4a8-b3b1afb4c2e2

[直接打开 MP4](docs/videos/promo-zh-CN.mp4) · 全片配音与字幕均由本软件内置 MCP 服务现场生成。

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/studio-light.png" alt="纸感浅色主题" width="100%" /><br />
      <sub><b>纸感浅色主题</b> — 沉浸式 Markdown 编辑与点击任意句子跳播预览</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/settings-mcp.png" alt="内置 AI Agent MCP 一键接入" width="100%" /><br />
      <sub><b>AI Agent (MCP)</b> — 一键接入 Antigravity / Cursor / Claude Desktop / Claude Code</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/voices-pack.png" alt="310+ 免费神经语音库" width="100%" /><br />
      <sub><b>310+ 免费神经语音库</b> — 按语种筛选、即时试听、支持多角色分段配音</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/studio-dark.png" alt="极简炭黑与波形播放器" width="100%" /><br />
      <sub><b>极简炭黑 & 波形播放条</b> — SHA-256 增量缓存，一键导出 MP3 / SRT / 离线网页包</sub>
    </td>
  </tr>
</table>

## 核心特性

| 能力 | 具体体验 |
| :--- | :--- |
| **本地离线声音克隆** | 只需录制 10 秒干声（或导入 WAV/MP3），即可在设置中按需一键下载 **F5-TTS MLX**（Apple 芯片 8-bit 仅约 514 MB）、**F5-TTS PyTorch** 或对接自定义本地 HTTP 服务（CosyVoice / Fish-Speech / GPT-SoVITS），完全离线复刻个人音色，不膨胀 5.3 MB 主安装包；支持与 310+ 神经音色同文档无缝混排。 |
| **纯 Rust 多引擎核心** | Tauri 2.0 原生桌面工作站（macOS DMG 仅约 5.3 MB），内置纯 Rust 多引擎路由（Edge Neural TTS Sec-MS-GEC v2 + 本地 MLX/PyTorch/HTTP）。无需 Python、Node 或 API Key，开箱即用。 |
| **自定义发音规则与词典** | 云端与本地引擎共享的统一发音替换引擎，内置数字/符号与常见英文品牌预设包，支持实时效果预览与自动缓存刷新，只改读音不改原文与字幕。 |
| **全局划词朗读悬浮球** | 在浏览器、PDF、编辑器等任意桌面软件中划选文字或按全局快捷键（支持 `Alt+S` 或自定义组合键），光标旁即刻浮现可拖动悬浮球，一键合成播放、记忆音色与倍速，并独立归档至「划词摘录」。 |
| **逐句高亮 & 点击跳播** | 合成时自动捕获精确的 `SentenceBoundary` 时间戳（`cues.json`），预览区和网页播放器里读到哪句亮哪句，点任意句子立刻跳播。 |
| **拖拽导入 & 智能清洗 Markdown** | 直接把单个或多个 `.md` / `.txt` 文件拖进窗口即可新建文档。自动剥离徽章、图片、裸网址、分割线和代码块，只朗读干净正文，原文档原封不动保留。 |
| **SHA-256 增量批量合成** | 用 `<!-- voice: zh-CN-YunxiNeural -->` 给不同段落指定不同音色。修改某一段后只重跑改动部分，未改动段落直接复用缓存（3 路并发 + 25 秒超时 + 自动重试）。 |
| **零 CDN 完整网页包 & 离线单文件** | 导出包含 MP3、SRT、VTT、`cues.json`、内置 4 KB `voxfoundry-player.js`、`index.html` 与断网双击即可播的 `*.standalone.html`，不依赖任何第三方 CDN。 |
| **音色即时试听 & 历史记录** | 顶部下拉音色框和语音包页均支持逐个试听（二次点击命中缓存秒播），自动记住最近使用的音色与全部历史文档。 |
| **4 套专业主题 & 6 国语言** | 内置 **极简炭黑**、**专业钴蓝**、**录音棚橙**、**纸感浅色** 4 套主题（带可视化缩略图预览），支持 6 语言界面实时切换。 |
| **自动更新 & MCP 集成** | 内置 GitHub Releases 自动更新检查，设置弹窗（`⌘,`）支持默认导出目录配置与 MCP 服务对接。 |

---

## 本地离线声音克隆（10 秒复刻你的专属音色）

在不增加主安装包体积（约 5.3 MB）的前提下，内置按需下载的本地声音克隆工作台，让你用自己的声音朗读长文与播客：

- **设置页一键按需下载（`设置 → 本地语音与克隆`）**：自动检测本机芯片与内存（Apple Silicon 自动推荐 8-bit 量化版 `F5-TTS MLX`，约 514 MB），通过独立环境一键安装运行依赖与完整权重；支持官方 HuggingFace 源与 HF-Mirror 镜像切换、空闲自动释放内存、快捷打开模型目录，以及在「音频缓存」里按需一键清空模型缓存。
- **「录制我的音色」3 步向导**：内置简单易读的中英文参考朗读词、原生麦克风录音与系统麦克风权限快捷入口，也支持直接导入本地 WAV/MP3；自动完成静音裁剪与 24kHz 响度归一化，音色档案与具体模型解耦，未来换更强模型无需重录。
- **多引擎混排、批量改音色与智能语种兜底**：同一篇 Markdown 中可将「我的声音」与 310+ 微软 Edge 音色自由混排，支持段落 **批量改音色** 与右上角 **一键重新生成**；当本地中英克隆音色遇到日/韩语段落时，自动给出顶部提醒并在合成时智能切换为微软 Edge 对应语种音色（如 `七海 Nanami`），确保整篇外语混排都能自然朗读并精准逐句高亮。
- **高阶自定义本地服务**：支持接入你自己部署的 CosyVoice 2 / Fish-Speech / GPT-SoVITS 本地 HTTP 服务并一键测试连接。

---

## 全局划词朗读悬浮球

<img src="docs/screenshots/quick-read-orb-zh-CN.png" alt="全局划词朗读悬浮球" width="100%" />

无需切回主窗口，在任意桌面软件（浏览器、PDF、文档、Notion、VS Code 等）里随时划词听语音：

- **双触发独立开关**：在 **设置（`⌘,`）→ 全局划词朗读** 中可独立控制 **「划词自动弹出悬浮球」** 与 **「全局快捷键唤出」**（支持 `Alt+S`、`Alt+R`、`⌘⇧S` 或点击录制任意自定义组合键），不喜欢自动弹球时可只用快捷键。
- **可拖动悬浮球 & 迷你播放条**：点击声波按钮立刻合成并展开为迷你播放胶囊，支持暂停/继续、实时倍速（`1x / 1.25x / 1.5x / 2x`）、按住抓手随意拖动位置、一键保存 MP3 / 下载文档（`.md`）；点 `×` 或按 `Esc` 仅隐藏悬浮球，不会打断当前窗口焦点。
- **自动语种识别 & 记忆偏好**：中/英/日/韩自动匹配对应音色，在悬浮球切换过的音色与倍速自动记忆，下次直接沿用。
- **「划词摘录」与「我的文档」完全分离**：悬浮球朗读或发送到主窗口的内容会自动归档到左侧 **划词摘录** 独立分类，不污染你的正式文稿；需要深度编辑或导出字幕时可一键 **「转为正式文档」**。
- **托盘常驻 & macOS 权限引导**：关闭主窗口后自动常驻系统托盘随时响应划词，内置辅助功能权限状态检测与 **「更新后重置权限」** 一键修复。

---

## 对比同类工具

| 对比项 | VoxFoundry | 普通 `edge-tts` GUI | 云端收费配音平台 |
| :--- | :---: | :---: | :---: |
| 费用与门槛 | 免费、免 API Key | 免费 | 按字数计费 |
| 安装环境 | 单安装包（约 5.3 MB DMG） | 需装 Python / pip | 仅网页端 |
| 逐句同步高亮 & 点击跳播 | 原生内置（`cues.json`） | 无 | 少见或额外收费 |
| 改文案后增量重跑 | SHA-256 段落级缓存 | 整篇重跑 | 整篇重复扣费 |
| 网页嵌入与离线播放 | 内置 4 KB 组件 + 离线 HTML | 仅导出 MP3 | 强绑定平台托管 |

---

## 快速开始

### 方式一：直接下载安装包
前往 [GitHub Releases](https://github.com/TideSparrow/VoxFoundry/releases/latest) 下载对应平台安装包：

| 平台 | 文件名 | 说明 |
| :--- | :--- | :--- |
| **macOS（Apple Silicon M1–M4）** | `VoxFoundry_*_aarch64.dmg` | 内置 MCP 服务与应用内自动更新 |
| **macOS（Intel 芯片）** | `VoxFoundry_*_x64.dmg` | 内置 MCP 服务与应用内自动更新 |
| **Windows（64 位）** | `VoxFoundry_*_x64-setup.exe` | 内置 MCP 服务与应用内自动更新 |
| **Linux（64 位）** | `VoxFoundry_*_amd64.AppImage` | 内置 MCP 服务与应用内自动更新 |
| **Android（ARM64）** | `voxfoundry-*-android-arm64.apk` | 已签名 APK，可直接安装 |

#### 各平台安装常见问题（必看）

由于开源项目暂未购买每年付费的 Apple / Microsoft 商业签名证书，首次打开时系统可能触发安全拦截，按以下方法处理即可：

- **macOS 提示「“VoxFoundry.app”已损坏，无法打开，你应该将它移到废纸篓」**  
  这是 macOS Gatekeeper 对未公证开源应用的隔离限制，**并不是文件真的损坏**。请先把应用拖进「应用程序（Applications）」文件夹，然后打开「终端（Terminal）」执行一行命令即可正常打开：
  ```bash
  xattr -cr "/Applications/VoxFoundry.app"
  ```
  如果提示的是**「无法打开，因为无法验证开发者」**，请打开 **系统设置 → 隐私与安全性**，向下滚动点击 **仍要打开** 即可。
  > 提示：M1 / M2 / M3 / M4 芯片 Mac 请选 `aarch64.dmg`，老款 Intel 芯片 Mac 请选 `x64.dmg`。
- **Windows 提示「Windows 已保护你的电脑」（SmartScreen 蓝屏弹窗）**  
  点击弹窗里的 **更多信息** → **仍要运行** 即可正常安装。（Windows 10/11 已自带 WebView2；若极少数精简版系统提示缺少 WebView2，安装 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/) 即可。）
- **Linux 双击 AppImage 没反应或报错 `libfuse.so.2`**  
  先赋予可执行权限再运行：
  ```bash
  chmod +x VoxFoundry_*_amd64.AppImage
  ./VoxFoundry_*_amd64.AppImage
  ```
  Ubuntu 22.04 / 24.04 若提示缺少 `libfuse.so.2`，执行 `sudo apt install libfuse2`，或改用 `./VoxFoundry_*_amd64.AppImage --appimage-extract-and-run` 运行。
- **Android 安装时提示「未知来源」或「Play 保护机制拦截」**  
  在系统弹窗中允许当前浏览器/文件管理器**「安装未知应用」**；如弹出 Google Play 保护警告，点 **更多详情** → **仍要安装** 即可。

### 方式二：从源码运行
需要 **Node.js 22+**、**pnpm 10+** 与 **Rust（stable）**。

```bash
git clone https://github.com/TideSparrow/VoxFoundry.git
cd VoxFoundry
pnpm install
pnpm tauri:dev
```

运行 Rust 核心单元测试与 Edge TTS 实时连通性巡检：

```bash
cargo test -p tts-core
cargo run -p tts-core --bin edge-tts-health-check
```

---

## 零后端、零 CDN 嵌入任意网站

在桌面端点击 **导出完整网页包**，会一次性输出 `article.mp3`、`article.cues.json`、`voxfoundry-player.js`、`index.html`、`article.standalone.html`、`.srt` 与 `.vtt`。把文件夹上传到你的网站静态目录、Cloudflare R2 或 GitHub Pages，然后在页面里贴入两行代码即可：

```html
<script src="./audio/voxfoundry-player.js"></script>
<voxfoundry-player
  src="./audio/article.mp3"
  cues="./audio/article.cues.json"
  title="我的有声文章"
  theme="dark"
></voxfoundry-player>
```

如果只是想把有声文稿直接发给别人听，直接双击导出的 `*.standalone.html` 就能在任意浏览器里离线播放和点击跳播。

---

## 额度与频率说明

- **无固定字符配额**：调用微软 Edge 公开朗读神经语音，免 API Key、免登录。
- **内置限流保护**：多段落最多 3 路并发、单段 25 秒超时并自动重试 1 次；建议每段控制在 1500 字以内并用空行分段。
- **上游变更保障**：GitHub Actions 每日自动巡检 Edge TTS 接口可用性，协议更新后可通过应用内「设置 → 关于」一键升级。

---

## 语音模型协议、商用边界与候选引擎

> **重要区分**：VoxFoundry 软件本体基于 MIT 开源，但**生成音频能否商用**取决于两层条件：**① 声音权**（仅可克隆本人或已获书面授权的声音；未经授权克隆明星/他人声音发视频，无论什么开源协议均涉嫌侵权）+ **② 所选模型或平台的许可协议**（即使克隆自己的声音，也需遵守对应模型的商用条款）。

### 常见场景能否商用（举例）

| 你的使用场景 | Edge TTS | F5-TTS（现有本地） | M5-TTS（候选） | NeuTTS Mini 1（候选） | 云端 BYOK（付费档） |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **个人听书 / 划词读文章 / 学习笔记**（不盈利） | ✅ 可用 | ✅ 可用 | ✅ 可用 | ✅ 可用 | ✅ 可用 |
| **YouTube 博主 / B站 UP 主 / 抖音短视频 / 播客**<br>（开广告分成、创作激励、接商单、带货） | ❌ 不建议（无商用授权） | ❌ **禁止**（权重为 `CC-BY-NC`，开分成即属商用） | ✅ **可商用**（`Apache-2.0`） | ⚠️ 个人/年营收 < 100 万美元团队可用；≥ 100 万美元需买授权 | ✅ **可商用**（注意避开免费试用档） |
| **付费课程 / 商业广告片 / 客户交付 / 游戏配音** | ❌ 禁止 | ❌ 禁止 | ✅ **可商用** | ⚠️ 年营收 < 100 万美元免费，≥ 100 万美元需授权 | ✅ **可商用** |

### 已集成与候选本地模型一览（含已知限制）

| 模型 | 状态 | 协议 | 体积 / 普通电脑表现 | 已知问题与限制 |
| :--- | :--- | :--- | :--- | :--- |
| **F5-TTS（MLX / PyTorch）** | ✅ 已集成 | 代码 MIT / 权重 **CC-BY-NC-4.0** | ~514 MB（MLX）/ ~1.8 GB；Win 无独显较慢 | **权重禁止商用**；仅支持中英文（日韩自动回退 Edge） |
| **M5-TTS（ONNX）** | ✅ 已集成 | **Apache-2.0**（自由商用） | ~1.33–1.73 GB（FP32）；普通 CPU 约 1–1.5x 实时 | 免登录一键下载、支持 6 语种及**粤语/四川话**；但 FP32 体积偏大、内存占 2–3 GB、长文偶有音调发飘、ONNX 版暂仅支持克隆 |
| **VoxCPM2（48kHz 旗舰）** | ✅ 已集成 | **Apache-2.0**（自由商用） | **~4.62 GB**（2B + PyTorch 共约 7–8 GB） | 48kHz 录音棚音质、30 语种 + **9 种中文方言**；⚠️ **硬件门槛高**：需 NVIDIA 独显（≥8GB 显存）或 16GB+ 内存 Apple Silicon Mac，普通无独显 8GB 电脑跑不动或极慢 |
| **NeuTTS Mini 1** | 🗓️ 轻量候选 | **NeuTTS Open License 1.1** | **~80 MB**（Q8）；普通 CPU/ANE 约 **10x** 实时 | 超轻极速、9 语种、带词级时间戳；但 **HF 门控需用户自备 Token**、不支持方言、单次上限 30 秒、年营收 ≥ 100 万美元需商业授权 |
| **CosyVoice 2 / Kokoro-82M** | 🗓️ 外部 / 备选 | Apache-2.0 | CosyVoice 数 GB；Kokoro ~300 MB | CosyVoice 依赖重且无独显慢；Kokoro **不支持声音克隆**且中文一般 |

完整模型台账、硬件要求与详细合规说明见：[docs/MODELS_AND_LICENSES.md](docs/MODELS_AND_LICENSES.md)。

---

## 参与贡献与开源协议

欢迎提交 Issue 与 Pull Request。如果遇到微软上游接口变动或想扩展离线/云端语音引擎，欢迎附带复现步骤提 Issue。本项目基于 [MIT License](LICENSE) 开源。

## 支持项目

如果 VoxFoundry 对你有帮助，欢迎 [请我喝杯咖啡](https://buymeacoffee.com/marklongpcm)，支持项目持续维护与功能迭代。

## TideSparrow 的其他项目

- [Browser Game Hub](https://browsergamehub.net/?utm_source=voxfoundry&utm_medium=referral&utm_campaign=github_readme&utm_content=zh)：免费浏览器游戏合集，打开网页就能玩。
- [BlockGames](https://freeblockgames.com/?utm_source=voxfoundry&utm_medium=referral&utm_campaign=github_readme&utm_content=zh)：免费在线方块游戏合集，涵盖消除、流沙、打砖块与 3D 体素玩法，打开网页就能玩。
- [World Night Ride](https://worldnightride.online/?utm_source=voxfoundry&utm_medium=referral&utm_campaign=github_readme&utm_content=zh)：免费在线夜间城市漫游驾驶游戏，基于真实 OpenStreetMap 地图畅游台北、香港、曼谷、上海、吉隆坡、首尔与伦敦 7 座城市，打开网页就能玩。
- [Shadowing English](https://github.com/TideSparrow/shadowing-english)：跨平台英语影子跟读与字幕精听练习软件。
