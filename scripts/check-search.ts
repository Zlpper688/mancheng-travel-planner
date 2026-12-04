/**
 * 搜索器回归（npx tsx scripts/check-search.ts）。
 *
 * 复诊 F 的承诺是「换算法结构」，不是「调权重」：
 * 空档、绕路、跨天重复要变成目标函数里的代价项，而不是事后补丁。
 * 这个脚本守的就是这件事有没有真的成立：
 *
 *   1. 旅行矩阵不联网、确定、对称、不重复计算；
 *   2. 一天模拟器排出的时间轴自洽（单调、不重叠、加点只会更晚）；
 *   3. 目标函数认得出空档、晚归、同类连排——代价项真的在扣分；
 *   4. ALNS 不丢点、不动冻结日、不把钉住的点换天、同输入同结果；
 *   5. 一个明显糟糕的初始分配，搜完之后**确实更顺**（这是换结构的意义）。
 *
 * 纯函数、不联网，所以进 npm run verify。
 */
import { readFileSync } from "node:fs";
import { NEUTRAL_PREFS } from "../src/lib/plan/prefs";
import { DEFAULT_PARAMS } from "../src/lib/plan/params";
import { createMatrix, matrixProvider } from "../src/lib/plan/search/matrix";
import { simulateDay, type SimContext } from "../src/lib/plan/search/sim";
import { scoreDay, weightsFor, type ScoreContext } from "../src/lib/plan/search/objective";
import { searchDays } from "../src/lib/plan/search/alns";
import type { Place } from "../src/lib/types";

let failed = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  }
}

function place(
  id: string,
  name: string,
  lng: number,
  lat: number,
  extra: Partial<Place> = {},
): Place {
  return { id, name, category: "attraction", lng, lat, source: "demo", ...extra };
}

const HOTEL = place("hotel", "住处", 121.47, 31.23, { category: "hotel" });

/** 近处一片（离住处 0.3–0.9km）。 */
const NEAR = [
  place("a1", "近1", 121.473, 31.231),
  place("a2", "近2", 121.475, 31.229),
  place("a3", "近3", 121.468, 31.234),
  place("a4", "近4", 121.471, 31.226),
  place("a5", "近5", 121.477, 31.233),
];
/** 远处一片（离住处 14–16km）。 */
const FAR = [
  place("b1", "远1", 121.61, 31.23),
  place("b2", "远2", 121.615, 31.232),
  place("b3", "远3", 121.605, 31.228),
  place("b4", "远4", 121.612, 31.226),
  place("b5", "远5", 121.618, 31.234),
];

const TRANSPORT = "auto" as const;
const STYLES = ["classic"] as const;

function simCtx(): SimContext {
  return {
    hotel: HOTEL,
    matrix: createMatrix({
      city: "上海",
      transport: TRANSPORT,
      styles: [...STYLES],
    }),
    city: "上海",
    pace: "balanced",
    styles: [...STYLES],
    crowd: 1,
  };
}

const SCORE_CTX: ScoreContext = {
  weights: weightsFor({
    pace: "balanced",
    prefs: NEUTRAL_PREFS,
    capacityShift: 0,
    family: false,
  }),
  band: [3, 5],
  maxDaySpanKm: DEFAULT_PARAMS.maxDaySpanKm,
  maxDayTravelMin: DEFAULT_PARAMS.maxDayTravelMin,
  targetEndMin: 20 * 60 + 30,
};

// ---------------------------------------------------------------- 矩阵
console.log("1) 旅行矩阵");
{
  const m = createMatrix({ city: "上海", transport: TRANSPORT, styles: [...STYLES] });
  const first = m.leg(HOTEL, NEAR[0]);
  const sizeAfterFirst = m.size();
  const again = m.leg(HOTEL, NEAR[0]);
  ok("同一对点查两次结果一致", JSON.stringify(first) === JSON.stringify(again));
  ok("查第二次不再新增缓存", m.size() === sizeAfterFirst, `size=${m.size()}`);

  const forward = m.leg(NEAR[1], FAR[2]);
  const backward = m.leg(FAR[2], NEAR[1]);
  ok(
    "a→b 与 b→a 一致（估算只跟距离有关）",
    forward.durationMin === backward.durationMin &&
      forward.distanceKm === backward.distanceKm,
  );
  ok("近处两点判定为步行", m.leg(NEAR[0], NEAR[1]).mode === "walk", m.leg(NEAR[0], NEAR[1]).mode);
  ok("十几公里外不会判定为步行", m.leg(HOTEL, FAR[0]).mode !== "walk", m.leg(HOTEL, FAR[0]).mode);
  ok("路上时间随距离变长", m.leg(HOTEL, FAR[0]).durationMin > m.leg(HOTEL, NEAR[0]).durationMin);

  const provider = matrixProvider(m);
  ok("矩阵 provider 标记为估算", provider.sourceNote.includes("估算"));
}

// ---------------------------------------------------------------- 模拟器
console.log("2) 一天模拟器");
{
  const ctx = simCtx();
  const day = simulateDay([...NEAR.slice(0, 3)], ctx);
  ok("排了三个点就有三条记录", day.stops.length === 3);
  ok("时间轴单调", day.stops.every((stop, i) => (i ? stop.startMin >= day.stops[i - 1].endMin : true)));
  ok("每站结束晚于开始", day.stops.every((stop) => stop.endMin > stop.startMin));
  ok("路上时间大于零", day.travelMin > 0);
  ok("收工晚于出门", day.endMin > day.startMin);
  ok(
    "收工不早于「最后一站 + 回程」",
    day.endMin >=
      day.stops[2].endMin + ctx.matrix.leg(day.stops[2].place, HOTEL).durationMin,
    `${day.endMin}`,
  );
  // 晚饭只在「逛到饭点」时才吃。一开始我让每天都吃，结果 15:00 逛完的行程
  // 被模拟成「干等到 17:30 再吃再回家」，凭空造出两小时空档，搜索器为了消掉它
  // 把 40 公里外的点都塞了进来。真人 15:00 逛完就回家了。
  ok("下午三点就逛完的日子不吃晚饭（直接回家）", day.endMin < 17 * 60);

  const longer = simulateDay([...NEAR.slice(0, 4)], ctx);
  ok("多排一个点只会更晚收工", longer.endMin >= day.endMin);

  const run = simulateDay([NEAR[0], NEAR[1], NEAR[2]], ctx);
  ok("三个同类连排能被数出来", run.categoryRun === 3, `实际 ${run.categoryRun}`);

  // 等开门：把一个点的开放时间挪到 14:00，出发 08:30 到得太早。
  // 逛到饭点才吃：下午四点才开门的点，逛完必然过了 16:30。
  const dusk = place("dusk", "傍晚才开", 121.473, 31.231, { openHours: "15:30-18:00" });
  const duskDay = simulateDay([dusk], ctx);
  ok("逛到饭点就吃晚饭（收工 19 点后）", duskDay.endMin >= 18 * 60 + 30, `${duskDay.endMin}`);

  const late = place("late", "下午才开", 121.473, 31.231, { openHours: "14:00-18:00" });
  const waiting = simulateDay([late], ctx);
  ok("等开门被记成等待而不是游玩", waiting.waitMin > 30, `wait=${waiting.waitMin}`);
  ok("空档 = 等待 + 大洞", waiting.idleMin === waiting.waitMin + waiting.holeMin);
}

// ---------------------------------------------------------------- 目标函数
console.log("3) 目标函数");
{
  const ctx = simCtx();
  const normal = simulateDay([...NEAR.slice(0, 3)], ctx);
  const base = scoreDay(normal, 30, SCORE_CTX);
  ok("同样的点位价值，空档多的那天分更低", scoreDay({ ...normal, idleMin: normal.idleMin + 120 }, 30, SCORE_CTX) < base);
  // 早收工封顶之后，拿「早到离谱」跟「早一点」比是比不出来的（两边都在封顶里）。
  // 要在封顶线以下比：目标线 vs 目标线前一小时。
  const onTime = { ...normal, endMin: SCORE_CTX.targetEndMin };
  ok(
    "早收工扣分",
    scoreDay({ ...onTime, endMin: SCORE_CTX.targetEndMin - 60 }, 30, SCORE_CTX) <
      scoreDay(onTime, 30, SCORE_CTX),
  );
  ok(
    "早收工扣分有封顶（早 5 小时不比早 4 小时更差）",
    Math.abs(
      scoreDay({ ...onTime, endMin: SCORE_CTX.targetEndMin - 300 }, 30, SCORE_CTX) -
        scoreDay({ ...onTime, endMin: SCORE_CTX.targetEndMin - 240 }, 30, SCORE_CTX),
    ) < 1e-6,
  );
  ok("晚归扣分更狠", scoreDay({ ...normal, endMin: 23 * 60 }, 30, SCORE_CTX) < scoreDay({ ...normal, endMin: 15 * 60 }, 30, SCORE_CTX));
  ok("同类连排扣分", scoreDay({ ...normal, categoryRun: 4 }, 30, SCORE_CTX) < base);
  // 这条要单独量：只用 1 个点本来就会早收工，早收工那项会打折，
  // 两项混在一起看不出「点数惩罚」本身在不在。所以把收工时间固定在目标线上再比。
  const onTarget = { ...normal, endMin: SCORE_CTX.targetEndMin };
  ok(
    "点数出区间扣分",
    scoreDay({ ...onTarget, sightCount: 1 }, 30, SCORE_CTX) < scoreDay(onTarget, 30, SCORE_CTX),
  );
  ok("类别多加分", scoreDay({ ...normal, categories: ["attraction"] }, 30, SCORE_CTX) < scoreDay({ ...normal, categories: ["attraction", "park", "street"] }, 30, SCORE_CTX));

  const packed = weightsFor({ pace: "packed", prefs: NEUTRAL_PREFS, capacityShift: 0, family: false });
  const chill = weightsFor({ pace: "chill", prefs: NEUTRAL_PREFS, capacityShift: 0, family: false });
  ok("充实档最不能忍早收工", packed.earlyEndPerMin > chill.earlyEndPerMin);
  const easy = weightsFor({ pace: "balanced", prefs: NEUTRAL_PREFS, capacityShift: -1, family: false });
  ok("轻松版更怕绕路", easy.travelPerHour > weightsFor({ pace: "balanced", prefs: NEUTRAL_PREFS, capacityShift: 0, family: false }).travelPerHour);
}

// ---------------------------------------------------------------- ALNS
console.log("4) ALNS");
{
  const ctx = simCtx();
  const value = () => 10;
  // 一条明显糟糕的分配：每天在两片之间来回横跳。
  const zigzag = [
    [NEAR[0], FAR[0], NEAR[1], FAR[1]],
    [NEAR[2], FAR[2], NEAR[3], FAR[3]],
    [NEAR[4], FAR[4]],
  ];
  const simCtxs = [ctx, ctx, ctx];
  const result = searchDays(zigzag.map((d) => d.slice()), value, simCtxs, SCORE_CTX, {
    band: [3, 5],
    iterations: 200,
    seed: 7,
  });

  const inputIds = zigzag.flat().map((p) => p.id).sort();
  const outputIds = result.days.flat().map((p) => p.id).sort();
  ok("一个点都没丢", JSON.stringify(inputIds) === JSON.stringify(outputIds));
  ok("分数确实提高了", result.report.scoreAfter > result.report.scoreBefore);
  ok(
    "路上时间没有变多",
    result.report.travelAfter <= result.report.travelBefore + 1e-9,
    `${result.report.travelBefore} → ${result.report.travelAfter}`,
  );
  ok(
    "报告里的空档与重算一致",
    (() => {
      const idle = result.days.reduce(
        (sum, order, i) => sum + simulateDay(order, simCtxs[i]).idleMin,
        0,
      );
      return Math.abs(idle - result.report.idleAfter) < 1e-6;
    })(),
  );

  const again = searchDays(zigzag.map((d) => d.slice()), value, simCtxs, SCORE_CTX, {
    band: [3, 5],
    iterations: 200,
    seed: 7,
  });
  ok(
    "同输入同结果",
    JSON.stringify(again.days.map((d) => d.map((p) => p.id))) ===
      JSON.stringify(result.days.map((d) => d.map((p) => p.id))),
  );

  // 冻结第 1 天（0 基 0）：它一个点都不许动。
  const frozenResult = searchDays(zigzag.map((d) => d.slice()), value, simCtxs, SCORE_CTX, {
    band: [3, 5],
    iterations: 120,
    seed: 11,
    frozen: [true, false, false],
  });
  ok(
    "冻结的那天一个点都没动",
    JSON.stringify(frozenResult.days[0].map((p) => p.id)) === JSON.stringify(zigzag[0].map((p) => p.id)),
  );

  // 钉住：a1 必须留在第 2 天（0 基 1）。
  const pinnedResult = searchDays(zigzag.map((d) => d.slice()), value, simCtxs, SCORE_CTX, {
    band: [3, 5],
    iterations: 120,
    seed: 13,
    pinned: new Map([[NEAR[1].id, 2]]),
  });
  ok(
    "钉住的点留在指定那天",
    pinnedResult.days[2].some((p) => p.id === NEAR[1].id),
  );

  // 补点：池子里给两个新点，应该被补进来（点数还没到上限）。
  const fresh = [
    place("c1", "新1", 121.474, 31.232),
    place("c2", "新2", 121.476, 31.228),
  ];
  const addedResult = searchDays(zigzag.map((d) => d.slice()), value, simCtxs, SCORE_CTX, {
    band: [3, 5],
    iterations: 120,
    seed: 17,
    pool: fresh,
    maxAdditions: 2,
  });
  ok("池子里的点会被补进行程", addedResult.report.added > 0, `added=${addedResult.report.added}`);
}

// ---------------------------------------------------------------- 分片
console.log("5) 分片比横跳更省");
{
  const ctx = simCtx();
  const split = simulateDay([NEAR[0], NEAR[1], NEAR[2], NEAR[3]], ctx);
  const mixed = simulateDay([NEAR[0], FAR[0], NEAR[1], FAR[1]], ctx);
  ok("两片各排一天比一天横跳省路", split.travelMin < mixed.travelMin, `${split.travelMin} vs ${mixed.travelMin}`);
  ok("两片各排一天跨度更小", split.spanKm < mixed.spanKm);
}

// ---------------------------------------------------------------- 接线
// 最后一段守的是「有没有真的接上」：搜索器写得再好，engine 里没调用等于没有。
// 这类接线没法用行为测出来（跑一遍 planTrip 要联网），所以直接读源码断言。
console.log("6) 接进了引擎");
{
  const engine = readFileSync("src/lib/plan/engine.ts", "utf8");
  ok("planTrip 里调用了搜索器", engine.includes("maybeSearchDays({"));
  ok(
    "攻略导入 / 区域环线不参与搜索",
    engine.includes("enabled: !fixedPlaces?.length && !isRegion"),
  );
  ok(
    "搜索器失败时退回选点层原样（不连累整条请求）",
    /try \{\s*searchNote = await maybeSearchDays/.test(engine),
  );
  ok(
    "搜索器改了什么会写进 dataNotes（不静默改）",
    engine.includes("meta.dataNotes = [...meta.dataNotes, searchNote]"),
  );
  ok(
    "攻略日 / 远足日 / 上岛日被冻结",
    engine.includes("seed.fixed || seed.far || seed.places.some((p) => p.island)"),
  );
  ok('留了关闭开关（MC_SEARCH=0）', engine.includes('process.env.MC_SEARCH === "0"'));

  const alns = readFileSync("src/lib/plan/search/alns.ts", "utf8");
  ok(
    "报告的是实际跑了几轮（安全阀提前收手时不撒谎）",
    alns.includes("iterations: steps"),
  );

  const index = readFileSync("src/lib/plan/search/index.ts", "utf8");
  ok("点位换天后重算「一带」和主题", index.includes("describeTheme(places, request.seed"));
  ok("「某天少排一个」的约束会传进目标函数", index.includes("bandOf"));
}

if (failed) {
  console.error(`\n${failed} 条断言失败`);
  process.exit(1);
}
console.log("\n全部通过");
