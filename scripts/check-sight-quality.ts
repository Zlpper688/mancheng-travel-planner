/**
 * 景点质量与必去覆盖回归（npx tsx scripts/check-sight-quality.ts）。
 *
 * 2026-12-01 复诊实测的三条硬伤，这里逐条守：
 *   1. 冷门遗址/墓塔挤进行程：大理排进「崇光老和尚之灵塔」「马龙遗址」，
 *      成都排进「十二桥烈士殉难地」，而真必去点（周城、蝴蝶泉、宽窄巷子）漏掉；
 *   2. 必去覆盖低：引擎在必去之外自己挑的点，把位置占了；
 *   3. 空档：点少了空等反而变长（厦门 319 分钟）。
 *
 * 脚本用真实引擎（refinePlan = /api/plan 的路径）跑大理/成都/北京三城，
 * 打印每城每日点位、必去覆盖、空等分钟，并对冷门名与覆盖做断言。
 */
import { QUICK_CITIES } from "../src/lib/constants";
import { refinePlan } from "../src/lib/plan/refine";
import { readLocalKnowledge } from "../src/lib/providers/knowledge";
import { cleanNameForMatch } from "../src/lib/providers/normalize";
import type { PlanResult, TripInput } from "../src/lib/types";

type CityCase = { city: string; center: [number, number] };

const CASES: CityCase[] = [
  { city: "大理", center: [100.2652, 25.6075] },
  { city: "成都", center: [104.066, 30.657] },
  { city: "北京", center: [116.407, 39.904] },
];

/** 冷门碎片：名字里出现这些，就不该出现在「自动选点」的结果里。 */
const JUNK_HINTS =
  /(灵塔|墓塔|舍利塔|烈士|殉难|惨案|陵园|公墓|衣冠冢|经幢|界碑|界桩|拴马桩|砖楼|民居旧址)/;

/** 允许保留的「遗址/旧址/故居」级名胜——真有人专程去，不能被名字一刀切。 */
const FAMOUS_ALLOW =
  /(金沙遗址|三星堆|武侯祠|杜甫草堂|三苏祠|崇圣寺三塔|大慈恩寺|秦始皇陵|明孝陵|十三陵|故宫|布达拉宫)/;

function idleMinutes(plan: PlanResult): number {
  let idle = 0;
  for (const day of plan.days) {
    const span = Math.max(0, day.endMin - day.startMin);
    const dwell = day.stops.reduce(
      (sum, stop) => sum + Math.max(0, stop.endMin - stop.startMin),
      0,
    );
    const travel = day.legs.reduce((sum, leg) => sum + leg.durationMin, 0);
    idle += Math.max(0, span - dwell - travel);
  }
  return Math.round(idle);
}

function makeInput(item: CityCase): TripInput {
  return {
    city: item.city,
    center: item.center,
    days: 3,
    date: "2026-12-05",
    pace: "balanced",
    styles: ["classic"],
    transport: "auto",
    budgetTier: "comfort",
    adults: 2,
    children: 0,
    seed: 42,
    variant: "classic",
  };
}

async function main() {
  let failed = 0;
  const fail = (name: string, detail = "") => {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  };
  const ok = (name: string, cond: boolean, detail = "") => {
    if (cond) console.log(`  ✓ ${name} ${detail}`);
    else fail(name, detail);
  };

  for (const item of CASES) {
    const kb = await readLocalKnowledge(item.city);
    const musts = (kb.places ?? [])
      .filter((place) => place.tags?.includes("must"))
      .map((place) => place.name);
    const started = Date.now();
    const result = await refinePlan(makeInput(item));
    const plan = result.plan;
    const names = plan.days.flatMap((day) => day.stops.map((s) => s.place.name));
    const keys = names.map((name) => cleanNameForMatch(name, item.city));
    const mustHit = musts.filter((name) => {
      const key = cleanNameForMatch(name, item.city);
      return keys.some((hit) => hit === key || hit.includes(key) || key.includes(hit));
    });

    console.log(`\n【${item.city}】${plan.days.length} 天 · ${names.length} 点 · ${Date.now() - started}ms`);
    for (const day of plan.days) {
      console.log(
        `  D${day.index} ${day.stops.map((s) => s.place.name).join(" / ") || "（空）"}`,
      );
    }
    const idle = idleMinutes(plan);
    console.log(
      `  必去 ${mustHit.length}/${musts.length}｜空等 ${idle} 分｜体检 ${plan.meta.audit?.errors ?? 0} 错误 / ${plan.meta.audit?.warns ?? 0} 警告`,
    );

    const junk = names.filter(
      (name) => JUNK_HINTS.test(name) && !FAMOUS_ALLOW.test(name),
    );
    ok(`${item.city} 没有墓塔/烈士/砖楼类碎片`, junk.length === 0, junk.join("、"));
    const heritage = names.filter(
      (name) => /(遗址|旧址|故居|祠)$/.test(name) && !FAMOUS_ALLOW.test(name),
    );
    ok(
      `${item.city} 没有冷门「遗址/旧址/故居」结尾点`,
      heritage.length === 0,
      heritage.join("、"),
    );
    ok(
      `${item.city} 必去覆盖 ≥ 八成`,
      musts.length === 0 || mustHit.length / musts.length >= 0.8,
      `${mustHit.length}/${musts.length}，缺 ${
        musts.filter((n) => !mustHit.includes(n)).join("、") || "无"
      }`,
    );
    ok(`${item.city} 每天至少 2 个点`, plan.days.every((d) => d.stops.length >= 2));
  }

  if (failed) {
    console.error(`\n${failed} 项未通过`);
    process.exit(1);
  }
  console.log("\n全部通过");
}

void QUICK_CITIES;
void main();
