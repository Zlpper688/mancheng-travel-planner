import { haversine } from "./geo";
import { pointInRings } from "./providers/sniff/shared";
import type { Place } from "./types";

/**
 * 海岛归属：这个点位到底在不在岛上，在哪座岛上。
 *
 * 为什么需要这一层：`Place.island` 只有 demo 数据带得出来，实时源（高德 / OSM）
 * 的 POI 根本没有这个字段。于是引擎里所有跟岛有关的判断——选点时的跨岛惩罚、
 * 跨天不重复同岛、排线时把「鼓浪屿 → 中山路」认成需要轮渡的一段、住宿推荐
 * 「岛上住一晚」、体感档案里的海岛节奏——在真实数据上全部静默失效，
 * 表现出来就是「鼓浪屿被拆到三天里，每天来回坐一趟船」。
 *
 * 判定顺序（越靠前越可信）：
 *   1. 点位上已经写了 island —— 上游/用户/数据包给的事实，直接用；
 *   2. 名字里带岛名，且不是对岸的同名交通设施 —— 「日光岩」不在名字里，
 *      但「蜈支洲岛码头」在，而它其实在后海村（对岸）；
 *   3. 点在岛的轮廓里（含 60m 岸线容差）—— 实时源坐标是 WGS-84，几何最准。
 *
 * 轮廓取自 OSM 的 island relation（WGS-84，按 20m 抽稀），面积与公开数据对得上
 * （鼓浪屿 1.97 km²、蜈支洲岛 1.02 km²）。加一座岛 = 加一条记录：name、city、
 * ring 三项，再在 scripts/check-island.ts 里补两个点位（岛上一个、对岸码头一个）。
 */
export type Ring = [number, number][];

export interface IslandZone {
  /** 统一写法的岛名，会落到 Place.island，并参与「跨海」判定的字符串比较 */
  name: string;
  /** 归属城市（写简称；比较时会剥掉「市 / 地区 / 自治州」后缀） */
  city: string;
  /** 岛的轮廓（WGS-84，[lng, lat]） */
  ring: Ring;
  /** 名字里可能出现的其它写法 */
  aliases?: string[];
  /**
   * 岛上不通机动车（鼓浪屿全岛无车、蜈支洲岛只有电瓶车）。
   * 同岛两点之间的路段只能走路，排不出公交/打车。
   */
  carFree?: boolean;
}

/** 岸线上的设施常落在海岸线外几十米，判成「不在岛上」会让整段跨海判定翻车 */
const SHORE_BUFFER_KM = 0.06;

/**
 * 交通设施专用词。名字里带岛名的码头、轮渡站、集散中心大多在对岸：
 * 「鼓浪屿轮渡码头」在鹭江道 15 号（厦门本岛），「蜈支洲岛码头」在后海村。
 * 所以这类名字不能只看名字，还要看点到底在不在轮廓里。
 */
const TRANSPORT_RE =
  /码头|轮渡|渡口|候船|售票|客运站|集散中心|游客中心|停车场|地铁|公交|隧道|大桥/;

export const ISLAND_ZONES: IslandZone[] = [
  {
    name: "鼓浪屿",
    city: "厦门",
    aliases: ["鼓浪屿", "Kulangsu"],
    carFree: true,
    // OSM relation 10994474（island），386 点抽稀到 66 点
    ring: [
      [118.05294, 24.44734], [118.05349, 24.44686], [118.05424, 24.44689],
      [118.05444, 24.44645], [118.05447, 24.44595], [118.0534, 24.44599],
      [118.05343, 24.44473], [118.05551, 24.44402], [118.05792, 24.44392],
      [118.0585, 24.44348], [118.05858, 24.4425], [118.05896, 24.44234],
      [118.05918, 24.44136], [118.05948, 24.44124], [118.06338, 24.44198],
      [118.06418, 24.44187], [118.06435, 24.44071], [118.06451, 24.44088],
      [118.06482, 24.44057], [118.06497, 24.44076], [118.06606, 24.44042],
      [118.06611, 24.43839], [118.0663, 24.43865], [118.06602, 24.43939],
      [118.06657, 24.43929], [118.06693, 24.44034], [118.06789, 24.44083],
      [118.06949, 24.44056], [118.07029, 24.44249], [118.07124, 24.44301],
      [118.07203, 24.44398], [118.07186, 24.44425], [118.07151, 24.44419],
      [118.07079, 24.44517], [118.0705, 24.44742], [118.07093, 24.44773],
      [118.07031, 24.4474], [118.069, 24.4489], [118.06922, 24.44846],
      [118.06882, 24.44813], [118.06842, 24.44871], [118.06886, 24.44887],
      [118.06833, 24.44938], [118.06712, 24.449], [118.06583, 24.44988],
      [118.06374, 24.45344], [118.06225, 24.45463], [118.06158, 24.45609],
      [118.06044, 24.4559], [118.05911, 24.45485], [118.05973, 24.45341],
      [118.0591, 24.45291], [118.05862, 24.45305], [118.05814, 24.45451],
      [118.05694, 24.45442], [118.0564, 24.45477], [118.05595, 24.45443],
      [118.0557, 24.45346], [118.05524, 24.4532], [118.05479, 24.45225],
      [118.05422, 24.45004], [118.05353, 24.44881], [118.05401, 24.44807],
      [118.05362, 24.44779], [118.05316, 24.44796], [118.05294, 24.44734],
    ],
  },
  {
    name: "蜈支洲岛",
    city: "三亚",
    aliases: ["蜈支洲岛", "蜈支洲", "Wuzhizhou"],
    carFree: true,
    // OSM relation 10812699（island），390 点抽稀到 46 点
    ring: [
      [109.75499, 18.3131], [109.75542, 18.31292], [109.75611, 18.31103],
      [109.7582, 18.30982], [109.75934, 18.30869], [109.75933, 18.30824],
      [109.75965, 18.30851], [109.76052, 18.30718], [109.76146, 18.30685],
      [109.76152, 18.30631], [109.76172, 18.30664], [109.76238, 18.30613],
      [109.76284, 18.30627], [109.76263, 18.30705], [109.76323, 18.30696],
      [109.76412, 18.30808], [109.76435, 18.30823], [109.76449, 18.30801],
      [109.76538, 18.30863], [109.76613, 18.30838], [109.76656, 18.30918],
      [109.76741, 18.30954], [109.76735, 18.3103], [109.76793, 18.31063],
      [109.76739, 18.31177], [109.76815, 18.31264], [109.76839, 18.31441],
      [109.76813, 18.31578], [109.76838, 18.31625], [109.76926, 18.31619],
      [109.76852, 18.31653], [109.76807, 18.31606], [109.76724, 18.31637],
      [109.7667, 18.31591], [109.76407, 18.31629], [109.76351, 18.31592],
      [109.76337, 18.31513], [109.76246, 18.31513], [109.76231, 18.3149],
      [109.75943, 18.31544], [109.75791, 18.31511], [109.75656, 18.31564],
      [109.75637, 18.31526], [109.75543, 18.31518], [109.75504, 18.31425],
      [109.75499, 18.3131],
    ],
  },
];

function normCity(city: string | undefined): string {
  if (!city) return "";
  return city.replace(/(市|地区|自治州|盟|特别行政区)$/, "").trim();
}

function sameCity(zone: IslandZone, city: string | undefined): boolean {
  const short = normCity(city);
  if (!short) return false;
  const zoneShort = normCity(zone.city);
  return short.includes(zoneShort) || zoneShort.includes(short);
}

/** 点到折线的最近距离（km），用来给岸线留容差 */
function distanceToRingKm(ring: Ring, point: [number, number]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    // 折线长度只有几十米到几公里，先按平面近似求投影，再算真实球面距离。
    const latScale = Math.cos((point[1] * Math.PI) / 180);
    const ax = (a[0] - point[0]) * latScale;
    const ay = a[1] - point[1];
    const bx = (b[0] - point[0]) * latScale;
    const by = b[1] - point[1];
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len));
    const km = haversine(point, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    if (km < best) best = km;
  }
  return best;
}

export function insideZone(zone: IslandZone, place: Place): boolean {
  const point: [number, number] = [place.lng, place.lat];
  if (pointInRings(place.lng, place.lat, [zone.ring])) return true;
  return distanceToRingKm(zone.ring, point) <= SHORE_BUFFER_KM;
}

export function islandZonesFor(city: string | undefined): IslandZone[] {
  const short = normCity(city);
  if (!short) return ISLAND_ZONES;
  return ISLAND_ZONES.filter((zone) => sameCity(zone, city));
}

/** 这座岛通不通车；不通车的岛上，两点之间只有走路这一种走法 */
export function isCarFreeIsland(name: string | undefined): boolean {
  if (!name) return false;
  return ISLAND_ZONES.some((zone) => zone.name === name && zone.carFree);
}

function namedIsland(zone: IslandZone, name: string): boolean {
  const haystack = name.toLowerCase();
  return (zone.aliases ?? [zone.name]).some((alias) =>
    haystack.includes(alias.toLowerCase()),
  );
}

/**
 * 判定一个点位属于哪座岛；不在岛上返回 undefined。
 * `city` 不传时退回 place.city，再不行就在全表里找——城市缺失时几何仍然有效。
 */
export function islandOf(place: Place, city?: string): string | undefined {
  if (place.island) return place.island;
  const zones = islandZonesFor(city ?? place.city);
  if (!zones.length) return undefined;

  const byName: IslandZone[] = [];
  for (const zone of zones) {
    if (namedIsland(zone, place.name)) byName.push(zone);
    else if (insideZone(zone, place)) return zone.name;
  }
  for (const zone of byName) {
    // 同名码头 / 轮渡站：只有真的落在岛上才算岛上的设施。
    if (TRANSPORT_RE.test(place.name) && !insideZone(zone, place)) continue;
    return zone.name;
  }
  return undefined;
}

export function withIsland<T extends Place>(place: T, city?: string): T {
  const island = islandOf(place, city);
  return island === place.island ? place : { ...place, island };
}

/** 批量补齐 island 字段；返回新数组，调用方的缓存对象不受影响 */
export function stampIslands<T extends Place>(
  places: readonly T[],
  city?: string,
): T[] {
  return places.map((place) => withIsland(place, city));
}
