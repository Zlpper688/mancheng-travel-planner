/**
 * 「当前该渲染哪一页」的唯一判定。
 *
 * 为什么要单独一个纯函数：这段逻辑以前写在 PlannerApp 的 JSX 里，长这样——
 *
 *   {!plan ? <PlanPanel/> : view === "workspace" && wide ? … : view === "todo" ? …}
 *
 * 于是「有没有行程」被放在了最外层：没行程时，不管竖栏点了哪一项，内容区都是
 * 那张「生成行程」的卡片。图鉴明明不需要行程（它就是用来挑点的），却被一起
 * 挡住了；逐日/待办/诊断更干脆，直接 disabled。用户的说法是「这几个按钮没用了」。
 *
 * 现在的顺序：
 *   1. 图鉴永远能进（它不读 PlanResult）；
 *   2. 概览没行程时给「开始安排」的一页式设置（SetupFlow）——只问城市和天数，
 *      其余收在「更多设置」里；不再是一张「生成行程」的卡（那张卡等于什么也没问，
 *      直接拿默认值排），也不再是 2026-11 那版的三步向导；
 *   3. 逐日/待办/诊断没行程时给「先排一版」的落地页（NeedsPlan），而不是空白；
 *   4. 有行程再按视图分派，逐日在 xl 是工作台、窄屏是页签版。
 *
 * 放进 lib 是为了能被 scripts/check-nav.ts 直接断言：这是导航能不能用的根逻辑，
 * 不该只靠读源码里 JSX 的先后顺序来判断对错。
 */
export type AppView = "overview" | "workspace" | "catalog" | "todo" | "health";

export type ViewTarget =
  | "catalog"
  | "overview"
  | "setup"
  | "needsPlan"
  | "dayWorkspace"
  | "dayTabs"
  | "todo"
  | "health";

export function resolveViewTarget(
  view: AppView,
  hasPlan: boolean,
  wide: boolean,
): ViewTarget {
  // 图鉴不读行程：没排过也该能先去挑地方。
  if (view === "catalog") return "catalog";
  if (view === "overview") return hasPlan ? "overview" : "setup";
  // 剩下的三页都读 PlanResult，没行程时给落地页而不是空壳。
  if (!hasPlan) return "needsPlan";
  if (view === "workspace") return wide ? "dayWorkspace" : "dayTabs";
  if (view === "todo") return "todo";
  return "health";
}
