/**
 * 概览页的回归（npx tsx scripts/check-overview.ts）。
 *
 * 概览页是唯一一页「把行程压缩成几个数」的地方，这些数错了不会报错，
 * 只会让人对整趟行程产生错误判断。所以这里盯四件事：
 *
 *   1. 路上占比的分母是「在路上 + 在点位上」，不是「最早出门到最晚回店」。
 *      用后者会把夜里十几个小时算进去，把 36% 稀释成 8%——看着漂亮，
 *      实际是错的。这条断言就是为了防止有人「顺手」把分母换回大跨度。
 *   2. 回店时刻取最晚的一天；必去覆盖取 mustCoverage，没有就返回 null
 *      （而不是 0，0 会被显示成「必去 0/0」，像一件事都没做到）。
 *   3. planSignature 能分辨「换了其中一个点」：版本卡片靠它判断
 *      另一版是不是白排了一遍（同一座城市候选池见底时会一样）。
 *   4. 结构护栏：密度条必须用绝对定位铺块。早先它是 flex + 百分比 margin，
 *      一堆 25% + 3.8% 的 margin 把总宽顶爆，flex 于是把所有块压成 0 宽，
 *      整条只剩浅灰底、刻度还在，看着像「这天很空」——一个没有任何报错的
 *      视觉 bug。这里读源码，谁再改回 flex + margin 就直接红。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { planSignature, summarizePlan } from "../src/lib/plan/variant-summary";
import type { DayPlan, PlanResult } from "../src/lib/types";

let failed = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  }
}

function day(
  index: number,
  startMin: number,
  endMin: number,
  stops: Array<{ name: string; start: number; end: number; kind?: "sight" | "meal" }>,
  travelMin: number,
  walkKm: number,
): DayPlan {
  const sightCount = stops.filter((stop) => (stop.kind ?? "sight") === "sight").length;
  return {
    index,
    date: `2026-12-0${index}`,
    theme: `第 ${index} 天`,
    area: "厦门",
    color: "#c8431d",
    startMin,
    endMin,
    stops: stops.map((stop, i) => ({
      id: `s${index}-${i}`,
      order: i + 1,
      kind: stop.kind ?? "sight",
      place: {
        id: `p${index}-${i}`,
        name: stop.name,
        category: "park",
        lat: 24.45,
        lng: 118.07,
        source: "demo",
      },
      startMin: stop.start,
      endMin: stop.end,
      dwellMin: stop.end - stop.start,
    })) as unknown as DayPlan["stops"],
    legs: [],
    stats: {
      stopCount: stops.length,
      sightCount,
      distanceKm: walkKm,
      travelMin,
      walkKm,
      ticket: 0,
    },
    tip: "",
  } as unknown as DayPlan;
}

function fixture(): PlanResult {
  const days = [
    // 第 1 天：出门 09:00（540），回到住处 18:00（1080），在点位 300 分钟，路上 60 分钟。
    day(
      1,
      540,
      1080,
      [
        { name: "甲", start: 600, end: 720 },
        { name: "乙", start: 780, end: 900 },
        { name: "丙", start: 960, end: 1020 },
      ],
      60,
      4,
    ),
    day(2, 540, 1200, [{ name: "丁", start: 600, end: 1140 }], 30, 2),
  ];
  return {
    meta: {
      city: "厦门",
      title: "厦门 · 2 天",
      subtitle: "",
      startDate: "2026-12-01",
      endDate: "2026-12-02",
      days: 2,
      travelers: 2,
      source: "demo",
      sourceNote: "",
      dataNotes: [],
      isFixed: false,
      generatedAt: "2026-12-01T00:00:00.000Z",
    },
    days,
    budget: {
      totalMin: 0,
      totalMax: 0,
      perPersonMin: 0,
      perPersonMax: 0,
      travelers: 2,
      items: [],
    },
    warnings: [],
  } as unknown as PlanResult;
}

console.log("1) 摘要的算术（分母、最晚回店、必去口径）");
{
  const brief = summarizePlan(fixture());
  ok("景点数：3 + 1 = 4", brief.sights === 4, String(brief.sights));
  ok("每天景点数：[3, 1]", JSON.stringify(brief.perDay) === "[3,1]", JSON.stringify(brief.perDay));
  // 分母 = 在路上 90 + 在点位上 840 = 930；90 / 930 = 9.7% → 10%。
  // 若误用「540→1200 的大跨度」（540 + 660 = 1200）+ 90 = 1290，会得到 7%。
  ok("路上占比 = 10%（分母不算夜里）", brief.travelPct === 10, `${brief.travelPct}%`);
  ok("最晚回店取第 2 天 1200 分", brief.latestEnd === 1200, String(brief.latestEnd));
  ok("平均步行 (4 + 2) / 2 = 3 km", brief.walkKm === 3, String(brief.walkKm));
  ok("没有必去清单时返回 null，不是 0", brief.mustCovered === null && brief.mustTotal === null);
}

console.log("\n2) 有必去清单时按 mustCoverage 取数");
{
  const plan = fixture();
  plan.mustCoverage = {
    total: 20,
    covered: [
      { name: "甲", day: 1 },
      { name: "丁", day: 2 },
    ],
    missing: [],
  };
  const brief = summarizePlan(plan);
  ok("必去 2/20", brief.mustCovered === 2 && brief.mustTotal === 20);
}

console.log("\n3) 版本之间是否真的排出了不同结果");
{
  const a = fixture();
  const b = fixture();
  ok("同一份行程签名相同", planSignature(a) === planSignature(b));
  b.days[0].stops[0].place.name = "戊";
  ok("换掉其中一个点，签名就不同", planSignature(a) !== planSignature(b));
}

console.log("\n4) 结构护栏：密度条必须绝对定位");
{
  const source = readFileSync(
    join(process.cwd(), "src/components/plan/DayRibbon.tsx"),
    "utf8",
  );
  const bar = source.slice(source.indexOf("relative h-5"), source.indexOf("relative h-5") + 700);
  ok("条形容器是 position:relative 的定位上下文", bar.includes("relative h-5"));
  ok("每个块用 left/width 百分比铺", bar.includes("left:") && bar.includes("width:"));
  ok("没有退回 flex + 百分比 margin（会把块压成 0 宽）", !/marginLeft:\s*`\$\{block\.left\}/.test(source));
}

if (failed) {
  console.error(`\n${failed} 项未通过`);
  process.exit(1);
}
console.log("\n全部通过");
