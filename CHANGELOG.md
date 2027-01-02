# Changelog

All notable changes to **VoxFoundry** (formerly *Text to Voice Studio*) are documented here.
The GitHub Release workflow automatically reads the matching `## vX.Y.Z` section from this file when publishing a release.

## v1.7.0

### What's Changed
- **Scenario 8 · Software Demo & PPT Slide Voiceover Studio (`PptDemoStudio` + `pptDemoStudio` + `export_ppt_slides`)**:
  - Launched VoxFoundry's dedicated **Software Demo & PPT Slide Voiceover Studio** inside Scenario Center (fully isolated from **My Documents**, persisted under `scenarios/ppt-demo/<id>.json`), featuring a Keynote-style 3-column presenter layout: left slide thumbnail strip (`slide-01..N.mp3` with per-slide duration, completion badges, Markdown & bulk image import), center slide stage preview (architecture diagram, bullet cards, benchmark metrics, or uploaded slide PNG/JPG screenshots) + narration script editor, and right pronunciation hits panel.
  - Built an integrated **Tech & Programming Pronunciation Pack** (20 curated terms including `Tauri`, `Nginx`, `kubectl`, `Vite`, `SQLite`, `gRPC`, `Wasm`, `FFmpeg`, `ONNX`, `CI/CD` plus custom per-deck overrides) rendered as clickable **purple inline chips** directly inside the script, backed by `extraPronunciationRules` in `synthesize_document` so spoken audio is calibrated and SHA-256 cached **without altering original SRT subtitle text**, across Edge, Local Voice Cloning, and BYOK Cloud engines.
  - Added bottom per-slide waveform timeline with continuous deck playback, one-click **Full MP3 + SRT** export, and Rust backend `export_ppt_slides` for **Per-Slide Split Export (`slide-01..N.mp3` + `manifest.json`)** across all 6 UI locales (`en`, `zh-CN`, `ja`, `ko`, `es`, `fr`).
- **BYOK Cloud TTS & MCP Ecosystem Enhancements (`tts-core` + `tts-mcp` + Desktop)**:
  - Added **ElevenLabs v3 (`fal-ai/elevenlabs/tts/eleven-v3`)** support in both Desktop Cloud TTS settings and `tts-core::cloud`.
  - Shared `cloud-tts-config.json` (with `FAL_KEY` / `OPENAI_API_KEY` / `ELEVENLABS_API_KEY` / `MINIMAX_API_KEY` / `FISH_API_KEY` / `AZURE_SPEECH_KEY` env fallbacks) and `pronunciation-rules.json` between VoxFoundry Desktop and `edge-tts-mcp`.
  - Expanded `edge-tts-mcp` with `get_cloud_tts_status`, `design_cloud_voice`, `clone_cloud_voice`, and `list_mcp_history` tools so AI agents can list/use BYOK cloud voices, design/clone voices, and inspect synthesis history directly.

### 更新说明
- **场景 8 · 软件 Demo / PPT 分页配音工作台（`PptDemoStudio` + `export_ppt_slides`）正式上线**：
  - 在「场景中心」新增独立全屏 **软件 Demo / PPT 分页配音工作台**（与「我的文档」完全隔离，工程独立存储于 `scenarios/ppt-demo/<id>.json`），采用类 Keynote 三栏演讲者视图：左侧幻灯片缩略图列表（展示每页 `slide-01..N.mp3` 时长与状态，支持批量导入 Markdown 讲稿或多张幻灯片图片）；中央上方幻灯片预览（支持架构流程图 / 要点卡 / 性能基准 / 上传真实 PPT 截图），下方为配音讲稿编辑区；右侧为本页术语命中与单条试听面板。
  - 内置 **科技与编程术语发音包**（含 `Tauri`、`Nginx`、`kubectl`、`Vite`、`SQLite`、`gRPC`、`Wasm`、`FFmpeg`、`ONNX`、`CI/CD` 等 20 条高频术语，支持按中/英音色智能切换并自定义扩展），讲稿内以 **紫色内联芯片** 高亮校准词；通过 `synthesize_document` 扩展 `extraPronunciationRules` 纳入 SHA-256 缓存指纹，真正做到 **只校准音频合成读音、不改动字幕原文**，全面兼容 Edge、本地声音克隆与 BYOK 云端引擎。
  - 底部提供分页波形时间轴（支持单页试听与全课件连播）、一键 **导出整段 MP3 + SRT** 以及 Rust 后端 `export_ppt_slides` **按页码拆分导出 `slide-01..N.mp3` + `manifest.json`**，并补齐 6 国语言完整 i18n。
- **BYOK 云端语音与 MCP 生态增强（`tts-core` + `tts-mcp` + 桌面端）**：
  - 新增 **fal.ai ElevenLabs v3（`fal-ai/elevenlabs/tts/eleven-v3`）** 模型支持。
  - 打通桌面端与 `edge-tts-mcp` 共享 `cloud-tts-config.json`（支持环境变量 API Key 回退）及 `pronunciation-rules.json` 发音词典。
  - 为 `edge-tts-mcp` 新增 `get_cloud_tts_status`、`design_cloud_voice`、`clone_cloud_voice`、`list_mcp_history` 工具，方便 AI Agent 直接调用云端音色、声音设计/克隆与查询合成历史。

## v1.6.5

### What's Changed
- **Scenario 7 · Quick Read Continuous Queue & Today's Commute Digest (`QuickReadOrbApp` + `QuickReadCommuteModal` + `export_quick_read_commute_digest`)**:
  - Upgraded the Global Quick Read floating orb with **Continuous Selection Auto-Queue** (`queueMode: "queue" | "interrupt"`, persisted in `quick-read-settings.json` and configurable in both **Settings → Quick Read** and the floating orb drawer): highlighting new passages while reading appends them seamlessly to the playback queue without interrupting or jumping the playing capsule, with an expandable queue drawer, skip-next button, item jump/remove, and one-click clear pending.
  - Added **Today's Quick Read Commute Digest** inside the separate **Quick Reads** library (kept strictly isolated from **My Documents**), tracking per-clipping capture dates (`capturedDate`) and offering a dedicated **Commute Digest Modal** with Today/All scope toggle, sortable clipping checklist, configurable inter-clip pause (`0.5s`–`2.0s`), per-clip vs unified voice mode, and starter sample clippings.
  - Added the `export_quick_read_commute_digest` Rust backend command reusing the shared SHA-256 disk audio cache across Edge, Local Voice Cloning, and BYOK Cloud engines, stitching MP3 segments with `tts-core::audio_post::concat_mp3_with_pauses` and exporting **Commute MP3**, **MP3 + SRT**, **Zero-CDN Offline Mobile HTML Playlist** (with chapter jump, playback speed & `localStorage` resume), or saving as a regular Markdown document — across all 6 UI locales (`en`, `zh-CN`, `ja`, `ko`, `es`, `fr`).

### 更新说明
- **场景 7 · 划词阅读队列与今日摘录通勤合集（`QuickReadOrbApp` + `QuickReadCommuteModal` + `export_quick_read_commute_digest`）正式上线**：
  - 升级全局划词悬浮球，新增 **连续划词自动排队** 能力（默认「自动排队不打断」/ 可切换「立即打断」，配置持久化至 `quick-read-settings.json`，支持在「设置 → 划词朗读」或悬浮条队列抽屉内一键切换）；朗读过程中继续划选文字会自动追加至队尾并保持悬浮条不跳动，支持展开队列抽屉、切下一条、点击跳转、单条移出与清空待播。
  - 在左侧独立 **「划词摘录」** 分类（与「我的文档」完全隔离）新增 **「今日摘录 · 通勤合集」** 入口与专属合并弹窗，自动按日归档划词摘录，支持「今日摘录 / 全部摘录」切换、勾选与排序、条间停顿调节（`0.5s`–`2.0s`）、保留原音色/统一音色策略以及一键载入 3 条通勤示例。
  - 新增 Rust 后端命令 `export_quick_read_commute_digest`，全面复用 Edge / 本地声音克隆 / BYOK 云端引擎与 SHA-256 块级音频缓存（已朗读摘录秒出），支持一键试听并导出 **通勤 MP3**、**MP3 + SRT 字幕**、**零 CDN 手机离线通勤听单 HTML**（含章节跳转、倍速与断点续播）或另存为普通 Markdown 文档，并补齐 6 国语言完整 i18n。

## v1.6.1

### What's Changed
- **Scenario 6 · Audiobook & Long-Form Studio (`AudiobookStudio` + `audiobookStudio` + `export_audiobook_chapters`)**:
  - Launched VoxFoundry's dedicated **Audiobook & Long-Form Studio** inside Scenario Center (fully isolated from **My Documents**, persisted under `scenarios/audiobook/<id>.json`), complete with a localized 3-chapter mystery starter novel (*The Old Clockshop of Mist Harbor* / 《雾港旧钟表店》) and a **TXT / MD Smart Chapter Importer** with live chapter detection preview (`第X章`, `Chapter X`, `# Heading`, `序章`/`Prologue`).
  - Built a **3-Column Audiobook Workbench**: left book cover card + sortable chapter queue with real-time per-chapter synthesis progress bars; center pure-reading view that automatically splits **Narrator prose** (teal cards) and **Quoted dialogue** (`“...”`, `「...」`, `"..."`, amber cards) with one-click role toggling, single-line audition, raw-text editing, and SHA-256 incremental segment caching across Edge, Local Voice Cloning, and BYOK Cloud engines.
  - Added dual audiobook exports: **Per-Chapter Numbered MP3 Directory** (`export_audiobook_chapters` Rust backend command writing Unicode-safe `01-Chapter.mp3..N.mp3` + `manifest.json`) and a **Zero-CDN Offline Mobile Audiobook HTML Player** (`audiobook-offline.html`) tailored for Android/iOS with automatic `localStorage` **breakpoint resume** and **sleep timer** (`15m / 30m / 60m / End of Chapter`), across all 6 UI locales (`en`, `zh-CN`, `ja`, `ko`, `es`, `fr`).

### 更新说明
- **场景 6 · 小说 / 长文转有声书工作台（`AudiobookStudio`）正式上线**：
  - 在「场景中心」新增独立全屏 **小说 / 长文转有声书工作台**（与「我的文档」完全隔离，独立存储于 `scenarios/audiobook/<id>.json`），内置开箱即用的 3 章节悬疑示例小说《雾港旧钟表店》与 **TXT / MD 智能拆章导入器**（自动识别 `第X章`、`Chapter X`、`# 标题`、`序章`/`尾声` 并实时预览目录）。
  - 打造三栏有声书专属界面：左侧书籍封面卡与可排序章节队列（实时展示单章合成进度条与已完结状态）；中间纯阅读分镜视图自动区分 **旁白（青绿卡片）** 与 **引号内对话（琥珀色卡片）**，支持点击切换角色、单段即时试听、原文编辑，并全面兼容 Edge、本地离线声音克隆与 BYOK 云端引擎，局部改稿 100% 命中 SHA-256 增量缓存。
  - 新增双模式成品导出：Rust 后端 `export_audiobook_chapters` 支持 **按章节编号批量导出 MP3 目录**（保留可读中文章节名与 `manifest.json`）；一键 **打包手机离线有声书 HTML**（零 CDN、适配 Android/iOS 夜间听书，内置自动 **断点续播** 与 **定时停止** `15/30/60 分钟 / 播完本章`），并补齐 6 国语言完整 i18n。

## v1.6.0

### What's Changed
- **Scenario 5 · Language Shadowing & Listening Studio (`LanguageShadowingStudio` + `languageShadowing`)**:
  - Launched VoxFoundry's dedicated **Language Shadowing & Listening Studio** inside Scenario Center (fully isolated from **My Documents**, persisted under `scenarios/shadowing/<id>.json`), complete with an out-of-the-box bilingual starter pack (`Tech English Day 08 · Level C1`) and a **Smart Bilingual Importer** (`Foreign || Translation`, tab-separated, paired paragraphs, or alternating lines).
  - Built an interactive **Three-Stage Shadowing Rhythm Bar** (`0.8x Slow` → `Equal-Length Shadowing Pause` with `0.8x / 1.0x / 1.2x / 1.5x` multiplier → `1.0x Normal`), **A-B Single-Sentence Loop**, interactive A-B waveform bounds, focus-word highlighting, difficult-sentence bookmarking & filtering, and incremental per-sentence SHA-256 cache reuse across Edge, Local Voice Cloning, and BYOK Cloud engines.
  - Added a live **Offline Mobile Point-to-Read Preview (`standalone.html`)** with blind-listening translation blur toggle, plus one-click export of **Stitched Shadowing MP3 + Bilingual SRT** (using pure-Rust frame-level silence insertion) and **Zero-CDN Offline Mobile HTML (`standalone.html`)** across all 6 UI locales (`en`, `zh-CN`, `ja`, `ko`, `es`, `fr`).

### 更新说明
- **场景 5 · 外语精听与影子跟读工作台（`LanguageShadowingStudio`）正式上线**：
  - 在「场景中心」新增独立全屏 **外语精听与影子跟读工作台**（与「我的文档」完全隔离，独立存储于 `scenarios/shadowing/<id>.json`），内置开箱即用的双语精听示例包（`科技英语精听 Day 08 · Level C1`）及 **智能双语批量导入**（支持 `||`、Tab、空行双语段与中英交替行）。
  - 中央双语学习卡片内置 **三段式跟读节奏条**（`0.8x 慢速 → 等长跟读留白（支持 0.8x / 1.0x / 1.2x / 1.5x 倍率）→ 1.0x 常速`）、**A-B 单句循环**、可交互 A-B 波形区间、重点词高亮、难句收藏筛选，全面兼容 Edge、本地离线声音克隆与 BYOK 云端引擎，修改单句仅局部重合成并命中 SHA-256 缓存。
  - 右侧实时预览 **手机端离线点读页（`standalone.html`）**（支持盲听译文遮罩），底部支持一键导出 **精听 MP3 + 双语字幕 SRT**（纯 Rust 帧级静音拼接）与 **零 CDN 手机离线点读 HTML**，并补齐 6 国语言完整 i18n。

## v1.5.1

### What's Changed
- **VoxCPM2 (48kHz Flagship, Apache-2.0) Local Voice Engine**:
  - Added `openbmb/VoxCPM2` (`voxcpm-2`, **Apache-2.0**, commercial-friendly) to the managed local voice engine (`local_voice.rs`, `local_tts_server.py`, `tts-core`), delivering 48kHz studio-grade audio across 30 languages and 9 Chinese dialects with full multilingual support (no Edge fallback for JA/KO).
  - Updated the Commercial ("可商用") Voice Picker tab (`voiceCommercial.ts`, `VoicePickerDropdown.tsx`) to dynamically display the active commercial local model (`VoxCPM2 · Apache-2.0` / `M5-TTS · Apache-2.0`).
- **Pre-Download Hardware & License Confirmation Modal**:
  - Added a confirmation dialog in `LocalVoiceSettingsPanel` before downloading local models, displaying real-time hardware requirements (including `< 16 GB RAM` warning for VoxCPM2), license terms, and voice-rights reminders.
- **Docs & Roadmap Sync**:
  - Updated `docs/MODELS_AND_LICENSES.md`, `HelpModal.tsx`, bilingual READMEs with VoxCPM2 details, and marked Scenario 4 (Blog & Newsletter Audio Studio) as shipped in `docs/ROADMAP_SCENARIOS.md`.

### 更新说明
- **新增 VoxCPM2（48kHz 旗舰 · Apache-2.0）本地可商用语音克隆引擎**：
  - 在托管本地声音克隆引擎中集成 `openbmb/VoxCPM2`（`voxcpm-2`，**Apache-2.0 可自由商用**），输出 48kHz 录音棚级音质，支持 30 种语言与 9 种中文方言，启用后多语种段落直接本地合成不回退 Edge。
  - 音色下拉框「可商用」标签页现已按当前启用的本地可商用模型动态展示徽标（`VoxCPM2 · Apache-2.0` / `M5-TTS · Apache-2.0`）。
- **本地模型下载前硬件与协议确认弹窗**：
  - 在本地声音设置中下载模型前增加确认弹窗，自动检测本机内存并提示硬件门槛（如 VoxCPM2 内存不足 16 GB 强提醒）、模型商用协议及声音授权提醒。
- **文档与路线图同步**：
  - 同步更新 `docs/MODELS_AND_LICENSES.md`、帮助弹窗与双语 README 的 VoxCPM2 说明，并在 `docs/ROADMAP_SCENARIOS.md` 中将场景 4（博客 / Newsletter 有声化）标记为已交付（`v1.5.0 ✅`）。

## v1.5.0

### What's Changed
- **Scenario · Blog Audio Studio (`BlogAudioStudio` + `blogAudioCleaner`)**:
  - Launched **Blog Audio Studio** inside Scenario Center with smart Markdown article cleaning (stripping code blocks, tables, frontmatter, and link clutter), chapter/segment preview, synced audio player, one-click R2/S3 upload, and ready-to-copy embed snippets for popular blog frameworks (Astro, Next.js, Hugo, Hexo, WordPress, plain HTML).
- **M5-TTS (ONNX) Commercial-Friendly Local Voice Engine**:
  - Integrated `ASLP-lab/M5-TTS-50M-ONNX` (**Apache-2.0**, commercial-friendly, no HF login gate, CPU-only without PyTorch/GPU) into the managed local voice engine (`local_voice.rs`, `local_tts_server.py`, `tts-core`).
  - Downloads only the cached streaming ONNX bundle (~1.33 GB, skipping the redundant 435 MB non-cached decoder), supports 6 languages (ZH/EN/JA/KO/DE/FR) + Cantonese & Sichuanese dialects, and bypasses Edge fallback for Japanese/Korean when active.
- **Commercial ("可商用") Voice Picker Tab & License Compliance Guide**:
  - Added a dedicated **Commercial** tab (`ShieldCheck`) to both `VoicePickerDropdown` and `BlockVoicePopover` across all studios, automatically listing paid Cloud BYOK voices and local voices when backed by a commercial-licensed model (`M5-TTS Apache-2.0`), while excluding non-commercial engines (`Edge TTS`, `F5-TTS CC-BY-NC`).
  - Added color-coded license badges (`Apache-2.0 · Commercial` / `CC-BY-NC-4.0 · Non-Commercial`) on local model cards, a real-world commercial compliance guide (YouTube, Bilibili, podcasts, client work, voice rights vs. model license) inside `HelpModal`, and a full model & license catalog in `docs/MODELS_AND_LICENSES.md` and the READMEs.

### 更新说明
- **场景工作台 · 博客有声文章工坊（`BlogAudioStudio`）上线**：
  - 在「场景中心」新增独立博客有声文章工作台：支持 Markdown 博文智能清洗（过滤代码块、表格、Frontmatter 与冗余链接）、分段试听与同步播放、一键上传 R2/S3 以及 Astro / Next.js / Hugo / Hexo / WordPress / 纯 HTML 嵌入代码一键复制。
- **新增 M5-TTS（ONNX）本地可商用多语种语音克隆引擎**：
  - 集成 `ASLP-lab/M5-TTS-50M-ONNX`（**Apache-2.0 可自由商用**、免 HF 登录、纯 CPU 无需显卡与 PyTorch），支持中/英/日/韩/德/法 6 语种与粤语/四川话，安装时自动跳过冗余解码器（精简至约 1.33 GB），启用后日/韩文段落直接本地合成不再回退 Edge。
- **音色下拉框新增「可商用」Tab 与模型协议合规说明**：
  - 在主音色下拉框与段落快捷音色弹窗中统一新增 **「可商用」** 标签页，自动筛选云端付费 API 与可商用本地模型（M5-TTS），排除非商用引擎（Edge TTS、F5-TTS CC-BY-NC）。
  - 在本地模型设置卡片增加协议徽章（`可商用 · Apache-2.0` / `仅限非商用 · CC-BY-NC-4.0`），并在帮助弹窗、`docs/MODELS_AND_LICENSES.md` 与双语 README 中补充 YouTube / B站 / 抖音博主、播客、商业项目场景举例及“声音权 ≠ 模型协议”说明。

## v1.4.1

### What's Changed
- **Video Dubbing Studio Audio Playback Fix & OpenFilm NLE Timeline**:
  - Replaced `<video onTimeUpdate>` narrow-window audio triggering with a persistent Web Audio API (`AudioContext` + `GainNode`) 60fps scheduler, fixing silent playback on macOS WKWebView, enabling mid-clip resume/seek playback, auto-detecting WAV/MP3/OGG audio MIME types, and clearly distinguishing unsynthesized cues from rendered clips.
  - Added full OpenFilm-style interactive NLE timeline controls to **Video Dubbing Studio**: drag-to-move clips, left/right edge trim handles, Razor cut tool (`C`), split at playhead (`S` / `⌘B`) with offset-preserving audio playback & aligned WAV export, magnetic snapping (`N`), duplicate (`⌘D`), delete (`Delete`), 50-step Undo/Redo (`⌘Z` / `⇧⌘Z`), `⌘+Scroll` zoom, and `?` shortcuts overlay.
- **Short Video Voiceover Timeline NLE Upgrade**:
  - Upgraded **Short Video Studio** (`ShortVideoTimeline`) with drag-to-reorder beats with live drop indicator, left-edge pause-trim handles (`0–3000ms`), Razor cut (`C`) & split at playhead (`S` / `⌘B`), draggable playhead cap, duplicate/delete, Undo/Redo, and full OpenFilm keyboard shortcuts (`Space`, `J/K/L`, `←/→`, `[/]`, `V/C/S/M/?`).
- **Scenario Center Polish**:
  - Added real workspace preview artwork for **Video Dubbing Studio** in Scenario Center.

### 更新说明
- **视频翻译配音工作台播放无声修复与 OpenFilm NLE 时间轴升级**：
  - 将配音播放引擎重构为 Web Audio API 60fps 精准同步调度器，修复 macOS WKWebView 自动播放拦截、片段中间起播/续播无声以及本地 WAV 音频 MIME 识别问题，并清晰区分未合成与已合成片段状态。
  - 为视频翻译配音时间轴新增完整 NLE 剪辑操作：拖拽移动片段、左右边缘修剪把手、剃刀工具 (`C`)、播放头分割 (`S`/`⌘B`，分割后无缝分段播放与对齐 WAV 导出)、磁性吸附 (`N`)、复制 (`⌘D`)、删除、50 步撤销重做 (`⌘Z`/`⇧⌘Z`)、`⌘+滚轮` 缩放与 `?` 快捷键速查表。
- **短视频口播工作台时间轴交互升级**：
  - 支持直接拖拽分镜片段调整顺序（带橙色插入指示线）、拖拽左边缘把手在 `0–3000ms` 自由调节段前气口停顿、剃刀剪切 (`C`) 与播放头分割 (`S`/`⌘B`)、白色播放头直接拖拽、复制/删除、撤销重做以及全套 OpenFilm 快捷键。
- **场景中心完善**：
  - 补齐「视频翻译配音工作台」卡片的实景预览封面图。

## v1.4.0

### What's Changed
- **Scenario 3 · Short Video Voiceover & Captions Studio (`ShortVideoStudio` + `ShortVideoTimeline`)**:
  - Launched VoxFoundry's dedicated short-video voiceover studio inside Scenario Center (completely isolated from **My Documents**), featuring a live **Word Count ↔ Duration Retention Meter** (`15s / 30s / 40s / 60s / 90s` golden pacing targets), **Teleprompter Beats** (`3s Hook` / `Core Value` / `CTA Ending`), **Smart Script Split**, and **Incremental Local Re-Synthesis** (edit one beat and re-render only that beat while unchanged beats hit SHA-256 cache).
  - Built an **OpenFilm-Style High-DPI `<canvas>` Dual-Track Timeline** (`A1 Voiceover` with mirrored DAW waveforms, visual **Trimmed Silence** zones, horizontal drag-to-adjust inter-beat pauses, live `OUT` peak VU meter, and `100%–400%` zoom + `T1 Smart Captions` synced to CapCut/Jianying line-wrapped cues).
  - Added a **9:16 Smartphone Safe-Zone Live Preview** with **7 OpenFilm & CapCut Subtitle Presets** (`CapCut Viral Pop`, `Minimal White`, `Bilingual Cinema`, `OpenFilm Kinetic` live word-highlight, `Neon Cyber`, `Broadcast Pill`, `Editorial Serif`), safe-zone grid toggle, position/size controls, and pure-Rust frame-level breath-silence trimming (`≤150ms`) with one-click **MP3 + CapCut SRT + 1080×1920 Styled ASS** export.
- **Multi-Engine Cloud Voice Cloning, Voice Design & NLE Video Dubbing Studio**:
  - Added direct cloud voice cloning and Voice Design workflows across supported BYOK providers (ElevenLabs, MiniMax, Fish Audio) directly inside `Record My Voice`.
  - Launched **Video Dubbing Studio** (`VideoDubbingStudio`) in Scenario Center for importing video + SRT subtitles, time-aligned multi-engine dubbing, original audio mix preview, and synced WAV track export.

### 更新说明
- **场景 3 · 短视频口播与字幕工作台（`ShortVideoStudio` + `ShortVideoTimeline`）正式上线**：
  - 在「场景中心」独立上线短视频口播专属工作台（与「我的文档」完全隔离）：顶部内置 **字数 ↔ 时长实时完播率进度条**（支持 `15s / 30s / 40s / 60s / 90s` 黄金完播目标）、左侧 **分镜口播卡片（3 秒钩子 / 核心卖点 / 结尾转化）** 与 **粘贴整稿智能拆稿**，修改单段仅局部重合成、其余段落秒级命中 SHA-256 缓存。
  - 全新打造 **OpenFilm 风格高分 `<canvas>` 双轨时间轴**：配备走带控制栏、`MM:SS.ff` 时间码、实时 `OUT` 电平表与 `100%–400%` 缩放；**`A1 口播干声` 轨** 支持镜像波形、段间「紧缩静音」可视化与水平拖拽微调停顿，**`T1 智能字幕` 轨** 与剪映断行实时联动并支持点击跳转。
  - 右侧提供 **手机 9:16 字幕安全区实时预览**，内置 **7 款 OpenFilm & 剪映字幕预设**（剪映爆款大字、极简白字、双语字幕、OpenFilm 动感逐词高亮、霓虹潮酷、资讯标签条、电影感衬线），支持安全区网格、位置与字号调节；内置纯 Rust 帧级 **自动紧缩气口静音（≤150ms）**，支持一键打包导出 **干声 MP3 + 剪映 SRT + 1080×1920 样式 ASS**。
- **多引擎云端声音克隆、Voice Design 与视频翻译配音工作台**：
  - 在「录制我的声音」中新增多引擎云端声音克隆与 Voice Design 能力（支持 ElevenLabs / MiniMax / Fish Audio）。
  - 在场景中心上线 **视频翻译配音工作台（`VideoDubbingStudio`）**，支持导入视频 + SRT 字幕、多引擎时间码对齐配音、原片混音预览与对齐 WAV 导出。

## v1.3.0

### What's Changed
- **High-Fidelity Cloud TTS Expansion (`fal.ai`, Doubao Seed TTS 2.0/3.0, ElevenLabs)**:
  - Added **fal.ai Multi-Model TTS Gateway (`fal:*`)**: unlock ByteDance Seed TTS 3.0 (`bytedance/seed-tts/v3`), MiniMax Speech 02 HD (`fal-ai/minimax/speech-02-hd`), and ElevenLabs Multilingual v2 (`fal-ai/elevenlabs/tts/multilingual-v2`) with a single `FAL_KEY`, per-model toggles, optional delivery instructions, and custom `model:voice` entries.
  - Added **Doubao Seed TTS (`doubao:*`)** direct Volcengine OpenSpeech v3 integration with 24+ curated expressive Chinese & dialect voices (Gentle Xiaoya, Tuanzi 3.0, Xiaotian, Yunzhou 3.0, Intellectual Female, Late-Night Radio, etc.) plus custom speaker IDs.
  - Added **ElevenLabs TTS (`elevenlabs:*`)** supporting `eleven_multilingual_v2`, `eleven_flash_v2_5`, `eleven_turbo_v2_5`, and `eleven_v3` with 12 popular built-in voices + custom cloned Voice IDs, and expanded the built-in MiniMax voice catalog.
- **Cleaner Settings & Unmistakable Provider UX**:
  - Grouped the Settings sidebar into **General**, **Voice & Engines**, and **Integrations & System**, and refactored **Cloud TTS (BYOK)** into a compact **Gateway vs Direct API** pill switcher showing one focused provider card at a time with live green ready indicators.
  - Added color-coded **provider badges** (`fal.ai`, `豆包`, `MiniMax`, `Fish`, `11Labs`, `OpenAI`, `Azure`, `Local`) directly on the top Voice Picker button and voice rows, plus provider filter pills and a one-click jump to Cloud Settings inside the Cloud tab.
  - Added a bilingual **TTS Provider Comparison & FAQ** guide (strengths, pricing/network/quota limits, and FAQs) accessible both as a collapsible drawer inside Cloud TTS Settings and in the `?` Help modal.

### 更新说明
- **接入新一代高拟真云端大模型语音引擎（`fal.ai`、豆包 Seed TTS 2.0/3.0、ElevenLabs）**：
  - 新增 **fal.ai 语音聚合网关（`fal:*`）**：只需 1 个 `FAL_KEY`，勾选即可同时启用 **豆包 Seed TTS 3.0**、**MiniMax Speech 02 HD**、**ElevenLabs Multilingual v2** 多款高拟真大模型语音，支持自然语言语气指令与自定义 `model:voice`。
  - 新增 **豆包语音大模型 · 火山引擎直连（`doubao:*`）**：直连 OpenSpeech v3，内置 24+ 精选中文与方言音色（温柔小雅、团子 3.0、小天、云舟 3.0、知性女声、心灵鸡汤、悠悠君子等）及自定义音色 ID。
  - 新增 **ElevenLabs TTS（`elevenlabs:*`）**：支持 Multilingual v2 / Flash v2.5 / Turbo / v3 与自定义克隆 Voice ID，并同步扩充了 MiniMax 精选中文音色库。
- **设置页重构与更清晰的厂商识别体验**：
  - 设置左侧边栏整理为 **基础设置 / 语音与引擎 / 集成与系统** 3 大分组；**云端语音 (BYOK)** 升级为 **聚合网关 / 官方直连** 胶囊切换 + 单卡展示，已启用的引擎亮绿点，告别多卡片堆叠。
  - 顶部音色按钮与下拉列表新增彩色 **厂商小徽章**（`fal.ai` / `豆包` / `MiniMax` / `Fish` / `11Labs` / `OpenAI` / `Azure` / `本地`），下拉框「云端」Tab 支持按已启用厂商一键筛选与快捷跳转设置，随时一眼分清免费 Edge 与云端额度。
  - 新增中英双语 **各语音引擎特点、限制与 FAQ 选型指南**，在 **设置 → 云端语音** 右上角与 **左下角 `?` 帮助弹窗** 均可随时查阅。

## v1.2.0

### What's Changed
- **Scenario 2 · AI Podcast Multitrack Studio (`PodcastMultitrackStudio` + `PodcastTimeline`)**:
  - Launched VoxFoundry's second Purpose-Built Scenario Studio with **dynamic multi-speaker tracks** (`A1`, `A2`, `A3`… automatically created per speaker in `voiceCast`), full cast management (add/rename/delete speakers with safe turn reassignment, Edge / Local Voice Cloning / BYOK Cloud voices, 5-step speech rate pills), and lossless **Chat View** handoff sharing `DialogueTurn[]` with Scenario 1.
  - Built a dedicated OpenFilm/NLE-inspired **High-DPI Canvas Multitrack Timeline** featuring a full Transport Bar (`SkipBack`, `±5s`, Play/Pause with parallel synthesis progress, `MM:SS.ff` timecode, live `OUT` peak VU meter, `100%–400%` zoom), pointer-capture scrubbing with hover timecode tooltip, real mirrored DAW waveforms inside labeled clips, **horizontal clip dragging** (intro delay on Turn #1, natural pauses or **negative crosstalk/overlap** up to `-2500ms`, and drag-to-reorder), and live hot-swap track muting during playback.
  - Added **-16 LUFS Loudness Mastering** (`-1.0 dBTP` soft-knee limiter), **Auto-Ducking BGM** (3 built-in warm filtered procedural presets + drag-and-drop custom local audio files + continuous visual ducking automation envelope), and a dedicated **Track 4 SFX Lane** with 7 built-in studio sound effects (`Intro Chime`, `Whoosh`, `Key Point Ding`, `Pop`, `Applause`, `Typing`, `Riser`), 1-click quick insert chips, and direct drag-and-drop custom audio file support.
  - Added **Smart Paste & Auto-Split Script** (`主播：… / 嘉宾：…` speaker auto-detection or long-article multi-speaker chunking), batch pause/overlap controls, per-card split/reorder actions, **per-turn Emotion Controls** (Azure Speech SSML styles `@cheerful`/`@gentle`/etc. and Fish Audio inline emotion tags `[sigh]`/`[excited]`/`[温柔缓慢]`), **In-App Shownotes Live Preview**, and one-click export of mastered **Podcast MP3 (-16 LUFS)**, **Standalone Offline Shownotes HTML**, and **Per-Turn Split MP3 Batch**.
- **Scenario Audio Post-Processing Pipeline (`tts-core::audio_post`) & MCP Automation (`edge-tts-mcp`)**:
  - Added pure-Rust `tts-core::audio_post` primitives: MPEG Layer III frame scanner/slicer, edge silence trimming, controllable silence insertion, per-item/page/ID MP3 batch splitter (`export_split_mp3_batch`), gated LUFS loudness normalization (`normalize_pcm_lufs`), envelope-following BGM ducking mixer (`mix_pcm_with_ducking`), and 16-bit PCM WAV encoder.
  - Added 3 Scenario & Podcast automation tools to `edge-tts-mcp` (`list_scenario_projects`, `save_scenario_project`, `synthesize_scenario_project`) sharing `Documents/VoxFoundry/scenarios/` with Desktop and supporting per-turn emotions, crosstalk pauses, per-item MP3 splitting, and automatic MCP History Drawer logging.
  - Guarded global main-editor keyboard shortcuts (`Space`, `←`/`→`) whenever a Scenario Studio modal or non-docs tab is active.

### 更新说明
- **场景 2 · AI 播客多轨工作台（`PodcastMultitrackStudio` + `PodcastTimeline`）正式上线**：
  - 上线第二款专属场景工作台，支持 **动态多人多轨**（按角色卡司自动生成 `A1` / `A2` / `A3`… 独立音轨，支持自由增删角色并自动安全归属台词，全引擎音色兼容），并与场景 1 共享 `DialogueTurn[]` 数据，支持一键无损切换至「聊天视图」。
  - 全新打造类 OpenFilm / NLE 专业 **高分 `<canvas>` 多轨时间轴**：配备独立走带控制栏（回起点 / ±5s / 并行合成进度播放 / `MM:SS.ff` 时间码 / 实时 `OUT` 电平表 / 100%–400% 缩放）、指针捕获丝滑拖拽擦洗与悬浮时间码、真实镜像波形片段、**时间轴直接拖拽音频片段**（支持第 1 段片头留白、换人自然停顿、**负值插话重叠** `-2500ms` 以及跨片段拖拽重排），以及播放中实时热切换分轨静音。
  - 内置 **-16 LUFS 播客响度标准**（`-1.0 dBTP` 软限幅）、**BGM 自动压低（Ducking）**（3 款温暖低通滤波内置铺底 + 支持直接拖入本地音频文件替换 + 连续压低包络曲线可视化），以及独立的 **音效轨（SFX）**（内置开场提示音 / 转场扫风 / 划重点叮 / 气泡弹窗 / 轻快掌声 / 键盘敲击 / 悬念转折 7 款音效，支持轨道内一键快捷插入与直接拖入本地音效文件）。
  - 新增 **粘贴长文 / 剧本智能拆稿**（自动识别 `主播：… / 嘉宾：…` 角色前缀或把大段文章智能拆分为多人轮读）、统一停顿/插话批量设置、单卡拆分与快捷排序、**逐句情绪控制**（Azure Speech 情绪风格下拉与 Fish Audio 行内情绪标签快捷插入）、**应用内 Shownotes 独立网页实时预览**，以及一键导出 **播客 MP3 (-16 LUFS)**、**离线 Shownotes 网页包** 与 **按段拆分 MP3**。
- **场景级音频后处理底座（`tts-core::audio_post`）与 MCP 场景自动化**：
  - 在纯 Rust `tts-core` 中新增 `audio_post` 模块，补齐 MP3 帧级扫描切片、首尾气口静音紧缩、可控静音拼接、按段批量拆分 MP3（`export_split_mp3_batch`）、`-16 LUFS` 响度归一化与语音包络 BGM Ducking 混音能力。
  - 为 `edge-tts-mcp` 新增 3 个场景自动化工具（`list_scenario_projects`、`save_scenario_project`、`synthesize_scenario_project`），与桌面端共享 `Documents/VoxFoundry/scenarios/` 目录，AI Agent 可直接生成多人播客/对话工程、指定逐句情绪与插话停顿、按段拆分 MP3 并自动记入桌面端「MCP 历史抽屉」。
  - 修复在场景中心或专属工作台内按空格 / 方向键穿透触发首屏文档播放的问题。

## v1.1.2

### What's Changed
- **Chat Dialogue Studio Polish & Built-In MP4 Audio Fix**:
  - Fixed built-in WebCodecs MP4 export audio playback on macOS/QuickTime/iOS by resampling decoded audio to 48kHz stereo via `OfflineAudioContext`, stripping unexpected ADTS headers, and injecting a clean ISO 14496-3 2-byte AAC-LC `AudioSpecificConfig` (`0x11 0x90`) instead of relying on wrapped CoreAudio cookies.
  - Upgraded the exported 9:16 MP4 frame with an authentic skin-matched bottom chat input bar & Home Indicator, and fixed the exported standalone HTML share page to maintain a full realistic phone height (`height: min(760px, 88vh)`) with status bar regardless of message count.
  - Upgraded character voice selection in Chat Dialogue Studio to the full `VoicePickerDropdown` (portaled to `document.body` at `360px` width with automatic viewport edge clamping & upward flip so it never clips inside sidebars or modals), and replaced the native rate `<select>` with a 5-step tactile pill bar.
  - Switched **Save Project**, **Export MP4 / MP3 / SRT**, and **Share HTML** to the native OS "Save As…" dialog with automatic Finder/Explorer file reveal, moved desktop scenario projects to the visible `Documents/VoxFoundry/scenarios/` folder, and added an **Open Folder** button in the project tab bar.
  - Fixed 60fps playhead sync + reliable inner-container auto-scrolling in Preview Mode so newly added bubbles always appear and scroll into view on time, upgraded status toasts to a floating top-center glass pill, and turned bubble play buttons into persistent loading spinners during synthesis.

### 更新说明
- **多皮肤聊天对话工坊体验打磨与内置 MP4 音轨修复**：
  - 彻底修复 macOS / QuickTime / iOS 下内置 WebCodecs 导出 MP4 无声问题：通过 `OfflineAudioContext` 统一重采样为 48kHz 立体声、自动剥离异常 ADTS 头，并强制写入标准 ISO 14496-3 2 字节 AAC-LC `AudioSpecificConfig`（`0x11 0x90`）。
  - 为导出的 9:16 MP4 画面补齐与当前皮肤一致的底部输入栏与 Home 指示条；修复导出单文件 HTML 分享页在消息较少时机身过矮的问题（固定真实手机比例 `height: min(760px, 88vh)` 并补齐状态栏）。
  - 角色音色升级为全局同款 `VoicePickerDropdown`（并通过 `createPortal` 挂载至 `document.body`、自动防视口右侧/底部裁切），语速切换升级为 5 档紧凑胶囊按钮组。
  - **保存工程**、**导出 MP4 / MP3 / SRT** 与 **分享独立网页** 全面接入系统原生「存储为…」目录与文件名选择弹窗并自动在 Finder/资源管理器中定位文件；桌面端工程默认保存目录迁移至可见的 `文稿/VoxFoundry/scenarios/`，顶部 Tab 栏新增「打开工程目录」快捷按钮。
  - 优化预览模式为 60fps 帧同步 + 内层容器自动滚到底部（解决编辑模式新发消息在预览中未滚动展示的问题），状态提示升级为顶部居中悬浮毛玻璃气泡，气泡播放按钮在合成期间持续显示旋转 Loading 直到完成。

## v1.1.1

### What's Changed
- **Scenario 1 · Multi-Skin Chat Dialogue Studio (`WeChatDialogueStudio`)**:
  - Launched VoxFoundry's first Purpose-Built Scenario Studio inside a smooth spring-animated **Modal Studio Window** (with visual preview cards in Scenario Center, placed cleanly below **Markdown Docs** in the sidebar).
  - Included **6 authentic chat skins & color palettes** (**WeChat Dark**, **WeChat Light**, **iMessage**, **QQ Classic**, **Slack Thread**, **Discord Voice**) with one-click live switching, customizable character voice cast (supporting Edge 310+ neural voices, offline local voice cloning, and BYOK cloud providers), per-character speech rates, and adjustable turn pauses.
  - Added both a **Horizontal Project Tab Bar** and a dedicated searchable **WeChat-style Conversation List**, inline double-click bubble editing, single-bubble instant audition with SHA-256 caching, and zero-dependency Web Audio **send / receive sound effects** (with mute toggle).
  - Added **Final Preview Mode** with a realistic phone/channel device frame, monotonic bubble-by-bubble progressive reveal synced to playback (zero flicker across pauses), and optional **WYSIWYG Live Edit inside Preview**.
  - Added **100% Built-in 9:16 HD MP4 Export** (powered by WebCodecs H.264 + AAC & lightweight `mp4-muxer`, zero external FFmpeg required), **One-Click Shareable Standalone Offline HTML** export, **Copy Script**, **MP3 / SRT** export, and **Save as Markdown Doc**.
- **Desktop Ergonomics & Compiler Fixes**:
  - Increased default desktop window size to `1560 × 940` to prevent toolbar wrapping on widescreen displays.
  - Fixed `scenarios.rs` Markdown compilation to emit explicit per-block `<!-- voice: ... -->` directives matching `tts-core`'s per-block parser semantics so multi-speaker dialogue synthesis never falls back to stale main-editor voices.

### 更新说明
- **场景 1 · 多皮肤聊天对话工坊（`WeChatDialogueStudio`）正式上线**：
  - 将场景中心移至左侧导航「Markdown 文档」下方，上线带视觉预览图的场景卡片，点击后以双向丝滑过渡动效的 **大尺寸独立弹窗** 打开专属工作台。
  - 内置 **6 套真实聊天场景与配色皮肤**（微信深色 / 微信浅色 / iMessage 蓝 / QQ 经典蓝 / Slack 职场群 / Discord 频道），支持自由增删角色、绑定全引擎音色（Edge / 本地离线克隆 / BYOK 云端）、独立语速与句间停顿。
  - 提供 **顶部横向工程 Tab 栏** + **左侧微信风格独立会话列表（支持搜索）**、单条气泡即时试听与 SHA-256 缓存标记、零依赖 Web Audio **发送/接收提示音效**（可一键静音）。
  - 上线 **「最终效果预览」** 模式：提供逼真手机/频道成品框、随音频单调递增逐条弹出高亮（停顿间隙零闪烁），并支持在预览框内直接点击改字与发消息的 **即时渲染编辑**。
  - 支持 **100% 软件内置 9:16 高清 MP4 导出**（基于 WebCodecs H.264 + AAC 与轻量 `mp4-muxer`，无需用户本机安装 FFmpeg）、**一键导出单文件离线 HTML 分享页**、复制对话文案、导出 MP3 / SRT 及另存为普通文档。
- **桌面端体验与编译修复**：
  - 调大默认主窗体尺寸至 `1560 × 940`，减少工具栏换行。
  - 修复 `scenarios.rs` 编译为 Markdown 时每条对话均显式输出 `<!-- voice: ... -->` 指令，彻底解决多角色整段合成回落到主界面旧音色的问题。

## v1.1.0

### What's Changed
- **Scenario Center Foundation & Independent Project Storage (Route 2 · Day 16)**:
  - Added a dedicated **Scenario Center** entry at the top of the left sidebar and mobile drawer navigation, completely isolated from **My Documents** and **Quick Reads** so scenario templates and working projects never clutter your document library.
  - Built the **Scenario Center** shell (`ScenarioCenterPanel`) across all 6 UI languages (`en`, `zh-CN`, `ja`, `ko`, `es`, `fr`) using a strict **ready-only** policy: unbuilt scenarios are never faked with placeholder cards or generic forms, and each Purpose-Built Studio will appear one by one only after it is implemented and approved.
  - Implemented independent Rust storage (`scenarios.rs`) persisting `ScenarioProject` JSON files under `<app_data_dir>/scenarios/<kind>/<id>.json` with atomic writes, path-traversal sanitization, a lossless `ScenarioProject` → `SynthesisBlock[]` / Markdown compiler adapter, and 5 non-blocking Tauri commands (`list_scenario_projects`, `get_scenario_project`, `save_scenario_project`, `delete_scenario_project`, `compile_scenario_project`), plus a `localStorage` fallback for browser previews.

### 更新说明
- **场景中心底座与独立工程存储（路线二 · Day 16）**：
  - 在左侧导航栏与移动端抽屉顶部新增独立的 **「场景中心」** 入口，与「我的文档」及「划词摘录」完全隔离，场景模板与中间工程绝不污染文档列表。
  - 上线 **场景中心** 基础界面（完整覆盖 6 语种界面），坚持 **「做完并验收一个才出现一个」** 原则：不渲染未开发场景的占位卡片，也不用通用表单冒充专属界面，后续每个专属工作台均在独立开发并验收通过后逐一上线。
  - 在 Rust 后端新增 `scenarios.rs` 独立存储模块，将 `ScenarioProject` 以原子写入方式保存在 `<app_data_dir>/scenarios/<kind>/<id>.json`（内置路径穿越防护、无损 `ScenarioProject` → `SynthesisBlock[]` / Markdown 编译适配层与 3 项单元测试），暴露 5 个异步非阻塞 Tauri 命令，并在网页预览模式下自动降级为 `localStorage`。

## v1.0.0

### What's Changed
- **Official v1.0.0 Stable Release** — completing the 15-day Route 1 foundation across macOS, Windows, Linux, Android, and MCP:
  - **Reliability & Performance Hardening**: Added HTTP connect/request timeouts (`10s` / `30s`) and 3-attempt backoff retry recovery to `EdgeTtsClient::list_voices`, refined retryable error classification (`is_retryable_error`) so cancellations never retry, pre-allocated exact MP3/cue assembly buffers for large 100+ block documents, and upgraded the disk audio cache (`audio_cache.rs`) to atomic temp-file writes to prevent partial-write corruption.
  - **Expanded Automated Test Coverage (54 Rust Tests)**: Added unit & offline integration tests across `tts-core` (150-block large document synthesis with pauses, duplicate-block deduplication, emotion-tag stripping, SSML locale inference, retry classification), `tts-mcp` (`list_voices` filtering, empty-text validation, cached `synthesize_markdown` MP3/SRT/VTT/cues output), and `audio_cache` (deterministic SHA-256 hashing, save/load/delete/clear roundtrips, LRU eviction, and corrupt-entry resilience).
  - **6-Language i18n, Accessibility & Web Demo Sync**: Verified 100% key parity across all 6 UI languages (`en`, `zh-CN`, `ja`, `ko`, `es`, `fr` — 241/241 keys), added global `:focus-visible` keyboard focus rings and `prefers-reduced-motion` support, and updated `apps/web-demo` to showcase `<voxfoundry-player>` keyboard shortcuts, multi-engine synthesis, R2 one-click publish, and MCP support.

### 更新说明
- **VoxFoundry v1.0.0 正式版发布** — 路线一（基础技术与能力底座）全平台圆满收官（macOS / Windows / Linux / Android / MCP）：
  - **可靠性与大文档性能加固**：为 `EdgeTtsClient` 增加 HTTP 连接与请求超时（`10s` / `30s`）及 `list_voices` 3 次退避重试；引入 `is_retryable_error` 精细区分可重试与终止错误；为 100+ 段落大文档预分配精确 MP3/Cue 缓冲区减少内存重分配；为磁盘音频缓存（`audio_cache.rs`）升级原子临时文件写入，杜绝异常中断导致的缓存损坏。
  - **自动化测试覆盖扩充至 54 项**：补齐 `tts-core`（150 段落大文档含停顿合成、重复块去重、情绪标签剥离、SSML 语种推断与重试分类）、`tts-mcp`（音色筛选、空文本拦截、离线缓存合成输出 MP3/SRT/VTT/cues）及 `audio_cache`（SHA-256 稳定性、读写删清、LRU 淘汰与损坏容错）自动化测试。
  - **6 语种校对、无障碍与 Web Demo 同步**：全量校验 6 国语言（中/英/日/韩/西/法共 241 项文案零缺失），新增全局 `:focus-visible` 键盘焦点框与 `prefers-reduced-motion` 减动效支持，并同步更新 `apps/web-demo` 展示 `<voxfoundry-player>` 快捷键、多引擎、R2 一键发布与 MCP 能力。

## v0.8.5

### What's Changed
- **Cloudflare R2 / S3 One-Click Upload & Embed Publish**:
  - Added a zero-dependency Rust AWS Signature Version 4 (`AWS4-HMAC-SHA256`) S3-compatible uploader (`s3_storage.rs`) supporting **Cloudflare R2**, **AWS S3**, **MinIO**, and any S3-compatible object storage (both path-style and virtual-hosted-style URLs) without increasing binary size.
  - Added **Settings → Cloud Storage (R2 / S3)** across all 6 UI languages (`en`, `zh-CN`, `ja`, `ko`, `es`, `fr`) with provider quick presets, local-only credential storage (`s3-storage-config.json`), Secret Access Key masking, configurable folder prefix & Public Base URL, optional `voxfoundry-player.js` bundling, and live **Test Connection** (`HeadBucket`) with latency and HTTP status reporting.
  - Added **One-Click Upload to R2 / S3 & Copy Embed** in the **Export** view: uploads `<slug>.mp3`, `<slug>.cues.json` (with `audioUrl` automatically patched to the public MP3 URL), and `voxfoundry-player.js`, automatically updates the Embed Base URL, copies the ready-to-embed `<voxfoundry-player>` HTML snippet to the clipboard, and displays clickable public file URLs.
- **Fish Audio BYOK Cloud TTS & Inline Emotion Tags**:
  - Added **Fish Audio** (`fish:*`) as a first-class BYOK cloud TTS provider in `tts-core` and **Settings → Cloud TTS (BYOK)** across all 6 UI languages, supporting custom `reference_id` community/cloned voices, model selection (`s1`), and live connection testing.
  - Added one-click inline emotion tag insertion (`[温柔缓慢]`, `[sigh]`, `[whispering]`, `[laughs]`, `[excited]`, `[sad]`) in the editor when using Fish Audio voices, while automatically stripping inline emotion tags for non-Fish engines and exported subtitles/preview text so transcripts stay clean.
- **Azure Speech SSML Emotion Styles & Intensity**:
  - Added configurable **Default Emotion Style** (`<mstts:express-as style="...">` such as `gentle`, `calm`, `cheerful`, `sad`, `angry`, `affectionate`, `narration-relaxed`, `serious`, `depressed`) and **Emotion Intensity** (`styledegree`) in Settings and the editor toolbar for Azure cloud voices.
  - Added per-provider cloud configuration cache fingerprinting in `tts-core` so changing Azure emotion styles or Fish Audio settings automatically invalidates only affected cloud blocks without wiping unrelated cache entries.

### 更新说明
- **Cloudflare R2 / S3 一键云端上传与嵌入发布**：
  - 在 Rust 后端新增零额外依赖的 AWS SigV4（`AWS4-HMAC-SHA256`）S3 兼容上传模块（`s3_storage.rs`），完整支持 **Cloudflare R2**、**AWS S3**、**MinIO** 及各类 S3 兼容对象存储（同时兼容 Path-Style 与 Virtual-Hosted 路径风格），保持客户端轻量体积。
  - 桌面端新增 **设置 → 云端存储 (R2 / S3)** 配置面板（完整覆盖 6 语种界面），支持一键切换 R2 / AWS S3 / MinIO 预设、密钥仅保存在本机（`s3-storage-config.json`）、Secret Key 遮罩开关、自定义目录前缀与公网域名、可选同步上传 `voxfoundry-player.js`，以及一键「测试连接」（返回延迟与 HTTP 状态码）。
  - 在「导出」页面上线 **一键上传至 R2 / S3 并复制嵌入码** 功能：自动上传 `<slug>.mp3`、已重写公网 `audioUrl` 的 `<slug>.cues.json` 与 `voxfoundry-player.js`，自动刷新嵌入代码基础地址并复制 `<voxfoundry-player>` 片段到剪贴板，同时展示可点击访问的公网文件链接。
- **新增 Fish Audio 云端语音引擎与行内情绪标签**：
  - 在 `tts-core` 与 **设置 → 云端语音 (BYOK)** 中新增 **Fish Audio**（`fish:*`，完整支持 6 语种界面），支持自定义添加社区/克隆音色 `reference_id`、模型配置（`s1`）与一键连接测试。
  - 使用 Fish Audio 音色时，编辑器支持快捷插入行内情绪标签（`[温柔缓慢]`、`[sigh]`、`[whispering]`、`[laughs]`、`[excited]`、`[sad]`）；切换至其他引擎或导出字幕/预览文本时自动剥离情绪标签，避免误读并保持字幕整洁。
- **Azure 语音新增 SSML 情绪风格与情绪强度**：
  - 为 Azure 云端音色新增 **默认情绪风格**（`gentle`、`calm`、`cheerful`、`sad`、`angry`、`affectionate`、`narration-relaxed`、`serious`、`depressed`）与 **情绪强度（`styledegree`）** 控制，并在编辑器中支持快捷切换。
  - 在 `tts-core` 中引入按云端引擎区分的缓存指纹机制，修改 Azure 情绪风格或 Fish Audio 配置后仅刷新受影响的云端段落缓存。

## v0.8.0

### What's Changed
- **Pluggable `TtsEngine` Abstraction & BYOK Cloud TTS Providers**:
  - Introduced the unified `TtsEngine` trait in `tts-core` implemented by Microsoft Edge Neural TTS, Local Voice Cloning, and three new Bring-Your-Own-Key (BYOK) commercial cloud providers: **OpenAI TTS** (`openai:*`, including OpenAI-compatible `/v1/audio/speech` endpoints), **MiniMax Speech** (`minimax:*` via `t2a_v2`), and **Azure Cognitive Services Speech** (`azure:*` via SSML REST API), all with sentence-aligned chunking and timing boundaries.
  - Added a dedicated **Settings → Cloud TTS (BYOK)** configuration panel (localized across all 6 UI languages) with local-only API key storage, model/base-URL/region selectors, password masking, and one-click live **Test Connection** reporting latency and MP3 payload size.
  - Integrated enabled cloud voices seamlessly into the **Voice Picker**, **Block Voice Popover** (new `Cloud` tab), **Batch Queue**, **Markdown `<!-- voice: ... -->` directives**, **Voice Preview**, and **Global Quick Read**.
- **Quick Read Floating Orb Polish**:
  - Fixed Quick Read orb audio export via native Rust command, speed-click dismiss behavior, and macOS multi-monitor orb positioning.
- **CI Maintenance**:
  - Removed the `Sync Release to Gitee` GitHub Actions workflow (`sync-gitee-release.yml`) which repeatedly timed out after 45 minutes on large release assets.

### 更新说明
- **可插拔 `TtsEngine` 引擎抽象与 BYOK 云端语音提供商**：
  - 在 `tts-core` 中引入统一的 `TtsEngine` trait 抽象，覆盖微软 Edge 神经网络语音、本地语音克隆以及三家全新 BYOK 商业云端引擎：**OpenAI TTS**（`openai:*`，兼容各类 `/v1/audio/speech` 中转服务）、**MiniMax Speech**（`minimax:*`，接入 `t2a_v2` 接口）与 **Azure Speech**（`azure:*`，接入 SSML REST API），均支持长文本按句切片与时间轴对齐。
  - 桌面端新增 **设置 → 云端语音 (BYOK)** 配置面板（完整覆盖 6 语种界面），API Key 仅保存在本机，支持模型/接口地址/区域配置、密钥遮罩切换以及一键「测试连接」（实时返回延迟与音频体积）。
  - 启用并保存后，云端音色自动出现在 **音色选择器**、**段落音色切换弹窗**（新增「云端」分组）、**批量队列**、**Markdown 音色指令**、**试听** 以及 **全局划词朗读** 中。
- **全局划词悬浮球体验修复**：
  - 修复划词悬浮球通过 Rust 导出音频、快速点击关闭以及 macOS 多显示器定位问题。
- **CI 流水线精简**：
  - 移除因大体积附件同步频繁触及 45 分钟超时上限的 `Sync Release to Gitee`（`sync-gitee-release.yml`）工作流。

## v0.7.1

### What's Changed
- **Fix macOS Floating Orb Surfacing / Flashing Main Window on Button Clicks**: Explicitly call `NSWindow`'s `_setPreventsActivation:YES` (verified via `respondsToSelector:`) when converting the Quick Read orb to a non-activating `NSPanel` and on every orb presentation — because macOS AppKit does not flip `_preventsActivation` when `NSWindowStyleMaskNonactivatingPanel` is mutated post-init, causing WindowServer to activate `NSApplication` and flash/surface the main window on click. Combined with the lock-free main-window focus guard, clicking any orb control (Play/Pause, Speed, More menu, Switch Voice, Close) now stays 100% non-activating with zero main-window flash.

### 更新说明
- **彻底修复 macOS 点击悬浮球按钮闪现/弹出主窗体的问题**：在将划词悬浮球转换为非激活 `NSPanel` 以及每次展示时显式调用 `_setPreventsActivation:YES`（带 `respondsToSelector:` 安全检查），解决 macOS AppKit 在窗口初始化后修改 `styleMask` 不会同步翻转 `_preventsActivation` 导致 WindowServer 仍激活应用并闪现主窗体的根因；配合无锁主窗体后台守卫，点击悬浮球任意按钮（播放/暂停、倍速、更多菜单、切换音色、关闭）均做到零闪现、不抢焦点。

## v0.7.0

### What's Changed
- **Mobile & Android Responsive Layout Overhaul**:
  - Added edge-to-edge `viewport-fit=cover`, dynamic viewport height (`100dvh`), safe-area inset padding (`safe-top` / `safe-bottom`), and `touch-action: manipulation` across Android portrait and tablet viewports without altering desktop ergonomics.
  - Replaced the fixed desktop sidebar on mobile (`< md`) with a slide-over Navigation & Document Drawer (`44px` touch targets) and a single-row compact top bar with quick access to **Voice & Audio** controls and **Synthesize**.
  - Added a segmented **Editor / Preview** switcher on portrait & narrow tablet screens (`< lg`) so writing and synced reading each get full viewport height.
- **Collapsible Bottom Sheets & Compact Player Bar**:
  - Introduced a compact persistent mobile player bar (`44px` Play/Pause, inline progress & sentence counter, speed pill, expand handle) paired with a collapsible **Player & Quick Export Bottom Sheet** (touch-friendly waveform scrubber, large Prev/Play/Next transport controls, and one-tap MP3 / SRT / Web Bundle export).
  - Converted **Settings**, **Voice Picker**, **Block Voice Popover**, **Record My Voice**, and **Help** modals into mobile bottom sheets with drag handles, horizontal scrollable Settings tabs on phones, and larger touch targets, localized across all 6 UI languages (`en`, `zh-CN`, `ja`, `ko`, `es`, `fr`).

### 更新说明
- **移动端与 Android 响应式布局全面升级**：
  - 启用 `viewport-fit=cover`、`100dvh` 动态视口高度、安全区留白（`safe-top` / `safe-bottom`）与触控防双击缩放优化，完美适配 Android 全面屏竖屏及平板视口，桌面端体验零回归。
  - 移动端（`< md`）将固定侧边栏升级为可滑出式「导航与文档列表」抽屉（44px 触控热区），顶栏精简为单行紧凑布局，一键唤起「音色与音频设置」与「开始合成」。
  - 竖屏与窄平板（`< lg`）新增「文稿编辑 / 朗读预览」分段切换栏，编辑与逐句同步朗读均可独享全屏高度。
- **可折叠底部抽屉与紧凑型播放栏**：
  - 移动端底部升级为紧凑播放栏（44px 播放/暂停、进度与句数显示、倍速按钮、展开箭头），点击即可拉起「播放器与快捷导出」底部抽屉，提供大热区波形拖拽、上一句/下一句切句控制与 MP3 / SRT / 离线网页包一键导出。
  - 将「设置」、「音色选择」、「段落音色切换」、「录制我的音色」与「使用帮助」全面适配为移动端底部抽屉（设置页在手机端自动切换为横向可滚动胶囊导航栏），完整覆盖 6 语种界面。

## v0.6.4

### What's Changed
- **Quick Read Local Voice Cloning Support & Header Voice Sync**: Upgraded `quick_read_synthesize` to the full multi-engine pipeline (`synthesize_markdown_document_full`) with local voice routing (`local:<id>`), `ActiveLocalRequestGuard` idle protection, and custom pronunciation rules; selecting a voice in the main Header now automatically syncs the matching language's Quick Read voice (syncing both ZH & EN when selecting a local cloned voice, while keeping Japanese/Korean Edge fallbacks), added **My Voices** to `Settings → Quick Read`, and display friendly local voice names in the floating orb.
- **App-Wide Click Responsiveness & Main-Thread Offloading (macOS / Desktop)**:
  - Offloaded 18 heavy disk/subprocess Tauri commands (`load_doc_audio_cache`, `get_audio_cache_stats`, `detect_local_hardware`, `list_local_models`, `get_local_model_storage_stats`, `get_mcp_server_info`, `list_mcp_history`, local voice profile I/O, etc.) off the UI main thread via `async fn` + `spawn_blocking`.
  - Added a 4px pointer-movement threshold before invoking native `startDragging()` on the Header, Sidebar, and Floating Orb plus `data-no-drag` on the Header controls bar so clicks near button edges are never swallowed by macOS drag loops.
  - Throttled audio playback `setCurrentTime` updates to ~15fps (cutting root `<App />` re-renders by 75% during playback), debounced document `localStorage` persistence, fixed `VoicePickerDropdown` star-click search reset & focus-blur click drops, and added a lock-free `main_focused` atomic guard in `quick_read.rs` to eliminate synchronous main-thread geometry queries on double-click/drag inside the studio.

### 更新说明
- **划词配音全面支持「我的声音」并与顶栏音色联动**：后端 `quick_read_synthesize` 升级为完整多引擎管线，正式支持 `local:<id>` 本地克隆音色、空闲回收保护锁与自定义发音词典；在主窗口 Header 切换音色时自动同步更新对应语种的划词音色（选中本地个人音色时同步中/英文，保留日/韩语微软兜底），「设置 → 划词配音」现可直接选择「我的声音」，悬浮球正确显示个人音色名称。
- **全软件点击流畅度与防吞点击深度优化**：
  - 将 18 个涉及磁盘遍历、音频缓存读写与子进程探测的同步 Tauri 命令全部异步化并移至后台线程池（`spawn_blocking`），彻底消除切换文档、打开设置和窗口获焦时的主线程卡顿。
  - 顶栏、侧栏与悬浮球的窗口拖拽改为 **移动 ≥ 4px 阈值后触发**，并为顶栏右侧控件区增加 `data-no-drag`，避免点击按钮边缘或语言切换器时误触发系统拖拽吞掉点击。
  - 播放期间进度同步节流至 ~15fps（大幅降低主界面重渲染开销），文档持久化增加 300ms 防抖；修复音色下拉框点击收藏清空搜索词及失焦丢点击问题；划词监听器新增无锁前台焦点判断，消除在主窗口内连点/微拖时的主线程几何查询开销。

## v0.6.3

### What's Changed
- **Automatic Chinese Number & Date Normalization (Local Voice Cloning)**: Built-in zero-dependency text normalization in the local TTS server converts dates (`2026-12-22`, `2025.01 - 2025.05`, `2024.12`), clock times (`08:05`), percentages (`98.5%`), numeric ranges (`3-5`), and numbers (`15`, `0`, `4820`) inside Chinese sentences into natural Mandarin words so bilingual F5-TTS never reads them in English, while leaving pure English sentences and technical identifiers (`MP3`, `v0.6.3`) untouched.
- **Custom Pronunciation Rules & Dictionary (`Settings → Pronunciation Rules`)**: Added a unified pronunciation replacement engine in `tts-core` (shared across Microsoft Edge TTS and local cloned voices) with a dedicated Settings panel featuring one-click preset packs (**Chinese Digits 0–9 & Symbols**, **Common Tech Terms**), custom match/replacement rules with case-sensitivity toggle, live spoken preview, and automatic cache fingerprint invalidation — without modifying your original Markdown or subtitles.

### 更新说明
- **本地克隆中文数字与日期自动规范化**：本地推理服务内置零依赖中文文本规范化，自动将中文句子中的日期（`2026-12-22`、`2025.01 - 2025.05`、`2024.12`）、时间（`08:05`）、百分比（`98.5%`）、区间（`3-5`）与数字（`15`、`0`、`4820`）转为自然中文读法，彻底解决 F5-TTS 把中文里的数字/日期读成英文的问题；同时完整保留纯英文句子与 `MP3`、`v0.6.3` 等专有格式。
- **自定义发音规则与词典（`设置 → 发音规则与词典`）**：在 `tts-core` 新增统一发音替换引擎（同时支持微软 Edge TTS 与本地克隆音色），设置页提供一键导入预设包（**逐位数字 0~9 与符号**、**常见英文词/品牌**）、自定义替换词与大小写开关、实时效果预览，以及修改规则后自动刷新缓存——仅改变实际朗读发音，不改动原文和字幕显示。

## v0.6.2

### What's Changed
- **Smart Block Splitting & Long-Block Notice**: Automatically detects overly long single Markdown blocks (≥ 600 characters, such as pasted articles with single newlines) and shows an inline banner with a one-click **Smart Split** button to break them into clean ~220–280 char paragraphs — unlocking per-block SHA-256 incremental caching, faster edits, and per-paragraph voice mixing.
- **Bulletproof Local Engine Startup**: Dynamically binds a guaranteed-free loopback port (eliminating `Address already in use` / stale port `18923` startup failures), enables `.no_proxy()` on local HTTP requests so system proxies/VPNs never intercept `127.0.0.1`, extends cold-start health checks to 15s, and surfaces real `server.log` diagnostics if startup ever fails.

### 更新说明
- **超长单段自动提醒 + 一键智能分块**：当文档中存在单段超过 600 字的段落块（如直接粘贴的无空行长文）时，编辑器顶部自动弹出提醒并提供 **「一键智能分块」** 按钮，自动保留标题/音色指令并按句末标点拆分为约 220–280 字的规范段落，立刻开启段落级 SHA-256 增量缓存与更快的局部修改。
- **本地引擎启动防冲突加固**：改用系统动态分配空闲回环端口（彻底消除端口 `18923` 被残留进程占用导致 `did not become healthy` 的问题），本地请求强制跳过系统代理（避免 Clash/Surge/VPN 拦截 `127.0.0.1`），健康检查等待延长至 15 秒并在失败时直接展示 `server.log` 真实原因。

## v0.6.1

### What's Changed
- **Long-Article Local Voice Synthesis Fix**: Split large single-block documents (e.g. 4,000+ character pasted articles without blank lines) inside `LocalTtsClient` into ~160-character sentence-aligned HTTP chunks, preventing 5-minute HTTP request timeouts and producing accurate per-chunk sentence timing boundaries for highlight sync.
- **Idle Auto-Unload Safety Guard**: Added `ActiveLocalRequestGuard` in the desktop backend so the background idle reaper never terminates the local TTS server while a long synthesis or preview is actively in flight, and refreshes the idle timer upon completion.
- **Local Engine Diagnostics Log**: Redirected managed local TTS server stderr to `local-tts/server.log` inside the Models Folder for easy troubleshooting.

### 更新说明
- **修复超长单段落本地克隆合成超时**：在 `LocalTtsClient` 中新增按句末自动切分（约 160 字/块）的逐块合成与拼接机制，即使粘贴 4,000+ 字无空行的整篇长文也不会触发单次请求超时，同时显著提升长文逐句高亮的时间戳精准度。
- **修复空闲自动回收误杀正在合成的进程**：为桌面端本地推理请求加上 `ActiveLocalRequestGuard` 并发计数保护锁，确保长文合成期间绝不会触发 5 分钟空闲卸载，并在合成结束后刷新空闲计时。
- **新增本地引擎诊断日志**：本地推理服务的错误日志自动写入模型目录下的 `server.log`，方便排查问题。

## v0.6.0

### What's Changed
- **Local Voice Cloning & On-Demand Model Manager (Offline Personal Voices)**: Added a new **Settings → Local Voice & Clone** panel with automatic hardware detection (Apple Silicon MLX / CUDA / CPU), one-click isolated runtime + 8-bit quantized model weight installation (`F5-TTS MLX` ~514 MB on Apple Silicon, `F5-TTS PyTorch` cross-platform), optional **Custom Local HTTP Endpoint** support (CosyVoice / Fish-Speech / GPT-SoVITS), global HuggingFace default with optional HF-Mirror switching, idle auto-unload memory protection, one-click **Open Models Folder**, and an optional **Clear Local Voice Models** checkbox inside Audio Cache management — keeping the core installer lightweight.
- **Record My Voice 3-Step Studio & My Voices Library**: Record a 10-second voice sample directly inside the app (with native macOS AVFoundation microphone capture + one-click OS Microphone Permissions shortcut) or import a local WAV/MP3 file, automatically trim silence and normalize loudness to 24kHz mono WAV, and manage personal voices across the top **Voice Picker**, **Voice Packs** gallery, and **Block Voice** popovers.
- **Multi-Engine Mixing, Smart Language Fallback & Regenerate**: Mix `local:<id>` personal voices with 310+ Microsoft Edge voices in the same Markdown script using `tts-core`'s new multi-engine router; added **Batch Block Voice Editing**, language-aware block voice recommendations + quick language/gender filter pills, automatic fallback to Edge voices (`ja-JP-NanamiNeural` / `ko-KR-SunHiNeural`) with an in-editor banner when a local ZH/EN voice encounters Japanese/Korean blocks, raw CBR MP3 frame output for accurate sentence-level highlight sync, and a one-click **Regenerate** button to bypass cache for fresh takes.
- **macOS Click Responsiveness & Popover Performance**: Eliminated synchronous main-thread calls inside the macOS `CGEventTap` mouse-up callback, enabled `acceptFirstMouse` on the main window, removed header `data-tauri-drag-region` click interception, and optimized `BlockVoicePopover` rendering so every button responds cleanly on the first click.

### 更新说明
- **本地声音克隆与按需模型管理（离线复刻专属音色）**：在 **设置 → 本地语音与克隆** 新增硬件自动检测（Apple 芯片 MLX / CUDA / CPU）、一键隔离下载运行环境与 8-bit 量化权重（Apple Silicon 推荐 `F5-TTS MLX` 约 514 MB，跨平台支持 `F5-TTS PyTorch`）、高阶 **自定义本地 HTTP 服务**（支持对接 CosyVoice / Fish-Speech / GPT-SoVITS）、默认官方 HuggingFace 源并可选 HF-Mirror 镜像加速、空闲自动卸载释放内存、**打开模型目录** 快捷入口，以及在「常规与路径 → 音频缓存」新增 **同时清空本地语音模型缓存** 选项——主安装包依然保持轻量。
- **「录制我的音色」3 步向导与个人音色库**：内置 10 秒干声直录（支持 macOS 原生 AVFoundation 麦克风采集与一键跳转系统麦克风权限设置）或导入本地 WAV/MP3，自动静音裁剪与 24kHz 响度归一化，音色档案与模型解耦；个人音色全面接入顶部音色下拉、**语音包**页面与单段落音色切换弹窗。
- **多引擎混排、语种智能兜底与一键重新生成**：`tts-core` 支持同一篇 Markdown 中将 `local:<id>` 个人音色与 310+ 微软 Edge 音色无缝混排；新增段落 **批量改音色**、按段落语种智能推荐音色与语种/性别快捷筛选胶囊、本地中英模型遇到日/韩语段落时自动切回微软 Edge 对应语种音色并顶部提醒、纯裸 MPEG 帧对齐确保逐句高亮精准跟随，以及右上角 **重新生成** 按钮（跳过缓存重新抽卡）。
- **macOS 全局点击流畅度修复**：彻底解除 `CGEventTap` 鼠标抬起回调对主线程的同步阻塞，主窗口开启 `acceptFirstMouse`，移除顶栏按钮区拖拽拦截并优化音色弹窗渲染，解决此前部分按钮需要点击两次的卡顿问题。

## v0.5.1

### What's Changed
- **Editor & Player Keyboard Shortcuts**: Added unified keyboard shortcuts across the desktop app and exported `<edge-tts-player>` — `⌘/Ctrl+Enter` to synthesize, `Space`/`K` to play/pause, `←`/`→` (`J`/`L`, `[`/`]`) for previous/next sentence, `Shift+←`/`→` to seek ±5s, `-`/`+`/`0` to adjust/reset playback speed, and `?`/`⌘/` for the in-app shortcuts guide.
- **Sentence Transport & Auto-Scroll**: Added Previous/Next sentence buttons and an active sentence counter to the bottom player bar, with smooth auto-scrolling to keep the active sentence visible in the live reader preview.
- **Smoother 60fps Waveform Scrubbing**: Upgraded real MP3 playback to `requestAnimationFrame` 60fps playhead sync and pointer-capture drag scrubbing with a live playhead indicator and hover/scrub tooltip showing the exact timestamp and sentence snippet.
- **Subtitle Export Polish (SRT / VTT)**: Added `SubtitleOptions` (`to_srt_with_options` / `to_vtt_with_options`) in `tts-core` and a **Subtitle Export Options & Live Preview** panel in the Export tab — featuring CJK-aware line wrapping (`No wrap / 32 / 42 / 60`), overlapping timestamp clamping, `-->` sanitization, optional trailing punctuation stripping, UTF-8 BOM toggle (for Premiere Pro / CapCut / Windows), live SRT/VTT preview, and one-click copy across all 6 UI locales.

### 更新说明
- **编辑器与播放器快捷键**：桌面端及导出的 `<edge-tts-player>` 统一支持快捷键：`⌘/Ctrl+Enter` 开始合成、`Space`/`K` 播放/暂停、`←`/`→`（或 `J`/`L`、`[`/`]`）切换上一句/下一句、`Shift+←`/`→` 快退/快进 5 秒、`-`/`+`/`0` 调节/重置倍速、`?`/`⌘/` 打开快捷键一览。
- **逐句跳转与预览跟随**：底部播放栏新增上一句/下一句按钮与当前句计数，播放或快捷键切句时右侧阅读预览自动平滑滚动高亮当前句。
- **60fps 流畅波形拖拽**：真实音频播放升级为 `requestAnimationFrame` 60fps 播放头同步，波形条支持 Pointer Capture 拖拽定位，拖动与悬停时实时显示垂直播放头线、精确时间点与对应句子预览气泡。
- **字幕导出全面打磨（SRT / VTT）**：在 `tts-core` 新增 `SubtitleOptions`，并在导出页新增「字幕导出设置与实时预览」面板，支持中英文视觉宽度智能换行（`不换行 / 32 / 42 / 60`）、重叠时间戳自动修正、`-->` 符号转义、可选去除句尾标点、UTF-8 BOM 开关（兼容 Premiere / 剪映）、SRT/VTT 实时预览与一键复制（完整覆盖 6 语种界面）。

## v0.5.0

### What's Changed
- **True Multi-Document Batch Queue**: Upgrade the Batch Queue tab to synthesize multiple Markdown documents in one click with document selection, `.md` / `.txt` batch import, overall progress banner, and real-time per-document progress bars.
- **Cooperative Cancellation & Block Progress Streaming**: Add `TtsError::Cancelled`, `SynthesisProgress`, and `synthesize_markdown_document_with_progress` in `tts-core` plus Tauri commands (`start_batch_synthesis`, `cancel_batch_synthesis`, `synthesize_batch_document`) emitting live `batch-doc-progress` events.
- **One-Click Batch Export & Retry**: Batch-export all completed documents as **MP3**, **MP3 + SRT + VTT**, or **Web Player Bundles** into a single folder with slug deduplication and one-click folder reveal; retry failed/cancelled docs or play completed docs directly.
- **6-Language i18n & Collapsible SHA-256 Inspector**: Full localization across `en`, `zh-CN`, `ja`, `ko`, `es`, `fr`, plus a collapsible SHA-256 block breakdown inspector for the active document.
- **CI Release & Gitee Sync Fixes**: Switch GitHub Release creation to `--generate-notes` for future releases and use `--force` on Gitee tag pushes to avoid tag-exists race failures.

### 更新说明
- **多文档批量合成队列**：全面升级「批量队列」标签页，支持多选文档、批量导入 `.md` / `.txt`、一键队列合成、全局进度条与单文档实时进度条。
- **Rust 级实时进度与随时取消**：在 `tts-core` 新增 `SynthesisProgress` 进度回调与 `AtomicBool` 协作取消机制，并通过 Tauri 实时推送 `batch-doc-progress` 事件。
- **一键批量导出与重试**：支持将已完成文档一键批量导出为 **MP3**、**MP3 + SRT + VTT** 或 **网页播放器整包**，自动处理重名并支持一键打开输出目录；支持单文档重试与直接试听。
- **6 语种界面与 SHA-256 明细折叠面板**：完整覆盖中/英/日/韩/西/法 6 种语言，保留可折叠的当前文档 SHA-256 段落块明细。
- **CI 发布与 Gitee 同步优化**：GitHub Release 默认启用 `--generate-notes`，并修复 Gitee 同步标签并发冲突问题。
