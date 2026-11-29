/**
 * 质量与解释回归（npx tsx scripts/check-quality.ts）。
 *
 * 守四件在实测里出过事的事：
 *   1. 本地必去点与地图候选同名时，升级而不是跳过（厦门 24 个必去只进了 5 个的根因）；
 *   2. 名字归一不再写死「厦门」——「西安大雁塔」和「大雁塔」要能对上；
 *   3. 自动选点的质量门槛：没翻译的名字 / 墓碑碎片 / 低热度遗址不进池，
 *      必去点和有名有分的点不受影响；
 *   4. 目的地形态按必去点分布判定，单个远点不再带偏全城（厦门被误判成小城大景点）；
 *   5. 出门时间的解释用 compose 传来的真实决定，「上岛赶船」不再被说成「赶早市」。
 */
import { explainDay } from "../src/lib/plan/why";
import { pickTransportMode } from "../src/lib/plan/schedule";
import {
  autoSightBlocked,
  cleanNameForMatch,
  isJunkSightName,
  isLowValueSight,
} from "../src/lib/providers/normalize";
import {
  decideDestinationForm,
  mergeLocalKnowledge,
} from "../src/lib/providers/knowledge";
import { placeKeyOf } from "../src/lib/plan/same-place";
import type { Category, DayPlan, Place, TripInput } from "../src/lib/types";

let failed = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  }
}

const place = (over: Partial<Place> & { name: string }): Place => ({
  id: over.name,
  category: "attraction",
  lat: 24.44,
  lng: 118.08,
  source: "demo",
  city: "厦门市",
  ...over,
});

console.log("1) 同名必去点：升级而不是跳过");
const discovered = [
  place({ id: "amap-xmu", name: "厦门大学", popularity: 4.6, rating: 4.7, source: "amap" }),
];
const local = [
  place({
    id: "knowledge-xmu",
    name: "厦门大学",
    popularity: 4.949,
    reachMin: 110,
    source: "wikidata",
    tags: ["knowledge", "verified", "must"],
    note: "门票：免费预约；开放：平日 9:00–17:00",
  }),
  place({
    id: "knowledge-gangzaihou",
    name: "港仔后浴场",
    popularity: 4.2,
    source: "wikidata",
    tags: ["knowledge", "verified"],
  }),
];
const merged = mergeLocalKnowledge(discovered, local);
ok("同名点只保留一条", merged.places.length === 2, `len=${merged.places.length}`);
const xmu = merged.places.find((p) => p.id === "amap-xmu");
ok("地图侧那条被升级成必去", Boolean(xmu?.tags?.includes("must")), JSON.stringify(xmu?.tags));
ok("名气保持地图侧的（必去标记不抬热度）", xmu?.popularity === 4.6, String(xmu?.popularity));
ok("带上单程容忍值", xmu?.reachMin === 110, String(xmu?.reachMin));
ok("补全了门票/简介", (xmu?.note ?? "").includes("门票"), xmu?.note ?? "-");
ok("保留了地图侧评分", xmu?.rating === 4.7, String(xmu?.rating));
ok("新增计数正确", merged.added === 1 && merged.upgraded === 1, `added=${merged.added} upgraded=${merged.upgraded}`);

console.log("\n2) 名字归一按城市来，不再写死厦门");
ok(
  "西安大雁塔 ≡ 大雁塔（西安市）",
  cleanNameForMatch("西安大雁塔", "西安市") === cleanNameForMatch("大雁塔", "西安市"),
);
ok(
  "只删自己城市的名字：cleanNameForMatch('厦门大学','泉州市') 保留「厦门」",
  cleanNameForMatch("厦门大学", "泉州市") === "厦门大学",
  cleanNameForMatch("厦门大学", "泉州市"),
);
ok(
  "placeKeyOf 也认城市：判重键一致",
  placeKeyOf({ name: "西安大雁塔", category: "attraction", lat: 1, lng: 1, city: "西安市" }) ===
    placeKeyOf({ name: "大雁塔", category: "attraction", lat: 1, lng: 1, city: "西安市" }),
);

console.log("\n3) 自动选点的质量门槛");
ok("纯拉丁碎片名是垃圾", isJunkSightName("pingjiangroad") && isJunkSightName("oceanarium"));
ok("墓碑类是垃圾", isJunkSightName("段功墓") && isJunkSightName("张士诚纪功碑"));
ok("真名胜不误伤", !isJunkSightName("鼓浪屿") && !isJunkSightName("金沙遗址博物馆"));
ok(
  "低热度遗址被挡（姜寨遗址 3.6 分）",
  autoSightBlocked(place({ name: "姜寨遗址", popularity: 3.6 })),
);
ok(
  "有名有分的遗址放行（金沙遗址 4.4）",
  !autoSightBlocked(place({ name: "金沙遗址", popularity: 4.4 })),
);
ok(
  "必去点即使名字冷门也保留",
  !autoSightBlocked(place({ name: "李元阳墓", popularity: 3.2, tags: ["knowledge", "verified", "must"] })),
);
ok(
  "名牌小吃街不受影响",
  !autoSightBlocked(place({ name: "第八市场（八市）", popularity: 4.3 })),
);
ok(
  "isLowValueSight 只打低分的旧址",
  isLowValueSight(place({ name: "十二桥遗址", popularity: 3.8 })) &&
    !isLowValueSight(place({ name: "武侯祠", popularity: 4.8 })),
);

console.log("\n4) 目的地形态看必去点分布");
ok(
  "厦门型（市区必去 + 一个 130km 远点）→ 城郊一日，不再是小城大景点",
  decideDestinationForm({ hasCenter: true, mustDists: [4, 6, 8, 12, 130], allDists: [] }).form ===
    "outskirt-day",
);
ok(
  "主城没必去、必去全在 40–60km → 城郊一日（驻马店型）",
  decideDestinationForm({ hasCenter: true, mustDists: [42, 50, 60], allDists: [] }).form ===
    "outskirt-day",
);
ok(
  "多个专程方向 + 远超 400km → 区域环线（北疆型）",
  decideDestinationForm({ hasCenter: true, mustDists: [5, 300, 700], allDists: [] }).form ===
    "region-loop",
);
ok(
  "远近必去各半、≤180km → 小城大景点",
  decideDestinationForm({ hasCenter: true, mustDists: [10, 15, 90, 120], allDists: [] }).form ===
    "small-town-big-sight",
);
ok(
  "必去全在城里 → 单城漫游",
  decideDestinationForm({ hasCenter: true, mustDists: [3, 5, 9], allDists: [] }).form ===
    "city-hub",
);
ok(
  "没有必去点时退回全量距离兜底",
  decideDestinationForm({ hasCenter: true, mustDists: [], allDists: [3, 7, 12] }).form ===
    "city-hub",
);

console.log("\n5) 出门时间的解释用真实决定");
const input = { pace: "balanced" } as TripInput;
function dayOf(startReasonScenario: "gateway" | "market"): DayPlan {
  const sight = place({ name: "鼓浪屿", category: "attraction" as Category });
  return {
    index: 1,
    date: "2026-12-02",
    theme: "",
    area: "鼓浪屿",
    color: "#000",
    stops: [{ id: "s1", place: sight, kind: "sight", order: 1, startMin: 450, endMin: 530, dwellMin: 80 }],
    legs: [],
    stats: { stopCount: 1, sightCount: 1, distanceKm: 1, travelMin: 20, walkKm: 0.4, ticket: 0 },
    startMin: 450,
    endMin: 940,
    tip: "",
    rhythm: { early: true },
  } as unknown as DayPlan;
}
const seedBase = { index: 1, places: [], fixed: false, area: "鼓浪屿", theme: "" };
const gatewayWhy = explainDay({ day: dayOf("gateway"), seed: { ...seedBase, startReason: "gateway" }, input });
ok(
  "上岛日不再说「赶早市」，说船班",
  gatewayWhy.some((line) => line.includes("船班")) &&
    !gatewayWhy.some((line) => line.includes("摊位")),
  gatewayWhy.join(" | "),
);
const marketWhy = explainDay({ day: dayOf("market"), seed: { ...seedBase, startReason: "market" }, input });
ok("真早市日才说摊位", marketWhy.some((line) => line.includes("摊位")), marketWhy.join(" | "));
const defaultWhy = explainDay({ day: { ...dayOf("gateway"), rhythm: {} }, seed: { ...seedBase, startReason: "closing" }, input });
ok("收尾日有自己的说法", defaultWhy.some((line) => line.includes("倒排")), defaultWhy.join(" | "));

console.log("\n6) 交通方式随岛屿字段走（schedule.pickTransportMode）");
const guLangYu = place({ id: "is-a", name: "岛上A", lat: 24.445, lng: 118.062, island: "鼓浪屿" });
const hotelIsland = place({ id: "h-is", name: "岛上酒店", category: "hotel", lat: 24.4472, lng: 118.0619, island: "鼓浪屿" });
const hotelShore = place({ id: "h-sh", name: "岸上酒店", category: "hotel", lat: 24.456, lng: 118.073 });
ok(
  "住岛上 → 同岛短段不强制公交（按 0.6km 走路）",
  pickTransportMode(hotelIsland, guLangYu, "auto", [], "厦门市") === "walk",
  pickTransportMode(hotelIsland, guLangYu, "auto", [], "厦门市"),
);
ok(
  "没带岛屿字段 → 被当成跨海，强制公交（回归前的错误行为）",
  pickTransportMode(hotelShore, guLangYu, "auto", [], "厦门市") === "transit",
  pickTransportMode(hotelShore, guLangYu, "auto", [], "厦门市"),
);

console.log(
  failed ? `\n失败 ${failed} 条` : "\n通过：同名必去升级、城市感知归一、质量门槛、形态判定、解释、岛屿交通全对",
);
if (failed) process.exitCode = 1;
