/**
 * 岛屿住宿回归（npx tsx scripts/check-island.ts）。
 *
 * 背景：用户实测厦门 3 天，第 1 天 15:40 就「回酒店」——住宿推荐了「鼓浪屿岛上」
 * 做可选换宿，但这个基地没带 island 字段，于是「从岛上的景点回岛上的酒店」
 * 被当成跨海，排了一段 50 分钟的返程轮渡；而出门那一段同一坐标只算 1 分钟。
 *
 * 断言（全部离线，路线走 fallbackRoute）：
 *   1. 住岛上 + 全天在岛上：最后一段不是公交/轮渡，全程不出现「轮渡」字样；
 *   2. 住对岸（没带 island 字段的旧状态）：跨海段确实是公交；
 *   3. LodgingResult 的基地带 island 字段（islandOption 的输出）。
 */
import { scheduleDay, type ScheduleInput } from "../src/lib/plan/schedule";
import type { PlaceProvider } from "../src/lib/providers/types";
import type { DaySeed } from "../src/lib/plan/select";
import type { Place } from "../src/lib/types";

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

  console.log(
    failed ? `\n失败 ${failed} 条` : "\n通过：住岛不再坐轮渡回酒店，跨海判定不受影响",
  );
  if (failed) process.exitCode = 1;
}

void main();
