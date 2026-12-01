import { cached } from "../cache";
import {
  DAY_COLORS,
  PACES,
  STYLE_LABELS,
} from "../constants";
import { TravelError } from "../errors";
import { addDaysISO, formatDateRange, placeDistance } from "../geo";
import { crowdFactor, getHoliday } from "../holidays";
import { getProvider } from "../providers";
import { stampIslands, withIsland } from "../island";
import {
  FORM_LABELS,
  mergeLocalKnowledge,
  readLocalKnowledge,
} from "../providers/knowledge";
import { DEFAULT_PARAMS } from "./params";
import { describePrefs } from "./prefs";
import {
  applyVariantParams,
  describeVariant,
  prefsForVariant,
  variantOf,
} from "./variants";
import { withSlots } from "./slots";
import { selectRegionDays } from "./select-region";
import { isRegionSpan } from "./segments";
import type { DiscoverOptions, DiscoverResult } from "../providers/types";
import { cityShortName, autoSightBlocked } from "../providers/normalize";
import {
  fetchTripWeather,
  pickDayWeather,
  summarizeRainWindows,
  weatherTip,
  type WeatherCore,
} from "../weather";
import type {
  DayPlan,
  FixedPlace,
  PaceId,
  PlanMeta,
  PlanResult,
  Place,
  TripInput,
} from "../types";
import { selectTips } from "../tips/engine";
import { enrichPlacesFromWikidata } from "../wikidata";
import { auditPlan } from "./audit";
import { buildBudget } from "./budget";
import { alternativesFor, buildWishlist, EXPERIENCE_DEFS } from "./experience";
import { alignLodgingNights, planLodging } from "./lodging";
import { explainMustCoverage } from "./must-coverage";
import { routeArchetypeOf, type RouteArchetype } from "./route-archetype";
import { scheduleDay } from "./schedule";
import { distributeSelectedPlaces } from "./selected";
import { selectDays, type SelectInput } from "./select";
import { farLimitKm } from "./select/far";
import { avoidSteepFor, steepnessOf } from "./strenuous";
import {
  readWarmCache,
  readWarmCacheEntry,
  warmKeyOf,
  writeWarmCache,
} from "./warm-cache";
import { explainDay } from "./why";

// 有老人同行时整体降一档节奏，避免“充实”被理解成赶场。
function seniorPace(input: TripInput): PaceId {
  if (!input.seniors) return input.pace;
  return input.pace === "packed" ? "balanced" : "chill";
}

export function discoverRadius(input: TripInput): number {
  let radius = 8 + input.days * 3;
  const styles = new Set(input.styles);
  const pace = seniorPace(input);
  if (input.transport === "drive") radius += 5;
  if (pace === "packed") radius += 2;
  if (styles.has("citywalk")) radius -= 3;
  if (styles.has("coastal")) radius += 3;
  if (styles.has("family")) radius -= 1;
  if (input.seniors) radius -= 1.5;
  return Math.max(6, Math.min(30, radius));
}

export function discoverReach(input: TripInput): number {
  const near = discoverRadius(input);
  if (input.farDays === 0 || input.days < 2) return near;
  // 远足日按“可当日往返的上限”搜索；否则小城的名山、古寺在选点前就被近处半径裁掉。
  return Math.min(50, Math.max(near + 18, farLimitKm(input.styles)));
}

/**
 * discover 的三层取数：磁盘热缓存 → 陈旧命中先顶上并后台刷新 → 真实网络。
 *
 * 消融实验（scripts/ablation-cache.ts）的结论是：砍数据源不省时间也不掉质量，
 * 真正的成本是「冷启动第一单要打一轮外部地图」。所以这里不动数据源，只把已经算过的
 * 结果留下来——质量上等价于原来（同一份真实数据），只是不必每次重算。
 */
async function discoverWithWarmCache(
  warmKey: string,
  loader: () => Promise<DiscoverResult>,
): Promise<DiscoverResult> {
  const fresh = readWarmCache(warmKey);
  if (fresh) return fresh;

  const stale = readWarmCacheEntry(warmKey);
  if (stale) {
    // 过期但还在盘上：先把旧结果顶上，用户不必等网络；后台补新，下次进来就是新的。
    void loader()
      .then((value) => writeWarmCache(warmKey, value))
      .catch(() => {});
    const days = Math.round(stale.ageMs / 86_400_000);
    return {
      ...stale.value,
      notes: [
        ...(stale.value.notes ?? []),
        `景点池用的是本机 ${days} 天前缓存的同一份数据，正在后台更新。`,
      ],
    };
  }

  const value = await loader();
  writeWarmCache(warmKey, value);
  return value;
}

export async function discoverForTrip(input: TripInput): Promise<DiscoverResult> {
  const provider = getProvider();
  const center: [number, number] | undefined =
    input.center ??
    (input.hotel ? [input.hotel.lng, input.hotel.lat] : undefined);
  if (!center) {
    throw new TravelError(
      "还没有搜索中心",
      "INVALID_INPUT",
      "请先选择城市；住宿可以之后再定。",
    );
  }
  const discoveryAnchor: Place = input.hotel ?? {
    id: "discovery-center",
    name: `${input.city}市中心`,
    category: "hotel",
    lat: center[1],
    lng: center[0],
    city: input.city,
    source: "demo",
  };
  // 目的地形态先于实时搜索确定：区域环线/小城大景点的实时候选池也要放大，
  // 否则喀纳斯、黄山这类主角在进池前就被 45km 的默认半径裁掉。
  const local = await readLocalKnowledge(input.city).catch(() => null);
  const formReachKm = local?.reachMin ? Math.min(400, Math.round(local.reachMin * 0.9)) : 0;
  const radiusKm = Math.max(discoverReach(input), formReachKm);
  const options: DiscoverOptions = {
    city: input.city,
    center,
    hotel: discoveryAnchor,
    radiusKm,
    days: input.days,
    styles: input.styles,
  };
  const key = [
    "discover",
    "v11",
    provider.source,
    input.city,
    center[0].toFixed(3),
    center[1].toFixed(3),
    radiusKm,
    input.days,
    input.styles.join(","),
    input.farDays ?? "auto",
  ].join(":");
  const warmKey = warmKeyOf({
    provider: provider.source,
    city: input.city,
    center,
    // 传落脚点的真实坐标：amap 的餐饮检索围着 hotel 转，用 center 代替会命中错的缓存。
    hotel: [discoveryAnchor.lng, discoveryAnchor.lat],
    radiusKm,
  });
  const discovered = await cached(
    key,
    10 * 60 * 1000,
    () => discoverWithWarmCache(warmKey, () => provider.discover(options)),
    // 上游超时偶尔会返回空列表；这种结果绝不能缓存 10 分钟，
    // 否则一次网络抖动就会让整座城市在缓存期内都排不出行程。
    { cacheIf: (value) => value.sights.length > 0 },
  );

  // 本地知识库（攻略建模 + agent 联网核实的真坐标）作为保底与必去点优先层：
  // 实时地图不稳或候选池为空时，已核实的城市仍能排出含春熙路等必去点的行程。
  try {
    if (local?.places.length) {
      const merged = mergeLocalKnowledge(discovered.sights, local.places);
      const notes = [...discovered.notes];
      if (merged.added > 0) {
        notes.push(
          `已并入 ${merged.added} 个本地核实的必去/知名景点（攻略语料 + 联网查证坐标）。`,
        );
      }
      if (merged.upgraded > 0) {
        notes.push(
          `候选池里 ${merged.upgraded} 个地方与核实的必去点同名，已按必去点对待：优先当主景、放宽单程、带上门票与简介。`,
        );
      }
      if (discovered.sights.length === 0) {
        notes.push("实时地图这次没返回点位，行程由本地核实知识库支撑。");
      }
      // 明确告诉用户这是哪种玩法，而不是让所有目的地都长成「从酒店出发玩全城」。
      const formTip: Record<typeof local.form, string> = {
        "city-hub": "景点集中在城区，建议住一片、白天分方向出门。",
        "outskirt-day": "主城之外有一个值得专程的点，会单独留一天往返。",
        "small-town-big-sight": "城区不大，主角是城外的大景区，可能建议住到景区门口。",
        "scenic-base": "这趟以景区为核心，落脚点会贴近景区而不是行政区中心。",
        "multi-city": "必去点分布在相邻几座城，会按城分段安排、必要时换宿。",
        "region-loop": "这是跨区域的环线玩法，会按基地分段推进、每天路程更长。",
      };
      notes.push(
        `本次按「${FORM_LABELS[local.form]}」组织行程：${formTip[local.form]}`,
      );
      return stampDiscovery(
        {
          ...discovered,
          sights: merged.places,
          notes,
          sourceNote: `${discovered.sourceNote} · 本地知识库兜底`,
        },
        input.city,
      );
    }
  } catch {
    // 本地包读取失败时维持原实时结果，不让演示整城崩掉。
  }
  return stampDiscovery(discovered, input.city);
}

/**
 * 候选池离开 discover 之前补齐岛屿归属。
 * 放在这里而不是数据源里：磁盘热缓存存的是原始 POI（不含 island），
 * 在这一层补，旧缓存不用作废也能立刻修正；写入缓存时仍是原始事实。
 */
function stampDiscovery(result: DiscoverResult, city: string): DiscoverResult {
  return {
    ...result,
    sights: stampIslands(result.sights, city),
    meals: stampIslands(result.meals, city),
  };
}

/**
 * 合并两批必去点：手动锁定（lockedPlaces）与图鉴自选（selectedPlaces）。
 * 同一天同一个地方只留一条——两处都点过时不该在当天列表里出现两次。
 */
function mergePinnedPlaces(
  locked?: FixedPlace[],
  selected?: FixedPlace[],
): FixedPlace[] | undefined {
  const merged = [...(locked ?? []), ...(selected ?? [])];
  if (!merged.length) return undefined;
  const seen = new Set<string>();
  const out: FixedPlace[] = [];
  for (const entry of merged) {
    const day = Math.round(entry.day);
    const key = `${day}:${entry.place.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ place: entry.place, day });
  }
  return out;
}
function buildMeta(
  input: TripInput,
  discovered: DiscoverResult,
  days: DayPlan[],
  farDays: number,
  weatherKind?: "forecast" | "climate" | "mixed",
  selectedDays = 0,
  archetype?: RouteArchetype,
  lodging?: PlanResult["lodging"],
): PlanMeta {
  const holiday = getHoliday(input.date);
  // 与 planTrip 同一条解析口径：版本预设 + 用户偏好 → 实际生效的偏好。
  const prefs = prefsForVariant(variantOf(input.variant), input.prefs);
  const selectedCount = input.selectedPlaces?.length ?? 0;
  const guideCount = input.fixedPlaces?.length ?? 0;
  // 只有攻略导入会「整天按给定顺序走」；自选景点只是必去点，
  // 当天照样由算法补满（体检尺子也不该因此放宽）。
  const isFixed = Boolean(guideCount);
  const fixedKind: PlanMeta["fixedKind"] =
    guideCount && selectedCount
      ? "mixed"
      : selectedCount
        ? "selected"
        : guideCount
          ? "guide"
          : undefined;
  const travelers = Math.max(
    1,
    input.adults + input.children + (input.seniors ?? 0),
  );
  const styleTitle =
    fixedKind === "selected"
      ? `自选 ${selectedCount} 景点`
      : fixedKind === "mixed"
        ? "攻略 + 自选"
        : fixedKind === "guide"
          ? "攻略复刻"
          : input.styles
              .slice(0, 2)
              .map((style) => STYLE_LABELS[style])
              .join(" × ");
  const city = cityShortName(input.city);
  const dataNotes = [...discovered.notes];
  if (discovered.source === "open") {
    dataNotes.push("步行与驾车为真实路径，公交耗时为估算；配置高德 Key 后可精确到线路与班次。");
  }
  if (discovered.source === "demo") {
    dataNotes.push("步行与驾车为真实路径，公交耗时为估算；配置高德 Key 后可精确到线路与班次。");
  }
  if (input.seniors) {
    dataNotes.push(
      `同行有 ${input.seniors} 位老人：节奏已放缓，优先平路与可随时坐下休息的片区；自动选点已避开需要爬山、登顶或走长台阶的点位（你点名的地点仍会保留）。`,
    );
  } else if (avoidSteepFor(input)) {
    dataNotes.push(
      "按你的补充要求，自动选点已避开需要爬山、登顶或走长台阶的点位（你点名的地点仍会保留）。",
    );
  }
  if (input.notes) {
    dataNotes.push(`按你的补充要求安排：${input.notes.slice(0, 120)}`);
  }
  // 连续偏好：说清引擎到底收到什么。没有这句，用户永远不知道「骑行」有没有被听进去。
  const prefLine = describePrefs(prefs);
  if (prefLine) dataNotes.push(prefLine);
  if (selectedCount) {
    dataNotes.push(
      selectedDays > 0
        ? `你勾选的 ${selectedCount} 个景点是必去点，已按片区铺到 ${selectedDays} 天；每天其余点位仍由漫城按顺路与口碑补足，不会一天只走一个点。`
        : "勾选的景点与攻略中的固定点位重复，已自动合并。",
    );
  }
  if (guideCount && selectedCount) {
    dataNotes.push("导入攻略的日期按攻略站点顺序走；自选景点排进其余日期，当天同样由漫城补位。");
  }
  if (fixedKind === "guide") {
    dataNotes.push("导入攻略的日期按攻略站点顺序规划，其余日期由漫城自动安排。");
  }
  if (archetype) {
    dataNotes.push(`${archetype.label}：${archetype.summary}`);
  }
  if (farDays > 0) {
    dataNotes.push(
      farDays === 1
        ? "其中 1 天安排给较远但出名的景点，集中走一个方向，其余天在住处附近慢逛。"
        : `其中 ${farDays} 天留给较远但出名的景点，按方向成组安排，一天只走一条线。`,
    );
  }
  if (lodging?.status === "recommended") {
    const main = lodging.bases.find((base) => base.role === "main");
    if (main) {
      dataNotes.push(
        `住宿还没定：已按点位分布推荐「${main.name}」作为落脚片区，具体酒店在这一带自选。`,
      );
    }
    const optional = lodging.bases.filter((base) => base.role === "optional");
    if (optional.length) {
      dataNotes.push(
        `可选换宿：${optional
          .map((base) =>
            base.nights.length
              ? `第 ${base.nights.join("、")} 晚住「${base.name}」`
              : `在「${base.name}」补住 1 晚`,
          )
          .join("；")}。不换宿就每天回主落脚点，行程照样成立。`,
      );
    }
  }
  if (weatherKind) {
    dataNotes.push(
      weatherKind === "forecast"
        ? "天气与日照来自 Open-Meteo 预报，出发前再核对一次。"
        : weatherKind === "climate"
          ? "行程日期超出天气预报范围，天气按去年同期气候估算，出发前一周再看预报。"
          : "部分日期超出天气预报范围，已用去年同期气候补全，出发前一周再看预报。",
    );
  }
  dataNotes.push("预算为带区间的估算，房价与门票以预订页和现场为准。");

  // 版本回显：看得见这一版凭什么和别的不一样，而不是「又抽了一次」。
  dataNotes.push(describeVariant(variantOf(input.variant)));

  return {
    city,
    title: `${city} · ${input.days} 日${styleTitle}`,
    subtitle: `${formatDateRange(input.date, input.days)} · ${travelers} 人 · ${PACES[seniorPace(input)].label}节奏`,
    startDate: input.date,
    endDate: addDaysISO(input.date, Math.max(0, input.days - 1)),
    days: input.days,
    travelers,
    source: discovered.source,
    sourceNote: discovered.sourceNote,
    dataNotes: Array.from(new Set(dataNotes)),
    holiday: holiday ?? undefined,
    isFixed,
    fixedKind,
    archetype: archetype
      ? {
          id: archetype.id,
          label: archetype.label,
          summary: archetype.summary,
        }
      : undefined,
    variant: { id: variantOf(input.variant).id, label: variantOf(input.variant).label },
    generatedAt: new Date().toISOString(),
  };
}

function pickRainBackup(
  sights: Place[],
  planned: Set<string>,
  anchor: Place,
): Place | null {
  let best: Place | null = null;
  let bestScore = -Infinity;
  for (const place of sights) {
    if (place.category !== "museum" || planned.has(place.id)) continue;
    const km = placeDistance(anchor, place);
    if (km > 6) continue;
    const score = (place.popularity ?? place.rating ?? 3) - km * 0.2;
    if (score > bestScore) {
      best = place;
      bestScore = score;
    }
  }
  return best;
}

/**
 * 客户端带进来的点位（自选住宿、点名必去、锁定点）绕过了 discover，
 * 高德/OSM 的原始 POI 又没有 island 字段，统一在这里补一遍。
 * 不补的后果是「住鼓浪屿却每天坐轮渡回酒店」这类判断整体静默失效。
 */
function withInputIslands(raw: TripInput): TripInput {
  const city = raw.city;
  const hotel = raw.hotel ? withIsland(raw.hotel, city) : undefined;
  const selectedPlaces = raw.selectedPlaces?.length
    ? stampIslands(raw.selectedPlaces, city)
    : raw.selectedPlaces;
  const fixedPlaces = raw.fixedPlaces?.length
    ? raw.fixedPlaces.map((item) => ({
        ...item,
        place: withIsland(item.place, city),
      }))
    : raw.fixedPlaces;
  const lockedPlaces = raw.lockedPlaces?.length
    ? raw.lockedPlaces.map((item) => ({
        ...item,
        place: withIsland(item.place, city),
      }))
    : raw.lockedPlaces;
  if (
    hotel === raw.hotel &&
    selectedPlaces === raw.selectedPlaces &&
    fixedPlaces === raw.fixedPlaces &&
    lockedPlaces === raw.lockedPlaces
  ) {
    return raw;
  }
  return { ...raw, hotel, selectedPlaces, fixedPlaces, lockedPlaces };
}

export async function planTrip(rawInput: TripInput): Promise<PlanResult> {
  const input = withInputIslands(rawInput);
  const provider = getProvider();
  // 分段计时：MC_TIMING=1 时打到 stderr。排线各阶段全是外部 I/O，
  // 没有这个就只能靠猜「哪里慢」——实测猜错过两次。
  const timing = process.env.MC_TIMING === "1";
  const startedAt = Date.now();
  const phase = (label: string, from: number) => {
    if (timing) console.error(`[timing] ${input.city} ${label} ${Date.now() - from}ms`);
    return Date.now();
  };
  const discovered = await discoverForTrip(input);
  let cursor = phase("discover", startedAt);
  const radiusKm = discoverRadius(input);
  const holiday = getHoliday(input.date);
  const crowd = crowdFactor(input.date);
  const pace = seniorPace(input);
  const avoidSteep = avoidSteepFor(input);
  // 行程版本：经典 / 轻松。只影响软偏好与每日容量，不碰硬约束。
  // 排线本身已经完全确定（见 variants.ts 与 geo.stableJitter）：
  // 同一个输入永远得到同一份行程，想要另一版就换结构，不换运气。
  const variant = variantOf(input.variant);
  const prefs = prefsForVariant(variant, input.prefs);
  // LLM 只改这一层软参数；不传时 DEFAULT_PARAMS 与原有硬编码行为完全一致。
  // 版本的容量位移落在这里，之后一路上看到的都是同一份参数（含体检）。
  const params = applyVariantParams(
    input.planParams ?? DEFAULT_PARAMS,
    variant,
    pace,
  );
  // 自动选点、心愿单、备选和空档补位共用同一套“避开爬坡”口径，
  // 否则手册里仍会推荐爬山点，和行程自相矛盾。
  // 用户手动移除 / 替换掉的点位，在进入选点与餐食插入之前就剔掉，
  // 否则「移除」之后重排，同一个点会被发现流程原样塞回来。
  const excludeIds = new Set(input.excludeIds ?? []);
  const planSights = (
    avoidSteep
      ? discovered.sights.filter(
          (place) => steepnessOf(input.city, place) !== "core",
        )
      : discovered.sights
  ).filter((place) => !excludeIds.has(place.id));
  const planMeals = excludeIds.size
    ? discovered.meals.filter((place) => !excludeIds.has(place.id))
    : discovered.meals;

  // 酒店不是出发前必须知道的事：没定住处时，先按点位分布推荐落脚片区，
  // 后面的选点、排线和预算都用这个“基地”作为每天往返的锚点。
  const lodging = planLodging(input, planSights);
  cursor = phase("lodging", cursor);
  const base = lodging.base;
  const trip: TripInput = { ...input, hotel: base };

  const archetype = routeArchetypeOf({
    days: input.days,
    pace,
    styles: input.styles,
    farDays: input.farDays,
  });
  const wishlist = buildWishlist(input.city, planSights, 14).filter(
    (goal) => !avoidSteep || goal.experience !== "hike",
  );
  cursor = phase("wishlist", cursor);

  const selectedPlan = input.selectedPlaces?.length
    ? distributeSelectedPlaces(input.selectedPlaces, {
        days: input.days,
        pace,
        hotel: base,
        fixedPlaces: input.fixedPlaces,
      })
    : null;
  // 自选景点是「必去」，不是「整天只走这几个点」。它们按片区分到某几天后
  // 作为必去锚点进入选点（lockedPlaces），当天其余点位照常由算法补满。
  // 只有「导入攻略」才是 fixedPlaces——那是用户给的整日顺序，算法不该往里塞。
  const fixedPlaces = input.fixedPlaces;
  const pinnedPlaces = mergePinnedPlaces(
    input.lockedPlaces,
    selectedPlan?.fixedPlaces,
  );
  const fixedSource: "guide" | undefined = input.fixedPlaces?.length
    ? "guide"
    : undefined;

  const selectionInput: SelectInput = {
    sights: planSights,
    hotel: base,
    center: input.center,
    days: input.days,
    pace,
    styles: input.styles,
    seed: input.seed,
    radiusKm,
    transport: input.transport,
    city: input.city,
    fixedPlaces,
    fixedSource,
    params,
    prefs,
    lockedPlaces: pinnedPlaces,
    slimDays: input.slimDays,
    farDays: input.farDays,
    farCap: archetype.maxFarDays,
    experiences: input.experiences,
    seniors: input.seniors ?? 0,
    avoidSteep,
    notes: input.notes,
  };

  // 区域环线（北疆/川藏/广西）：景点跨几百到上千公里，单中心会被 farReachKm 全裁掉。
  // 改为按地理分段，每段一个基地独立选点，最后合并成同样的 SelectResult。
  let isRegion = false;
  try {
    const kb = await readLocalKnowledge(input.city);
    isRegion = kb.form === "region-loop" || isRegionSpan(planSights);
  } catch {
    isRegion = isRegionSpan(planSights);
  }
  const selection = isRegion
    ? selectRegionDays(selectionInput, params)
    : selectDays(selectionInput);
  cursor = phase(`select(${planSights.length}候选)`, cursor);

  const warnings: string[] = [];
  if (selectedPlan?.warnings.length) warnings.push(...selectedPlan.warnings);
  const usedMealIds = new Set<string>();
  const days: DayPlan[] = [];
  const usedPlaceIds = new Set(
    selection.days.flatMap((seedDay) =>
      seedDay.places.map((place) => place.id),
    ),
  );

  // 路线优先：住宿是排线的结果，不该反过来把选点锁在一个点上。
  // 每天的行程从「离当天点位最近的住宿片区」出发，而不是所有天共用一个基地。
  const lodgingBases =
    lodging.plan.status === "recommended" ? lodging.plan.bases : [];
  const pickDayBase = (anchor: Place): Place => {
    if (lodgingBases.length < 2) return base;
    let best = base;
    let bestKm = Number.POSITIVE_INFINITY;
    for (const candidate of lodgingBases) {
      const spot: Place = {
        ...base,
        id: `lodging-${candidate.id}`,
        name: candidate.name,
        lat: candidate.lat,
        lng: candidate.lng,
        category: "hotel",
        // 岛屿信息必须跟着基地走：住「鼓浪屿岛上」时，回岛上的酒店不是跨海，
        // 少了这一个字段，引擎会给当天排一段 50 分钟的「返程轮渡」。
        island: candidate.island,
      };
      const km = placeDistance(anchor, spot);
      if (km < bestKm) {
        bestKm = km;
        best = spot;
      }
    }
    return best;
  };

  const weather = await fetchTripWeather(
    selection.days.map((seedDay) => {
      const anchor =
        seedDay.places.find((place) => place.category !== "hotel") ?? base;
      return { lat: anchor.lat, lng: anchor.lng };
    }),
    input.date,
    input.days,
  );
  cursor = phase("select+weather", cursor);
  const weatherByDay = new Map<number, WeatherCore | null>();

  // 用户点名要去的点（攻略固定 / 自选必去 / 单点锁定）不走质量门槛：
  // 「我就要去这个」比「这个名字像碎片」优先级高。
  const protectedIds = new Set<string>([
    ...(fixedPlaces ?? []).map((item) => item.place.id),
    ...(pinnedPlaces ?? []).map((item) => item.place.id),
  ]);

  for (const seedDay of selection.days) {
    const date = addDaysISO(input.date, seedDay.index - 1);
    const anchor =
      seedDay.places.find((place) => place.category !== "hotel") ?? base;
    const core = weather
      ? pickDayWeather(weather, anchor.lat, anchor.lng, date)
      : null;
    weatherByDay.set(seedDay.index, core);
    const result = await scheduleDay({
      seedDay,
      hotel: pickDayBase(anchor),
      meals: planMeals,
      city: input.city,
      family:
        input.children > 0 ||
        (input.seniors ?? 0) > 0 ||
        input.styles.includes("family"),
      date,
      pace,
      styles: input.styles,
      transport: input.transport,
      crowd,
      color: DAY_COLORS[(seedDay.index - 1) % DAY_COLORS.length],
      seed: input.seed,
      dayIndex: seedDay.index,
      provider,
      usedMealIds,
      weather: core,
      // 补位候选也要过质量门槛：选点阶段挡住了墓塔/冷门遗址，但排程阶段
      // 「空档补一个点」是从这份全量候选里取的，不过门槛就等于开了后门——
      // 实测成都「十二桥烈士殉难地」「四川美术社砖楼」就是这么进来的。
      spares: planSights.filter(
        (place) =>
          !usedPlaceIds.has(place.id) &&
          (!autoSightBlocked(place) || protectedIds.has(place.id)),
      ),
      // restFreq 在这里才用得上：说「走一会要歇」的人，站间缓冲放宽。
      prefs,
    });
    days.push(result.plan);
    for (const stop of result.plan.stops) {
      usedPlaceIds.add(stop.place.id);
    }
    warnings.push(
      ...result.warnings.map((warning) =>
        /^第\s*\d+\s*天/.test(warning)
          ? warning
          : `第 ${seedDay.index} 天：${warning}`,
      ),
    );
  }

  // 「为什么这么排」放在天气写回之后算：日出日落时间要拿来解释出发时间。
  const seedByDay = new Map(selection.days.map((seed) => [seed.index, seed]));
  for (const day of days) {
    const seed = seedByDay.get(day.index);
    if (seed) day.why = explainDay({ day, seed, input });
  }

  warnings.push(...selection.warnings);

  const plannedIds = new Set(
    days.flatMap((day) => day.stops.map((stop) => stop.place.id)),
  );
  const wanted = input.experiences ?? [];
  if (wanted.length) {
    const missed = wishlist.filter(
      (goal) =>
        wanted.includes(goal.experience) && !plannedIds.has(goal.placeId),
    );
    if (missed.length) {
      warnings.push(
        `这次没排进「${missed
          .map((goal) => goal.label)
          .slice(0, 2)
          .join("」「")}」：点位离住处较远或当天不顺路，给一个远足日更合适。`,
      );
    }
    const available = new Set(wishlist.map((goal) => goal.experience));
    const absent = wanted.filter((id) => !available.has(id));
    if (absent.length) {
      warnings.push(
        `这座城市暂时没有「${absent
          .map((id) => EXPERIENCE_DEFS[id].label)
          .join("」「")}」可选的点位，已按相近主题补位。`,
      );
    }
  }

  if (weather) {
    const planned = new Set(
      days.flatMap((day) => day.stops.map((stop) => stop.place.id)),
    );
    for (const day of days) {
      const core = weatherByDay.get(day.index);
      if (!core) continue;
      const anchor =
        day.stops.find((stop) => stop.kind === "sight")?.place ?? base;
      const windows = summarizeRainWindows(core);
      const wet =
        (core.precipProb ?? 0) >= 50 ||
        (core.precipMm ?? 0) >= 2 ||
        windows.some((window) => window.mm >= 1);
      const backup = wet
        ? pickRainBackup(planSights, planned, anchor)
        : null;
      const lastSightEndMin = [...day.stops]
        .reverse()
        .find((stop) => stop.kind === "sight")?.endMin;
      day.weather = {
        code: core.code,
        label: core.label,
        icon: core.icon,
        tMax: core.tMax,
        tMin: core.tMin,
        precipProb: core.precipProb,
        precipMm: core.precipMm,
        windKmh: core.windKmh,
        sunrise: core.sunrise,
        sunset: core.sunset,
        estimated: core.estimated,
        source: core.source,
        tip: weatherTip(core, lastSightEndMin),
        backup: backup ? { placeId: backup.id, name: backup.name } : undefined,
        hourly: core.hourly,
        rainWindows: windows.length ? windows : undefined,
      };
      const severe =
        !core.estimated &&
        (core.code >= 95 ||
          core.code === 65 ||
          core.code === 82 ||
          (core.precipProb ?? 0) >= 85 ||
          core.tMax >= 37 ||
          core.tMin <= -10);
      if (severe) {
        const reason =
          core.code >= 95
            ? "有雷雨"
            : core.code === 65 || core.code === 82
              ? "有大雨"
              : (core.precipProb ?? 0) >= 85
                ? "降雨概率很高"
                : core.tMax >= 37
                  ? "高温"
                  : "严寒";
        warnings.push(
          `第 ${day.index} 天${day.far ? "是远足日，" : ""}${reason}，出发前确认天气，必要时换室内点位。`,
        );
      }
    }
  }

  if (holiday) warnings.unshift(holiday.tip);
  if (discovered.isDemo) {
    warnings.push("当前为免 Key 演示模式：厦门点位真实，公交耗时为估算。");
  }

  const stopCount = days.reduce((sum, day) => sum + day.stops.length, 0);
  if (stopCount === 0) {
    // 数据源整批超时时，让用户换城市只会白折腾一轮；如实说明是上游的问题。
    const providerDown =
      discovered.sights.length === 0 &&
      discovered.notes.some((note) => /服务暂时不可用/.test(note));
    throw new TravelError(
      providerDown ? "地图数据源暂时不可用" : "这次没有排出可去的景点",
      "NO_SIGHTS",
      providerDown
        ? "开源地图服务这会儿连不上，等一两分钟再试；有高德 Key 时可在设置里切换数据源。"
        : "换一个城市，或放宽玩法与节奏后再试；也可以先在地图上勾几个想去的地方。",
    );
  }

  for (const day of days) {
    const heroId =
      day.heroPlaceId ??
      day.stops.find((stop) => stop.kind === "sight")?.place.id;
    if (!heroId) continue;
    const hero = day.stops.find((stop) => stop.place.id === heroId)?.place;
    if (!hero) continue;
    const alternatives = alternativesFor(
      input.city,
      hero,
      planSights.filter((place) => !plannedIds.has(place.id)),
      2,
    );
    if (alternatives.length) day.alternatives = alternatives;
  }

  // 维基数据补全只针对手册里真的会展示的点位；失败或超时就按原样排线。
  cursor = phase("scheduleDays", cursor);
  const enrichTargets: Place[] = [];
  const enrichSeen = new Set<string>();
  const addEnrichTarget = (place: Place) => {
    if (enrichSeen.has(place.id)) return;
    enrichSeen.add(place.id);
    enrichTargets.push(place);
  };
  for (const day of days) {
    for (const stop of day.stops) addEnrichTarget(stop.place);
  }
  for (const goal of wishlist) {
    const place = planSights.find((item) => item.id === goal.placeId);
    if (place) addEnrichTarget(place);
  }
  const hadNote = new Set(
    enrichTargets
      .filter((place) => Boolean(place.note?.trim()))
      .map((place) => place.id),
  );
  const enrichStarted = Date.now();
  // 维基补全只锦上添花：简介本地知识库都有兜底，不该挡在响应路径上
  // （实测厦门这一步 2.4 秒）。给响应一个 600ms 预算，超时的补全继续在后台跑，
  // 结果会写进 place 对象，下一轮缓存命中时自然带上。
  const enrichDone = enrichPlacesFromWikidata(enrichTargets, {
    maxNames: 40,
    city: input.city,
    budgetMs: 6_000,
  }).catch(() => {});
  await Promise.race([
    enrichDone,
    new Promise<void>((resolve) => setTimeout(resolve, 600)),
  ]);
  if (timing) {
    console.error(
      `[timing] ${input.city} enrichPlacesFromWikidata ${Date.now() - enrichStarted}ms（响应只等 600ms）目标 ${enrichTargets.length} 个`,
    );
  }
  cursor = phase("enrich", cursor);
  for (const day of days) {
    for (const stop of day.stops) {
      const place = stop.place;
      // scheduleDay 生成停靠说明时还没有维基简介，这里补进已经排好的说明里。
      if (hadNote.has(place.id) || !place.note?.trim()) continue;
      if (stop.note?.includes(place.note)) continue;
      stop.note = [place.note, stop.note].filter(Boolean).join(" · ");
    }
  }

  const tips = selectTips(input, days);
  for (const day of days) {
    const dayTips = tips.dayTips.get(day.index);
    if (dayTips?.length) day.tips = dayTips;
  }

  const budget = buildBudget(days, trip, holiday?.hotelFactor ?? 1);
  const lodgingPlan = alignLodgingNights(lodging.plan, selection.days, params);
  const meta = buildMeta(
    input,
    discovered,
    days,
    selection.farDays,
    weather?.kind,
    selectedPlan?.selectedDays ?? 0,
    archetype,
    lodgingPlan,
  );
  const seen = new Set<string>();

  const plan: PlanResult = {
    meta,
    // 时段级视图：stops 仍是排线真源，slots 是按 startMin 投影出的 6 段，
    // 供前端分段展示、局部替换、结构完整性检查使用（宪法 Step 2）。
    days: days.map(withSlots),
    budget,
    warnings: warnings.filter((warning) => {
      if (!warning || seen.has(warning)) return false;
      seen.add(warning);
      return true;
    }).slice(0, 10),
    tips: tips.tripTips.length ? tips.tripTips : undefined,
    wishlist: wishlist.length ? wishlist : undefined,
    lodging: lodgingPlan,
  };

  // 宪法三：没排进去的必去点必须给理由，不能静默丢掉。
  // 知识库有必去清单的城市，逐个对照行程，缺口带原因码与可点的改法，
  // 前端在「说明」页签里展示；没有知识库的城市不做（不假装有必去清单）。
  try {
    const kb = await readLocalKnowledge(input.city);
    const musts = kb.places.filter((place) => place.tags?.includes("must"));
    if (musts.length) {
      const coverage = explainMustCoverage(plan, {
        musts,
        planned: [],
        center: kb.center ?? input.center ?? null,
        oneWayCapMin:
          params.farOneWayCapByDays[
            input.days <= 2 ? "twoOrLess" : input.days === 3 ? "three" : "longer"
          ],
        clusterKm: params.lodgingClusterKm,
      });
      plan.mustCoverage = coverage;
      plan.meta.dataNotes.push(
        coverage.missing.length
          ? `必去点已覆盖 ${coverage.covered.length}/${coverage.total}；没排进去的 ${coverage.missing.length} 个都标了原因与改法（见「说明」页签）。`
          : `知识库必去点已全部覆盖（${coverage.total}/${coverage.total}）。`,
      );
    }
  } catch {
    // 知识库缺失或读取失败：跳过覆盖解释，不影响行程本身。
  }

  // 每一版行程都过一遍体检。规则改动后最容易出现的是「程序没报错、
  // 结果却不像人排的」，这里把它变成一条能进日志、能统计的信号。
  //
  // 结论除了写日志，也随行程返回（meta.audit）：诊断页要把同一把尺子的原话
  // 摊开给用户看，而不是「我们内部检查过了，请放心」。体检本身是纯函数、
  // 只读 plan，放在最后不会反过来影响排线结果。
  const issues = auditPlan(plan, {
    pace,
    isFixed: meta.isFixed,
    params,
  });
  plan.meta.audit = {
    errors: issues.filter((issue) => issue.severity === "error").length,
    warns: issues.filter((issue) => issue.severity === "warn").length,
    issues,
  };
  if (process.env.NODE_ENV !== "production" || process.env.PLAN_AUDIT === "1") {
    const errors = issues.filter((issue) => issue.severity === "error");
    if (errors.length) {
      console.warn(
        `[plan-audit] ${input.city} ${input.days}日 ${pace} seed=${input.seed}：${errors.length} 项硬伤`,
        errors.map((issue) => `D${issue.day} ${issue.code} ${issue.detail}`),
      );
    }
  }

  return plan;
}
