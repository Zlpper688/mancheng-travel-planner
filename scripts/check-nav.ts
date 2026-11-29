/**
 * 导航可用性的回归（npx tsx scripts/check-nav.ts）。
 *
 * 这组断言来自一个真实故障：没排出行程时点竖栏，图鉴高亮了、地图也换了模式，
 * 内容区却仍是「生成行程」那张卡；逐日/待办/诊断干脆是灰的。用户的原话是
 * 「这几个按钮就没用了」。根因是视图分发被 `!plan ? <PlanPanel/>` 整体兜住，
 * 外加竖栏给这三项加了 disabled。
 *
 * 所以这里盯两件事：
 *
 *   1. resolveViewTarget 的映射：图鉴永远能进；概览没行程是引导卡；另外三页
 *      没行程是落地页（needsPlan）而不是空白；有行程再按视图分派。
 *   2. 结构护栏：竖栏的主导航不许出现 `disabled` —— 灰掉的按钮就是「点了没反应」，
 *      该做的是给一个说清状况、带出口的页面。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { resolveViewTarget, type AppView } from "../src/lib/view-target";

let failed = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  }
}

const VIEWS: AppView[] = ["overview", "workspace", "catalog", "todo", "health"];

console.log("\n导航目标映射");
{
  // 没行程：只有这三条路可走，一条都不能是空壳。
  ok("没行程也能进图鉴", resolveViewTarget("catalog", false, true) === "catalog");
  ok("没行程进概览 → 引导卡", resolveViewTarget("overview", false, true) === "overviewEmpty");
  for (const view of ["workspace", "todo", "health"] as const) {
    for (const wide of [true, false]) {
      ok(
        `没行程进 ${view} → 落地页（wide=${wide}）`,
        resolveViewTarget(view, false, wide) === "needsPlan",
      );
    }
  }

  // 有行程：按视图分派，逐日还要看宽窄。
  ok("有行程进概览", resolveViewTarget("overview", true, true) === "overview");
  ok("有行程进图鉴", resolveViewTarget("catalog", true, true) === "catalog");
  ok("有行程 xl 进逐日 → 工作台", resolveViewTarget("workspace", true, true) === "dayWorkspace");
  ok("有行程窄屏进逐日 → 页签版", resolveViewTarget("workspace", true, false) === "dayTabs");
  ok("有行程进待办", resolveViewTarget("todo", true, true) === "todo");
  ok("有行程进诊断", resolveViewTarget("health", true, true) === "health");

  // 穷举：任何 view × 任何宽窄，没行程时都不能落到「需要行程」的页面组件上。
  const allowed = new Set(["catalog", "overviewEmpty", "needsPlan"]);
  const leaks = VIEWS.flatMap((view) =>
    [true, false]
      .map((wide) => ({ view, wide, target: resolveViewTarget(view, false, wide) }))
      .filter((item) => !allowed.has(item.target)),
  );
  ok(
    "没行程时不会渲染需要行程的页面",
    leaks.length === 0,
    leaks.map((item) => `${item.view}/${item.wide}→${item.target}`).join(", "),
  );
}

console.log("\n结构护栏");
{
  const rail = readFileSync(join(process.cwd(), "src/components/AppRail.tsx"), "utf8");
  const primary = rail.slice(rail.indexOf("PRIMARY.map"), rail.indexOf("<div className=\"flex-1\""));

  ok("竖栏主项没有 disabled 属性", !/\bdisabled=/.test(primary), "灰掉的按钮就是「点了没反应」");
  ok(
    "换页时不再依赖「有没有行程」来决定能不能点",
    !/hasPlan\s*&&/.test(primary.replace(/pending\s*=.*\n/, "")),
    "pending 只用于提示文案，不该参与禁用",
  );

  const app = readFileSync(join(process.cwd(), "src/components/PlannerApp.tsx"), "utf8");
  ok(
    "视图分发用的是 resolveViewTarget",
    app.includes("resolveViewTarget(view, Boolean(plan), wide)"),
  );
  ok(
    "分发里没有 `!plan` 兜底分支",
    !/\{\s*!plan\s*\?/.test(app),
    "`!plan ? …` 会把所有视图一起兜住",
  );

  // 遮罩的两条命门：不许盖竖栏（否则导航点不动），点它必须有反应（否则像坏了）。
  const maskStart = app.indexOf("{(prefsOpen || guideActive) && wide ?");
  const maskBlock = maskStart >= 0 ? app.slice(maskStart, maskStart + 700) : "";
  ok("找到了抽屉遮罩的渲染块", maskStart >= 0, "遮罩写法变了，这条断言要跟着改");
  ok(
    "遮罩不盖竖栏",
    /xl:left-\[68px\]/.test(maskBlock),
    "全屏 z-40 遮罩会把「逐日 / 图鉴 / 待办 / 诊断」压在下面，点了毫无反应",
  );
  ok(
    "点遮罩能收掉向导",
    /if\s*\(\s*guideActive\s*\)\s*finishGuide\(\)/.test(maskBlock),
    "向导期间 onClick 只关 prefsOpen，等于点了一片没有反应的地方",
  );
  ok(
    "换页时会收掉向导",
    /if\s*\(\s*guideActive\s*\)\s*finishGuide\(\)/.test(app),
    "向导抽屉是 fixed 的，换页不收会一直压住左半边",
  );
}

if (failed) {
  console.error(`\n导航检查失败：${failed} 条`);
  process.exit(1);
}
console.log("\n导航检查通过：图鉴永远能进，缺行程的页给落地页而不是空白。");
