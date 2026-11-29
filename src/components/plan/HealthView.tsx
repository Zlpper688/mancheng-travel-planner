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
import type { PlanResponse, PlanResult } from "@/lib/types";
import { Icon } from "../Icon";
import { cn } from "../ui";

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
}: {
  plan: PlanResult;
  refine?: PlanResponse["refine"] | null;
  loading: boolean;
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

  const counter = (
    value: string,
    label: string,
    note: string,
    tone: "ok" | "warn" | "bad",
  ) => (
    <div className="rounded-2xl border border-line bg-card p-3.5">
      <p
        className={cn(
          "tnum font-serif text-display leading-[1.15]",
          tone === "bad" ? "text-[#b3261e]" : tone === "warn" ? "text-amber" : "text-accent",
        )}
      >
        {value}
      </p>
      <p className="mt-1 text-meta font-medium text-ink">{label}</p>
      <p className="mt-0.5 text-micro leading-relaxed text-ink-faint">{note}</p>
    </div>
  );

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
        {counter(
          String(errors.length),
          "走不通的地方",
          "不该出现在任何真实行程里：时间倒挂、跨午夜回店、同一天排重。",
          errors.length ? "bad" : "ok",
        )}
        {counter(
          String(warns.length),
          "不太合理",
          "不典型但能接受：收工早、午饭偏晚、连着同类景点。会说出来，不强改。",
          warns.length ? "warn" : "ok",
        )}
        {counter(
          coverage ? `${coverage.covered.length}/${coverage.total}` : "—",
          "必去点覆盖",
          coverage
            ? "本地知识库里的必去点，排进去了几个。没排进去的在概览页的必去清单里逐条写了原因。"
            : "这座城市还没有本地知识库，不做必去点统计，也不假装做过。",
          coverage && coverage.missing.length ? "warn" : "ok",
        )}
      </div>

      <div className="mt-3.5 grid gap-3.5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <section className="rounded-2xl border border-line bg-card p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-h3 font-semibold text-ink">引擎标出的问题</h3>
            <span className="tnum text-micro text-ink-faint">
              {audit ? `共量出 ${issues.length} 条` : "这一版没有体检记录"}
            </span>
          </div>

          {!audit ? (
            <p className="mt-3 rounded-xl border border-dashed border-line px-3 py-3 text-meta leading-relaxed text-ink-faint">
              这条行程来自旧缓存或较早的版本，当时体检结论没有随行程返回。
              改一下偏好重排一次，就会有完整的诊断。
            </p>
          ) : issues.length === 0 ? (
            <div className="mt-3 rounded-xl bg-accent-soft/60 px-3 py-3">
              <p className="flex items-center gap-1.5 text-meta font-medium text-accent-deep">
                <Icon name="check" size={14} />
                这一版没有触发任何一条硬规则
              </p>
              <p className="mt-1 text-micro leading-relaxed text-ink-soft">
                这不等于「排得好」——尺子只拦离谱的情况。喜不喜欢还要你自己看：
                逐日页可以锁定中意的点、换掉不喜欢的点。
              </p>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {issues.map((issue, i) => (
                <li key={`${issue.code}-${issue.day ?? 0}-${i}`} className="flex gap-2.5 py-2.5 first:pt-0">
                  <span
                    className={cn(
                      "mt-0.5 h-fit shrink-0 rounded px-1.5 py-0.5 text-micro font-medium",
                      issue.severity === "error"
                        ? "bg-[#fdecea] text-[#b3261e]"
                        : "bg-amber-soft text-amber",
                    )}
                  >
                    {issue.severity === "error" ? "硬伤" : "提醒"}
                  </span>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-baseline gap-x-2 text-meta font-medium text-ink">
                      {issue.day ? <span className="tnum text-ink-faint">第 {issue.day} 天</span> : null}
                      {CODE_LABEL[issue.code] ?? issue.code}
                      <span className="text-micro font-normal text-ink-faint">{issue.detail}</span>
                    </p>
                    <p className="mt-0.5 text-micro text-ink-faint">
                      <code className="rounded bg-paper-deep px-1">{issue.code}</code>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <p className="mt-3 border-t border-line pt-2.5 text-micro leading-relaxed text-ink-faint">
            现在这一档只报告、不自动改：改法有多种（换点、挪天数、放慢节奏），
            由你定比算法猜更靠谱。要去动手，用竖栏里的「逐日」——锁定 / 换一个 / 移除都在那儿。
          </p>
        </section>

        <aside className="space-y-3.5">
          <section className="rounded-2xl border border-line bg-card p-3.5">
            <h3 className="text-meta font-semibold text-ink">每一天的指标</h3>
            <div className="mt-2 space-y-1.5">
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
                      <span className={cn("tnum shrink-0", bad ? "font-semibold text-[#b3261e]" : "text-ink-faint")}>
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
          </section>

          <section className="rounded-2xl border border-line bg-card p-3.5">
            <h3 className="text-meta font-semibold text-ink">引擎做了什么</h3>
            <dl className="mt-2 divide-y divide-line text-micro">
              <div className="flex items-baseline justify-between gap-2 py-1.5">
                <dt className="text-ink-faint">生成 → 体检 → 修订</dt>
                <dd className="tnum font-semibold text-ink">
                  {refine ? `${refine.rounds} 轮` : "旧缓存，无记录"}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 py-1.5">
                <dt className="text-ink-faint">修订前的体检问题</dt>
                <dd className="tnum font-semibold text-ink">
                  {refine ? `${refine.issueCount} 条` : "—"}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 py-1.5">
                <dt className="text-ink-faint">版本</dt>
                <dd className="font-semibold text-ink">{plan.meta.variant?.label ?? "经典"}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 py-1.5">
                <dt className="text-ink-faint">数据源</dt>
                <dd className="min-w-0 truncate text-right font-medium text-ink" title={plan.meta.sourceNote}>
                  {plan.meta.sourceNote || plan.meta.source}
                </dd>
              </div>
              {/* 原来藏在「说明」页签最后一行；页签拆成页面后放这里，和体检记录在一起。 */}
              <div className="flex items-baseline justify-between gap-2 py-1.5">
                <dt className="text-ink-faint">生成时间</dt>
                <dd className="tnum font-medium text-ink">
                  {new Date(plan.meta.generatedAt).toLocaleString("zh-CN", { hour12: false })}
                </dd>
              </div>
            </dl>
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
          </section>

          <section className="rounded-2xl border border-line bg-card p-3.5">
            <h3 className="text-meta font-semibold text-ink">尺子长什么样</h3>
            <ul className="mt-2 space-y-1.5 text-micro text-ink-soft">
              <li className="flex justify-between gap-2">
                <span className="text-ink-faint">最晚出门</span>
                <b className="tnum">{hm(LATEST_START.balanced)}</b>
              </li>
              <li className="flex justify-between gap-2">
                <span className="text-ink-faint">最晚回店</span>
                <b className="tnum">{hm(HARD_CEIL_MIN)}</b>
              </li>
              <li className="flex justify-between gap-2">
                <span className="text-ink-faint">午饭最晚坐下</span>
                <b className="tnum">{hm(LUNCH_LIMIT_MIN)}</b>
              </li>
              <li className="flex justify-between gap-2">
                <span className="text-ink-faint">单段路程上限</span>
                <b className="tnum">{MAX_LEG_MIN} 分钟</b>
              </li>
              <li className="flex justify-between gap-2">
                <span className="text-ink-faint">一天在途上限</span>
                <b className="tnum">{MAX_DAY_TRAVEL_MIN} 分钟</b>
              </li>
              <li className="flex justify-between gap-2">
                <span className="text-ink-faint">一天跨度上限</span>
                <b className="tnum">{MAX_DAY_SPAN_KM} km</b>
              </li>
            </ul>
            <p className="mt-2 text-micro leading-relaxed text-ink-faint">
              阈值按「均衡」节奏给出；换成轻松 / 紧凑会按同一套规则放宽或收紧。
              出现 {errors.length} 条硬伤时，这张表就是它被判定的依据。
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
