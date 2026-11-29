"use client";

/**
 * 逐日工作台 —— 视觉方案 §5 的核心页：
 *   左：这一天的行程时间轴（路程长短与真实分钟数成正比，空档一眼可见）；
 *   中：地图（由父级渲染传入，见 PlannerApp 的工作台布局）；
 *   右：选中站点的细节 + 全天体力曲线 + 「为什么这么排」。
 *
 * 全部数据来自 PlanResult 的真实字段（stops/legs/slots/why/energy/warnings），
 * 不使用任何示意数字。编辑动作（锁定/换一个/移除）沿用 PlannerApp 的既有处理器，
 * 行为与「逐日行程」页签完全一致：换一个和移除会触发重排。
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { navUrl, ticketSearchUrl, hasTicketInfo } from "@/lib/booking";
import type { EnergyPoint, PlanResult, StopPlan } from "@/lib/types";
import { cn } from "../ui";
import { Icon } from "../Icon";

const MODE_LABEL: Record<string, string> = {
  walk: "步行",
  transit: "公交 / 地铁",
  taxi: "打车",
};
const MODE_ICON: Record<string, string> = {
  walk: "footprints",
  transit: "bus",
  taxi: "car",
};

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const weekdayOf = (dateISO: string) =>
  WEEKDAYS[new Date(`${dateISO}T00:00:00Z`).getUTCDay()] ?? "";

const pad = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(Math.round(minute % 60)).padStart(2, "0")}`;
const dur = (minutes: number) =>
  minutes >= 60
    ? `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分` : ""}`
    : `${Math.round(minutes)} 分钟`;

type BlockKind = "sight" | "meal" | "cafe" | "leg" | "buffer" | "gap";
interface RibbonBlock {
  from: number;
  to: number;
  kind: BlockKind;
}

/** 一天的密度条：游览/吃饭/在路上/缓冲/空档，按真实时间比例铺满一格。 */
function DayRibbon({ plan, dayIndex }: { plan: PlanResult; dayIndex: number }) {
  const day = plan.days[dayIndex - 1];
  if (!day) return null;
  const { blocks, ax0, ax1 } = useMemo(() => {
    const allStart = Math.min(...plan.days.map((d) => d.startMin));
    const allEnd = Math.max(...plan.days.map((d) => d.endMin));
    const ax0 = Math.floor(allStart / 60) * 60 - 30;
    const ax1 = Math.ceil(allEnd / 60) * 60 + 30;
    const pct = (m: number) => ((m - ax0) / (ax1 - ax0)) * 100;
    const out: Array<RibbonBlock & { left: number; width: number }> = [];
    let prev = ax0;
    const push = (from: number, to: number, kind: BlockKind) => {
      if (to <= from) return;
      if (from > prev) out.push({ from: prev, to: from, kind: "buffer", left: pct(prev), width: pct(from) - pct(prev) });
      out.push({ from, to, kind, left: pct(from), width: pct(to) - pct(from) });
      prev = to;
    };
    let cursor = day.startMin;
    day.stops.forEach((stop, i) => {
      const leg = day.legs[i];
      if (!leg) return;
      push(cursor, leg.departMin, "buffer");
      push(leg.departMin, leg.arriveMin, "leg");
      push(leg.arriveMin, stop.startMin, stop.startMin - leg.arriveMin >= 45 ? "gap" : "buffer");
      push(stop.startMin, stop.endMin, stop.kind);
      cursor = stop.endMin;
    });
    const back = day.legs[day.stops.length];
    if (back) {
      push(cursor, back.departMin, "buffer");
      push(back.departMin, back.arriveMin, "leg");
    }
    return { blocks: out, ax0, ax1 };
  }, [plan, dayIndex, day]);

  const color = (kind: BlockKind) =>
    kind === "leg"
      ? "var(--color-line)"
      : kind === "buffer"
        ? "var(--color-paper-deep)"
        : kind === "meal" || kind === "cafe"
          ? "#B8860F"
          : day.color;
  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let h = Math.ceil(ax0 / 60); h <= Math.floor(ax1 / 60); h += 2) out.push(h);
    return out;
  }, [ax0, ax1]);

  return (
    <div>
      <div className="flex h-5 overflow-hidden rounded bg-paper-deep">
        {blocks.map((block, i) => (
          <span
            key={i}
            title={`${pad(block.from)}–${pad(block.to)}`}
            className={cn(block.kind === "gap" && "gap-stripes")}
            style={{
              marginLeft: `${block.left}%`,
              width: `${Math.max(0.4, block.width)}%`,
              background: color(block.kind),
            }}
          />
        ))}
      </div>
      <div className="relative mt-1 h-4 text-micro text-ink-faint">
        {ticks.map((h) => (
          <span
            key={h}
            className="tnum absolute -translate-x-1/2"
            style={{ left: `${((h * 60 - ax0) / (ax1 - ax0)) * 100}%` }}
          >
            {String(h).padStart(2, "0")}
          </span>
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 border-t border-line/70 pt-1.5 text-micro text-ink-faint">
        <span className="flex items-center gap-1.5">
          <i className="h-2.5 w-2.5 rounded-sm" style={{ background: day.color }} />游览
        </span>
        <span className="flex items-center gap-1.5">
          <i className="h-2.5 w-2.5 rounded-sm bg-[#B8860F]" />吃饭
        </span>
        <span className="flex items-center gap-1.5">
          <i className="h-2.5 w-2.5 rounded-sm bg-line" />在路上
        </span>
        <span className="flex items-center gap-1.5">
          <i className="h-2.5 w-2.5 rounded-sm bg-paper-deep" />缓冲
        </span>
        <span className="flex items-center gap-1.5">
          <i className="gap-stripes h-2.5 w-2.5 rounded-sm" />空档 ≥45 分
        </span>
      </div>
    </div>
  );
}

function EnergyCurve({ points, color }: { points: EnergyPoint[]; color: string }) {
  if (points.length < 2) return null;
  const w = 300;
  const h = 96;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const x = (t: number) => 6 + ((t - t0) / Math.max(1, t1 - t0)) * (w - 12);
  const y = (e: number) => 8 + (1 - e / 100) * (h - 20);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.e).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-24 w-full" role="img" aria-label="全天体力曲线">
      <path d={`${line} L${x(t1).toFixed(1)} ${h - 6} L6 ${h - 6} Z`} fill={color} opacity="0.1" />
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      {points.slice(1).map((p, i) => (
        <circle
          key={i}
          cx={x(p.t)}
          cy={y(p.e)}
          r="3"
          fill={p.kind === "sight" || p.kind === "start" ? color : "#ffffff"}
          stroke={color}
          strokeWidth="1.5"
        >
          <title>{`${p.label} · ${pad(p.t)} · 体力 ${p.e}`}</title>
        </circle>
      ))}
    </svg>
  );
}

function stopTags(stop: StopPlan, day: { heroPlaceId?: string }, locked: boolean) {
  const tags: { text: string; tone: "accent" | "warn" | "neutral" | "meal" }[] = [];
  if (day.heroPlaceId === stop.place.id) tags.push({ text: "主景", tone: "accent" });
  if (stop.slot === "lunch") tags.push({ text: "午饭", tone: "meal" });
  if (stop.slot === "dinner") tags.push({ text: "晚饭", tone: "meal" });
  if (stop.slot === "cafe") tags.push({ text: "茶歇", tone: "meal" });
  if (stop.tips?.some((tip) => tip.kind === "booking")) tags.push({ text: "要预约", tone: "warn" });
  if (stop.ticket) tags.push({ text: `门票 ¥${stop.ticket} 起`, tone: "neutral" });
  if (stop.flexible) tags.push({ text: "自由选", tone: "neutral" });
  if (locked) tags.push({ text: "已锁定", tone: "neutral" });
  return tags;
}

const TAG_TONE: Record<"accent" | "warn" | "neutral" | "meal", string> = {
  accent: "bg-accent-soft text-accent-deep",
  warn: "bg-amber-soft text-amber",
  neutral: "bg-paper-deep text-ink-soft",
  meal: "bg-[#fff6df] text-[#8a5200]",
};

export interface DayWorkspaceProps {
  plan: PlanResult;
  activeDay: number | "all";
  onActiveDay: (day: number | "all") => void;
  focus?: { placeId: string; nonce: number } | null;
  onFocusStop: (day: number, placeId: string) => void;
  lockedIds: string[];
  onToggleLock?: (day: number, placeId: string) => void;
  onReplaceStop?: (day: number, placeId: string) => void;
  onRemoveStop?: (day: number, placeId: string) => void;
  hotelName: string;
  city: string;
  loading: boolean;
  /** 中列的地图（由 PlannerApp 传入，保持全局只挂一份 MapView 渲染参数）。 */
  mapSlot: ReactNode;
}

export default function DayWorkspace({
  plan,
  activeDay,
  onActiveDay,
  focus,
  onFocusStop,
  lockedIds,
  onToggleLock,
  onReplaceStop,
  onRemoveStop,
  hotelName,
  city,
  loading,
  mapSlot,
}: DayWorkspaceProps) {
  // 进入工作台时若是「全部天数」，落到第一天。
  useEffect(() => {
    if (activeDay === "all") onActiveDay(plan.days[0]?.index ?? 1);
  }, [activeDay, onActiveDay, plan.days]);

  const dayIndex = activeDay === "all" ? plan.days[0]?.index ?? 1 : activeDay;
  const day = plan.days.find((d) => d.index === dayIndex) ?? plan.days[0];
  const [selected, setSelected] = useState<number | null>(null);

  // 换天时清掉选中；地图点击/行程条目带来的 focus 也同步选中态。
  useEffect(() => {
    setSelected(null);
  }, [dayIndex]);
  useEffect(() => {
    if (!focus?.placeId) return;
    const n = day.stops.findIndex((stop) => stop.place.id === focus.placeId);
    if (n >= 0) setSelected(n + 1);
  }, [focus, day]);

  const locked = useMemo(() => new Set(lockedIds), [lockedIds]);
  const selectedStop = selected ? day.stops[selected - 1] : null;
  const dayWarnings = plan.warnings.filter((warning) =>
    warning.startsWith(`第 ${day.index} 天`),
  );
  const lowPoint = day.energy?.points?.find((p) => p.e === day.energy?.low);

  const ribbon = <DayRibbon plan={plan} dayIndex={day.index} />;

  return (
    <div className="grid gap-3.5 xl:grid-cols-[380px_minmax(0,1fr)_340px] xl:items-start">
      {/* ---------- 左：时间轴 ---------- */}
      <section
        aria-label="当天行程"
        className="scroll-thin rounded-2xl border border-line bg-card xl:sticky xl:top-[68px] xl:max-h-[calc(100vh-84px)] xl:overflow-y-auto"
      >
        {/* 日切换：三列并排，每列一格「Day N / 片区 / 几个点」。
            以前是一条横向胶囊，第三天起就被切掉半个、还得横着滚——用户看不出后面还有几天。 */}
        <div
          className={cn(
            "scroll-thin grid grid-cols-3 gap-1.5 border-b border-line p-2",
            // 超过 6 天时收起成三行（正好三排卡片），再长就滚动；
            // 15 天的行程按原来的横排胶囊会滚出一条看不见的尾巴。
            plan.days.length > 6 && "max-h-[196px] overflow-y-auto",
          )}
          role="tablist"
          aria-label="选择第几天"
        >
          {plan.days.map((d) => {
            const active = d.index === day.index;
            const sights = d.stops.filter((stop) => stop.kind === "sight").length;
            return (
              <button
                key={d.index}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onActiveDay(d.index)}
                className={cn(
                  "relative min-w-0 rounded-lg border px-2 py-1.5 text-left transition",
                  active
                    ? "border-line bg-paper shadow-[0_8px_18px_-16px_rgba(21,32,28,0.6)]"
                    : "border-transparent hover:bg-paper/80",
                )}
              >
                {active ? (
                  <span
                    aria-hidden
                    className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-full"
                    style={{ background: d.color }}
                  />
                ) : null}
                <span className="flex items-baseline justify-between gap-1">
                  <span
                    className="tnum text-micro font-semibold"
                    style={{ color: active ? d.color : "var(--color-ink-faint)" }}
                  >
                    Day {d.index}
                  </span>
                  <span className="tnum shrink-0 text-micro text-ink-faint">{sights} 点</span>
                </span>
                <span
                  className={cn(
                    "mt-0.5 block truncate text-meta font-medium",
                    active ? "text-ink" : "text-ink-soft",
                  )}
                >
                  {d.area.replace(/^远足\s*·\s*/, "")}
                </span>
              </button>
            );
          })}
          {plan.days.length > 9 ? (
            <p className="col-span-3 px-0.5 pt-0.5 text-micro text-ink-faint">
              共 {plan.days.length} 天 · 上下滚动看全
            </p>
          ) : null}
        </div>

        <header className="px-5 pb-3 pt-3">
          <p className="flex flex-wrap items-center gap-2 text-micro text-ink-faint">
            <span>{day.date} {weekdayOf(day.date)}</span>
            <span>·</span>
            <span>{day.area}</span>
            {day.weather ? (
              <span className="rounded border border-line bg-paper px-1.5 py-0.5 text-micro">
                {day.weather.label} {Math.round(day.weather.tMin)}–{Math.round(day.weather.tMax)}°
              </span>
            ) : null}
            {day.far ? <span className="rounded bg-amber-soft px-1.5 py-0.5 text-micro text-amber">远足日</span> : null}
          </p>
          <h2 className="mt-1 text-h2 font-semibold leading-tight text-ink">{day.theme}</h2>
          <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
            <span className="flex flex-col">
              <b className="tnum text-body font-semibold text-ink">{pad(day.startMin)}–{pad(day.endMin)}</b>
              <span className="text-micro text-ink-faint">出门到回住处</span>
            </span>
            <span className="flex flex-col">
              <b className="tnum text-body font-semibold text-ink">
                {day.stops.filter((stop) => stop.kind === "sight").length}
              </b>
              <span className="text-micro text-ink-faint">个景点</span>
            </span>
            <span className="flex flex-col">
              <b className="tnum text-body font-semibold text-ink">{day.stats.walkKm.toFixed(1)} km</b>
              <span className="text-micro text-ink-faint">步行</span>
            </span>
            <span className="flex flex-col">
              <b className="tnum text-body font-semibold text-ink">{dur(day.stats.travelMin)}</b>
              <span className="text-micro text-ink-faint">在路上</span>
            </span>
          </div>
          <div className="mt-3">{ribbon}</div>
        </header>

        <div className="px-5 pb-8">
          {dayWarnings.length ? (
            <div className="mb-3 rounded-xl bg-amber-soft/70 p-3 text-micro leading-relaxed text-amber">
              <p className="flex items-center gap-1.5 font-medium">
                <Icon name="alert" size={12} />
                引擎自己标出的问题
              </p>
              <ul className="mt-1 space-y-0.5">
                {dayWarnings.map((warning) => (
                  <li key={warning}>· {warning.replace(/^第\s*\d+\s*天[：:]/, "")}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* 时间轴主体：一条竖线贯穿，路的「长度」与真实分钟数成正比。 */}
          <div className="relative">
            <span
              aria-hidden
              className="absolute bottom-6 left-[15px] top-2 w-[3px] rounded bg-line"
            />
            {day.stops.map((stop, i) => {
              const leg = day.legs[i];
              const nextLeg = day.legs[i + 1];
              const isSelected = selected === i + 1;
              const isFocused = focus?.placeId === stop.place.id;
              const tags = stopTags(stop, day, locked.has(stop.place.id));
              const legMin = leg?.durationMin ?? 0;
              const spineH = Math.round(Math.min(110, Math.max(8, legMin * 0.9)));
              return (
                <div key={`${stop.id}-${i}`}>
                  {leg ? (
                    <div className="relative flex items-end gap-3 pb-1.5 pl-11" style={{ minHeight: spineH + 22 }}>
                      <span
                        aria-hidden
                        className={cn(
                          "absolute left-[13.5px] w-[3px] rounded",
                          leg.estimated
                            ? "top-1 bottom-1 opacity-70"
                            : "top-0 bottom-0",
                        )}
                        style={{
                          background:
                            leg.mode === "walk"
                              ? "repeating-linear-gradient(var(--color-accent) 0 4px, transparent 4px 7px)"
                              : leg.mode === "transit"
                                ? "#3D63A8"
                                : "var(--color-ink-faint)",
                          height: spineH,
                          marginTop: 8,
                        }}
                      />
                      <p className="flex flex-wrap items-center gap-x-1.5 self-end pb-1 text-micro text-ink-faint">
                        <Icon name={MODE_ICON[leg.mode] ?? "route"} size={13} />
                        <b className="tnum font-semibold text-ink-soft">{leg.durationMin} 分</b>
                        {MODE_LABEL[leg.mode] ?? leg.mode}
                        {leg.distanceKm >= 0.1 ? <span>· {leg.distanceKm.toFixed(1)} km</span> : null}
                        {leg.estimated ? <span>· 估算</span> : null}
                        {i === 0 ? <span>· 从{hotelName}出门</span> : null}
                      </p>
                    </div>
                  ) : null}
                  {leg && stop.startMin - leg.arriveMin >= 45 ? (
                    <div className="mb-1.5 ml-11 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-amber/50 bg-amber-soft/50 px-3 py-1.5 text-micro text-amber">
                      <Icon name="clock" size={13} />
                      <span>
                        到这儿会早到，空 <b className="tnum">{dur(stop.startMin - leg.arriveMin)}</b>
                        （{pad(leg.arriveMin)}–{pad(stop.startMin)}）
                        {day.legs[day.stops.length] && stop.startMin - leg.arriveMin >= 90
                          ? "——正好用来吃饭或歇脚"
                          : ""}
                      </span>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(i + 1);
                      onFocusStop(day.index, stop.place.id);
                    }}
                    aria-current={isSelected || isFocused}
                    className={cn(
                      "relative grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl border p-2.5 pl-[42px] text-left transition",
                      isSelected || isFocused
                        ? "border-line bg-card shadow-[0_8px_18px_-14px_rgba(21,32,28,0.5)]"
                        : "border-transparent hover:bg-paper/80",
                    )}
                  >
                    <span
                      aria-hidden
                      className="absolute left-[6px] top-1/2 z-[1] grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-micro font-bold text-white shadow-[0_0_0_3px_var(--color-card)]"
                      style={{
                        background:
                          stop.kind === "meal" || stop.slot === "lunch" || stop.slot === "dinner"
                            ? "#B8860F"
                            : stop.kind === "cafe" || stop.slot === "cafe"
                              ? "#D8B25A"
                              : day.color,
                      }}
                    >
                      {stop.kind === "sight" ? i + 1 : <Icon name="utensils" size={13} />}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-lg font-semibold leading-snug text-ink">
                        {stop.place.name}
                        {tags.map((tag) => (
                          <span key={tag.text} className={cn("rounded px-1.5 py-0.5 text-micro font-medium", TAG_TONE[tag.tone])}>
                            {tag.text}
                          </span>
                        ))}
                      </span>
                      <span className="mt-0.5 truncate text-micro text-ink-faint">
                        {stop.kind === "meal" ? "正餐" : stop.kind === "cafe" ? "咖啡 / 茶歇" : "景点"}
                        {stop.dwellMin ? ` · 停留 ${stop.dwellMin} 分钟` : ""}
                        {stop.place.category && stop.kind === "sight"
                          ? ` · ${stop.place.category === "museum" ? "博物馆" : stop.place.category === "park" ? "公园" : stop.place.category === "viewpoint" ? "观景" : stop.place.category === "beach" ? "海滩" : stop.place.category === "street" ? "街区" : stop.place.category === "temple" ? "寺观" : stop.place.category === "market" ? "市场" : "景点"}`
                          : ""}
                      </span>
                    </span>
                    <span className="tnum text-right text-body font-semibold leading-tight text-ink">
                      {pad(stop.startMin)}
                      <small className="block text-micro font-normal text-ink-faint">至 {pad(stop.endMin)}</small>
                    </span>
                  </button>
                </div>
              );
            })}

            {(() => {
              const back = day.legs[day.stops.length];
              if (!back) return null;
              const spineH = Math.round(Math.min(110, Math.max(8, back.durationMin * 0.9)));
              return (
                <div className="relative flex items-end gap-3 pb-1 pl-11" style={{ minHeight: spineH + 24 }}>
                  <span
                    aria-hidden
                    className="absolute left-[13.5px] w-[3px] rounded bg-line"
                    style={{ height: spineH, marginTop: 8 }}
                  />
                  <p className="flex flex-wrap items-center gap-x-1.5 pb-1 text-micro text-ink-faint">
                    <Icon name={MODE_ICON[back.mode] ?? "route"} size={13} />
                    <b className="tnum font-semibold text-ink-soft">{back.durationMin} 分</b>
                    {MODE_LABEL[back.mode] ?? back.mode}
                    <span>· 回{hotelName}，{pad(day.endMin)} 到</span>
                  </p>
                </div>
              );
            })()}
            {loading ? (
              <p className="mt-2 flex items-center gap-2 text-micro text-ink-faint">
                <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-line border-t-accent" />
                正在按新偏好重排…
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {/* ---------- 中：地图（由 PlannerApp 传入） ---------- */}
      {mapSlot}

      {/* ---------- 右：细节 ---------- */}
      <aside
        aria-label="这一站或这一天的细节"
        className="scroll-thin rounded-2xl border border-line bg-card p-4 xl:sticky xl:top-[68px] xl:max-h-[calc(100vh-84px)] xl:overflow-y-auto"
      >
        {selectedStop ? (
          (() => {
            const s = selectedStop;
            const leg = day.legs[s.order - 1] ?? day.legs[0];
            const next = day.stops[s.order];
            const lowName = day.energy?.lowPlaceId === s.place.id;
            return (
              <div>
                <p className="text-micro text-ink-faint">第 {day.index} 天 · 第 {s.order} 站</p>
                <h3 className="mt-0.5 text-h3 font-semibold leading-snug text-ink">{s.place.name}</h3>
                <p className="mt-1 text-meta text-ink-soft">
                  {pad(s.startMin)}–{pad(s.endMin)} · 停留 {s.dwellMin} 分钟
                </p>
                {s.note ? <p className="mt-2 text-meta leading-relaxed text-ink-soft">{s.note}</p> : null}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-paper-deep/70 p-2">
                    <span className="block text-micro text-ink-faint">怎么来</span>
                    <b className="text-body font-semibold text-ink">
                      {MODE_LABEL[leg?.mode ?? ""] ?? "—"} {leg?.durationMin ?? "—"} 分钟
                    </b>
                  </div>
                  <div className="rounded-lg bg-paper-deep/70 p-2">
                    <span className="block text-micro text-ink-faint">接下来</span>
                    <b className="text-body font-semibold text-ink">
                      {next ? `${next.place.name}（${day.legs[s.order]?.durationMin ?? "?"} 分）` : `回住处 ${day.legs[day.stops.length]?.durationMin ?? "?"} 分`}
                    </b>
                  </div>
                  <div className="rounded-lg bg-paper-deep/70 p-2">
                    <span className="block text-micro text-ink-faint">门票</span>
                    <b className="text-body font-semibold text-ink">
                      {s.ticket ? `¥${s.ticket} 起` : "免费或未标价"}
                    </b>
                  </div>
                  <div className="rounded-lg bg-paper-deep/70 p-2">
                    <span className="block text-micro text-ink-faint">离开时刻</span>
                    <b className="tnum text-body font-semibold text-ink">{pad(s.endMin)}</b>
                  </div>
                </div>
                {lowName ? (
                  <p className="mt-2 rounded-lg bg-amber-soft/70 px-2.5 py-1.5 text-micro text-amber">
                    全天体力的最低点出现在这一站，行程里已经把停留放慢了。
                  </p>
                ) : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  {s.kind === "sight" ? (
                    <a
                      href={navUrl(s.place)}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-meta font-medium text-paper hover:bg-accent-deep"
                    >
                      <Icon name="map-pin" size={14} />导航
                    </a>
                  ) : null}
                  {s.kind === "sight" && hasTicketInfo(s, city) ? (
                    <a
                      href={ticketSearchUrl(s.place, city)}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-meta text-ink hover:bg-paper/70"
                    >
                      <Icon name="ticket" size={14} />查票
                    </a>
                  ) : null}
                  {s.kind === "sight" && onToggleLock ? (
                    <button
                      type="button"
                      onClick={() => onToggleLock(day.index, s.place.id)}
                      className="flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-meta text-ink hover:bg-paper/70"
                    >
                      <Icon name={locked.has(s.place.id) ? "unlock" : "lock"} size={14} />
                      {locked.has(s.place.id) ? "解锁" : "锁定"}
                    </button>
                  ) : null}
                </div>
                <div className="mt-2 overflow-hidden rounded-xl border border-line">
                  {onReplaceStop ? (
                    <button
                      type="button"
                      onClick={() => onReplaceStop(day.index, s.place.id)}
                      className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-meta text-ink hover:bg-paper/70"
                    >
                      <Icon name="refresh" size={14} className="text-ink-faint" />
                      换一个同类的地方
                    </button>
                  ) : null}
                  {onRemoveStop ? (
                    <button
                      type="button"
                      onClick={() => {
                        onRemoveStop(day.index, s.place.id);
                        setSelected(null);
                      }}
                      className="flex w-full items-center gap-2.5 border-t border-line px-3 py-2.5 text-left text-meta text-[#b3261e] hover:bg-paper/70"
                    >
                      <Icon name="x" size={14} />
                      从这天移除
                    </button>
                  ) : null}
                </div>
                {s.tips?.length ? (
                  <div className="mt-4">
                    <p className="text-meta font-semibold text-ink-soft">出发前要知道</p>
                    <ul className="mt-1.5 space-y-2">
                      {s.tips.slice(0, 4).map((tip) => (
                        <li key={tip.id} className="border-t border-line pt-2 first:border-t-0 first:pt-0">
                          <b className="text-meta font-semibold text-ink">{tip.title}</b>
                          <p className="mt-0.5 text-micro leading-relaxed text-ink-soft">{tip.body}</p>
                          {tip.source ? <p className="mt-0.5 text-micro text-ink-faint">来源：{tip.source}</p> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            );
          })()
        ) : (
          <div>
            <p className="text-micro text-ink-faint">{day.date} {weekdayOf(day.date)}</p>
            <h3 className="mt-0.5 text-h3 font-semibold text-ink">{day.theme}</h3>
            <p className="mt-1.5 text-meta leading-relaxed text-ink-soft">{day.strategy}</p>
            {day.energy ? (
              <div className="mt-4">
                <p className="text-meta font-semibold text-ink-soft">这一天的体力</p>
                <div className="mt-1">
                  <EnergyCurve points={day.energy.points ?? []} color={day.color} />
                </div>
                <div className="mt-1 divide-y divide-line text-meta">
                  <p className="flex justify-between py-1.5">
                    <span className="text-ink-faint">出门时</span>
                    <b className="tnum font-semibold text-ink">{day.energy.start}</b>
                  </p>
                  <p className="flex justify-between py-1.5">
                    <span className="text-ink-faint">
                      最低点{lowPoint ? ` · ${lowPoint.label} ${pad(lowPoint.t)}` : ""}
                    </span>
                    <b className="tnum font-semibold text-ink">{day.energy.low}</b>
                  </p>
                  <p className="flex justify-between py-1.5">
                    <span className="text-ink-faint">回到住处</span>
                    <b className="tnum font-semibold text-ink">{day.energy.end}</b>
                  </p>
                </div>
                <p className="mt-1.5 text-micro leading-relaxed text-ink-faint">
                  体力是 0–100 的刻度，不是医学指标：低到一定程度，重体力的点会被放慢或后移。
                </p>
              </div>
            ) : null}
            {day.why?.length ? (
              <div className="mt-4">
                <p className="text-meta font-semibold text-ink-soft">为什么这么排</p>
                <ul className="mt-1.5 space-y-1.5">
                  {day.why.map((line) => (
                    <li key={line} className="border-t border-line pt-1.5 text-micro leading-relaxed text-ink-soft first:border-t-0 first:pt-0">
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {day.tip ? (
              <p className="mt-4 rounded-xl bg-paper/70 p-2.5 text-micro leading-relaxed text-ink-soft">
                <Icon name="sparkles" size={12} className="mr-1 inline text-jade" />
                {day.tip}
              </p>
            ) : null}
            <p className="mt-3 text-micro text-ink-faint">
              点左边行程里的任何一站，这里会换成那一站的细节。
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}
