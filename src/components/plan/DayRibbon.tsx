"use client";

/**
 * 一天的密度条：游览 / 吃饭 / 在路上 / 缓冲 / 空档，按真实时间比例铺满一格。
 *
 * 从 DayWorkspace 里拆出来——概览页的「每一天」也要用它，而且两处必须用
 * **同一把尺子**：轴的范围取全部天数的最小出门到最大回店，换算成同一个
 * 时间窗口。否则概览上的条和逐日页的条长度对不上，用户会以为换了一版行程。
 */
import { useMemo } from "react";

import type { PlanResult } from "@/lib/types";
import { cn } from "../ui";

type BlockKind = "sight" | "meal" | "cafe" | "leg" | "buffer" | "gap";

interface RibbonBlock {
  from: number;
  to: number;
  kind: BlockKind;
}

const pad = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(Math.round(minute % 60)).padStart(2, "0")}`;

export default function DayRibbon({
  plan,
  dayIndex,
  /** 图例：概览里只在页面底部出现一次，逐日页每天都有。 */
  legend = true,
  /** 时间刻度：概览的日卡里要，小尺寸场合可以关掉。 */
  axis = true,
  className,
}: {
  plan: PlanResult;
  dayIndex: number;
  legend?: boolean;
  axis?: boolean;
  className?: string;
}) {
  const day = plan.days[dayIndex - 1];
  const built = useMemo(() => {
    if (!day) return null;
    const allStart = Math.min(...plan.days.map((d) => d.startMin));
    const allEnd = Math.max(...plan.days.map((d) => d.endMin));
    const ax0 = Math.floor(allStart / 60) * 60 - 30;
    const ax1 = Math.ceil(allEnd / 60) * 60 + 30;
    const pct = (m: number) => ((m - ax0) / (ax1 - ax0)) * 100;
    const out: Array<RibbonBlock & { left: number; width: number }> = [];
    let prev = ax0;
    const push = (from: number, to: number, kind: BlockKind) => {
      if (to <= from) return;
      if (from > prev) {
        out.push({ from: prev, to: from, kind: "buffer", left: pct(prev), width: pct(from) - pct(prev) });
      }
      out.push({ from, to, kind, left: pct(from), width: pct(to) - pct(from) });
      prev = to;
    };
    let cursor = day.startMin;
    day.stops.forEach((stop, i) => {
      const leg = day.legs[i];
      if (!leg) return;
      push(cursor, leg.departMin, "buffer");
      push(leg.departMin, leg.arriveMin, "leg");
      push(leg.arriveMin, stop.startMin, stop.startMin - leg.arriveMin >= 45 ? "gap" : "buffer");
      push(stop.startMin, stop.endMin, stop.kind);
      cursor = stop.endMin;
    });
    const back = day.legs[day.stops.length];
    if (back) {
      push(cursor, back.departMin, "buffer");
      push(back.departMin, back.arriveMin, "leg");
    }
    const ticks: number[] = [];
    for (let h = Math.ceil(ax0 / 60); h <= Math.floor(ax1 / 60); h += 2) ticks.push(h);
    return { blocks: out, ax0, ax1, ticks };
  }, [plan, day]);

  if (!day || !built) return null;
  const { blocks, ax0, ax1, ticks } = built;
  const color = (kind: BlockKind) =>
    kind === "leg"
      ? "var(--color-line)"
      : kind === "buffer"
        ? "var(--color-paper-deep)"
        : kind === "meal" || kind === "cafe"
          ? "#B8860F"
          : day.color;

  return (
    <div className={className}>
      {/*
        绝对定位而不是 flex：早先这里是 `display:flex` + 每个块 `margin-left: X%`。
        预算里 margin 是百分比、width 也是百分比，一堆 25% + 3.8% + ... 加起来
        远超 100%，flex 于是把所有块压缩到 0 宽——整条只剩容器的浅灰底。
        「按真实时间比例的密度条」就这么静默地什么都没画出来，刻度还在，
        看着像「今天很空」。改成绝对定位后，百分比只跟同一个包含块比，不再互相挤压。
      */}
      <div className="relative h-5 overflow-hidden rounded bg-paper-deep">
        {blocks.map((block, i) => (
          <span
            key={i}
            title={`${pad(block.from)}–${pad(block.to)}`}
            className={cn("absolute inset-y-0", block.kind === "gap" && "gap-stripes")}
            style={{
              left: `${block.left}%`,
              width: `${Math.max(0.4, block.width)}%`,
              background: color(block.kind),
            }}
          />
        ))}
      </div>
      {axis ? (
        <div className="relative mt-1 h-4 text-micro text-ink-faint">
          {ticks.map((h) => (
            <span
              key={h}
              className="tnum absolute -translate-x-1/2"
              style={{ left: `${((h * 60 - ax0) / (ax1 - ax0)) * 100}%` }}
            >
              {String(h).padStart(2, "0")}
            </span>
          ))}
        </div>
      ) : null}
      {legend ? (
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 border-t border-line/70 pt-1.5 text-micro text-ink-faint">
          <span className="flex items-center gap-1.5">
            <i className="h-2.5 w-2.5 rounded-sm" style={{ background: day.color }} />游览
          </span>
          <span className="flex items-center gap-1.5">
            <i className="h-2.5 w-2.5 rounded-sm bg-[#B8860F]" />吃饭
          </span>
          <span className="flex items-center gap-1.5">
            <i className="h-2.5 w-2.5 rounded-sm bg-line" />在路上
          </span>
          <span className="flex items-center gap-1.5">
            <i className="h-2.5 w-2.5 rounded-sm bg-paper-deep" />缓冲
          </span>
          <span className="flex items-center gap-1.5">
            <i className="gap-stripes h-2.5 w-2.5 rounded-sm" />空档 ≥45 分
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** 图例单列一份：概览页把五个颜色说明放在日卡列表下方，避免每张卡重复一遍。 */
export function DayRibbonLegend() {
  return (
    <div className="flex flex-wrap gap-x-3.5 gap-y-1 text-micro text-ink-faint">
      <span className="flex items-center gap-1.5">
        <i className="h-2.5 w-2.5 rounded-sm bg-ink-faint" />游览（颜色跟当天线路）
      </span>
      <span className="flex items-center gap-1.5">
        <i className="h-2.5 w-2.5 rounded-sm bg-[#B8860F]" />吃饭
      </span>
      <span className="flex items-center gap-1.5">
        <i className="h-2.5 w-2.5 rounded-sm bg-line" />在路上
      </span>
      <span className="flex items-center gap-1.5">
        <i className="h-2.5 w-2.5 rounded-sm bg-paper-deep" />缓冲
      </span>
      <span className="flex items-center gap-1.5">
        <i className="gap-stripes h-2.5 w-2.5 rounded-sm" />空档 ≥45 分
      </span>
    </div>
  );
}
