export interface ProviderGuideItem {
  id: string;
  nameZh: string;
  nameEn: string;
  badge: string;
  badgeCls: string;
  bestForZh: string;
  bestForEn: string;
  prosZh: string;
  prosEn: string;
  limitsZh: string;
  limitsEn: string;
}

export interface CloudTtsFaqItem {
  qZh: string;
  qEn: string;
  aZh: string;
  aEn: string;
}

export const CLOUD_PROVIDER_GUIDE: ProviderGuideItem[] = [
  {
    id: "edge",
    nameZh: "Microsoft Edge TTS（内置）",
    nameEn: "Microsoft Edge TTS (Built-in)",
    badge: "免费",
    badgeCls: "bg-slate-500/15 text-slate-300 border-slate-500/25",
    bestForZh: "草稿试听、日常朗读、零成本保底",
    bestForEn: "Draft preview, daily reading, free fallback",
    prosZh: "完全免费免配置，内置 300+ 多语种音色，开箱即用。",
    prosEn: "100% free with zero setup and 300+ multilingual neural voices.",
    limitsZh: "属于上一代神经语音，长文偏播音腔（略带机器味）；高频批量偶发限流。",
    limitsEn: "Classic neural prosody (slightly announcer-like); occasional rate limits on heavy batches.",
  },
  {
    id: "fal",
    nameZh: "fal.ai 语音聚合网关",
    nameEn: "fal.ai Multi-Model Gateway",
    badge: "fal.ai",
    badgeCls: "bg-sky-500/15 text-sky-400 border-sky-500/25",
    bestForZh: "省心一站式、中英混读、不想注册多家平台",
    bestForEn: "One-key multi-model convenience across EN & ZH",
    prosZh: "1 个 FAL_KEY 同时调用豆包 Seed TTS 3.0、MiniMax Speech 02 HD、ElevenLabs v2。",
    prosEn: "Single FAL_KEY unlocks ByteDance Seed TTS 3.0, MiniMax Speech 02 HD, and ElevenLabs v2.",
    limitsZh: "需海外网络与美元余额（Seed TTS 3.0 约 $0.02/千字）；fal 端豆包预置音色少于火山官网全量库。",
    limitsEn: "Requires USD balance (~$0.02/1k chars for Seed TTS 3.0) and global network; smaller preset voice list than Volcengine direct.",
  },
  {
    id: "doubao",
    nameZh: "豆包语音大模型（火山引擎直连）",
    nameEn: "Doubao Seed TTS (Volcengine Direct)",
    badge: "豆包",
    badgeCls: "bg-amber-500/15 text-amber-400 border-amber-500/25",
    bestForZh: "中文口播、故事、播客、短视频配音主力",
    bestForEn: "Top-tier natural Chinese narration, podcasts & stories",
    prosZh: "中文呼吸感与自然度天花板，内置 24+ 精选中文/方言音色，国内直连快、单价低。",
    prosEn: "Ultra-natural Chinese prosody with 24+ curated voices & dialects, low latency and low cost in CN.",
    limitsZh: "需在火山引擎控制台开通语音服务；音色版本需与 X-Api-Resource-Id（2.0 / 3.0）匹配，错配会报错。",
    limitsEn: "Requires Volcengine Speech console setup; speaker version must match X-Api-Resource-Id (2.0 vs 3.0).",
  },
  {
    id: "minimax",
    nameZh: "MiniMax Speech",
    nameEn: "MiniMax Speech",
    badge: "MiniMax",
    badgeCls: "bg-rose-500/15 text-rose-400 border-rose-500/25",
    bestForZh: "中文有声书、角色配音、中英双语",
    bestForEn: "Audiobooks, character voices, ZH/EN narration",
    prosZh: "有声书与角色音色稳健自然，同时支持国内版（minimaxi.com）与国际版端点。",
    prosEn: "Consistent expressive audiobook/character voices with both CN and Global endpoints.",
    limitsZh: "按字符计费；部分旧版密钥需要额外填写 Group ID。",
    limitsEn: "Billed per character; legacy keys may require an additional Group ID.",
  },
  {
    id: "fish",
    nameZh: "Fish Audio",
    nameEn: "Fish Audio",
    badge: "Fish",
    badgeCls: "bg-cyan-500/15 text-cyan-400 border-cyan-500/25",
    bestForZh: "强情绪表达、社区/自定义克隆音色",
    bestForEn: "Expressive inline emotions & community cloned voices",
    prosZh: "支持 [温柔缓慢] [sigh] [whispering] [laughs] 行内情绪标签，社区音色丰富。",
    prosEn: "Supports inline emotion tags like [sigh], [whispering], [laughs] and rich community voices.",
    limitsZh: "需自行在设置中添加 reference_id；情绪标签仅 Fish 引擎生效（切其他引擎会自动过滤不念出）。",
    limitsEn: "Requires adding reference_id entries; inline emotion tags apply only to Fish (stripped on other engines).",
  },
  {
    id: "elevenlabs",
    nameZh: "ElevenLabs",
    nameEn: "ElevenLabs",
    badge: "11Labs",
    badgeCls: "bg-violet-500/15 text-violet-400 border-violet-500/25",
    bestForZh: "英文及海外多语种配音、影视级旁白",
    bestForEn: "English & multilingual realism, cinematic narration",
    prosZh: "英文及欧洲语种拟真度天花板，支持 Multilingual v2 / Flash v2.5 / v3 与克隆 Voice ID。",
    prosEn: "Benchmark realism for English & European languages with v2/Flash/v3 models and custom Voice IDs.",
    limitsZh: "单价相对偏高、需海外网络；免费额度较低且受商用条款限制。",
    limitsEn: "Higher per-character cost; free tier has tight quotas and non-commercial restrictions.",
  },
  {
    id: "openai",
    nameZh: "OpenAI TTS（及兼容中转）",
    nameEn: "OpenAI TTS (and compatible relays)",
    badge: "OpenAI",
    badgeCls: "bg-emerald-500/15 text-emerald-400 border-emerald-500/25",
    bestForZh: "已有 OpenAI / 中转 Key 的快捷复用",
    bestForEn: "Quick reuse of existing OpenAI or compatible relay keys",
    prosZh: "支持自定义 Base URL，兼容绝大多数 OpenAI 格式中转站（/v1/audio/speech）。",
    prosEn: "Custom Base URL works with almost any OpenAI-compatible /v1/audio/speech gateway.",
    limitsZh: "中文自然度不如豆包 / MiniMax，不支持细粒度情绪标签。",
    limitsEn: "Chinese prosody trails Doubao/MiniMax; no fine-grained emotion tag controls.",
  },
  {
    id: "azure",
    nameZh: "Azure Speech",
    nameEn: "Microsoft Azure Speech",
    badge: "Azure",
    badgeCls: "bg-blue-500/15 text-blue-400 border-blue-500/25",
    bestForZh: "企业级稳定、SSML 情绪风格与多语种",
    bestForEn: "Enterprise reliability & SSML express-as styles",
    prosZh: "稳定性极高，支持 SSML 情绪风格（gentle / calm / cheerful 等）和强度微调，每月有免费层。",
    prosEn: "High SLA reliability with SSML style & intensity controls plus a monthly free tier.",
    limitsZh: "底层仍偏传统神经语音，拟真度略逊于新一代大模型 TTS；需确保 Region 与密钥区域一致。",
    limitsEn: "Classic neural timbre compared to latest LLM TTS; Region must match your Azure Speech resource.",
  },
];

export const CLOUD_TTS_FAQS: CloudTtsFaqItem[] = [
  {
    qZh: "怎么一眼分清当前合成用的是免费 Edge，还是在扣云端额度？",
    qEn: "How can I tell whether synthesis uses free Edge or a paid cloud API?",
    aZh: "看顶部音色按钮左侧的彩色小徽章：显示「豆包 / fal.ai / MiniMax / Fish / 11Labs / OpenAI / Azure」表示走云端 BYOK 额度；显示「本地」表示离线克隆；没有徽章则是免费的微软 Edge TTS。",
    aEn: "Check the colored badge on the top voice button: a provider pill (fal.ai, Doubao, MiniMax, etc.) means Cloud BYOK; 'Local' means offline voice clone; no badge means free Microsoft Edge TTS.",
  },
  {
    qZh: "fal.ai 里的豆包和火山引擎直连的豆包有什么区别？",
    qEn: "What is the difference between Doubao on fal.ai vs Volcengine direct?",
    aZh: "底层同属字节 Seed TTS 大模型。火山引擎直连国内速度更快、中文/方言音色最全且单价更低；fal.ai 胜在只需 1 个 Key 就能同时用豆包 3.0 + MiniMax + ElevenLabs，免去多平台注册。",
    aEn: "Both run ByteDance Seed TTS. Volcengine direct is faster in China with the fullest Chinese voice catalog and lower cost; fal.ai is ideal if you want one single key for Seed TTS 3.0 + MiniMax + ElevenLabs.",
  },
  {
    qZh: "长文反复改稿、重新合成会重复扣云端费用吗？",
    qEn: "Will editing a long script re-bill unchanged paragraphs?",
    aZh: "不会。VoxFoundry 内置段落级 SHA-256 增量缓存：修改其中某一段时，未改动的段落直接复用本地音频缓存，只对改动的段落请求云端 API。",
    aEn: "No. VoxFoundry uses paragraph-level SHA-256 caching: unchanged paragraphs reuse local cached audio and only edited blocks call the cloud API.",
  },
  {
    qZh: "我的 API Key 安全吗？会经过第三方服务器吗？",
    qEn: "Are my API keys stored securely?",
    aZh: "所有 API Key 仅保存在本机应用数据目录，合成请求由桌面端直接发往对应厂商官方接口，不经过任何第三方中转或统计服务器。",
    aEn: "Keys are stored locally on your machine only. Requests go directly from the desktop app to your chosen provider endpoint with no intermediary server.",
  },
];
