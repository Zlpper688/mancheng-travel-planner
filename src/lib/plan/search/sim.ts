import { PACES } from "../../constants";
import { placeDistance, roundToFive } from "../../geo";
import type { PaceId, Place, StyleId } from "../../types";
import { LATEST_START, MAX_GAP_MIN } from "../limits";
import { rhythmOf } from "../rhythm";
import { dwellFor, kindOf, parseOpenWindows } from "../schedule";
import type { TravelMatrix } from "./matrix";

/**
 * 一天模拟器：给一串点位，算出一条真实时间轴。
 *
 * 它存在的理由是**速度**。排程层的 scheduleDay 每排一天都要向高德要 5~7 段路线，
 * 秒级；搜索器一分钟要试上千种组合，必须毫秒级。所以这里只读旅行矩阵、只做算术，
 * 一次不到 0.1 毫秒。
 *
 * 口径不另起一套：路上耗时的人流修正、停留时长、开放时间窗，全部复用
 * schedule.ts 里那几个纯函数。两边唯一的差别是**路线是估的**，不是高德给的——
 * 所以最终行程仍由真 provider 重排一次（engine.ts），估算只用来做
 * 「哪个点放哪天更好」的比较。
 *
 * 这里**不算**的东西（也够用：它们是加性的，对所有候选解影响一致）：
 * 雨天改出发、体力曲线、人流提示、茶歇、把一个景点拆成两段吃午饭。
 * 少了它们，模拟出来的收工时间会略乐观；但所有候选解被同样看待，比较仍然成立。
 */

export interface SimContext {
  hotel: Place;
  matrix: TravelMatrix;
  city: string;
  pace: PaceId;
  styles: StyleId[];
  crowd: number;
  /** 选点给这一天的出门时间提示；不给就按节奏默认。 */
  startMinHint?: number;
  /** 吃一顿饭占多久。默认 60 分钟（与 dwellFor 里 meals 的下限一致）。 */
  mealMin?: number;
}

export interface SimStop {
  place: Place;
  arriveMin: number;
  waitMin: number;
  startMin: number;
  endMin: number;
}

export interface SimDay {
  stops: SimStop[];
  /** 一天在路上的总分钟数（含回住处那一段）。 */
  travelMin: number;
  /** 真正在等的时间：等开门、等饭点。 */
  waitMin: number;
  /** 站与站之间的大空档（超过 MAX_GAP_MIN 的部分，且不是等开门造成的）。 */
  holeMin: number;
  /** waitMin + holeMin——目标函数里那个「空档」代价项。 */
  idleMin: number;
  startMin: number;
  /** 回到住处的时间。 */
  endMin: number;
  /** 当天点位之间的最大直线跨度。 */
  spanKm: number;
  sightCount: number;
  /** 最长的一段「同类连排」。 */
  categoryRun: number;
  /** 当天的类别集合，多样性项用。 */
  categories: string[];
}

const DEFAULT_MEAL_MIN = 60;
const LUNCH_OPEN = 11 * 60 + 30;
const LUNCH_LAST = 12 * 60 + 40;
const DINNER_OPEN = 17 * 60 + 30;
/** 早于这个点逛完就直接回家，不再干等晚饭。 */
const DINNER_MIN = 16 * 60 + 30;
/** 日落点的「等到天色」时间：冬天 17:00 前后天就暗了，到了就先等着。 */
const SUNSET_HOLD = 17 * 60;
/** 从景点走到饭馆再回来，固定扣一点，免得模拟出来的收工时间太乐观。 */
const MEAL_WALK_MIN = 8;

function isMealCategory(place: Place): boolean {
  return place.category === "food" || place.category === "cafe";
}

function startOfDay(order: Place[], ctx: SimContext): number {
  const base = ctx.startMinHint ?? PACES[ctx.pace].startMin;
  // 整天只有日落/夜市型点位：这种日子下午出门本来就是对的。
  const afternoonOnly =
    order.length > 0 &&
    order.every((place) => {
      const profile = rhythmOf(ctx.city, place);
      return profile.sunset || profile.nightStreet;
    });
  return afternoonOnly ? base : Math.min(base, LATEST_START[ctx.pace]);
}

/**
 * 模拟一天。
 *
 * @param order 当天的点位顺序（饭点不在其中，由模拟器按时间轴插进去）
 */
export function simulateDay(order: Place[], ctx: SimContext): SimDay {
  const mealMin = ctx.mealMin ?? DEFAULT_MEAL_MIN;
  const startMin = startOfDay(order, ctx);
  const stops: SimStop[] = [];

  let clock = startMin;
  let cursor = ctx.hotel;
  let travelMin = 0;
  let waitMin = 0;
  let holeMin = 0;
  let lunchDone = false;
  let prevEnd: number | null = null;
  /** 上一段路本身花了多久：算「洞」时要先扣掉它，否则长途会被误判成空等。 */
  let lastLegMin = 0;

  for (const place of order) {
    const kind = kindOf(place);
    const leg = ctx.matrix.leg(cursor, place);
    travelMin += leg.durationMin;
    lastLegMin = leg.durationMin;
    let arrive = roundToFive(clock + leg.durationMin);

    const dwell = Math.max(
      15,
      roundToFive(dwellFor(place, kind, ctx.pace, ctx.styles, ctx.crowd, ctx.city)),
    );

    // 午饭：这一站吃完就过 13:30，或者到得已经够晚，就先吃。
    // 规则与 schedule.ts 的 lunchFix 同源（LUNCH_LIMIT_MIN），只是这里不重排，
    // 只把它当成一个 60 分钟的块。
    if (!lunchDone && kind === "sight") {
      if (arrive >= LUNCH_LAST || arrive + dwell > 13 * 60) {
        const lunchAt = roundToFive(Math.max(arrive, LUNCH_OPEN));
        waitMin += Math.max(0, lunchAt - arrive);
        clock = lunchAt + mealMin + MEAL_WALK_MIN;
        travelMin += MEAL_WALK_MIN;
        lunchDone = true;
        arrive = clock;
        // 饭是从「上一站附近」吃的，再去下一站的那段路已在上面算过；
        // 这里只把时间轴接上，不重复加路。
        lastLegMin = 0;
        prevEnd = clock;
      }
    }

    let wait = 0;
    if (kind === "sight") {
      const windows = parseOpenWindows(place.openHours);
      if (windows.length) {
        const earliest = Math.min(...windows.map((window) => window.start));
        const latest = Math.max(...windows.map((window) => window.end));
        if (arrive < earliest) {
          // 只等到开门前 20 分钟：再早到就是在街上耗时间，那部分算空档。
          wait = roundToFive(Math.max(arrive, earliest - 20) - arrive);
        }
        if (arrive + wait > latest - 20) {
          // 到得太晚，闭馆前看不完：别假装还能待满。
          wait = 0;
        }
      }
    }

    const start = roundToFive(arrive + wait);
    const end = start + dwell;

    if (prevEnd !== null) {
      const gap = start - prevEnd;
      const hole = gap - MAX_GAP_MIN - lastLegMin - wait;
      if (hole > 0) holeMin += hole;
    }

    waitMin += wait;
    stops.push({
      place,
      arriveMin: arrive,
      waitMin: wait,
      startMin: start,
      endMin: end,
    });
    clock = end;
    prevEnd = end;
    cursor = place;
  }

  // 等日落：收尾是海边/山顶的日落点，又到得太早，那段时间就是纯等。
  // 这是「右对齐到日落」型空档的唯一来源，也是最容易被漏掉的一块：
  // 诊断里厦门 319 分钟空等，大半是这么来的。
  const lastPlace = order[order.length - 1];
  if (lastPlace) {
    const profile = rhythmOf(ctx.city, lastPlace);
    if ((profile.sunset || profile.nightStreet) && clock < SUNSET_HOLD) {
      waitMin += SUNSET_HOLD - clock;
      clock = SUNSET_HOLD;
    }
  }

  // 晚饭：在外面待到了晚饭点才吃，否则直接回家。
  // 一开始我让每天都吃晚饭（跟真实排程的 insertMeals 一致），结果模拟出来的
  // 「空档」里有一大半是「15 点逛完、干等到 17:30 吃饭」——那是模拟出来的假空档，
  // 不是行程的问题。搜索器为了消掉它，把 40 公里外的点都塞进来凑时间。
  // 真人怎么做就怎么算：15:00 逛完就回家了，那天的问题叫「早收工」，
  // 由目标函数的早收工项去管，不该记成空档。
  if (clock >= DINNER_MIN) {
    const dinnerAt = roundToFive(Math.max(clock, DINNER_OPEN));
    waitMin += Math.max(0, dinnerAt - clock);
    clock = dinnerAt + mealMin + MEAL_WALK_MIN;
    travelMin += MEAL_WALK_MIN;
  }

  const back = ctx.matrix.leg(cursor, ctx.hotel);
  travelMin += back.durationMin;
  const endMin = clock + back.durationMin;

  let spanKm = 0;
  for (let i = 0; i < order.length; i += 1) {
    for (let j = i + 1; j < order.length; j += 1) {
      spanKm = Math.max(spanKm, placeDistance(order[i], order[j]));
    }
  }

  let run = 0;
  let bestRun = 0;
  let prevCategory: string | null = null;
  const categories = new Set<string>();
  let sightCount = 0;
  for (const place of order) {
    if (!isMealCategory(place)) sightCount += 1;
    categories.add(place.category);
    if (place.category === prevCategory) {
      run += 1;
    } else {
      run = 1;
      prevCategory = place.category;
    }
    bestRun = Math.max(bestRun, run);
  }

  return {
    stops,
    travelMin,
    waitMin,
    holeMin,
    idleMin: waitMin + holeMin,
    startMin,
    endMin,
    spanKm,
    sightCount,
    categoryRun: bestRun,
    categories: [...categories].sort(),
  };
}
