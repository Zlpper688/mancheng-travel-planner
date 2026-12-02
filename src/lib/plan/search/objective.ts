import type {
  ExperienceId,
  PaceId,
  Place,
  StyleId,
  TransportPref,
} from "../../types";
import { scorePlace } from "../select";
import type { TripVector } from "../prefs";
import type { SimDay } from "./sim";

/**
 * 目标函数：把原来靠补丁解决的事，写成可加减的代价项。
 *
 * 旧结构是「选点 → 排序 → 排时刻 → 打补丁」：空档靠 fillAfternoonHole 补、
 * 绕路靠 balanceDays 交换、跨天重复靠 crossday 去重。每个补丁都只管自己那一条，
 * 修好一个往往会顶坏另一个（所以才有「午饭守卫重排 4 轮」这种补丁的补丁）。
 *
 * 这里换成一件事：给一条行程打一个分。
 *
 *   分数 = Σ 价值(点)
 *        − λ₁·路上小时      （绕路的代价）
 *        − λ₂·空档小时      （等开门、等饭点、站间大洞）
 *        − λ₃·早收工分钟    （把下午扔掉）
 *        − λ₄·晚归分钟      （排到 21:30 之后）
 *        − λ₅·超跨度公里    （城东城西来回横跳）
 *        − λ₆·点数出区间    （一天 2 个或 7 个都不对）
 *        − λ₇·同类连排      （连着三个沙滩）
 *        − λ₈·各天不均衡    （一天 6 个点、一天 2 个点）
 *        + λ₉·当天类别数    （多样性）
 *
 * 每个 λ 都由节奏、偏好、版本推出来——所以「三版」是同一套约束下不同权重的
 * 最优解，而不是同一份解换个标签。LLM 能改的仍然只有 PlanParams 那一层。
 */

export interface ValueModelInput {
  hotel: Place;
  styles: StyleId[];
  radiusKm: number;
  transport: TransportPref;
  city: string;
  wanted: ExperienceId[];
  goalBoost?: Map<string, number>;
  seniors?: number;
  avoidSteep?: boolean;
  coastal?: boolean;
  prefs: TripVector;
}

/**
 * 一个点值多少分。直接复用选点层的 `scorePlace`——
 * 搜索器如果自己另写一套「价值」，就会出现「选点觉得是好点、搜索器觉得不值」
 * 的两套口径，改完的结果连原来的打分都解释不了。
 */
export function createValueModel(input: ValueModelInput): (place: Place) => number {
  return (place: Place) =>
    scorePlace(
      place,
      input.hotel,
      input.styles,
      input.radiusKm,
      input.transport,
      input.city,
      input.wanted,
      input.goalBoost ?? new Map(),
      input.seniors ?? 0,
      input.avoidSteep ?? false,
      input.coastal ?? false,
      input.prefs,
    );
}

export interface SearchWeights {
  travelPerHour: number;
  /** 一天在路上超过两小时之后，每多一小时额外扣多少（路上越久越难受，不是线性的）。 */
  travelPerHourExtra: number;
  idlePerHour: number;
  earlyEndPerMin: number;
  lateEndPerMin: number;
  spanPerKm: number;
  /** 超出上限：几乎等于硬约束（一个点位才值 10 分左右）。 */
  countPenaltyOver: number;
  /** 低于下限：温和提醒，不逼着往行程里塞点。 */
  countPenaltyUnder: number;
  categoryRunPenalty: number;
  /** 一天在路上超出上限之后，每多一分钟扣多少。 */
  travelOverPerMin: number;
  imbalancePerPoint: number;
  diversityPerCategory: number;
}

export interface WeightInput {
  pace: PaceId;
  /** 愿不愿意走 / 怕不怕挤：愿走的人对路上时间更宽容。 */
  prefs: TripVector;
  /** 版本的容量位移：轻松版更怕累，宁可贵一点也要少走路。 */
  capacityShift: number;
  family: boolean;
}

/**
 * 权重量纲说明：1 分 ≈ 「一个普通点位价值的十分之一」。
 * 一个中等点位大约值 8–14 分，所以：
 *   · 多绕 1 小时路（λ₁≈2.2）不值得为它加一个 8 分的点，但值得为 15 分的必去点绕；
 *   · 空等 1 小时（λ₂≈3.4）比绕 1 小时更亏——等是纯粹的浪费，绕至少换来了地方；
 *   · 早收工 2 小时（0.045×120≈5.4）≈ 半个点位：宁可早点回去，也不硬塞一个烂点。
 * 这几个比值是靠 bench 脚本在真语料上调出来的，不是拍脑袋定的。
 */
export function weightsFor(input: WeightInput): SearchWeights {
  // walkComfort 高 = 愿意走，路上时间不那么难受（0.5 为中性）。
  const walkTolerance = 0.5 + (input.prefs.walkComfort - 0.5) * 0.6;
  // restFreq 高 = 常要歇，空档其实没那么难受，但排太满更难受。
  const restNeed = 0.5 + (input.prefs.restFreq - 0.5) * 0.8;
  const easy = Math.max(0, -input.capacityShift);
  return {
    travelPerHour: 4 / Math.max(0.6, walkTolerance) + easy * 0.5,
    travelPerHourExtra: 4,
    idlePerHour: 3.4 * Math.max(0.7, 1.2 - restNeed * 0.4),
    // 早收工：充实档最不能忍，松弛档本来就想早点回去。
    earlyEndPerMin:
      input.pace === "packed" ? 0.075 : input.pace === "balanced" ? 0.045 : 0.018,
    // 晚归比早收工严重得多：人在外面待到 21 点以后是真的累。
    // 晚归不封顶到「几乎不计」的程度：跨午夜（26:40 收工）必须是不可接受的解。
    lateEndPerMin: 0.25,
    // 跨度按体检的尺子算：超过 22km 就是「城东城西来回横跳」，
    // 每公里要贵到「再加一个点也补不回来」，否则搜索器会用跨度换点数
    // （实测跑出 39km 的一天，体检会判 DAY_SPAN_WIDE）。
    spanPerKm: 1.2,
    // 上限是硬的：多塞一个点比任何点位价值都贵，否则搜索器会把一天塞到 20 个点
    // （实测过：路上 780 分钟、26:40 收工，分数还更高——目标被钻了空子）。
    countPenaltyOver: 40,
    countPenaltyUnder: 4,
    categoryRunPenalty: 2.5,
    travelOverPerMin: 0.35,
    imbalancePerPoint: 0.3,
    diversityPerCategory: 0.6,
  };
}

export interface ScoreContext {
  weights: SearchWeights;
  /** 每天点数的合理区间（已含版本位移）。 */
  band: [number, number];
  /** 某天有单独的口径时用它（用户从那天删了点，那天就该少排）。 */
  bandOf?: (dayIndex: number) => [number, number];
  maxDaySpanKm: number;
  maxDayTravelMin: number;
  /** 这一档节奏「应该」几点收工。 */
  targetEndMin: number;
}

/** 一天的分数（越高越好）。 */
export function scoreDay(
  day: SimDay,
  value: number,
  ctx: ScoreContext,
  dayIndex = 0,
): number {
  const w = ctx.weights;
  let score = value;
  score -= (day.travelMin / 60) * w.travelPerHour;
  score -= (Math.max(0, day.travelMin - 120) / 60) * w.travelPerHourExtra;
  score -= (day.idleMin / 60) * w.idlePerHour;

  const early = Math.max(0, ctx.targetEndMin - day.endMin);
  const late = Math.max(0, day.endMin - ctx.targetEndMin);
  // 早收工只在「排了至少 3 个点」时才算：2 个点的半日行程早点回去是对的。
  // 而且必须封顶：不封顶的话「早收工 5 小时」会值 15 分，比一整天所有点位加起来
  // 还多，搜索器就会为了拖时间随便塞点——实测跑出来就是路上时间大涨、越改越差。
  // 封顶之后它的量级是「半个点位」，够用来在几个候选里挑个更饱满的。
  score -= Math.min(6, (day.sightCount >= 3 ? early : early * 0.25) * w.earlyEndPerMin);
  score -= Math.min(40, late * w.lateEndPerMin);

  score -= Math.max(0, day.spanKm - ctx.maxDaySpanKm) * w.spanPerKm;
  // 超过「一天最多在路上多久」是很硬的线（体检会报 DAY_TRAVEL_LONG）。
  // 罚太轻的话搜索器会拿「多一个点」换「多半小时车」，体检当场就不认这条行程，
  // 于是整份搜索结果被退回去——加了等于没加。实测成都就是这么被退的。
  score -= Math.max(0, day.travelMin - ctx.maxDayTravelMin) * w.travelOverPerMin;

  const [lo, hi] = ctx.bandOf ? ctx.bandOf(dayIndex) : ctx.band;
  if (day.sightCount < lo) score -= (lo - day.sightCount) * w.countPenaltyUnder;
  if (day.sightCount > hi) score -= (day.sightCount - hi) * w.countPenaltyOver;

  if (day.categoryRun > 2) {
    score -= (day.categoryRun - 2) * w.categoryRunPenalty;
  }
  score += Math.min(5, day.categories.length) * w.diversityPerCategory;
  return score;
}

/** 整条行程的分数：各天相加，再减去「各天不均衡」。 */
export function scorePlan(
  days: SimDay[],
  values: number[],
  ctx: ScoreContext,
): number {
  let total = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = 0;
  for (let i = 0; i < days.length; i += 1) {
    total += scoreDay(days[i], values[i], ctx);
    min = Math.min(min, values[i]);
    max = Math.max(max, values[i]);
  }
  if (days.length < 2) return total;
  return total - (max - min) * ctx.weights.imbalancePerPoint;
}
