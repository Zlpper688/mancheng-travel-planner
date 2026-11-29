/**
 * 行程版本（variant）—— 用「权重」造差异，而不是用「骰子」。
 *
 * 之前的做法：界面上「换一版」= 换一个随机种子（`PlannerApp.handleShuffle`），
 * 而选点打分里带着 `seededJitter(seed, id, 0.28)`。0~0.56 的随机量足以推翻
 * 0.3 以内的分差，于是同一个输入点两次「换一版」，会得到两种质量不同的行程：
 * 实测厦门 3 天，一版 07:30 出门、一版 14:30 出门且没有午饭（算法方案 §1.1）。
 * 这不是「多给用户一个选择」，是让运气决定质量。
 *
 * 现在：排线完全确定（同输入必得同结果），想要另一版就换一版**结构**：
 *
 *   经典  —— 按用户的节奏排满当天能装下的点（与旧行为一致）
 *   轻松  —— 每天少排一个点，少走路、多坐下、站间缓冲放宽到 5~6 分钟
 *
 * 为什么只有两版、没有「小众」：
 *   我按方案 §6.6 试过「换一版 = 换权重」。用真实语料实测（厦门 3 天，balanced，
 *   街巷风格），把 novelty 从 0.5 一路压到 0.0、同时抬 photoScore/localFoodWeight、
 *   甚至把选点半径从 12km 放大到 18km：选出来的点位**一个都没变**。
 *   原因不在打分函数，在候选池——厦门每个片区内可替换的点位本来就只有两三个，
 *   锚点又被「一天一个主景」的规则锁死，权重怎么调都是同一批。
 *   一个问题必须能修才算问题：这个按钮在多数城市点了没反应，就不该出现在界面上
 *   （宪法三：不假装修好）。真正的「三版并排」要靠方案 §4.4 的多样性目标 + 更厚的
 *   候选池，那是求解器阶段的事，不在这一版里假装做到。
 *
 * 版本只改软参数与软偏好，不碰硬约束：日期、天数、必去点、锁定点、
 * 已订酒店都不受影响。用户自己表过态的偏好优先于版本预设——
 * 版本是「没表态时的默认取向」，不是覆盖用户的话。
 */
import { hasPrefs, NEUTRAL_PREFS, type TripVector } from "./prefs";

export type VariantId = "classic" | "easy";

export interface VariantSpec {
  id: VariantId;
  /** 界面上显示的两个字。 */
  label: string;
  /** 一句话说清这一版和别的版本差在哪（点按钮前就能看见）。 */
  blurb: string;
  /** 这一版的偏好取向；中性即「不额外偏向」。 */
  prefs: TripVector;
  /**
   * 每天景点容量位移。0 = 跟随节奏档位；-1 = 每天少排一个。
   * 这是实测唯一能稳定改变结果的杠杆（见文件头）。
   */
  capacityShift: number;
}

export const DEFAULT_VARIANT: VariantId = "classic";

export const VARIANTS: Record<VariantId, VariantSpec> = {
  classic: {
    id: "classic",
    label: "经典",
    blurb: "按你的节奏排满当天能装下的点，路线尽量顺",
    prefs: NEUTRAL_PREFS,
    capacityShift: 0,
  },
  easy: {
    id: "easy",
    label: "轻松",
    blurb: "每天少排一个点，少爬坡、多坐下",
    prefs: {
      ...NEUTRAL_PREFS,
      // 0.18：耗脚点位显著减分，能坐车就不硬走。
      walkComfort: 0.18,
      // 0.86：站间缓冲 6 分钟（restBufferOf 按 lean*16 算），一天装不下那么多点。
      restFreq: 0.86,
      indoorBias: 0.58,
    },
    capacityShift: -1,
  },
};

export const VARIANT_ORDER: VariantId[] = ["classic", "easy"];

export function isVariantId(value: unknown): value is VariantId {
  return value === "classic" || value === "easy";
}

/** 宽松解析：非法/缺失一律回默认版本，不报错——旧链接与旧客户端照常可用。 */
export function variantOf(raw: unknown): VariantSpec {
  return isVariantId(raw) ? VARIANTS[raw] : VARIANTS[DEFAULT_VARIANT];
}

/**
 * 这一趟实际使用的偏好。
 *
 * 用户自己表过态（偏离中性 > 0.04）就完全用用户的；否则用版本预设。
 * 不做「半半混合」：混出来的向量谁也说不清来源，回显给用户只会变成玄学。
 */
export function prefsForVariant(
  variant: VariantSpec,
  userPrefs?: TripVector | null,
): TripVector {
  if (userPrefs && hasPrefs(userPrefs)) return userPrefs;
  return variant.prefs;
}

/** 写进 dataNotes 的一句回显：这一版为什么和别的不一样。 */
export function describeVariant(variant: VariantSpec): string {
  return variant.id === DEFAULT_VARIANT
    ? `这一版是「${variant.label}」：${variant.blurb}。同一个输入，这一版永远一样——想换口味就换版本，不用碰运气。`
    : `这一版是「${variant.label}」：${variant.blurb}。`;
}

/**
 * 把版本的容量位移落到参数上。
 *
 * 只动 `sightsPerDay` 的上限；下限跟着降，但不低于 2——一天一个点是 P1（宪法三），
 * 轻松版也不该把一天削到只剩一个点。其它参数（半径、单段路程上限）一律不动：
 * 那些是安全边界，不该被「换个版本」悄悄放宽。
 */
export function applyVariantParams<P extends { sightsPerDay: Record<string, [number, number]> }>(
  params: P,
  variant: VariantSpec,
  pace: string,
): P {
  if (!variant.capacityShift) return params;
  const band = params.sightsPerDay[pace];
  if (!band) return params;
  const hi = Math.max(3, Math.min(8, band[1] + variant.capacityShift));
  const lo = Math.max(2, Math.min(hi, band[0] + variant.capacityShift));
  return {
    ...params,
    sightsPerDay: { ...params.sightsPerDay, [pace]: [lo, hi] },
  };
}
