import { PACES } from "../../constants";
import { EARLY_END_MIN } from "../limits";
import type {
  ExperienceId,
  PaceId,
  Place,
  StyleId,
  TransportPref,
} from "../../types";
import type { PlanParams } from "../params";
import type { TripVector } from "../prefs";
import type { DaySeed } from "../select";
import { describeArea, describeTheme } from "../select/narrative";
import { searchDays, type SearchReport } from "./alns";
import { createMatrix } from "./matrix";
import {
  createValueModel,
  weightsFor,
  type ScoreContext,
} from "./objective";
import type { SimContext } from "./sim";

/**
 * 搜索器的入口：把「选点层的结果」交给 ALNS，再原样交回去。
 *
 * 它只做三件事：
 * 1. 建一张旅行矩阵（本地估算，不发请求）；
 * 2. 把 DaySeed 摊成 Place[][]，跑搜索，再包回 DaySeed——
 *    除了 `places`，其它字段（area / theme / far / startMinHint / startReason）一律不动，
 *    所以下游的排程、解释、待办、体检全部照旧；
 * 3. 把「改了什么」写成人话，交给调用方放进 dataNotes。不静默改。
 *
 * 不参与搜索的情况（由调用方传 frozen / 直接跳过）：
 *   · 导入攻略（fixedPlaces）：用户给了整日顺序，算法不该重排；
 *   · 远足日：那一整天的意义就是「去远处」，挪散了就没有远足日了；
 *   · 单点锁定：用户点了「这个点必须在第 N 天」。
 */

export interface SearchRequest {
  seeds: DaySeed[];
  hotel: Place;
  city: string;
  pace: PaceId;
  styles: StyleId[];
  transport: TransportPref;
  crowd: number;
  radiusKm: number;
  /** 已含版本位移的点数区间。 */
  band: [number, number];
  /** 某天被用户「少排 N 个」时，那天的上限要跟着降。键是 0 基天索引。 */
  slimDays?: Record<number, number>;
  /** 排线用的种子（只影响 nothing，但 area / theme 的措辞要用它保持一致）。 */
  seed: number;
  prefs: TripVector;
  capacityShift: number;
  family: boolean;
  wanted: ExperienceId[];
  goalBoost?: Map<string, number>;
  seniors?: number;
  avoidSteep?: boolean;
  coastal?: boolean;
  /** 可以补进来的候选点（调用方负责过质量门槛）。 */
  pool?: Place[];
  /** 0 基：这一天不参与搜索。 */
  frozen?: boolean[];
  /** placeId → 必须留在的那一天（0 基）。 */
  pinned?: Map<string, number>;
  iterations?: number;
  params: PlanParams;
}

export interface SearchOutcome {
  seeds: DaySeed[];
  report: SearchReport;
  /** 给 dataNotes 的一句话；没有改善时为 undefined。 */
  note?: string;
}

export function searchPlan(request: SearchRequest): SearchOutcome {
  const { seeds } = request;
  const band = request.band;
  const matrix = createMatrix({
    city: request.city,
    transport: request.transport,
    styles: request.styles,
    crowd: request.crowd,
  });
  const value = createValueModel({
    hotel: request.hotel,
    styles: request.styles,
    radiusKm: request.radiusKm,
    transport: request.transport,
    city: request.city,
    wanted: request.wanted,
    goalBoost: request.goalBoost,
    seniors: request.seniors,
    avoidSteep: request.avoidSteep,
    coastal: request.coastal,
    prefs: request.prefs,
  });

  const simCtx: SimContext[] = seeds.map((seed) => ({
    hotel: request.hotel,
    matrix,
    city: request.city,
    pace: request.pace,
    styles: request.styles,
    crowd: request.crowd,
    startMinHint: seed.startMinHint,
  }));

  const scoreCtx: ScoreContext = {
    weights: weightsFor({
      pace: request.pace,
      prefs: request.prefs,
      capacityShift: request.capacityShift,
      family: request.family,
    }),
    band,
    // 「某天少排一个」是用户手动删点留下的约束，搜索器不许把它补回来。
    bandOf: request.slimDays
      ? (dayIndex: number) => {
          const slim = request.slimDays?.[dayIndex + 1] ?? 0;
          if (!slim) return band;
          const hi = Math.max(1, band[1] - slim);
          return [Math.min(band[0], hi), hi] as [number, number];
        }
      : undefined,
    maxDaySpanKm: request.params.maxDaySpanKm,
    maxDayTravelMin: request.params.maxDayTravelMin,
    // 「该几点收工」不等于「最晚几点收工」：拿 20:30 当目标会让每一版都显得早收工。
    // 用「最晚收工前一小时半」当目标，只有真的把下午扔掉的日子才算早。
    targetEndMin: Math.max(EARLY_END_MIN + 60, PACES[request.pace].endMin - 90),
  };

  const searchable = seeds.map((seed) => seed.places.slice());
  const result = searchDays(searchable, value, simCtx, scoreCtx, {
    iterations: request.iterations,
    pool: request.pool,
    band,
    frozen: request.frozen,
    pinned: request.pinned,
  });

  // 点位换天了，当天的「一带」「主题」就得重算：
  // 否则会出现「主题写着鼓浪屿、行程里全是思明区」这种自相矛盾的标签。
  const nextSeeds = seeds.map((seed, index) => {
    const places = result.days[index];
    const frozen = request.frozen?.[index];
    if (frozen) return { ...seed, places };
    return {
      ...seed,
      places,
      area: seed.far
        ? `远足 · ${describeArea(places, request.hotel)}`
        : describeArea(places, request.hotel),
      theme: describeTheme(places, request.seed, seed.index, request.city),
    };
  });

  return {
    seeds: nextSeeds,
    report: result.report,
    note: describe(result.report, seeds.length),
  };
}

function minutes(value: number): number {
  return Math.round(value);
}

/** 把搜索的账算清楚给用户看：改了几个点、早收工少了多少、路上多了多少。 */
function describe(report: SearchReport, days: number): string | undefined {
  if (!report.improved) return undefined;
  const parts: string[] = [];
  const changes = report.moved + report.added;
  if (changes > 0) parts.push(`重排了 ${changes} 处点位`);
  const early = report.earlyBefore - report.earlyAfter;
  if (early >= 20 && days > 0) {
    parts.push(`平均每天晚收工 ${minutes(early / days)} 分钟（下午不再空着）`);
  }
  const idle = report.idleBefore - report.idleAfter;
  if (Math.abs(idle) >= 10) {
    parts.push(
      idle > 0
        ? `空档少了 ${minutes(idle)} 分钟`
        : `空档多了 ${minutes(-idle)} 分钟（换来了更少的来回跑）`,
    );
  }
  const travel = report.travelBefore - report.travelAfter;
  if (Math.abs(travel) >= 10) {
    parts.push(
      travel > 0
        ? `在路上少了 ${minutes(travel)} 分钟`
        : `在路上多了 ${minutes(-travel)} 分钟`,
    );
  }
  if (!parts.length) return undefined;
  return `排线换了算法结构（搜索器跑了 ${report.iterations} 轮）：${parts.join("，")}。这是同一个目标函数下更优的解，不是换运气换出来的。`;
}
