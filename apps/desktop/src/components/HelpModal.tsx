import { useEffect } from "react";
import {
  AlertTriangle,
  Cloud,
  Gauge,
  HelpCircle,
  Keyboard,
  Layers,
  ShieldCheck,
  X,
} from "lucide-react";
import type { LocaleCode } from "../i18n/locales";
import {
  CLOUD_PROVIDER_GUIDE,
  CLOUD_TTS_FAQS,
} from "../lib/cloudProviderGuide";

interface HelpModalProps {
  open: boolean;
  onClose: () => void;
  locale: LocaleCode;
}

export function HelpModal({ open, onClose, locale }: HelpModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isZh = locale === "zh-CN";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isZh ? "帮助与额度说明" : "Help & Usage Limits"}
        className="animate-sheet-up safe-bottom flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border shadow-2xl sm:max-h-[84vh] sm:rounded-2xl"
        style={{
          backgroundColor: "var(--bg-panel)",
          borderColor: "var(--border-ctrl)",
          color: "var(--text-primary)",
        }}
      >
        {/* Mobile Drag Handle */}
        <div className="flex shrink-0 justify-center pb-1 pt-2.5 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-[var(--border-ctrl)]" />
        </div>
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-4 py-3 sm:px-5 sm:py-4"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <div className="flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-[var(--accent-text)]" />
            <h2 className="text-sm font-semibold">
              {isZh ? "使用帮助 · 额度与批量说明" : "Help · Quotas, Rate Limits & Batch Guide"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:h-7 sm:w-7"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs leading-6">
          {/* Section 0: Keyboard Shortcuts */}
          <section
            className="rounded-xl border p-4"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Keyboard className="h-4 w-4 text-[var(--accent-text)]" />
              <span>
                {isZh ? "快捷键（编辑器与播放器）" : "Keyboard Shortcuts (Editor & Player)"}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2 text-[var(--text-secondary)]">
              <div className="flex items-center justify-between gap-2">
                <span>{isZh ? "开始合成当前文档" : "Synthesize document"}</span>
                <kbd className="rounded border border-[var(--border-ctrl)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  ⌘/Ctrl + Enter
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{isZh ? "播放 / 暂停" : "Play / Pause"}</span>
                <kbd className="rounded border border-[var(--border-ctrl)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  Space / K
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{isZh ? "上一句 / 下一句" : "Prev / Next sentence"}</span>
                <kbd className="rounded border border-[var(--border-ctrl)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  ← / → (J / L)
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{isZh ? "快退 / 快进 5 秒" : "Seek -5s / +5s"}</span>
                <kbd className="rounded border border-[var(--border-ctrl)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  Shift + ← / →
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{isZh ? "调节播放倍速 / 重置 1x" : "Playback speed / 1x"}</span>
                <kbd className="rounded border border-[var(--border-ctrl)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  - / + / 0
                </kbd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>{isZh ? "打开设置 / 快捷键帮助" : "Settings / Help"}</span>
                <kbd className="rounded border border-[var(--border-ctrl)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                  ⌘, / ?
                </kbd>
              </div>
            </div>
          </section>

          {/* Section 0b: Cloud TTS Provider Comparison & FAQ */}
          <section
            className="rounded-xl border p-4 space-y-3"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Cloud className="h-4 w-4 text-sky-400" />
              <span>
                {isZh
                  ? "语音引擎选型 · 各厂商特点与限制对比"
                  : "TTS Engine Guide · Provider Strengths & Limits"}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CLOUD_PROVIDER_GUIDE.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border p-2.5 text-[11px] leading-relaxed"
                  style={{
                    backgroundColor: "var(--bg-panel)",
                    borderColor: "var(--border-subtle)",
                  }}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate font-semibold text-[var(--text-primary)]">
                      {isZh ? item.nameZh : item.nameEn}
                    </span>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold leading-none ${item.badgeCls}`}
                    >
                      {item.badge}
                    </span>
                  </div>
                  <div className="mt-1 text-[10px] text-teal-400">
                    {isZh ? `适用：${item.bestForZh}` : `Best for: ${item.bestForEn}`}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[var(--text-secondary)]">
                    {isZh ? `特点：${item.prosZh}` : `Pros: ${item.prosEn}`}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                    {isZh ? `限制：${item.limitsZh}` : `Limits: ${item.limitsEn}`}
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
              <div className="text-[11px] font-semibold text-[var(--text-primary)]">
                {isZh ? "云端语音常见问答 (FAQ)" : "Cloud TTS FAQ"}
              </div>
              {CLOUD_TTS_FAQS.map((faq, idx) => (
                <div key={idx} className="text-[11px] leading-relaxed">
                  <div className="font-medium text-[var(--text-primary)]">
                    Q: {isZh ? faq.qZh : faq.qEn}
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    {isZh ? faq.aZh : faq.aEn}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 1: Quota & Free Tier */}
          <section
            className="rounded-xl border p-4"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-[var(--accent-text)]" />
              <span>
                {isZh ? "1. 免费额度与 API Key" : "1. Free Usage & API Keys"}
              </span>
            </div>
            <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
              {isZh ? (
                <>
                  <li>
                    内置微软 Edge 朗读神经语音（310+ 音色），<strong>无需 API Key、无需登录、没有固定字数配额</strong>。
                  </li>
                  <li>
                    该能力基于微软 Edge 公开朗读服务，适合个人创作、文章配音、播客制作、有声阅读和外语学习。
                  </li>
                  <li>
                    离线本地声音克隆（F5-TTS / Qwen3-TTS）与自带 Key 云端高拟真引擎（fal.ai、豆包、MiniMax、Fish Audio、ElevenLabs、OpenAI、Azure）均可在「设置 → 语音与引擎」中按需开启。
                  </li>
                </>
              ) : (
                <>
                  <li>
                    Uses Microsoft Edge&apos;s built-in Read Aloud neural voices (310+ voices) with <strong>no API key, no sign-in, and no fixed character quota</strong>.
                  </li>
                  <li>
                    Ideal for articles, podcasts, narration, and language learning.
                  </li>
                  <li>
                    Optional offline local engines (Kokoro / Sherpa-ONNX) and BYOK cloud providers (OpenAI / Azure / MiniMax) are planned for Phase 2.
                  </li>
                </>
              )}
            </ul>
          </section>

          {/* Section 2: Rate Limits & Concurrency */}
          <section
            className="rounded-xl border p-4"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Gauge className="h-4 w-4 text-[var(--accent-text)]" />
              <span>
                {isZh ? "2. 频率限制与防超时机制" : "2. Rate Limits & Reliability"}
              </span>
            </div>
            <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
              {isZh ? (
                <>
                  <li>
                    <strong>内置并发保护</strong>：多段文档最多同时并发 <strong>3 路</strong>合成，单段超时 25 秒且失败自动重试 1 次，避免短时间请求过密触发微软限流。
                  </li>
                  <li>
                    <strong>单段长度建议</strong>：每段建议控制在 <strong>1500 字以内</strong>。超长文稿请用空行自然分段，既能加速合成，也能让句级高亮更精准。
                  </li>
                  <li>
                    <strong>多语种注意</strong>：中文与英文混排时，优先选用支持多语种的音色（如 <code className="font-mono">zh-CN-YunxiNeural</code>、<code className="font-mono">en-US-AndrewMultilingualNeural</code>），或在英文段落前用 <code className="font-mono">&lt;!-- voice: ... --&gt;</code> 指定英文音色。
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <strong>Built-in throttling</strong>: Multi-block documents synthesize up to <strong>3 blocks concurrently</strong> with a 25s per-block timeout and 1 automatic retry to avoid triggering upstream rate limits.
                  </li>
                  <li>
                    <strong>Recommended block length</strong>: Keep each paragraph under <strong>~1,500 characters</strong> using blank lines so synthesis stays fast and cues align accurately.
                  </li>
                  <li>
                    <strong>Mixed languages</strong>: For bilingual docs, pick a multilingual voice (e.g. <code className="font-mono">en-US-AndrewMultilingualNeural</code>) or tag blocks with <code className="font-mono">&lt;!-- voice: ... --&gt;</code>.
                  </li>
                </>
              )}
            </ul>
          </section>

          {/* Section 3: Batch Synthesis & Incremental Cache */}
          <section
            className="rounded-xl border p-4"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <Layers className="h-4 w-4 text-[var(--accent-text)]" />
              <span>
                {isZh ? "3. 批量处理与增量缓存怎么用" : "3. Batch Synthesis & SHA-256 Cache"}
              </span>
            </div>
            <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
              {isZh ? (
                <>
                  <li>
                    <strong>批量导入</strong>：可直接把多个 <code className="font-mono">.md</code> / <code className="font-mono">.txt</code> 文件一次拖进窗口，自动创建多篇文档。
                  </li>
                  <li>
                    <strong>SHA-256 增量合成</strong>：每个段落根据「清洗后正文 + 音色 + 语速 + 音调」生成哈希。修改其中 1 段再点合成时，未改动段落直接命中缓存（右上角显示 <code className="font-mono">cached / new</code>），只重新请求改动部分，大幅减少重复请求。
                  </li>
                  <li>
                    <strong>自动清洗噪声</strong>：Markdown 徽章、图片、裸 URL、分割线 <code className="font-mono">---</code>、表格分隔行、代码块和 HTML 标签会自动跳过，不浪费请求也不会念出代码符号。
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <strong>Drag-and-drop import</strong>: Drop one or multiple <code className="font-mono">.md</code> / <code className="font-mono">.txt</code> files anywhere on the window to create documents immediately.
                  </li>
                  <li>
                    <strong>SHA-256 incremental sync</strong>: Each block is hashed by (text, voice, rate, pitch). Editing one paragraph only re-synthesizes that block and reuses cached audio for the rest.
                  </li>
                  <li>
                    <strong>Automatic Markdown cleaning</strong>: Badges, images, bare URLs, horizontal rules, table dividers, fenced code blocks, and HTML tags are stripped automatically before synthesis.
                  </li>
                </>
              )}
            </ul>
          </section>

          {/* Section 4: Troubleshooting */}
          <section
            className="rounded-xl border p-4"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <AlertTriangle className="h-4 w-4 text-[var(--accent-text)]" />
              <span>
                {isZh ? "4. 遇到报错或限流怎么办？" : "4. Troubleshooting"}
              </span>
            </div>
            <ul className="list-disc space-y-1 pl-4 text-[var(--text-secondary)]">
              {isZh ? (
                <>
                  <li>
                    偶发 <code className="font-mono">403</code> 或超时：通常为短时限流或网络波动，稍等 5–10 秒再点「开始合成」（已合成成功的段落会命中缓存，不会重跑）。
                  </li>
                  <li>
                    超长万字文稿：建议拆分为 2–3 篇文档分别合成与导出，体验更稳。
                  </li>
                  <li>
                    若微软接口协议变更：按 <code className="font-mono">⌘,</code> 打开「设置 → 关于」检查自动更新即可获取修复版本。
                  </li>
                </>
              ) : (
                <>
                  <li>
                    Occasional <code className="font-mono">403</code> or timeout: Wait 5–10 seconds and click Synthesize again. Already-completed blocks stay cached.
                  </li>
                  <li>
                    Very long manuscripts (10,000+ words): Split into 2–3 documents for faster synthesis and smaller MP3 bundles.
                  </li>
                  <li>
                    Upstream protocol changes: Press <code className="font-mono">⌘,</code> → About to check for automatic updates.
                  </li>
                </>
              )}
            </ul>
          </section>

          {/* Section 5: Commercial Use & Voice Rights */}
          <section
            className="rounded-xl border p-4"
            style={{
              backgroundColor: "var(--bg-ctrl)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              <span>
                {isZh
                  ? "5. 商用与版权说明（如 YouTube / B站博主、播客、商业视频）"
                  : "5. Commercial Use & Voice Rights (YouTube, Podcasts, Client Work)"}
              </span>
            </div>
            <ul className="list-disc space-y-1.5 pl-4 text-[var(--text-secondary)]">
              {isZh ? (
                <>
                  <li>
                    <strong>音色下拉框「可商用」标签页</strong>：已自动筛选出可用于盈利视频/播客/商业项目的音色（包括云端付费 API 与本地 <strong>M5-TTS Apache-2.0</strong>），自动排除不可商用的引擎。
                  </li>
                  <li>
                    <strong>YouTube / B站 / 抖音开分成、接广告、带货、付费课程</strong>：推荐使用本地 <strong>M5-TTS（普通电脑 CPU 可跑）</strong>、<strong>VoxCPM2（48kHz 旗舰，需独显或 16GB+ Mac）</strong>（均为 Apache-2.0 可商用），或 <strong>云端 BYOK 付费版</strong>（豆包 3.0 / ElevenLabs 付费档 / MiniMax / Fish Audio / OpenAI / Azure）。<strong>不要使用</strong>微软 Edge TTS（无商用授权）和 F5-TTS（权重为 CC-BY-NC，禁止商用）。
                  </li>
                  <li>
                    <strong>个人听书 / 划词读文章 / 学习笔记（不盈利）</strong>：全部引擎均可自由使用。
                  </li>
                  <li>
                    <strong>克隆自己的声音 vs 克隆他人声音</strong>：克隆<strong>本人声音</strong>且使用可商用引擎即可合法商用；但未经书面授权克隆明星、配音演员或其他博主的声音发视频，无论模型协议如何均涉嫌侵权。
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <strong>“Commercial” tab in the Voice Picker</strong>: Automatically filters commercial-safe voices (paid Cloud BYOK APIs + local <strong>M5-TTS Apache-2.0</strong>) and excludes non-commercial engines.
                  </li>
                  <li>
                    <strong>Monetized YouTube, podcasts, sponsorships & paid courses</strong>: Use local <strong>M5-TTS (CPU-friendly)</strong>, <strong>VoxCPM2 (48kHz flagship, requires NVIDIA ≥8GB GPU or 16GB+ Apple Silicon Mac)</strong> (both Apache-2.0), or <strong>paid Cloud BYOK tiers</strong> (Doubao 3.0, ElevenLabs paid, MiniMax, Fish Audio, OpenAI, Azure). Avoid Edge TTS (no commercial grant) and F5-TTS (CC-BY-NC non-commercial weights).
                  </li>
                  <li>
                    <strong>Personal listening & non-monetized study</strong>: All engines are fine to use.
                  </li>
                  <li>
                    <strong>Voice rights ≠ model license</strong>: Cloning your own voice with a commercial-licensed engine is safe for commercial work, whereas cloning another person&apos;s voice without consent is infringement regardless of model license.
                  </li>
                </>
              )}
            </ul>
          </section>
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-between border-t px-5 py-3 text-[11px] text-[var(--text-muted)]"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span>
            {isZh
              ? "快捷键：⌘+Enter 合成 · Space 播放 · ←/→ 切句 · -/+ 倍速 · ⌘, 设置"
              : "Shortcuts: ⌘+Enter Synthesize · Space Play · ←/→ Sentence · -/+ Speed · ⌘, Settings"}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold transition hover:opacity-90"
            style={{
              backgroundColor: "var(--cta-bg)",
              color: "var(--cta-text)",
            }}
          >
            {isZh ? "知道了" : "Got it"}
          </button>
        </div>
      </div>
    </div>
  );
}
