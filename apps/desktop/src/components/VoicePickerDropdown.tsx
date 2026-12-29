import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  Clock,
  Cloud,
  Loader2,
  Mic,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Star,
  Volume2,
  X,
} from "lucide-react";
import type { LocaleCode } from "../i18n/locales";
import type { CloudProviderId, VoiceInfo } from "../lib/types";
import {
  getCloudProviderBadge,
  getCloudProviderFromVoice,
  getCloudProviderLabel,
  isCloudVoice,
} from "../lib/cloudTtsBridge";
import {
  getActiveLocalModelId,
  getCommercialLocalModelLabel,
  isLocalModelCommercial,
  isVoiceCommercial,
  subscribeActiveLocalModel,
} from "../lib/voiceCommercial";
import {
  getVoiceDisplayMeta,
  type VoiceAliasMap,
} from "../lib/voiceAliases";

interface VoicePickerDropdownProps {
  voices: VoiceInfo[];
  myVoices?: VoiceInfo[];
  onOpenRecordMyVoice?: () => void;
  onOpenCloudSettings?: () => void;
  favoriteVoices?: VoiceInfo[];
  favoriteVoiceIds?: Set<string>;
  recentVoices: VoiceInfo[];
  recommendedVoices: VoiceInfo[];
  otherVoices: VoiceInfo[];
  voiceAliases: VoiceAliasMap;
  locale: LocaleCode;
  selectedVoice: string;
  onSelect: (shortName: string) => void;
  onPreview: (voice: VoiceInfo) => void;
  onToggleFavorite?: (shortName: string) => void;
  loadingPreviewVoice: string | null;
  playingPreviewVoice: string | null;
  favoritesLabel?: string;
  favoritesTabLabel?: string;
  recentTabLabel?: string;
  recommendedTabLabel?: string;
  allTabLabel?: string;
  emptyFavoritesHint?: string;
  starVoiceLabel?: string;
  unstarVoiceLabel?: string;
  recentLabel: string;
  recommendedLabel: string;
  allVoicesLabel: string;
  searchPlaceholder?: string;
  isDark: boolean;
  align?: "left" | "right";
  placement?: "bottom" | "top";
  fullWidth?: boolean;
}

type VoicePickerTab =
  | "myvoices"
  | "commercial"
  | "cloud"
  | "favorites"
  | "recent"
  | "recommended"
  | "all";

export function VoicePickerDropdown({
  voices,
  myVoices = [],
  onOpenRecordMyVoice,
  onOpenCloudSettings,
  favoriteVoices = [],
  favoriteVoiceIds,
  recentVoices,
  recommendedVoices,
  otherVoices,
  voiceAliases,
  locale,
  selectedVoice,
  onSelect,
  onPreview,
  onToggleFavorite,
  loadingPreviewVoice,
  playingPreviewVoice,
  favoritesLabel = "Favorites",
  favoritesTabLabel,
  recentTabLabel,
  recommendedTabLabel,
  allTabLabel,
  emptyFavoritesHint = "Click ★ on any voice to pin it here",
  starVoiceLabel = "Pin to favorites",
  unstarVoiceLabel = "Remove from favorites",
  recentLabel,
  recommendedLabel,
  allVoicesLabel,
  searchPlaceholder,
  isDark: _isDark,
  align = "right",
  placement = "bottom",
  fullWidth = false,
}: VoicePickerDropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<VoicePickerTab>(() =>
    favoriteVoices.length > 0 ? "favorites" : "recommended"
  );
  const [cloudProviderFilter, setCloudProviderFilter] = useState<
    CloudProviderId | "all"
  >("all");
  const [activeLocalModelId, setActiveLocalModelId] = useState<string>(() =>
    getActiveLocalModelId()
  );

  useEffect(() => {
    setActiveLocalModelId(getActiveLocalModelId());
    return subscribeActiveLocalModel(setActiveLocalModelId);
  }, []);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [popoverStyle, setPopoverStyle] = useState<React.CSSProperties>({});

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      if (window.innerWidth < 640) {
        setPopoverStyle({});
        return;
      }
      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect) return;
      const popoverW = 360;
      const estimatedH = 420;
      const margin = 12;

      let left = align === "left" ? rect.left : rect.right - popoverW;
      left = Math.max(margin, Math.min(left, window.innerWidth - popoverW - margin));

      const spaceBelow = window.innerHeight - rect.bottom - margin;
      const spaceAbove = rect.top - margin;
      const openUpward =
        placement === "top" || (spaceBelow < estimatedH && spaceAbove > spaceBelow);

      if (openUpward) {
        setPopoverStyle({
          position: "fixed",
          left,
          bottom: window.innerHeight - rect.top + 8,
          width: popoverW,
          maxHeight: Math.min(460, Math.max(240, spaceAbove - 8)),
        });
      } else {
        setPopoverStyle({
          position: "fixed",
          left,
          top: rect.bottom + 8,
          width: popoverW,
          maxHeight: Math.min(460, Math.max(240, spaceBelow - 8)),
        });
      }
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, align, placement]);

  const activeVoice = useMemo(
    () => voices.find((v) => v.shortName === selectedVoice) ?? voices[0],
    [voices, selectedVoice]
  );

  const activeMeta = useMemo(
    () =>
      activeVoice
        ? getVoiceDisplayMeta(activeVoice, voiceAliases, locale)
        : null,
    [activeVoice, voiceAliases, locale]
  );

  const effectiveVoiceId = activeVoice?.shortName ?? selectedVoice;

  const activeCloudBadge = useMemo(
    () => getCloudProviderBadge(effectiveVoiceId, locale),
    [effectiveVoiceId, locale]
  );

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveTab((prev) => {
      if (prev === "favorites" && favoriteVoices.length === 0) {
        return "recommended";
      }
      if (prev === "recent" && recentVoices.length === 0) {
        return favoriteVoices.length > 0 ? "favorites" : "recommended";
      }
      return prev;
    });
    const focusTimer = window.setTimeout(
      () => searchInputRef.current?.focus(),
      20
    );

    function handleOutsideClick(e: globalThis.MouseEvent) {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const hasSearch = query.trim().length > 0;

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const matched = voices.filter((v) =>
      getVoiceDisplayMeta(v, voiceAliases, locale).searchText.includes(q)
    );
    if (!favoriteVoiceIds || favoriteVoiceIds.size === 0) {
      return matched.slice(0, 80);
    }
    return [...matched]
      .sort((a, b) => {
        const aFav = favoriteVoiceIds.has(a.shortName) ? 0 : 1;
        const bFav = favoriteVoiceIds.has(b.shortName) ? 0 : 1;
        return aFav - bFav;
      })
      .slice(0, 80);
  }, [query, voices, voiceAliases, locale, favoriteVoiceIds]);

  const cloudVoices = useMemo(
    () => voices.filter((v) => isCloudVoice(v.shortName)),
    [voices]
  );

  const commercialVoices = useMemo(() => {
    const seen = new Set<string>();
    const out: VoiceInfo[] = [];
    for (const v of [...myVoices, ...cloudVoices]) {
      if (isVoiceCommercial(v, activeLocalModelId) && !seen.has(v.shortName)) {
        seen.add(v.shortName);
        out.push(v);
      }
    }
    return out;
  }, [myVoices, cloudVoices, activeLocalModelId]);

  const localIsCommercial = isLocalModelCommercial(activeLocalModelId);

  const cloudVoiceGroups = useMemo(() => {
    const order: CloudProviderId[] = [
      "fal",
      "doubao",
      "elevenlabs",
      "minimax",
      "fish",
      "openai",
      "azure",
    ];
    const map = new Map<CloudProviderId, VoiceInfo[]>();
    for (const v of cloudVoices) {
      const p = getCloudProviderFromVoice(v.shortName);
      if (!p) continue;
      const list = map.get(p) ?? [];
      list.push(v);
      map.set(p, list);
    }
    return order
      .filter((p) => (map.get(p)?.length ?? 0) > 0)
      .map((p) => ({
        provider: p,
        label: getCloudProviderLabel(p, locale),
        voices: map.get(p)!,
      }));
  }, [cloudVoices, locale]);

  const filteredCloudGroups = useMemo(() => {
    if (cloudProviderFilter === "all") return cloudVoiceGroups;
    const filtered = cloudVoiceGroups.filter(
      (g) => g.provider === cloudProviderFilter
    );
    return filtered.length > 0 ? filtered : cloudVoiceGroups;
  }, [cloudVoiceGroups, cloudProviderFilter]);

  const allTabVoices = useMemo(() => {
    const seen = new Set<string>();
    const ordered: VoiceInfo[] = [];
    for (const v of [...cloudVoices, ...favoriteVoices, ...recommendedVoices, ...otherVoices]) {
      if (!seen.has(v.shortName)) {
        seen.add(v.shortName);
        ordered.push(v);
      }
    }
    return ordered.slice(0, 120);
  }, [cloudVoices, favoriteVoices, recommendedVoices, otherVoices]);

  const recommendedSet = useMemo(
    () => new Set(recommendedVoices.map((v) => v.shortName)),
    [recommendedVoices]
  );

  const visibleTabs = useMemo(() => {
    const tabs: { id: VoicePickerTab; label: string; count?: number }[] = [];
    if (onOpenRecordMyVoice || myVoices.length > 0) {
      tabs.push({
        id: "myvoices",
        label: locale === "zh-CN" ? "我的声音" : "My Voices",
        count: myVoices.length,
      });
    }
    tabs.push({
      id: "commercial",
      label: locale === "zh-CN" ? "可商用" : "Commercial",
      count: commercialVoices.length,
    });
    if (cloudVoices.length > 0 || onOpenCloudSettings) {
      tabs.push({
        id: "cloud",
        label: locale === "zh-CN" ? "云端" : "Cloud",
        count: cloudVoices.length,
      });
    }
    if (onToggleFavorite || favoriteVoices.length > 0) {
      tabs.push({
        id: "favorites",
        label: favoritesTabLabel ?? favoritesLabel,
        count: favoriteVoices.length,
      });
    }
    if (recentVoices.length > 0) {
      tabs.push({
        id: "recent",
        label: recentTabLabel ?? recentLabel,
        count: recentVoices.length,
      });
    }
    if (recommendedVoices.length > 0) {
      tabs.push({
        id: "recommended",
        label: recommendedTabLabel ?? recommendedLabel,
      });
    }
    tabs.push({
      id: "all",
      label: allTabLabel ?? allVoicesLabel,
    });
    return tabs;
  }, [
    onOpenRecordMyVoice,
    onOpenCloudSettings,
    myVoices.length,
    commercialVoices.length,
    cloudVoices.length,
    locale,
    onToggleFavorite,
    favoriteVoices.length,
    recentVoices.length,
    recommendedVoices.length,
    favoritesTabLabel,
    favoritesLabel,
    recentTabLabel,
    recentLabel,
    recommendedTabLabel,
    recommendedLabel,
    allTabLabel,
    allVoicesLabel,
  ]);

  const currentTabVoices = useMemo(() => {
    if (activeTab === "myvoices") return myVoices;
    if (activeTab === "commercial") return commercialVoices;
    if (activeTab === "cloud") return cloudVoices;
    if (activeTab === "favorites") return favoriteVoices;
    if (activeTab === "recent") return recentVoices;
    if (activeTab === "recommended") return recommendedVoices;
    return allTabVoices;
  }, [activeTab, myVoices, commercialVoices, cloudVoices, favoriteVoices, recentVoices, recommendedVoices, allTabVoices]);

  function renderVoiceRow(v: VoiceInfo, isRecommended: boolean) {
    const isSelected = v.shortName === selectedVoice;
    const isFavorite = favoriteVoiceIds?.has(v.shortName) ?? false;
    const isLoading = loadingPreviewVoice === v.shortName;
    const isPlaying = playingPreviewVoice === v.shortName;
    const meta = getVoiceDisplayMeta(v, voiceAliases, locale);
    const cloudBadge = getCloudProviderBadge(v.shortName, locale);

    return (
      <div
        key={v.shortName}
        className="group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 transition"
        style={{
          backgroundColor: isSelected ? "var(--nav-active-bg)" : "transparent",
          color: isSelected ? "var(--nav-active-text)" : "var(--text-primary)",
        }}
      >
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onSelect(v.shortName);
            setOpen(false);
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <span className="flex h-4 w-4 shrink-0 items-center justify-center">
            {isSelected ? (
              <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" />
            ) : isRecommended ? (
              <span className="text-[10px] text-[var(--accent-text)]">★</span>
            ) : null}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-medium">
                {meta.displayName}
              </span>
              {v.status === "Local" && (
                <span className="shrink-0 rounded px-1 py-0.5 text-[9px] font-semibold bg-indigo-500/15 text-indigo-500">
                  {locale === "zh-CN" ? "本地" : "Local"}
                </span>
              )}
              {cloudBadge && (
                <span
                  className={`shrink-0 rounded border px-1 py-0.5 text-[9px] font-semibold leading-none ${cloudBadge.className}`}
                >
                  {cloudBadge.label}
                </span>
              )}
              {meta.personaTag && (
                <span className="shrink-0 rounded px-1 py-0.5 text-[9px] font-medium text-[var(--text-secondary)] bg-[var(--bg-ctrl)]">
                  {meta.personaTag}
                </span>
              )}
            </div>
            <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
              {meta.hasCustomAlias
                ? `${meta.defaultName} · ${v.locale} · ${v.gender}`
                : `${v.locale} · ${v.gender}`}
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {onToggleFavorite && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(v.shortName);
              }}
              title={isFavorite ? unstarVoiceLabel : starVoiceLabel}
              aria-label={isFavorite ? unstarVoiceLabel : starVoiceLabel}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition ${
                isFavorite
                  ? "text-amber-400 hover:bg-amber-500/15"
                  : "text-[var(--text-muted)] opacity-60 hover:opacity-100 hover:text-amber-400 hover:bg-[var(--bg-ctrl)]"
              }`}
            >
              <Star
                className={`h-3.5 w-3.5 ${isFavorite ? "fill-amber-400" : ""}`}
              />
            </button>
          )}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              onPreview(v);
            }}
            disabled={isLoading}
            title="Preview voice"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border transition disabled:opacity-60 sm:h-7 sm:w-7"
            style={{
              backgroundColor: isPlaying ? "var(--play-bg)" : "var(--bg-ctrl)",
              borderColor: isPlaying ? "transparent" : "var(--border-ctrl)",
              color: isPlaying ? "var(--play-text)" : "var(--text-secondary)",
            }}
          >
            {isLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isPlaying ? (
              <Square className="h-2.5 w-2.5 fill-current" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef} data-no-drag className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
          fullWidth ? "w-full justify-between" : "max-w-[235px]"
        }`}
        style={{
          backgroundColor: open ? "var(--nav-active-bg)" : "var(--bg-ctrl)",
          borderColor: open ? "var(--border-focus)" : "var(--border-ctrl)",
          color: "var(--text-primary)",
        }}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Volume2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
          {activeCloudBadge ? (
            <span
              className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold leading-none ${activeCloudBadge.className}`}
            >
              {activeCloudBadge.label}
            </span>
          ) : effectiveVoiceId.startsWith("local:") ? (
            <span className="shrink-0 rounded border border-indigo-500/25 bg-indigo-500/15 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-indigo-400">
              {locale === "zh-CN" ? "本地" : "Local"}
            </span>
          ) : null}
          <span className="truncate">
            {activeMeta?.compactLabel ?? activeVoice?.friendlyName ?? selectedVoice}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[105] bg-black/50 backdrop-blur-[2px] sm:hidden"
              onClick={() => setOpen(false)}
            />
            <div
              ref={popoverRef}
              className="animate-sheet-up safe-bottom fixed inset-x-0 bottom-0 z-[110] flex max-h-[82dvh] flex-col overflow-hidden rounded-t-2xl border-t shadow-2xl sm:animate-none sm:inset-auto sm:rounded-xl sm:border sm:pb-0"
              style={{
                backgroundColor: "var(--bg-panel)",
                borderColor: "var(--border-ctrl)",
                color: "var(--text-primary)",
                ...popoverStyle,
              }}
            >
            {/* Mobile Drag Handle */}
            <div className="flex shrink-0 justify-center pb-1 pt-2.5 sm:hidden">
              <div className="h-1 w-10 rounded-full bg-[var(--border-ctrl)]" />
            </div>

            {/* Search input */}
            <div
              className="flex shrink-0 items-center gap-2 border-b px-3 py-2.5"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  searchPlaceholder ?? "Search alias, voice (zh-CN, Yunxi...)"
                }
                className="w-full bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:hidden"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

          {/* Category Tabs (hidden while actively searching) */}
          {!hasSearch && (
            <div
              className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2 py-1.5 no-scrollbar"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              {visibleTabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setActiveTab(tab.id)}
                    className="flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition"
                    style={{
                      backgroundColor: active
                        ? "var(--nav-active-bg)"
                        : "transparent",
                      color: active
                        ? "var(--nav-active-text)"
                        : "var(--text-muted)",
                    }}
                  >
                    {tab.id === "myvoices" && (
                      <Mic className="h-3 w-3 shrink-0 text-teal-500" />
                    )}
                    {tab.id === "commercial" && (
                      <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-500" />
                    )}
                    {tab.id === "cloud" && (
                      <Cloud className="h-3 w-3 shrink-0 text-sky-400" />
                    )}
                    {tab.id === "favorites" && (
                      <Star
                        className={`h-3 w-3 shrink-0 ${
                          active ? "fill-amber-400 text-amber-400" : ""
                        }`}
                      />
                    )}
                    {tab.id === "recent" && (
                      <Clock className="h-3 w-3 shrink-0" />
                    )}
                    <span className="truncate">{tab.label}</span>
                    {tab.count !== undefined && tab.count > 0 && (
                      <span className="text-[10px] opacity-70">
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Scrollable Voice List */}
          <div className="max-h-64 overflow-y-auto p-2">
            {hasSearch ? (
              searchResults.length > 0 ? (
                <div className="space-y-0.5">
                  {searchResults.map((v) =>
                    renderVoiceRow(v, recommendedSet.has(v.shortName))
                  )}
                </div>
              ) : (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                  No matching voices
                </div>
              )
            ) : activeTab === "commercial" && commercialVoices.length > 0 ? (
              <div className="space-y-2">
                <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1.5 text-[10px] leading-relaxed text-emerald-600 dark:text-emerald-300">
                  {locale === "zh-CN"
                    ? "适用于 YouTube / B站分成、播客、商业视频等场景（云端请用付费套餐；克隆音色须为本人或已获授权声音）。"
                    : "Suitable for monetized YouTube, podcasts & commercial projects (use paid API tiers; voice cloning requires consent)."}
                </div>
                {localIsCommercial && myVoices.length > 0 && (
                  <div>
                    <div className="mb-1 flex items-center justify-between px-2 text-[10px] font-semibold uppercase tracking-wide text-emerald-500">
                      <span>
                        {locale === "zh-CN"
                          ? `本地可商用 (${getCommercialLocalModelLabel(activeLocalModelId)})`
                          : `Local Commercial (${getCommercialLocalModelLabel(activeLocalModelId)})`}
                      </span>
                      <span className="font-mono opacity-75">
                        {myVoices.length}
                      </span>
                    </div>
                    <div className="space-y-0.5">
                      {myVoices.map((v) =>
                        renderVoiceRow(v, recommendedSet.has(v.shortName))
                      )}
                    </div>
                  </div>
                )}
                {cloudVoiceGroups.map((group) => (
                  <div key={group.provider}>
                    <div className="mb-1 flex items-center justify-between px-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      <span>{group.label}</span>
                      <span className="font-mono opacity-75">
                        {group.voices.length}
                      </span>
                    </div>
                    <div className="space-y-0.5">
                      {group.voices.map((v) =>
                        renderVoiceRow(v, recommendedSet.has(v.shortName))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : activeTab === "cloud" && cloudVoiceGroups.length > 0 ? (
              <div className="space-y-2">
                {cloudVoiceGroups.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1 px-1 pb-1">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setCloudProviderFilter("all")}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                        cloudProviderFilter === "all"
                          ? "bg-teal-500/15 text-teal-400"
                          : "bg-[var(--bg-ctrl)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {locale === "zh-CN" ? `全部 (${cloudVoices.length})` : `All (${cloudVoices.length})`}
                    </button>
                    {cloudVoiceGroups.map((g) => {
                      const active = cloudProviderFilter === g.provider;
                      return (
                        <button
                          key={g.provider}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setCloudProviderFilter(g.provider)}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition ${
                            active
                              ? "bg-teal-500/15 text-teal-400"
                              : "bg-[var(--bg-ctrl)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {g.label} ({g.voices.length})
                        </button>
                      );
                    })}
                  </div>
                )}
                {filteredCloudGroups.map((group) => (
                  <div key={group.provider}>
                    <div className="mb-1 flex items-center justify-between px-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      <span>{group.label}</span>
                      <span className="font-mono opacity-75">
                        {group.voices.length}
                      </span>
                    </div>
                    <div className="space-y-0.5">
                      {group.voices.map((v) =>
                        renderVoiceRow(v, recommendedSet.has(v.shortName))
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : currentTabVoices.length > 0 ? (
              <div className="space-y-0.5">
                {currentTabVoices.map((v) =>
                  renderVoiceRow(v, recommendedSet.has(v.shortName))
                )}
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-[var(--text-muted)] space-y-2 px-3">
                <div className="leading-relaxed">
                  {activeTab === "myvoices"
                    ? locale === "zh-CN"
                      ? "还没有录制个人音色"
                      : "No personal voices recorded yet"
                    : activeTab === "commercial"
                      ? locale === "zh-CN"
                        ? "暂未启用可商用音色。微软 Edge 与本地 F5-TTS（CC-BY-NC）仅限非商用；做 YouTube/B站分成或商业项目，请安装本地 M5-TTS（Apache-2.0）或配置云端付费 API。"
                        : "No commercial voices enabled yet. Edge TTS and local F5-TTS (CC-BY-NC) are non-commercial only. Install local M5-TTS (Apache-2.0) or configure a paid Cloud TTS provider for monetized YouTube or commercial work."
                      : activeTab === "cloud"
                        ? locale === "zh-CN"
                          ? "尚未启用云端大模型音色（支持豆包 Seed TTS 3.0、ElevenLabs、MiniMax、Fish Audio、OpenAI 等）"
                          : "No cloud TTS provider enabled yet (Doubao Seed TTS 3.0, ElevenLabs, MiniMax, Fish Audio, OpenAI)"
                        : activeTab === "favorites"
                          ? emptyFavoritesHint
                          : "No matching voices"}
                </div>
                {activeTab === "commercial" && onOpenCloudSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenCloudSettings();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {locale === "zh-CN"
                      ? "配置可商用云端引擎"
                      : "Configure Commercial Cloud TTS"}
                  </button>
                )}
                {activeTab === "myvoices" && onOpenRecordMyVoice && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenRecordMyVoice();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-500"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {locale === "zh-CN" ? "录制我的音色" : "Record My Voice"}
                  </button>
                )}
                {activeTab === "cloud" && onOpenCloudSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenCloudSettings();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-500"
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    {locale === "zh-CN" ? "去设置配置云端语音引擎" : "Configure Cloud TTS"}
                  </button>
                )}
              </div>
            )}
          </div>

          {activeTab === "cloud" && onOpenCloudSettings && cloudVoices.length > 0 && (
            <div
              className="shrink-0 border-t px-2.5 py-2"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenCloudSettings();
                }}
                className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-dashed px-2.5 py-1.5 text-[11px] font-medium text-sky-500 transition hover:bg-sky-500/10 dark:text-sky-400 sm:min-h-0"
                style={{ borderColor: "var(--border-ctrl)" }}
              >
                <Cloud className="h-3 w-3" />
                {locale === "zh-CN" ? "+ 配置 / 管理云端语音引擎" : "+ Manage Cloud TTS Engines"}
              </button>
            </div>
          )}

          {activeTab !== "cloud" && onOpenRecordMyVoice && (activeTab !== "myvoices" || myVoices.length > 0) && (
            <div
              className="shrink-0 border-t px-2.5 py-2"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenRecordMyVoice();
                }}
                className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg border border-dashed px-2.5 py-1.5 text-[11px] font-medium text-teal-600 transition hover:bg-teal-500/10 dark:text-teal-400 sm:min-h-0"
                style={{ borderColor: "var(--border-ctrl)" }}
              >
                <Mic className="h-3 w-3" />
                {locale === "zh-CN" ? "+ 录制 / 管理我的音色" : "+ Record / Manage My Voices"}
              </button>
            </div>
          )}
        </div>
        </>,
        document.body
      )}
    </div>
  );
}
