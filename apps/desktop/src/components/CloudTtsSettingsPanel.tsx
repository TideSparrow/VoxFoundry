import { useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import type { LocaleCode } from "../i18n/locales";
import {
  CLOUD_PROVIDER_GUIDE,
  CLOUD_TTS_FAQS,
} from "../lib/cloudProviderGuide";
import {
  AZURE_STYLE_OPTIONS,
  defaultCloudTtsConfig,
  getCloudTtsConfigBridge,
  saveCloudTtsConfigBridge,
  testCloudTtsProviderBridge,
} from "../lib/cloudTtsBridge";
import type {
  CloudProviderId,
  CloudProviderTestResult,
  CloudTtsConfig,
} from "../lib/types";

interface CloudTtsSettingsPanelProps {
  inTauri: boolean;
  locale: LocaleCode;
  isDark: boolean;
  onConfigChanged?: () => void;
}

interface CloudCopy {
  intro: string;
  desktopOnly: string;
  enabled: string;
  apiKey: string;
  apiKeyPlaceholder: string;
  baseUrl: string;
  model: string;
  groupId: string;
  groupIdPlaceholder: string;
  region: string;
  customEndpoint: string;
  customEndpointPlaceholder: string;
  openaiSub: string;
  minimaxSub: string;
  azureSub: string;
  fishSub: string;
  fishEmotionBadge: string;
  azureStyleBadge: string;
  azureDefaultStyle: string;
  azureStyleDegree: string;
  fishCustomVoices: string;
  fishAddVoice: string;
  fishVoiceNamePlaceholder: string;
  fishRefIdPlaceholder: string;
  fishEmptyVoicesHint: string;
  testBtn: string;
  testing: string;
  saveBtn: string;
  saved: string;
  testOk: (ms: number, kb: string) => string;
  voiceHint: string;
}

const CLOUD_COPY: Record<LocaleCode, CloudCopy> = {
  en: {
    intro:
      "Bring Your Own Key (BYOK) for commercial cloud TTS engines. Keys are stored locally on your machine and enabled voices appear directly in the Voice Picker and Markdown directives (e.g. openai:alloy, minimax:female-shaonv, azure:zh-CN-XiaoxiaoNeural).",
    desktopOnly: "Cloud TTS BYOK configuration is available in the desktop app.",
    enabled: "Enabled",
    apiKey: "API Key",
    apiKeyPlaceholder: "Enter API key...",
    baseUrl: "Base URL",
    model: "Model",
    groupId: "Group ID (Optional)",
    groupIdPlaceholder: "Optional for v2 API",
    region: "Region",
    customEndpoint: "Custom Endpoint (Optional)",
    customEndpointPlaceholder: "Leave empty to use default regional endpoint",
    openaiSub: "OpenAI & OpenAI-compatible /v1/audio/speech endpoints",
    minimaxSub: "MiniMax Speech t2a_v2 (China & Global endpoints)",
    azureSub: "Microsoft Azure Cognitive Services Speech SSML API",
    fishSub: "Supports [whispering] [sigh] [laughs] inline emotion tags & custom reference_id voices",
    fishEmotionBadge: "Inline Emotions",
    azureStyleBadge: "SSML Styles",
    azureDefaultStyle: "Default Emotion Style",
    azureStyleDegree: "Emotion Intensity",
    fishCustomVoices: "Custom Voice IDs (reference_id)",
    fishAddVoice: "+ Add Voice",
    fishVoiceNamePlaceholder: "Display name",
    fishRefIdPlaceholder: "Paste Fish Audio reference_id",
    fishEmptyVoicesHint: "Optional: leave empty to use Fish Audio default voice, or add community/cloned reference IDs.",
    testBtn: "Test",
    testing: "Testing...",
    saveBtn: "Save Cloud Settings",
    saved: "Saved",
    testOk: (ms, kb) => `Connected (${ms} ms · ${kb} KB MP3)`,
    voiceHint:
      "Tip: After enabling a provider and saving, its voices immediately appear under the Cloud tab in the Voice Picker.",
  },
  "zh-CN": {
    intro:
      "自带 API Key（BYOK）接入商业云端语音引擎。密钥仅保存在本机，启用后的音色会直接出现在音色选择器与 Markdown 指令中（如 openai:alloy、minimax:female-shaonv、azure:zh-CN-XiaoxiaoNeural）。",
    desktopOnly: "云端 TTS（BYOK）配置仅在桌面客户端中可用。",
    enabled: "已启用",
    apiKey: "API Key",
    apiKeyPlaceholder: "输入 API Key...",
    baseUrl: "接口地址（Base URL）",
    model: "模型",
    groupId: "Group ID（可选）",
    groupIdPlaceholder: "v2 接口可选填",
    region: "服务区域（Region）",
    customEndpoint: "自定义端点（可选）",
    customEndpointPlaceholder: "留空则自动使用对应区域的官方端点",
    openaiSub: "支持 OpenAI 官方及兼容 /v1/audio/speech 的中转服务",
    minimaxSub: "支持 MiniMax Speech t2a_v2（国内版 / 国际版端点）",
    azureSub: "微软 Azure 语音服务（支持 SSML 情绪风格与强度）",
    fishSub: "支持 [温柔缓慢] [sigh] [whispering] [laughs] 行内情绪标签与社区克隆音色",
    fishEmotionBadge: "支持行内情绪",
    azureStyleBadge: "SSML 情绪风格",
    azureDefaultStyle: "默认情绪风格",
    azureStyleDegree: "情绪强度",
    fishCustomVoices: "自定义音色 ID（reference_id）",
    fishAddVoice: "+ 添加音色",
    fishVoiceNamePlaceholder: "显示名称（如：磁性深夜电台）",
    fishRefIdPlaceholder: "粘贴 Fish Audio reference_id",
    fishEmptyVoicesHint: "可选：留空将使用 Fish Audio 默认音色，也可以添加任意社区或自己克隆的音色 ID。",
    testBtn: "测试连接",
    testing: "测试中...",
    saveBtn: "保存云端配置",
    saved: "已保存",
    testOk: (ms, kb) => `连接成功（${ms} ms · ${kb} KB MP3）`,
    voiceHint:
      "提示：启用提供商并保存后，对应音色会立即出现在音色选择器的「云端」分组中。",
  },
  ja: {
    intro:
      "商用クラウド TTS エンジンに自分の API キー（BYOK）で接続できます。キーはローカルに保存され、有効な音声は音声ピッカーや Markdown ディレクティブ（例: openai:alloy）から利用できます。",
    desktopOnly: "クラウド TTS（BYOK）設定はデスクトップアプリで利用できます。",
    enabled: "有効",
    apiKey: "API キー",
    apiKeyPlaceholder: "API キーを入力...",
    baseUrl: "ベース URL",
    model: "モデル",
    groupId: "Group ID（任意）",
    groupIdPlaceholder: "v2 API では任意",
    region: "リージョン",
    customEndpoint: "カスタムエンドポイント（任意）",
    customEndpointPlaceholder: "空欄で標準リージョンエンドポイントを使用",
    openaiSub: "OpenAI 公式および互換 /v1/audio/speech エンドポイント",
    minimaxSub: "MiniMax Speech t2a_v2",
    azureSub: "Microsoft Azure Cognitive Services Speech SSML API",
    fishSub: "[sigh] や [whispering] などの感情タグとカスタム音声 ID に対応",
    fishEmotionBadge: "感情タグ対応",
    azureStyleBadge: "SSML スタイル",
    azureDefaultStyle: "デフォルト感情スタイル",
    azureStyleDegree: "感情の強さ",
    fishCustomVoices: "カスタム音声 ID (reference_id)",
    fishAddVoice: "+ 音声を追加",
    fishVoiceNamePlaceholder: "表示名",
    fishRefIdPlaceholder: "Fish Audio reference_id",
    fishEmptyVoicesHint: "空欄の場合はデフォルト音声を使用します。",
    testBtn: "接続テスト",
    testing: "テスト中...",
    saveBtn: "クラウド設定を保存",
    saved: "保存しました",
    testOk: (ms, kb) => `接続成功（${ms} ms · ${kb} KB MP3）`,
    voiceHint:
      "ヒント：プロバイダーを有効にして保存すると、音声ピッカーの「Cloud」タブにすぐ表示されます。",
  },
  ko: {
    intro:
      "상용 클라우드 TTS 엔진에 본인 API 키(BYOK)를 연결할 수 있습니다. 키는 로컬 기기에만 저장되며 활성화한 음성은 음성 선택기와 Markdown 지시문에서 바로 사용할 수 있습니다.",
    desktopOnly: "클라우드 TTS(BYOK) 설정은 데스크톱 앱에서 사용할 수 있습니다.",
    enabled: "사용",
    apiKey: "API 키",
    apiKeyPlaceholder: "API 키 입력...",
    baseUrl: "기본 URL",
    model: "모델",
    groupId: "Group ID (선택)",
    groupIdPlaceholder: "v2 API에서는 선택 사항",
    region: "리전",
    customEndpoint: "사용자 지정 엔드포인트 (선택)",
    customEndpointPlaceholder: "비워두면 기본 리전 엔드포인트 사용",
    openaiSub: "OpenAI 및 OpenAI 호환 /v1/audio/speech 엔드포인트",
    minimaxSub: "MiniMax Speech t2a_v2",
    azureSub: "Microsoft Azure Cognitive Services Speech SSML API",
    fishSub: "[sigh], [whispering] 등 인라인 감정 태그 및 커스텀 음성 ID 지원",
    fishEmotionBadge: "감정 태그 지원",
    azureStyleBadge: "SSML 스타일",
    azureDefaultStyle: "기본 감정 스타일",
    azureStyleDegree: "감정 강도",
    fishCustomVoices: "커스텀 음성 ID (reference_id)",
    fishAddVoice: "+ 음성 추가",
    fishVoiceNamePlaceholder: "표시 이름",
    fishRefIdPlaceholder: "Fish Audio reference_id",
    fishEmptyVoicesHint: "비워두면 기본 음성을 사용합니다.",
    testBtn: "연결 테스트",
    testing: "테스트 중...",
    saveBtn: "클라우드 설정 저장",
    saved: "저장됨",
    testOk: (ms, kb) => `연결 성공 (${ms} ms · ${kb} KB MP3)`,
    voiceHint:
      "팁: 제공자를 활성화하고 저장하면 음성 선택기의 Cloud 탭에 즉시 표시됩니다.",
  },
  es: {
    intro:
      "Conecta tus propias claves API (BYOK) para motores TTS en la nube. Las claves se guardan localmente y las voces habilitadas aparecen en el selector de voces y directivas Markdown.",
    desktopOnly: "La configuración Cloud TTS (BYOK) está disponible en la app de escritorio.",
    enabled: "Activado",
    apiKey: "Clave API",
    apiKeyPlaceholder: "Introduce tu clave API...",
    baseUrl: "URL base",
    model: "Modelo",
    groupId: "Group ID (Opcional)",
    groupIdPlaceholder: "Opcional para API v2",
    region: "Región",
    customEndpoint: "Endpoint personalizado (Opcional)",
    customEndpointPlaceholder: "Déjalo vacío para usar el endpoint regional",
    openaiSub: "OpenAI y endpoints compatibles /v1/audio/speech",
    minimaxSub: "MiniMax Speech t2a_v2",
    azureSub: "Microsoft Azure Cognitive Services Speech SSML API",
    fishSub: "Soporta etiquetas de emoción [sigh] [whispering] e IDs de voz personalizados",
    fishEmotionBadge: "Emociones en línea",
    azureStyleBadge: "Estilos SSML",
    azureDefaultStyle: "Estilo de emoción predeterminado",
    azureStyleDegree: "Intensidad de emoción",
    fishCustomVoices: "IDs de voz personalizados (reference_id)",
    fishAddVoice: "+ Añadir voz",
    fishVoiceNamePlaceholder: "Nombre visible",
    fishRefIdPlaceholder: "reference_id de Fish Audio",
    fishEmptyVoicesHint: "Déjalo vacío para usar la voz predeterminada de Fish Audio.",
    testBtn: "Probar",
    testing: "Probando...",
    saveBtn: "Guardar configuración",
    saved: "Guardado",
    testOk: (ms, kb) => `Conectado (${ms} ms · ${kb} KB MP3)`,
    voiceHint:
      "Consejo: Tras activar un proveedor y guardar, sus voces aparecerán en la pestaña Cloud del selector.",
  },
  fr: {
    intro:
      "Utilisez vos propres clés API (BYOK) pour les moteurs TTS cloud. Les clés restent stockées en local et les voix activées apparaissent directement dans le sélecteur de voix et les directives Markdown.",
    desktopOnly: "La configuration Cloud TTS (BYOK) est disponible dans l'application bureau.",
    enabled: "Activé",
    apiKey: "Clé API",
    apiKeyPlaceholder: "Saisissez votre clé API...",
    baseUrl: "URL de base",
    model: "Modèle",
    groupId: "Group ID (Optionnel)",
    groupIdPlaceholder: "Optionnel pour l'API v2",
    region: "Région",
    customEndpoint: "Endpoint personnalisé (Optionnel)",
    customEndpointPlaceholder: "Laisser vide pour l'endpoint régional par défaut",
    openaiSub: "OpenAI et endpoints compatibles /v1/audio/speech",
    minimaxSub: "MiniMax Speech t2a_v2",
    azureSub: "Microsoft Azure Cognitive Services Speech SSML API",
    fishSub: "Prend en charge les balises d'émotion [sigh] [whispering] et les voix reference_id",
    fishEmotionBadge: "Émotions en ligne",
    azureStyleBadge: "Styles SSML",
    azureDefaultStyle: "Style d'émotion par défaut",
    azureStyleDegree: "Intensité",
    fishCustomVoices: "IDs de voix personnalisés (reference_id)",
    fishAddVoice: "+ Ajouter une voix",
    fishVoiceNamePlaceholder: "Nom affiché",
    fishRefIdPlaceholder: "reference_id Fish Audio",
    fishEmptyVoicesHint: "Laissez vide pour utiliser la voix par défaut de Fish Audio.",
    testBtn: "Tester",
    testing: "Test...",
    saveBtn: "Enregistrer",
    saved: "Enregistré",
    testOk: (ms, kb) => `Connecté (${ms} ms · ${kb} KB MP3)`,
    voiceHint:
      "Astuce : Après activation et sauvegarde, les voix apparaissent aussitôt dans l'onglet Cloud du sélecteur.",
  },
};

export function CloudTtsSettingsPanel({
  inTauri,
  locale,
  isDark,
  onConfigChanged,
}: CloudTtsSettingsPanelProps) {
  const c = CLOUD_COPY[locale] ?? CLOUD_COPY.en;
  const [config, setConfig] = useState<CloudTtsConfig>(defaultCloudTtsConfig);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showKey, setShowKey] = useState<Record<CloudProviderId, boolean>>({
    fal: false,
    doubao: false,
    elevenlabs: false,
    openai: false,
    minimax: false,
    azure: false,
    fish: false,
  });
  const [testingProvider, setTestingProvider] =
    useState<CloudProviderId | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<CloudProviderId, CloudProviderTestResult>>
  >({});
  const [activeProvider, setActiveProvider] =
    useState<CloudProviderId>("fal");
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    if (!inTauri) {
      setLoading(false);
      return;
    }
    let mounted = true;
    void getCloudTtsConfigBridge()
      .then((loaded) => {
        if (mounted) {
          const def = defaultCloudTtsConfig();
          const merged: CloudTtsConfig = {
            openai: { ...def.openai, ...loaded.openai },
            minimax: { ...def.minimax, ...loaded.minimax },
            azure: { ...def.azure, ...loaded.azure },
            fish: {
              ...def.fish,
              ...(loaded.fish ?? {}),
              customVoices: loaded.fish?.customVoices ?? [],
            },
            doubao: {
              ...def.doubao,
              ...(loaded.doubao ?? {}),
              customVoices: loaded.doubao?.customVoices ?? [],
            },
            elevenlabs: {
              ...def.elevenlabs,
              ...(loaded.elevenlabs ?? {}),
              customVoices: loaded.elevenlabs?.customVoices ?? [],
            },
            fal: {
              ...def.fal,
              ...(loaded.fal ?? {}),
              enabledModels:
                loaded.fal?.enabledModels?.length
                  ? loaded.fal.enabledModels
                  : def.fal.enabledModels,
              customVoices: loaded.fal?.customVoices ?? [],
            },
          };
          setConfig(merged);
          const priority: CloudProviderId[] = [
            "fal",
            "doubao",
            "minimax",
            "fish",
            "elevenlabs",
            "openai",
            "azure",
          ];
          const firstReady = priority.find(
            (id) => merged[id].enabled && merged[id].apiKey.trim().length > 0
          );
          if (firstReady) {
            setActiveProvider(firstReady);
          }
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [inTauri]);

  async function handleSave() {
    setSaving(true);
    setSaveError(null);
    setSavedNotice(false);
    try {
      const saved = await saveCloudTtsConfigBridge(config);
      setConfig(saved);
      setSavedNotice(true);
      onConfigChanged?.();
      window.setTimeout(() => setSavedNotice(false), 2200);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleTest(provider: CloudProviderId) {
    setTestingProvider(provider);
    setTestResults((prev) => ({ ...prev, [provider]: undefined }));
    try {
      const res = await testCloudTtsProviderBridge(provider, config);
      setTestResults((prev) => ({ ...prev, [provider]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [provider]: {
          ok: false,
          provider,
          latencyMs: 0,
          bytes: 0,
          error: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setTestingProvider(null);
    }
  }

  const cardCls = `rounded-xl border p-4 transition ${
    isDark
      ? "border-slate-800/80 bg-[#0F1824]/75"
      : "border-slate-200/90 bg-slate-50/80"
  }`;

  const inputCls = `w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none transition ${
    isDark
      ? "border-slate-700/80 bg-[#0B121C] text-slate-100 placeholder-slate-500 focus:border-teal-500/70"
      : "border-slate-200 bg-white text-slate-900 placeholder-slate-400 focus:border-teal-500"
  }`;

  if (!inTauri) {
    return (
      <div className={cardCls}>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Cloud className="h-4 w-4 shrink-0" />
          <span>{c.desktopOnly}</span>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-xs text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        <span>Loading...</span>
      </div>
    );
  }

  function renderTestFeedback(provider: CloudProviderId) {
    const res = testResults[provider];
    if (!res) return null;
    if (res.ok) {
      const kb = (res.bytes / 1024).toFixed(1);
      return (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{c.testOk(res.latencyMs, kb)}</span>
        </div>
      );
    }
    return (
      <div className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-400">
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="break-all">{res.error || "Connection failed"}</span>
      </div>
    );
  }

  const isZh = locale === "zh-CN";

  const falModelOptions = [
    {
      id: "bytedance/seed-tts/v3",
      labelZh: "豆包 Seed TTS 3.0 (bytedance/seed-tts/v3)",
      labelEn: "ByteDance Seed TTS 3.0",
    },
    {
      id: "fal-ai/minimax/speech-02-hd",
      labelZh: "MiniMax Speech 02 HD",
      labelEn: "MiniMax Speech 02 HD",
    },
    {
      id: "fal-ai/elevenlabs/tts/multilingual-v2",
      labelZh: "ElevenLabs Multilingual v2",
      labelEn: "ElevenLabs Multilingual v2",
    },
    {
      id: "fal-ai/elevenlabs/tts/eleven-v3",
      labelZh: "ElevenLabs v3 (eleven-v3)",
      labelEn: "ElevenLabs v3 (eleven-v3)",
    },
  ];

  function toggleFalModel(modelId: string) {
    setConfig((prev) => {
      const cur = prev.fal.enabledModels ?? [];
      const exists = cur.includes(modelId);
      const next = exists ? cur.filter((m) => m !== modelId) : [...cur, modelId];
      return {
        ...prev,
        fal: {
          ...prev.fal,
          enabledModels: next.length > 0 ? next : [modelId],
        },
      };
    });
  }

  const isProviderReady = (id: CloudProviderId) =>
    config[id].enabled && config[id].apiKey.trim().length > 0;

  const gatewayProviders: Array<{ id: CloudProviderId; label: string; sub: string }> = [
    {
      id: "fal",
      label: "fal.ai",
      sub: isZh ? "1 Key 多模型" : "1 Key Multi-Model",
    },
  ];

  const directProviders: Array<{ id: CloudProviderId; label: string }> = [
    { id: "doubao", label: isZh ? "豆包 (火山)" : "Doubao" },
    { id: "minimax", label: "MiniMax" },
    { id: "fish", label: "Fish Audio" },
    { id: "elevenlabs", label: "ElevenLabs" },
    { id: "openai", label: "OpenAI" },
    { id: "azure", label: "Azure" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="flex-1 text-xs leading-relaxed text-[var(--text-secondary)]">
          {c.intro}
        </p>
        <button
          type="button"
          onClick={() => setGuideOpen((v) => !v)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <BookOpen className="h-3.5 w-3.5 text-teal-400" />
          <span>{isZh ? "厂商特点与限制 FAQ" : "Provider Guide & FAQ"}</span>
          <ChevronDown
            className={`h-3 w-3 transition-transform ${guideOpen ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      {guideOpen && (
        <div
          className={`rounded-xl border p-3.5 space-y-3 ${
            isDark
              ? "border-slate-800/80 bg-[#0B121C]/85"
              : "border-slate-200/90 bg-white"
          }`}
        >
          <div className="text-[11px] font-semibold text-[var(--text-primary)]">
            {isZh ? "各语音引擎特点与限制对比" : "TTS Provider Comparison & Limits"}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {CLOUD_PROVIDER_GUIDE.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2.5 text-[11px] leading-relaxed"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-semibold text-[var(--text-primary)] truncate">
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
                <div className="mt-1 text-[10px] text-[var(--text-secondary)]">
                  {isZh ? `特点：${item.prosZh}` : `Pros: ${item.prosEn}`}
                </div>
                <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                  {isZh ? `限制：${item.limitsZh}` : `Limits: ${item.limitsEn}`}
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-[var(--border-subtle)] pt-2.5 space-y-2">
            <div className="text-[11px] font-semibold text-[var(--text-primary)]">
              {isZh ? "常见问题 (FAQ)" : "Frequently Asked Questions"}
            </div>
            {CLOUD_TTS_FAQS.map((faq, idx) => (
              <div key={idx} className="text-[11px] leading-relaxed">
                <div className="font-medium text-[var(--text-primary)]">
                  Q: {isZh ? faq.qZh : faq.qEn}
                </div>
                <div className="mt-0.5 text-[10px] text-[var(--text-secondary)]">
                  {isZh ? faq.aZh : faq.aEn}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Compact Provider Switcher (Gateway vs Official Direct) */}
      <div
        className={`rounded-xl border p-3 space-y-2.5 ${
          isDark
            ? "border-slate-800/80 bg-[#0B121C]/70"
            : "border-slate-200/90 bg-slate-50/80"
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            {isZh ? "聚合网关" : "Gateway"}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {gatewayProviders.map((p) => {
              const selected = activeProvider === p.id;
              const ready = isProviderReady(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setActiveProvider(p.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    selected
                      ? "border-teal-500 bg-teal-500/15 text-teal-400"
                      : "border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      ready ? "bg-emerald-400" : "bg-slate-500/40"
                    }`}
                  />
                  <span>{p.label}</span>
                  <span className="text-[10px] opacity-70">· {p.sub}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="w-16 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            {isZh ? "官方直连" : "Direct API"}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {directProviders.map((p) => {
              const selected = activeProvider === p.id;
              const ready = isProviderReady(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setActiveProvider(p.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    selected
                      ? "border-teal-500 bg-teal-500/15 text-teal-400"
                      : "border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      ready ? "bg-emerald-400" : "bg-slate-500/40"
                    }`}
                  />
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 0. fal.ai Unified Multi-Model TTS Gateway */}
      {activeProvider === "fal" && (
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold">
                {isZh ? "fal.ai 语音聚合网关" : "fal.ai Multi-Model TTS Gateway"}
              </span>
              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-400">
                fal:*
              </span>
              <span className="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-medium text-teal-400">
                {isZh ? "单 Key 聚合多模型" : "1 Key · Multi-Model"}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {isZh
                ? "只需一个 FAL_KEY，同时调用豆包 Seed TTS 3.0、MiniMax Speech 02 HD、ElevenLabs Multilingual v2 等多种高拟真大模型语音"
                : "Use one FAL_KEY to access ByteDance Seed TTS 3.0, MiniMax Speech 02 HD, and ElevenLabs Multilingual v2"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTest("fal")}
              disabled={testingProvider !== null || !config.fal.apiKey.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              {testingProvider === "fal" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <PlugZap className="h-3 w-3" />
              )}
              <span>{testingProvider === "fal" ? c.testing : c.testBtn}</span>
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
              <input
                type="checkbox"
                checked={config.fal.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    fal: { ...prev.fal, enabled: e.target.checked },
                  }))
                }
                className="h-3.5 w-3.5 accent-teal-500"
              />
              <span>{c.enabled}</span>
            </label>
          </div>
        </div>

        {config.fal.enabled && (
          <>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  fal.ai API Key (FAL_KEY)
                </label>
                <div className="relative">
                  <input
                    type={showKey.fal ? "text" : "password"}
                    value={config.fal.apiKey}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        fal: { ...prev.fal, apiKey: e.target.value },
                      }))
                    }
                    placeholder="key_id:key_secret..."
                    className={`${inputCls} pr-8 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((p) => ({ ...p, fal: !p.fal }))}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                    aria-label="Toggle key visibility"
                  >
                    {showKey.fal ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-[11px] text-[var(--text-muted)]">
                  {isZh ? "启用的聚合语音模型（勾选后对应音色将出现在「云端」下拉框）" : "Enabled fal.ai TTS Models"}
                </label>
                <div className="flex flex-wrap gap-2">
                  {falModelOptions.map((opt) => {
                    const checked = (config.fal.enabledModels ?? []).includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleFalModel(opt.id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                          checked
                            ? "border-teal-500 bg-teal-500/10 text-teal-400"
                            : "border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <span
                          className={`flex h-3.5 w-3.5 items-center justify-center rounded border text-[9px] ${
                            checked
                              ? "border-teal-500 bg-teal-500 text-white"
                              : "border-slate-500/60"
                          }`}
                        >
                          {checked ? "✓" : ""}
                        </span>
                        <span>{isZh ? opt.labelZh : opt.labelEn}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {isZh ? "Seed TTS 3.0 语气指令（可选，如：温柔治愈、自然呼吸感）" : "Seed TTS 3.0 Voice Instruction (Optional)"}
                </label>
                <input
                  type="text"
                  value={config.fal.voiceInstruction}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      fal: { ...prev.fal, voiceInstruction: e.target.value },
                    }))
                  }
                  placeholder={isZh ? "留空使用音色默认风格" : "Leave empty for default style"}
                  className={inputCls}
                />
              </div>

              <div className="sm:col-span-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-[11px] text-[var(--text-muted)]">
                    {isZh ? "自定义 fal 模型 / 音色（格式：model:voice 或 voice）" : "Custom fal Model / Voice (model:voice or voice)"}
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        fal: {
                          ...prev.fal,
                          customVoices: [
                            ...(prev.fal.customVoices ?? []),
                            { name: "", voiceId: "" },
                          ],
                        },
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2 py-0.5 text-[10px] font-medium hover:bg-[var(--bg-hover)]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{isZh ? "添加音色" : "Add Voice"}</span>
                  </button>
                </div>
                {(config.fal.customVoices ?? []).length > 0 && (
                  <div className="space-y-1.5">
                    {config.fal.customVoices.map((entry, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={entry.name}
                          onChange={(e) =>
                            setConfig((prev) => {
                              const next = [...prev.fal.customVoices];
                              next[idx] = { ...next[idx], name: e.target.value };
                              return { ...prev, fal: { ...prev.fal, customVoices: next } };
                            })
                          }
                          placeholder={isZh ? "显示名" : "Display name"}
                          className={`${inputCls} w-1/3`}
                        />
                        <input
                          type="text"
                          value={entry.voiceId}
                          onChange={(e) =>
                            setConfig((prev) => {
                              const next = [...prev.fal.customVoices];
                              next[idx] = { ...next[idx], voiceId: e.target.value };
                              return { ...prev, fal: { ...prev.fal, customVoices: next } };
                            })
                          }
                          placeholder="seed-tts-v3:tuanzi_zh"
                          className={`${inputCls} flex-1 font-mono`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({
                              ...prev,
                              fal: {
                                ...prev.fal,
                                customVoices: prev.fal.customVoices.filter((_, i) => i !== idx),
                              },
                            }))
                          }
                          className="rounded-md p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                          aria-label="Remove voice"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {renderTestFeedback("fal")}
          </>
        )}
      </div>

      )}
      {/* 0a. Doubao / Volcengine Seed TTS 2.0 & 3.0 (Official Direct) */}
      {activeProvider === "doubao" && (
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold">
                {isZh ? "豆包语音大模型 (火山引擎官方直连)" : "Doubao Seed TTS (Volcengine Direct)"}
              </span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-400">
                doubao:*
              </span>
              <span className="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-medium text-teal-400">
                {isZh ? "24+ 中文精选音色" : "24+ Curated ZH Voices"}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {isZh
                ? "直连火山引擎 OpenSpeech v3（温柔小雅、团子、小天、云舟等），国内延迟更低、单价更便宜"
                : "Direct Volcengine OpenSpeech v3 API with 24+ curated Chinese & dialect voices"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTest("doubao")}
              disabled={testingProvider !== null || !config.doubao.apiKey.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              {testingProvider === "doubao" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <PlugZap className="h-3 w-3" />
              )}
              <span>
                {testingProvider === "doubao" ? c.testing : c.testBtn}
              </span>
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
              <input
                type="checkbox"
                checked={config.doubao.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    doubao: { ...prev.doubao, enabled: e.target.checked, mode: "volcengine" },
                  }))
                }
                className="h-3.5 w-3.5 accent-teal-500"
              />
              <span>{c.enabled}</span>
            </label>
          </div>
        </div>

        {config.doubao.enabled && (
          <>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  API Key / Access Token
                </label>
                <div className="relative">
                  <input
                    type={showKey.doubao ? "text" : "password"}
                    value={config.doubao.apiKey}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        doubao: { ...prev.doubao, apiKey: e.target.value, mode: "volcengine" },
                      }))
                    }
                    placeholder={c.apiKeyPlaceholder}
                    className={`${inputCls} pr-8 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setShowKey((p) => ({ ...p, doubao: !p.doubao }))
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                    aria-label="Toggle key visibility"
                  >
                    {showKey.doubao ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {isZh ? "App ID（使用单 X-Api-Key 时可留空）" : "App ID (Optional for single X-Api-Key)"}
                </label>
                <input
                  type="text"
                  value={config.doubao.appId}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      doubao: { ...prev.doubao, appId: e.target.value },
                    }))
                  }
                  placeholder="1234567890"
                  className={`${inputCls} font-mono`}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {isZh ? "资源 ID (X-Api-Resource-Id)" : "Resource ID (X-Api-Resource-Id)"}
                </label>
                <select
                  value={config.doubao.resourceId || "seed-tts-2.0"}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      doubao: { ...prev.doubao, resourceId: e.target.value },
                    }))
                  }
                  className={`${inputCls} font-mono`}
                >
                  <option value="seed-tts-2.0">seed-tts-2.0 (豆包 2.0)</option>
                  <option value="seed-tts-3.0">seed-tts-3.0 (豆包 3.0)</option>
                  <option value="seed-tts-1.0">seed-tts-1.0 (豆包 1.0)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {isZh ? "自然语言语气指令（可选，如：温柔治愈、语速舒缓）" : "Voice Instruction (Optional, e.g. Warm and natural)"}
                </label>
                <input
                  type="text"
                  value={config.doubao.voiceInstruction}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      doubao: { ...prev.doubao, voiceInstruction: e.target.value },
                    }))
                  }
                  placeholder={isZh ? "留空使用音色默认风格" : "Leave empty for default voice style"}
                  className={inputCls}
                />
              </div>

              <div className="sm:col-span-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-[11px] text-[var(--text-muted)]">
                    {isZh ? "额外自定义音色 ID（可选，已内置 24 个热门音色）" : "Extra Custom Speaker IDs (24 popular voices built-in)"}
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        doubao: {
                          ...prev.doubao,
                          customVoices: [
                            ...(prev.doubao.customVoices ?? []),
                            { name: "", voiceId: "" },
                          ],
                        },
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2 py-0.5 text-[10px] font-medium hover:bg-[var(--bg-hover)]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{isZh ? "添加音色" : "Add Voice"}</span>
                  </button>
                </div>
                {(config.doubao.customVoices ?? []).length > 0 && (
                  <div className="space-y-1.5">
                    {config.doubao.customVoices.map((entry, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={entry.name}
                          onChange={(e) =>
                            setConfig((prev) => {
                              const next = [...prev.doubao.customVoices];
                              next[idx] = { ...next[idx], name: e.target.value };
                              return { ...prev, doubao: { ...prev.doubao, customVoices: next } };
                            })
                          }
                          placeholder={isZh ? "显示名（如：团子 3.0）" : "Display name"}
                          className={`${inputCls} w-1/3`}
                        />
                        <input
                          type="text"
                          value={entry.voiceId}
                          onChange={(e) =>
                            setConfig((prev) => {
                              const next = [...prev.doubao.customVoices];
                              next[idx] = { ...next[idx], voiceId: e.target.value };
                              return { ...prev, doubao: { ...prev.doubao, customVoices: next } };
                            })
                          }
                          placeholder="zh_female_..._uranus_bigtts"
                          className={`${inputCls} flex-1 font-mono`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({
                              ...prev,
                              doubao: {
                                ...prev.doubao,
                                customVoices: prev.doubao.customVoices.filter((_, i) => i !== idx),
                              },
                            }))
                          }
                          className="rounded-md p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                          aria-label="Remove voice"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {renderTestFeedback("doubao")}
          </>
        )}
      </div>

      )}
      {/* 0b. ElevenLabs TTS */}
      {activeProvider === "elevenlabs" && (
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold">ElevenLabs TTS</span>
              <span className="rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] text-violet-400">
                elevenlabs:*
              </span>
              <span className="rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-medium text-teal-400">
                {isZh ? "多语种拟真天花板" : "Multilingual v2 / Flash"}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {isZh
                ? "支持 ElevenLabs Multilingual v2 / Flash v2.5 / v3，内置 12 个热门音色并支持自定义克隆 Voice ID"
                : "ElevenLabs Multilingual v2 / Flash v2.5 / v3 with 12 popular voices + custom cloned Voice IDs"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTest("elevenlabs")}
              disabled={testingProvider !== null || !config.elevenlabs.apiKey.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              {testingProvider === "elevenlabs" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <PlugZap className="h-3 w-3" />
              )}
              <span>
                {testingProvider === "elevenlabs" ? c.testing : c.testBtn}
              </span>
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
              <input
                type="checkbox"
                checked={config.elevenlabs.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    elevenlabs: { ...prev.elevenlabs, enabled: e.target.checked },
                  }))
                }
                className="h-3.5 w-3.5 accent-teal-500"
              />
              <span>{c.enabled}</span>
            </label>
          </div>
        </div>

        {config.elevenlabs.enabled && (
          <>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {c.apiKey} (xi-api-key)
                </label>
                <div className="relative">
                  <input
                    type={showKey.elevenlabs ? "text" : "password"}
                    value={config.elevenlabs.apiKey}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        elevenlabs: { ...prev.elevenlabs, apiKey: e.target.value },
                      }))
                    }
                    placeholder="sk_..."
                    className={`${inputCls} pr-8 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setShowKey((p) => ({ ...p, elevenlabs: !p.elevenlabs }))
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                    aria-label="Toggle key visibility"
                  >
                    {showKey.elevenlabs ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {c.model}
                </label>
                <select
                  value={config.elevenlabs.modelId || "eleven_multilingual_v2"}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      elevenlabs: { ...prev.elevenlabs, modelId: e.target.value },
                    }))
                  }
                  className={`${inputCls} font-mono`}
                >
                  <option value="eleven_multilingual_v2">eleven_multilingual_v2</option>
                  <option value="eleven_flash_v2_5">eleven_flash_v2_5 (Fast)</option>
                  <option value="eleven_turbo_v2_5">eleven_turbo_v2_5 (Turbo)</option>
                  <option value="eleven_v3">eleven_v3 (Expressive)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {c.baseUrl}
                </label>
                <input
                  type="text"
                  value={config.elevenlabs.baseUrl}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      elevenlabs: { ...prev.elevenlabs, baseUrl: e.target.value },
                    }))
                  }
                  placeholder="https://api.elevenlabs.io"
                  className={`${inputCls} font-mono`}
                />
              </div>

              <div className="sm:col-span-2">
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-[11px] text-[var(--text-muted)]">
                    {isZh ? "自定义克隆 / 音色库 Voice ID（可选）" : "Custom / Cloned Voice IDs (Optional)"}
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        elevenlabs: {
                          ...prev.elevenlabs,
                          customVoices: [
                            ...(prev.elevenlabs.customVoices ?? []),
                            { name: "", voiceId: "" },
                          ],
                        },
                      }))
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2 py-0.5 text-[10px] font-medium hover:bg-[var(--bg-hover)]"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{isZh ? "添加音色" : "Add Voice"}</span>
                  </button>
                </div>
                {(config.elevenlabs.customVoices ?? []).length > 0 && (
                  <div className="space-y-1.5">
                    {config.elevenlabs.customVoices.map((entry, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={entry.name}
                          onChange={(e) =>
                            setConfig((prev) => {
                              const next = [...prev.elevenlabs.customVoices];
                              next[idx] = { ...next[idx], name: e.target.value };
                              return { ...prev, elevenlabs: { ...prev.elevenlabs, customVoices: next } };
                            })
                          }
                          placeholder={isZh ? "显示名" : "Display name"}
                          className={`${inputCls} w-1/3`}
                        />
                        <input
                          type="text"
                          value={entry.voiceId}
                          onChange={(e) =>
                            setConfig((prev) => {
                              const next = [...prev.elevenlabs.customVoices];
                              next[idx] = { ...next[idx], voiceId: e.target.value };
                              return { ...prev, elevenlabs: { ...prev.elevenlabs, customVoices: next } };
                            })
                          }
                          placeholder="Voice ID (e.g. EXAVITQu4vr4xnSDxMaL)"
                          className={`${inputCls} flex-1 font-mono`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({
                              ...prev,
                              elevenlabs: {
                                ...prev.elevenlabs,
                                customVoices: prev.elevenlabs.customVoices.filter((_, i) => i !== idx),
                              },
                            }))
                          }
                          className="rounded-md p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                          aria-label="Remove voice"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {renderTestFeedback("elevenlabs")}
          </>
        )}
      </div>

      )}
      {/* 1. OpenAI TTS */}
      {activeProvider === "openai" && (
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold">OpenAI TTS</span>
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                openai:*
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {c.openaiSub}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTest("openai")}
              disabled={testingProvider !== null || !config.openai.apiKey.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              {testingProvider === "openai" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <PlugZap className="h-3 w-3" />
              )}
              <span>
                {testingProvider === "openai" ? c.testing : c.testBtn}
              </span>
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
              <input
                type="checkbox"
                checked={config.openai.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    openai: { ...prev.openai, enabled: e.target.checked },
                  }))
                }
                className="h-3.5 w-3.5 accent-teal-500"
              />
              <span>{c.enabled}</span>
            </label>
          </div>
        </div>

        {config.openai.enabled && (
        <>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.apiKey}
            </label>
            <div className="relative">
              <input
                type={showKey.openai ? "text" : "password"}
                value={config.openai.apiKey}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    openai: { ...prev.openai, apiKey: e.target.value },
                  }))
                }
                placeholder="sk-..."
                className={`${inputCls} pr-8 font-mono`}
              />
              <button
                type="button"
                onClick={() =>
                  setShowKey((p) => ({ ...p, openai: !p.openai }))
                }
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                aria-label="Toggle key visibility"
              >
                {showKey.openai ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.baseUrl}
            </label>
            <input
              type="text"
              value={config.openai.baseUrl}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  openai: { ...prev.openai, baseUrl: e.target.value },
                }))
              }
              placeholder="https://api.openai.com/v1"
              className={`${inputCls} font-mono`}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.model}
            </label>
            <select
              value={config.openai.model}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  openai: { ...prev.openai, model: e.target.value },
                }))
              }
              className={inputCls}
            >
              <option value="gpt-4o-mini-tts">gpt-4o-mini-tts</option>
              <option value="tts-1">tts-1</option>
              <option value="tts-1-hd">tts-1-hd</option>
            </select>
          </div>
        </div>
        {renderTestFeedback("openai")}
        </>
        )}
      </div>

      )}
      {/* 2. MiniMax Speech */}
      {activeProvider === "minimax" && (
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold">MiniMax Speech</span>
              <span className="rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] text-violet-400">
                minimax:*
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {c.minimaxSub}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTest("minimax")}
              disabled={testingProvider !== null || !config.minimax.apiKey.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              {testingProvider === "minimax" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <PlugZap className="h-3 w-3" />
              )}
              <span>
                {testingProvider === "minimax" ? c.testing : c.testBtn}
              </span>
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
              <input
                type="checkbox"
                checked={config.minimax.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    minimax: { ...prev.minimax, enabled: e.target.checked },
                  }))
                }
                className="h-3.5 w-3.5 accent-teal-500"
              />
              <span>{c.enabled}</span>
            </label>
          </div>
        </div>

        {config.minimax.enabled && (
        <>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.apiKey}
            </label>
            <div className="relative">
              <input
                type={showKey.minimax ? "text" : "password"}
                value={config.minimax.apiKey}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    minimax: { ...prev.minimax, apiKey: e.target.value },
                  }))
                }
                placeholder={c.apiKeyPlaceholder}
                className={`${inputCls} pr-8 font-mono`}
              />
              <button
                type="button"
                onClick={() =>
                  setShowKey((p) => ({ ...p, minimax: !p.minimax }))
                }
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                aria-label="Toggle key visibility"
              >
                {showKey.minimax ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.baseUrl}
            </label>
            <input
              type="text"
              value={config.minimax.baseUrl}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  minimax: { ...prev.minimax, baseUrl: e.target.value },
                }))
              }
              placeholder="https://api.minimaxi.com/v1"
              className={`${inputCls} font-mono`}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.model}
            </label>
            <select
              value={config.minimax.model}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  minimax: { ...prev.minimax, model: e.target.value },
                }))
              }
              className={inputCls}
            >
              <option value="speech-02-hd">speech-02-hd</option>
              <option value="speech-02-turbo">speech-02-turbo</option>
              <option value="speech-01-hd">speech-01-hd</option>
              <option value="speech-01-turbo">speech-01-turbo</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.groupId}
            </label>
            <input
              type="text"
              value={config.minimax.groupId}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  minimax: { ...prev.minimax, groupId: e.target.value },
                }))
              }
              placeholder={c.groupIdPlaceholder}
              className={`${inputCls} font-mono`}
            />
          </div>
        </div>
        {renderTestFeedback("minimax")}
        </>
        )}
      </div>

      )}
      {/* 3. Fish Audio */}
      {activeProvider === "fish" && (
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold">Fish Audio</span>
              <span className="rounded bg-teal-500/15 px-1.5 py-0.5 font-mono text-[10px] text-teal-400">
                fish:*
              </span>
              <span className="rounded bg-teal-500/10 px-1.5 py-0.5 text-[10px] text-teal-400">
                {c.fishEmotionBadge}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {c.fishSub}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {config.fish.enabled && (
              <button
                type="button"
                onClick={() => void handleTest("fish")}
                disabled={testingProvider !== null || !config.fish.apiKey.trim()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
              >
                {testingProvider === "fish" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <PlugZap className="h-3 w-3" />
                )}
                <span>{testingProvider === "fish" ? c.testing : c.testBtn}</span>
              </button>
            )}
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
              <input
                type="checkbox"
                checked={config.fish.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    fish: { ...prev.fish, enabled: e.target.checked },
                  }))
                }
                className="h-3.5 w-3.5 accent-teal-500"
              />
              <span>{c.enabled}</span>
            </label>
          </div>
        </div>

        {config.fish.enabled && (
          <>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {c.apiKey}
                </label>
                <div className="relative">
                  <input
                    type={showKey.fish ? "text" : "password"}
                    value={config.fish.apiKey}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        fish: { ...prev.fish, apiKey: e.target.value },
                      }))
                    }
                    placeholder={c.apiKeyPlaceholder}
                    className={`${inputCls} pr-8 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((p) => ({ ...p, fish: !p.fish }))}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                    aria-label="Toggle key visibility"
                  >
                    {showKey.fish ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {c.model}
                </label>
                <select
                  value={config.fish.model}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      fish: { ...prev.fish, model: e.target.value },
                    }))
                  }
                  className={inputCls}
                >
                  <option value="s1">s1</option>
                  <option value="s3-pro">s3-pro</option>
                  <option value="s2-pro">s2-pro</option>
                  <option value="speech-1.6">speech-1.6</option>
                  <option value="speech-1.5">speech-1.5</option>
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  {c.baseUrl}
                </label>
                <input
                  type="text"
                  value={config.fish.baseUrl}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      fish: { ...prev.fish, baseUrl: e.target.value },
                    }))
                  }
                  placeholder="https://api.fish.audio"
                  className={`${inputCls} font-mono`}
                />
              </div>

              <div className="sm:col-span-3">
                <div className="rounded-lg border border-[var(--border-ctrl)]/70 bg-[var(--bg-ctrl)]/40 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      {c.fishCustomVoices}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({
                          ...prev,
                          fish: {
                            ...prev.fish,
                            customVoices: [
                              ...prev.fish.customVoices,
                              { name: "", referenceId: "" },
                            ],
                          },
                        }))
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-400 hover:text-teal-300"
                    >
                      <Plus className="h-3 w-3" />
                      <span>{c.fishAddVoice.replace(/^\+\s*/, "")}</span>
                    </button>
                  </div>

                  {config.fish.customVoices.length === 0 ? (
                    <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                      {c.fishEmptyVoicesHint}
                    </p>
                  ) : (
                    <div className="mt-2 space-y-1.5">
                      {config.fish.customVoices.map((entry, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-12 items-center gap-1.5"
                        >
                          <input
                            type="text"
                            value={entry.name}
                            onChange={(e) => {
                              const val = e.target.value;
                              setConfig((prev) => ({
                                ...prev,
                                fish: {
                                  ...prev.fish,
                                  customVoices: prev.fish.customVoices.map(
                                    (item, i) =>
                                      i === idx ? { ...item, name: val } : item
                                  ),
                                },
                              }));
                            }}
                            placeholder={c.fishVoiceNamePlaceholder}
                            className={`${inputCls} col-span-4`}
                          />
                          <input
                            type="text"
                            value={entry.referenceId}
                            onChange={(e) => {
                              const val = e.target.value;
                              setConfig((prev) => ({
                                ...prev,
                                fish: {
                                  ...prev.fish,
                                  customVoices: prev.fish.customVoices.map(
                                    (item, i) =>
                                      i === idx
                                        ? { ...item, referenceId: val }
                                        : item
                                  ),
                                },
                              }));
                            }}
                            placeholder={c.fishRefIdPlaceholder}
                            className={`${inputCls} col-span-7 font-mono`}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setConfig((prev) => ({
                                ...prev,
                                fish: {
                                  ...prev.fish,
                                  customVoices: prev.fish.customVoices.filter(
                                    (_, i) => i !== idx
                                  ),
                                },
                              }))
                            }
                            className="col-span-1 inline-flex items-center justify-center rounded p-1 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                            aria-label="Remove voice"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
            {renderTestFeedback("fish")}
          </>
        )}
      </div>

      )}
      {/* 4. Azure Speech */}
      {activeProvider === "azure" && (
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold">Azure Speech</span>
              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-400">
                azure:*
              </span>
              <span className="rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-400">
                {c.azureStyleBadge}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {c.azureSub}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTest("azure")}
              disabled={testingProvider !== null || !config.azure.apiKey.trim()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-ctrl)] bg-[var(--bg-ctrl)] px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              {testingProvider === "azure" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <PlugZap className="h-3 w-3" />
              )}
              <span>{testingProvider === "azure" ? c.testing : c.testBtn}</span>
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium">
              <input
                type="checkbox"
                checked={config.azure.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    azure: { ...prev.azure, enabled: e.target.checked },
                  }))
                }
                className="h-3.5 w-3.5 accent-teal-500"
              />
              <span>{c.enabled}</span>
            </label>
          </div>
        </div>

        {config.azure.enabled && (
        <>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.apiKey}
            </label>
            <div className="relative">
              <input
                type={showKey.azure ? "text" : "password"}
                value={config.azure.apiKey}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    azure: { ...prev.azure, apiKey: e.target.value },
                  }))
                }
                placeholder={c.apiKeyPlaceholder}
                className={`${inputCls} pr-8 font-mono`}
              />
              <button
                type="button"
                onClick={() => setShowKey((p) => ({ ...p, azure: !p.azure }))}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                aria-label="Toggle key visibility"
              >
                {showKey.azure ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.region}
            </label>
            <input
              type="text"
              value={config.azure.region}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  azure: { ...prev.azure, region: e.target.value },
                }))
              }
              placeholder="eastus"
              className={`${inputCls} font-mono`}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.customEndpoint}
            </label>
            <input
              type="text"
              value={config.azure.customEndpoint}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  azure: { ...prev.azure, customEndpoint: e.target.value },
                }))
              }
              placeholder={c.customEndpointPlaceholder}
              className={`${inputCls} font-mono`}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
              {c.azureDefaultStyle}
            </label>
            <select
              value={config.azure.defaultStyle ?? ""}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  azure: { ...prev.azure, defaultStyle: e.target.value },
                }))
              }
              className={inputCls}
            >
              {AZURE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value || "default"} value={opt.value}>
                  {locale === "zh-CN" ? opt.labelZh : opt.labelEn}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <label>{c.azureStyleDegree}</label>
              <span className="font-mono text-[var(--text-secondary)]">
                {(config.azure.styleDegree ?? 1.0).toFixed(1)}
              </span>
            </div>
            <input
              type="range"
              min={0.5}
              max={2.0}
              step={0.1}
              value={config.azure.styleDegree ?? 1.0}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  azure: {
                    ...prev.azure,
                    styleDegree: Number(e.target.value),
                  },
                }))
              }
              className="mt-1.5 w-full accent-teal-500"
            />
          </div>
        </div>
        {renderTestFeedback("azure")}
        </>
        )}
      </div>
      )}

      {saveError && (
        <div className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <p className="text-[11px] text-[var(--text-muted)]">{c.voiceHint}</p>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-teal-500 disabled:opacity-50"
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : savedNotice ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          <span>{savedNotice ? c.saved : c.saveBtn}</span>
        </button>
      </div>
    </div>
  );
}
