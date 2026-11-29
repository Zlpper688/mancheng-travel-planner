"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import HistoryCity from "@/components/HistoryCity";
import { loadJournals, type VisitedPlace } from "@/lib/journal";

const CUBE_COLORS = ["#6da98a", "#d58b61", "#d4b66f", "#7897ad", "#b77b79"];

function checkedInLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "日期未知";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
  }).format(date);
}

export default function HistoryApp() {
  const [places, setPlaces] = useState<VisitedPlace[] | null>(null);

  useEffect(() => {
    const visited = loadJournals().flatMap(
      (journal) => journal.visitedPlaces ?? [],
    );
    visited.sort((a, b) => b.checkedInAt.localeCompare(a.checkedInAt));
    setPlaces(visited);
  }, []);

  const cities = useMemo(
    () => new Set((places ?? []).map((place) => place.city)).size,
    [places],
  );

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-20 pt-8 sm:px-6 sm:pt-12">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="text-meta tracking-[0.18em] text-jade">
            漫城 · 旅行历史
          </p>
          <h1 className="mt-2 font-serif text-[30px] leading-tight text-ink sm:text-[38px]">
            把去过的地方，建成一座城
          </h1>
          <p className="mt-3 max-w-xl text-body leading-relaxed text-ink-soft">
            每打卡一个景点，就为你的旅行城市添上一块立方体。这里的每一块，
            都是你亲自走过的地方。
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/journal"
            className="rounded-full border border-line bg-card px-4 py-2 text-body text-ink-soft transition hover:border-jade/40 hover:text-jade"
          >
            旅行记录
          </Link>
          <Link
            href="/"
            className="rounded-full bg-jade px-4 py-2 text-body font-medium text-paper shadow-soft transition hover:brightness-105"
          >
            继续规划
          </Link>
        </div>
      </header>

      <section className="mt-8 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-line/70 bg-card px-5 py-4 shadow-soft">
          <p className="text-meta text-ink-faint">我的打卡</p>
          <p className="mt-1 font-serif text-[28px] text-ink">
            {places === null ? "—" : places.length}
            <span className="ml-1 text-body text-ink-soft">处</span>
          </p>
        </div>
        <div className="rounded-2xl border border-line/70 bg-card px-5 py-4 shadow-soft">
          <p className="text-meta text-ink-faint">走过的城市</p>
          <p className="mt-1 font-serif text-[28px] text-ink">
            {places === null ? "—" : cities}
            <span className="ml-1 text-body text-ink-soft">座</span>
          </p>
        </div>
        <div className="rounded-2xl border border-line/70 bg-card px-5 py-4 shadow-soft">
          <p className="text-meta text-ink-faint">城市积木</p>
          <p className="mt-1 font-serif text-[28px] text-ink">
            {places === null ? "—" : places.length}
            <span className="ml-1 text-body text-ink-soft">块</span>
          </p>
        </div>
      </section>

      <section className="mt-6 overflow-hidden rounded-[28px] bg-[#1d302d] shadow-lift">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 text-paper sm:px-7 sm:pt-6">
          <div>
            <p className="text-meta tracking-[0.16em] text-[#c5d2be]/70">
              YOUR TRAVEL CITY
            </p>
            <h2 className="mt-1 font-serif text-[22px]">
              {places === null
                ? "正在整理你的足迹…"
                : places.length
                  ? "每一块，都是一段回忆"
                  : "你的城市正等待第一块积木"}
            </h2>
          </div>
          {places?.length ? (
            <span className="rounded-full border border-white/15 px-3 py-1 text-micro text-[#d3dfd1]/75">
              拖动旋转 · {places.length} 个立方体
            </span>
          ) : null}
        </div>

        <div className="relative mx-3 mt-4 h-[340px] overflow-hidden rounded-2xl sm:mx-5 sm:h-[480px]">
          {places === null ? null : <HistoryCity places={places} />}
          {places?.length === 0 ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-5 z-10 text-center text-paper">
              <p className="font-serif text-[18px]">这里还空着</p>
              <p className="mt-1 text-meta text-[#d3dfd1]/75">
                去旅行记录里展开行程，为到访的景点打卡
              </p>
            </div>
          ) : null}
        </div>

        {places?.length === 0 ? (
          <div className="px-5 pb-6 pt-4 text-center">
            <Link
              href="/journal"
              className="inline-flex rounded-full bg-[#e4c28f] px-5 py-2.5 text-body font-medium text-[#273b34] transition hover:brightness-105"
            >
              去旅行记录打卡
            </Link>
          </div>
        ) : null}
      </section>

      {places?.length ? (
        <section className="mt-8">
          <div className="flex items-end justify-between gap-3">
            <div>
              <p className="text-meta text-jade">CUBE ARCHIVE</p>
              <h2 className="mt-1 font-serif text-[22px] text-ink">
                最近留下的足迹
              </h2>
            </div>
            <Link
              href="/journal"
              className="text-meta text-jade underline-offset-4 hover:underline"
            >
              管理打卡
            </Link>
          </div>
          <ol className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {places.map((place, index) => (
              <li
                key={`${place.id}-${index}`}
                className="flex items-center gap-3 rounded-2xl border border-line/70 bg-card px-4 py-3 shadow-soft"
              >
                <span
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-micro font-medium text-paper shadow-soft"
                  style={{
                    backgroundColor: CUBE_COLORS[index % CUBE_COLORS.length],
                  }}
                  aria-hidden="true"
                >
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body font-medium text-ink">
                    {place.name}
                  </p>
                  <p className="mt-0.5 truncate text-meta text-ink-faint">
                    {place.city} · {checkedInLabel(place.checkedInAt)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </main>
  );
}
