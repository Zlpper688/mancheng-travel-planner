"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogResult } from "@/lib/catalog";
import { PACES, QUICK_CITIES } from "@/lib/constants";
import {
  compatibleExperiencesForCity,
  compatibleStylesForCity,
} from "@/lib/city-options";
import type {
  BudgetTier,
  CityOption,
  ExperienceId,
  FixedPlace,
  PaceId,
  Place,
  PlanAuditIssue,
  PlanResponse,
  PlanResult,
  StyleId,
  TransportPref,
  TripInput,
} from "@/lib/types";
import { Icon } from "./Icon";
import { journalFromPlan, saveJournal } from "@/lib/journal";
import { postPlan } from "@/lib/plan/client";
import {
  changedDays,
  daySignatures,
  pinOtherDays,
  type RepairPlan,
} from "@/lib/plan/repair";
import { DEFAULT_TRIP } from "@/lib/trip-defaults";
import {
  buildShareUrl,
  copyText,
  decodeRecipe,
  encodeRecipe,
  formatPlanText,
  type TripRecipe,
} from "@/lib/share";
import PlaceCatalog from "./PlaceCatalog";
import PlanPanel from "./PlanPanel";
import AppRail, { type AppView } from "./AppRail";
import { resolveViewTarget } from "@/lib/view-target";
import DayWorkspace from "./plan/DayWorkspace";
import NeedsPlan, { type NeedsPlanView } from "./plan/NeedsPlan";
import OverviewView from "./plan/OverviewView";
import type { VariantOption } from "@/lib/plan/variant-summary";
import HealthView from "./plan/HealthView";
import TodoView from "./plan/TodoView";
import VersionSwitch from "./plan/VersionSwitch";
import {
  DEFAULT_VARIANT,
  VARIANTS,
  type VariantId,
} from "@/lib/plan/variants";
import SetupPanel from "./SetupPanel";
import SetupFlow from "./setup/SetupFlow";
import { cn } from "./ui";

/** 窄屏视图切换的唯一清单：与 AppRail 的 PRIMARY 同一组五个视图、同一顺序。
 *  两个字是刻意的——五个胶囊要在一行 390px 内放下，长了就得折行或滚动。
 *  图鉴排在第 2 位：它是排线**前**的选点动作，不该夹在结果页中间。 */
const NAV_ITEMS: { id: AppView; label: string; icon: string }[] = [
  { id: "overview", label: "概览", icon: "route" },
  { id: "catalog", label: "图鉴", icon: "compass" },
  { id: "workspace", label: "逐日", icon: "calendar" },
  { id: "todo", label: "待办", icon: "checklist" },
  { id: "health", label: "诊断", icon: "activity" },
];

const MapView = dynamic(() => import("./MapView"), {
  ssr: false,
  loading: () => (
    <div className="h-full w-full animate-pulse rounded-3xl border border-line/70 bg-paper-deep" />
  ),
});

type PlanOverrides = Partial<{
  city: CityOption;
  hotel: Place | null;
  days: number;
  date: string;
  pace: PaceId;
  styles: StyleId[];
  transport: TransportPref;
  budgetTier: BudgetTier;
  adults: number;
  children: number;
  seniors: number;
  seed: number;
  /** 行程版本（经典 / 小众 / 轻松）。 */
  variant: VariantId;
  fixedPlaces: FixedPlace[];
  farDays: number | null;
  selectedPlaces: Place[];
  experiences: ExperienceId[];
  lockedPlaces: FixedPlace[];
  excludeIds: string[];
  slimDays: Record<number, number>;
}>;

function pickedHotel(lng: number, lat: number): Place {
  return {
    id: `picked-${lat.toFixed(5)}-${lng.toFixed(5)}`,
    name: "地图选点",
    category: "hotel",
    lat,
    lng,
    address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
    source: "demo",
  };
}

const INITIAL_CITY = QUICK_CITIES[0];

/** 首次 3 步向导只出现一次：排出行程或点「跳过」后就不再打扰。 */
const GUIDE_KEY = "mc-guide-v1";

function guideDone(): boolean {
  // SSR 与水合阶段一律当作「已完成」，避免首屏闪一下向导。
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(GUIDE_KEY) === "done";
  } catch {
    return true;
  }
}

function markGuideDone() {
  try {
    window.localStorage.setItem(GUIDE_KEY, "done");
  } catch {
    // 隐私模式写不进去就每次重新引导，不影响主流程。
  }
}

/** 与各 useState 的初始值保持一致，用作分享链接的兜底值。 */
function defaultRecipe(date: string): TripRecipe {
  return {
    city: INITIAL_CITY,
    hotel: {
      id: `center-${INITIAL_CITY.name}`,
      name: `${INITIAL_CITY.name}市中心`,
      category: "hotel",
      lat: INITIAL_CITY.lat,
      lng: INITIAL_CITY.lng,
      city: INITIAL_CITY.name,
      source: "demo",
    },
    days: DEFAULT_TRIP.days,
    date,
    pace: DEFAULT_TRIP.pace,
    styles: [...DEFAULT_TRIP.styles],
    transport: DEFAULT_TRIP.transport,
    budgetTier: DEFAULT_TRIP.budgetTier,
    adults: DEFAULT_TRIP.adults,
    children: DEFAULT_TRIP.children,
    seniors: DEFAULT_TRIP.seniors,
    seed: DEFAULT_TRIP.seed,
    variant: DEFAULT_VARIANT,
    farDays: null,
  };
}

export default function PlannerApp({
  initialDate,
  liveData,
}: {
  initialDate: string;
  liveData: boolean;
}) {
  const [city, setCity] = useState<CityOption>(INITIAL_CITY);
  const [hotel, setHotel] = useState<Place | null>(null);
  // 默认值只在 src/lib/trip-defaults.ts 写一次：这里的每一项都必须和
  // 预热用的 defaultTripInput 一致，否则用户点「生成」时预热键对不上。
  const [days, setDays] = useState(DEFAULT_TRIP.days);
  const [date, setDate] = useState(initialDate);
  const [pace, setPace] = useState<PaceId>(DEFAULT_TRIP.pace);
  const [styles, setStyles] = useState<StyleId[]>([...DEFAULT_TRIP.styles]);
  const [experiences, setExperiences] = useState<ExperienceId[]>([]);
  const [transport, setTransport] = useState<TransportPref>(DEFAULT_TRIP.transport);
  const [budgetTier, setBudgetTier] = useState<BudgetTier>(DEFAULT_TRIP.budgetTier);
  const [adults, setAdults] = useState(DEFAULT_TRIP.adults);
  const [children, setChildren] = useState(DEFAULT_TRIP.children);
  const [seniors, setSeniors] = useState(DEFAULT_TRIP.seniors);
  const [seed, setSeed] = useState(DEFAULT_TRIP.seed);
  /** 行程版本：取代「换一版 = 换随机种子」。同一版永远排出同一份行程。 */
  const [variant, setVariant] = useState<VariantId>(DEFAULT_VARIANT);
  const [farDays, setFarDays] = useState<number | null>(null);
  const [fixedPlaces, setFixedPlaces] = useState<FixedPlace[]>([]);
  /** 单点锁定：重排时这些点必须留在原定的那天。 */
  const [lockedPlaces, setLockedPlaces] = useState<FixedPlace[]>([]);
  /** 用户移除或替换掉的点位，后续重排不得再出现。 */
  const [excludeIds, setExcludeIds] = useState<string[]>([]);
  /** 某天少排几个点位，让「移除」不被自动补位抵消。 */
  const [slimDays, setSlimDays] = useState<Record<number, number>>({});
  const [guideResetKey, setGuideResetKey] = useState(0);

  const [view, setView] = useState<AppView>("overview");
  /** 生成-体检-修订循环的原始记录，诊断页拿它说明「引擎做了什么」。 */
  const [refine, setRefine] = useState<PlanResponse["refine"] | null>(null);
  /** xl（≥1280px）以上才有三栏空间跑「逐日工作台」；窄屏保持原布局。 */
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1280px)");
    const sync = () => setWide(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  const [catalog, setCatalog] = useState<CatalogResult | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogScanning, setCatalogScanning] = useState(false);
  const [catalogScanNote, setCatalogScanNote] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<{
    message: string;
    hint?: string;
  } | null>(null);
  const [catalogKey, setCatalogKey] = useState(0);
  const [selectedPlaces, setSelectedPlaces] = useState<Place[]>([]);

  const [plan, setPlan] = useState<PlanResult | null>(null);
  /** 2026-12-01：三步向导已并成一页（见 SetupFlow 顶部注释），这里不再有 guideStep。 */
  const [loading, setLoading] = useState(false);
  const [reverseLoading, setReverseLoading] = useState(false);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(
    null,
  );
  const [picking, setPicking] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [activeDay, setActiveDay] = useState<number | "all">("all");
  const [focus, setFocus] = useState<{ placeId: string; nonce: number } | null>(
    null,
  );
  const [toast, setToast] = useState<string | null>(null);
  /** 诊断页正在执行的那条修复（`code-day`），只让那一个按钮转圈。 */
  const [repairingKey, setRepairingKey] = useState<string | null>(null);
  /**
   * 概览页「版本可选」里**另一版**的实测摘要。
   * 由 /api/variants 在行程排完之后后台补上：它要多跑一次排线（热缓存 ~0.6 秒），
   * 放进主请求就是给首屏加时延，所以单独发、失败也不影响任何东西。
   */
  const [variantBriefs, setVariantBriefs] = useState<VariantOption[] | null>(null);

  const seqRef = useRef(0);
  const briefSeqRef = useRef(0);
  const briefControllerRef = useRef<AbortController | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const autoRef = useRef(false);
  /**
   * 一次定点修复的「前一张底片」：修复前每天的景点签名。
   * 重排回来之后拿它对一遍，才能如实说出「只动了第 2 天」——
   * 而不是嘴上说只动一天、实际上把整趟都换了。
   */
  const repairGuardRef = useRef<{
    key: string;
    /** 被修的那条问题的编码：修完要回头查它到底还在不在。 */
    code: string;
    day: number;
    label: string;
    /** 这次允许重排的天（挪点改法有两天）。 */
    freeDays: number[];
    before: Record<number, string>;
  } | null>(null);
  const catalogAbortRef = useRef<AbortController | null>(null);
  const catalogCityRef = useRef("");
  const catalogKeyRef = useRef(-1);
  const catalogTotalRef = useRef(0);

  const mainBase = plan?.lodging?.bases.find((base) => base.role === "main");

  const mapHotel = useMemo<Place>(() => {
    if (hotel) return hotel;
    if (mainBase) {
      return {
        id: mainBase.id,
        name: mainBase.name,
        category: "hotel",
        lat: mainBase.lat,
        lng: mainBase.lng,
        city: city.name,
        note: mainBase.reason,
        source: "demo",
      };
    }
    return {
      id: `center-${city.name}`,
      name: `${city.name}市中心`,
      category: "hotel",
      lat: city.lat,
      lng: city.lng,
      city: city.name,
      note: "还没定住处：地图先按城市中心定位，生成后会给落脚片区建议。",
      source: "demo",
    };
  }, [hotel, mainBase, city.name, city.lat, city.lng]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
      catalogAbortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (view !== "catalog") return;
    if (
      catalogCityRef.current === city.name &&
      catalogKeyRef.current === catalogKey
    ) {
      return;
    }
    catalogKeyRef.current = catalogKey;
    const controller = new AbortController();
    catalogAbortRef.current?.abort();
    catalogAbortRef.current = controller;
    setCatalogLoading(true);
    setCatalogScanning(false);
    setCatalogScanNote(null);
    setCatalogError(null);

    const fetchStage = async (stage: "base" | "deep") => {
      const params = new URLSearchParams({
        city: city.name,
        lat: city.lat.toFixed(4),
        lng: city.lng.toFixed(4),
        stage,
      });
      const response = await fetch(`/api/catalog?${params.toString()}`, {
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data?.entries)) {
        const failure = new Error(
          data?.error ?? "景点图鉴没有加载出来。",
        ) as Error & { hint?: string };
        failure.hint = data?.hint;
        throw failure;
      }
      return data as CatalogResult;
    };

    void (async () => {
      try {
        const base = await fetchStage("base");
        if (controller.signal.aborted) return;
        setCatalog(base);
        catalogTotalRef.current = base.total;
        catalogCityRef.current = city.name;
        setCatalogLoading(false);
        setCatalogScanning(true);

        try {
          const deep = await fetchStage("deep");
          if (controller.signal.aborted) return;
          if (deep.total < catalogTotalRef.current) {
            setCatalogScanNote(
              "全城深挖结果少于快速扫描，已保留快速结果；稍后再刷新可以继续补全。",
            );
          } else {
            setCatalog(deep);
            catalogTotalRef.current = deep.total;
            catalogCityRef.current = city.name;
          }
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          setCatalogScanNote(
            "全城深挖没有完成，已保留快速扫描结果；稍后刷新可以继续。",
          );
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        const failure = error as Error & { hint?: string };
        setCatalogError({
          message: failure.message || "网络好像断了，景点图鉴没能加载。",
          hint: failure.hint,
        });
      } finally {
        if (catalogAbortRef.current === controller) {
          setCatalogLoading(false);
          setCatalogScanning(false);
        }
      }
    })();

    return () => controller.abort();
  }, [view, city.name, city.lat, city.lng, catalogKey]);

  useEffect(() => {
    if (!prefsOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPrefsOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [prefsOpen]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (desktop.matches) setPrefsOpen(false);
    };
    desktop.addEventListener("change", onChange);
    return () => desktop.removeEventListener("change", onChange);
  }, []);

  /** 当前这一版行程的配方，用于分享与地址栏同步。 */
  function currentRecipe(overrides: PlanOverrides = {}): TripRecipe {
    return {
      city: overrides.city ?? city,
      hotel: overrides.hotel ?? hotel ?? mapHotel,
      days: overrides.days ?? days,
      date: overrides.date ?? date,
      pace: overrides.pace ?? pace,
      styles: overrides.styles ?? styles,
      transport: overrides.transport ?? transport,
      budgetTier: overrides.budgetTier ?? budgetTier,
      adults: overrides.adults ?? adults,
      children: overrides.children ?? children,
      seniors: overrides.seniors ?? seniors,
      seed: overrides.seed ?? seed,
      variant: overrides.variant ?? variant,
      farDays: overrides.farDays !== undefined ? overrides.farDays : farDays,
    };
  }

  /**
   * 把配方写回地址栏。用 replaceState 而不是 pushState：这只是一份
   * 「当前视图」的快照，不该在浏览器历史里堆成几十条。
   * 刷新能恢复、链接能直接发给别人，都靠这一步。
   */
  function syncUrl(recipe: TripRecipe) {
    if (typeof window === "undefined") return;
    const next = `?${encodeRecipe(recipe)}`;
    if (window.location.search === next) return;
    window.history.replaceState(null, "", next);
  }

  function finishGuide() {
    markGuideDone();
  }

  /** 还没有行程时，改偏好只落到本地状态——选个城市就立刻排线的话，
   *  设置页会被结果页顶掉，用户反而没机会把城市和日期填完。
   *  第一版生成后，改任何一项才会自动重排。 */
  function commitChange(
    overrides: PlanOverrides = {},
    options: { force?: boolean } = {},
  ) {
    // 还没排过行程时，改偏好只落状态、不立刻排线（开始安排页还没点「直接排」）。
    // 但「用这些景点安排路线」「导入攻略」这类明确的动作必须放行——
    // 否则第一次来的人在图鉴勾完点，按钮点下去毫无反应。
    if (!plan && !options.force) return;
    void requestPlan(overrides);
  }

  /**
   * 后台把另一版也排一遍，供概览页并排比较。
   *
   * 为什么不并进 /api/plan：那一版只用于「点之前先看看」，晚半秒到没关系；
   * 并进主请求等于让每个用户都为一次可能不看的东西多等一秒。
   * 失败就保持 null——卡片退化成「点一下按这一版重排」，功能不受影响。
   */
  async function requestVariantBriefs(body: TripInput) {
    const seq = ++briefSeqRef.current;
    briefControllerRef.current?.abort();
    const controller = new AbortController();
    briefControllerRef.current = controller;
    setVariantBriefs(null);
    try {
      const response = await fetch("/api/variants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!response.ok) return;
      const data = (await response.json()) as { variants?: VariantOption[] };
      if (seq !== briefSeqRef.current || !data.variants?.length) return;
      setVariantBriefs(data.variants);
    } catch {
      // 取消或网络失败都不提示：这是锦上添花的一次计算。
    }
  }

  async function requestPlan(overrides: PlanOverrides = {}) {
    const nextCity = overrides.city ?? city;
    const nextHotel =
      overrides.hotel !== undefined ? overrides.hotel : hotel;
    const nextDays = overrides.days ?? days;
    const nextDate = overrides.date ?? date;
    const nextPace = overrides.pace ?? pace;
    const nextStyles = overrides.styles ?? styles;
    const nextExperiences = overrides.experiences ?? experiences;
    const nextTransport = overrides.transport ?? transport;
    const nextBudget = overrides.budgetTier ?? budgetTier;
    const nextAdults = overrides.adults ?? adults;
    const nextChildren = overrides.children ?? children;
    const nextSeniors = overrides.seniors ?? seniors;
    const nextSeed = overrides.seed ?? seed;
    const nextVariant = overrides.variant ?? variant;
    const nextFixed = overrides.fixedPlaces ?? fixedPlaces;
    const nextSelected = overrides.selectedPlaces ?? selectedPlaces;
    const nextLocked = overrides.lockedPlaces ?? lockedPlaces;
    const nextExclude = overrides.excludeIds ?? excludeIds;
    const nextSlim = overrides.slimDays ?? slimDays;
    const nextFarDays =
      overrides.farDays !== undefined ? overrides.farDays : farDays;

    const body: TripInput = {
      city: nextCity.name,
      center: [nextCity.lng, nextCity.lat],
      hotel: nextHotel ?? undefined,
      hotelUndecided: nextHotel ? undefined : true,
      days: nextDays,
      date: nextDate,
      pace: nextPace,
      // 内陆城市不该带「环海漫游 / 海边 / 坐船」：即使旧状态或分享链接里带着，
      // 也不能原样发给引擎——那只会让选点按不存在的海做加成。
      styles: compatibleStylesForCity(nextCity.name, nextStyles),
      experiences: (() => {
        const kept = compatibleExperiencesForCity(
          nextCity.name,
          nextExperiences,
        );
        return kept.length ? kept : undefined;
      })(),
      transport: nextTransport,
      budgetTier: nextBudget,
      adults: nextAdults,
      children: nextChildren,
      seniors: nextSeniors,
      seed: nextSeed,
      variant: nextVariant,
      hotelPrice: nextHotel?.cost,
      fixedPlaces: nextFixed.length ? nextFixed : undefined,
      selectedPlaces: nextSelected.length ? nextSelected : undefined,
      lockedPlaces: nextLocked.length ? nextLocked : undefined,
      excludeIds: nextExclude.length ? nextExclude : undefined,
      slimDays: Object.keys(nextSlim).length ? nextSlim : undefined,
      farDays: nextFarDays ?? undefined,
    };

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const seq = ++seqRef.current;
    setLoading(true);
    setError(null);

    try {
      const outcome = await postPlan(body, controller.signal);
      if (seq !== seqRef.current) return;
      if (outcome.status === "aborted") return;
      if (outcome.status === "error") {
        setError({ message: outcome.message, hint: outcome.hint });
        return;
      }
      const nextPlan = outcome.data.plan;
      setPlan(nextPlan);
      setRefine(outcome.data.refine ?? null);
      // 排完了再去问「另一版长什么样」：这一步不影响这一版能不能看。
      void requestVariantBriefs(body);
      finishGuide();
      // 只有真的排出来了才认这一版：中途失败时地址栏应停留在上一版。
      syncUrl(currentRecipe(overrides));
      setFocus(null);
      setActiveDay((previous) =>
        previous === "all" ||
        nextPlan.days.some((item) => item.index === previous)
          ? previous
          : "all",
      );
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }

  /**
   * 定点修复回来之后对一遍底片。
   *
   * 这段存在的意义是「可验证」：诊断页说「只重排那一天」，用户点完，
   * 这里用修复前后的每日签名对比，把结果如实说出来——真只动了一天就说一天，
   * 连带动了别的天也会报出来，没能换掉也不假装成功。
   */
  useEffect(() => {
    const guard = repairGuardRef.current;
    if (!guard || loading) return;
    if (error) {
      repairGuardRef.current = null;
      setRepairingKey(null);
      setToast("这次没改成，行程还是原来那一版。");
      return;
    }
    if (!plan) return;
    repairGuardRef.current = null;
    setRepairingKey(null);
    const moved = changedDays(guard.before, daySignatures(plan));
    const others = moved.filter((day) => !guard.freeDays.includes(day));
    const planned =
      guard.freeDays.length > 1
        ? guard.freeDays.map((day) => `第 ${day} 天`).join("、")
        : `第 ${guard.day} 天`;
    const tail = others.length
      ? `${planned}重排了，但第 ${others.join("、")} 天也跟着变了。`
      : `${planned}重排了，其余 ${plan.days.length - guard.freeDays.length} 天点位未变。`;
    if (!moved.length) {
      setToast(
        `${guard.label}：排完了，但第 ${guard.day} 天没能换掉——附近没有更合适的替换点。`,
      );
      return;
    }
    // 换了内容 ≠ 问题解决。回头查那条问题还在不在：不在才说「修好了」，
    // 还在就直说还在（换了个名字的同一个毛病，比不动更气人）。
    const still = (plan.meta.audit?.issues ?? []).some(
      (item) => item.code === guard.code && item.day === guard.day,
    );
    if (still) {
      setToast(`${guard.label}：${tail}但这条问题还在——看下面的手动改法。`);
      return;
    }
    setToast(`${guard.label}：这条问题没了，${tail}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, loading, error]);

  useEffect(() => {
    if (autoRef.current) return;
    autoRef.current = true;
    const shared =
      typeof window === "undefined"
        ? null
        : decodeRecipe(window.location.search, defaultRecipe(initialDate));
    if (!shared) {
      // 地址栏里没有上一版的参数 → 停在「开始安排」那一页。
      // 这里以前是 `void requestPlan()`：打开就用默认值（厦门 / 今天 / 适中）排一版，
      // 用户看到的是一份没人选过的行程，还以为城市和日期是写死的。
      // 2026-12-01：那页现在只问城市和天数，不再有 step 状态要设。
      return;
    }
    if (!guideDone()) markGuideDone();
    // 这条链接带着别人的一版行程，先把界面状态对齐，再照着排一次。
    setCity(shared.city);
    setHotel(shared.hotel);
    setDays(shared.days);
    setDate(shared.date);
    setPace(shared.pace);
    setStyles(compatibleStylesForCity(shared.city.name, shared.styles));
    setTransport(shared.transport);
    setBudgetTier(shared.budgetTier);
    setAdults(shared.adults);
    setChildren(shared.children);
    setSeniors(shared.seniors);
    setSeed(shared.seed);
    setVariant(shared.variant);
    setFarDays(shared.farDays);
    setToast("已按分享链接恢复这一版行程。");
    void requestPlan(shared);
    // Only the first load should auto-plan; later changes call requestPlan directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleCityChange(next: CityOption) {
    // 换城市后旧住处已经失效，直接交给行程引擎按景点分布重新推荐落脚片区。
    // 内陆城市还要顺手把「环海漫游 / 海边 / 坐船」从已选里剔掉，
    // 否则设置页上看不见的项会继续参与排线。
    const nextStyles = compatibleStylesForCity(next.name, styles);
    const nextExperiences = compatibleExperiencesForCity(
      next.name,
      experiences,
    );
    setCity(next);
    setStyles(nextStyles);
    setExperiences(nextExperiences);
    setHotel(null);
    setPicking(false);
    setFixedPlaces([]);
    setSelectedPlaces([]);
    setLockedPlaces([]);
    setExcludeIds([]);
    setSlimDays({});
    setGuideResetKey((value) => value + 1);
    catalogAbortRef.current?.abort();
    catalogCityRef.current = "";
    catalogKeyRef.current = -1;
    catalogTotalRef.current = 0;
    setCatalog(null);
    setCatalogError(null);
    setCatalogLoading(false);
    setCatalogScanning(false);
    setCatalogScanNote(null);
    commitChange({
      city: next,
      hotel: null,
      fixedPlaces: [],
      selectedPlaces: [],
      lockedPlaces: [],
      excludeIds: [],
      slimDays: {},
      styles: nextStyles,
      experiences: nextExperiences,
    });
  }

  function handleHotelChange(next: Place) {
    setHotel(next);
    setPicking(false);
    // 换住处等于换了一天的起点，旧的锁定与排除都失去参照。
    setLockedPlaces([]);
    setExcludeIds([]);
    setSlimDays({});
    commitChange({
      hotel: next,
      lockedPlaces: [],
      excludeIds: [],
      slimDays: {},
    });
  }

  function handleHotelUndecided() {
    setHotel(null);
    setPicking(false);
    setLockedPlaces([]);
    setExcludeIds([]);
    setSlimDays({});
    commitChange({
      hotel: null,
      lockedPlaces: [],
      excludeIds: [],
      slimDays: {},
    });
  }

  function handleDaysChange(next: number) {
    setDays(next);
    commitChange({ days: next });
  }

  function handleDateChange(next: string) {
    setDate(next);
    commitChange({ date: next });
  }

  function handlePaceChange(next: PaceId) {
    setPace(next);
    commitChange({ pace: next });
  }

  function handleStyleToggle(id: StyleId) {
    let next: StyleId[];
    if (styles.includes(id)) {
      if (styles.length === 1) {
        setToast("至少保留一种旅行风格。");
        return;
      }
      next = styles.filter((style) => style !== id);
    } else if (styles.length >= 3) {
      next = [...styles.slice(1), id];
    } else {
      next = [...styles, id];
    }
    setStyles(next);
    commitChange({ styles: next });
  }

  function handleExperienceToggle(id: ExperienceId) {
    let next: ExperienceId[];
    if (experiences.includes(id)) {
      next = experiences.filter((item) => item !== id);
    } else if (experiences.length >= 3) {
      next = [...experiences.slice(1), id];
    } else {
      next = [...experiences, id];
    }
    setExperiences(next);
    commitChange({ experiences: next });
  }

  function handleTransportChange(next: TransportPref) {
    setTransport(next);
    commitChange({ transport: next });
  }

  function handleFarDaysChange(next: number | null) {
    setFarDays(next);
    commitChange({ farDays: next });
  }

  function handleBudgetChange(next: BudgetTier) {
    setBudgetTier(next);
    commitChange({ budgetTier: next });
  }

  function handleAdultsChange(next: number) {
    setAdults(next);
    commitChange({ adults: next });
  }

  function handleChildrenChange(next: number) {
    setChildren(next);
    commitChange({ children: next });
  }

  function handleSeniorsChange(next: number) {
    setSeniors(next);
    commitChange({ seniors: next });
  }

  function handleTogglePick() {
    const next = !picking;
    setPicking(next);
    if (next) {
      setPrefsOpen(false);
      window.setTimeout(() => {
        document
          .getElementById("trip-map")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 260);
    }
  }

  async function handlePick(lng: number, lat: number) {
    setPicking(false);
    setReverseLoading(true);
    try {
      const response = await fetch(
        `/api/reverse?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`,
      );
      const data = await response.json();
      const nextHotel: Place =
        data && data.place && typeof data.place === "object"
          ? { ...(data.place as Place), category: "hotel" }
          : pickedHotel(lng, lat);
      setHotel(nextHotel);
      setLockedPlaces([]);
      setExcludeIds([]);
      setSlimDays({});
      commitChange({
        hotel: nextHotel,
        lockedPlaces: [],
        excludeIds: [],
        slimDays: {},
      });
    } catch {
      const nextHotel = pickedHotel(lng, lat);
      setHotel(nextHotel);
      setLockedPlaces([]);
      setExcludeIds([]);
      setSlimDays({});
      setToast("没能识别地名，已用坐标作为落脚点。");
      commitChange({
        hotel: nextHotel,
        lockedPlaces: [],
        excludeIds: [],
        slimDays: {},
      });
    } finally {
      setReverseLoading(false);
    }
  }

  function handleGuideApply(fixed: FixedPlace[], guideDays: number) {
    const nextDays = Math.min(15, Math.max(days, guideDays));
    setFixedPlaces(fixed);
    setDays(nextDays);
    setToast("已按攻略锁定停靠点与顺序，正在重新安排路线。");
    commitChange({ fixedPlaces: fixed, days: nextDays }, { force: true });
  }

  function handleGuideClear() {
    setFixedPlaces([]);
    setToast("已取消攻略复刻，恢复自动安排。");
    commitChange({ fixedPlaces: [] }, { force: true });
  }

  function handleViewChange(next: AppView) {
    setView(next);
    // 抽屉开着时换页：顺手收起来，否则新页面被压在遮罩下面。
    setPrefsOpen(false);
    // 换视图回到顶部：细节页很长，停在上一页的滚动位置会看到半截内容。
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function handleToggleCatalog(place: Place) {
    if (
      !selectedPlaces.some((item) => item.id === place.id) &&
      selectedPlaces.length >= 40
    ) {
      setToast("最多同时选择 40 个景点，先取消几个再选。");
      return;
    }
    setSelectedPlaces((current) => {
      if (current.some((item) => item.id === place.id)) {
        return current.filter((item) => item.id !== place.id);
      }
      if (current.length >= 40) return current;
      return [...current, place];
    });
  }

  function handleClearSelected() {
    if (!selectedPlaces.length) return;
    setSelectedPlaces([]);
    setToast("已清空自选景点，下次安排会恢复自动选点。");
  }

  function handlePlanSelected() {
    if (!selectedPlaces.length) return;
    const count = selectedPlaces.length;
    setView("overview");
    setToast(
      `已把 ${count} 个必去点按位置铺进行程，其余点位继续按顺路补足。`,
    );
    window.setTimeout(() => {
      document
        .getElementById("trip-map")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
    commitChange({ selectedPlaces }, { force: true });
  }

  function handleCatalogRefresh() {
    setCatalog(null);
    catalogCityRef.current = "";
    catalogTotalRef.current = 0;
    setCatalogScanNote(null);
    setCatalogKey((value) => value + 1);
  }

  /**
   * 换版本：经典 / 小众 / 轻松。
   *
   * 以前的「换一版」是换随机种子——同一个输入能排出「07:30 出门」和
   * 「14:30 出门、没有午饭」两种结果，等于让运气决定质量。现在换的是权重，
   * 结果可解释，也能分享：地址里带 v=offbeat 就能给别人同一版。
   */
  function handleVariant(next: VariantId) {
    if (next === variant) return;
    setVariant(next);
    setToast(`已切到「${VARIANTS[next].label}」版：${VARIANTS[next].blurb}。`);
    commitChange({ variant: next });
  }

  function focusStop(placeId: string) {
    setFocus((previous) => ({
      placeId,
      nonce: (previous?.nonce ?? 0) + 1,
    }));
  }

  async function handleShare() {
    const url = buildShareUrl(currentRecipe());
    const ok = await copyText(url);
    setToast(
      ok
        ? "链接已复制。朋友打开就是这一版，刷新也不会丢。"
        : "复制失败，可以从地址栏手动复制。",
    );
  }

  /**
   * 记下这趟（宪法 C 闭环）：把当前行程自动归档成旅行记录。
   * 不需要用户填表——配方（recipe）足够别人重排同款，daySnapshots 记录去了什么。
   */
  function handleSaveJournal() {
    if (!plan) return;
    const recipe = encodeRecipe(currentRecipe());
    try {
      saveJournal(journalFromPlan(plan, recipe));
      setToast("已记下这趟。在「旅行记录」里可以分享，或让别人一键排同款。");
    } catch {
      setToast("本地存储写不进去（可能是隐私模式），这趟没能保存。");
    }
  }

  async function handleCopyGuide() {
    if (!plan) return;
    const text = formatPlanText(
      plan,
      hotel?.name ?? mapHotel.name,
      buildShareUrl(currentRecipe()),
    );
    const ok = await copyText(text);
    setToast(
      ok
        ? "行程已复制成文字，可以直接粘到微信或备忘录。"
        : "复制失败，请换个浏览器再试。",
    );
  }

  /** 从当前行程里取出某个点位的完整对象，供锁定与替换使用。 */
  function placeOf(dayIndex: number, placeId: string): Place | undefined {
    return plan?.days
      .find((item) => item.index === dayIndex)
      ?.stops.find((stop) => stop.place.id === placeId)?.place;
  }

  function handleToggleLock(dayIndex: number, placeId: string) {
    const already = lockedPlaces.some(
      (item) => item.day === dayIndex && item.place.id === placeId,
    );
    if (already) {
      setLockedPlaces((previous) =>
        previous.filter(
          (item) => !(item.day === dayIndex && item.place.id === placeId),
        ),
      );
      setToast("已解除锁定，下次重排可能会换掉这个点。");
      return;
    }
    const place = placeOf(dayIndex, placeId);
    if (!place) return;
    setLockedPlaces((previous) => [...previous, { place, day: dayIndex }]);
    // 解锁和上锁都不立刻重排：用户看到的是「标记」，真正的重排发生在换一版或改偏好时。
    setToast(`已锁定「${place.name}」，换一版时会留在第 ${dayIndex} 天。`);
  }

  function handleReplaceStop(dayIndex: number, placeId: string) {
    const place = placeOf(dayIndex, placeId);
    const nextExclude = excludeIds.includes(placeId)
      ? excludeIds
      : [...excludeIds, placeId];
    const nextLocked = lockedPlaces.filter(
      (item) => item.place.id !== placeId,
    );
    setExcludeIds(nextExclude);
    setLockedPlaces(nextLocked);
    setToast(place ? `正在换掉「${place.name}」…` : "正在换一个点位…");
    void requestPlan({
      excludeIds: nextExclude,
      lockedPlaces: nextLocked,
      slimDays,
    });
  }

  function handleRemoveStop(dayIndex: number, placeId: string) {
    const place = placeOf(dayIndex, placeId);
    const nextExclude = excludeIds.includes(placeId)
      ? excludeIds
      : [...excludeIds, placeId];
    const nextLocked = lockedPlaces.filter(
      (item) => item.place.id !== placeId,
    );
    const nextSlim: Record<number, number> = {
      ...slimDays,
      [dayIndex]: Math.min(4, (slimDays[dayIndex] ?? 0) + 1),
    };
    setExcludeIds(nextExclude);
    setLockedPlaces(nextLocked);
    setSlimDays(nextSlim);
    setToast(
      place
        ? `已移除「${place.name}」，第 ${dayIndex} 天会少排一个点。`
        : "已移除这个点位。",
    );
    void requestPlan({
      excludeIds: nextExclude,
      lockedPlaces: nextLocked,
      slimDays: nextSlim,
    });
  }

  /**
   * 诊断页的「按这个改」：只重排被点名的那一天。
   *
   * 做法不是「重排整趟再假设别的天没变」，而是把其它天的景点全部钉成固定日
   * （见 repair.ts 的 pinOtherDays）。引擎是确定性的，同一份固定顺序排出同一条
   * 时间轴，所以其它天原地不动；钉住了也只对这一次请求有效，不写进 state，
   * 之后改偏好照样全局优化。
   */
  function handleRepair(issue: PlanAuditIssue, repair: RepairPlan) {
    if (!plan || !repair.label || !repair.day) return;
    const key = `${issue.code}-${issue.day ?? 0}`;
    // 挪点这类改法会同时动两天（撤点那天也得放开），所以钉住的是「自由天以外」。
    const freeDays = repair.freeDays?.length ? repair.freeDays : [repair.day];
    const pins = pinOtherDays(plan, freeDays, fixedPlaces);
    const nextExclude = [...new Set([...excludeIds, ...repair.exclude])];
    const nextSlim = repair.slim
      ? {
          ...slimDays,
          [repair.day]: Math.min(4, (slimDays[repair.day] ?? 0) + repair.slim),
        }
      : slimDays;
    const nextLocked = repair.lock.length
      ? [
          ...lockedPlaces,
          ...repair.lock.filter(
            (item) =>
              !lockedPlaces.some(
                (kept) => kept.day === item.day && kept.place.id === item.place.id,
              ),
          ),
        ]
      : lockedPlaces;

    repairGuardRef.current = {
      key,
      code: issue.code,
      day: repair.day,
      label: repair.label,
      freeDays,
      before: daySignatures(plan),
    };
    setRepairingKey(key);
    setExcludeIds(nextExclude);
    if (repair.slim) setSlimDays(nextSlim);
    if (repair.lock.length) setLockedPlaces(nextLocked);
    setToast(`正在只重排第 ${repair.day} 天，其它天的点位钉住不动…`);
    void requestPlan({
      excludeIds: nextExclude,
      slimDays: nextSlim,
      lockedPlaces: nextLocked,
      fixedPlaces: [...fixedPlaces, ...pins],
    });
  }

  /** 修不动的那几条：给一个能动手的地方，而不是让用户自己找。 */
  function handleRepairGoto(target: "workspace" | "catalog", day?: number) {
    if (target === "catalog") {
      handleViewChange("catalog");
      return;
    }
    if (typeof day === "number" && day > 0) setActiveDay(day);
    handleViewChange("workspace");
  }

  function handleFocusStop(_dayIndex: number, placeId: string) {    focusStop(placeId);
    if (window.matchMedia("(max-width: 1023px)").matches) {
      document
        .getElementById("trip-map")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function handleMapStopClick(_dayIndex: number, placeId: string) {
    focusStop(placeId);
  }

  function handlePrefsGenerate() {
    setPrefsOpen(false);
    void requestPlan();
  }

  function handleActiveDay(next: number | "all") {
    setActiveDay(next);
    setFocus(null);
  }

  const source =
    plan?.meta.source ?? (liveData ? "amap" : null);
  const sourceLabel =
    source === "amap"
      ? "高德实时数据"
      : source === "demo"
        ? "厦门演示数据"
        : source === "open"
          ? "开放地图数据"
          : liveData
            ? "高德已连接"
            : "免 Key 模式";
  const sourceDot =
    source === "amap" || (source === null && liveData)
      ? "bg-jade"
      : "bg-amber";
  const busy = loading || reverseLoading;
  const selectedIds = selectedPlaces.map((place) => place.id);

  // 除了「图鉴」（必须留地图做点选），xl 以上的页面都是整幅内容：
  // 概览按设计稿是两列卡片、没有地图；逐日自带地图；待办与诊断是文档页。
  const immersive = Boolean(plan) && wide && view !== "catalog";
  const VIEW_TITLE: Record<AppView, string> = {
    overview: "概览",
    workspace: "逐日",
    catalog: "图鉴",
    todo: "待办",
    health: "诊断",
  };
  const dayOfPlan =
    plan && activeDay !== "all"
      ? plan.days.find((item) => item.index === activeDay)
      : undefined;

  /**
   * 页签版行程面板的公共入参。
   *
   * 两处用到：概览页还没有行程时的「生成」引导卡，以及窄屏（<xl）的逐日页签。
   * 抽成一份是为了不再出现「改了 A 处忘 B 处」——这两处读的是同一份状态。
   */
  const planPanelProps = {
    loading,
    error,
    activeDay,
    focus,
    hotelName: hotel?.name ?? "落脚片区",
    onActiveDay: handleActiveDay,
    onFocusStop: handleFocusStop,
    variant,
    onVariant: handleVariant,
    onSaveJournal: handleSaveJournal,
    onGenerate: () => void requestPlan(),
    lockedIds: lockedPlaces.map((item) => item.place.id),
    onToggleLock: handleToggleLock,
    onReplaceStop: handleReplaceStop,
    onRemoveStop: handleRemoveStop,
    onShare: handleShare,
    onCopyGuide: handleCopyGuide,
  };

  /** 当前该渲染哪一页：判定写在 lib/view-target.ts，可被回归测试直接断言。 */
  const target = resolveViewTarget(view, Boolean(plan), wide);
  /** 只有这三页需要行程；收窄成联合类型，交给 NeedsPlan 用。 */
  const needsPlanView: NeedsPlanView | null =
    view === "workspace" || view === "todo" || view === "health" ? view : null;

  return (
    <div className="min-h-screen xl:flex xl:items-start">
      {/* xl 以上的外壳：左侧 68px 竖栏 + 右侧内容。窄屏见下方手机底栏。 */}
      <AppRail
        view={view}
        onView={handleViewChange}
        hasPlan={Boolean(plan)}
        accent={dayOfPlan?.color}
        pickedCount={selectedPlaces.length}
        onPrefs={() => setPrefsOpen((open) => !open)}
      />
      <div className="min-w-0 flex-1">
      <header className="sticky top-0 z-40 border-b border-line/60 bg-paper/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1560px] items-center gap-3 px-3 py-2.5 sm:px-4 lg:px-6">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-paper shadow-soft xl:hidden">
            <Icon name="compass" size={18} />
          </span>
          <div className="min-w-0 leading-none xl:hidden">
            <div className="flex items-baseline gap-2">
              {/* 整站的主标题：读屏与「跳到正文」靠它定位，视觉上与原来的品牌字一致。 */}
              <h1 className="font-serif text-h3 tracking-[0.22em] text-ink">
                漫城
              </h1>
              <span className="hidden text-micro tracking-[0.28em] text-ink-faint sm:inline">
                MANCHENG
              </span>
            </div>
            <p className="mt-1.5 truncate text-micro tracking-[0.14em] text-ink-faint">
              从一间酒店出发的城市漫游计划
            </p>
          </div>

          {/* xl 以上品牌在竖栏里，页头换成「这是哪一趟、在看哪天」的路牌。
              还没生成时不能写「我的行程」——那会让人以为厦门和日期是定死的。 */}
          <div className="hidden min-w-0 xl:block">
            {target === "setup" ? (
              <>
                <h1 className="flex min-w-0 items-baseline gap-2 font-serif text-h3 leading-none tracking-[0.06em] text-ink">
                  <span className="truncate">定个城市，先看一版</span>
                </h1>
                <p className="mt-1.5 truncate text-micro text-ink-faint">
                  城市 · 天数 → 直接出结果，细节生成后再调
                </p>
              </>
            ) : !plan ? (
              /* 还没生成、但人在图鉴里挑点。原来这里写「我的行程 · 厦门 · 3日」——
                 一份还不存在的行程，等于在页头撒谎。 */
              <>
                <h1 className="flex min-w-0 items-baseline gap-2 font-serif text-h3 leading-none tracking-[0.06em] text-ink">
                  <span className="truncate">还没排 · 先挑地方</span>
                </h1>
                <p className="mt-1.5 truncate text-micro text-ink-faint">
                  {city.name} · 已挑 {selectedPlaces.length} 处 · 挑完回「概览」直接排
                </p>
              </>
            ) : (
              <>
                <h1 className="flex min-w-0 items-baseline gap-2 font-serif text-h3 leading-none tracking-[0.06em] text-ink">
                  <span className="text-ink-faint">我的行程</span>
                  <span className="text-ink-faint">·</span>
                  <span className="truncate">
                    {city.name} · {plan?.meta.days ?? days}日
                  </span>
                  {dayOfPlan ? (
                    <>
                      <span className="text-ink-faint">/</span>
                      <span className="shrink-0" style={{ color: dayOfPlan.color }}>
                        Day {dayOfPlan.index}
                      </span>
                    </>
                  ) : null}
                </h1>
                <p className="mt-1.5 truncate text-micro text-ink-faint">
                  {VIEW_TITLE[view]}
                  {dayOfPlan ? ` · ${dayOfPlan.theme}` : ""}
                  {" · "}
                  {plan?.meta.subtitle ?? "从落脚片区出发 · 不走回头路 · 晚上回到住处"}
                </p>
              </>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <Link
              href="/chat"
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card/80 px-2.5 py-1 text-micro text-ink-soft transition hover:border-accent/40 hover:text-accent xl:hidden"
              title="对话定制：像聊天一样说需求，直接排出路线"
            >
              <Icon name="sparkles" size={11} />
              <span className="hidden sm:inline">对话定制</span>
            </Link>
            <Link
              href="/journal"
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card/80 px-2.5 py-1 text-micro text-ink-soft transition hover:border-jade/40 hover:text-jade xl:hidden"
              title="旅行记录：去过哪、花了多少、分享给别人一键排同款"
            >
              <Icon name="footprints" size={11} />
              <span className="hidden sm:inline">旅行记录</span>
            </Link>
            {plan ? (
              <div className="hidden items-center gap-1.5 xl:flex">
                <button
                  type="button"
                  onClick={handleShare}
                  title="复制这一版的链接，朋友打开就是同样的行程"
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1.5 text-micro text-ink-soft transition hover:border-ink/25 hover:text-ink"
                >
                  <Icon name="link" size={12} />
                  分享
                </button>
                <button
                  type="button"
                  onClick={handleCopyGuide}
                  title="把行程复制成文字，直接粘到微信或备忘录"
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1.5 text-micro text-ink-soft transition hover:border-ink/25 hover:text-ink"
                >
                  <Icon name="copy" size={12} />
                  导出文字
                </button>
                <button
                  type="button"
                  onClick={handleSaveJournal}
                  className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-micro text-paper transition hover:bg-accent-deep"
                >
                  <Icon name="check" size={12} />
                  记下这趟
                </button>
              </div>
            ) : null}
            <span className="hidden items-center gap-1.5 rounded-full border border-line bg-card/80 px-2.5 py-1 text-micro text-ink-soft sm:inline-flex">
              <span className={cn("h-1.5 w-1.5 rounded-full", sourceDot)} />
              {sourceLabel}
            </span>
            <span className="hidden text-micro tracking-wide text-ink-faint md:inline xl:hidden">
              {view === "catalog"
                ? "点标记看介绍 · 加入想去的景点"
                : "点 = 停留 · 线 = 路程"}
            </span>
          </div>
        </div>
      </header>

      {/* 设置抽屉的遮罩：只压在内容上（left-[68px] 不盖竖栏），点一下收起来。
          这两个 `left-[68px]` 和「点它要有反应」都是踩过坑的：盖住竖栏 → 点导航毫无反应；
          onClick 落空 → 点一片没有反应的地方。 */}
      {prefsOpen && wide ? (
        <div
          aria-hidden
          onClick={() => setPrefsOpen(false)}
          className="fixed inset-0 z-40 hidden bg-ink/25 xl:left-[68px] xl:block"
        />
      ) : null}

      <main className="mx-auto w-full max-w-[1560px] px-3 pb-24 pt-3 sm:px-4 lg:px-6 lg:pb-8">
        {/*
          没有行程时，主页面之前先过「开始安排」：只问城市和天数，直接出结果。
          以前这里是一张「生成行程」的卡：城市、日期、节奏都用默认值，
          用户打开链接会以为「在厦门、今天出发」是写死的。设置入口原本只在竖栏最底下；
          2026-12-01 之前是三步向导，复诊实测「要回答 8 个问题才看到结果」，故并成一页。
        */}
        {target === "setup" ? (
          <SetupFlow
            city={city}
            hotel={hotel}
            days={days}
            date={date}
            pace={pace}
            styles={styles}
            experiences={experiences}
            transport={transport}
            budgetTier={budgetTier}
            adults={adults}
            children={children}
            seniors={seniors}
            farDays={farDays}
            busy={busy}
            picking={picking}
            liveData={liveData}
            fixedCount={fixedPlaces.length}
            selectedPlaces={selectedPlaces}
            guideResetKey={guideResetKey}
            onCityChange={handleCityChange}
            onHotelChange={handleHotelChange}
            onHotelUndecided={handleHotelUndecided}
            onDaysChange={handleDaysChange}
            onDateChange={handleDateChange}
            onPaceChange={handlePaceChange}
            onStyleToggle={handleStyleToggle}
            onExperienceToggle={handleExperienceToggle}
            onTransportChange={handleTransportChange}
            onBudgetChange={handleBudgetChange}
            onAdultsChange={handleAdultsChange}
            onChildrenChange={handleChildrenChange}
            onSeniorsChange={handleSeniorsChange}
            onFarDaysChange={handleFarDaysChange}
            onTogglePick={() => setPicking((value) => !value)}
            onGenerate={handlePrefsGenerate}
            onOpenCatalog={() => handleViewChange("catalog")}
            onGuideApply={handleGuideApply}
            onGuideClear={handleGuideClear}
          />
        ) : (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[392px_minmax(0,1fr)] lg:items-start xl:grid-cols-[minmax(0,1fr)_440px]">
          {/*
            优先级：设置抽屉 > 整幅页 > 收起。
            `immersive` 必须排在 `prefsOpen` **后面**：逐日/待办/诊断在 xl 是整幅页面，
            上一版把 hidden 放在最前，于是在这些页点「设置」什么也不发生（状态变了、面板不出现），
            看着就是「按钮点了没反应」。
            这里不再有「首次向导」分支：向导已经升级成主区那三页 SetupFlow。
          */}
          <aside
            className={cn(
              "order-3 lg:order-none lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:self-stretch xl:row-span-1",
              prefsOpen
                ? wide
                  ? // xl：偏好面板不再是常驻第三栏，改成从竖栏「设置」拉出来的抽屉
                    "max-lg:fixed max-lg:inset-0 max-lg:z-50 max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:bg-paper max-lg:px-3 max-lg:pb-28 xl:fixed xl:inset-y-0 xl:left-[68px] xl:z-50 xl:w-[440px] xl:overflow-y-auto xl:overscroll-contain xl:border-r xl:border-line xl:bg-paper xl:px-4 xl:pb-10 xl:pt-3 xl:shadow-lift"
                  : "max-lg:fixed max-lg:inset-0 max-lg:z-50 max-lg:overflow-y-auto max-lg:overscroll-contain max-lg:bg-paper max-lg:px-3 max-lg:pb-28"
                : immersive
                  ? "hidden"
                  : "max-lg:hidden xl:hidden",
            )}
          >
            <div
              className={cn(
                "scroll-thin lg:sticky lg:top-[68px] lg:max-h-[calc(100vh-84px)] lg:overflow-y-auto lg:pr-1",
                prefsOpen && wide && "xl:static xl:max-h-none xl:overflow-visible xl:pr-0",
              )}
            >
              {prefsOpen ? (
                <div className="sticky top-0 z-20 -mx-3 mb-2 flex items-center justify-between gap-3 border-b border-line/70 bg-paper/95 px-4 py-2.5 backdrop-blur xl:-mx-4">
                  <div className="min-w-0">
                    <p className="text-body-lg tracking-wide text-ink">
                      调整行程偏好
                    </p>
                    <p className="mt-0.5 text-micro text-ink-faint">
                      改动会立即重排路线
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPrefsOpen(false)}
                    className="shrink-0 rounded-full bg-ink px-4 py-2 text-meta text-paper transition hover:bg-ink/85"
                  >
                    完成
                  </button>
                </div>
              ) : null}
              <SetupPanel
                city={city}
                hotel={hotel}
                days={days}
                date={date}
                pace={pace}
                styles={styles}
                experiences={experiences}
                transport={transport}
                budgetTier={budgetTier}
                adults={adults}
                children={children}
                seniors={seniors}
                farDays={farDays}
                busy={busy}
                picking={picking}
                liveData={liveData}
                hasPlan={Boolean(plan)}
                fixedCount={fixedPlaces.length}
                guideResetKey={guideResetKey}
                onCityChange={handleCityChange}
                onHotelChange={handleHotelChange}
                onHotelUndecided={handleHotelUndecided}
                onDaysChange={handleDaysChange}
                onDateChange={handleDateChange}
                onPaceChange={handlePaceChange}
                onStyleToggle={handleStyleToggle}
                onExperienceToggle={handleExperienceToggle}
                onTransportChange={handleTransportChange}
                onBudgetChange={handleBudgetChange}
                onAdultsChange={handleAdultsChange}
                onChildrenChange={handleChildrenChange}
                onSeniorsChange={handleSeniorsChange}
                onFarDaysChange={handleFarDaysChange}
                onTogglePick={handleTogglePick}
                onGenerate={handlePrefsGenerate}
                onGuideApply={handleGuideApply}
                onGuideClear={handleGuideClear}
              />
            </div>
          </aside>

          <div
            id="trip-map"
            className={cn(
              cn(
                // 手机上一屏就 844px，地图原来占 50vh + 340px 下限，
                // 一进页面先看到半屏地图、内容要往下滚才露头。压到 38vh。
                "h-[38vh] min-h-[280px] max-h-[560px] scroll-mt-[62px] lg:order-none lg:col-start-2 lg:row-start-1 lg:h-[460px] lg:max-h-none xl:sticky xl:top-[68px] xl:col-start-2 xl:h-[calc(100vh-84px)]",
                "order-1",
                immersive ? "hidden" : "",
              ),
            )}
          >
            <MapView
              hotel={mapHotel}
              plan={plan}
              activeDay={activeDay}
              focus={focus}
              mode={view === "catalog" ? "browse" : "plan"}
              catalog={catalog?.entries ?? null}
              catalogLoading={catalogLoading}
              selectedIds={selectedIds}
              picking={picking}
              loading={busy}
              onPick={handlePick}
              onExitPick={() => setPicking(false)}
              onStopClick={handleMapStopClick}
              onToggleCatalog={handleToggleCatalog}
            />
          </div>

          <div
            className={cn(
              cn(
                "lg:order-none lg:col-start-2 lg:row-start-2 xl:col-start-1 xl:row-start-1",
                "order-2",
                immersive ? "lg:col-span-full xl:col-span-full" : "",
              ),
            )}
          >
            {/* 窄屏（<xl）没有竖栏，视图切换留在这儿；xl 以上交给 AppRail。
                2026-12-01：原来只有概览 / 逐日 / 图鉴三个，待办与诊断在手机上
                根本没有入口（复诊 B：手机没有待办/诊断）。现在五个视图全在，
                用同一份 NAV_ITEMS 渲染，标签缩短到两个字以便一行放下；
                更窄的屏幕横向滚动，不再折成两行。 */}
            <div
              className="-mx-1 mb-2 flex items-center gap-1 overflow-x-auto rounded-full border border-line/70 bg-card/70 p-1 xl:hidden"
              style={{ scrollbarWidth: "none" }}
            >
              {NAV_ITEMS.map((item) => {
                const active = view === item.id;
                // 图鉴只在这里显示「已选 N」：全城总数在 390px 宽的胶囊排里
                // 会把「诊断」挤出屏幕，而那个数字在图鉴页标题下本来就有。
                const badge =
                  item.id === "catalog" && selectedPlaces.length
                    ? `已选 ${selectedPlaces.length}`
                    : null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleViewChange(item.id)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-meta transition",
                      active ? "bg-ink text-paper" : "text-ink-soft hover:bg-ink/5 hover:text-ink",
                    )}
                  >
                    <Icon name={item.icon} size={13} />
                    {item.label}
                    {badge ? (
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-micro leading-none",
                          active ? "bg-paper/20 text-paper" : "bg-accent text-paper",
                        )}
                      >
                        {badge}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {/*
              渲染哪一页由 `target` 决定（判定见 lib/view-target.ts）。
              这里只做「target → 组件」的映射，不再自己判断先后。

              以前这段是 `!plan ? <PlanPanel/> : …` 打头：只要没行程，后面所有分支都进不去。
              于是竖栏会亮起「图鉴」、地图也切了模式，内容区却还是那张「生成行程」的卡片
              （图鉴本来不需要行程，是最该能进的一页）；逐日/待办/诊断则干脆是 disabled。
              用户看到的就叫「这几个按钮没用了」。
            */}
            {target === "catalog" ? (
              <PlaceCatalog
                city={city.name}
                catalog={catalog}
                loading={catalogLoading}
                error={catalogError}
                selectedIds={selectedIds}
                focus={focus}
                onToggle={handleToggleCatalog}
                onClear={handleClearSelected}
                onRefresh={handleCatalogRefresh}
                onPlan={handlePlanSelected}
                onFocus={(placeId) => focusStop(placeId)}
                scanning={catalogScanning}
                scanNote={catalogScanNote}
              />
            ) : null}

            {target === "overview" && plan ? (
              <OverviewView
                plan={plan}
                variant={variant}
                onVariant={handleVariant}
                briefs={variantBriefs}
                styles={styles}
                paceLabel={PACES[pace].label}
                hotelName={hotel?.name ?? mainBase?.name ?? "落脚片区"}
                loading={loading}
                onPrefs={() => setPrefsOpen((open) => !open)}
                onOpenDay={(day) => {
                  handleActiveDay(day);
                  handleViewChange("workspace");
                }}
                onOpenView={handleViewChange}
              />
            ) : null}

            {/* 逐日 / 待办 / 诊断读的是 PlanResult：没行程时给落地页，而不是一张空白。 */}
            {target === "needsPlan" && needsPlanView ? (
              <NeedsPlan
                view={needsPlanView}
                loading={loading}
                onGenerate={() => void requestPlan()}
                onOpenCatalog={() => handleViewChange("catalog")}
              />
            ) : null}

            {target === "dayWorkspace" && plan ? (
              <DayWorkspace
                plan={plan}
                activeDay={activeDay}
                onActiveDay={handleActiveDay}
                focus={focus}
                onFocusStop={handleFocusStop}
                lockedIds={lockedPlaces.map((item) => item.place.id)}
                onToggleLock={handleToggleLock}
                onReplaceStop={handleReplaceStop}
                onRemoveStop={handleRemoveStop}
                hotelName={hotel?.name ?? "落脚片区"}
                city={city.name}
                loading={loading}
                mapSlot={
                  <div className="overflow-hidden rounded-2xl border border-line xl:sticky xl:top-[68px] xl:h-[calc(100vh-84px)]">
                    <MapView
                      hotel={mapHotel}
                      plan={plan}
                      activeDay={activeDay}
                      focus={focus}
                      mode="plan"
                      catalog={null}
                      catalogLoading={false}
                      selectedIds={[]}
                      picking={picking}
                      loading={loading}
                      onPick={handlePick}
                      onExitPick={() => setPicking(false)}
                      onStopClick={handleMapStopClick}
                      onToggleCatalog={() => {}}
                    />
                  </div>
                }
              />
            ) : null}

            {/* 窄屏没有三栏空间：逐日改用页签版（时间轴 / 图文攻略 / 预算），
                其中「图文攻略」在 xl 上已经并入逐日页（每站带图），只有这里还留着整页版本。 */}
            {target === "dayTabs" && plan ? (
              <PlanPanel plan={plan} {...planPanelProps} initialTab="plan" />
            ) : null}

            {target === "todo" && plan ? (
              <TodoView plan={plan} city={city.name} hotelName={hotel?.name ?? "落脚片区"} loading={loading} />
            ) : null}

            {target === "health" && plan ? (
              <HealthView
                plan={plan}
                refine={refine}
                loading={loading}
                repairingKey={repairingKey}
                onRepair={handleRepair}
                onGoto={handleRepairGoto}
              />
            ) : null}
          </div>
        </div>
        )}

        <footer className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-3 text-micro text-ink-faint">
          <p>漫城 MANCHENG · 用真实地图，把旅行排成一个圈</p>
          <p>数据来自高德 / OpenStreetMap / OSRM / Open-Meteo · 时间与价格请以现场为准</p>
        </footer>
      </main>

      {/* 手机底栏：设置流程自带底部操作条，两个一起出现会叠成一坨 */}
      {target !== "setup" ? (
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line/70 bg-card/95 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur-md lg:hidden">
        <div className="mx-auto flex max-w-md items-center gap-2 px-3">
          <button
            type="button"
            onClick={() => setPrefsOpen(true)}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-line bg-paper/70 px-3 py-2.5 text-meta text-ink-soft transition active:scale-[0.99]"
          >
            <Icon name="compass" size={14} />
            调整偏好
          </button>
          {view === "catalog" ? (
            <button
              type="button"
              onClick={handlePlanSelected}
              disabled={busy || !selectedPlaces.length}
              className="flex flex-[1.3] items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2.5 text-meta font-medium text-paper transition hover:bg-accent-deep disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Icon name="route" size={14} />
              {busy
                ? "安排中…"
                : selectedPlaces.length
                  ? `排已选 ${selectedPlaces.length} 个`
                  : "先选几个景点"}
            </button>
          ) : (
            <div className="flex flex-[1.3] items-center justify-center gap-2">
              {busy ? (
                <span className="text-micro text-ink-faint">重排中…</span>
              ) : null}
              <VersionSwitch
                value={variant}
                onChange={handleVariant}
                busy={busy}
              />
            </div>
          )}
        </div>
      </div>
      ) : null}

      {toast ? (
        <div className="fixed bottom-20 left-1/2 z-[60] max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-fade-up rounded-full border border-white/20 bg-ink/92 px-4 py-2 text-center text-micro text-paper shadow-lift backdrop-blur lg:bottom-5">
          {toast}
        </div>
      ) : null}
      </div>
    </div>
  );
}
