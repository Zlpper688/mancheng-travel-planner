"use client";

/**
 * 「开始安排」—— 一页问完，直接出结果。
 *
 * 2026-12-01 改版（复诊 §B「使用顺序」）。上一版是三步向导：去哪 → 怎么玩 → 确认，
 * 复诊的实测结论是「首次要回答 8 个问题才看到结果」，而且第 3 步「确认」只是把
 * 前两步的选择复述一遍——纯重复。原来的三步各有各的道理，但顺序反了：
 * 用户想先看到结果，再决定要不要调细节；向导却要求先把细节全定完。
 *
 * 现在只问两个必要的问题（去哪、几天 · 哪天走），剩下全部收进可折叠的「更多设置」：
 *   住处 / 节奏 / 风格 / 最想做的事 / 同行人 / 交通 / 预算 / 远足 / 现成攻略
 * 这些都能在生成后从「设置」抽屉里改，改完立即重排——所以没必要挡在第一屏。
 *
 * 右侧原来那张「这一版长这样」的预览卡删掉了：复诊说得很准，它在生成前就把
 * 城市、日期、人数、节奏全部当成既成事实摊出来，是一种「还没发生就自夸」的静态占位。
 * 现在换成一句随选择变化的实话（日期区间 + 天数 + 人数 + 落脚状态），不做承诺。
 *
 * 它不持有业务状态：所有选择都通过回调交给 PlannerApp，和设置抽屉共用同一套 state。
 */
import { useMemo, useState } from "react";

import {
  BUDGET_TIERS,
  PACES,
  TRANSPORT_OPTIONS,
} from "@/lib/constants";
import { isDemoCity } from "@/lib/demo";
import { experiencesForCity, stylesForCity } from "@/lib/city-options";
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
import { Button, Card, Tag } from "../ui/primitives";
import { CityPicker, HotelPicker } from "./pickers";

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
  /** 图鉴里已经勾选的点：第一屏就要能看见「我挑了什么」。 */
  selectedPlaces: Place[];
  guideResetKey: number;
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
  /** 图鉴是「排线前」的动作，第一屏就得有出口。 */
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
  selectedPlaces,
  guideResetKey,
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
  const [moreOpen, setMoreOpen] = useState(false);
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
  const moreSummary = `${hotel ? hotel.name : "落脚待推荐"} · ${PACES[pace].label} · ${party} 人 · ${BUDGET_TIERS[budgetTier].label}预算`;

  return (
    <div className="mx-auto w-full max-w-[760px] px-3 pb-32 pt-1 sm:px-4 lg:px-0">
      {/* ── 抬头：两个问题，不是仪表盘 ─────────────────────────── */}
      <header>
        <p className="text-micro tracking-[0.22em] text-accent">开始安排</p>
        <h1 className="mt-2 font-serif text-h1 leading-tight tracking-wide text-ink">
          定个城市，先看一版
        </h1>
        <p className="mt-2 max-w-[46ch] text-body leading-relaxed text-ink-soft">
          回答「去哪、几天」就能出结果。住处、节奏、风格收在下面的「更多设置」里，
          排出来以后也随时能改，改完立刻重排。
        </p>
      </header>

      <Card className="mt-5 divide-y divide-line">
        {/* 01 去哪 */}
        <div className="p-4 sm:p-5">
          <div className="mb-3 flex items-baseline gap-2">
            <span className="text-micro tabular-nums text-ink-faint">01</span>
            <h2 className="font-serif text-h3 tracking-wide text-ink">去哪</h2>
            <span className="ml-auto text-meta text-ink-faint">
              现在是 {city.name}
            </span>
          </div>
          <CityPicker city={city} onChange={onCityChange} variant="cards" />
          <p className="mt-2.5 text-meta leading-relaxed text-ink-faint">
            换城市会清空已锁的点和已挑的景点——免得把这座城的安排带到那座城。
          </p>
        </div>

        {/* 02 几天 · 哪天走 */}
        <div className="p-4 sm:p-5">
          <div className="mb-3 flex items-baseline gap-2">
            <span className="text-micro tabular-nums text-ink-faint">02</span>
            <h2 className="font-serif text-h3 tracking-wide text-ink">几天 · 哪天走</h2>
            <span className="ml-auto text-meta text-ink-faint">{party} 人出行</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Stepper
              label="游玩天数"
              value={days}
              min={1}
              max={15}
              suffix="天"
              onChange={onDaysChange}
            />
            <label className="flex items-center justify-between rounded-xl border border-line bg-card/70 px-3 py-2.5">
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
                className="bg-transparent text-body tabular-nums text-ink focus:outline-none"
              />
            </label>
          </div>
          <p className="mt-2.5 text-meta leading-relaxed text-ink-faint">
            {dateRange(date, days)} · 共 {days} 天。改天数会重排每天装几个点。
          </p>
        </div>

        {/*
          03 先挑地方。用户明确说过「图鉴应该比直接排更重要，怕用户看不到」——
          所以这一块不再是排在最后的普通按钮，而是自带底色的一块强调面板：
          图标泡 + 说明 + 通栏按钮，扫一眼就知道这里能点进去。
          语义上它也确实更重要：挑过的点会被当作必去点硬保证，排出来的路线才像自己的。
        */}
        <div className="p-4 sm:p-5">
          <div className="rounded-2xl border border-jade/25 bg-jade-soft/45 p-3.5 sm:p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-jade text-white shadow-soft">
                <Icon name="compass" size={17} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-serif text-h3 tracking-wide text-ink">先挑地方</span>
                  <span className="text-micro text-jade">
                    {selectedPlaces.length
                      ? `已挑 ${selectedPlaces.length} 处`
                      : "可选 · 挑过更准"}
                  </span>
                </p>
                <p className="mt-1 text-meta leading-relaxed text-ink-soft">
                  去图鉴翻这座城的点：挑中的会当「必去」硬保证进日程，冷门遗址与小馆会被门槛挡掉。
                  不挑也能排，引擎按核实过的必去清单选。
                </p>
              </div>
            </div>

            {selectedPlaces.length ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {selectedPlaces.slice(0, 8).map((place) => (
                  <Tag key={place.id} tone="jade">
                    {place.name}
                  </Tag>
                ))}
                {selectedPlaces.length > 8 ? (
                  <Tag>另外 {selectedPlaces.length - 8} 处</Tag>
                ) : null}
                {fixedCount ? (
                  <Tag tone="accent">导入攻略 {fixedCount} 点</Tag>
                ) : null}
              </div>
            ) : fixedCount ? (
              <p className="mt-2 text-meta text-ink-faint">
                另有导入攻略 {fixedCount} 点，会整天照单走。
              </p>
            ) : null}

            <Button onClick={onOpenCatalog} variant="jade" size="lg" className="mt-3 w-full">
              <Icon name="compass" size={15} />
              {selectedPlaces.length ? "去图鉴再挑几个" : "打开景点图鉴 · 选好再排"}
              <Icon name="chevron-right" size={13} />
            </Button>
          </div>
        </div>
      </Card>

      {/* ── 更多设置：默认收起，标题行就写清里面现在是什么 ─────────── */}
      <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-card/60">
        <button
          type="button"
          onClick={() => setMoreOpen((value) => !value)}
          aria-expanded={moreOpen}
          className="flex w-full items-center gap-2 px-4 py-3 text-left transition hover:bg-ink/[0.03]"
        >
          <Icon name="settings" size={14} className="shrink-0 text-ink-soft" />
          <span className="min-w-0 flex-1">
            <span className="block text-meta font-medium text-ink">
              更多设置
              <span className="ml-1.5 hidden font-normal text-ink-faint sm:inline">
                住处 · 节奏 · 风格 · 心愿 · 同行 · 预算
              </span>
            </span>
            <span className="mt-0.5 block truncate text-meta text-ink-faint">
              {moreSummary}
            </span>
          </span>
          <Icon
            name="chevron-down"
            size={13}
            className={cn("shrink-0 text-ink-faint transition", moreOpen && "rotate-180")}
          />
        </button>

        {moreOpen ? (
          <div className="space-y-5 border-t border-line/70 px-4 py-4 sm:px-5">
            <div>
              <SubTitle title="落脚点" hint="没定也能先排" />
              <HotelPicker
                city={city}
                hotel={hotel}
                onChange={onHotelChange}
                onUndecided={onHotelUndecided}
                picking={picking}
                onTogglePick={onTogglePick}
                canPickOnMap={false}
              />
              <p className="mt-2 text-meta leading-relaxed text-ink-faint">
                {demoCity
                  ? "厦门有内置演示点位，选常用落脚点能立刻排；换别的城市会走高德实时数据。"
                  : "定了住处，每天的出发点和回程时间更准；不定就先按景点分布推荐片区。"}
              </p>
            </div>

            <div>
              <SubTitle title="节奏" hint="走得快还是慢" />
              <div className="grid grid-cols-3 gap-1.5">
                {Object.entries(PACES).map(([id, option]) => (
                  <Choice
                    key={id}
                    active={pace === id}
                    onClick={() => onPaceChange(id as PaceId)}
                    title={option.short}
                  >
                    <span className="block text-meta leading-none">{option.label}</span>
                    <span
                      className={cn(
                        "mt-1 block text-micro leading-tight",
                        pace === id ? "text-paper/70" : "text-ink-faint",
                      )}
                    >
                      {option.short}
                    </span>
                  </Choice>
                ))}
              </div>
            </div>

            <div>
              <SubTitle title="旅行风格" hint={`最多 3 个 · 已选 ${styles.length}`} />
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {styleOptions.map((style) => {
                  const active = styles.includes(style.id);
                  return (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => onStyleToggle(style.id)}
                      aria-pressed={active}
                      className={cn(
                        "flex items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition",
                        active
                          ? "border-accent/55 bg-accent-soft/60"
                          : "border-line bg-card hover:border-ink/25",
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
                            "block text-meta leading-tight",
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
            </div>

            <div>
              <SubTitle title="最想做的事" hint={`最多 3 个 · 已选 ${experiences.length}`} />
              <div className="flex flex-wrap gap-1.5">
                {experienceOptions.map((option) => {
                  const active = experiences.includes(option.id);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => onExperienceToggle(option.id)}
                      aria-pressed={active}
                      className={cn(
                        "rounded-full border px-3 py-1.5 text-meta transition",
                        active
                          ? "border-jade/55 bg-jade-soft/70 text-jade"
                          : "border-line bg-card text-ink-soft hover:border-ink/25 hover:text-ink",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <SubTitle title="同行人" hint={`共 ${party} 人`} />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Stepper label="成人" value={adults} min={1} max={9} suffix="人" onChange={onAdultsChange} />
                <Stepper label="儿童" value={children} min={0} max={6} suffix="人" onChange={onChildrenChange} />
                <Stepper label="老人" value={seniors} min={0} max={6} suffix="人" onChange={onSeniorsChange} />
              </div>
            </div>

            <div>
              <SubTitle title="预算档" />
              <div className="grid grid-cols-3 gap-1.5">
                {Object.entries(BUDGET_TIERS).map(([id, option]) => (
                  <Choice
                    key={id}
                    active={budgetTier === id}
                    onClick={() => onBudgetChange(id as BudgetTier)}
                  >
                    {option.label}
                  </Choice>
                ))}
              </div>
            </div>

            <div>
              <SubTitle title="市内交通" />
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {TRANSPORT_OPTIONS.map((option) => (
                  <Choice
                    key={option.id}
                    active={transport === option.id}
                    onClick={() => onTransportChange(option.id)}
                  >
                    {option.label}
                  </Choice>
                ))}
              </div>
            </div>

            <div>
              <SubTitle title="留给远郊几天" hint="自动 = 按必去点分布决定" />
              <div className="grid grid-cols-5 gap-1.5">
                {FAR_DAY_OPTIONS.map((option) => (
                  <Choice
                    key={option.label}
                    active={farDays === option.value}
                    onClick={() => onFarDaysChange(option.value)}
                  >
                    {option.label}
                  </Choice>
                ))}
              </div>
            </div>

            <div>
              <SubTitle title="现成攻略" hint={fixedCount ? `已锁 ${fixedCount} 点` : "可选"} />
              <GuideImport
                city={city.name}
                hotel={guideHotel}
                resetKey={guideResetKey}
                busy={busy}
                appliedCount={fixedCount}
                onApply={onGuideApply}
                onClear={onGuideClear}
              />
            </div>
          </div>
        ) : null}
      </div>

      <p className="mt-3 px-1 text-meta leading-relaxed text-ink-faint">
        {liveData
          ? "高德 Web 服务已连接：任意城市都能取真实商户与公交。"
          : "免 Key 模式：厦门是内置演示城市；换其他城市会尝试走高德实时数据。"}
        {" "}门票、房价与人流是参考估算，预订前请再确认。
      </p>

      {/* ── 底部操作条：不管滚到哪，主按钮都在手边。
            xl:left-[68px] 是为了跟竖栏右边的内容对齐——否则它按整个视口居中，
            会比上面的卡片往左偏 34px，看着像没对齐。 ─────────────────── */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line/70 bg-paper/95 backdrop-blur-md xl:left-[68px]">
        <div className="mx-auto flex w-full max-w-[760px] items-center gap-2 px-3 py-3 sm:px-4 lg:px-0">
          <Button
            onClick={onOpenCatalog}
            variant="jadeSoft"
            size="lg"
            className="shrink-0"
            title="先去景点图鉴挑几个地方，挑中的会被当成必去点"
          >
            <Icon name="compass" size={16} />
            图鉴
            {selectedPlaces.length ? (
              <span className="rounded-full bg-jade px-1.5 py-0.5 text-micro leading-none text-white">
                {selectedPlaces.length}
              </span>
            ) : null}
          </Button>
          <Button
            onClick={onGenerate}
            disabled={busy}
            variant="primary"
            size="lg"
            className="flex-1"
          >
            {busy ? (
              <Spinner className="h-3.5 w-3.5" />
            ) : (
              <Icon name="sparkles" size={15} />
            )}
            {busy ? "正在安排…" : `直接排 ${days} 天 · ${city.name}`}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** 更多设置里的小标题：比 h3 轻一档，带一句灰字说明。 */
function SubTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <p className="mb-2 flex items-baseline gap-2">
      <span className="text-body font-medium text-ink">{title}</span>
      {hint ? <span className="text-micro text-ink-faint">{hint}</span> : null}
    </p>
  );
}

/** 一行可点选项。`active` 反白前先用绿——绿是「已选」，黑是「当前页」。 */
function Choice({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={cn(
        "rounded-lg border px-2 py-2 text-center text-meta transition",
        active
          ? "border-jade/55 bg-jade-soft/70 text-jade"
          : "border-line bg-card text-ink-soft hover:border-ink/25 hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}
