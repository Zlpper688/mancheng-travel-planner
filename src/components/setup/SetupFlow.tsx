"use client";

/**
 * 「开始安排」——主页面之前的三步。
 *
 * 为什么要有这一页：原来城市、日期、节奏全塞在竖栏最底下的「设置」抽屉里，
 * 第一次来的人看到的是地图 + 一张「生成行程」的卡，根本不知道还能选城市和日期；
 * 有人排完才发现在厦门，或者日期是今天。设置藏起来 = 等于没有。
 *
 * 所以把它提成主页面之前的三步，一次只问一件事：
 *   1. 去哪（城市 + 落脚点，住处可以不定）
 *   2. 怎么玩（几天、哪天走、几个人、什么节奏、想逛什么）
 *   3. 确认（把前提摊开看一眼，然后生成）
 *
 * 它不持有业务状态：所有选择都通过回调交给 PlannerApp，和抽屉共用同一套 state。
 * 这样「跳过」和「改完再生成」不会出现两份真值。
 */
import { useMemo, useState } from "react";

import {
  BUDGET_TIERS,
  PACES,
  STYLES,
  TRANSPORT_OPTIONS,
} from "@/lib/constants";
import { isDemoCity } from "@/lib/demo";
import { experiencesForCity, stylesForCity } from "@/lib/city-options";
import { EXPERIENCE_OPTIONS } from "@/lib/plan/experience-options";
import { todayISOLocal } from "@/lib/geo";
import type {
  BudgetTier,
  CityOption,
  ExperienceId,
  FixedPlace,
  PaceId,
  Place,
  StyleId,
  TransportPref,
} from "@/lib/types";

import GuideImport from "../GuideImport";
import { Icon } from "../Icon";
import { Spinner, Stepper, cn } from "../ui";
import { CityPicker, HotelPicker } from "./pickers";

const STEPS = [
  { id: 1 as const, title: "去哪", hint: "城市 · 落脚点" },
  { id: 2 as const, title: "怎么玩", hint: "天数 · 节奏 · 心愿" },
  { id: 3 as const, title: "确认", hint: "看一眼，开始安排" },
];

const FAR_DAY_OPTIONS: { value: number | null; label: string }[] = [
  { value: null, label: "自动" },
  { value: 0, label: "就近" },
  { value: 1, label: "1 天" },
  { value: 2, label: "2 天" },
  { value: 3, label: "3 天" },
];

/** 出发日 + 天数 →「11月30日 – 12月2日」。不依赖 Date 解析时区，按本地零点算。 */
function dateRange(startISO: string, days: number): string {
  if (!startISO) return "日期待定";
  const start = new Date(`${startISO}T00:00:00`);
  if (Number.isNaN(start.getTime())) return startISO;
  const end = new Date(start);
  end.setDate(start.getDate() + Math.max(0, days - 1));
  const fmt = (d: Date) => `${d.getMonth() + 1}月${d.getDate()}日`;
  const weekday = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][
    start.getDay()
  ];
  return days <= 1 ? `${fmt(start)} ${weekday}` : `${fmt(start)} – ${fmt(end)}`;
}

export interface SetupFlowProps {
  city: CityOption;
  hotel: Place | null;
  days: number;
  date: string;
  pace: PaceId;
  styles: StyleId[];
  experiences: ExperienceId[];
  transport: TransportPref;
  budgetTier: BudgetTier;
  adults: number;
  children: number;
  seniors: number;
  farDays: number | null;
  busy: boolean;
  picking: boolean;
  liveData: boolean;
  fixedCount: number;
  guideResetKey: number;
  step: 1 | 2 | 3;
  onStep: (step: 1 | 2 | 3) => void;
  onCityChange: (city: CityOption) => void;
  onHotelChange: (hotel: Place) => void;
  onHotelUndecided: () => void;
  onDaysChange: (days: number) => void;
  onDateChange: (date: string) => void;
  onPaceChange: (pace: PaceId) => void;
  onStyleToggle: (style: StyleId) => void;
  onExperienceToggle: (id: ExperienceId) => void;
  onTransportChange: (transport: TransportPref) => void;
  onBudgetChange: (tier: BudgetTier) => void;
  onAdultsChange: (count: number) => void;
  onChildrenChange: (count: number) => void;
  onSeniorsChange: (count: number) => void;
  onFarDaysChange: (value: number | null) => void;
  onTogglePick: () => void;
  onGenerate: () => void;
  /** 窄屏没有竖栏，「先去图鉴挑几个地方」得有个出口。 */
  onOpenCatalog: () => void;
  onGuideApply: (fixed: FixedPlace[], days: number) => void;
  onGuideClear: () => void;
}

export default function SetupFlow({
  city,
  hotel,
  days,
  date,
  pace,
  styles,
  experiences,
  transport,
  budgetTier,
  adults,
  children,
  seniors,
  farDays,
  busy,
  picking,
  liveData,
  fixedCount,
  guideResetKey,
  step,
  onStep,
  onCityChange,
  onHotelChange,
  onHotelUndecided,
  onDaysChange,
  onDateChange,
  onPaceChange,
  onStyleToggle,
  onExperienceToggle,
  onTransportChange,
  onBudgetChange,
  onAdultsChange,
  onChildrenChange,
  onSeniorsChange,
  onFarDaysChange,
  onTogglePick,
  onGenerate,
  onOpenCatalog,
  onGuideApply,
  onGuideClear,
}: SetupFlowProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // 内陆城市不出现「环海漫游」、也没有「海边 / 坐船」这两件事可勾。
  const styleOptions = stylesForCity(city.name);
  const experienceOptions = experiencesForCity(city.name);
  const minDate = todayISOLocal();
  const demoCity = isDemoCity(city.name);
  const party = adults + children + seniors;
  const guideHotel = useMemo<Place>(
    () =>
      hotel ?? {
        id: `center-${city.name}`,
        name: `${city.name}市中心`,
        category: "hotel",
        lat: city.lat,
        lng: city.lng,
        city: city.name,
        source: "demo",
      },
    [hotel, city.name, city.lat, city.lng],
  );
  const transportLabel =
    TRANSPORT_OPTIONS.find((option) => option.id === transport)?.label ?? "自动";

  return (
    <div className="mx-auto w-full max-w-[1180px] px-3 pb-28 pt-1 sm:px-4 lg:px-6">
      {/* ── 抬头：这是「开始安排」，不是仪表盘 ─────────────────── */}
      <header className="max-w-[720px]">
        <p className="text-micro tracking-[0.22em] text-accent">
          开始安排 · 第 {step} 步 / 共 3 步
        </p>
        <h1 className="mt-2 font-serif text-h1 leading-tight tracking-wide text-ink">
          {step === 1 ? "先去哪座城？" : step === 2 ? "打算怎么玩？" : "看一眼，就出发"}
        </h1>
        <p className="mt-2 text-meta leading-relaxed text-ink-soft">
          {step === 1
            ? "定下城市就能开始；住处还没定也没关系，漫城会按景点分布推荐落脚片区。"
            : step === 2
              ? "这些只决定第一版长什么样，排出来以后每一站都能换。"
              : "下面是这一版的前提。不满意就回上一步改，改完再生成。"}
        </p>
        <button
          type="button"
          onClick={onOpenCatalog}
          className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-card/70 px-3 py-1.5 text-micro text-ink-soft transition hover:border-ink/25 hover:text-ink lg:hidden"
        >
          <Icon name="compass" size={12} />
          先去图鉴挑几个地方
        </button>
      </header>

      {/* 步骤条：已走过的可点回去，没到的不可点 */}
      <nav aria-label="设置步骤" className="mt-5">
        <ol className="flex items-stretch gap-1.5">
          {STEPS.map((item) => {
            const done = item.id < step;
            const current = item.id === step;
            return (
              <li key={item.id} className="min-w-0 flex-1">
                <button
                  type="button"
                  disabled={!done}
                  onClick={() => onStep(item.id)}
                  aria-current={current ? "step" : undefined}
                  className={cn(
                    "group w-full rounded-xl border px-3 py-2 text-left transition",
                    current
                      ? "border-ink bg-ink text-paper"
                      : done
                        ? "border-line bg-card/70 text-ink hover:border-ink/30"
                        : "cursor-default border-line/60 bg-card/40 text-ink-faint",
                  )}
                >
                  <span className="flex items-center gap-1.5 text-micro">
                    <span
                      className={cn(
                        "flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[0.6rem] leading-none",
                        current
                          ? "bg-paper/20 text-paper"
                          : done
                            ? "bg-jade-soft text-jade"
                            : "bg-paper-deep text-ink-faint",
                      )}
                    >
                      {done ? "✓" : item.id}
                    </span>
                    <span className="truncate font-medium">{item.title}</span>
                  </span>
                  <span
                    className={cn(
                      "mt-1 hidden truncate text-micro sm:block",
                      current ? "text-paper/60" : "text-ink-faint",
                    )}
                  >
                    {item.hint}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* 手机上的摘要条：屏幕窄，把「当前前提」压成一行，别让人忘了自己在排什么 */}
      <div className="mt-4 flex items-center gap-2 overflow-x-auto rounded-xl border border-line/70 bg-card/60 px-3 py-2 text-micro text-ink-soft scroll-thin lg:hidden">
        <SummaryChip icon="map-pin" text={city.name} />
        <SummaryChip icon="calendar" text={dateRange(date, days)} />
        <SummaryChip icon="route" text={`${days} 天 · ${party} 人`} />
        <SummaryChip icon="compass" text={PACES[pace].label} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:mt-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        {/* ── 左：当前这一步要填的东西 ───────────────────────── */}
        <section className="space-y-4">
          {step === 1 ? (
            <>
              <Card
                no="01"
                title="目的地"
                hint="任意城市"
                side={
                  <span className="rounded-full bg-jade-soft px-2 py-0.5 text-micro text-jade">
                    {city.name}
                  </span>
                }
              >
                <CityPicker city={city} onChange={onCityChange} variant="cards" />
                <p className="px-1 text-micro leading-relaxed text-ink-faint">
                  换城市会清空已锁的点和已挑的景点，再按新城市重排——免得把这座城的安排带到那座城。
                </p>
              </Card>

              <Card
                no="02"
                title="落脚点"
                hint="没定也能先排"
                side={
                  <span className="rounded-full bg-paper-deep px-2 py-0.5 text-micro text-ink-faint">
                    可选
                  </span>
                }
              >
                <HotelPicker
                  city={city}
                  hotel={hotel}
                  onChange={onHotelChange}
                  onUndecided={onHotelUndecided}
                  picking={picking}
                  onTogglePick={onTogglePick}
                />
                <p className="px-1 text-micro leading-relaxed text-ink-faint">
                  {demoCity
                    ? "厦门有内置演示点位，选常用落脚点能立刻排；换别的城市会走高德实时数据。"
                    : "定了住处，每天的出发点和回程时间更准；不定就先按景点分布推荐片区。"}
                </p>
              </Card>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <Card no="01" title="几天 · 哪天走" hint="决定装得下多少点">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Stepper
                    label="游玩天数"
                    value={days}
                    min={1}
                    max={15}
                    suffix="天"
                    onChange={onDaysChange}
                  />
                  <div className="flex items-center justify-between rounded-xl border border-line bg-card/70 px-3 py-2.5">
                    <span className="flex items-center gap-1.5 text-meta text-ink-soft">
                      <Icon name="calendar" size={13} className="text-ink-faint" />
                      出发日期
                    </span>
                    <input
                      type="date"
                      value={date}
                      min={minDate}
                      onChange={(event) => {
                        if (event.target.value) onDateChange(event.target.value);
                      }}
                      className="bg-transparent font-serif text-body tabular-nums text-ink focus:outline-none"
                    />
                  </div>
                </div>
                <p className="px-1 text-micro leading-relaxed text-ink-faint">
                  {dateRange(date, days)} · 共 {days} 天，{party} 人出行。
                </p>
              </Card>

              <Card no="02" title="节奏" hint="走得快还是慢">
                <div className="grid grid-cols-3 gap-1.5">
                  {Object.entries(PACES).map(([id, option]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onPaceChange(id as PaceId)}
                      className={cn(
                        "rounded-xl border px-2.5 py-3 text-left transition",
                        pace === id
                          ? "border-ink bg-ink text-paper"
                          : "border-line bg-card/70 text-ink hover:border-ink/25",
                      )}
                    >
                      <span className="block font-serif text-body leading-none">
                        {option.label}
                      </span>
                      <span
                        className={cn(
                          "mt-1.5 block text-micro leading-tight",
                          pace === id ? "text-paper/70" : "text-ink-faint",
                        )}
                      >
                        {option.short}
                      </span>
                    </button>
                  ))}
                </div>
              </Card>

              <Card no="03" title="旅行风格" hint={`最多 3 个 · 已选 ${styles.length}`}>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {styleOptions.map((style) => {
                    const active = styles.includes(style.id);
                    return (
                      <button
                        key={style.id}
                        type="button"
                        onClick={() => onStyleToggle(style.id)}
                        className={cn(
                          "flex items-start gap-2 rounded-xl border px-2.5 py-2.5 text-left transition",
                          active
                            ? "border-accent/55 bg-accent-soft/60"
                            : "border-line bg-card/70 hover:border-ink/25",
                        )}
                      >
                        <Icon
                          name={style.icon}
                          size={14}
                          className={cn(
                            "mt-0.5 shrink-0",
                            active ? "text-accent" : "text-ink-soft",
                          )}
                        />
                        <span className="min-w-0">
                          <span
                            className={cn(
                              "block text-micro leading-tight",
                              active ? "text-accent-deep" : "text-ink",
                            )}
                          >
                            {style.label}
                          </span>
                          <span className="mt-0.5 block truncate text-micro leading-tight text-ink-faint">
                            {style.tagline}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Card>

              <Card no="04" title="最想做的事" hint={`最多 3 个 · 已选 ${experiences.length}`}>
                <div className="flex flex-wrap gap-1.5">
                  {experienceOptions.map((option) => {
                    const active = experiences.includes(option.id);
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => onExperienceToggle(option.id)}
                        className={cn(
                          "rounded-full border px-3 py-1.5 text-micro transition",
                          active
                            ? "border-jade/55 bg-jade-soft/70 text-jade"
                            : "border-line bg-card/70 text-ink-soft hover:border-ink/25",
                        )}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
                <p className="px-1 text-micro leading-relaxed text-ink-faint">
                  从心愿出发，漫城会把它们落到具体点位和时段，不只看景点名气。
                </p>
              </Card>

              <button
                type="button"
                onClick={() => setAdvancedOpen((value) => !value)}
                className="flex w-full items-center gap-2 rounded-xl border border-line bg-card/60 px-3 py-2.5 text-left transition hover:border-ink/25"
              >
                <Icon name="compass" size={13} className="shrink-0 text-ink-soft" />
                <span className="min-w-0 flex-1">
                  <span className="block text-micro text-ink">
                    更多偏好（交通 · 预算 · 远足 · 同行人）
                  </span>
                  <span className="mt-0.5 block truncate text-micro text-ink-faint">
                    {transportLabel} · {BUDGET_TIERS[budgetTier].label}预算 ·{" "}
                    {adults} 成人
                    {children ? ` ${children} 儿童` : ""}
                    {seniors ? ` ${seniors} 老人` : ""}
                  </span>
                </span>
                <Icon
                  name="chevron-down"
                  size={12}
                  className={cn(
                    "shrink-0 text-ink-faint transition",
                    advancedOpen && "rotate-180",
                  )}
                />
              </button>

              {advancedOpen ? (
                <div className="space-y-3 rounded-2xl border border-line/70 bg-card/40 p-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Stepper
                      label="成人"
                      value={adults}
                      min={1}
                      max={9}
                      suffix="人"
                      onChange={onAdultsChange}
                    />
                    <Stepper
                      label="儿童"
                      value={children}
                      min={0}
                      max={6}
                      suffix="人"
                      onChange={onChildrenChange}
                    />
                    <Stepper
                      label="老人"
                      value={seniors}
                      min={0}
                      max={6}
                      suffix="人"
                      onChange={onSeniorsChange}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <p className="px-1 text-micro tracking-[0.12em] text-ink-faint">
                      预算档
                    </p>
                    <div className="grid grid-cols-3 gap-1.5">
                      {Object.entries(BUDGET_TIERS).map(([id, option]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onBudgetChange(id as BudgetTier)}
                          className={cn(
                            "rounded-xl border px-2 py-2 text-center text-micro transition",
                            budgetTier === id
                              ? "border-jade/55 bg-jade-soft/70 text-jade"
                              : "border-line bg-card/70 text-ink-soft hover:border-ink/25",
                          )}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="px-1 text-micro tracking-[0.12em] text-ink-faint">
                      市内交通
                    </p>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {TRANSPORT_OPTIONS.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => onTransportChange(option.id)}
                          className={cn(
                            "rounded-xl border px-2 py-2 text-center text-micro transition",
                            transport === option.id
                              ? "border-jade/55 bg-jade-soft/70 text-jade"
                              : "border-line bg-card/70 text-ink-soft hover:border-ink/25",
                          )}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="px-1 text-micro tracking-[0.12em] text-ink-faint">
                      留给远郊几天
                    </p>
                    <div className="grid grid-cols-5 gap-1.5">
                      {FAR_DAY_OPTIONS.map((option) => (
                        <button
                          key={option.label}
                          type="button"
                          onClick={() => onFarDaysChange(option.value)}
                          className={cn(
                            "rounded-xl border px-1 py-2 text-center text-micro transition",
                            farDays === option.value
                              ? "border-jade/55 bg-jade-soft/70 text-jade"
                              : "border-line bg-card/70 text-ink-soft hover:border-ink/25",
                          )}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {step === 3 ? (
            <>
              <Card no="01" title="这一版的前提" hint="点回上一步就能改">
                <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
                  <Fact label="目的地" value={city.name} />
                  <Fact label="日期" value={dateRange(date, days)} />
                  <Fact label="天数" value={`${days} 天`} />
                  <Fact label="同行" value={`${party} 人`} />
                  <Fact label="节奏" value={PACES[pace].label} />
                  <Fact label="预算" value={BUDGET_TIERS[budgetTier].label} />
                  <Fact
                    label="落脚"
                    value={hotel ? hotel.name : "待推荐片区"}
                    wide
                  />
                  <Fact
                    label="风格"
                    value={styles.map((id) => STYLES.find((s) => s.id === id)?.label ?? id).join("、")}
                    wide
                  />
                  {experiences.length ? (
                    <Fact
                      label="最想做的"
                      value={EXPERIENCE_OPTIONS.filter((o) =>
                        experiences.includes(o.id),
                      )
                        .map((o) => o.label)
                        .join("、")}
                      wide
                    />
                  ) : null}
                </dl>
              </Card>

              <Card
                no="02"
                title="现成攻略"
                hint={fixedCount ? `已锁 ${fixedCount} 点` : "可选"}
              >
                <GuideImport
                  city={city.name}
                  hotel={guideHotel}
                  resetKey={guideResetKey}
                  busy={busy}
                  appliedCount={fixedCount}
                  onApply={onGuideApply}
                  onClear={onGuideClear}
                />
              </Card>

              <p className="px-1 text-micro leading-relaxed text-ink-faint">
                {liveData
                  ? "高德 Web 服务已连接：任意城市都能取真实商户与公交。"
                  : "免 Key 模式：厦门是内置演示城市；换其他城市会尝试走高德实时数据。"}
                {" "}门票、房价与人流是参考估算，预订前请再确认。
              </p>
            </>
          ) : null}
        </section>

        {/* ── 右：随选择实时变化的「这一版长什么样」 ─────────────── */}
        <aside className="hidden lg:sticky lg:top-[76px] lg:block">
          <div className="rounded-[22px] border border-line/70 bg-card/70 p-4 shadow-soft">
            <p className="text-micro tracking-[0.18em] text-ink-faint">
              这一版长这样
            </p>
            <p className="mt-2 font-serif text-h2 leading-tight text-ink">
              {city.name}
            </p>
            <p className="mt-1 text-meta text-ink-soft">{dateRange(date, days)}</p>

            <div className="mt-3 flex flex-wrap gap-1.5">
              <Tag>{days} 天</Tag>
              <Tag>{party} 人</Tag>
              <Tag>{PACES[pace].label}</Tag>
              <Tag>{BUDGET_TIERS[budgetTier].label}</Tag>
              {transport !== "auto" ? (
                <Tag>
                  {TRANSPORT_OPTIONS.find((o) => o.id === transport)?.label ?? ""}
                </Tag>
              ) : null}
            </div>

            <div className="mt-3 space-y-1.5 border-t border-line/60 pt-3 text-micro leading-relaxed text-ink-soft">
              <p className="flex items-start gap-1.5">
                <Icon name="bed" size={12} className="mt-0.5 shrink-0 text-ink-faint" />
                {hotel ? hotel.name : "落脚点待推荐：按景点分布挑片区"}
              </p>
              <p className="flex items-start gap-1.5">
                <Icon name="compass" size={12} className="mt-0.5 shrink-0 text-ink-faint" />
                {styles
                  .map((id) => STYLES.find((s) => s.id === id)?.label ?? id)
                  .join("、")}
              </p>
              {experiences.length ? (
                <p className="flex items-start gap-1.5">
                  <Icon name="sparkles" size={12} className="mt-0.5 shrink-0 text-ink-faint" />
                  {EXPERIENCE_OPTIONS.filter((o) => experiences.includes(o.id))
                    .map((o) => o.label)
                    .join("、")}
                </p>
              ) : null}
            </div>

            <p className="mt-3 rounded-xl bg-paper-deep/60 px-2.5 py-2 text-micro leading-relaxed text-ink-faint">
              排线时按「不走回头路」串点：一圈走完回住处，午饭落在当天路线中间。
            </p>
          </div>
        </aside>
      </div>

      {/* ── 底部操作条：不管滚到哪，下一步都在手边。
            xl:left-[68px] 是为了跟竖栏右边的内容对齐——否则它按整个视口居中，
            会比上面的卡片往左偏 34px，看着像没对齐。 ─────────────────── */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line/70 bg-paper/95 backdrop-blur-md xl:left-[68px]">
        <div className="mx-auto flex w-full max-w-[1180px] items-center gap-2 px-3 py-3 sm:px-4 lg:px-6">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => onStep((step - 1) as 1 | 2)}
              className="shrink-0 rounded-2xl border border-line bg-card px-4 py-3 text-meta text-ink-soft transition hover:border-ink/25 hover:text-ink"
            >
              上一步
            </button>
          ) : (
            <button
              type="button"
              onClick={onGenerate}
              disabled={busy}
              className="shrink-0 rounded-2xl border border-line bg-card px-4 py-3 text-meta text-ink-soft transition hover:border-ink/25 hover:text-ink disabled:opacity-50"
            >
              跳过，直接排
            </button>
          )}

          {step < 3 ? (
            <button
              type="button"
              onClick={() => onStep((step + 1) as 2 | 3)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-accent px-4 py-3 text-body font-medium tracking-wide text-paper shadow-lift transition hover:bg-accent-deep"
            >
              {step === 1 ? "下一步：怎么玩" : "下一步：确认"}
              <Icon name="chevron-right" size={13} />
            </button>
          ) : (
            <button
              type="button"
              onClick={onGenerate}
              disabled={busy}
              className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-accent px-4 py-3 text-body font-medium tracking-wide text-paper shadow-lift transition hover:bg-accent-deep disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <Spinner className="h-3.5 w-3.5" />
              ) : (
                <Icon name="sparkles" size={15} />
              )}
              {busy ? "正在安排…" : "生成我的行程"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Card({
  no,
  title,
  hint,
  side,
  children,
}: {
  no: string;
  title: string;
  hint?: string;
  side?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-[22px] border border-line/70 bg-card/55 p-4 shadow-soft">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <p className="flex items-baseline gap-2">
          <span className="font-serif text-micro tabular-nums text-ink-faint">
            {no}
          </span>
          <span className="font-serif text-h3 tracking-wide text-ink">{title}</span>
        </p>
        {side ?? (hint ? <span className="text-micro text-ink-faint">{hint}</span> : null)}
      </div>
      <div className="space-y-2.5">{children}</div>
    </div>
  );
}

function Fact({
  label,
  value,
  wide,
}: {
  label: string;
  value: string;
  wide?: boolean;
}) {
  return (
    <div className={cn("flex items-baseline gap-2 border-b border-line/40 pb-1.5", wide && "sm:col-span-2")}>
      <dt className="shrink-0 text-micro text-ink-faint">{label}</dt>
      <dd className="min-w-0 flex-1 truncate text-meta text-ink">{value}</dd>
    </div>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border border-line bg-paper/60 px-2 py-0.5 text-micro text-ink-soft">
      {children}
    </span>
  );
}

function SummaryChip({ icon, text }: { icon: "map-pin" | "calendar" | "route" | "compass"; text: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <Icon name={icon} size={11} className="text-ink-faint" />
      {text}
    </span>
  );
}
