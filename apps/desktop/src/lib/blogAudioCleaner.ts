import type { LocaleCode } from "../i18n/locales";

export type BlogSegmentKind =
  | "frontmatter"
  | "heading"
  | "paragraph"
  | "code"
  | "image"
  | "html-skip";

export interface BlogSegment {
  id: string;
  kind: BlogSegmentKind;
  raw: string;
  /** Clean spoken text (empty for non-spoken blocks unless user overrides) */
  spokenText: string;
  /** Heading level (1..6) for heading segments */
  headingLevel?: number;
  /** Language tag for fenced code blocks */
  codeLang?: string;
  /** Image alt text */
  imageAlt?: string;
  /** Image URL */
  imageUrl?: string;
  /** True when the cleaner skips this block by default */
  defaultSkipped: boolean;
  /** Effective skip state after user overrides */
  skipped: boolean;
  /** 1-based line range in original Markdown */
  startLine: number;
  endLine: number;
}

export interface BlogFrontmatterMeta {
  title?: string;
  date?: string;
  tags?: string[];
  description?: string;
}

export interface BlogCleanStats {
  hasFrontmatter: boolean;
  codeBlockCount: number;
  imageCount: number;
  otherSkippedCount: number;
  spokenSegmentCount: number;
  spokenCharCount: number;
  estimatedDurationSec: number;
}

export interface ParsedBlogDocument {
  title: string;
  frontmatter: BlogFrontmatterMeta;
  segments: BlogSegment[];
  stats: BlogCleanStats;
}

export type BlogEmbedFramework =
  | "html"
  | "astro"
  | "hugo"
  | "nextjs"
  | "wordpress";

export const BLOG_EMBED_FRAMEWORKS: Array<{
  id: BlogEmbedFramework;
  label: string;
}> = [
  { id: "html", label: "HTML" },
  { id: "astro", label: "Astro" },
  { id: "hugo", label: "Hugo" },
  { id: "nextjs", label: "Next.js" },
  { id: "wordpress", label: "WordPress" },
];

/**
 * Strip inline Markdown syntax so spoken narration sounds natural while
 * keeping technical terms, numbers, and punctuation intact.
 */
export function stripInlineMarkdownForSpeech(input: string): string {
  return (
    input
      // Remove HTML comments
      .replace(/<!--[\s\S]*?-->/g, "")
      // Remove inline images ![alt](url)
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      // Links [label](url) -> label
      .replace(/\[([^\]]+)\]\((?:[^()]+|\([^)]*\))*\)/g, "$1")
      // Reference links [label][ref] -> label
      .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
      // Inline code `foo` -> foo
      .replace(/`([^`]+)`/g, "$1")
      // Bold/italic/strike
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .replace(/~~([^~]+)~~/g, "$1")
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?;:]|$)/g, "$1$2")
      .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?;:]|$)/g, "$1$2")
      // Simple HTML tags
      .replace(/<\/?[a-zA-Z][^>]*>/g, "")
      // Blockquote / list markers at line start
      .replace(/^\s{0,3}>\s?/gm, "")
      .replace(/^\s*[-*+]\s+/gm, "")
      .replace(/^\s*\d+\.\s+/gm, "")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function parseFrontmatterFields(raw: string): BlogFrontmatterMeta {
  const meta: BlogFrontmatterMeta = {};
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed === "---" || trimmed === "+++") continue;
    const match = trimmed.match(/^([a-zA-Z0-9_-]+)\s*[:=]\s*(.+)$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    let val = match[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key === "title") {
      meta.title = val;
    } else if (key === "date" || key === "pubdate") {
      meta.date = val;
    } else if (key === "description" || key === "subtitle" || key === "summary") {
      meta.description = val;
    } else if (key === "tags" || key === "categories") {
      const cleaned = val.replace(/^\[/, "").replace(/\]$/, "");
      meta.tags = cleaned
        .split(",")
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    }
  }
  return meta;
}

function countReadableChars(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = text
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return cjk + latinWords;
}

function estimateSpeechSeconds(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latinWords = text
    .replace(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  // ~4.2 CJK chars/sec, ~2.6 English words/sec
  return cjk / 4.2 + latinWords / 2.6;
}

function isStandaloneImageLine(line: string): { alt: string; url: string } | null {
  const trimmed = line.trim();
  const mdImg = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/);
  if (mdImg) {
    return { alt: mdImg[1].trim(), url: mdImg[2].trim() };
  }
  const linkedImg = trimmed.match(
    /^\[!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\]\([^)]+\)$/,
  );
  if (linkedImg) {
    return { alt: linkedImg[1].trim(), url: linkedImg[2].trim() };
  }
  const htmlImg = trimmed.match(/^<img\b[^>]*src=["']([^"']+)["'][^>]*\/?>$/i);
  if (htmlImg) {
    const altMatch = trimmed.match(/\balt=["']([^"']*)["']/i);
    return { alt: altMatch?.[1]?.trim() ?? "", url: htmlImg[1].trim() };
  }
  return null;
}

/**
 * Parse a Markdown blog/newsletter post into structured spoken and silently-skipped
 * segments (Frontmatter, fenced code blocks, standalone images, HTML comments/HR).
 */
export function parseBlogMarkdown(
  rawMarkdown: string,
  skippedOverrides: Record<string, boolean> = {},
  fallbackTitle = "Untitled Post",
): ParsedBlogDocument {
  const lines = rawMarkdown.replace(/\r\n/g, "\n").split("\n");
  const segments: BlogSegment[] = [];
  let frontmatter: BlogFrontmatterMeta = {};
  let firstHeadingTitle = "";

  let i = 0;
  let segIndex = 0;

  const pushSegment = (
    seg: Omit<BlogSegment, "id" | "skipped">,
  ) => {
    const id = `blog-seg-${String(++segIndex).padStart(3, "0")}`;
    const skipped =
      typeof skippedOverrides[id] === "boolean"
        ? skippedOverrides[id]
        : seg.defaultSkipped;
    segments.push({ ...seg, id, skipped });
  };

  // 1. Optional YAML (---) or TOML (+++) Frontmatter at top
  if (lines.length > 0 && (lines[0].trim() === "---" || lines[0].trim() === "+++")) {
    const fence = lines[0].trim();
    let endIdx = -1;
    for (let j = 1; j < lines.length; j++) {
      if (lines[j].trim() === fence) {
        endIdx = j;
        break;
      }
    }
    if (endIdx > 0) {
      const rawFm = lines.slice(0, endIdx + 1).join("\n");
      frontmatter = parseFrontmatterFields(rawFm);
      pushSegment({
        kind: "frontmatter",
        raw: rawFm,
        spokenText: "",
        defaultSkipped: true,
        startLine: 1,
        endLine: endIdx + 1,
      });
      i = endIdx + 1;
    }
  }

  // 2. Walk remaining lines
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const codeLang = fenceMatch[2].trim().split(/\s+/)[0] || "";
      const startLine = i + 1;
      let j = i + 1;
      while (j < lines.length) {
        const closeTrim = lines[j].trim();
        if (
          closeTrim.startsWith(fenceChar.repeat(fenceLen)) &&
          closeTrim.replace(new RegExp(`\\${fenceChar}`, "g"), "").trim() === ""
        ) {
          break;
        }
        j++;
      }
      const endIdx = Math.min(j, lines.length - 1);
      const rawCode = lines.slice(i, endIdx + 1).join("\n");
      pushSegment({
        kind: "code",
        raw: rawCode,
        spokenText: "",
        codeLang,
        defaultSkipped: true,
        startLine,
        endLine: endIdx + 1,
      });
      i = endIdx + 1;
      continue;
    }

    // HTML comment block <!-- ... -->
    if (trimmed.startsWith("<!--")) {
      const startLine = i + 1;
      let j = i;
      while (j < lines.length && !lines[j].includes("-->")) {
        j++;
      }
      const endIdx = Math.min(j, lines.length - 1);
      pushSegment({
        kind: "html-skip",
        raw: lines.slice(i, endIdx + 1).join("\n"),
        spokenText: "",
        defaultSkipped: true,
        startLine,
        endLine: endIdx + 1,
      });
      i = endIdx + 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      pushSegment({
        kind: "html-skip",
        raw: line,
        spokenText: "",
        defaultSkipped: true,
        startLine: i + 1,
        endLine: i + 1,
      });
      i++;
      continue;
    }

    // Standalone image
    const img = isStandaloneImageLine(line);
    if (img) {
      pushSegment({
        kind: "image",
        raw: line,
        spokenText: img.alt,
        imageAlt: img.alt,
        imageUrl: img.url,
        defaultSkipped: true,
        startLine: i + 1,
        endLine: i + 1,
      });
      i++;
      continue;
    }

    // Heading (# .. ######)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const cleanHeading = stripInlineMarkdownForSpeech(headingMatch[2]);
      if (!firstHeadingTitle && level <= 2 && cleanHeading) {
        firstHeadingTitle = cleanHeading;
      }
      pushSegment({
        kind: "heading",
        raw: line,
        spokenText: cleanHeading,
        headingLevel: level,
        defaultSkipped: false,
        startLine: i + 1,
        endLine: i + 1,
      });
      i++;
      continue;
    }

    // Paragraph (accumulate until blank line or structural block)
    const startLine = i + 1;
    const paraLines: string[] = [line];
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j];
      const nextTrim = next.trim();
      if (
        !nextTrim ||
        /^(`{3,}|~{3,})/.test(nextTrim) ||
        /^#{1,6}\s+/.test(nextTrim) ||
        nextTrim.startsWith("<!--") ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(nextTrim) ||
        isStandaloneImageLine(next) !== null
      ) {
        break;
      }
      paraLines.push(next);
      j++;
    }
    const rawPara = paraLines.join("\n");
    const spokenPara = stripInlineMarkdownForSpeech(rawPara);
    pushSegment({
      kind: "paragraph",
      raw: rawPara,
      spokenText: spokenPara,
      defaultSkipped: spokenPara.length === 0,
      startLine,
      endLine: j,
    });
    i = j;
  }

  let hasFrontmatter = false;
  let codeBlockCount = 0;
  let imageCount = 0;
  let otherSkippedCount = 0;
  let spokenSegmentCount = 0;
  let spokenCharCount = 0;
  let estimatedDurationSec = 0;

  for (const seg of segments) {
    if (seg.skipped) {
      if (seg.kind === "frontmatter") hasFrontmatter = true;
      else if (seg.kind === "code") codeBlockCount++;
      else if (seg.kind === "image") imageCount++;
      else otherSkippedCount++;
    } else if (seg.spokenText.trim()) {
      spokenSegmentCount++;
      spokenCharCount += countReadableChars(seg.spokenText);
      estimatedDurationSec += estimateSpeechSeconds(seg.spokenText) + (seg.kind === "heading" ? 0.45 : 0.3);
    }
  }

  const title = frontmatter.title || firstHeadingTitle || fallbackTitle;

  return {
    title,
    frontmatter,
    segments,
    stats: {
      hasFrontmatter,
      codeBlockCount,
      imageCount,
      otherSkippedCount,
      spokenSegmentCount,
      spokenCharCount,
      estimatedDurationSec: Math.round(estimatedDurationSec),
    },
  };
}

/**
 * Compile non-skipped blog segments into clean Markdown with pause directives
 * for `tts-core` block-level SHA-256 synthesis.
 */
export function compileBlogSegmentsToSynthesisMarkdown(
  segments: BlogSegment[],
  voice: string,
): string {
  const chunks: string[] = [];
  let spokenIdx = 0;
  for (const seg of segments) {
    if (seg.skipped) continue;
    const text = seg.spokenText.trim();
    if (!text) continue;
    if (spokenIdx === 0 && voice.trim()) {
      chunks.push(`<!-- voice: ${voice.trim()} -->`);
    } else if (spokenIdx > 0) {
      chunks.push(
        seg.kind === "heading"
          ? "<!-- pause: 450ms -->"
          : "<!-- pause: 300ms -->",
      );
    }
    chunks.push(text);
    spokenIdx++;
  }
  return chunks.join("\n\n").trim();
}

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Generate ready-to-paste embed code for HTML, Astro, Hugo, Next.js, or WordPress.
 */
export function buildBlogEmbedCode(
  framework: BlogEmbedFramework,
  opts: {
    title: string;
    mp3Url: string;
    cuesUrl: string;
    playerJsUrl: string;
    theme?: "dark" | "light" | "auto";
  },
): string {
  const title = escapeAttr(opts.title);
  const mp3Url = opts.mp3Url;
  const cuesUrl = opts.cuesUrl;
  const playerJsUrl = opts.playerJsUrl;
  const theme = opts.theme ?? "dark";

  switch (framework) {
    case "html":
      return [
        `<script src="${playerJsUrl}" defer></script>`,
        `<voxfoundry-player`,
        `  src="${mp3Url}"`,
        `  cues="${cuesUrl}"`,
        `  title="${title}"`,
        `  theme="${theme}"`,
        `></voxfoundry-player>`,
      ].join("\n");

    case "astro":
      return [
        `---`,
        `// Place inside your Astro blog post layout (.astro)`,
        `---`,
        `<script is:inline src="${playerJsUrl}" defer></script>`,
        `<voxfoundry-player`,
        `  src="${mp3Url}"`,
        `  cues="${cuesUrl}"`,
        `  title="${title}"`,
        `  theme="${theme}"`,
        `></voxfoundry-player>`,
      ].join("\n");

    case "hugo":
      return [
        `{{/* Save as layouts/shortcodes/voxfoundry.html or paste into post HTML */}}`,
        `<script src="${playerJsUrl}" defer></script>`,
        `<voxfoundry-player`,
        `  src="${mp3Url}"`,
        `  cues="${cuesUrl}"`,
        `  title="${title}"`,
        `  theme="${theme}"`,
        `></voxfoundry-player>`,
      ].join("\n");

    case "nextjs":
      return [
        `"use client";`,
        `import Script from "next/script";`,
        ``,
        `export function ArticleAudioPlayer() {`,
        `  return (`,
        `    <>`,
        `      <Script src="${playerJsUrl}" strategy="afterInteractive" />`,
        `      <voxfoundry-player`,
        `        src="${mp3Url}"`,
        `        cues="${cuesUrl}"`,
        `        title="${title}"`,
        `        theme="${theme}"`,
        `      />`,
        `    </>`,
        `  );`,
        `}`,
      ].join("\n");

    case "wordpress":
      return [
        `<!-- WordPress Gutenberg: Add a "Custom HTML" block and paste below -->`,
        `<script src="${playerJsUrl}" defer></script>`,
        `<div class="voxfoundry-article-audio" style="margin: 1.25rem 0;">`,
        `  <voxfoundry-player`,
        `    src="${mp3Url}"`,
        `    cues="${cuesUrl}"`,
        `    title="${title}"`,
        `    theme="${theme}"`,
        `  ></voxfoundry-player>`,
        `</div>`,
      ].join("\n");
  }
}

export function getStarterBlogPost(locale: LocaleCode): {
  title: string;
  fileName: string;
  markdown: string;
} {
  if (locale === "zh-CN") {
    return {
      title: "如何用 Rust 打造 5MB 原生桌面应用",
      fileName: "post.md",
      markdown: [
        "---",
        "title: 如何用 Rust 打造 5MB 原生桌面应用",
        "date: 2026-12-20",
        "tags: [Rust, Tauri]",
        "---",
        "",
        "传统桌面应用动辄消耗数百兆内存，而借助 Rust 与系统原生 WebView，我们可以将安装包体积压缩至 5MB 以内。本文将完整拆解核心构建链路与内存优化实践。",
        "",
        "![架构总览](https://cdn.example.com/images/rust-tauri-arch.png)",
        "",
        "```rust",
        "fn main() {",
        "    tauri::Builder::default().run(tauri::generate_context!()).unwrap();",
        "}",
        "```",
        "",
        "利用系统自带的 WebView 代替 Chromium 内核是缩减体积的关键，再配合二进制剥离（strip）、LTO 优化以及精简依赖，即可轻松达成极致轻量化的目标。",
        "",
        "![安装包体积对比](https://cdn.example.com/images/bundle-size-compare.png)",
        "",
        "## 增量缓存与发布流水线",
        "",
        "在生产环境中，我们可以把静态音频与字幕文件推送到 Cloudflare R2，博客文章只需嵌入两行代码，读者就能边读边听、逐句高亮定位。",
        "",
        "```bash",
        "cargo build --release --target aarch64-apple-darwin",
        "```",
        "",
        "![R2 全球边缘分发](https://cdn.example.com/images/r2-edge-cdn.png)",
        "",
        "如果你也在运营技术博客或独立 Newsletter，不妨给下一篇长文加上有声版本，让读者在通勤路上也能顺畅听完你的深度思考。",
      ].join("\n"),
    };
  }

  return {
    title: "How to Build a 5MB Native Desktop App with Rust",
    fileName: "post.md",
    markdown: [
      "---",
      "title: How to Build a 5MB Native Desktop App with Rust",
      "date: 2026-12-20",
      "tags: [Rust, Tauri]",
      "---",
      "",
      "Traditional desktop apps often ship hundreds of megabytes of bundled runtimes. By pairing Rust with the operating system's native WebView, you can shrink your installer to under 5MB while keeping startup instantaneous.",
      "",
      "![Architecture Overview](https://cdn.example.com/images/rust-tauri-arch.png)",
      "",
      "```rust",
      "fn main() {",
      "    tauri::Builder::default().run(tauri::generate_context!()).unwrap();",
      "}",
      "```",
      "",
      "Replacing a bundled Chromium engine with the native WebView is the single biggest win. Combine that with symbol stripping, link-time optimization, and lean crate dependencies to achieve a remarkably small footprint.",
      "",
      "![Installer Size Comparison](https://cdn.example.com/images/bundle-size-compare.png)",
      "",
      "## Incremental Cache & Edge Publishing",
      "",
      "In production, upload your MP3, synced cues JSON, and lightweight web player straight to Cloudflare R2. Paste two lines of embed code into your post so readers can listen with live sentence highlighting.",
      "",
      "```bash",
      "cargo build --release --target aarch64-apple-darwin",
      "```",
      "",
      "![Cloudflare R2 Edge Delivery](https://cdn.example.com/images/r2-edge-cdn.png)",
      "",
      "Whether you run a developer blog or an independent newsletter, adding an audio edition turns long-form essays into effortless commute listening.",
    ].join("\n"),
  };
}
