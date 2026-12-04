"use client";

/**
 * 左侧竖导航（视觉方案 §3 外壳）。
 *
 * 为什么要这一栏：原先视图切换是内容区上方的一排胶囊（行程方案 / 逐日工作台 /
 * 景点图鉴），它飘在第二列上，既不对齐任何东西，也没有位置放第四、第五个视图。
 * 改成设计稿里的 68px 竖栏后，视图是一等公民：固定位置、永远可点、能加新页。
 *
 * 只有 xl（≥1280px）挂这一栏：更窄的屏幕横向空间不够三栏，用回原有的顶部胶囊
 * 与手机底栏（见 PlannerApp）。栏里每一项都对应真实页面，没有占位项。
 */
import Link from "next/link";

import { Icon } from "./Icon";
import { cn } from "./ui";
import type { AppView } from "@/lib/view-target";

/** 视图 id 与「该渲染哪一页」的判定在 lib/view-target.ts，这里只做导航。 */
export type { AppView };

interface RailEntry {
  id: AppView;
  label: string;
  icon: string;
  hint: string;
  /** 这一页读的是 PlanResult：没行程时点进去是「先排一版」的落地页，而不是灰掉。 */
  needsPlan?: boolean;
}

/**
 * 顺序即语义：概览（开始安排 / 总览）→ 图鉴（选点，排线**前**的动作）
 * → 逐日 / 待办 / 诊断（排线**后**的结果页）。
 *
 * 复诊指出图鉴原来夹在「概览、逐日」两个结果页中间，而它其实是排线之前要做的事——
 * 于是把它提到第 2 位：还没生成时，视线就是「先选点、再出结果」。
 */
const PRIMARY: RailEntry[] = [
  {
    id: "overview",
    label: "概览",
    icon: "layout",
    hint: "整趟行程：每天的样子、两版对比、行前待办、必去点覆盖、住哪、预算",
  },
  { id: "catalog", label: "图鉴", icon: "compass", hint: "这座城有哪些地方值得去，选好再排" },
  { id: "workspace", label: "逐日", icon: "list", hint: "一天的时间轴 + 地图 + 站点细节", needsPlan: true },
  { id: "todo", label: "待办", icon: "checklist", hint: "行前要订的票、要预约的馆、要带的证件", needsPlan: true },
  { id: "health", label: "诊断", icon: "activity", hint: "引擎体检：哪里不合常理、为什么这么排", needsPlan: true },
];

const RAIL_ITEM =
  "relative flex w-14 flex-col items-center gap-[3px] rounded-lg px-0 pb-1 pt-1.5 text-meta leading-[1.2] transition";

export default function AppRail({
  view,
  onView,
  hasPlan,
  accent,
  pickedCount = 0,
  onPrefs,
}: {
  view: AppView;
  onView: (view: AppView) => void;
  hasPlan: boolean;
  /** 图鉴里已经勾选的点数，挂在「图鉴」上做角标——不这么标，用户根本想不起来还有这一步。 */
  pickedCount?: number;
  /** 当前那一天的线路色，用作选中项的指示条（设计稿里跟日期走）。 */
  accent?: string;
  /** 打开「调整偏好」抽屉：xl 以上这一栏是唯一入口，偏好面板默认收起来。 */
  onPrefs: () => void;
}) {
  const bar = accent ?? "var(--color-accent)";
  return (
    <nav
      aria-label="主导航"
      className="sticky top-0 hidden h-screen w-[68px] shrink-0 flex-col items-center gap-1 bg-ink py-3 text-paper/60 xl:flex"
    >
      <Link
        href="/"
        title="漫城 · 回首页"
        className="mb-3 grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent font-serif text-h3 text-paper"
      >
        漫
        <span className="sr-only">漫城</span>
      </Link>

      {PRIMARY.map((item) => {
        const active = view === item.id;
        // 缺行程时这一项**不 disable**：disable 的按钮就是「点了没反应」。
        // 点进去会落到「先排一版」的落地页（逐日/待办/诊断共用 NeedsPlan），
        // 那一页说清这页是干什么的，并直接给「生成」按钮。
        const pending = Boolean(item.needsPlan) && !hasPlan;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onView(item.id)}
            aria-current={active ? "page" : undefined}
            title={
              pending ? "还没有行程：点进去可以先排一版" : item.hint
            }
            className={cn(
              RAIL_ITEM,
              active
                ? "bg-paper/[0.14] text-paper"
                : "text-paper/60 hover:bg-paper/[0.08] hover:text-paper",
              pending && !active && "text-paper/45",
            )}
          >
            {active ? (
              <span
                aria-hidden
                className="absolute -left-1.5 bottom-2 top-2 w-[3px] rounded-full"
                style={{ background: bar }}
              />
            ) : null}
            <Icon name={item.icon} size={20} strokeWidth={1.7} />
            <span>{item.label}</span>
            {item.id === "catalog" ? (
              pickedCount > 0 ? (
                <span className="absolute right-0.5 top-0.5 min-w-[16px] rounded-full bg-accent px-1 text-center text-micro leading-[14px] text-white">
                  {pickedCount}
                </span>
              ) : (
                <span
                  aria-hidden
                  className="absolute right-1.5 top-2 h-1.5 w-1.5 rounded-full bg-accent/80"
                />
              )
            ) : null}
          </button>
        );
      })}

      <div className="flex-1" />

      <span aria-hidden className="my-2 h-px w-7 bg-paper/15" />

      <Link href="/journal" title="旅行记录：去过哪、花了多少、怎么再来一遍" className={cn(RAIL_ITEM, "text-paper/60 hover:bg-paper/[0.08] hover:text-paper")}>
        <Icon name="footprints" size={20} strokeWidth={1.7} />
        <span>记录</span>
      </Link>
      <Link href="/chat" title="对话定制：像聊天一样说需求，直接排出路线" className={cn(RAIL_ITEM, "text-paper/60 hover:bg-paper/[0.08] hover:text-paper")}>
        <Icon name="sparkles" size={20} strokeWidth={1.7} />
        <span>对话</span>
      </Link>
      <button
        type="button"
        onClick={onPrefs}
        title="调整偏好：城市、住处、天数、节奏、预算"
        className={cn(RAIL_ITEM, "text-paper/60 hover:bg-paper/[0.08] hover:text-paper")}
      >
        <Icon name="settings" size={20} strokeWidth={1.7} />
        <span>设置</span>
      </button>
    </nav>
  );
}
