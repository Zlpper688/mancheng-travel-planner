/**
 * 必去点覆盖解释回归（npx tsx scripts/check-must-coverage.ts）。
 *
 * 宪法三要求「没排进去的必去点必须给理由」。2026-11-29 实测厦门 3 天
 * 必去 14/22，8 个缺口一句解释都没有。这里守住三件事：
 *   1. 归类顺序与阈值：路过即到 → 太远 → 同片比口碑 → 方向 → 时间；
 *   2. 每个缺口带人话原因，能改的带改法；
 *   3. 真实厦门知识库端到端：覆盖的带天数，缺口的码正确。
 */
import { readLocalKnowledge } from "../src/lib/providers/knowledge";
import {
  classifyMustSkip,
  explainMustCoverage,
  MUST_SKIP_LABELS,
} from "../src/lib/plan/must-coverage";
import type { Place } from "../src/lib/types";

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
  source: "wikidata",
  city: "厦门市",
  popularity: 4.4,
  ...over,
});

// 厦门市中心（轮渡一带）与环岛路片区，距离和方向都接近真实。
const CENTER: [number, number] = [118.073, 24.456];
const planned = [
  { name: "南普陀寺", day: 2, popularity: 4.6, place: place({ name: "南普陀寺", lat: 24.4407, lng: 118.0896 }) },
  { name: "白鹭洲公园", day: 3, popularity: 4.0, place: place({ name: "白鹭洲公园", category: "park", lat: 24.477, lng: 118.097 }) },
];
const baseCtx = {
  planned,
  center: CENTER,
  oneWayCapMin: 90, // 3 天档
  clusterKm: 12,
};

async function main() {
  console.log("1) 归类：路过即到");
  const ferry = classifyMustSkip(place({ name: "厦门轮渡码头", category: "other" }), baseCtx);
  ok("轮渡码头 → NOT_A_STOP", ferry.code === "NOT_A_STOP", ferry.code);
  ok("没有改法（不用改）", !ferry.fix);

  console.log("\n2) 归类：超出远足上限");
  const tulou = classifyMustSkip(
    place({ name: "田螺坑土楼群", lat: 24.62, lng: 117.05 }),
    baseCtx,
  );
  ok("土楼（约 120km）→ TOO_FAR", tulou.code === "TOO_FAR", `${tulou.code} ${tulou.reason}`);
  ok("原因里有分钟数", /分钟/.test(tulou.reason), tulou.reason);
  ok("给了改法", Boolean(tulou.fix));

  console.log("\n3) 归类：同片区比口碑");
  const lower = classifyMustSkip(
    place({ name: "海湾公园", category: "park", popularity: 3.9, lat: 24.475, lng: 118.099 }),
    baseCtx,
  );
  ok("口碑更低的同类 → LOWER_VALUE", lower.code === "LOWER_VALUE", lower.code);
  ok("改法指向替换那天的点", /替换第 3 天/.test(lower.fix ?? ""), lower.fix ?? "-");

  const conflict = classifyMustSkip(
    place({ name: "狐尾山公园", category: "park", popularity: 4.5, lat: 24.478, lng: 118.096 }),
    baseCtx,
  );
  ok("口碑更高的 → CONFLICT", conflict.code === "CONFLICT", conflict.code);

  console.log("\n4) 归类：方向与时间");
  const otherDir = classifyMustSkip(
    place({ name: "集美学村", popularity: 4.2, lat: 24.565, lng: 118.098 }),
    baseCtx,
  );
  ok("另一侧的片区 → OTHER_DIRECTION", otherDir.code === "OTHER_DIRECTION", otherDir.code);
  const noTime = classifyMustSkip(
    place({ name: "国际会展中心", category: "attraction", popularity: 4.1, lat: 24.44, lng: 118.135 }),
    baseCtx,
  );
  ok("顺路但没塞下 → NO_TIME", noTime.code === "NO_TIME", noTime.code);

  console.log("\n5) 真实厦门知识库端到端");
  const kb = await readLocalKnowledge("厦门");
  const musts = kb.places.filter((p) => p.tags?.includes("must"));
  ok("厦门必去点非空", musts.length >= 5, String(musts.length));
  const fakePlan = {
    days: [
      {
        index: 1,
        stops: [{ kind: "sight", place: musts.find((p) => p.name.includes("鼓浪屿")) ?? musts[0] }],
      },
      { index: 2, stops: [{ kind: "sight", place: place({ name: "南普陀寺" }) }] },
    ],
  };
  const coverage = explainMustCoverage(fakePlan, {
    musts,
    planned: [],
    center: CENTER,
    oneWayCapMin: 90,
    clusterKm: 12,
  });
  // 覆盖口径按归一化名字：知识库里「厦大 / 厦门大学」「南普陀 / 南普陀寺」
  // 是同一条目的别名，去重后 22 条变 20 条——总数要跟去重后的口径对上。
  const { cleanNameForMatch } = await import("../src/lib/providers/normalize");
  const expectedTotal = new Set(musts.map((p) => cleanNameForMatch(p.name))).size;
  ok("总数自洽（别名归一后）", coverage.total === expectedTotal, `${coverage.total} vs ${expectedTotal}`);
  ok("覆盖的带天数", coverage.covered.every((c) => c.day >= 1), JSON.stringify(coverage.covered.slice(0, 3)));
  const codes = new Set(coverage.missing.map((m) => m.code));
  const labels = new Set(Object.keys(MUST_SKIP_LABELS));
  ok("缺口都有合法原因码", [...codes].every((code) => labels.has(code)), [...codes].join(","));
  ok("每个缺口都有原因", coverage.missing.every((m) => m.reason.length > 4));
  ok(
    "土楼被标太远",
    coverage.missing.some((m) => m.code === "TOO_FAR" && /土楼/.test(m.name)),
    JSON.stringify(coverage.missing.map((m) => `${m.name}:${m.code}`)),
  );

  console.log(
    failed ? `\n失败 ${failed} 条` : "\n通过：归类顺序、原因与改法、真实知识库端到端全对",
  );
  if (failed) process.exitCode = 1;
}

void main();
