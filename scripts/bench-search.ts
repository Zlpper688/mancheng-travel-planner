/**
 * 搜索器前后对比（npx tsx scripts/bench-search.ts）。
 *
 * 读 `data/warm/plan-warm/*.json` 里已经抓到的真实点位池（不联网），
 * 同一个池子跑两遍：一遍只用选点层的贪心结果，一遍加上搜索器，
 * 把「空档 / 路上 / 收工时间 / 分数」并排打出来。
 *
 * 这个脚本不进 verify：它依赖本机缓存文件，而且输出是给人看的数字，
 * 不是断言。它的作用是回答一个问题——**换结构到底换来了什么**。
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PARAMS } from "../src/lib/plan/params";
import { NEUTRAL_PREFS } from "../src/lib/plan/prefs";
import { discoverRadius } from "../src/lib/plan/engine";
import { selectDays, type SelectInput } from "../src/lib/plan/select";
import { searchPlan } from "../src/lib/plan/search";
import { simulateDay } from "../src/lib/plan/search/sim";
import { createMatrix } from "../src/lib/plan/search/matrix";
import { createValueModel, weightsFor, scoreDay, type ScoreContext } from "../src/lib/plan/search/objective";
import type { Place, TripInput } from "../src/lib/types";

interface Pool {
  city: string;
  sights: Place[];
}

const DIR = "data/warm/plan-warm";

function loadPools(): Pool[] {
  const out: Pool[] = [];
  let files: string[] = [];
  try {
    files = readdirSync(DIR).filter((name) => name.endsWith(".json"));
  } catch {
    return out;
  }
  const seen = new Set<string>();
  for (const name of files) {
    try {
      const raw = JSON.parse(readFileSync(join(DIR, name), "utf8")) as {
        value?: { sights?: Place[]; meals?: Place[] };
      };
      const sights = raw.value?.sights ?? [];
      if (sights.length < 12) continue;
      const city = (sights[0] as Place & { city?: string }).city ?? "";
      if (!city || city === "厦门市") continue; // 厦门那几条是演示数据，点太少
      if (seen.has(city)) continue;
      seen.add(city);
      out.push({ city: city.replace(/市$/, ""), sights });
    } catch {
      // 坏文件跳过，不影响其它城市
    }
  }
  return out.sort((a, b) => a.city.localeCompare(b.city, "zh"));
}

function hotelOf(sights: Place[]): Place {
  // 用点位重心当住处：bench 只比较「同一份输入下搜索有没有变好」，
  // 住处取哪儿不影响这个比较，但必须是同一个。
  const lng = sights.reduce((sum, p) => sum + p.lng, 0) / sights.length;
  const lat = sights.reduce((sum, p) => sum + p.lat, 0) / sights.length;
  return {
    id: "bench-hotel",
    name: "bench-area",
    category: "hotel",
    lng,
    lat,
    source: "demo",
  };
}

const PACE = "balanced" as const;
const STYLES = ["classic"] as const;
const DAYS = 3;

function run(pool: Pool) {
  const hotel = hotelOf(pool.sights);
  const input: TripInput = {
    city: pool.city,
    days: DAYS,
    date: "2026-12-05",
    pace: PACE,
    styles: [...STYLES],
    transport: "auto",
    budgetTier: "comfort",
    adults: 2,
    children: 0,
    seed: 42,
  };
  const selectInput: SelectInput = {
    sights: pool.sights,
    hotel,
    days: DAYS,
    pace: PACE,
    styles: [...STYLES],
    seed: 42,
    radiusKm: discoverRadius(input),
    transport: "auto",
    city: pool.city,
    params: DEFAULT_PARAMS,
    prefs: NEUTRAL_PREFS,
  };
  const selection = selectDays(selectInput);
  const rawBand = DEFAULT_PARAMS.sightsPerDay[PACE];
  const band: [number, number] = [rawBand[0], Math.max(rawBand[0], rawBand[1] - 1)];
  const value = createValueModel({
    hotel,
    styles: [...STYLES],
    radiusKm: selectInput.radiusKm,
    transport: "auto",
    city: pool.city,
    wanted: [],
    prefs: NEUTRAL_PREFS,
  });
  const used = new Set(selection.days.flatMap((seed) => seed.places.map((p) => p.id)));

  const startedAt = Date.now();
  const outcome = searchPlan({
    seeds: selection.days,
    hotel,
    city: pool.city,
    pace: PACE,
    styles: [...STYLES],
    transport: "auto",
    crowd: 1,
    radiusKm: selectInput.radiusKm,
    band,
    seed: 42,
    prefs: NEUTRAL_PREFS,
    capacityShift: 0,
    family: false,
    wanted: [],
    coastal: false,
    params: DEFAULT_PARAMS,
    // 与 engine 一致：当天没排的候选点可以补进来（搜索器自己决定值不值得）。
    pool: pool.sights.filter((place) => !used.has(place.id)),
  });
  const ms = Date.now() - startedAt;

  // 用同一个模拟器量「搜索前 / 搜索后」，口径完全一致。
  const matrix = createMatrix({ city: pool.city, transport: "auto", styles: [...STYLES] });
  const ctx = (seedStart?: number) => ({
    hotel,
    matrix,
    city: pool.city,
    pace: PACE,
    styles: [...STYLES],
    crowd: 1,
    startMinHint: seedStart,
  });
  const scoreCtx: ScoreContext = {
    weights: weightsFor({ pace: PACE, prefs: NEUTRAL_PREFS, capacityShift: 0, family: false }),
    band,
    maxDaySpanKm: DEFAULT_PARAMS.maxDaySpanKm,
    maxDayTravelMin: DEFAULT_PARAMS.maxDayTravelMin,
    // 与 search/index.ts 同一口径：目标 = 最晚收工前 90 分钟，且不早于 18:00。
    targetEndMin: Math.max(17 * 60 + 60, 20 * 60 + 30 - 90),
  };
  const measure = (seeds: typeof selection.days) => {
    let idle = 0;
    let travel = 0;
    let endSum = 0;
    let score = 0;
    let early = 0;
    let stops = 0;
    seeds.forEach((seed, index) => {
      const sim = simulateDay(seed.places, ctx(seed.startMinHint));
      const valueSum = seed.places.reduce((sum, place) => sum + value(place), 0);
      idle += sim.idleMin;
      travel += sim.travelMin;
      endSum += sim.endMin;
      early += Math.max(0, scoreCtx.targetEndMin - sim.endMin);
      stops += sim.sightCount;
      score += scoreDay(sim, valueSum, scoreCtx, index);
    });
    return {
      idle: Math.round(idle),
      travel: Math.round(travel),
      end: Math.round(endSum / Math.max(1, seeds.length)),
      early: Math.round(early),
      stops,
      score: Math.round(score * 10) / 10,
    };
  };
  const before = measure(selection.days);
  const after = measure(outcome.seeds);
  const ids = (seeds: typeof selection.days) =>
    seeds.flatMap((seed) => seed.places.map((place) => place.id)).sort().join(",");

  return { city: pool.city, before, after, ms, report: outcome.report, same: ids(selection.days) === ids(outcome.seeds) };
}

const pools = loadPools();
if (!pools.length) {
  console.error("没有可用的点位池（data/warm/plan-warm 为空）。先跑一次线上排线把缓存暖起来。");
  process.exit(0);
}

console.log(
  "城市     早收工(分)     路上(分)      点数      平均收工       分数           耗时    改动",
);
console.log("-".repeat(104));
let improved = 0;
for (const pool of pools) {
  try {
    const r = run(pool);
    if (r.report.improved) improved += 1;
    const idle = `${r.before.early} → ${r.after.early}`.padEnd(13);
    const travel = `${r.before.travel} → ${r.after.travel}`.padEnd(13);
    const stops = `${r.before.stops} → ${r.after.stops}`.padEnd(9);
    const end = `${fmt(r.before.end)} → ${fmt(r.after.end)}`.padEnd(15);
    const score = `${r.before.score} → ${r.after.score}`.padEnd(15);
    const note = r.report.improved
      ? `挪 ${r.report.moved} 补 ${r.report.added}`
      : "无改善（初始解已在最优附近）";
    console.log(
      `${r.city.padEnd(7)} ${idle} ${travel} ${stops} ${end} ${score} ${String(r.ms).padStart(4)}ms  ${note}`,
    );
  } catch (error) {
    console.log(`${pool.city.padEnd(7)} 跑失败：${(error as Error).message}`);
  }
}
console.log("-".repeat(104));
console.log(`共 ${pools.length} 城，${improved} 城搜索后分数更高。`);

function fmt(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
