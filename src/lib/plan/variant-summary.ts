/**
 * 一版行程的「摘要」——概览页「版本可选」卡片上比的那几个数。
 *
 * 为什么单独抽一个纯函数：
 *   · 服务端要把**另一版**也跑一遍（见 plan/variant-brief.ts），回来的是完整
 *     PlanResult，只需要几个数；
 *   · 客户端手上已经有当前这一版的 plan，同一套算法就地算一遍，卡片立刻有数，
 *     不用等着另一版跑完才显示。
 * 两边必须用同一个函数，否则「经典 10 个点」在卡片和别处对不上。
 *
 * 这里只做算术，不发明指标：全部来自 PlanResult 的 stops / legs / stats /
 * mustCoverage。没有「按时走完 87%」——那是需要历史波动抽样才有的东西。
 */
import type { PlanResult } from "../types";
import type { VariantId } from "./variants";

export interface VariantBrief {
  /** 每天景点数，按天顺序。 */
  perDay: number[];
  /** 景点总数。 */
  sights: number;
  /** 在路上占「出门到回店」的比例（%）。 */
  travelPct: number;
  /** 必去点覆盖；这趟没有必去清单时两个都是 null。 */
  mustCovered: number | null;
  mustTotal: number | null;
  /** 最晚一次回到住处的时刻（分钟，从零点算）。 */
  latestEnd: number;
  /** 每天的平均步行公里，用来判断「费不费腿」。 */
  walkKm: number;
}

/** 概览页「版本可选」一格的内容：摘要 + 这一版的说明。 */
export interface VariantOption extends VariantBrief {
  id: VariantId;
  label: string;
  blurb: string;
  /** 这一版排出来的结果和「经典」逐字相同（候选池不够厚时会这样）。 */
  sameAsClassic: boolean;
}

export function summarizePlan(plan: PlanResult): VariantBrief {
  const perDay = plan.days.map((day) => day.stats.sightCount);
  const sights = perDay.reduce((sum, n) => sum + n, 0);
  const travel = plan.days.reduce((sum, day) => sum + day.stats.travelMin, 0);
  // 分母是「在路上的时间 + 在点位上的时间」，不含夜里。
  // 用大跨度（最早出门到最晚回店）做分母会把夜里 12 小时也算进去，
  // 于是「路上 8%」这种数字看着很漂亮、实际没有意义。
  const awake = plan.days.reduce(
    (sum, day) =>
      sum +
      day.stops.reduce((acc, stop) => acc + Math.max(0, stop.endMin - stop.startMin), 0),
    0,
  );
  const span = travel + awake;
  return {
    perDay,
    sights,
    travelPct: span > 0 ? Math.round((travel / span) * 100) : 0,
    mustCovered: plan.mustCoverage ? plan.mustCoverage.covered.length : null,
    mustTotal: plan.mustCoverage ? plan.mustCoverage.total : null,
    latestEnd: plan.days.reduce((max, day) => Math.max(max, day.endMin), 0),
    walkKm:
      plan.days.length > 0
        ? Math.round(
            (plan.days.reduce((sum, day) => sum + day.stats.walkKm, 0) / plan.days.length) * 10,
          ) / 10
        : 0,
  };
}

/** 逐日的「点了哪些地方」，用于判断两版是不是真的排出了不同结果。 */
export function planSignature(plan: PlanResult): string {
  return plan.days
    .map((day) => `${day.index}:${day.stops.map((stop) => stop.place.name).join(">")}`)
    .join("|");
}
