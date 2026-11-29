/**
 * 把「另一版」也算出来，供概览页并排比较。
 *
 * 为什么不在 /api/plan 里一次返回：用户要的是**当前这一版**，多跑一版就是给
 * 首屏加 0.6–2 秒。所以拆成后台请求：页面先按当前版渲染，另一版的数字随后填进去。
 *
 * 为什么不是「估一估」：版本之间差的是每天装几个点、缓冲多长，估出来的数字
 * 和真跑出来的经常不是一回事。要么真跑，要么不显示——宪法三。
 *
 * 成本：热缓存下一次排线约 0.6 秒（发现阶段和路线都有缓存），两版约 1.3 秒；
 * 冷启动会走一次网络发现。用进程内 LRU 兜住「切来切去」的重复请求，
 * 键与 planKey 同口径（去掉 variant，因为这里一次算全部版本）。
 */
import type { PlanResult, TripInput } from "../types";
import { planKey, runPlan } from "./prefetch-trip";
import { VARIANTS, VARIANT_ORDER, type VariantId } from "./variants";
import {
  planSignature,
  summarizePlan,
  type VariantOption,
} from "./variant-summary";

export type { VariantOption };

const globalForBrief = globalThis as typeof globalThis & {
  __manchengVariantBriefs?: Map<string, VariantOption[]>;
};
const CACHE =
  globalForBrief.__manchengVariantBriefs ??
  (globalForBrief.__manchengVariantBriefs = new Map<string, VariantOption[]>());
/** 一个进程里留住最近 24 组输入就够；再多就是拿内存换不到东西。 */
const MAX_ENTRIES = 24;

function remember(key: string, value: VariantOption[]): void {
  if (CACHE.size >= MAX_ENTRIES) {
    const oldest = CACHE.keys().next().value;
    if (oldest !== undefined) CACHE.delete(oldest);
  }
  CACHE.set(key, value);
}

export async function variantBriefs(input: TripInput): Promise<VariantOption[]> {
  // 去掉 variant：这里一次要把每一版都算出来，键只表示「哪一趟」。
  const key = planKey({ ...input, variant: undefined });
  const hit = CACHE.get(key);
  if (hit) return hit;

  const drafts: { id: VariantId; plan: PlanResult }[] = [];
  for (const id of VARIANT_ORDER) {
    const result = await runPlan({ ...input, variant: id });
    drafts.push({ id, plan: result.plan });
  }
  const base = drafts[0] ? planSignature(drafts[0].plan) : "";
  const options: VariantOption[] = drafts.map(({ id, plan }) => {
    const spec = VARIANTS[id];
    return {
      id,
      label: spec.label,
      blurb: spec.blurb,
      sameAsClassic: id === VARIANT_ORDER[0] ? false : planSignature(plan) === base,
      ...summarizePlan(plan),
    };
  });
  remember(key, options);
  return options;
}
