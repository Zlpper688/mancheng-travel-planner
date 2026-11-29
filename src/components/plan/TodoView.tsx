"use client";

/**
 * 行前待办（设计稿竖栏里的「待办」）。
 *
 * 这一页只做一件事：把「不去办就进不去」和「到了再说」分开。
 * 数据全部来自 collectBookings(plan) 与 lodging 建议，不额外造条目——
 * 待办清单最怕的是「列了一堆不需要办的事」，用户看两次就不看了。
 */
import { useMemo } from "react";

import { collectBookings, navUrl, ticketSearchUrl, type BookingItem } from "@/lib/booking";
import type { Place, PlanResult } from "@/lib/types";
import { Icon } from "../Icon";
import { cn } from "../ui";

export default function TodoView({
  plan,
  city,
  hotelName,
  loading,
}: {
  plan: PlanResult;
  city: string;
  hotelName: string;
  loading: boolean;
}) {
  const { must, buy, places, dayColors } = useMemo(() => {
    const items = collectBookings(plan, city);
    const map = new Map<string, Place>();
    const colors = new Map<number, string>();
    for (const day of plan.days) {
      colors.set(day.index, day.color);
      for (const stop of day.stops) map.set(stop.place.id, stop.place);
    }
    return {
      must: items.filter((item) => item.needsReservation),
      buy: items.filter((item) => !item.needsReservation),
      places: map,
      dayColors: colors,
    };
  }, [plan, city]);

  const bases = plan.lodging?.bases ?? [];
  const tips = (plan.tips ?? []).filter((tip) => tip.kind !== "booking");

  const card = (item: BookingItem) => {
    const place = places.get(item.placeId);
    const color = dayColors.get(item.day) ?? "var(--color-accent)";
    const ticket = place ? ticketSearchUrl(place, city) : null;
    return (
      <li key={`${item.placeId}-${item.day}`} className="rounded-xl border border-line bg-card p-3">
        <div className="flex items-start gap-2.5">
          <span
            className="mt-0.5 grid h-6 shrink-0 place-items-center rounded px-1.5 text-micro font-semibold text-paper"
            style={{ background: color }}
          >
            D{item.day}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-body-lg font-semibold leading-snug text-ink">{item.placeName}</p>
            <p className="mt-0.5 text-micro text-ink-faint">
              {item.dayDate} · {item.booking}
            </p>
            {item.note ? (
              <p className="mt-1 text-micro leading-relaxed text-ink-soft">{item.note}</p>
            ) : null}
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ticket ? (
                <a
                  href={ticket}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-micro text-ink-soft transition hover:border-accent/40 hover:text-accent"
                >
                  <Icon name="ticket" size={11} />
                  查票 / 预约入口
                </a>
              ) : null}
              {place ? (
                <a
                  href={navUrl(place)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-micro text-ink-soft transition hover:border-accent/40 hover:text-accent"
                >
                  <Icon name="map-pin" size={11} />
                  看位置
                </a>
              ) : null}
            </div>
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-[1180px]">
      <header className="border-b border-line pb-4">
        <p className="text-micro tracking-[0.24em] text-ink-faint">行前 · 待办</p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="font-serif text-display leading-[1.15] text-ink">出发前要办的事</h2>
          {loading ? (
            <span className="flex items-center gap-1.5 text-micro text-ink-faint">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-line border-t-accent" />
              正在按新偏好重排…
            </span>
          ) : null}
        </div>
        <p className="mt-2 max-w-[62ch] text-meta leading-relaxed text-ink-soft">
          按「闸口」排，不按天数：没有预约就进不去的放最前面。
          {must.length
            ? `这一版有 ${must.length} 件必须提前约，其余 ${buy.length} 处到了现场或线上买票即可。`
            : buy.length
              ? `没有必须提前约的地方，${buy.length} 处现场买票即可。`
              : "这一版没有需要提前订票的地方。"}
        </p>
      </header>

      <div className="mt-4 grid gap-3.5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="space-y-3.5">
          <section>
            <h3 className="mb-2 flex items-center gap-2 text-h3 font-semibold text-ink">
              <Icon name="alert" size={16} className="text-amber" />
              必须提前办
              <span className="tnum rounded-full bg-amber-soft px-2 py-0.5 text-micro font-medium text-amber">
                {must.length}
              </span>
            </h3>
            {must.length ? (
              <ul className="space-y-2">{must.map(card)}</ul>
            ) : (
              <p className="rounded-xl border border-dashed border-line bg-card/60 px-3 py-3 text-meta text-ink-faint">
                这条行程没有「不预约就进不去」的地方。
              </p>
            )}
          </section>

          <section>
            <h3 className="mb-2 flex items-center gap-2 text-h3 font-semibold text-ink">
              <Icon name="ticket" size={16} className="text-ink-faint" />
              到了再买
              <span className="tnum rounded-full bg-paper-deep px-2 py-0.5 text-micro font-medium text-ink-faint">
                {buy.length}
              </span>
            </h3>
            {buy.length ? (
              <ul className="space-y-2">{buy.map(card)}</ul>
            ) : (
              <p className="rounded-xl border border-dashed border-line bg-card/60 px-3 py-3 text-meta text-ink-faint">
                没有需要现场买票的点位。
              </p>
            )}
          </section>
        </div>

        <aside className="space-y-3.5">
          <section className="rounded-2xl border border-line bg-card p-3.5">
            <h3 className="flex items-center gap-2 text-meta font-semibold text-ink">
              <Icon name="bed" size={14} className="text-ink-faint" />
              先定住处
            </h3>
            {bases.length ? (
              <ul className="mt-2 space-y-2">
                {bases.map((base) => (
                  <li key={base.id} className="border-t border-line pt-2 first:border-t-0 first:pt-0">
                    <p className="flex items-baseline justify-between gap-2">
                      <b className="text-meta font-semibold text-ink">{base.name}</b>
                      <span className="tnum shrink-0 text-micro text-ink-faint">
                        {base.nights.length ? `第 ${base.nights.join("、")} 晚` : "—"}
                      </span>
                    </p>
                    <p className="mt-0.5 text-micro leading-relaxed text-ink-soft">{base.reason}</p>
                    {base.tradeoff ? (
                      <p className="mt-0.5 text-micro leading-relaxed text-ink-faint">{base.tradeoff}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-micro leading-relaxed text-ink-soft">
                这趟按「{hotelName}」出发排的，住处按你定的算，不再另给建议。
              </p>
            )}
            <p className="mt-2 text-micro leading-relaxed text-ink-faint">
              改住宿会重排全部路线：先定住处，再订票。
            </p>
          </section>

          {tips.length ? (
            <section className="rounded-2xl border border-line bg-card p-3.5">
              <h3 className="flex items-center gap-2 text-meta font-semibold text-ink">
                <Icon name="sparkles" size={14} className="text-ink-faint" />
                顺带提醒
              </h3>
              <ul className="mt-2 space-y-2">
                {tips.slice(0, 5).map((tip) => (
                  <li key={tip.id} className="border-t border-line pt-2 first:border-t-0 first:pt-0">
                    <b className={cn("text-micro font-semibold text-ink")}>{tip.title}</b>
                    <p className="mt-0.5 text-micro leading-relaxed text-ink-soft">{tip.body}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <p className="rounded-xl bg-paper-deep/70 p-3 text-micro leading-relaxed text-ink-faint">
            这里只列清单、给官方入口，不代办购买。开放时间、放票规则以景点公告为准；
            点「查票」跳的是搜索页，不是下单页。
          </p>
        </aside>
      </div>
    </div>
  );
}
