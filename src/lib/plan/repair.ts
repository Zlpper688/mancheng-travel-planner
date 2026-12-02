import { placeDistance } from "../geo";
import type { DayPlan, FixedPlace, PlanResult, StopPlan } from "../types";
import { findCrossDayRepeats, type AuditIssue } from "./audit";
import { isSameStop } from "./same-place";

/**
 * 「按这个改」——把诊断页的一条问题，翻译成一个能立刻执行、且**只动那一天**的动作。
 *
 * 设计立场：
 * 1. 不猜。有确定改法才给按钮（换掉某个点 / 少排一个 / 换一家晚饭），
 *    没确定改法的写清楚为什么不动，并给一个手动去处。诊断页原来的毛病是
 *    「列出问题，然后让你自己想」；反过来乱改一通同样是骗人。
 * 2. 只动一天。执行时不靠「重排整趟再祈祷」，而是把**其它天的点位钉成固定日**
 *    传给引擎（见 pinOtherDays）——引擎是确定性的（同一输入 → 同一份行程），
 *    所以其它天重新排出来的时间轴与原来一致，只有目标天会变。
 * 3. 不改用户点名的东西。必去点（tags 里有 must）、当天主景（heroPlaceId）
 *    永远不进 exclude——「我就要去这个」比「这条规则更好看」优先。
 *
 * 这个文件是纯函数：不碰网络、不碰 React，所以能直接进回归脚本。
 */

export interface RepairPlan {
  /** 要动的是第几天；0 表示这条不对应具体某天。 */
  day: number;
  /** 按钮文案。manual 时为空串（没有按钮）。 */
  label: string;
  /** 牺牲什么、得到什么。有 manual 时就是「为什么不动」。 */
  tradeoff: string;
  /** 要从候选池里剔掉的点位 id（换掉 / 删掉）。 */
  exclude: string[];
  /** 要钉在指定天的点位（跨天重复时保留一次用）。 */
  lock: FixedPlace[];
  /** 当天少排几个点。 */
  slim: number;
  /**
   * 允许重排的天；默认只有 `day`。挪点这类改法要放开两天：
   * 撤点的那天必须也放开，否则点位被钉在原处，挪不过来。
   */
  freeDays?: number[];
  /** 没有安全自动改法时的去向：去逐日页手动改，还是去图鉴自己挑一个。 */
  goto?: "workspace" | "catalog";
  /** 有值 = 这条修不了，别给按钮。 */
  manual?: string;
}

/** 距离超过这个数才算「离群」：2.5 km 以内是同一片区的正常走动，换掉属于瞎折腾。 */
const OUTLIER_KM = 2.5;

function sightsOf(day: DayPlan): StopPlan[] {
  return day.stops.filter((stop) => stop.kind === "sight" && stop.splitPart !== 2);
}

/** 用户点名的点：图鉴勾选的必去、以及手动锁定的点。 */
function isUserPoint(stop: StopPlan): boolean {
  return stop.place.tags?.includes("must") === true;
}

/** 这个点能不能被换掉：必去点与当天主景不动。 */
function canDrop(day: DayPlan, stop: StopPlan): boolean {
  if (isUserPoint(stop)) return false;
  if (day.heroPlaceId && stop.place.id === day.heroPlaceId) return false;
  return true;
}

function manualOf(
  issue: AuditIssue,
  text: string,
  goto?: RepairPlan["goto"],
): RepairPlan {
  return {
    day: issue.day ?? 0,
    label: "",
    tradeoff: text,
    exclude: [],
    lock: [],
    slim: 0,
    manual: text,
    goto,
  };
}

function fixOf(
  issue: AuditIssue,
  day: DayPlan,
  label: string,
  tradeoff: string,
  patch: Partial<Pick<RepairPlan, "exclude" | "lock" | "slim" | "freeDays">>,
): RepairPlan {
  return {
    day: day.index,
    label,
    tradeoff,
    exclude: patch.exclude ?? [],
    lock: patch.lock ?? [],
    slim: patch.slim ?? 0,
    freeDays: patch.freeDays,
  };
}

/** 天与天之间挪点，最远接受多少公里：再远就变成「为了凑数多坐一小时车」。 */
const MOVE_MAX_KM = 6;

/**
 * 「这天太少」的唯一真解：从别的天挪一个过来。
 *
 * 为什么不能靠补位或放宽阈值：实测（2026-12-01，厦门 D3 收工 15:11）
 * 把补位半径从 5.4 km 放宽到 9.6 km，厦门/北京/成都三城**一个点都没多补上**——
 * 没补上不是因为够不着，而是附近确实没有可用的了。同一天里堆得多的那天，
 * 反而有富余。所以「缺点」这类问题只能跨天挪，不能指望就近长出一个来。
 *
 * 挑选规则（全部可解释，不猜）：
 *   1. 只从「比这天多 2 个点以上」的天里挑，保证撤点那天不会因此变空；
 *   2. 挑离这天最近的那个，且 6 km 内——太远就成了纯坐车；
 *   3. 必去点、当天主景不动（用户点名的东西不能拿去填别人的空）。
 */
function donorFor(
  plan: PlanResult,
  target: DayPlan,
): { day: DayPlan; stop: StopPlan; km: number } | null {
  const mine = sightsOf(target);
  const anchor = mine[0]?.place ?? null;
  let best: { day: DayPlan; stop: StopPlan; km: number } | null = null;
  for (const other of plan.days) {
    if (other.index === target.index) continue;
    const theirs = sightsOf(other);
    // 至少要比目标天多 2 个：挪走一个之后仍然比目标天多，才算真的富余。
    if (theirs.length < mine.length + 2 || theirs.length < 3) continue;
    for (const stop of theirs) {
      if (!canDrop(other, stop)) continue;
      // 目标天没有点时按「离住处」算不合适，直接跳过多余判断。
      const km = anchor ? placeDistance(stop.place, anchor) : 0;
      if (anchor && km > MOVE_MAX_KM) continue;
      if (!best || km < best.km) best = { day: other, stop, km };
    }
  }
  return best;
}

/** 「太少」类的共用改法：挪一个过来；没有富余天就照实说。 */
function moveOneIn(issue: AuditIssue, plan: PlanResult, day: DayPlan, why: string): RepairPlan {
  const donor = donorFor(plan, day);
  if (!donor) {
    return manualOf(
      issue,
      `${why} 想补一个点，但别的天也没有富余——每座城市可用的点位有限，引擎已经把能排的都排了。要更多内容，去图鉴自己挑一个加进来。`,
      "catalog",
    );
  }
  return fixOf(
    issue,
    day,
    `从第 ${donor.day.index} 天挪「${donor.stop.place.name}」过来`,
    `${why} 第 ${donor.day.index} 天有 ${sightsOf(donor.day).length} 个点，
     这处离第 ${day.index} 天最近（${donor.km.toFixed(1)} km）。挪过来两天都更均衡；
     代价是第 ${donor.day.index} 天会少一个点、顺序重排。`.replace(/\s+/g, " "),
    {
      lock: [
        ...sightsOf(day).map((stop) => ({ place: stop.place, day: day.index })),
        { place: donor.stop.place, day: day.index },
      ],
      freeDays: [day.index, donor.day.index],
    },
  );
}

/**
 * 当天最「离群」的可换点：到同一天其它点的平均距离最大的那个。
 * 跨度大、路上太久、单段太长这三条问题，成因几乎都是同一件事——
 * 某一天里混进了一个离群的片区，所以三种问题共用一个判定。
 */
function outlier(day: DayPlan): { stop: StopPlan; avgKm: number } | null {
  const pool = sightsOf(day).filter((stop) => canDrop(day, stop));
  if (pool.length < 2) return null;
  let best: { stop: StopPlan; avgKm: number } | null = null;
  for (const stop of pool) {
    const others = pool.filter((item) => item !== stop);
    const avgKm =
      others.reduce((sum, item) => sum + placeDistance(stop.place, item.place), 0) /
      others.length;
    if (!best || avgKm > best.avgKm) best = { stop, avgKm };
  }
  return best && best.avgKm >= OUTLIER_KM ? best : null;
}

/** 同一天里被排了两遍的那一处（返回后一次）。 */
function duplicateSight(day: DayPlan): StopPlan | null {
  const kept: StopPlan[] = [];
  for (const stop of sightsOf(day)) {
    if (kept.some((other) => isSameStop(other.place, stop.place))) return stop;
    kept.push(stop);
  }
  return null;
}

/** 从 `排了 4 个景点，packed 节奏通常 3–5 个` 里读出数量与上下限。 */
function sightCountOf(detail: string): { count: number; hi: number } | null {
  const count = /排了\s*(\d+)\s*个/.exec(detail);
  const band = /(\d+)\s*[–—~-]\s*(\d+)\s*个/.exec(detail);
  if (!count || !band) return null;
  const value = Number(count[1]);
  const hi = Number(band[2]);
  if (!Number.isFinite(value) || !Number.isFinite(hi)) return null;
  return { count: value, hi };
}

export function proposeRepair(issue: AuditIssue, plan: PlanResult): RepairPlan {
  const day =
    typeof issue.day === "number"
      ? plan.days.find((item) => item.index === issue.day)
      : undefined;

  switch (issue.code) {
    case "DUPLICATE_PLACE": {
      if (!day) break;
      const dup = duplicateSight(day);
      if (!dup) break;
      return fixOf(
        issue,
        day,
        `删掉重复的「${dup.place.name}」`,
        `同一处在第 ${day.index} 天排了两遍（发现结果里同名或同址的两条记录）。删掉后一次，省下的时间回到当天。`,
        { exclude: [dup.place.id] },
      );
    }

    case "CROSS_DAY_REPEAT": {
      // 保留第一次去的那天，换掉后面那次。别解析 detail 文本：那里只有名字，
      // 而名字在不同数据源里带后缀（「厦门大学」vs「厦门大学（思明校区）」）。
      const repeats = findCrossDayRepeats(plan.days);
      const hit =
        repeats.find((item) => item.days.includes(issue.day ?? -1)) ?? repeats[0];
      if (!hit || hit.days.length < 2) break;
      const target = hit.days[hit.days.length - 1];
      const targetDay = plan.days.find((item) => item.index === target);
      if (!targetDay) break;
      const stop = sightsOf(targetDay).find((item) => item.place.name === hit.name);
      if (!stop || !canDrop(targetDay, stop)) break;
      return fixOf(
        issue,
        targetDay,
        `第 ${target} 天换掉「${stop.place.name}」`,
        `这处在第 ${hit.days.join("、")} 天都去了。保留第 ${hit.days[0]} 天那次，把第 ${target} 天这次换掉，让那天去另一片。`,
        { exclude: [stop.place.id] },
      );
    }

    case "DAY_SPAN_WIDE":
    case "DAY_TRAVEL_LONG": {
      if (!day) break;
      const out = outlier(day);
      if (!out) break;
      return fixOf(
        issue,
        day,
        `换掉「${out.stop.place.name}」`,
        `它是第 ${day.index} 天里离其它点最远的一个（平均 ${out.avgKm.toFixed(1)} km），
         跨度大、在路上久都是它拉出来的。换掉它，当天回到一片区域内；代价是少一个点。`.replace(/\s+/g, " "),
        { exclude: [out.stop.place.id] },
      );
    }

    case "LEG_TOO_LONG": {
      if (!day) break;
      const leg = [...day.legs].sort((a, b) => b.durationMin - a.durationMin)[0];
      if (!leg) break;
      // 终点是酒店时，问题出在最后一个点太远；否则换掉终点那个点。
      const toStop = sightsOf(day).find((stop) => stop.place.name === leg.toName);
      const fromStop = sightsOf(day).find((stop) => stop.place.name === leg.fromName);
      const stop = toStop && canDrop(day, toStop) ? toStop : fromStop && canDrop(day, fromStop) ? fromStop : null;
      if (!stop) break;
      return fixOf(
        issue,
        day,
        `换掉「${stop.place.name}」`,
        `${leg.fromName} → ${leg.toName} 要走 ${leg.durationMin} 分钟。换掉「${stop.place.name}」，这一段路会消失；代价是少一个点。`,
        { exclude: [stop.place.id] },
      );
    }

    case "LUNCH_LATE": {
      if (!day) break;
      const lunch = day.stops.find((stop) => stop.slot === "lunch");
      if (!lunch) break;
      // 午饭被挤晚，是它前面排了太多东西。换掉午饭前最后一个可换的点。
      const before = sightsOf(day)
        .filter((stop) => stop.endMin <= lunch.startMin && canDrop(day, stop))
        .sort((a, b) => b.endMin - a.endMin);
      const victim = before[0];
      if (!victim) break;
      return fixOf(
        issue,
        day,
        `换掉上午最后一个「${victim.place.name}」`,
        `午饭被挤到 ${String(Math.floor(lunch.startMin / 60)).padStart(2, "0")}:${String(lunch.startMin % 60).padStart(2, "0")}。换掉午饭前那个点，午饭能回到 13:00 前；代价是上午少逛一处。`,
        { exclude: [victim.place.id] },
      );
    }

    case "MEAL_SAME_PLACE": {
      if (!day) break;
      const dinner = day.stops.find((stop) => stop.slot === "dinner");
      if (!dinner) break;
      return fixOf(
        issue,
        day,
        "换一家晚饭",
        `午饭和晚饭是同一家。把晚饭那家从候选里剔掉，引擎会在当天点位附近另选一家；代价是可能多走几步路。`,
        { exclude: [dinner.place.id] },
      );
    }

    case "SIGHT_COUNT": {
      if (!day) break;
      const info = sightCountOf(issue.detail);
      if (!info || info.count <= info.hi) {
        return moveOneIn(
          issue,
          plan,
          day,
          `这天排了 ${info?.count ?? sightsOf(day).length} 个景点，比参考带少。`,
        );
      }
      const over = info.count - info.hi;
      return fixOf(
        issue,
        day,
        `少排 ${over} 个点`,
        `第 ${day.index} 天排了 ${info.count} 个景点，比这档节奏的上限多 ${over} 个。少排 ${over} 个，时间回到吃饭和路上；没有被点名的那几处会留下。`,
        { slim: over },
      );
    }

    case "SAME_CATEGORY_RUN":
      // 这一类**故意不给按钮**。实测反例（2026-12-01，大理 D1）：
      // 连着三个 temple，把「大理古城基督教堂」排除后，引擎从同一片区补进
      // 「大理天主教堂」——还是三个 temple，问题一条没少。
      // 原因是排除只能表达「不要这一个」，表达不了「换一个别的类型」；
      // 而这类片区本来就只有寺庙可选，换谁都一样。给按钮等于骗人。
      return manualOf(
        issue,
        `连着同类通常是这片地方本来就只有这一类可选：把其中一个换掉，引擎多半从同一片区再补一个同类的回来，等于没改。要改就换个类型——去图鉴挑一处不同类别的加进来，或在逐日页把中间那个换成别的。`,
        "catalog",
      );

    case "DAY_END_LATE": {
      if (!day) break;
      const last = [...sightsOf(day)]
        .sort((a, b) => b.endMin - a.endMin)
        .find((stop) => canDrop(day, stop));
      if (!last) break;
      return fixOf(
        issue,
        day,
        `砍掉当天最后一个「${last.place.name}」`,
        `收工太晚通常是队尾那个点拖的。砍掉它，当天能提前约 ${last.dwellMin} 分钟回住处；代价是少一个点。`,
        { exclude: [last.place.id], slim: 1 },
      );
    }

    case "DAY_END_EARLY": {
      if (!day) break;
      return moveOneIn(
        issue,
        plan,
        day,
        `这天收工早（${day.endMin ? `${String(Math.floor(day.endMin / 60)).padStart(2, "0")}:${String(day.endMin % 60).padStart(2, "0")}` : ""} 就回），下午后半段空着。`,
      );
    }

    case "DAY_BIG_GAP": {
      if (!day) break;
      // 空档填不上是「这一天里点与点之间没东西填」，不是缺一天的量；
      // 挪点能把下午的尾巴接上，比干等强，所以也走同一条路。
      return moveOneIn(issue, plan, day, `这天中间空了一段。`);
    }

    case "NO_LUNCH":
    case "NO_DINNER":
      return manualOf(
        issue,
        `吃饭是排程层按时间轴插的，不是选点能改的。去逐日页把这一段的点挪一挪，或换个节奏重排一次，饭点会重新落位。`,
        "workspace",
      );

    case "DAY_START_LATE":
      return manualOf(
        issue,
        `出发时间由当天第一个点的开门时间与路程决定，自动换点很可能把主景换掉，风险大于收益。想早出门：把节奏调成「紧凑」，或在逐日页把第一个点换成近处的。`,
        "workspace",
      );

    case "STOP_OVERLAP":
    case "STOP_INVERTED":
      return manualOf(
        issue,
        `这是排程算错了（两站时间撞在一起 / 时间倒挂），不是你排的错。重排一次或换个版本会重算；如果反复出现，把这个编码记下来发我。`,
        "workspace",
      );

    default:
      break;
  }

  return manualOf(
    issue,
    `这条暂时没有安全的自动改法：改法不止一种（换点、挪天数、放慢节奏），自动挑一个容易越改越差。去逐日页手动改更靠谱。`,
    "workspace",
  );
}

/**
 * 把「其它天」的点位钉成固定日，只给目标天留出重排空间。
 *
 * 为什么这样能真的只动一天：引擎是确定性的——同一份输入永远排出一份行程。
 * 其它天一旦从「算法选点」变成「照单走」，它们就不再参与锚点分片、
 * 跨天去重和容量分配，重排后点位与顺序与原来一致，只有目标天会变。
 *
 * 已经是攻略日的天不叠加：那天的顺序由用户给，再钉一遍只会把顺序打乱。
 */
export function pinOtherDays(
  plan: PlanResult,
  free: number | number[],
  existing: FixedPlace[] = [],
): FixedPlace[] {
  const freeDays = new Set(Array.isArray(free) ? free : [free]);
  const pinnedDays = new Set(existing.map((item) => Math.round(item.day)));
  const out: FixedPlace[] = [];
  for (const item of plan.days) {
    if (freeDays.has(item.index)) continue;
    if (pinnedDays.has(item.index)) continue;
    for (const stop of item.stops) {
      // 只钉景点：饭点、咖啡由排程层按时间轴插，钉进去会被当成「一顿饭当景点逛」。
      if (stop.kind !== "sight") continue;
      if (stop.splitPart === 2) continue;
      out.push({ place: stop.place, day: item.index });
    }
  }
  return out;
}

/** 一天的「点位签名」：用来验证修复到底动了哪几天。 */
export function daySignatures(plan: PlanResult): Record<number, string> {
  const out: Record<number, string> = {};
  for (const day of plan.days) {
    out[day.index] = sightsOf(day)
      .map((stop) => stop.place.id)
      .join(">");
  }
  return out;
}

/** 对比两次签名，列出真正变化的天。 */
export function changedDays(
  before: Record<number, string>,
  after: Record<number, string>,
): number[] {
  const days = new Set<number>([
    ...Object.keys(before).map(Number),
    ...Object.keys(after).map(Number),
  ]);
  return [...days]
    .filter((day) => before[day] !== after[day])
    .sort((a, b) => a - b);
}
