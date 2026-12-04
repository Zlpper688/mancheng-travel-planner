"use client";

/**
 * 诊断（设计稿竖栏里的「诊断」）。
 *
 * 这一页的立场和别处相反：不推销行程，只交底。
 * 数据来自三处真实来源——
 *   1. plan.meta.audit：auditPlan 的原话（code / 严重度 / 哪天 / 细节），
 *      和生成器读同一份阈值（src/lib/plan/limits.ts），不是另写一套检查；
 *   2. plan.days[].stats：每天真实的时间与距离；
 *   3. refine：生成→体检→修订这一轮到底跑了几轮、动了什么。
 *
 * 不写「按时走完 93%」这类数字：本项目没有按时完成率的统计模型，
 * 造一个百分比出来只会让人以为有依据。
 *
 * 2026-12-01：排版与容器全部换成 ui/primitives（Section / Metric / Features /
 * Notice / Facts），并把手写的 #b3261e 换成 --color-danger 令牌。
 * 这一页原先自己实现了一套「带边框的卡片 + 大数字 + 键值行」，
 * 与概览页的卡片差 2px 内距、标题差 2px 字号——并排看就是两种产品。
 */
import {
  HARD_CEIL_MIN,
  LATEST_START,
  LUNCH_LIMIT_MIN,
  MAX_DAY_SPAN_KM,
  MAX_DAY_TRAVEL_MIN,
  MAX_LEG_MIN,
  SIGHT_BAND,
} from "@/lib/plan/limits";
import { proposeRepair, type RepairPlan } from "@/lib/plan/repair";
import type { PlanAuditIssue, PlanResponse, PlanResult } from "@/lib/types";
import { Icon } from "../Icon";
import { cn } from "../ui";
import { Button, Facts, Metric, Notice, Section } from "../ui/primitives";

const CODE_LABEL: Record<string, string> = {
  DAY_START_LATE: "出门太晚",
  DAY_END_LATE: "回店太晚",
  DAY_END_EARLY: "收工太早",
  DAY_BIG_GAP: "中间空太久",
  DAY_SPAN_WIDE: "点位跨度太大",
  DAY_TRAVEL_LONG: "在路上太久",
  LEG_TOO_LONG: "单段路程太长",
  LUNCH_LATE: "午饭太晚",
  NO_LUNCH: "没排午饭",
  NO_DINNER: "没排晚饭",
  MEAL_SAME_PLACE: "午晚饭同一家",
  DUPLICATE_PLACE: "同一天排重",
  CROSS_DAY_REPEAT: "两天重复同一处",
  SAME_CATEGORY_RUN: "连着同类景点",
  SIGHT_COUNT: "景点数量不对劲",
  STOP_OVERLAP: "两站时间打架",
  STOP_INVERTED: "时间倒挂",
};

const hm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(Math.round(minutes % 60)).padStart(2, "0")}`;

export default function HealthView({
  plan,
  refine,
  loading,
  repairingKey,
  onRepair,
  onGoto,
}: {
  plan: PlanResult;
  refine?: PlanResponse["refine"] | null;
  loading: boolean;
  /** 正在执行的那条修复（`code-day`），用来只让那一个按钮转圈。 */
  repairingKey?: string | null;
  onRepair?: (issue: PlanAuditIssue, repair: RepairPlan) => void;
  /** 没有自动改法时的去处：逐日页手动改，或去图鉴挑一个。 */
  onGoto?: (target: "workspace" | "catalog", day?: number) => void;
}) {
  const audit = plan.meta.audit;
  const issues = audit?.issues ?? [];
  const errors = issues.filter((issue) => issue.severity === "error");
  const warns = issues.filter((issue) => issue.severity === "warn");
  // 参考带按「均衡」节奏给：PlanMeta 里没有记 pace，宁可给最宽的那档并注明。
  const band = SIGHT_BAND.balanced;
  const coverage = plan.mustCoverage;
  const dayErrors = new Map<number, number>();
  for (const issue of errors) {
    if (typeof issue.day === "number") {
      dayErrors.set(issue.day, (dayErrors.get(issue.day) ?? 0) + 1);
    }
  }

  return (
    <div className="mx-auto max-w-[1180px]">
      <header className="border-b border-line pb-4">
        <p className="text-micro tracking-[0.24em] text-ink-faint">行程 · 诊断</p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="font-serif text-display leading-[1.15] text-ink">这份行程有多可靠</h2>
          {loading ? (
            <span className="flex items-center gap-1.5 text-micro text-ink-faint">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-line border-t-accent" />
              正在重排…
            </span>
          ) : null}
        </div>
        <p className="mt-2 max-w-[62ch] text-meta leading-relaxed text-ink-soft">
          同一把尺子量每一次排线，结果原样给你看：生成器怎么判定「离谱」，
          这里就怎么判定——阈值写在同一个文件里（
          <code className="rounded bg-paper-deep px-1 text-micro">src/lib/plan/limits.ts</code>
          ），不是另写一套检查来凑好看。
        </p>
      </header>

      <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
        <Metric
          value={errors.length}
          label="走不通的地方"
          note="不该出现在任何真实行程里：时间倒挂、跨午夜回店、同一天排重。"
          tone={errors.length ? "danger" : "ok"}
        />
        <Metric
          value={warns.length}
          label="不太合理"
          note="不典型但能接受：收工早、午饭偏晚、连着同类景点。会说出来，不强改。"
          tone={warns.length ? "warn" : "ok"}
        />
        <Metric
          value={coverage ? `${coverage.covered.length}/${coverage.total}` : "—"}
          label="必去点覆盖"
          note={
            coverage
              ? "本地知识库里的必去点，排进去了几个。没排进去的在概览页的必去清单里逐条写了原因。"
              : "这座城市还没有本地知识库，不做必去点统计，也不假装做过。"
          }
          tone={coverage && coverage.missing.length ? "warn" : "ok"}
        />
      </div>

      <div className="mt-3.5 grid gap-3.5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        {/* 左栏：问题 → 判定这些问题的尺子。原来「尺子」塞在右栏最底下，
            左栏只有一张短卡片，页面下半截空着一大片。 */}
        <div className="space-y-3.5">
          <Section
            title="引擎标出的问题"
            aside={
              <span className="tnum text-micro text-ink-faint">
                {audit ? `共量出 ${issues.length} 条` : "这一版没有体检记录"}
              </span>
            }
          >
            {!audit ? (
              <Notice dashed>
                这条行程来自旧缓存或较早的版本，当时体检结论没有随行程返回。
                改一下偏好重排一次，就会有完整的诊断。
              </Notice>
            ) : issues.length === 0 ? (
              <Notice tone="ok" icon="check">
                <p className="font-medium text-accent-deep">这一版没有触发任何一条硬规则</p>
                <p className="mt-1 text-micro leading-relaxed">
                  这不等于「排得好」——尺子只拦离谱的情况。喜不喜欢还要你自己看：
                  逐日页可以锁定中意的点、换掉不喜欢的点。
                </p>
              </Notice>
            ) : (
              <ul className="divide-y divide-line">
                {issues.map((issue, i) => {
                  const repair = proposeRepair(issue, plan);
                  const key = `${issue.code}-${issue.day ?? 0}-${i}`;
                  // busy 的口径与 PlannerApp.handleRepair 一致：同一天同一 code 一起转圈。
                  const busy = repairingKey === `${issue.code}-${issue.day ?? 0}`;
                  return (
                    <li key={key} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex gap-2.5">
                        <span
                          className={cn(
                            "mt-0.5 h-fit shrink-0 rounded-lg px-1.5 py-0.5 text-micro font-medium",
                            issue.severity === "error"
                              ? "bg-danger-soft text-danger"
                              : "bg-amber-soft text-amber",
                          )}
                        >
                          {issue.severity === "error" ? "硬伤" : "提醒"}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-baseline gap-x-2 text-meta font-medium text-ink">
                            {issue.day ? (
                              <span className="tnum text-ink-faint">第 {issue.day} 天</span>
                            ) : null}
                            {CODE_LABEL[issue.code] ?? issue.code}
                          </p>
                          <p className="mt-0.5 text-micro leading-relaxed text-ink-soft">
                            {issue.detail}
                          </p>
                          {/* 改法写在按钮上面而不是 tooltip 里：没点之前就得知道要牺牲什么。 */}
                          <p className="mt-1.5 text-micro leading-relaxed text-ink-faint">
                            {repair.tradeoff}
                          </p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            {repair.label ? (
                              <Button
                                size="sm"
                                onClick={() => onRepair?.(issue, repair)}
                                disabled={busy || loading || !onRepair}
                              >
                                {busy ? "正在只重排这天…" : repair.label}
                              </Button>
                            ) : null}
                            {repair.manual && repair.goto ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  onGoto?.(repair.goto!, repair.day || undefined)
                                }
                                disabled={!onGoto}
                              >
                                去{repair.goto === "catalog" ? "图鉴挑一个" : "逐日页改"}
                                <Icon name="chevron-right" size={11} />
                              </Button>
                            ) : null}
                            <code className="ml-auto rounded bg-paper-deep px-1 text-micro text-ink-faint">
                              {issue.code}
                            </code>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <p className="mt-3 border-t border-line pt-2.5 text-micro leading-relaxed text-ink-faint">
              能确定改法的给按钮——点了只重排那一天，其它天的点位会被钉住，顺序不变。
              改法不止一种、或自动改会越改越差的，这里只写清楚为什么，并给你一个手动去处。
            </p>
          </Section>

          <Section
            title="尺子长什么样"
            aside={
              <span className="text-micro text-ink-faint">阈值与生成器共用同一份</span>
            }
          >
            <Facts
              items={[
                { label: "最晚出门", value: hm(LATEST_START.balanced) },
                { label: "最晚回店", value: hm(HARD_CEIL_MIN) },
                { label: "午饭最晚坐下", value: hm(LUNCH_LIMIT_MIN) },
                { label: "单段路程上限", value: `${MAX_LEG_MIN} 分钟` },
                { label: "一天在途上限", value: `${MAX_DAY_TRAVEL_MIN} 分钟` },
                { label: "一天跨度上限", value: `${MAX_DAY_SPAN_KM} km` },
              ]}
            />
            <p className="mt-2 flex items-start gap-1.5 text-micro leading-relaxed text-ink-faint">
              <Icon name="info" size={11} className="mt-0.5 shrink-0" />
              <span>
                阈值按「均衡」节奏给出；换成轻松 / 紧凑会按同一套规则放宽或收紧。
                出现 {errors.length} 条硬伤时，这张表就是它被判定的依据。
              </span>
            </p>
          </Section>
        </div>

        <aside className="space-y-3.5">
          <Section title="每一天的指标">
            <div className="space-y-1.5">
              {plan.days.map((day) => {
                const bad = dayErrors.get(day.index) ?? 0;
                return (
                  <div key={day.index} className="rounded-lg bg-paper-deep/50 px-2.5 py-1.5">
                    <p className="flex items-baseline justify-between gap-2 text-micro">
                      <span className="flex min-w-0 items-baseline gap-1.5">
                        <span
                          className="inline-block h-2 w-2 shrink-0 rounded-full"
                          style={{ background: day.color }}
                        />
                        <b className="tnum shrink-0 font-semibold text-ink">D{day.index}</b>
                        <span className="truncate text-ink-soft">{day.area}</span>
                      </span>
                      <span
                        className={cn(
                          "tnum shrink-0",
                          bad ? "font-semibold text-danger" : "text-ink-faint",
                        )}
                      >
                        {bad ? `${bad} 条硬伤` : "0 硬伤"}
                      </span>
                    </p>
                    <p className="tnum mt-0.5 text-micro text-ink-faint">
                      {hm(day.startMin)}–{hm(day.endMin)} ·{" "}
                      {day.stops.filter((stop) => stop.kind === "sight").length} 点 ·{" "}
                      {day.stats.walkKm.toFixed(1)} km 步行 · {day.stats.travelMin} 分在途
                    </p>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-micro leading-relaxed text-ink-faint">
              景点数按每档 {band[0]}–{band[1]} 个为参考带；低于这个数记为提醒，不是错误。
            </p>
          </Section>

          <Section title="引擎做了什么">
            <Facts
              items={[
                {
                  label: "生成 → 体检 → 修订",
                  value: refine ? `${refine.rounds} 轮` : "旧缓存，无记录",
                },
                {
                  label: "修订前的体检问题",
                  value: refine ? `${refine.issueCount} 条` : "—",
                },
                { label: "版本", value: plan.meta.variant?.label ?? "经典" },
                {
                  label: "数据源",
                  value: plan.meta.sourceNote || plan.meta.source,
                  title: plan.meta.sourceNote,
                },
                {
                  label: "生成时间",
                  value: new Date(plan.meta.generatedAt).toLocaleString("zh-CN", {
                    hour12: false,
                  }),
                },
              ]}
            />
            {refine?.adjustments?.length ? (
              <ul className="mt-2 space-y-1">
                {refine.adjustments.map((line) => (
                  <li key={line} className="text-micro leading-relaxed text-ink-soft">
                    · {line}
                  </li>
                ))}
              </ul>
            ) : null}
            {plan.meta.dataNotes.length ? (
              <details className="mt-2 border-t border-line pt-2">
                <summary className="cursor-pointer text-micro text-ink-faint">
                  数据说明（{plan.meta.dataNotes.length} 条）
                </summary>
                <ul className="mt-1.5 space-y-1">
                  {plan.meta.dataNotes.map((note) => (
                    <li key={note} className="text-micro leading-relaxed text-ink-soft">
                      · {note}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </Section>
        </aside>
      </div>
    </div>
  );
}
