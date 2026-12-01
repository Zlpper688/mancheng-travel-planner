"use client";

/**
 * 概览 —— 视觉方案「概览页」的落地（原 PlanPanel 的四个页签拆开之后的第一页）。
 *
 * 这一页只回答四个问题，按设计稿的顺序排：
 *   1. 每天是什么样（主题、片区、几点到几点、密度条）；
 *   2. 换个版本会变成什么样（两版的真实数字并排，点一下就换）；
 *   3. 出发前要办什么、哪些必去点没排进去（都写原因和改法）；
 *   4. 住哪、花多少。
 *
 * 与设计稿的两处不同，都是「不假装修好」：
 *   · 设计稿的「三版可选」标着「示意」，其中「按时走完 81%」需要历史波动抽样才能算，
 *     本项目没有那个模型；这里只放**真跑得出来**的两版数字（景点数、路上占比、
 *     必去覆盖、回店时刻），并把「为什么没有第三版」写在卡片下面。
 *   · 设计稿的必去缺口给的是「用它替换第 2 天的沙坡尾」这类按钮。替换是个
 *     多目标的编辑动作（换掉谁、补到哪天），目前只有一句人话建议，所以这里
 *     如实排成一行「改法：…」，不做点了没反应的按钮。
 *
 * 数据全部来自 PlanResult 与 /api/variants 的真结果，没有任何手写数字。
 */
import { useMemo, useState, type ReactNode } from "react";

import { collectBookings } from "@/lib/booking";
import { BUDGET_COLORS, STYLE_LABELS } from "@/lib/constants";
import { clockRange, moneyRange } from "@/lib/format";
import { formatDateCN, formatDateRange, weekdayCN } from "@/lib/geo";
import { MUST_SKIP_LABELS } from "@/lib/plan/must-coverage";
import { summarizePlan, type VariantOption } from "@/lib/plan/variant-summary";
import { VARIANTS, VARIANT_ORDER, type VariantId } from "@/lib/plan/variants";
import type { PlanResult, StyleId } from "@/lib/types";
import { Icon } from "../Icon";
import { cn } from "../ui";
import DayRibbon, { DayRibbonLegend } from "./DayRibbon";
import VersionSwitch from "./VersionSwitch";

const hm = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(Math.round(minutes % 60)).padStart(2, "0")}`;

export interface OverviewViewProps {
  plan: PlanResult;
  variant: VariantId;
  onVariant: (next: VariantId) => void;
  /** 另一版的摘要：后台请求回来之前是 null。 */
  briefs: VariantOption[] | null;
  /** 用户选的风格（用于副标题那一行）；空数组就不显示。 */
  styles: StyleId[];
  paceLabel: string;
  hotelName: string;
  loading: boolean;
  onPrefs: () => void;
  /** 进逐日页并落到某一天。 */
  onOpenDay: (day: number) => void;
  onOpenView: (view: "workspace" | "todo" | "health") => void;
}

function Card({
  title,
  aside,
  children,
  className,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("overflow-hidden rounded-2xl border border-line bg-card", className)}>
      <div className="flex min-h-[46px] flex-wrap items-center gap-x-2 gap-y-1 border-b border-line/70 px-4 py-2.5">
        <h3 className="font-serif text-h3 leading-none tracking-wide text-ink">{title}</h3>
        <div className="ml-auto flex flex-wrap items-center gap-2">{aside}</div>
      </div>
      <div className="px-4 py-3">{children}</div>
    </section>
  );
}

/** 卡片右上角那个「看全部」的入口。 */
function MoreLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-micro text-ink-faint transition hover:text-accent"
    >
      {children}
      <Icon name="chevron-right" size={11} />
    </button>
  );
}

function Chip({
  children,
  tone = "neutral",
  onClick,
  title,
}: {
  children: ReactNode;
  tone?: "ok" | "warn" | "neutral";
  onClick?: () => void;
  title?: string;
}) {
  const look =
    tone === "ok"
      ? "border-accent/25 bg-accent-soft/70 text-accent-deep"
      : tone === "warn"
        ? "border-amber/25 bg-amber-soft text-amber"
        : "border-line bg-card text-ink-soft";
  const Tag = onClick ? "button" : "span";
  return (
    <Tag
      {...(onClick ? { type: "button" as const, onClick } : {})}
      title={title}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro",
        look,
        onClick && "transition hover:brightness-[0.98]",
      )}
    >
      {children}
    </Tag>
  );
}

export default function OverviewView({
  plan,
  variant,
  onVariant,
  briefs,
  styles,
  paceLabel,
  hotelName,
  loading,
  onPrefs,
  onOpenDay,
  onOpenView,
}: OverviewViewProps) {
  const [budgetOpen, setBudgetOpen] = useState(false);
  /** 必去缺口默认只露 4 条：厦门这种「20 个必去、3 天装 8 个」的城市，
   *  全展开会把左栏拉成一页半，右栏只剩空白。剩下的点一下看全。 */
  const [showAllMissing, setShowAllMissing] = useState(false);

  const days = plan.days;
  const audit = plan.meta.audit;
  const coverage = plan.mustCoverage;
  const bookings = useMemo(
    () => collectBookings(plan, plan.meta.city),
    [plan],
  );
  const mustBook = bookings.filter((item) => item.needsReservation);
  const localBrief = useMemo(() => summarizePlan(plan), [plan]);

  const budget = plan.budget;
  const budgetTop = budget.items.slice(0, 5);
  const totalMax = Math.max(1, budgetTop.reduce((sum, item) => sum + item.max, 0));

  const mainBase = plan.lodging?.bases.find((base) => base.role === "main");
  const optionalBases = plan.lodging?.bases.filter((base) => base.role === "optional") ?? [];

  return (
    <div className="mx-auto max-w-[1320px]">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b border-line pb-4">
        <div className="min-w-0">
          <h2 className="font-serif text-display leading-[1.15] text-ink">
            {plan.meta.city}，{days.length} 天
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-meta text-ink-soft">
            <span className="tnum">{formatDateRange(plan.meta.startDate, days.length)}</span>
            <i className="h-1 w-1 rounded-full bg-line" />
            <span>{plan.meta.travelers} 人</span>
            <i className="h-1 w-1 rounded-full bg-line" />
            <span>{paceLabel}节奏</span>
            {styles.length ? (
              <>
                <i className="h-1 w-1 rounded-full bg-line" />
                <span>{styles.map((id) => STYLE_LABELS[id] ?? id).join("、")}</span>
              </>
            ) : null}
            {plan.meta.fixedKind === "selected" || plan.meta.fixedKind === "mixed" ? (
              // 勾了「最想去」时把规则写在水面上：这些点一定在，但每天不止它们，
              // 否则用户会以为引擎只排了自己点的几个点。
              <Chip tone="ok" title="你勾选的景点会保留，当天其余点位仍由漫城按顺路补足">
                <Icon name="check" size={11} />
                自选必去 · 其余自动补位
              </Chip>
            ) : null}
            {audit ? (
              audit.errors === 0 ? (
                <Chip tone="ok">
                  <Icon name="check" size={11} />
                  没有走不通的地方
                </Chip>
              ) : (
                <Chip tone="warn" onClick={() => onOpenView("health")} title="去诊断页看是哪几天">
                  <Icon name="alert" size={11} />
                  {audit.errors} 处走不通
                </Chip>
              )
            ) : null}
            {coverage ? (
              <Chip
                onClick={() => onOpenView("health")}
                title="必去清单来自本地知识库；没排进去的每个都写了原因"
              >
                必去 {coverage.covered.length}/{coverage.total}
              </Chip>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onPrefs}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1.5 text-micro text-ink-soft transition hover:border-ink/25 hover:text-ink"
          >
            <Icon name="settings" size={12} />
            调整偏好
          </button>
          <VersionSwitch value={variant} onChange={onVariant} busy={loading} />
        </div>
      </header>

      <div className="mt-3.5 grid gap-3.5 lg:grid-cols-2 lg:items-start">
        {/* ---------- 每一天 ---------- */}
        <Card
          title="每一天"
          aside={<MoreLink onClick={() => onOpenView("workspace")}>逐日行程</MoreLink>}
        >
          <div className="space-y-1.5">
            {days.map((day) => {
              const sights = day.stops.filter((stop) => stop.kind === "sight").length;
              return (
                <button
                  key={day.index}
                  type="button"
                  onClick={() => onOpenDay(day.index)}
                  className="block w-full rounded-xl border border-line/70 px-2.5 py-2 text-left transition hover:border-ink/20 hover:bg-paper/40"
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-micro font-semibold text-white"
                      style={{ background: day.color }}
                    >
                      {day.index}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <b className="truncate text-body-lg font-semibold leading-snug text-ink">
                          {day.theme}
                        </b>
                        <span className="tnum ml-auto shrink-0 text-micro text-ink-faint">
                          {sights} 个点 · 步行 {day.stats.walkKm.toFixed(1)} km
                        </span>
                      </div>
                      <p className="tnum mt-0.5 truncate text-micro text-ink-faint">
                        {formatDateCN(day.date)} {weekdayCN(day.date)} ·{" "}
                        {day.area.replace(/^远足\s*·\s*/, "远足 · ")} ·{" "}
                        {clockRange(day.startMin, day.endMin)}
                      </p>
                    </div>
                  </div>
                  <DayRibbon
                    plan={plan}
                    dayIndex={day.index}
                    legend={false}
                    className="mt-1.5"
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-2.5 border-t border-line/70 pt-2">
            <DayRibbonLegend />
          </div>
        </Card>

        <div className="space-y-3.5">
          {/* ---------- 版本可选 ---------- */}
          <Card
            title="版本可选"
            aside={
              <Chip tone="neutral" title="数字是把那一版真的排了一遍得到的，不是估的">
                实测
              </Chip>
            }
          >
            <div className="grid grid-cols-2 gap-2">
              {VARIANT_ORDER.map((id) => {
                const spec = VARIANTS[id];
                const active = id === variant;
                const brief = active
                  ? localBrief
                  : (briefs?.find((item) => item.id === id) ?? null);
                const same = !active && briefs?.find((item) => item.id === id)?.sameAsClassic;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    disabled={active || loading}
                    onClick={() => onVariant(id)}
                    title={spec.blurb}
                    className={cn(
                      "rounded-xl border p-2.5 text-left transition",
                      active
                        ? "border-accent/45 bg-accent-soft/40"
                        : "border-line hover:border-ink/20 hover:bg-paper/40",
                      active && "cursor-default",
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <i
                        className="h-2 w-2 rounded-full"
                        style={{
                          background: active ? "var(--color-accent)" : "var(--color-ink-faint)",
                        }}
                      />
                      <b className="text-meta font-semibold text-ink">{spec.label}</b>
                      {active ? (
                        <span className="ml-auto text-micro text-accent">当前</span>
                      ) : null}
                    </span>
                    <span className="mt-1 block text-micro leading-snug text-ink-faint">
                      {spec.blurb}
                    </span>
                    {brief ? (
                      <span className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-micro text-ink-faint">
                        <span>
                          景点{" "}
                          <b className="tnum text-body font-semibold text-ink">
                            {brief.sights}
                          </b>
                        </span>
                        <span>
                          路上{" "}
                          <b className="tnum text-body font-semibold text-ink">
                            {brief.travelPct}%
                          </b>
                        </span>
                        <span>
                          必去{" "}
                          <b className="tnum text-body font-semibold text-ink">
                            {brief.mustCovered === null
                              ? "—"
                              : `${brief.mustCovered}/${brief.mustTotal}`}
                          </b>
                        </span>
                        <span>
                          回店{" "}
                          <b className="tnum text-body font-semibold text-ink">
                            {hm(brief.latestEnd)}
                          </b>
                        </span>
                      </span>
                    ) : (
                      <span className="mt-2 flex items-center gap-1.5 text-micro text-ink-faint">
                        <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-line border-t-accent" />
                        正在把这一版也排一遍…
                      </span>
                    )}
                    {same ? (
                      <span className="mt-1.5 block rounded bg-paper px-1.5 py-0.5 text-micro leading-snug text-ink-faint">
                        这一版在这座城市排出来和经典一样：能排的点已经排满了。
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-micro leading-relaxed text-ink-faint">
              点一下就换，同一份输入永远排出同一份，不掷骰子；两版都过同一套体检。
              设计稿画的是三版——第三个版本实测在多数城市排不出不同结果（候选池还不够厚，
              见算法方案 §4.4），与其换个名字，不如先把这两版做扎实。
            </p>
          </Card>

          {/* ---------- 行前待办 ---------- */}
          <Card
            title="行前待办"
            aside={
              <>
                {mustBook.length ? (
                  <Chip tone="warn">{mustBook.length} 件要提前办</Chip>
                ) : (
                  <Chip tone="ok">
                    <Icon name="check" size={11} />
                    没有必须先约的
                  </Chip>
                )}
                <MoreLink onClick={() => onOpenView("todo")}>全部</MoreLink>
              </>
            }
          >
            {mustBook.length ? (
              <ul className="space-y-2">
                {mustBook.slice(0, 3).map((item) => {
                  const color =
                    days.find((day) => day.index === item.day)?.color ?? "var(--color-accent)";
                  return (
                    <li key={`${item.placeId}-${item.day}`} className="flex gap-2">
                      <span
                        className="mt-0.5 h-fit shrink-0 rounded px-1.5 py-0.5 text-micro font-semibold text-white"
                        style={{ background: color }}
                      >
                        Day {item.day}
                      </span>
                      <div className="min-w-0">
                        <p className="text-meta font-semibold leading-snug text-ink">
                          {item.placeName}
                        </p>
                        <p className="mt-0.5 text-micro leading-relaxed text-ink-soft">
                          {item.note ?? item.booking}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-meta leading-relaxed text-ink-soft">
                这条行程没有「不预约就进不去」的地方。
                {bookings.length
                  ? `另有 ${bookings.length} 处到了现场或线上买票即可。`
                  : ""}
              </p>
            )}
            <p className="mt-2 text-micro leading-relaxed text-ink-faint">
              这里只提醒和跳转，不代办购买。
            </p>
          </Card>
        </div>
      </div>

      <div className="mt-3.5 grid gap-3.5 lg:grid-cols-2 lg:items-start">
        {/* ---------- 必去的地方 ---------- */}
        <Card
          title="必去的地方"
          aside={
            coverage ? (
              <MoreLink onClick={() => onOpenView("health")}>为什么是这些</MoreLink>
            ) : null
          }
        >
          {coverage ? (
            <>
              <ul className="divide-y divide-line/70">
                {coverage.covered.slice(0, 12).map((item) => (
                  <li key={item.name} className="flex items-center gap-2 py-1.5">
                    <Icon name="check" size={12} className="shrink-0 text-accent" />
                    <span className="min-w-0 flex-1 truncate text-meta text-ink">{item.name}</span>
                    <span
                      className="shrink-0 rounded-full px-1.5 py-0.5 text-micro text-white"
                      style={{
                        background:
                          days.find((day) => day.index === item.day)?.color ??
                          "var(--color-ink-faint)",
                      }}
                    >
                      Day {item.day}
                    </span>
                  </li>
                ))}
              </ul>
              {coverage.covered.length > 12 ? (
                <p className="mt-1 text-micro text-ink-faint">
                  还有 {coverage.covered.length - 12} 处已排进行程，这里不逐条列。
                </p>
              ) : null}

              {coverage.missing.length ? (
                <div className="mt-3 border-t border-line/70 pt-2">
                  <p className="text-micro tracking-[0.12em] text-ink-faint">
                    没排进去的 {coverage.missing.length} 处
                  </p>
                  <ul className="mt-1 space-y-2">
                    {(showAllMissing ? coverage.missing : coverage.missing.slice(0, 4)).map(
                      (skip) => (
                        <li key={skip.name} className="flex gap-2">
                          <Icon name="alert" size={12} className="mt-0.5 shrink-0 text-amber" />
                          <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-x-1.5 text-meta text-ink">
                              {skip.name}
                              <span className="rounded bg-amber-soft px-1.5 py-px text-micro text-amber">
                                {MUST_SKIP_LABELS[skip.code] ?? skip.code}
                              </span>
                            </p>
                            <p className="mt-0.5 text-micro leading-relaxed text-ink-faint">
                              {skip.reason}
                            </p>
                            {skip.fix ? (
                              <p className="mt-0.5 text-micro leading-relaxed text-accent">
                                改法：{skip.fix}
                              </p>
                            ) : null}
                          </div>
                        </li>
                      ),
                    )}
                  </ul>
                  {coverage.missing.length > 4 ? (
                    <button
                      type="button"
                      onClick={() => setShowAllMissing((open) => !open)}
                      aria-expanded={showAllMissing}
                      className="mt-2 inline-flex items-center gap-1 rounded-full border border-line bg-card px-2.5 py-1 text-micro text-ink-soft transition hover:border-ink/25 hover:text-ink"
                    >
                      {showAllMissing
                        ? "收起"
                        : `另外 ${coverage.missing.length - 4} 处，也写了原因`}
                      <Icon
                        name="chevron-down"
                        size={11}
                        className={showAllMissing ? "rotate-180 transition" : "transition"}
                      />
                    </button>
                  ) : null}
                </div>
              ) : null}
              <p className="mt-2.5 text-micro leading-relaxed text-ink-faint">
                清单来自本地知识库的「必去」。留白可以，糊弄不行：没排进去的每一个都写了原因，
                能改的还写了一句改法。
              </p>
            </>
          ) : (
            <div className="rounded-xl bg-paper/60 px-3 py-3">
              <p className="text-meta text-ink-soft">
                这趟没有必去清单可比对。
              </p>
              <p className="mt-1 text-micro leading-relaxed text-ink-faint">
                必去清单来自本地知识库，目前只有部分城市有核实过的语料；没有就按评分与路线顺路程度选点。
              </p>
            </div>
          )}
        </Card>

        <div className="space-y-3.5">
          {/* ---------- 住哪一片 ---------- */}
          <Card title="住哪一片">
            {mainBase ? (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-micro text-ink-faint">主落脚点</span>
                  <b className="text-body-lg font-semibold text-ink">{mainBase.name}</b>
                </div>
                <p className="mt-1 text-micro leading-relaxed text-ink-soft">{mainBase.reason}</p>
                {optionalBases.map((base) => (
                  <div key={base.id} className="mt-2.5 border-t border-line/70 pt-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-micro text-ink-faint">
                        可选换宿 · 第 {base.nights.join("、")} 晚
                      </span>
                      <b className="text-meta font-semibold text-ink">{base.name}</b>
                    </div>
                    <p className="mt-1 text-micro leading-relaxed text-ink-soft">
                      {base.reason}
                      {base.tradeoff ? ` ${base.tradeoff}` : ""}
                    </p>
                  </div>
                ))}
              </>
            ) : (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-micro text-ink-faint">按你定的住处</span>
                  <b className="text-body-lg font-semibold text-ink">{hotelName}</b>
                </div>
                <p className="mt-1 text-micro leading-relaxed text-ink-soft">
                  住处已经定了，就不再另给建议：所有路线都从这个点出发、回到这个点。
                </p>
              </>
            )}
            <button
              type="button"
              onClick={onPrefs}
              className="mt-2.5 inline-flex items-center gap-1 text-micro text-ink-faint transition hover:text-accent"
            >
              <Icon name="bed" size={11} />
              换住处会重排全部路线
              <Icon name="chevron-right" size={10} />
            </button>
          </Card>

          {/* ---------- 预算 ---------- */}
          <Card
            title="预算"
            aside={
              <button
                type="button"
                onClick={() => setBudgetOpen((open) => !open)}
                aria-expanded={budgetOpen}
                className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-micro text-ink-faint transition hover:text-accent"
              >
                明细
                <Icon
                  name="chevron-down"
                  size={11}
                  className={budgetOpen ? "rotate-180 transition" : "transition"}
                />
              </button>
            }
          >
            <p className="flex flex-wrap items-baseline gap-x-2">
              <b className="tnum font-serif text-h2 leading-none text-ink">
                {moneyRange(budget.totalMin, budget.totalMax)}
              </b>
              <span className="text-micro text-ink-faint">
                人均 {moneyRange(budget.perPersonMin, budget.perPersonMax)}
              </span>
            </p>
            <div className="mt-2.5 flex h-2.5 overflow-hidden rounded-full bg-paper-deep">
              {budgetTop.map((item) => (
                <i
                  key={item.key}
                  title={`${item.label} ${moneyRange(item.min, item.max)}`}
                  style={{
                    width: `${Math.max(3, (item.max / totalMax) * 100)}%`,
                    background: BUDGET_COLORS[item.key] ?? "#8b9187",
                  }}
                />
              ))}
            </div>
            <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
              {budgetTop.map((item) => (
                <li key={item.key} className="flex items-center gap-1.5 text-micro text-ink-soft">
                  <i
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: BUDGET_COLORS[item.key] ?? "#8b9187" }}
                  />
                  <span className="truncate">{item.label}</span>
                  <b className="tnum ml-auto shrink-0 font-medium text-ink">
                    {moneyRange(item.min, item.max)}
                  </b>
                </li>
              ))}
            </ul>
            {budgetOpen ? (
              <div className="mt-2.5 space-y-1.5 border-t border-line/70 pt-2">
                {budget.items.map((item) => (
                  <div key={item.key} className="text-micro leading-relaxed">
                    <p className="flex items-baseline gap-2">
                      <span className="font-medium text-ink">{item.label}</span>
                      <span className="tnum ml-auto text-ink-soft">
                        {moneyRange(item.min, item.max)}
                      </span>
                    </p>
                    <p className="text-ink-faint">{item.detail}</p>
                  </div>
                ))}
              </div>
            ) : null}
            <p className="mt-2 text-micro leading-relaxed text-ink-faint">
              区间估算：没有真实标价的餐食和门票按同档中位数预留，因此只给范围。
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
