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

export type AppView = "overview" | "workspace" | "catalog" | "todo" | "health";

interface RailEntry {
  id: AppView;
  label: string;
  icon: string;
  hint: string;
  /** 没排出行程时不可点：这几个页读的都是 PlanResult。 */
  needsPlan?: boolean;
}

const PRIMARY: RailEntry[] = [
  {
    id: "overview",
    label: "概览",
    icon: "layout",
    hint: "整趟行程：每天的样子、两版对比、行前待办、必去点覆盖、住哪、预算",
  },
  { id: "workspace", label: "逐日", icon: "list", hint: "一天的时间轴 + 地图 + 站点细节", needsPlan: true },
  { id: "catalog", label: "图鉴", icon: "compass", hint: "这座城有哪些地方值得去，选好再排" },
  { id: "todo", label: "待办", icon: "checklist", hint: "行前要订的票、要预约的馆、要带的证件", needsPlan: true },
  { id: "health", label: "诊断", icon: "activity", hint: "引擎体检：哪里不合常理、为什么这么排", needsPlan: true },
];

const RAIL_ITEM =
  "relative flex w-14 flex-col items-center gap-[3px] rounded-[10px] px-0 pb-1 pt-1.5 text-micro leading-[1.2] transition";

export default function AppRail({
  view,
  onView,
  hasPlan,
  accent,
  onPrefs,
}: {
  view: AppView;
  onView: (view: AppView) => void;
  hasPlan: boolean;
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
        className="mb-3 grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-accent font-serif text-h3 text-paper"
      >
        漫
        <span className="sr-only">漫城</span>
      </Link>

      {PRIMARY.map((item) => {
        const disabled = Boolean(item.needsPlan) && !hasPlan;
        const active = view === item.id;
        return (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            onClick={() => onView(item.id)}
            aria-current={active ? "page" : undefined}
            title={disabled ? "先排出一版行程，这一页才有内容" : item.hint}
            className={cn(
              RAIL_ITEM,
              active
                ? "bg-paper/[0.14] text-paper"
                : "text-paper/60 hover:bg-paper/[0.08] hover:text-paper",
              disabled && "cursor-not-allowed opacity-35 hover:bg-transparent",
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
