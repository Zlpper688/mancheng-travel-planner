"use client";

/**
 * 城市与酒店的选择器。
 *
 * 原本这两块写在 SetupPanel 里（侧栏抽屉用），现在「开始安排」那一页也要用同一套，
 * 所以抽出来：逻辑（搜索防抖、错误兜底、地图点选）只写一遍，外观由 variant 决定。
 *
 * 关键约束：这里只管「选了什么」，不管「选了之后排不排线」——排线时机由外层控制，
 * 否则向导中途改个城市就会把用户顶出流程（见 PlannerApp 的 commitChange）。
 */
import { useEffect, useState } from "react";

import { DEMO_HOTELS } from "@/content/demo-xiamen";
import { isDemoCity } from "@/lib/demo";
import { money } from "@/lib/format";
import type { CityOption, Place } from "@/lib/types";
import { QUICK_CITIES } from "@/lib/constants";

import { Icon } from "../Icon";
import { Chip, Spinner, cn } from "../ui";

type SearchResponse = {
  results?: Place[];
  error?: string;
};

const FIELD_CLASS =
  "w-full rounded-xl border border-line bg-card/75 px-3 py-2.5 text-meta text-ink placeholder:text-ink-faint/85 focus:border-ink/25 focus:outline-none";

function SearchList({
  results,
  onChoose,
}: {
  results: Place[];
  onChoose: (place: Place) => void;
}) {
  return (
    <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 max-h-60 overflow-y-auto rounded-xl border border-line bg-card p-1 shadow-lift scroll-thin">
      {results.map((place) => (
        <button
          key={place.id}
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChoose(place)}
          className="flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition hover:bg-paper"
        >
          <Icon
            name="map-pin"
            size={12}
            className="mt-0.5 shrink-0 text-ink-faint"
          />
          <span className="min-w-0">
            <span className="block truncate text-meta text-ink">
              {place.name}
            </span>
            <span className="mt-0.5 block truncate text-micro text-ink-faint">
              {place.address ?? place.city ?? "地图点位"}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

/* ────────────────────────────── 城市 ────────────────────────────── */

export function CityPicker({
  city,
  onChange,
  variant = "chips",
}: {
  city: CityOption;
  onChange: (city: CityOption) => void;
  /** chips = 侧栏紧凑版；cards = 开始的整页版 */
  variant?: "chips" | "cards";
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const keyword = query.trim();
    if (!keyword) {
      setResults([]);
      setSearching(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const response = await fetch(
          `/api/search?q=${encodeURIComponent(keyword)}&kind=city`,
          { signal: controller.signal },
        );
        const data: SearchResponse = await response.json();
        if (!response.ok || data.error) {
          setResults([]);
          setError("城市搜索暂时不可用，可先用下面这几座。");
          return;
        }
        setResults(Array.isArray(data.results) ? data.results : []);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setResults([]);
        setError("城市搜索暂时不可用，可先用下面这几座。");
      } finally {
        setSearching(false);
      }
    }, 320);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  function choose(place: Place) {
    setQuery("");
    setResults([]);
    setOpen(false);
    onChange({
      name: place.name,
      address: place.address,
      lat: place.lat,
      lng: place.lng,
    });
  }

  return (
    <div className="space-y-3">
      {variant === "cards" ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {QUICK_CITIES.map((option) => {
            const active = option.name === city.name;
            return (
              <button
                key={option.name}
                type="button"
                onClick={() => onChange(option)}
                className={cn(
                  "group flex flex-col items-start rounded-2xl border px-3 py-2.5 text-left transition",
                  active
                    ? "border-ink bg-ink text-paper shadow-lift"
                    : "border-line bg-card/70 text-ink hover:border-ink/30 hover:bg-card",
                )}
              >
                <span className="font-serif text-h3 leading-none tracking-wide">
                  {option.name}
                </span>
                <span
                  className={cn(
                    "mt-1 line-clamp-1 text-micro",
                    active ? "text-paper/65" : "text-ink-faint",
                  )}
                >
                  {option.address ?? "—"}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {QUICK_CITIES.map((option) => (
            <Chip
              key={option.name}
              active={option.name === city.name}
              onClick={() => onChange(option)}
            >
              {option.name}
            </Chip>
          ))}
        </div>
      )}

      <div className="relative">
        <Icon
          name="search"
          size={13}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"
        />
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          placeholder="搜别的城市，比如「泉州」"
          className={`${FIELD_CLASS} pl-8 pr-8`}
        />
        {searching ? (
          <Spinner className="absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-accent" />
        ) : null}
        {open && results.length > 0 ? (
          <SearchList results={results} onChoose={choose} />
        ) : null}
        {open && !searching && error ? (
          <p className="mt-1.5 px-1 text-micro leading-relaxed text-accent-deep">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ────────────────────────────── 住处 ────────────────────────────── */

export function HotelPicker({
  city,
  hotel,
  onChange,
  onUndecided,
  picking,
  onTogglePick,
  canPickOnMap = true,
}: {
  city: CityOption;
  hotel: Place | null;
  onChange: (hotel: Place) => void;
  onUndecided: () => void;
  picking: boolean;
  onTogglePick: () => void;
  /**
   * 这个选择器有没有地图可点。
   *
   * 「开始安排」是一整页，页面上没有地图；那儿如果还摆一个「在地图上点选酒店」，
   * 点下去只是把 picking 置真，屏幕上什么也不会发生——正是复诊里「点了没反应」
   * 的那类按钮。没有地图的场合置 false，换成一句说清去哪儿点的实话。
   */
  canPickOnMap?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const keyword = query.trim();
    if (!keyword) {
      setResults([]);
      setSearching(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const response = await fetch(
          `/api/search?q=${encodeURIComponent(keyword)}&kind=hotel&city=${encodeURIComponent(
            city.name,
          )}&lat=${city.lat}&lng=${city.lng}`,
          { signal: controller.signal },
        );
        const data: SearchResponse = await response.json();
        if (!response.ok || data.error) {
          setResults([]);
          setError("酒店搜索暂时不可用，可以先跳过，让漫城推荐落脚片区。");
          return;
        }
        setResults(Array.isArray(data.results) ? data.results : []);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setResults([]);
        setError("酒店搜索暂时不可用，可以先跳过，让漫城推荐落脚片区。");
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, city.name, city.lat, city.lng]);

  function choose(place: Place) {
    setQuery("");
    setResults([]);
    setOpen(false);
    onChange({ ...place, category: "hotel" });
  }

  const demoCity = isDemoCity(city.name);

  return (
    <div className="space-y-2.5">
      {hotel ? (
        <div className="rounded-xl border border-line bg-card px-3 py-2.5">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-jade-soft text-jade">
              <Icon name="bed" size={14} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-body font-medium text-ink">
                {hotel.name}
              </p>
              <p className="mt-0.5 truncate text-micro text-ink-faint">
                {hotel.address ?? `${hotel.lat.toFixed(3)}, ${hotel.lng.toFixed(3)}`}
              </p>
              {hotel.cost ? (
                <p className="mt-1 text-micro text-jade">
                  {money(hotel.cost)} / 晚 · 参考价
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-jade/40 bg-jade-soft/40 px-3 py-2.5">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-card text-jade">
              <Icon name="bed" size={14} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-meta font-medium text-ink">还没定住处</p>
              <p className="mt-0.5 text-micro leading-relaxed text-ink-faint">
                漫城会按景点分布推荐落脚片区，酒店到片区里再挑。
              </p>
            </div>
          </div>
        </div>
      )}

      {hotel ? (
        <button
          type="button"
          onClick={onUndecided}
          className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-line px-3 py-2.5 text-micro text-ink-soft transition hover:border-jade/50 hover:text-jade"
        >
          <Icon name="sparkles" size={13} />
          还没定，帮我按景点推荐
        </button>
      ) : null}

      {canPickOnMap ? (
        <button
          type="button"
          onClick={onTogglePick}
          className={cn(
            "flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed px-3 py-2.5 text-micro transition",
            picking
              ? "border-accent bg-accent-soft/70 text-accent-deep"
              : "border-line text-ink-soft hover:border-ink/30 hover:text-ink",
          )}
        >
          <Icon name="map-pin" size={13} />
          {picking ? "请在地图上点击位置 · 再点一次取消" : "在地图上点选酒店"}
        </button>
      ) : (
        <p className="px-1 text-micro leading-relaxed text-ink-faint">
          地图点选在生成后的「逐日」页可用；这里先按名字搜，或直接跳过让引擎推荐片区。
        </p>
      )}

      <div className="relative">
        <Icon
          name="search"
          size={13}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"
        />
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          placeholder="搜索酒店、民宿或地标"
          className={`${FIELD_CLASS} pl-8 pr-8`}
        />
        {searching ? (
          <Spinner className="absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-accent" />
        ) : null}
        {open && results.length > 0 ? (
          <SearchList results={results} onChoose={choose} />
        ) : null}
        {open && !searching && error ? (
          <p className="mt-1.5 px-1 text-micro leading-relaxed text-accent-deep">
            {error}
          </p>
        ) : null}
      </div>

      {demoCity ? (
        <div className="space-y-1.5">
          <p className="text-micro tracking-[0.12em] text-ink-faint">
            厦门常用落脚点
          </p>
          {DEMO_HOTELS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => onChange(option)}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-micro transition",
                option.id === hotel?.id
                  ? "border-jade/50 bg-jade-soft/60 text-jade"
                  : "border-line bg-card/60 text-ink-soft hover:border-ink/25",
              )}
            >
              <Icon name="bed" size={12} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{option.name}</span>
              <span className="shrink-0 text-ink-faint">
                {option.cost ? `¥${option.cost}` : "—"}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
