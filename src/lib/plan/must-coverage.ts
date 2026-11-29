/**
 * 必去点覆盖解释（宪法三：没排进去的必去点必须给理由，不能静默丢掉）。
 *
 * 2026-11-29 实测：厦门 3 天必去 14/22，8 个没排进去的没有任何解释——
 * 界面上看不出是「时间不够」还是「算法没看见」。这里在排线结束后把知识库
 * 必去点和行程逐个对照，每个缺口按固定顺序归类（先便宜的检查）：
 *
 *   NOT_A_STOP → TOO_FAR → LOWER_VALUE / CONFLICT → OTHER_DIRECTION → NO_TIME
 *
 * 规则只读行程里已有的数据（坐标、天数、片区、热度），不做语义猜测；
 * 每条都带一句人话原因，能给改法的给改法。这是规则版：等求解器落地后
 * （算法方案 §3.3），原因码由约束求解直接给出，这里退化为校验器。
 */
import { estimateModeMinutes, placeDistance } from "../geo";
import type { MustCoverage, MustSkip, Place } from "../types";
import { cleanNameForMatch } from "../providers/normalize";

const TRANSPORT_NODE_RE = /(码头|机场|车站|客运站|游客中心|轮渡)/;

export const MUST_SKIP_LABELS: Record<MustSkip["code"], string> = {
  NOT_A_STOP: "路过即到",
  TOO_FAR: "超出远足上限",
  CONFLICT: "同片区装不下",
  LOWER_VALUE: "有更好的同类",
  OTHER_DIRECTION: "不顺路",
  NO_TIME: "差一块时间",
};

export interface PlannedSight {
  name: string;
  day: number;
  popularity: number;
  place: Place;
}

export interface MustContext {
  /** 知识库必去点（带核实坐标）；单点归类（classifyMustSkip）不需要。 */
  musts?: Place[];
  planned: PlannedSight[];
  /** 城市中心；TOO_FAR 用它量单程。 */
  center: [number, number] | null;
  /** 这趟行程能接受的远足单程上限（分钟），按天数分档取值。 */
  oneWayCapMin: number;
  /** 跨天片区半径（km）：保留给求解器阶段用，当前阈值见 classifyMustSkip。 */
  clusterKm: number;
}

const norm = (value: string) => cleanNameForMatch(value);

/** 单个必去点为什么没排进去。 */
export function classifyMustSkip(must: Place, ctx: MustContext): MustSkip {
  if (TRANSPORT_NODE_RE.test(must.name) || ["food", "cafe", "other"].includes(must.category)) {
    return {
      name: must.name,
      code: "NOT_A_STOP",
      reason: "这是交通节点或食宿点：排线路线时本来就会经过，不必单独占一站。",
    };
  }

  if (ctx.center) {
    const centerPlace: Place = {
      ...must,
      id: "must-center-ref",
      lat: ctx.center[1],
      lng: ctx.center[0],
    };
    const oneWayMin = estimateModeMinutes(must, centerPlace, "taxi");
    if (oneWayMin > ctx.oneWayCapMin) {
      return {
        name: must.name,
        code: "TOO_FAR",
        reason: `离市中心单程约 ${oneWayMin} 分钟，超过这趟 ${ctx.oneWayCapMin} 分钟的远足上限，当天往返不现实。`,
        fix: "给它单独排一天（增加天数），或从这趟去掉。",
      };
    }
  }

  // 同片区：离某个已排点 ≤3km 就是一件事的两处，比的不是远近是口碑。
  const nearest = ctx.planned
    .map((entry) => ({ entry, km: placeDistance(must, entry.place) }))
    .sort((a, b) => a.km - b.km)[0];
  if (nearest && nearest.km <= 3) {
    if ((must.popularity ?? 0) < nearest.entry.popularity) {
      return {
        name: must.name,
        code: "LOWER_VALUE",
        reason: `和第 ${nearest.entry.day} 天的「${nearest.entry.name}」在同一片（约 ${nearest.km.toFixed(1)} km），后者口碑更高、更顺路。`,
        fix: `想去的话，替换第 ${nearest.entry.day} 天的「${nearest.entry.name}」。`,
      };
    }
    return {
      name: must.name,
      code: "CONFLICT",
      reason: `和第 ${nearest.entry.day} 天的「${nearest.entry.name}」在同一片，那天的点位已经排满。`,
      fix: `用它替换第 ${nearest.entry.day} 天的「${nearest.entry.name}」。`,
    };
  }

  // 每天已排点位的质心：离所有天都远，是「另一个方向」；不算远但也没凑上，是差时间。
  const byDay = new Map<number, Place[]>();
  for (const entry of ctx.planned) {
    const list = byDay.get(entry.day) ?? [];
    list.push(entry.place);
    byDay.set(entry.day, list);
  }
  const centroids = [...byDay.entries()].map(([day, places]) => ({
    day,
    lat: places.reduce((sum, place) => sum + place.lat, 0) / places.length,
    lng: places.reduce((sum, place) => sum + place.lng, 0) / places.length,
  }));
  if (centroids.length) {
    const nearestCentroid = Math.min(
      ...centroids.map((centroid) =>
        placeDistance(must, { ...must, id: "c", lat: centroid.lat, lng: centroid.lng }),
      ),
    );
    // 6km ≈ 一段跨城车程：最近的已排片区质心还在 6km 外，就是「另一侧」。
    // 实测标定：集美学村离厦门两天质心 9.9km → 不顺路；中山公园 2.5km → 算同片。
    if (nearestCentroid > 6) {
      const days = centroids
        .map((centroid) => centroid.day)
        .sort((a, b) => a - b)
        .join("、");
      return {
        name: must.name,
        code: "OTHER_DIRECTION",
        reason: `在第 ${days} 天已走片区的另一侧（最近的也有 ${nearestCentroid.toFixed(1)} km），专程去会拆散那一天的路线。`,
        fix: "给它一个远足日（增加 1 天），或下次再来。",
      };
    }
  }

  return {
    name: must.name,
    code: "NO_TIME",
    reason: "这趟的天数装不下它：它值得整块时间，硬塞进去只会变成赶场。",
    fix: "增加 1 天，或用它替换行程里某个现有的点。",
  };
}

/** 行程 × 知识库必去清单 → 覆盖与缺口解释。 */
export function explainMustCoverage(plan: { days: Array<{ index: number; stops: Array<{ kind: string; splitPart?: number; place: Place }> }> }, ctx: MustContext): MustCoverage {
  const planned: PlannedSight[] = [];
  for (const day of plan.days) {
    for (const stop of day.stops) {
      if (stop.kind !== "sight" || stop.splitPart === 2) continue;
      planned.push({
        name: stop.place.name,
        day: day.index,
        popularity: stop.place.popularity ?? 3.4,
        place: stop.place,
      });
    }
  }
  const fullCtx: MustContext = { ...ctx, planned };

  const covered: Array<{ name: string; day: number }> = [];
  const missing: MustSkip[] = [];
  const seenMust = new Set<string>();
  for (const must of ctx.musts ?? []) {
    const key = norm(must.name);
    // 知识库里「南普陀」和「南普陀寺」是同一条目的两个别名，会匹配到同一个点：
    // 覆盖列表按归一化名字去重，不然界面会出现重复的 key 和重复的胶囊。
    if (!key || seenMust.has(key)) continue;
    seenMust.add(key);
    const hit = planned.find((entry) => {
      const candidate = norm(entry.name);
      if (!key || !candidate) return false;
      return candidate === key || (key.length >= 2 && (candidate.includes(key) || key.includes(candidate)));
    });
    if (hit) {
      covered.push({ name: must.name, day: hit.day });
    } else {
      missing.push(classifyMustSkip(must, fullCtx));
    }
  }
  return { total: covered.length + missing.length, covered, missing };
}
