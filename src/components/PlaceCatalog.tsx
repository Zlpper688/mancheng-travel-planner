"use client";

/**
 * 景点图鉴（竖栏里的「图鉴」）。
 *
 * 2026-12-01 复诊的两条真问题，这一版都改了：
 *   1. 「六个筛选项全是 0，转圈 9 秒」——数据没到时把 `?? 0` 直接印在筛选片上，
 *      看起来像「这座城一个景点都没有」。现在数据没到就不渲染筛选行，
 *      换成一个说得清的等待态：先出快速结果、再深挖全城、已经等了几秒。
 *   2. 「每个页面各有一套胶囊/按钮/搜索框」——全部换成 ui/primitives
 *      的 Chip / Button / SearchField / Notice，与概览、诊断、设置页同一套形状。
 *
 * 交互没变：搜索、按人气分级与主题筛选、只看已选、加入/移除、点卡片在地图上定位。
 */
import { useEffect, useMemo, useState } from "react";
import {
  CATALOG_THEME_COLORS,
  CATALOG_THEME_LABELS,
  CATALOG_THEME_ORDER,
  POPULARITY_TIERS,
  TIER_BY_ID,
  type CatalogEntry,
  type CatalogResult,
  type CatalogThemeId,
  type PopularityTier,
} from "@/lib/catalog";
import { CATEGORY_LABELS } from "@/lib/constants";
import type { Place } from "@/lib/types";
import { Icon } from "./Icon";
import PlacePhoto from "./PlacePhoto";
import { Spinner, cn } from "./ui";
import { Button, Card, Chip, Notice, SearchField } from "./ui/primitives";

const MAX_SELECTION = 40;
const PAGE_SIZE = 40;

const TIER_BADGE: Record<PopularityTier, string> = {
  icon: "bg-accent-soft text-accent-deep",
  must: "bg-amber-soft text-amber",
  recommend: "bg-jade-soft text-jade",
  hidden: "bg-paper-deep text-ink-soft",
};

/** 等待秒数：等待态里唯一一个会动的数字，至少让「转圈」有刻度。 */
function useElapsed(active: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!active) {
      setSeconds(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setSeconds(Math.round((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return seconds;
}

export interface PlaceCatalogProps {
  city: string;
  catalog: CatalogResult | null;
  loading: boolean;
  error: { message: string; hint?: string } | null;
  selectedIds: string[];
  focus: { placeId: string; nonce: number } | null;
  onToggle: (place: Place) => void;
  onClear: () => void;
  onRefresh: () => void;
  onPlan: () => void;
  onFocus: (placeId: string) => void;
  scanning?: boolean;
  scanNote?: string | null;
}

export default function PlaceCatalog({
  city,
  catalog,
  loading,
  error,
  selectedIds,
  focus,
  onToggle,
  onClear,
  onRefresh,
  onPlan,
  onFocus,
  scanning = false,
  scanNote = null,
}: PlaceCatalogProps) {
  const [query, setQuery] = useState("");
  const [tier, setTier] = useState<PopularityTier | "all">("all");
  const [theme, setTheme] = useState<CatalogThemeId | "all">("all");
  const [onlySelected, setOnlySelected] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const elapsed = useElapsed(loading && !catalog);

  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [query, tier, theme, onlySelected]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const entries = catalog?.entries ?? [];
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (tier !== "all" && entry.tier !== tier) return false;
      if (theme !== "all" && entry.theme !== theme) return false;
      if (onlySelected && !selectedSet.has(entry.place.id)) return false;
      if (!keyword) return true;
      const haystack = [
        entry.place.name,
        entry.intro,
        entry.place.address ?? "",
        entry.bestTime ?? "",
        entry.booking ?? "",
        entry.duration ?? "",
        CATALOG_THEME_LABELS[entry.theme],
        ...entry.tags,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(keyword);
    });
  }, [entries, query, tier, theme, onlySelected, selectedSet]);

  const visible = filtered.slice(0, limit);
  const hasFilters =
    Boolean(query.trim()) || tier !== "all" || theme !== "all" || onlySelected;

  return (
    <Card variant="panel" className="p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 className="font-serif text-h3-lg tracking-wide text-ink">景点图鉴</h2>
          <p className="mt-0.5 text-meta text-ink-faint">
            {catalog
              ? `${city} · 共 ${catalog.total} 个景点 · ${catalog.sourceNote || "自动汇总"}`
              : `${city} · 正在等待景点数据`}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {catalog ? (
            <span className="hidden text-micro tabular-nums text-ink-faint sm:inline">
              更新于{" "}
              {new Date(catalog.updatedAt).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          ) : null}
          <Button variant="secondary" size="sm" onClick={onRefresh} disabled={loading}>
            <Icon name="refresh" size={11} />
            刷新
          </Button>
        </div>
      </div>

      {catalog?.sniff ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-micro leading-relaxed text-ink-faint">
          <span className="rounded-full bg-paper-deep/70 px-2 py-0.5 font-medium text-ink-soft">
            {catalog.sniff.stage === "deep" ? "全城深挖" : "快速扫描"}
          </span>
          {catalog.sniff.bySource.amap ? <span>高德 {catalog.sniff.bySource.amap}</span> : null}
          {catalog.sniff.bySource.osm ? (
            <span>OpenStreetMap {catalog.sniff.bySource.osm}</span>
          ) : null}
          {catalog.sniff.bySource.wikidata ? (
            <span>Wikidata {catalog.sniff.bySource.wikidata}</span>
          ) : null}
          {catalog.sniff.bySource.demo ? <span>精选 {catalog.sniff.bySource.demo}</span> : null}
          <span>· 用时 {(catalog.sniff.elapsedMs / 1000).toFixed(1)}s</span>
          {catalog.sniff.hasMore ? <span>· 还有更多待补全</span> : null}
        </div>
      ) : null}

      {scanning ? (
        <Notice className="mt-2" tone="info">
          <span className="flex items-center gap-2 text-micro text-ink-soft">
            <Spinner className="h-3 w-3 text-accent" />
            正在深挖全市，已显示 {catalog?.total ?? 0} 个景点，完成后自动补全…
          </span>
        </Notice>
      ) : null}

      {scanNote ? (
        <Notice className="mt-2" tone="warn">
          {scanNote}
        </Notice>
      ) : null}

      {/* 数据没到之前不摆筛选：六个「0」比空白更让人以为坏了。 */}
      {catalog ? (
        <>
          <SearchField
            className="mt-3"
            value={query}
            onChange={setQuery}
            placeholder="搜景点名、关键词，比如「日落」「老街」"
          />

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Chip active={tier === "all"} onClick={() => setTier("all")}>
              全部 {catalog.total}
            </Chip>
            {POPULARITY_TIERS.map((item) => (
              <Chip
                key={item.id}
                active={tier === item.id}
                onClick={() => setTier(item.id)}
                dot
                dotColor={`var(--color-${item.id === "icon" ? "accent" : item.id === "must" ? "amber" : item.id === "recommend" ? "jade" : "ink-faint"})`}
              >
                {item.label} {catalog.tierCounts[item.id] ?? 0}
              </Chip>
            ))}
          </div>

          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Chip active={theme === "all"} onClick={() => setTheme("all")}>
              全部主题
            </Chip>
            {CATALOG_THEME_ORDER.filter((id) => (catalog.themeCounts[id] ?? 0) > 0).map((id) => (
              <Chip
                key={id}
                active={theme === id}
                onClick={() => setTheme(id)}
                dot
                dotColor={CATALOG_THEME_COLORS[id]}
              >
                {CATALOG_THEME_LABELS[id]} {catalog.themeCounts[id] ?? 0}
              </Chip>
            ))}
            <Chip active={onlySelected} onClick={() => setOnlySelected((value) => !value)}>
              只看已选 {selectedIds.length}
            </Chip>
          </div>
        </>
      ) : null}

      {catalog ? (
        <div
          className={cn(
            "mt-3 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2",
            selectedIds.length
              ? "border-accent/30 bg-accent-soft/35"
              : "border-line/70 bg-paper/60",
          )}
        >
          <p className="text-meta text-ink-soft">
            {selectedIds.length ? (
              <>
                已选 <span className="font-medium text-accent-deep">{selectedIds.length}</span> 个景点
                <span className="ml-1 hidden text-micro text-ink-faint sm:inline">
                  · 会按位置分组、分配到每天，其余时间照常自动补全
                </span>
              </>
            ) : (
              "勾选想去的景点，再让漫城为它们安排路线"
            )}
          </p>
          <div className="ml-auto flex items-center gap-1.5">
            {selectedIds.length ? (
              <Button variant="ghost" size="sm" onClick={onClear}>
                清空
              </Button>
            ) : null}
            <Button variant="primary" size="sm" onClick={onPlan} disabled={!selectedIds.length}>
              <Icon name="route" size={12} />
              用这些景点安排路线
            </Button>
          </div>
        </div>
      ) : null}

      {!catalog && loading ? (
        <div className="mt-4 flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line bg-paper/40 px-4 py-10 text-center">
          <Spinner className="text-accent" />
          <p className="mt-1 text-body font-medium text-ink">正在把 {city} 的景点翻一遍</p>
          <p className="max-w-[46ch] text-meta leading-relaxed text-ink-faint">
            先出快速结果，再自动深挖全城。第一次通常要几秒到十几秒，
            之后同一座城市会走缓存。
          </p>
          <p className="tnum text-micro text-ink-faint">已等 {elapsed} 秒</p>
        </div>
      ) : !catalog && error ? (
        <div className="mt-4">
          <Notice tone="warn" icon="alert">
            <p className="text-meta text-ink-soft">{error.message}</p>
            {error.hint ? (
              <p className="mt-1 text-micro leading-relaxed text-ink-faint">{error.hint}</p>
            ) : null}
            <Button variant="secondary" size="sm" className="mt-2" onClick={onRefresh}>
              再试一次
            </Button>
          </Notice>
        </div>
      ) : (
        <>
          {catalog && catalog.notes.length ? (
            <ul className="mt-3 space-y-0.5">
              {catalog.notes.slice(0, 2).map((note) => (
                <li
                  key={note}
                  className="flex items-start gap-1 text-micro leading-relaxed text-ink-faint"
                >
                  <Icon name="info" size={10} className="mt-0.5 shrink-0" />
                  {note}
                </li>
              ))}
            </ul>
          ) : null}

          {visible.length ? (
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {visible.map((entry) => (
                <CatalogCard
                  key={entry.place.id}
                  entry={entry}
                  city={city}
                  selected={selectedSet.has(entry.place.id)}
                  active={focus?.placeId === entry.place.id}
                  disabled={
                    !selectedSet.has(entry.place.id) && selectedIds.length >= MAX_SELECTION
                  }
                  onToggle={onToggle}
                  onFocus={onFocus}
                />
              ))}
            </div>
          ) : (
            <div className="mt-6 mb-4 text-center">
              <p className="text-meta text-ink-soft">
                {hasFilters ? "没有匹配的景点" : "这个城市暂时没有可展示的景点"}
              </p>
              {hasFilters ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-2"
                  onClick={() => {
                    setQuery("");
                    setTier("all");
                    setTheme("all");
                    setOnlySelected(false);
                  }}
                >
                  清空筛选
                </Button>
              ) : null}
            </div>
          )}

          {filtered.length > visible.length ? (
            <Button
              variant="secondary"
              className="mt-3 w-full"
              onClick={() => setLimit((value) => value + PAGE_SIZE * 2)}
            >
              展开其余 {filtered.length - visible.length} 个景点
            </Button>
          ) : null}

          <p className="mt-3 text-micro leading-relaxed text-ink-faint">
            分类、标签、一句话介绍与热门分级均由地图数据自动派生；全城扫描会持续补全小众点位，刷新即可同步最新数据。
          </p>
        </>
      )}
    </Card>
  );
}

function CatalogCard({
  entry,
  city,
  selected,
  active,
  disabled,
  onToggle,
  onFocus,
}: {
  entry: CatalogEntry;
  city: string;
  selected: boolean;
  active: boolean;
  disabled: boolean;
  onToggle: (place: Place) => void;
  onFocus: (placeId: string) => void;
}) {
  const tierMeta = TIER_BY_ID[entry.tier];
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onFocus(entry.place.id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onFocus(entry.place.id);
        }
      }}
      className={cn(
        "group relative flex cursor-pointer flex-col rounded-2xl border bg-card px-3 py-2.5 text-left transition",
        selected
          ? "border-accent/45 bg-accent-soft/20 shadow-soft"
          : "border-line/70 hover:border-ink/25",
        active && "ring-2 ring-accent/40",
      )}
    >
      <div className="flex items-start gap-2">
        <span
          className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white/70"
          style={{ background: CATALOG_THEME_COLORS[entry.theme] }}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-body font-medium text-ink">{entry.place.name}</p>
            <span
              className={cn(
                "shrink-0 rounded-full px-1.5 py-0.5 text-micro leading-none",
                TIER_BADGE[entry.tier],
              )}
            >
              {tierMeta.label}
            </span>
          </div>
          <p className="mt-1 text-micro text-ink-faint">
            {CATALOG_THEME_LABELS[entry.theme]} · {CATEGORY_LABELS[entry.place.category]} · 人气{" "}
            {entry.popularity.toFixed(1)}
            {entry.duration ? ` · ${entry.duration}` : ""}
          </p>
          <p className="mt-1 line-clamp-2 text-micro leading-relaxed text-ink-soft">
            {entry.intro}
          </p>
          {entry.tags.length ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {entry.tags.slice(0, 4).map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-paper/80 px-1.5 py-0.5 text-micro text-ink-faint"
                >
                  {tag}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <PlacePhoto
          name={entry.place.name}
          city={city}
          lat={entry.place.lat}
          lng={entry.place.lng}
          qid={entry.place.wikidataId}
          image={entry.place.image}
          commons={entry.place.commons}
          category={entry.place.category}
          compact
          aspect="aspect-square w-[62px]"
          className="shrink-0 rounded-lg"
        />
      </div>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          if (disabled) return;
          onToggle(entry.place);
        }}
        disabled={disabled}
        className={cn(
          "mt-2 flex w-full items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-micro leading-none transition",
          selected
            ? "border-accent/40 bg-card text-accent-deep hover:bg-accent-soft/50"
            : "border-line bg-paper/60 text-ink-soft hover:border-ink/30 hover:text-ink",
          disabled && "cursor-not-allowed opacity-40",
        )}
      >
        <Icon name={selected ? "check" : "map-pin"} size={11} />
        {selected ? "已加入 · 点击移除" : "加入行程"}
      </button>
    </div>
  );
}
