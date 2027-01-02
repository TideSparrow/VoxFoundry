import type { LocaleCode } from "../i18n/locales";
import type { ScenarioCategory, ScenarioKind } from "./scenariosBridge";

export interface ScenarioDefinition {
  kind: ScenarioKind;
  category: Exclude<ScenarioCategory, "all">;
  tier: 1 | 2 | 3;
  exportProfile: string;
  accent: string;
  targetVersion: string;
  /** Only scenarios with a completed, user-approved Purpose-Built UI are set to true. */
  ready: boolean;
  titles: Record<LocaleCode, string>;
  subtitles: Record<LocaleCode, string>;
}

/**
 * Master registry of Route 2 scenarios.
 * Policy: A scenario only appears in Scenario Center once its dedicated studio is
 * implemented and explicitly approved by the maintainer (`ready: true`).
 */
export const SCENARIO_CATALOG: ScenarioDefinition[] = [
  {
    kind: "wechat-dialogue",
    category: "creation",
    tier: 1,
    exportProfile: "dialogue:wechat-dark",
    accent: "#2aae67",
    targetVersion: "v1.2.0",
    ready: true,
    titles: {
      en: "Chat Dialogue Studio",
      "zh-CN": "多皮肤聊天对话工坊",
      ja: "チャット対話スタジオ",
      ko: "채팅 대화 스튜디오",
      es: "Estudio de Diálogo Chat",
      fr: "Studio Dialogue Chat",
    },
    subtitles: {
      en: "WeChat / iMessage / QQ / Slack / Discord skins · Instant bubble audition",
      "zh-CN": "微信 / iMessage / QQ / Slack / Discord 6 套皮肤 · 气泡即时试听",
      ja: "WeChat / iMessage / QQ / Slack / Discord 6種スキン · 即時試聴",
      ko: "WeChat / iMessage / QQ / Slack / Discord 6종 스킨 · 즉시 미리듣기",
      es: "6 temas (WeChat / iMessage / QQ / Slack / Discord) · Audición instantánea",
      fr: "6 thèmes (WeChat / iMessage / QQ / Slack / Discord) · Écoute instantanée",
    },
  },
  {
    kind: "podcast",
    category: "creation",
    tier: 1,
    exportProfile: "podcast:lofi-warm:-14",
    accent: "#14b8a6",
    targetVersion: "v1.3.0",
    ready: true,
    titles: {
      en: "AI Podcast Multitrack Studio",
      "zh-CN": "AI 播客多轨工作台",
      ja: "AI ポッドキャスト・マルチトラック",
      ko: "AI 팟캐스트 멀티트랙 스튜디오",
      es: "Estudio Podcast IA Multipista",
      fr: "Studio Podcast IA Multipiste",
    },
    subtitles: {
      en: "Multi-speaker waveform mixer · -16 LUFS mastering · Auto BGM ducking & SFX",
      "zh-CN": "多人多轨波形混音 · -16 LUFS 响度标准 · BGM 自动压低、音效轨与 Shownotes",
      ja: "複数話者マルチトラック · -16 LUFS 正規化 · BGM ダッキング＆効果音",
      ko: "다인 멀티트랙 파형 믹서 · -16 LUFS 표준화 · BGM 덕킹 & 효과음",
      es: "Mezclador multipista · -16 LUFS · Ducking automático de BGM y SFX",
      fr: "Mixeur multipiste · -16 LUFS · Ducking BGM automatique et SFX",
    },
  },
  {
    kind: "video-dubbing",
    category: "creation",
    tier: 1,
    exportProfile: "dubbing:srt-aligned-wav",
    accent: "#6366f1",
    targetVersion: "v1.3.1",
    ready: true,
    titles: {
      en: "Video Dubbing Studio",
      "zh-CN": "视频翻译配音工作台",
      ja: "動画吹き替えスタジオ",
      ko: "비디오 더빙 스튜디오",
      es: "Estudio de Doblaje de Video",
      fr: "Studio de Doublage Vidéo",
    },
    subtitles: {
      en: "Import video + SRT · Time-aligned multi-engine dubbing · Export synced WAV track",
      "zh-CN": "导入视频 + SRT 字幕 · 时间码精准对齐配音 · 原片混音预览与对齐 WAV 导出",
      ja: "動画＋SRT読込 · タイムコード同期吹き替え · WAV書き出し",
      ko: "비디오 + SRT 가져오기 · 타임코드 정렬 더빙 · WAV 트랙 내보내기",
      es: "Importa video + SRT · Doblaje sincronizado · Exporta pista WAV alineada",
      fr: "Import vidéo + SRT · Doublage synchronisé · Export piste WAV alignée",
    },
  },
  {
    kind: "short-video",
    category: "creation",
    tier: 1,
    exportProfile: "short-video:jianying-pop:40:safe-bottom:md:wrap1",
    accent: "#f97316",
    targetVersion: "v1.4.0",
    ready: true,
    titles: {
      en: "Short Video Voiceover & Captions",
      "zh-CN": "短视频口播与字幕工作台",
      ja: "ショート動画ナレーション＆字幕",
      ko: "숏폼 보이스오버 & 자막 스튜디오",
      es: "Estudio de Voz y Subtítulos Shorts",
      fr: "Studio Voix Off & Sous-titres Shorts",
    },
    subtitles: {
      en: "Teleprompter beats · 9:16 safe-zone OpenFilm caption presets · Breath trim & CapCut SRT",
      "zh-CN": "分镜口播局部重合成 · 9:16 字幕安全区与 OpenFilm 预设 · 气口紧缩与一键打包 MP3+剪映SRT",
      ja: "ビート別再合成 · 9:16安全枠＆OpenFilm字幕プリセット · 無音短縮＆CapCut SRT",
      ko: "비트별 부분 재합성 · 9:16 안전영역 OpenFilm 자막 프리셋 · 무음 압축 & 캡컷 SRT",
      es: "Guion por bloques · Vista 9:16 con estilos OpenFilm · Recorte de silencios y SRT",
      fr: "Découpage par scènes · Aperçu 9:16 styles OpenFilm · Silences réduits & SRT",
    },
  },
  {
    kind: "blog-audio",
    category: "creation",
    tier: 1,
    exportProfile: "blog-audio:html",
    accent: "#3b82f6",
    targetVersion: "v1.4.5",
    ready: true,
    titles: {
      en: "Blog & Newsletter Audio Studio",
      "zh-CN": "博客 / Newsletter 有声化",
      ja: "ブログ・ニュースレター音声化",
      ko: "블로그 / 뉴스레터 오디오화",
      es: "Audio para Blogs y Newsletters",
      fr: "Audio Blog & Newsletter",
    },
    subtitles: {
      en: "Smart Markdown cleaner · Live <voxfoundry-player> preview · 5-framework embed & Cloudflare R2",
      "zh-CN": "智能跳过 Frontmatter/代码/图片 · 实时文章内嵌试听 · 5 框架一键嵌入与 R2 发布",
      ja: "Frontmatter・コード・画像を自動スキップ · 記事埋込プレビュー＆R2ワンクリック公開",
      ko: "Frontmatter·코드·이미지 자동 건너뛰기 · 실시간 임베드 미리보기 & R2 원클릭 배포",
      es: "Limpieza Markdown inteligente · Vista previa incrustada · Código para 5 frameworks y R2",
      fr: "Nettoyage Markdown intelligent · Aperçu intégré · Embed 5 frameworks et Cloudflare R2",
    },
  },
  {
    kind: "shadowing",
    category: "learning",
    tier: 2,
    exportProfile: "shadowing:dual:0.80:gap:1.00:Level%20C1",
    accent: "#6366f1",
    targetVersion: "v1.6.0",
    ready: true,
    titles: {
      en: "Language Shadowing & Listening Studio",
      "zh-CN": "外语精听与影子跟读",
      ja: "外国語精聴＆シャドーイング",
      ko: "외국어 정청 & 쉐도잉 스튜디오",
      es: "Estudio de Shadowing e Idiomas",
      fr: "Studio Shadowing & Écoute Langues",
    },
    subtitles: {
      en: "0.8x slow → shadowing pause → 1.0x normal · A-B loop · Offline mobile point-to-read HTML",
      "zh-CN": "三段式跟读节奏条（0.8x 慢速 → 等长留白 → 1.0x 常速）· A-B 单句循环 · 手机离线点读 HTML",
      ja: "0.8倍速→シャドーイング間隔→1.0倍速 · A-Bリピート · スマホオフライン点読HTML出力",
      ko: "0.8x 느린 속도→쉐도잉 공백→1.0x 정상 속도 · A-B 반복 · 모바일 오프라인 학습 HTML",
      es: "0.8x lento → pausa de shadowing → 1.0x normal · Bucle A-B · HTML móvil sin conexión",
      fr: "0.8x lent → pause shadowing → 1.0x normal · Boucle A-B · HTML mobile hors-ligne",
    },
  },
  {
    kind: "audiobook",
    category: "learning",
    tier: 2,
    exportProfile: "audiobook:split:dialogue:1.00:1.00:420:30:VoxFoundry:Novel:TXT",
    accent: "#14b8a6",
    targetVersion: "v1.6.1",
    ready: true,
    titles: {
      en: "Audiobook & Long-Form Studio",
      "zh-CN": "小说 / 长文转有声书",
      ja: "小説・長文オーディオブック",
      ko: "소설 / 장문 오디오북 스튜디오",
      es: "Estudio de Audiolibros y Novelas",
      fr: "Studio Livres Audio & Romans",
    },
    subtitles: {
      en: "Auto chapter split · Narrator/dialogue voice split · Chapter MP3 batch & offline Android resume player",
      "zh-CN": "自动按「第X章」拆章 · 旁白与引号对话分音色 · 按章导出 MP3 与手机断点续播/定时停止离线包",
      ja: "自動章分割・ナレーション/セリフ話者切替・章別MP3書き出し＆スマホオフライン再生HTML",
      ko: "자동 챕터 분할 · 내레이션/따옴표 대사 자동 화자 전환 · 챕터별 MP3 및 모바일 오프라인 플레이어",
      es: "División automática por capítulos · Voz narrador/diálogo · MP3 por capítulo y reproductor móvil offline",
      fr: "Découpage auto par chapitres · Voix narrateur/dialogue · MP3 par chapitre et lecteur mobile hors-ligne",
    },
  },
  {
    kind: "ppt-demo",
    category: "dev",
    tier: 2,
    exportProfile: "ppt-demo:v1:%7B%22rate%22%3A1%2C%22pause%22%3A350%2C%22techPack%22%3Atrue%2C%22split%22%3Atrue%7D",
    accent: "#3b82f6",
    targetVersion: "v1.7.0",
    ready: true,
    titles: {
      en: "Software Demo & PPT Slide Voiceover",
      "zh-CN": "软件 Demo / PPT 分页配音",
      ja: "ソフトDemo・PPTスライド別ナレーション",
      ko: "소프트웨어 데모 / PPT 슬라이드별 더빙",
      es: "Voz en Off por Diapositiva PPT y Demo",
      fr: "Voix Off par Diapositive PPT & Démo",
    },
    subtitles: {
      en: "Keynote presenter view · Tech pronunciation chips (audio-only, captions intact) · Split slide-01..N.mp3",
      "zh-CN": "类 Keynote 演讲者视图 · 内置科技/编程术语发音包（紫色芯片只改读音不改字幕）· 按页导出 slide-01..N.mp3",
      ja: "Keynote発表者ビュー・技術用語発音パック（字幕原文維持）・スライド別 slide-01..N.mp3 一括出力",
      ko: "Keynote 발표자 뷰 · 기술/코딩 용어 발음 팩(자막 원문 유지) · 슬라이드별 slide-01..N.mp3 내보내기",
      es: "Vista tipo Keynote · Pack de pronunciación técnica sin alterar subtítulos · Exporta slide-01..N.mp3",
      fr: "Vue présentateur Keynote · Pack de prononciation tech sans modifier les sous-titres · Export slide-01..N.mp3",
    },
  },
];

export function getReadyScenarios(): ScenarioDefinition[] {
  return SCENARIO_CATALOG.filter((s) => s.ready);
}

export function getScenarioDefinition(kind: string): ScenarioDefinition | undefined {
  return SCENARIO_CATALOG.find((s) => s.kind === kind && s.ready);
}
