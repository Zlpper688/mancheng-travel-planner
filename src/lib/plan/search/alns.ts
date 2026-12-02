import type { Place } from "../../types";
import { scoreDay, type ScoreContext } from "./objective";
import { simulateDay, type SimDay, type SimContext } from "./sim";

/**
 * 自适应大邻域搜索（ALNS）。
 *
 * 运筹学里这条问题的学名是「多日带时间窗定向问题」：每天一条路线、每处景点
 * 最多去一次、有营业时间和吃饭时间窗、目标是「总价值最大 / 路上最少」。
 * 这种问题用贪心选点 + 事后打补丁是解不好的——补丁只会修它自己那一条，
 * 修好一个顶坏另一个。标准解法是「破坏 + 修复」：
 *
 *   1. 从现有启发式的结果出发（选点层不动，它是很好的初始解）；
 *   2. 破坏：按几种策略拿掉几个点（最不值的一个 / 大空档旁边那个 / 同类连排里的 /
 *      随机几个 / 整天推翻重来）；
 *   3. 修复：把拿掉的点按「边际价值最大」插回某天某个位置——用同一个模拟器算，
 *      而不是靠启发式猜；
 *   4. 退火接受：变差一点也偶尔接受，避免卡在第一个局部最优。
 *
 * 为什么这就叫「换结构」：跨天重复不可能出现（一个点只在一天里，是状态的定义），
 * 空档和绕路是目标函数里的代价项（不是补丁），补点是正常的「修复」动作
 * （不是 fillAfternoonHole 那种后门）。原来那些补丁在这里不再需要。
 *
 * 确定性：迭代次数固定，随机数用固定种子的 mulberry32。
 * 同一个输入永远得到同一条行程——这是这个项目的硬规矩，所以宁可用固定次数，
 * 也不用「限时 600 毫秒」（那个会让同一份输入在不同机器上排得不一样）。
 * 墙钟只做安全阀：机器慢到离谱时提前收手，正常机器上永远走满迭代。
 */

export interface SearchOptions {
  iterations?: number;
  /** 安全阀（毫秒）。正常机器上不会触发；触发时结果仍然可用，只是少搜几轮。 */
  maxMs?: number;
  seed?: number;
  /** 可以补进来的候选点（调用方负责过质量门槛）。 */
  pool?: Place[];
  /** 每天点数区间。 */
  band: [number, number];
  /** 不能动的天（0 基）：攻略日、远足日。 */
  frozen?: boolean[];
  /** 必须留在指定天的点位（placeId → 0 基天索引）。 */
  pinned?: Map<string, number>;
  /** 最多从池子里补几个点，默认 3。 */
  maxAdditions?: number;
}

export interface SearchReport {
  iterations: number;
  accepted: number;
  scoreBefore: number;
  scoreAfter: number;
  improved: boolean;
  /** 被换到别的天/别的位置的点位数。 */
  moved: number;
  added: number;
  idleBefore: number;
  idleAfter: number;
  travelBefore: number;
  travelAfter: number;
  earlyBefore: number;
  earlyAfter: number;
}

export interface SearchResult {
  days: Place[][];
  report: SearchReport;
}

/** mulberry32：小而稳的确定性伪随机数。 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const DEFAULTS = {
  iterations: 260,
  maxMs: 1500,
  maxAdditions: 3,
};

export function searchDays(
  days: Place[][],
  value: (place: Place) => number,
  simCtx: SimContext[],
  scoreCtx: ScoreContext,
  options: SearchOptions,
): SearchResult {
  const iterations = options.iterations ?? DEFAULTS.iterations;
  const maxMs = options.maxMs ?? DEFAULTS.maxMs;
  const maxAdditions = options.maxAdditions ?? DEFAULTS.maxAdditions;
  const frozen = options.frozen ?? days.map(() => false);
  const pinned = options.pinned ?? new Map<string, number>();
  const pool = options.pool ?? [];
  const seed =
    options.seed ??
    hashOf(
      simCtx.map((ctx) => ctx.city).join(",") +
        "|" +
        days.map((day) => day.map((place) => place.id).join(",")).join("|"),
    );
  const random = rng(seed);
  const startedAt = Date.now();

  const values = new Map<string, number>();
  const valueOf = (place: Place): number => {
    const hit = values.get(place.id);
    if (hit !== undefined) return hit;
    const v = value(place);
    values.set(place.id, v);
    return v;
  };

  const simCache = new Map<string, SimDay>();
  const signatureOf = (order: Place[]): string =>
    order.map((place) => place.id).join(">");

  const simOf = (dayIndex: number, order: Place[]): SimDay => {
    const key = `${dayIndex}|${signatureOf(order)}`;
    const hit = simCache.get(key);
    if (hit) return hit;
    if (simCache.size > 40000) simCache.clear();
    const sim = simulateDay(order, simCtx[dayIndex]);
    simCache.set(key, sim);
    return sim;
  };

  const valueOfDay = (order: Place[]): number =>
    order.reduce((sum, place) => sum + valueOf(place), 0);

  interface PlanScore {
    total: number;
    days: number[];
    dayValues: number[];
    idle: number;
    travel: number;
    early: number;
  }

  const evaluate = (state: Place[][]): PlanScore => {
    const perDay: number[] = [];
    const dayValues: number[] = [];
    let idle = 0;
    let travel = 0;
    let early = 0;
    for (let i = 0; i < state.length; i += 1) {
      const sim = simOf(i, state[i]);
      const v = valueOfDay(state[i]);
      perDay.push(scoreDay(sim, v, scoreCtx, i));
      dayValues.push(v);
      idle += sim.idleMin;
      travel += sim.travelMin;
      if (sim.sightCount >= 3) {
        early += Math.max(0, scoreCtx.targetEndMin - sim.endMin);
      }
    }
    let total = perDay.reduce((a, b) => a + b, 0);
    if (state.length > 1) {
      const min = Math.min(...dayValues);
      const max = Math.max(...dayValues);
      total -= (max - min) * scoreCtx.weights.imbalancePerPoint;
    }
    return { total, days: perDay, dayValues, idle, travel, early };
  };

  // 破坏一次最多动一天、修复一次最多动几天，但「整条重算」比「增量维护」更不容易错：
  // 模拟器有缓存，重算的实际成本只是几次查表（bench 里量过，见 scripts/bench-search.ts）。
  const isFrozenDay = (index: number): boolean => Boolean(frozen[index]);

  /** 这个点是不是被钉在某天：钉住的点不许换天。 */
  const pinOf = (place: Place): number | undefined => pinned.get(place.id);

  /** 从某天移除一个点；返回是否成功。 */
  const removeAt = (state: Place[][], dayIndex: number, position: number): Place | null => {
    if (isFrozenDay(dayIndex)) return null;
    const day = state[dayIndex];
    if (day.length <= 1) return null;
    const place = day[position];
    if (!place) return null;
    if (pinOf(place) === dayIndex) return null;
    day.splice(position, 1);
    return place;
  };

  /** 把点插到某天某个位置，返回新分数；位置非法时返回 null。 */
  const insertScore = (
    state: Place[][],
    dayIndex: number,
    position: number,
    place: Place,
  ): number | null => {
    if (isFrozenDay(dayIndex)) return null;
    const pinnedDay = pinOf(place);
    if (pinnedDay !== undefined && pinnedDay !== dayIndex) return null;
    const day = state[dayIndex];
    if (day.some((item) => item.id === place.id)) return null;
    day.splice(position, 0, place);
    const sim = simOf(dayIndex, day);
    const score = scoreDay(sim, valueOfDay(day), scoreCtx, dayIndex);
    day.splice(position, 1);
    return score;
  };

  /** 修复：把点插到「边际增益最大」的天与位置。 */
  const bestInsertion = (
    state: Place[][],
    scores: number[],
    place: Place,
  ): { dayIndex: number; position: number; delta: number } | null => {
    let best: { dayIndex: number; position: number; delta: number } | null = null;
    for (let i = 0; i < state.length; i += 1) {
      if (isFrozenDay(i)) continue;
      const pinnedDay = pinOf(place);
      if (pinnedDay !== undefined && pinnedDay !== i) continue;
      for (let pos = 0; pos <= state[i].length; pos += 1) {
        const score = insertScore(state, i, pos, place);
        if (score === null) continue;
        const delta = score - scores[i];
        if (!best || delta > best.delta) {
          best = { dayIndex: i, position: pos, delta };
        }
      }
    }
    return best;
  };

  const copyState = (state: Place[][]): Place[][] =>
    state.map((day) => day.slice());

  const insertPlace = (state: Place[][], dayIndex: number, position: number, place: Place) => {
    state[dayIndex].splice(position, 0, place);
  };

  // ---------- 状态 ----------
  let state = copyState(days);
  let current = evaluate(state);
  let bestState = copyState(state);
  let bestScore = current.total;
  const initial = current;

  let accepted = 0;
  const initialDay = new Map<string, number>();
  state.forEach((day, index) => {
    for (const place of day) initialDay.set(place.id, index);
  });

  const temperatureAt = (step: number): number => {
    // 相对退火：初温 = 一个中等点位的 15%，末温 = 0.5%。
    const scale = Math.max(4, Math.abs(initial.total) * 0.02);
    return scale * Math.pow(0.02, step / Math.max(1, iterations));
  };

  // 只试「值最高的前 60 个候选」：补点是要逐个试插的，池子几百个点时
  // 每轮都全试一遍会把单次排线拖到几秒。值太低的那批本来也补不进来。
  const poolCandidates = pool
    .filter((place) => !state.some((day) => day.some((item) => item.id === place.id)))
    .sort((a, b) => valueOf(b) - valueOf(a))
    .slice(0, 60);

  let steps = 0;
  for (let step = 0; step < iterations; step += 1) {
    if (Date.now() - startedAt > maxMs) break;
    steps += 1;

    const before = copyState(state);
    const scores = current.days.slice();
    const removed: { place: Place; fromDay: number }[] = [];
    const roll = random();
    const activeDays = state
      .map((_, index) => index)
      .filter((index) => !isFrozenDay(index));

    // ---------- 破坏 ----------
    if (activeDays.length && roll < 0.3) {
      // 最不值：找「每公里路上时间换来的价值」最低的那一天，拿掉它最弱的一个点。
      let worstDay = activeDays[0];
      let worstRatio = Number.POSITIVE_INFINITY;
      for (const index of activeDays) {
        const sim = simOf(index, state[index]);
        const ratio = valueOfDay(state[index]) / Math.max(20, sim.travelMin);
        if (ratio < worstRatio) {
          worstRatio = ratio;
          worstDay = index;
        }
      }
      const day = state[worstDay];
      let worstPos = -1;
      let worstValue = Number.POSITIVE_INFINITY;
      for (let i = 0; i < day.length; i += 1) {
        const v = valueOf(day[i]);
        if (v < worstValue && pinOf(day[i]) === undefined) {
          worstValue = v;
          worstPos = i;
        }
      }
      if (worstPos >= 0) {
        const place = removeAt(state, worstDay, worstPos);
        if (place) removed.push({ place, fromDay: worstDay });
      }
    } else if (activeDays.length && roll < 0.55) {
      // 大空档：空档最大的那天，把洞口两边的点拆掉一个，让修复去重排顺序。
      let holeDay = activeDays[0];
      let hole = -1;
      for (const index of activeDays) {
        const sim = simOf(index, state[index]);
        if (sim.idleMin > hole) {
          hole = sim.idleMin;
          holeDay = index;
        }
      }
      if (hole > 0) {
        const day = state[holeDay];
        const sim = simOf(holeDay, day);
        // 找「等得最久」的那一站，它有可能是被排在开门太早的位置。
        let pos = 0;
        let maxWait = -1;
        for (let i = 0; i < sim.stops.length; i += 1) {
          if (sim.stops[i].waitMin > maxWait && pinOf(day[i]) === undefined) {
            maxWait = sim.stops[i].waitMin;
            pos = i;
          }
        }
        const place = removeAt(state, holeDay, pos);
        if (place) removed.push({ place, fromDay: holeDay });
      }
    } else if (activeDays.length && roll < 0.7) {
      // 同类连排：同一天连着三个同类，拆掉中间那个。
      for (const index of activeDays) {
        const day = state[index];
        for (let i = 2; i < day.length; i += 1) {
          if (
            day[i].category === day[i - 1].category &&
            day[i].category === day[i - 2].category
          ) {
            const place = removeAt(state, index, i - 1);
            if (place) removed.push({ place, fromDay: index });
            break;
          }
        }
      }
    } else if (activeDays.length && roll < 0.85) {
      // 随机挪两个：小扰动，用来在局部找更好的排法。
      for (let k = 0; k < 2; k += 1) {
        const index = activeDays[Math.floor(random() * activeDays.length)];
        const day = state[index];
        if (day.length <= 1) continue;
        const pos = Math.floor(random() * day.length);
        const place = removeAt(state, index, pos);
        if (place) removed.push({ place, fromDay: index });
      }
    } else if (activeDays.length) {
      // 整天推翻：把一天清到只剩一个点，交给修复重排。最大幅度的扰动。
      const index = activeDays[Math.floor(random() * activeDays.length)];
      const day = state[index];
      while (day.length > 1) {
        let pos = -1;
        for (let i = 0; i < day.length; i += 1) {
          if (pinOf(day[i]) === undefined) {
            pos = i;
            break;
          }
        }
        if (pos < 0) break;
        const place = removeAt(state, index, pos);
        if (!place) break;
        removed.push({ place, fromDay: index });
      }
    }

    if (!removed.length) continue;

    // ---------- 修复 ----------
    removed.sort((a, b) => valueOf(b.place) - valueOf(a.place));
    const afterRemoval = evaluate(state);
    for (const item of removed) {
      const spot = bestInsertion(state, afterRemoval.days, item.place);
      if (!spot) {
        // 插不回去（全被冻结/钉住）——放回原来的天，别把点弄丢。
        const fallbackDay = item.fromDay;
        if (!isFrozenDay(fallbackDay)) {
          insertPlace(state, fallbackDay, state[fallbackDay].length, item.place);
        }
        continue;
      }
      insertPlace(state, spot.dayIndex, spot.position, item.place);
      afterRemoval.days[spot.dayIndex] = scoreDay(
        simOf(spot.dayIndex, state[spot.dayIndex]),
        valueOfDay(state[spot.dayIndex]),
        scoreCtx,
        spot.dayIndex,
      );
    }

    // 补点：空档大、点数还没到上限的天，从池子里挑一个塞进去。
    // 基线分必须用**当前状态**重算出来的那份：拿上一次被接受的分数当基线，
    // 每补一个点都会高估自己的收益，越补越起劲（实测把一天补到 28 个点）。
    if (poolCandidates.length) {
      let addedNow = 0;
      for (const place of poolCandidates) {
        if (addedNow >= maxAdditions) break;
        if (state.some((day) => day.some((item) => item.id === place.id))) continue;
        const live = evaluate(state);
        const spot = bestInsertion(state, live.days, place);
        if (!spot) continue;
        // 只补「真的赚了」的：增益要大于一个门槛，避免把行程塞满垃圾点。
        if (spot.delta <= 0.3) continue;
        insertPlace(state, spot.dayIndex, spot.position, place);
        addedNow += 1;
      }
    }

    // ---------- 接受 ----------
    const next = evaluate(state);
    const delta = next.total - current.total;
    if (delta >= 0 || random() < Math.exp(delta / Math.max(0.01, temperatureAt(step)))) {
      current = next;
      accepted += 1;
      if (next.total > bestScore) {
        bestScore = next.total;
        bestState = copyState(state);
      }
    } else {
      state = before;
    }
  }

  // 「改了几处」按初始分配与最终解的差来算：迭代过程中的每次挪动会重复计数，
  // 用户关心的是「最后跟原来比，动了几个点」。
  let moved = 0;
  let added = 0;
  const finalDay = new Map<string, number>();
  bestState.forEach((day, index) => {
    for (const place of day) finalDay.set(place.id, index);
  });
  for (const [id, dayIndex] of finalDay) {
    const was = initialDay.get(id);
    if (was === undefined) added += 1;
    else if (was !== dayIndex) moved += 1;
  }

  const report: SearchReport = {
    // 报「实际跑了几轮」：安全阀提前收手时，报计划轮数就是撒谎。
    iterations: steps,
    accepted,
    scoreBefore: initial.total,
    scoreAfter: bestScore,
    improved: bestScore > initial.total + 1e-9,
    moved,
    added,
    idleBefore: initial.idle,
    idleAfter: 0,
    travelBefore: initial.travel,
    travelAfter: 0,
    earlyBefore: initial.early,
    earlyAfter: 0,
  };
  const final = evaluate(bestState);
  report.idleAfter = final.idle;
  report.travelAfter = final.travel;
  report.earlyAfter = final.early;

  return { days: bestState, report };
}
