/**
 * 「按这个改」回归（npx tsx scripts/check-repair.ts）。
 *
 * 诊断页原来只报告不动手（复诊：列出「第 1 天空 125 分钟」却不改）。
 * 现在每条问题配一个动作，承诺是**只动受影响那天**。这个脚本守三件事：
 *   1. audit 里出现的每一个 code，都有明确处置（能修给按钮，修不动给实话），
 *      不允许「新加一种问题，诊断页悄悄不认」；
 *   2. 用户点名的点（tags 含 must）与当天主景，任何改法都不会把它们排除；
 *   3. 钉住其它天的那份固定列表，不掺目标天、不和已有攻略日打架。
 *
 * 纯函数、不联网，所以进 npm run verify。
 */
import { proposeRepair, pinOtherDays, daySignatures, changedDays } from "../src/lib/plan/repair";
import { readFileSync } from "node:fs";
import type { DayPlan, Place, PlanResult, StopPlan } from "../src/lib/types";

let failed = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  }
}

function place(
  name: string,
  lat: number,
  lng: number,
  extra: Partial<Place> = {},
): Place {
  return {
    id: `p-${name}`,
    name,
    category: "attraction",
    lat,
    lng,
    source: "demo",
    ...extra,
  };
}

function stop(
  p: Place,
  startMin: number,
  dwellMin: number,
  extra: Partial<StopPlan> = {},
): StopPlan {
  return {
    id: `s-${p.id}-${startMin}`,
    place: p,
    kind: "sight",
    order: 0,
    startMin,
    endMin: startMin + dwellMin,
    dwellMin,
    ...extra,
  };
}

function day(index: number, stops: StopPlan[], extra: Partial<DayPlan> = {}): DayPlan {
  return {
    index,
    date: `2026-12-0${index}`,
    theme: "",
    area: "",
    color: "#000",
    stops,
    legs: [],
    stats: { stopCount: stops.length, sightCount: stops.length, distanceKm: 0, travelMin: 0, walkKm: 0, ticket: 0 },
    startMin: stops[0]?.startMin ?? 540,
    endMin: stops[stops.length - 1]?.endMin ?? 1080,
    tip: "",
    ...extra,
  };
}

function planOf(days: DayPlan[]): PlanResult {
  return { days } as unknown as PlanResult;
}

// ---------------------------------------------------------------- 1. code 覆盖
console.log("1) audit 的每个 code 都有处置");

const auditSrc = readFileSync("src/lib/plan/audit.ts", "utf8");
const auditCodes = [
  ...new Set([...auditSrc.matchAll(/"([A-Z][A-Z_]{4,})"/g)].map((m) => m[1])),
];
ok("从 audit.ts 抽到 17 个体检码", auditCodes.length === 17, `实际 ${auditCodes.length} 个`);

// 关键断言：repair.ts 的 switch 必须逐条认出它们。
// 只测「proposeRepair 有返回值」是假通过——default 分支永远会兜一句 manual，
// 于是新加一种问题、诊断页悄悄不认，测试照样绿。所以查源码里的 case。
const repairSrc = readFileSync("src/lib/plan/repair.ts", "utf8");
const handledCodes = new Set(
  [...repairSrc.matchAll(/case "([A-Z][A-Z_]+)":/g)].map((m) => m[1]),
);
const missing = auditCodes.filter((code) => !handledCodes.has(code));
ok("repair.ts 逐条认领了 audit 的每个 code", missing.length === 0, missing.join(","));

// 兜底分支不能「没按钮也没去处」：修不动就得给一个能动手的地方。
const bare = planOf([day(1, [stop(place("甲", 24.45, 118.08), 540, 60)])]);
const noExit = auditCodes.filter((code) => {
  const repair = proposeRepair({ code, severity: "warn", day: 1, detail: "" }, bare);
  if (repair.label) return false;
  return !repair.manual || !repair.goto;
});
ok("修不动的都给了手动去处（逐日 / 图鉴）", noExit.length === 0, noExit.join(","));

// ---------------------------------------------------------- 2. 必去点永不排除
console.log("2) 必去点与当天主景不被换掉");

// 第 2 天：一个必去点在 8 km 外，一个普通点在旁边 —— 离群的是必去点，但不能动它。
const mustFar = place("必去远点", 24.52, 118.08, { tags: ["must"] });
const nearA = place("近点甲", 24.45, 118.08);
const nearB = place("近点乙", 24.451, 118.081);
const d2 = day(2, [
  stop(mustFar, 600, 90),
  stop(nearA, 720, 60),
  stop(nearB, 800, 60),
]);
const plan2 = planOf([day(1, [stop(place("第一天", 24.44, 118.08), 540, 60)]), d2]);

const spanFix = proposeRepair(
  { code: "DAY_SPAN_WIDE", severity: "warn", day: 2, detail: "当天点位跨度 8.0 公里，来回横跳" },
  plan2,
);
ok("跨度大时不会排除必去点", !spanFix.exclude.includes(mustFar.id), JSON.stringify(spanFix.exclude));
ok("没有可换的点时不给按钮（只给实话）", !spanFix.label && Boolean(spanFix.manual));

// 主角换成普通点：离群的普通点应该被挑出来。
const farPlain = place("离群普通点", 24.52, 118.08);
const d3 = day(3, [stop(farPlain, 600, 90), stop(nearA, 720, 60), stop(nearB, 800, 60)]);
const plan3 = planOf([d3]);
const span3 = proposeRepair(
  { code: "DAY_SPAN_WIDE", severity: "warn", day: 3, detail: "当天点位跨度 8.0 公里，来回横跳" },
  plan3,
);
ok("离群的普通点会被挑出来换掉", span3.exclude[0] === farPlain.id, JSON.stringify(span3.exclude));
ok("换点按钮文案点名了那个点", span3.label.includes("离群普通点"), span3.label);

// 主景保护
const hero = place("当天主景", 24.52, 118.08);
const dHero = day(4, [stop(hero, 600, 90), stop(nearA, 720, 60), stop(nearB, 800, 60)], {
  heroPlaceId: hero.id,
});
const heroFix = proposeRepair(
  { code: "DAY_TRAVEL_LONG", severity: "warn", day: 4, detail: "一天在路上 200 分钟" },
  planOf([dHero]),
);
ok("当天主景不会被换掉", !heroFix.exclude.includes(hero.id), JSON.stringify(heroFix.exclude));

// 连着同类：不给按钮。2026-12-01 实测过「排除其中一个 → 引擎从同一片区补一个同类的回来」，
// 按钮看着在修、实际一条没少。这条断言就是防止有人再把那个假修复加回来。
const templeA = place("文庙", 25.6, 100.26, { category: "temple" });
const templeB = place("崇圣寺", 25.601, 100.261, { category: "temple" });
const templeC = place("基督教堂", 25.602, 100.262, { category: "temple" });
const dRun = day(7, [stop(templeA, 540, 60), stop(templeB, 640, 60), stop(templeC, 740, 60)]);
const runFix = proposeRepair(
  { code: "SAME_CATEGORY_RUN", severity: "warn", day: 7, detail: "连着 3 个「temple」" },
  planOf([dRun]),
);
ok("连着同类不给按钮（换一个同类回来等于没改）", !runFix.label && Boolean(runFix.manual));
ok("连着同类给的是图鉴去处", runFix.goto === "catalog", String(runFix.goto));

// ---------------------------------------------------------------- 3. 同日重复
console.log("3) 同日排重：删后一次");

const dupA = place("胡里山炮台", 24.44, 118.09);
const dupB = { ...place("胡里山炮台", 24.4401, 118.0901), id: "p-dup-b" };
const d5 = day(5, [stop(dupA, 540, 60), stop(dupB, 720, 60)]);
const dupFix = proposeRepair(
  { code: "DUPLICATE_PLACE", severity: "error", day: 5, detail: "「胡里山炮台」在同一天排了同一处两次" },
  planOf([d5]),
);
ok("删掉的是后一次", dupFix.exclude[0] === dupB.id, JSON.stringify(dupFix.exclude));

// -------------------------------------------------------------- 4. 跨天重复
console.log("4) 跨天重复：保留第一天，换掉后面那次");

const shared = place("鼓浪屿", 24.447, 118.07);
const cross = planOf([
  day(1, [stop(shared, 540, 120)]),
  day(2, [stop(place("南普陀", 24.44, 118.09), 540, 60)]),
  day(3, [stop(shared, 540, 120)]),
]);
const crossFix = proposeRepair(
  { code: "CROSS_DAY_REPEAT", severity: "warn", day: 1, detail: "「鼓浪屿」在第 1、3 天都去了" },
  cross,
);
ok("目标是后面那天（第 3 天）", crossFix.day === 3, String(crossFix.day));
ok("排除的是重复的那处", crossFix.exclude[0] === shared.id, JSON.stringify(crossFix.exclude));

// ------------------------------------------------------------ 5. 数量与钉住
console.log("5) 少排点 / 挪点 / 钉住其它天 / 签名对比");

const d6 = day(6, [
  stop(place("一", 24.45, 118.08), 540, 60),
  stop(place("二", 24.451, 118.081), 620, 60),
  stop(place("三", 24.452, 118.082), 700, 60),
  stop(place("四", 24.453, 118.083), 780, 60),
  stop(place("五", 24.454, 118.084), 860, 60),
  stop(place("六", 24.455, 118.085), 940, 60),
]);
const countFix = proposeRepair(
  { code: "SIGHT_COUNT", severity: "warn", day: 6, detail: "排了 6 个景点，balanced 节奏通常 2–4 个" },
  planOf([d6]),
);
ok("超出上限时按差值少排", countFix.slim === 2, String(countFix.slim));

// 「太少」：从前一天挪一个过来。这一天只有 2 个点，另有一天 5 个。
const thinDay = day(8, [
  stop(place("甲一", 24.45, 118.08), 540, 60),
  stop(place("甲二", 24.451, 118.081), 620, 60),
]);
const fatDay = day(9, [
  stop(place("乙一", 24.46, 118.09), 540, 60),
  stop(place("乙二", 24.461, 118.091), 600, 60),
  stop(place("乙三", 24.462, 118.092), 660, 60),
  stop(place("乙四", 24.463, 118.093), 720, 60),
  stop(place("乙五", 24.464, 118.094), 780, 60),
]);
const thinPlan = planOf([thinDay, fatDay]);
const thinFix = proposeRepair(
  { code: "SIGHT_COUNT", severity: "warn", day: 8, detail: "排了 2 个景点，balanced 节奏通常 3–5 个" },
  thinPlan,
);
ok("太少时给出「从别的天挪过来」的按钮", thinFix.label.includes("挪"), thinFix.label);
ok("挪的是富余那天的点", thinFix.label.includes("第 9 天"), thinFix.label);
ok("挪点会放开两天", (thinFix.freeDays ?? []).join(",") === "8,9", String(thinFix.freeDays));
ok(
  "被挪的点与原地原有的点都钉在目标天",
  thinFix.lock.length === 3 && thinFix.lock.every((item) => item.day === 8),
  JSON.stringify(thinFix.lock.map((i) => item(i))),
);
function item(v: { place: Place; day: number }) {
  return `${v.place.name}@${v.day}`;
}

// 没有富余天 → 不给按钮，照实说，并给图鉴去处。
const flatPlan = planOf([
  day(1, [stop(place("丙一", 24.45, 118.08), 540, 60), stop(place("丙二", 24.451, 118.081), 620, 60)]),
  day(2, [stop(place("丁一", 24.46, 118.09), 540, 60), stop(place("丁二", 24.461, 118.091), 620, 60)]),
]);
const flatFix = proposeRepair(
  { code: "DAY_END_EARLY", severity: "warn", day: 1, detail: "排了 2 个点却在 15:00 就收工" },
  flatPlan,
);
ok("没有富余天时不给按钮", !flatFix.label && Boolean(flatFix.manual), flatFix.label);
ok("没有富余天时给图鉴去处", flatFix.goto === "catalog", String(flatFix.goto));

const pinPlan = planOf([
  day(1, [stop(place("甲一", 24.45, 118.08), 540, 60), stop(place("甲二", 24.451, 118.081), 620, 60)]),
  day(2, [stop(place("乙一", 24.46, 118.09), 540, 60)]),
  day(3, [stop(place("丙一", 24.47, 118.1), 540, 60), stop(place("丙二", 24.471, 118.101), 620, 60)]),
]);
const pins = pinOtherDays(pinPlan, 2);
ok("钉住的列表不含目标天", pins.every((item) => item.day !== 2), JSON.stringify(pins.map((i) => i.day)));
ok("其它天的景点全在里面（2 + 2）", pins.length === 4, String(pins.length));
ok(
  "已有的攻略日不重复钉",
  pinOtherDays(pinPlan, 2, [{ place: place("甲一", 24.45, 118.08), day: 1 }]).every((item) => item.day !== 1),
);
ok(
  "放开两天时只钉剩下的那天",
  pinOtherDays(pinPlan, [2, 3]).every((item) => item.day === 1) &&
    pinOtherDays(pinPlan, [2, 3]).length === 2,
  JSON.stringify(pinOtherDays(pinPlan, [2, 3]).map((i) => i.day)),
);

const before = daySignatures(pinPlan);
const movedOne = planOf([
  day(1, pinPlan.days[0].stops),
  day(2, [stop(place("乙换", 24.462, 118.092), 540, 60)]),
  day(3, pinPlan.days[2].stops),
]);
ok("只改第 2 天 → 变化天数只有 [2]", JSON.stringify(changedDays(before, daySignatures(movedOne))) === "[2]");

const movedTwo = planOf([
  day(1, [stop(place("甲换", 24.45, 118.08), 540, 60)]),
  day(2, [stop(place("乙换", 24.462, 118.092), 540, 60)]),
  day(3, pinPlan.days[2].stops),
]);
ok("连着动了两天也能如实报出来", changedDays(before, daySignatures(movedTwo)).join(",") === "1,2");

if (failed) {
  console.error(`\n${failed} 项失败`);
  process.exit(1);
}
console.log("\n全部通过");
