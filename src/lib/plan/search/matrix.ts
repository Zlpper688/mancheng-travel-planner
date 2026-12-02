import { getTaxiRate } from "../../constants";
import {
  estimateModeMinutes,
  estimateRouteDistanceKm,
  estimateTaxiFare,
  estimateTransitFare,
  straightLine,
} from "../../geo";
import type { PlaceProvider, RawRoute } from "../../providers/types";
import type {
  DataSourceKind,
  Place,
  StyleId,
  TransportMode,
  TransportPref,
} from "../../types";
import { adjustDuration, pickTransportMode } from "../schedule";

/**
 * 旅行矩阵：任意两点之间的「怎么去、多久、多少钱」，一次算好，之后只查表。
 *
 * 为什么需要它：搜索器要在一秒内试成百上千种「哪个点放哪天」的组合，
 * 每种组合都要算真实时间轴。而 schedule.ts 每排一天都要向高德要 5~7 段路线，
 * 一秒钟最多问十几次——不换成本地表，搜索根本跑不起来。
 *
 * 三条纪律：
 * 1. **不发任何请求**。全部用 geo.ts 的本地估算（直线 × 1.32 的绕路系数）。
 *    这让搜索完全离线、可重复，也让 CI 里能跑。
 * 2. **口径与排程一致**：出行方式还是 `pickTransportMode`，拥堵拉长还是
 *    `adjustDuration`——同一份输入，矩阵给的分钟数和真实排程不会差出一条街。
 * 3. **只用于搜索**。最终行程仍由真 provider 重排一次（见 engine.ts），
 *    所以地图上的路线还是真路线，矩阵的估算不会漏到用户眼前。
 *
 * 对称性：估算只跟两点距离有关，所以 a→b 与 b→a 共用一条记录（按 id 排序做键）。
 * 岛屿跨海这类方向性差异由 `pickTransportMode` 的 island 判断处理，不靠方向缓存。
 */

export interface MatrixOptions {
  city: string;
  transport: TransportPref;
  styles: StyleId[];
  /** 节假日人流系数，1 = 平日。只影响「路上更久」，与排程同一口径。 */
  crowd?: number;
}

export interface MatrixLeg {
  mode: TransportMode;
  /** 已按人流拉长的分钟数——直接用，不要再调一次 adjustDuration。 */
  durationMin: number;
  distanceKm: number;
  cost: number;
  costUnit: "person" | "vehicle";
}

export interface TravelMatrix {
  readonly city: string;
  readonly crowd: number;
  /** 一天之内、两点之间怎么走，含人流修正。 */
  leg(from: Place, to: Place): MatrixLeg;
  /** 原始路线（未做人流修正），供 matrixProvider 模拟真 provider。 */
  raw(from: Place, to: Place, mode: TransportMode): RawRoute;
  /** 已经算过的点对数。用来在测试里断言「没有重复计算」。 */
  size(): number;
}

interface Entry {
  mode: TransportMode;
  baseMin: number;
  distanceKm: number;
  cost: number;
  costUnit: "person" | "vehicle";
}

function pairKey(a: Place, b: Place): string {
  return a.id <= b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
}

export function createMatrix(options: MatrixOptions): TravelMatrix {
  const crowd = Math.max(1, options.crowd ?? 1);
  const cache = new Map<string, Entry>();

  const compute = (from: Place, to: Place): Entry => {
    const key = pairKey(from, to);
    const hit = cache.get(key);
    if (hit) return hit;
    const mode = pickTransportMode(
      from,
      to,
      options.transport,
      options.styles,
      options.city,
    );
    // 距离用估算绕路里程（直线 × 1.32），与 makeLeg 里给备选方式算距离的口径一致。
    const distanceKm = Math.max(
      0.01,
      estimateRouteDistanceKm([from.lng, from.lat], [to.lng, to.lat]),
    );
    const minutes = estimateModeMinutes(from, to, mode);
    const entry: Entry = {
      mode,
      baseMin: minutes,
      distanceKm,
      cost:
        mode === "walk"
          ? 0
          : mode === "taxi"
            ? estimateTaxiFare(distanceKm, getTaxiRate(options.city))
            : estimateTransitFare(distanceKm),
      costUnit: mode === "taxi" ? "vehicle" : "person",
    };
    cache.set(key, entry);
    return entry;
  };

  return {
    city: options.city,
    crowd,
    leg(from, to) {
      const entry = compute(from, to);
      return {
        mode: entry.mode,
        durationMin: adjustDuration(entry.baseMin, entry.mode, crowd),
        distanceKm: entry.distanceKm,
        cost: entry.cost,
        costUnit: entry.costUnit,
      };
    },
    raw(from, to, mode) {
      const entry = compute(from, to);
      const baseMin =
        mode === entry.mode
          ? entry.baseMin
          : estimateModeMinutes(from, to, mode);
      return {
        mode,
        durationMin: baseMin,
        distanceKm: entry.distanceKm,
        cost:
          mode === "walk"
            ? 0
            : mode === "taxi"
              ? estimateTaxiFare(entry.distanceKm, getTaxiRate(options.city))
              : estimateTransitFare(entry.distanceKm),
        costUnit: mode === "taxi" ? "vehicle" : "person",
        estimated: true,
        geometry: straightLine([from.lng, from.lat], [to.lng, to.lat]),
      };
    },
    size() {
      return cache.size;
    },
  };
}

/**
 * 把矩阵包成一个 PlaceProvider，喂给既有的排程函数。
 *
 * 用途只有一个：让 schedule.ts 在**完全没有网络**的情况下跑起来。
 * 这样「模拟出来的时间轴」和「用户最后看到的时间轴」是同一份代码算的，
 * 不会出现「搜索说 17:40 收工、实际排出来 15:10」这种两套口径。
 */
export function matrixProvider(
  matrix: TravelMatrix,
  source: DataSourceKind = "demo",
): PlaceProvider {
  return {
    source,
    sourceNote: "旅行矩阵（本地估算，仅用于搜索与模拟）",
    async search() {
      return [];
    },
    async reverse() {
      return null;
    },
    async discover() {
      return { sights: [], meals: [], notes: [], source, sourceNote: "" };
    },
    async route(from, to, mode) {
      return matrix.raw(from, to, mode);
    },
  };
}
