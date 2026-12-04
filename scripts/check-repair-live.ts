/**
 * 「按这个改」的联网实测（npm run check:repair-live）。
 *
 * check-repair.ts 守的是纯函数：改法挑得对不对、必去点会不会被误换。
 * 但它守不住这一环——**点完按钮，其它天是不是真的没动**。
 * 那句承诺靠的是「把其它天的景点钉成固定日 + 引擎确定性」，
 * 只有跑真引擎才能验，所以这个脚本单独放在 verify 之外（要联网，约 1 分钟）。
 *
 * 断言：
 *   1. 第一次排出来的行程里，至少有一条问题带着可执行改法（否则体检等于白写）；
 *   2. 执行那条改法后，**变化的天只有目标天**；
 *   3. 目标天确实换了内容（不是「排完了但没换掉」）；
 *   4. 目标天的体检问题数下降（改法真的治了它，不是绕过去）。
 */
import { refinePlan } from "../src/lib/plan/refine";
import { proposeRepair, pinOtherDays, daySignatures, changedDays } from "../src/lib/plan/repair";
import type { PlanResult, TripInput } from "../src/lib/types";

const BASE: Omit<TripInput, "city" | "center" | "pace" | "styles"> = {
  days: 3,
  date: "2026-12-05",
  transport: "auto",
  budgetTier: "comfort",
  adults: 2,
  children: 0,
  seed: 42,
  variant: "classic",
};

/**
 * 一台机器上「体检 0 条」是可能的（数据源不同、引擎版本不同），
 * 所以不赌某一城某一档，按「最容易出问题」的顺序试几组，
 * 取第一组带可执行改法的。全部 0 条才判失败——那说明体检本身没在工作。
 */
const CASES: TripInput[] = [
  { ...BASE, city: "厦门", center: [118.073, 24.456], pace: "packed", styles: ["citywalk", "coastal"] },
  { ...BASE, city: "北京", center: [116.407, 39.904], pace: "packed", styles: ["classic"] },
  { ...BASE, city: "西安", center: [108.94, 34.3416], pace: "packed", styles: ["classic"] },
  { ...BASE, city: "成都", center: [104.066, 30.657], pace: "balanced", styles: ["classic"] },
  { ...BASE, city: "上海", center: [121.4737, 31.2304], pace: "balanced", styles: ["classic"] },
  { ...BASE, city: "大理", center: [100.2652, 25.6075], pace: "balanced", styles: ["classic"] },
];

let failed = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name} ${detail}`);
  else {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  }
}

function issuesOf(plan: PlanResult) {
  return plan.meta.audit?.issues ?? [];
}

async function main() {
  let input: TripInput | null = null;
  let plan: PlanResult | null = null;
  let picked: { issue: ReturnType<typeof issuesOf>[number]; repair: ReturnType<typeof proposeRepair> } | null =
    null;

  for (const item of CASES) {
    console.log(`\n真实引擎 · ${item.city} 3 天 · ${item.pace}`);
    const result = await refinePlan(item);
    const issues = issuesOf(result.plan);
    console.log(
      `  体检 ${issues.length} 条（硬伤 ${result.plan.meta.audit?.errors ?? 0} / 提醒 ${result.plan.meta.audit?.warns ?? 0}）`,
    );
    for (const day of result.plan.days) {
      console.log(`  D${day.index} ${day.stops.map((s) => s.place.name).join(" / ") || "（空）"}`);
    }
    for (const issue of issues) {
      console.log(`  · [${issue.code}] D${issue.day ?? "-"} ${issue.detail}`);
    }
    const candidates = issues
      .map((issue) => ({ issue, repair: proposeRepair(issue, result.plan) }))
      .filter((entry) => entry.repair.label && entry.repair.day > 0);
    if (!candidates.length) {
      console.log("  （这组没有可执行改法，换一组）");
      continue;
    }
    input = item;
    plan = result.plan;
    // 优先挑会换点的：最能证明「只动一天」。
    picked = candidates.find((entry) => entry.repair.exclude.length > 0) ?? candidates[0];
    break;
  }

  ok("至少一组排出了带可执行改法的体检问题", Boolean(picked));
  if (!input || !plan || !picked) {
    console.error(`\n试了 ${CASES.length} 组都没有可执行改法`);
    process.exit(1);
  }

  const { issue, repair } = picked;
  console.log(
    `\n执行：D${repair.day}「${repair.label}」  （针对 ${issue.code}）\n  ${repair.tradeoff}`,
  );

  const pins = pinOtherDays(plan, repair.day);
  const second = await refinePlan({
    ...input,
    fixedPlaces: pins,
    excludeIds: repair.exclude,
    slimDays: repair.slim ? { [repair.day]: repair.slim } : undefined,
  });
  const after = second.plan;

  for (const day of after.days) {
    console.log(`  D${day.index} ${day.stops.map((s) => s.place.name).join(" / ") || "（空）"}`);
  }

  const moved = changedDays(daySignatures(plan), daySignatures(after));
  ok("变化的天只有目标天", moved.length === 1 && moved[0] === repair.day, `实际 [${moved.join(",")}]`);
  ok("目标天确实换了内容", daySignatures(after)[repair.day] !== daySignatures(plan)[repair.day]);

  const sameBefore = issuesOf(plan).filter(
    (item) => item.code === issue.code && item.day === repair.day,
  ).length;
  const sameAfter = issuesOf(after).filter(
    (item) => item.code === issue.code && item.day === repair.day,
  ).length;
  console.log(`  ${issue.code} 在 D${repair.day}：修前 ${sameBefore} 条 → 修后 ${sameAfter} 条`);
  // 这条是这一轮的核心断言：改了要真的**治好**，不能只是「换了个名字的同一个毛病」。
  // 2026-12-01 就是这么逮到 SAME_CATEGORY_RUN 假修复的（基督教堂 → 天主教堂，还是 3 个 temple），
  // 那条改法据此从「给按钮」降级成「说清楚 + 给手动去处」。
  ok("被修的那条问题真的消失了", sameAfter === 0, `${sameBefore} → ${sameAfter}`);
  console.log(
    `  全篇体检：${issuesOf(plan).length} 条 → ${issuesOf(after).length} 条` +
      `（硬伤 ${plan.meta.audit?.errors ?? 0} → ${after.meta.audit?.errors ?? 0}）`,
  );

  if (failed) {
    console.error(`\n${failed} 项失败`);
    process.exit(1);
  }
  console.log("\n全部通过");
}

void main();
