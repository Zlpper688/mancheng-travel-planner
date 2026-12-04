import { promises as fs } from "node:fs";
import path from "node:path";
import { haversine } from "../geo";
import type { Category, Place } from "../types";
import { cleanNameForMatch } from "./normalize";

/**
 * 本地景点知识库读取层。
 *
 * 数据源是 data/knowledge/下由「攻略建模 + agent 联网核实」沉淀的静态包：
 *   - cities/<city>.json       建模：必去点（must）、景点聚合、路线模板
 *   - enrichment/<city>.json   核实：真实经纬度、评分、门票、简介（agent 联网查证）
 *
 * 设计目的：让演示城市不依赖不稳定的实时地图 API —— 必去点有本地真坐标就能排线。
 * 实时源（高德/开放地图）仍可通过 provider 补充候选池，本地包是「保底 + 必去点优先」。
 */
const KNOWLEDGE_DIR = path.join(process.cwd(), "data", "knowledge");

type EnrichPlace = {
  name: string;
  lng: number;
  lat: number;
  category?: Category;
  rating?: number;
  ticket?: string;
  hours?: string;
  intro?: string;
  /**
   * 点位所在的海岛（如「鼓浪屿」）。核实包里写明这条，是因为
   * 这些坐标来自网页核对、系统性偏 300–600m，落在岛的轮廓外——
   * 只靠几何会被判成「不在岛上」，跨海段和岛上住宿判断跟着一起失效。
   */
  island?: string;
  source?: string;
  verified?: boolean;
};

type EnrichDoc = {
  city: string;
  verifiedAt?: string;
  method?: string;
  sources?: string[];
  center?: [number, number];
  places: Record<string, EnrichPlace>;
  unverified?: string[];
};

type MustStop = { name: string; order: number; kind?: string };
type CityDoc = {
  city: string;
  center?: [number, number] | null;
  must: MustStop[];
  places?: { name: string; category?: string; frequency?: number }[];
};

export type DestinationForm =
  | "city-hub"
  | "outskirt-day"
  | "small-town-big-sight"
  | "scenic-base"
  | "multi-city"
  | "region-loop";

export const FORM_LABELS: Record<DestinationForm, string> = {
  "city-hub": "单城漫游",
  "outskirt-day": "城郊一日",
  "small-town-big-sight": "小城大景点",
  "scenic-base": "景区基地",
  "multi-city": "多城联游",
  "region-loop": "区域环线",
};

type CacheEntry = { city: CityDoc | null; enrich: EnrichDoc | null };
const memoryCache = new Map<string, CacheEntry>();

function safeName(city: string): string {
  return city.replace(/[\\/:*?"<>|]/g, "_").trim();
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return null; // 本地包坏掉不应让整座城失败
  }
}

export interface FormDecisionInput {
  hasCenter: boolean;
  /** 已核实必去点到中心的距离（km）；没有必去点时传空数组。 */
  mustDists: number[];
  /** 全部已核实点到中心的距离（km），作必去点缺失时的兜底。 */
  allDists: number[];
}

/**
 * 目的地形态判定。
 *
 * 旧逻辑拿「最远一个已核实点」当依据，一个离群点就能带偏全城：厦门的必去点
 * 几乎全在市区，只有一个 130km 外的土楼，却被判成「小城大景点」，界面上写着
 * 「城区不大，主角是城外的大景区」——对厦门完全不成立。
 * 现在只看必去点的分布：中位数代表主体在哪，>30km 的必去点个数代表有几个
 * 「专程方向」，最大值只在这些方向确实存在（≥2 个）时才用来分档。
 */
export function decideDestinationForm(input: FormDecisionInput): {
  form: DestinationForm;
  reachMin: number;
} {
  if (!input.hasCenter) return { form: "city-hub", reachMin: 75 };
  const source = input.mustDists.length ? input.mustDists : input.allDists;
  if (!source.length) return { form: "city-hub", reachMin: 75 };
  const dists = [...source].sort((a, b) => a - b);
  const maxKm = dists[dists.length - 1];
  const medianKm = dists[Math.floor((dists.length - 1) / 2)];
  const farCount = dists.filter((km) => km > 30).length;
  if (maxKm <= 25) return { form: "city-hub", reachMin: 75 };
  if (farCount === 0) return { form: "city-hub", reachMin: 75 };
  // 只有一个专程方向：主城还有必去点就是「城郊一日」，主城没有才是「小城大景点」。
  if (farCount === 1) {
    if (medianKm <= 25) return { form: "outskirt-day", reachMin: 110 };
    return maxKm <= 70
      ? { form: "outskirt-day", reachMin: 110 }
      : { form: "small-town-big-sight", reachMin: 150 };
  }
  if (maxKm <= 70) return { form: "outskirt-day", reachMin: 110 };
  const nearShare = dists.filter((km) => km <= 25).length / dists.length;
  if (maxKm <= 180) {
    return nearShare >= 0.5
      ? { form: "small-town-big-sight", reachMin: 150 }
      : { form: "scenic-base", reachMin: 150 };
  }
  if (maxKm <= 400) return { form: "multi-city", reachMin: 200 };
  return { form: "region-loop", reachMin: 300 };
}

export async function readLocalKnowledge(city: string): Promise<{
  city: CityDoc | null;
  enrich: EnrichDoc | null;
  places: Place[];
  center: [number, number] | null;
  form: DestinationForm;
  reachMin: number;
}> {
  const name = safeName(city);
  let entry = memoryCache.get(name);
  if (!entry) {
    const [cityDoc, enrichDoc] = await Promise.all([
      readJson<CityDoc>(path.join(KNOWLEDGE_DIR, "cities", `${name}.json`)),
      readJson<EnrichDoc>(path.join(KNOWLEDGE_DIR, "enrichment", `${name}.json`)),
    ]);
    entry = { city: cityDoc, enrich: enrichDoc };
    memoryCache.set(name, entry);
  }

  const { city: cityDoc, enrich } = entry as CacheEntry;
  const center = enrich?.center ?? cityDoc?.center ?? null;
  if (!enrich?.places) {
    return {
      city: cityDoc,
      enrich,
      places: [],
      center,
      form: "city-hub",
      reachMin: 75,
    };
  }

  // 必去点顺序按建模里的 must.order；enrichment 里查到并 verified 的才进候选。
  const orderByName = new Map<string, number>();
  for (const stop of cityDoc?.must ?? []) {
    orderByName.set(stop.name, stop.order);
  }

  // 必去点的远近不是「污染」，而是目的地形态的线索：
  //   - 城区 + 一个 30–150km 的大景区 → 城郊一日/小城大景点
  //   - 跨几百公里 → 区域环线，应放大搜索半径、按基地分段
  // 形态由必去点的距离分布决定（见 decideDestinationForm）；
  // 普通聚合点里的离群点不再参与判定。
  const allVerified = Object.values(enrich.places)
    .map((raw) => raw as EnrichPlace)
    .filter(
      (p) =>
        p && p.verified !== false && Number.isFinite(p.lng) && Number.isFinite(p.lat),
    );
  const dists = center
    ? allVerified
        .map((p) => haversine([p.lng, p.lat], center))
        .sort((a, b) => a - b)
    : [];
  const mustDists: number[] = [];
  if (center) {
    for (const [key, raw] of Object.entries(enrich.places)) {
      if (!orderByName.has(key)) continue;
      const p = raw as EnrichPlace;
      if (!p || p.verified === false || !Number.isFinite(p.lng) || !Number.isFinite(p.lat))
        continue;
      mustDists.push(haversine([p.lng, p.lat], center));
    }
  }
  const decision = decideDestinationForm({
    hasCenter: Boolean(center),
    mustDists,
    allDists: dists,
  });
  const form = decision.form;
  const reachMin = decision.reachMin;

  const FAR_SIGHT_KM = 30;
  const REGION_KM = 250;
  const places: Place[] = [];
  for (const [key, raw] of Object.entries(enrich.places)) {
    const p = raw as EnrichPlace;
    if (!p || !Number.isFinite(p.lng) || !Number.isFinite(p.lat)) continue;
    if (p.verified === false) continue;
    const order = orderByName.get(key);
    const isMust = order !== undefined;
    const rating = Number.isFinite(p.rating) ? p.rating : undefined;
    const distKm = center ? haversine([p.lng, p.lat], center) : 0;
    const farSight = Boolean(center) && distKm > FAR_SIGHT_KM;
    const regionFar = Boolean(center) && distKm > REGION_KM;

    // 必去点一律保留高热度——它们是攻略明确推荐的，是否值得专程交给远足日/基地逻辑判断。
    const popularity = isMust
      ? 4.95 - (order ?? 0) * 0.001
      : rating
        ? Math.min(4.6, 3.9 + rating / 20)
        : 3.8;
    const tags = ["knowledge", "verified"];
    if (isMust) tags.push("must");
    if (farSight) tags.push("far-sight");
    if (regionFar) tags.push("region-far");
    const noteParts = [p.intro, p.ticket ? `门票：${p.ticket}` : "", p.hours ? `开放：${p.hours}` : ""]
      .filter(Boolean)
      .join("；");
    places.push({
      id: `knowledge-${name}-${key}`,
      name: p.name || key,
      category: p.category ?? "attraction",
      lat: p.lat,
      lng: p.lng,
      city,
      rating,
      popularity,
      // 必去点带形态给出的单程容忍值，远足日与审计据此放宽（城市漫游 75、区域环线 300）。
      reachMin: isMust ? reachMin : undefined,
      address: noteParts || undefined,
      note: farSight
        ? `本地核实知识库（${p.source || "联网核实"}）；距${city}中心约 ${Math.round(distKm)}km，适合作为基地或远足日`
        : `本地核实知识库（${p.source || "联网核实"}）`,
      // 复用现有合法枚举：wikidata 表示「非实时地图、已核实的开放知识」
      source: "wikidata",
      tags,
      island: p.island,
    });
  }

  return { city: cityDoc, enrich, places, center, form, reachMin };
}

/**
 * 把本地知识库的必去点并入 discover 结果：地图池里缺的补进来，已有的升级成必去。
 *
 * 旧逻辑对同名点一律「跳过」，等于把核实成果丢掉一半：必去标记、锚点热度、
 * 单程容忍值、门票与简介全都长在知识库这份拷贝上，而著名景点几乎总是地图池里
 * 已经有的——实测厦门 24 个必去点只有 5 个进了池子，其余全被这样丢掉。
 * 现在保留地图侧的坐标/评分/来源（那是实时数据），把知识库的「必去」事实并上去。
 *
 * 归一化必须和 dedupePlaces 用同一套规则，否则「厦门大学（思明校区）」（知识库）
 * 与「厦门大学」（实时源）会被当成两个点同时进池，最后落在行程的两天里。
 */
export function mergeLocalKnowledge(
  discoveredPlaces: Place[],
  localPlaces: Place[],
): { places: Place[]; added: number; upgraded: number } {
  if (!localPlaces.length) {
    return { places: discoveredPlaces, added: 0, upgraded: 0 };
  }
  const norm = (s: string, city?: string) =>
    cleanNameForMatch(s, city).replace(/[·•]/g, "");
  const byName = new Map<string, Place>();
  for (const p of discoveredPlaces) {
    const key = norm(p.name, p.city);
    if (!byName.has(key)) byName.set(key, p);
  }
  const merged = [...discoveredPlaces];
  let added = 0;
  let upgraded = 0;
  for (const lp of localPlaces) {
    const key = norm(lp.name, lp.city);
    const hit = byName.get(key);
    if (!hit) {
      byName.set(key, lp);
      merged.push(lp);
      added += 1;
      continue;
    }
    // 实时源不知道「在不在岛上」，核实包知道：同名点位上把这条事实并过去，
    // 后面选点、排线、住宿都用得上。
    if (lp.island && !hit.island) hit.island = lp.island;
    if (lp.tags?.includes("must")) {
      hit.tags = Array.from(
        new Set([...(hit.tags ?? []), "must", "knowledge", "verified"]),
      );
      if (lp.reachMin && !hit.reachMin) hit.reachMin = lp.reachMin;
      // 刻意不抬热度：语料里的「必去」混着不少顺路点（海湾公园这类），
      // 全抬到 4.95 会让它们挤掉 4.5+ 的真名胜当主景（实测第 2/3 天绕路指数
      // 从 1.36/1.32 恶化到 1.98/1.61）。「必去」标记管覆盖义务和解释，
      // 名气管当不当主景——两件事各归各。
      upgraded += 1;
    }
    if (lp.note && !(hit.note ?? "").includes(lp.note.slice(0, 16))) {
      hit.note = hit.note ? `${lp.note}；${hit.note}` : lp.note;
    }
  }
  merged.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  return { places: merged, added, upgraded };
}
