/**
 * 岛屿回归（npx tsx scripts/check-island.ts）。
 *
 * 背景一：用户实测厦门 3 天，第 1 天 15:40 就「回酒店」——住宿推荐了「鼓浪屿岛上」
 * 做可选换宿，但这个基地没带 island 字段，于是「从岛上的景点回岛上的酒店」
 * 被当成跨海，排了一段 50 分钟的返程轮渡；而出门那一段同一坐标只算 1 分钟。
 *
 * 背景二（更根本）：`Place.island` 只有 demo 数据带得出来，实时源（高德 / OSM）
 * 的 POI 没有这个字段，于是「跨岛惩罚、跨天不重复同岛、跨海段、岛上住宿」在
 * 真实数据上全部静默失效——鼓浪屿被拆到三天里，每天来回坐一趟船。
 *
 * 断言：
 *   1. 住岛上 + 全天在岛上：最后一段不是公交/轮渡，全程不出现「轮渡」字样；
 *   2. 住对岸（基地没带 island）：跨海段确实是公交，备选里标注轮渡；
 *   3. 本地核实包（厦门）里，鼓浪屿上的 10 个点位都带 island，
 *      中山路 / 海湾公园 / 鼓浪屿轮渡码头（对岸）不带；
 *   4. 实时源同款点位（没有 island 字段、WGS-84 真实坐标）也能靠几何认出来；
 *      名字里带岛名但落在对岸的码头（蜈支洲岛码头 → 后海村）不能算成岛上；
 *   5. 补齐 island 幂等，且不改写上游已经给出的事实。
 */
import { scheduleDay, type ScheduleInput } from "../src/lib/plan/schedule";
import { islandOf, stampIslands } from "../src/lib/island";
import { readLocalKnowledge } from "../src/lib/providers/knowledge";
import type { PlaceProvider } from "../src/lib/providers/types";
import type { DaySeed } from "../src/lib/plan/select";
import type { Category, Place } from "../src/lib/types";

let failed = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  }
}

const sight: Place = {
  id: "sight-gulangyu",
  name: "日光岩",
  category: "viewpoint",
  lat: 24.445,
  lng: 118.0623,
  island: "鼓浪屿",
  city: "厦门市",
  source: "demo",
  popularity: 4.8,
};
const hotelIsland: Place = {
  id: "hotel-island",
  name: "鼓浪屿岛上",
  category: "hotel",
  lat: 24.4472,
  lng: 118.0619,
  island: "鼓浪屿",
  city: "厦门市",
  source: "demo",
};
const hotelShore: Place = {
  ...hotelIsland,
  id: "hotel-shore",
  name: "厦门市中心",
  island: undefined,
  lat: 24.456,
  lng: 118.073,
};

const provider = {
  source: "demo",
  sourceNote: "",
  search: async () => [],
  reverse: async () => null,
  discover: async () => ({
    sights: [sight],
    meals: [],
    notes: [],
    source: "demo" as const,
    sourceNote: "",
  }),
  route: async () => {
    throw new Error("offline");
  },
} as unknown as PlaceProvider;

async function run(hotel: Place): Promise<string> {
  const seedDay: DaySeed = {
    index: 1,
    places: [sight],
    fixed: false,
    area: "鼓浪屿",
    theme: "",
  };
  const input: ScheduleInput = {
    seedDay,
    hotel,
    meals: [],
    city: "厦门市",
    family: false,
    date: "2026-12-02",
    pace: "balanced",
    styles: ["classic"],
    transport: "auto",
    crowd: 1,
    color: "#000",
    seed: 1,
    dayIndex: 1,
    provider,
    usedMealIds: new Set(),
    weather: null,
    spares: [],
  };
  const result = await scheduleDay(input);
  const lastLeg = result.plan.legs[result.plan.legs.length - 1];
  return `${lastLeg.mode}|${lastLeg.note ?? ""}|${JSON.stringify(lastLeg.alternatives.map((a) => a.note ?? ""))}`;
}

/** 造一个没有 island 字段的实时源点位（高德 / OSM 的常态） */
function raw(
  name: string,
  lng: number,
  lat: number,
  city: string,
  category: Category = "attraction",
): Place {
  return {
    id: `raw-${name}`,
    name,
    category,
    lat,
    lng,
    city,
    source: "osm",
  };
}

/**
 * 真实坐标（OSM）：鼓浪屿岛上的点位都在轮廓里，中山路 / 厦大 / 海湾公园在对岸。
 * 这些点位故意不带 island，模拟实时源的返回。
 */
const XIAMEN_REAL: { place: Place; expect?: string }[] = [
  { place: raw("日光岩", 118.06231, 24.44496, "厦门市", "viewpoint"), expect: "鼓浪屿" },
  { place: raw("菽庄花园", 118.06451, 24.44167, "厦门市", "park"), expect: "鼓浪屿" },
  { place: raw("皓月园", 118.07122, 24.4439, "厦门市", "park"), expect: "鼓浪屿" },
  // 岛上码头：名字像交通设施，但确实在轮廓里，必须认成岛上
  { place: raw("鼓浪屿三丘田码头", 118.0676, 24.4478, "厦门市", "attraction"), expect: "鼓浪屿" },
  // 对岸码头：名字带「鼓浪屿」，坐标在鹭江道，不能算岛上
  { place: raw("鼓浪屿轮渡码头", 118.06824, 24.45732, "厦门市", "attraction") },
  { place: raw("中山路", 118.08068, 24.45412, "厦门市", "street") },
  { place: raw("厦门大学", 118.10269, 24.436, "厦门市", "attraction") },
  { place: raw("海湾公园", 118.07659, 24.4735, "厦门市", "park") },
];

const SANYA_REAL: { place: Place; expect?: string }[] = [
  { place: raw("蜈支洲岛情人桥", 109.762, 18.311, "三亚市", "viewpoint"), expect: "蜈支洲岛" },
  { place: raw("蜈支洲岛码头", 109.72414, 18.27703, "三亚市", "attraction") },
  { place: raw("亚龙湾", 109.6387, 18.2299, "三亚市", "beach") },
];

async function main() {
  console.log("1) 住岛上：回住处不跨海");
  const islandText = await run(hotelIsland);
  const islandMode = islandText.split("|")[0];
  ok("最后一段不是公交（0.6km 同岛走路）", islandMode === "walk", islandText);
  ok("全程不出现「轮渡」", !islandText.includes("轮渡"), islandText);

  console.log("\n2) 住对岸（旧状态：基地没带 island）：确实该跨海");
  const shoreText = await run(hotelShore);
  const shoreMode = shoreText.split("|")[0];
  ok("跨海段是公交", shoreMode === "transit", shoreText);
  ok("备选里标注了轮渡", shoreText.includes("轮渡"), shoreText);

  console.log("\n3) 本地核实包：鼓浪屿上的点位都带 island");
  const xiamen = await readLocalKnowledge("厦门");
  const onIsland = xiamen.places.filter((place) => place.island === "鼓浪屿");
  // 核实包的 name 是给用户看的全称（「鼓浪屿钢琴博物馆」），按包含匹配
  const missing = [
    "日光岩",
    "菽庄花园",
    "皓月园",
    "毓园",
    "钢琴博物馆",
    "郑成功纪念馆",
    "林氏府",
    "海天堂构",
    "万国建筑",
    "鼓浪屿",
  ].filter((name) => !onIsland.some((place) => place.name.includes(name)));
  ok(`10 个岛上点位全部带 island（缺 ${missing.join("、") || "无"}）`, missing.length === 0);
  for (const name of ["中山路", "海湾公园", "轮渡码头", "厦门大学"]) {
    const place = xiamen.places.find((item) => item.name.includes(name));
    ok(`${name} 不算岛上`, Boolean(place) && !place?.island, String(place?.island));
  }

  console.log("\n4) 实时源同款点位（没有 island 字段，靠轮廓认）");
  for (const item of [...XIAMEN_REAL, ...SANYA_REAL]) {
    const got = islandOf(item.place);
    ok(
      `${item.place.city ?? ""}${item.place.name} → ${item.expect ?? "不在岛上"}`,
      got === item.expect,
      `实际 ${String(got)}`,
    );
  }

  console.log("\n5) 不串城、不改写事实、幂等");
  const gulangyu = raw("日光岩", 118.06231, 24.44496, "厦门市");
  ok("同一坐标换到杭州就不算岛", islandOf(gulangyu, "杭州") === undefined);
  const manual: Place = { ...raw("某某岛民宿", 100, 25, "成都", "hotel"), island: "自定岛" };
  ok("上游写了 island 就照办", islandOf(manual) === "自定岛");
  const stamped = stampIslands([gulangyu, manual], "厦门市");
  ok("补齐后岛上点位有 island", stamped[0].island === "鼓浪屿");
  ok("补齐不改原对象", gulangyu.island === undefined);
  ok(
    "再补一次结果不变",
    JSON.stringify(stampIslands(stamped, "厦门市").map((place) => place.island)) ===
      JSON.stringify(stamped.map((place) => place.island)),
  );

  console.log(
    failed ? `\n失败 ${failed} 条` : "\n通过：岛屿归属在实时数据上也能认出来，跨海判定不再失效",
  );
  if (failed) process.exitCode = 1;
}

void main();
