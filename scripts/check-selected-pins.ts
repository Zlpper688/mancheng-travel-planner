/**
 * 图鉴「最想去」回归检查（npx tsx scripts/check-selected-pins.ts）。
 *
 * 背景（用户实测报的问题，很严重）：
 *   在景点图鉴里勾了 6 个最想去，排出来的 5 天就是「一天一个点」——
 *   规划引擎的选点、分片、补位整段作废。
 *
 * 根因：自选景点被 distributeSelectedPlaces 铺到每天后，当成 fixedPlaces
 * 交给 selectDays；而 fixedPlaces 的语义是「整天按这串顺序走」，
 * 于是那些日子直接 continue，算法一个点都不补。
 *
 * 修法：自选景点改为「必去锚点」（lockedPlaces），当天其余点位由算法按片区补满。
 *
 * 这里守四条：
 *   1. 每个必去点都在自己那天（用户点名的不能丢）
 *   2. 每天都不止 1 个点（有必去点的日子必须被补满）
 *   3. 至少有一天「点数 > 必去点数」（证明补位真的发生了）
 *   4. 源码里 selectedPlaces 不会再被塞回 fixedPlaces（结构护栏）
 */
import { readFileSync } from "node:fs";
import { selectDays } from "../src/lib/plan/select";
import type { Category, FixedPlace, Place } from "../src/lib/types";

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
  category: Category,
  lat: number,
  lng: number,
  popularity: number,
  over: Partial<Place> = {},
): Place {
  return {
    id,
    name,
    category,
    lat,
    lng,
    popularity,
    source: "demo",
    city: "厦门",
    ...over,
  };
}

const hotel = place("hotel", "中山路住处", "hotel", 24.4558, 118.0823, 4.2);

// 用户在图鉴里勾的 6 个「最想去」，分布在三个片区。
const g1 = place("g1", "鼓浪屿日光岩", "attraction", 24.4472, 118.0619, 4.9, {
  island: "鼓浪屿",
});
const g2 = place("g2", "菽庄花园", "park", 24.4428, 118.0597, 4.7, {
  island: "鼓浪屿",
});
const c1 = place("c1", "曾厝垵", "street", 24.4246, 118.1213, 4.5, {
  tags: ["小吃", "老街"],
});
const n1 = place("n1", "南普陀寺", "temple", 24.4409, 118.0963, 4.8);
const n2 = place("n2", "厦门大学", "attraction", 24.4363, 118.0956, 4.7);
const r1 = place("r1", "沙坡尾艺术西区", "street", 24.4336, 118.0796, 4.4, {
  tags: ["文创", "咖啡"],
});

const pins: FixedPlace[] = [
  { place: g1, day: 1 },
  { place: g2, day: 1 },
  { place: c1, day: 2 },
  { place: n1, day: 3 },
  { place: n2, day: 4 },
  { place: r1, day: 4 },
];

// 真实的候选池：主城各处都有点位，覆盖率足够，补位才应该发生。
const pool: Place[] = [
  place("a1", "环岛路黄厝海滩", "beach", 24.4302, 118.1338, 4.5),
  place("a2", "胡里山炮台", "attraction", 24.4343, 118.1007, 4.6),
  place("a3", "白城沙滩", "beach", 24.4338, 118.0932, 4.4),
  place("a4", "厦门海底世界", "museum", 24.4485, 118.0641, 4.3, {
    island: "鼓浪屿",
  }),
  place("a5", "皓月园", "park", 24.4489, 118.0665, 4.2, { island: "鼓浪屿" }),
  place("a6", "中山公园", "park", 24.4598, 118.0865, 4.1),
  place("a7", "华新路老别墅区", "street", 24.4642, 118.0906, 4.3),
  place("a8", "八市菜市场", "market", 24.4576, 118.0796, 4.5),
  place("a9", "厦门博物馆", "museum", 24.4782, 118.1010, 4.2),
  place("a10", "五缘湾湿地公园", "park", 24.5266, 118.1763, 4.3),
  place("a11", "观音山沙滩", "beach", 24.5075, 118.1866, 4.2),
  place("a12", "集美学村", "attraction", 24.5743, 118.0987, 4.7),
  place("a13", "鳌园", "park", 24.5718, 118.0951, 4.4),
  place("a14", "厦门科技馆", "museum", 24.4867, 118.1435, 4.3),
  place("a15", "筼筜湖咖啡街", "cafe", 24.4785, 118.0926, 4.2),
  place("a16", "铁路文化公园", "park", 24.4508, 118.0975, 4.1),
  place("a17", "同安影视城", "attraction", 24.7125, 118.1602, 4.1),
  place("a18", "环岛路椰风寨", "beach", 24.4310, 118.1423, 4.2),
  place("a19", "厦门园林植物园", "nature", 24.4520, 118.1130, 4.7),
  place("a20", "天界寺", "temple", 24.4538, 118.1083, 4.1),
  place("a21", "百家村老城区", "street", 24.4585, 118.0902, 4.2),
  place("a22", "厦门邮轮中心", "viewpoint", 24.4752, 118.0714, 4.0),
  place("a23", "海湾公园", "park", 24.4667, 118.1058, 4.1),
  place("a24", "鼓浪屿钢琴博物馆", "museum", 24.4435, 118.0633, 4.3, {
    island: "鼓浪屿",
  }),
];

console.log("1) 5 天 + 6 个必去点：每天都要被补满，不能一天一个点");
const result = selectDays({
  sights: [...pool, g1, g2, c1, n1, n2, r1],
  hotel,
  days: 5,
  pace: "balanced",
  styles: ["classic", "citywalk"],
  seed: 7,
  radiusKm: 30,
  transport: "transit",
  city: "厦门",
  lockedPlaces: pins,
});

const dayById = new Map(result.days.map((day) => [day.index, day]));
for (const pin of pins) {
  const day = dayById.get(pin.day);
  ok(
    `第 ${pin.day} 天保留了「${pin.place.name}」`,
    Boolean(day?.places.some((item) => item.id === pin.place.id)),
    (day?.places ?? []).map((item) => item.name).join(" / "),
  );
}

const sizes = result.days.map((day) => day.places.length);
ok(
  `每天都不止 1 个点（实际 ${sizes.join(" / ")}）`,
  sizes.every((size) => size >= 2),
);
const pinnedSizes = pins.map((pin) => dayById.get(pin.day)?.places.length ?? 0);
ok(
  `有必去点的日子被补满（实际 ${pinnedSizes.join(" / ")}）`,
  pinnedSizes.every((size) => size >= 3),
);
const filledDay = pins.some(
  (pin) => (dayById.get(pin.day)?.places.length ?? 0) > 1,
);
ok("至少有一天「点数 > 必去点数」（补位真的发生）", filledDay);

// 补位是在跨天去重之后做的，所以还要单独守一条：补进来的点不能和别的天撞片。
const repeats: string[] = [];
for (const left of result.days) {
  for (const right of result.days) {
    if (left.index >= right.index) continue;
    for (const a of left.places) {
      for (const b of right.places) {
        const short = a.name.length <= b.name.length ? a.name : b.name;
        const long = a.name.length <= b.name.length ? b.name : a.name;
        if (short.length >= 3 && long.includes(short) && a.name !== b.name) {
          repeats.push(`${a.name} / ${b.name}`);
        } else if (a.name === b.name) {
          repeats.push(`${a.name}（两天同名）`);
        }
      }
    }
  }
}
ok("同一处景点不会被补进两天", repeats.length === 0, repeats.join("；"));

// 同一个夹具走旧写法（把必去点当 fixedPlaces）：旧版那几天就是 2/1/1/2 个点，
// 一天走一个。这里只比总点数——它就是用户说的「算法丢了」。
const legacy = selectDays({
  sights: [...pool, g1, g2, c1, n1, n2, r1],
  hotel,
  days: 5,
  pace: "balanced",
  styles: ["classic", "citywalk"],
  seed: 7,
  radiusKm: 30,
  transport: "transit",
  city: "厦门",
  fixedPlaces: pins,
});
const total = (days: typeof result.days) =>
  days.reduce((sum, day) => sum + day.places.length, 0);
ok(
  `补位版比旧写法多点位（新版 ${total(result.days)} > 旧版 ${total(legacy.days)}）`,
  total(result.days) > total(legacy.days),
  `旧版每天 ${legacy.days.map((day) => day.places.length).join(" / ")}`,
);

console.log("\n2) 只勾 1 个点：其余 4 天照常由算法安排");
const single = selectDays({
  sights: [...pool, g1],
  hotel,
  days: 5,
  pace: "balanced",
  styles: ["classic"],
  seed: 7,
  radiusKm: 30,
  transport: "transit",
  city: "厦门",
  lockedPlaces: [{ place: g1, day: 1 }],
});
const singleSizes = single.days.map((day) => day.places.length);
ok(
  `单点锁定后 5 天仍都有内容（实际 ${singleSizes.join(" / ")}）`,
  singleSizes.every((size) => size >= 2),
);
ok(
  "第 1 天只有那 1 个必去点时会被补位",
  (single.days.find((day) => day.index === 1)?.places.length ?? 0) >= 2,
);
ok(
  "没点名的日子不受影响（每天至少 2 站）",
  single.days
    .filter((day) => day.index !== 1)
    .every((day) => day.places.length >= 2),
);

console.log("\n3) 结构护栏：自选景点不许再被当成 fixedPlaces");
const engine = readFileSync(
  new URL("../src/lib/plan/engine.ts", import.meta.url),
  "utf8",
);
ok(
  "engine 不再把 selectedPlan 的结果赋给 fixedPlaces",
  !/const\s+fixedPlaces\s*=\s*selectedPlan\?\.fixedPlaces/.test(engine),
);
ok(
  "自选景点并入 lockedPlaces（必去锚点）",
  /selectedPlan\?\.fixedPlaces/.test(engine) &&
    /lockedPlaces:\s*pinnedPlaces/.test(engine),
);
const select = readFileSync(
  new URL("../src/lib/plan/select.ts", import.meta.url),
  "utf8",
);
ok(
  "有必去点的日子不参与锚点分片（否则会和必去点抢片区）",
  /!fixedDays\.has\(day\)\s*&&\s*!lockedByDay\.has\(day\)/.test(select),
);
ok(
  "必去点会被排程当锚点保护（不会被当成队尾删掉）",
  /\.\.\.pins\.map\(\(place\) => place\.id\)/.test(select),
);
const app = readFileSync(
  new URL("../src/components/PlannerApp.tsx", import.meta.url),
  "utf8",
);
ok(
  "还没排过行程时，点「用这些景点安排路线」也会真的排线",
  /commitChange\(\{\s*selectedPlaces\s*\},\s*\{\s*force:\s*true\s*\}\)/.test(app),
  "commitChange 在无 plan 时会提前返回，图鉴勾完点按钮会毫无反应",
);

if (failed) {
  console.error(`\n${failed} 项未通过`);
  process.exit(1);
}
console.log("\n全部通过");
