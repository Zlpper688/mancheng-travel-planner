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
  ok(
    "没行程进概览 → 一页式设置页",
    resolveViewTarget("overview", false, true) === "setup",
  );
  ok(
    "窄屏没行程也是一页式设置页",
    resolveViewTarget("overview", false, false) === "setup",
  );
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
  const allowed = new Set(["catalog", "setup", "needsPlan"]);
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

  // 遮罩的命门：不许盖竖栏（否则导航点不动），点它必须有反应（否则像坏了）。
  const maskStart = app.indexOf("{prefsOpen && wide ?");
  const maskBlock = maskStart >= 0 ? app.slice(maskStart, maskStart + 500) : "";
  ok("找到了抽屉遮罩的渲染块", maskStart >= 0, "遮罩写法变了，这条断言要跟着改");
  ok(
    "遮罩不盖竖栏",
    /xl:left-\[68px\]/.test(maskBlock),
    "全屏 z-40 遮罩会把「逐日 / 图鉴 / 待办 / 诊断」压在下面，点了毫无反应",
  );
  ok(
    "遮罩只在设置抽屉打开时出现",
    !/guideActive/.test(maskBlock) && !/guideStep/.test(maskBlock),
    "向导期间再铺一层全屏遮罩，就是「整站点了没反应」的老毛病",
  );

  // 设置不能再只藏在竖栏底下的抽屉里：没行程时主区就是「开始安排」那一页。
  ok(
    "没行程时主区渲染「开始安排」页",
    /target === "setup"\s*\?\s*\(?\s*<SetupFlow/.test(app),
    "概览没行程却只给一张「生成行程」的卡，等于用默认值替用户做了决定",
  );
  ok(
    "向导不再塞在侧栏 aside 里",
    !/guideActive\s*\?/.test(app),
    "aside 里的向导要靠全屏遮罩才立得住，那层遮罩就是点不动的元凶",
  );
}

console.log("\n图鉴的位置与可见性（复诊 B + 用户要求「图鉴要比直接排更显眼」）");
{
  const rail = readFileSync(join(process.cwd(), "src/components/AppRail.tsx"), "utf8");
  const catalogAt = rail.indexOf('id: "catalog"');
  const workspaceAt = rail.indexOf('id: "workspace"');
  ok(
    "图鉴排在逐日之前",
    catalogAt > 0 && workspaceAt > 0 && catalogAt < workspaceAt,
    "图鉴是排线前的动作，夹在逐日/待办这些结果页中间就没人会想到先点它",
  );
  ok(
    "竖栏图鉴带角标（挑了几个随时看得见）",
    /pickedCount/.test(rail) && /item\.id === "catalog"/.test(rail),
  );

  const flow = readFileSync(
    join(process.cwd(), "src/components/setup/SetupFlow.tsx"),
    "utf8",
  );
  ok("开始安排页有一等公民的图鉴入口", /onOpenCatalog/.test(flow));
  ok(
    "图鉴入口是实心强调按钮，不是普通次要按钮",
    /variant="jade"/.test(flow),
    "用户明确说过怕看不到图鉴；次要按钮不足以把它顶出来",
  );
  ok(
    "底部操作条常驻图鉴入口",
    /variant="jadeSoft"/.test(flow),
    "滚动到哪儿都能一步进图鉴",
  );
  ok(
    "开始安排页没有三步向导残留",
    !/guideStep|onStep=|共 3 步/.test(flow),
    "复诊：首次要回答 8 个问题才看到结果，第 3 步「确认」纯重复",
  );
}

if (failed) {
  console.error(`\n导航检查失败：${failed} 条`);
  process.exit(1);
}
console.log("\n导航检查通过：图鉴永远能进，缺行程的页给落地页而不是空白。");
