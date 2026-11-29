/**
 * 日卡「片区」标签回归（npx tsx scripts/check-day-label.ts）。
 *
 * 背景：厦门实测 D1 标着「鼓浪屿」，实际排的是厦大 + 海湾公园，当天压根没上岛。
 * 原因是 area 在选点阶段就按候选集算好了，排程砍点之后没人重算。
 * 现在由 `dayAreaOf()` 在排程结束时按最终景点重算。
 *
 * 断言守的是四件事：
 *   1. 砍点后跟着变（候选里有鼓浪屿、最后没去 → 不该再标鼓浪屿）
 *   2. 只剩一个点时不乱改（describeArea 会退化成「西南方向」，不如原名具体）
 *   3. 远足日的「远足 · 」前缀保留
 *   4. 拆成两段的同一个景点只算一个点
 */
import { dayAreaOf } from "../src/lib/plan/schedule";
import type { Category, Place, StopPlan } from "../src/lib/types";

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
  address: string,
  over: Partial<Place> = {},
): Place {
  return {
    id,
    name,
    category,
    address,
    lat: 24.44,
    lng: 118.08,
    source: "demo",
    city: "厦门",
    ...over,
  };
}

function stop(place: Place, over: Partial<StopPlan> = {}): StopPlan {
  return {
    id: `s-${place.id}`,
    place,
    kind: "sight",
    order: 0,
    startMin: 9 * 60,
    endMin: 10 * 60,
    dwellMin: 60,
    ...over,
  };
}

const xmu = place("x", "厦门大学（思明校区）", "attraction", "思明区思明南路422号");
const bay = place("b", "海湾公园", "park", "思明区湖滨西路");
const gulangyu = place("g", "鼓浪屿", "attraction", "思明区鼓浪屿", {
  island: "鼓浪屿",
});
const villas = place(
  "v",
  "鼓浪屿万国建筑群（万国建筑博物馆·三一堂）",
  "attraction",
  "思明区鼓浪屿福建路",
  { island: "鼓浪屿" },
);
const jimei = place("j", "集美学村", "attraction", "集美区集美街道");
const jimeiPark = place("jp", "集美鳌园", "park", "集美区集美学村");
const hotel = place("h", "厦门宾馆", "hotel", "思明区虎园路16号");
const lunch = place("m", "午饭 · 金宝油葱粿", "food", "思明区斗西路");

console.log("1) 候选里上岛、最后没去：标签不再写「鼓浪屿」");
const area1 = dayAreaOf([stop(xmu), stop(bay)], hotel, "鼓浪屿");
ok("标成「思明」", area1 === "思明", `实际：${area1}`);

console.log("\n2) 真上岛了就照实标");
const area2 = dayAreaOf([stop(gulangyu), stop(villas)], hotel, "南方向");
ok("标成「鼓浪屿」", area2 === "鼓浪屿", `实际：${area2}`);

console.log("\n3) 只剩一个景点时不改（方向名不如原地名具体）");
const area3 = dayAreaOf([stop(xmu), stop(lunch, { kind: "meal" })], hotel, "鼓浪屿");
ok("保留原标签", area3 === "鼓浪屿", `实际：${area3}`);

console.log("\n4) 远足日的「远足 · 」前缀保留");
const area4 = dayAreaOf([stop(jimei), stop(jimeiPark)], hotel, "远足 · 集美");
ok("标成「远足 · 集美」", area4 === "远足 · 集美", `实际：${area4}`);

console.log("\n5) 拆成两段的同一个景点只算一个点");
const area5 = dayAreaOf(
  [
    stop(gulangyu, { splitPart: 1, endMin: 12 * 60 }),
    stop(lunch, { kind: "meal", order: 1 }),
    stop(gulangyu, { splitPart: 2, order: 2 }),
  ],
  hotel,
  "鼓浪屿",
);
ok("不会被当成两个景点重算", area5 === "鼓浪屿", `实际：${area5}`);

console.log("\n6) 全是吃饭、没有景点：保留原标签");
const area6 = dayAreaOf([stop(lunch, { kind: "meal" })], hotel, "自由活动");
ok("保留原标签", area6 === "自由活动", `实际：${area6}`);

console.log("\n7) 算不出具体片区（地址是介绍文字）：保留原标签，不退回「东南方向」");
const descA = place("da", "胡里山炮台", "attraction", "位于厦门岛南部海岬的清末海岸炮台…", {
  lat: 24.4305,
  lng: 118.0785,
});
const descB = place("db", "厦门环岛路", "attraction", "环绕厦门岛东南海岸的滨海风景干道…", {
  lat: 24.4285,
  lng: 118.1085,
});
const area7 = dayAreaOf([stop(descA), stop(descB)], hotel, "思明");
ok("保留「思明」", area7 === "思明", `实际：${area7}`);

console.log("\n8) 地址里能读出一致的区：用区名（知识库里没有这座城的片区词表时）");
const qd = (id: string, name: string, address: string, lat: number, lng: number) =>
  place(id, name, "attraction", address, { city: "青岛", lat, lng });
const area8 = dayAreaOf(
  [
    stop(qd("q1", "青岛啤酒博物馆", "市北区登州路56号", 36.0872, 120.3542)),
    stop(qd("q2", "天幕城", "市北区辽宁路80号", 36.0825, 120.3521)),
  ],
  qd("h2", "青岛饭店", "市南区香港中路", 36.0662, 120.3826),
  "市南",
);
ok("标成「市北」", area8 === "市北", `实际：${area8}`);

console.log(
  failed === 0
    ? "\n通过：砍点重算、单点保留、远足前缀、拆段计数、方向兜底都对"
    : `\n失败 ${failed} 项`,
);
process.exit(failed === 0 ? 0 : 1);
