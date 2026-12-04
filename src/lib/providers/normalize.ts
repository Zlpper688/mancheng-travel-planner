import { haversine } from "../geo";
import type { Category, Place } from "../types";
import { SCENIC_AREA } from "./fame";

const CAFE_RE =
  /咖啡|茶室|茶馆|茶空间|甜品|烘焙|奶茶|coffee|caf[eé]|tea\s*house/i;
const FOOD_RE =
  /餐厅|饭店|小吃|酒楼|菜馆|面馆|海鲜|火锅|烧烤|食堂|餐吧|大排档|酒吧|酒馆|米粉|烧肉|餐厅|restaurant|bistro|diner|bar\b/i;
const MUSEUM_RE =
  /博物馆|博物院|美术馆|纪念馆|展览馆|艺术馆|科技馆|图书馆|书院|museum|gallery/i;
const TEMPLE_RE =
  /寺|庙|庵|道观|教堂|礼拜堂|祠堂|清真寺|church|temple|shrine|cathedral/i;
const BEACH_RE = /沙滩|海滩|银滩|金滩|海滨|浴场|海边|滩|beach/i;
const VIEW_RE =
  /观景|观景台|眺望|索道|天台|灯塔|观景平台|lookout|viewpoint/i;
const PARK_RE =
  /公园|植物园|花园|绿地|湿地|绿道|动物园|园\b|park|garden/i;
const MARKET_RE = /市场|菜场|菜市|夜市|集市|market/i;
const STREET_RE =
  /步行街|老街|古街|街|路|巷|弄|里|坊|古城|古镇|村|镇|文创园|艺术区|社区|street|alley|quarter/i;
const NATURE_RE =
  /山|森林|峡谷|瀑布|溪|湖|岛|湾|湿地|自然保护区|mountain|forest|lake|island|bay/i;
const HOTEL_RE =
  /酒店|宾馆|民宿|旅馆|客栈|青旅|公寓|hotel|hostel|guesthouse|inn/i;
const ATTRACTION_RE =
  /景区|景点|遗址|炮台|城堡|古建|文化村|游乐|马戏|水族馆|海洋馆|塔|楼|阁|桥|码头|广场|attraction|zoo|aquarium|monument|memorial|castle|bridge|square/i;

export function classifyPlace(
  name: string,
  typeText = "",
  typecode = "",
  tags: Record<string, string> = {},
): Category {
  const haystack = `${name} ${typeText}`.toLowerCase();

  if (tags.tourism === "hotel" || tags.tourism === "guest_house") return "hotel";
  if (HOTEL_RE.test(name)) return "hotel";
  if (typecode.startsWith("100") && !tags.amenity) return "hotel";

  if (tags.amenity === "cafe") return "cafe";
  if (tags.amenity === "restaurant" || tags.amenity === "food_court") return "food";
  if (tags.amenity === "marketplace") return "market";
  if (CAFE_RE.test(name)) return "cafe";
  if (FOOD_RE.test(name) || typecode.startsWith("0505")) {
    return typecode.startsWith("0505") || CAFE_RE.test(haystack) ? "cafe" : "food";
  }
  if (typecode.startsWith("050")) return "food";

  // 文创园、皇家驿站常被 OSM 标成 leisure=park，但游客去的是街区/园区而非绿地。
  if (/驿站|文创园|创意园|艺术区/.test(name)) return "street";

  // 步行街 / 广场 / 商场：「春熙路」「宽窄巷子」「南锣鼓巷」「王府井」「天安门广场」
  // 在 OSM 里都不是 tourism=attraction，而是 highway=pedestrian / place=square，
  // 只按 tourism 取点会把一整类城市地标漏掉。
  if (tags.highway === "pedestrian" || tags.place === "square" || tags.shop === "mall") {
    return "street";
  }

  if (tags.tourism === "museum" || tags.tourism === "gallery") return "museum";
  if (MUSEUM_RE.test(name)) return "museum";

  if (tags.tourism === "viewpoint") return "viewpoint";
  if (tags.natural === "beach") return "beach";
  if (tags.leisure === "park" || tags.leisure === "garden") return "park";
  if (tags.historic && TEMPLE_RE.test(name)) return "temple";

  if (BEACH_RE.test(name)) return "beach";
  if (TEMPLE_RE.test(name)) return "temple";
  if (VIEW_RE.test(name)) return "viewpoint";
  if (PARK_RE.test(name)) return "park";
  if (MARKET_RE.test(name)) return "market";

  if (typecode.startsWith("110") || typecode.startsWith("140")) {
    if (STREET_RE.test(name)) return "street";
    if (NATURE_RE.test(name)) return "nature";
    return typecode.startsWith("140") ? "museum" : "attraction";
  }

  if (STREET_RE.test(name)) return "street";
  if (NATURE_RE.test(name)) return "nature";
  if (ATTRACTION_RE.test(haystack)) return "attraction";
  if (tags.tourism === "attraction") return "attraction";
  return "other";
}

/**
 * 名字归一：去括号、去标点、去城市名前缀。
 *
 * 城市名原来写死成「厦门」——这是通用函数，别的城市过不来：
 * 「西安大雁塔」和「大雁塔」永远对不上，实测西安 3 天把同一座塔排进了同一天。
 * 现在城市名由调用方传入；不传就只做通用清理，不再偏袒任何一座城。
 */
export function cleanNameForMatch(value: string, city?: string): string {
  let out = value
    .toLowerCase()
    .replace(/[（(【\[].*?[）)】\]]/g, "")
    .replace(/(景区|景点|旅游区|游客中心)/g, "")
    .replace(/[\s·\-—_,，。.:：;；'"“”‘’!！?？、/\\]/g, "")
    .trim();
  const short = city?.trim().replace(/市$/, "");
  if (short) out = out.split(short).join("").trim();
  return out;
}

export function nameSimilarity(query: string, candidate: string, city?: string): number {
  const a = cleanNameForMatch(query, city);
  const b = cleanNameForMatch(candidate, city);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (b.includes(a) || a.includes(b)) {
    return 0.68 + (Math.min(a.length, b.length) / Math.max(a.length, b.length)) * 0.3;
  }
  const charsA = new Set(a.split(""));
  const charsB = new Set(b.split(""));
  let overlap = 0;
  charsA.forEach((char) => {
    if (charsB.has(char)) overlap++;
  });
  const dice = (2 * overlap) / (charsA.size + charsB.size);
  return dice * 0.55;
}

export function numberOrUndefined(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseAmapLocation(value: unknown): [number, number] | null {
  if (typeof value !== "string") return null;
  const [lng, lat] = value.split(",").map(Number);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return [lng, lat];
}

/** 餐饮/咖啡/酒店不去参与「同名同景」合并：连锁店本来就该各算各的。 */
function mergesBySightName(category: Place["category"]): boolean {
  return !["food", "cafe", "hotel", "other"].includes(category);
}

export function dedupePlaces(places: Place[]): Place[] {
  const out: Place[] = [];
  for (const place of places) {
    const duplicate = out.some((existing) => {
      const distance =
        Math.abs(existing.lat - place.lat) + Math.abs(existing.lng - place.lng);
      const sameName =
        cleanNameForMatch(existing.name, existing.city ?? place.city) ===
        cleanNameForMatch(place.name, place.city ?? existing.city);
      // 同名景点在 2 km 内按同一个地方处理。
      // 原来这里只有 0.003（约 300 m），于是「厦门大学」和「厦门大学（思明校区）」
      // 会被当成两个点，排进同一次行程的两天里——跨天重复的根因之一。
      // 景点（校区、景区大门、索道口）本来就可以差一两公里；
      // 餐饮咖啡仍用严格阈值，避免把同名的连锁店并成一间。
      const sameNameRadius =
        mergesBySightName(place.category) && mergesBySightName(existing.category)
          ? 0.02
          : 0.003;
      return (sameName && distance < sameNameRadius) || distance < 0.00008;
    });
    if (!duplicate) out.push(place);
  }
  return out;
}

const SCENIC_PARENT = new RegExp(
  `${SCENIC_AREA.source}|古镇|古城|驿站|文化园`,
);

const GATE_NAME = /(?:东|西|南|北|正|大)门$/;

/** OSM 的 name:zh 偶尔是错别字或旧称；主 name 带中文时以主 name 为准。 */
export function readOsmName(tags: Record<string, string>): string | undefined {
  const primary = (tags.name ?? "").trim();
  if (primary && /[\u4e00-\u9fa5]/.test(primary)) return primary;
  return (
    tags["name:zh-Hans"] ||
    tags["name:zh"] ||
    primary ||
    tags["name:en"]
  )?.trim();
}

/** 「嵖岈山东门」「嵖岈山南门」是同一片景区，统一回景区本体名。 */
export function normalizePoiName(raw: string): string {
  const match = raw.match(
    /^(.{2,}(?:山|峰|景区|公园|古镇|古城|寺|湖|岛|峡谷|洞|园|陵|庙|宫))(?:(?:东|西|南|北|正|大)门)$/,
  );
  return match?.[1] ?? raw;
}

/** 景区内部的观景台、花海、某座峰不该和景区本体平级成候选。 */
export function collapseScenicChildren(places: Place[]): Place[] {
  const parents = places.filter((place) => SCENIC_PARENT.test(place.name));
  if (!parents.length) return places;
  return places.filter((place) => {
    if (parents.includes(place)) return true;
    if (place.category === "museum" || place.category === "temple") return true;
    // 景区大门可能离游客中心几公里，单独作为候选没有意义。
    const radius = GATE_NAME.test(place.name) ? 5 : 2;
    return !parents.some(
      (parent) =>
        parent.id !== place.id &&
        haversine([parent.lng, parent.lat], [place.lng, place.lat]) < radius,
    );
  });
}

export function isChainRestaurant(name: string): boolean {
  return /星巴克|瑞幸|麦当劳|肯德基|汉堡王|必胜客|赛百味|华莱士|蜜雪冰城|正新鸡排|绝味鸭脖|周黑鸭/.test(
    name,
  );
}

/**
 * 自动选点的质量门槛。
 *
 * 开放数据的候选池里混着三类没有游玩价值的点（实测都在行程里出现过）：
 *   1. 没翻译的名字 —— pingjiangroad、oceanarium，纯小写拉丁字母几乎必是碎片；
 *   2. 墓葬碑刻类微景点 —— 段功墓、李元阳墓、张士诚纪功碑，本地人都不去；
 *   3. 低热度的「XX遗址/旧址/故居/祠」—— 真有名的（武侯祠、金沙遗址）
 *      评分/热度条件会把它们捞回来，只剩冷门碎片被挡住。
 *
 * 门槛只作用于自动选点：攻略固定点、用户锁定/勾选的点不走这条判断。
 */
const JUNK_NAME_RE =
  /(墓|坟|殉难|烈士|惨案|陵园|公墓|骨灰|纪功碑|纪念碑|纪念塔|经幢|界碑|界桩|拴马桩|衣冠冢|灵塔|墓塔|舍利塔|砖楼|民居旧址)/;
/**
 * 「遗址 / 旧址 / 故居 / 祠堂」这一族：真名胜（金沙遗址、武侯祠、杜甫草堂）
 * 靠名气条件放行，冷门碎片才拦。
 *
 * 2026-12-01 复诊实测漏网点：大理「阳苴咩城遗址」「三阳城遗址」「马龙遗址」
 * 「杨杰故居」全部进了行程。查下来两个原因：
 *   ① 只匹配**结尾**，带后缀的写法漏了；
 *   ② 开放数据（OSM / Wikidata）的 popularity 一律是 5 分，靠「热度 < 4.15」
 *      这道闸门什么也拦不住——热度在这一层是假信号。
 * 所以改成「按标签认类型」：archaeological_site / ruins / memorial 这些标签
 * 说明这就是一处遗迹或纪念碑，跟名气无关。
 */
const LOW_VALUE_NAME_RE = /(遗址|旧址|故居|祠|公馆|会馆|故居纪念馆)/;
/** 遗迹/纪念物类标签：命中即视为微景点，除非在下面的名胜白名单里。 */
const RELIC_TAG_RE =
  /^(archaeological_site|ruins|memorial|monument|plaque|stone|boundary_stone|wayside_shrine|artwork|sculpture|city_gate)$/;
/**
 * 真名胜白名单：名字里带「遗址」但确实值得专程去的那几处。
 * 这几位在开放数据里同样是 archaeological_site，一刀切会把它们误杀。
 */
const FAMOUS_RELIC_RE =
  /(金沙遗址|三星堆|殷墟|良渚|半坡|周口店|元谋人|大明宫|未央宫|圆明园|海昏侯)/;
const HERITAGE_FAME_FLOOR = 4.6;

/** 「相机博物馆」「XX 美术馆」这类小众展馆：名不见经传的馆不值得占一个下午。 */
const MICRO_MUSEUM_RE = /(博物馆|美术馆|展览馆|纪念馆|陈列馆)/;
const MICRO_MUSEUM_FLOOR = 4.35;

/**
 * 开放数据把商家的经营描述直接写进 name：
 * `Need Shop (jewelry, clothes and artwork)`、`Need Shop (bags)`。
 * 它们照着 attraction 分类进来，评分还不低，于是被当成一个「景点」塞进行程。
 * 判据收紧成「括号里带逗号的罗列 + 整串没有汉字」，避免误伤
 * 「大理古城（南门，洋人街）」这种本地写法。
 */
const PROMO_NAME_RE = /[（(][^）)]*[,，][^）)]*[）)]/;
const CJK_RE = /[\u4e00-\u9fa5]/;

export function isJunkSightName(name: string): boolean {
  const trimmed = name.trim();
  // 大小写不敏感：实测青岛的开放数据里有「Oceanarium」这种首字母大写的漏网鱼。
  if (/^[a-z0-9\s\-']+$/i.test(trimmed)) return true;
  // 纯英文的「商家名 + 括号清单」，是 OSM 的店铺描述而不是景点。
  if (!CJK_RE.test(trimmed) && PROMO_NAME_RE.test(trimmed)) return true;
  return JUNK_NAME_RE.test(trimmed);
}

export function isLowValueSight(place: Place): boolean {
  const popularity = place.popularity ?? 0;
  const rating = place.rating ?? 0;
  const tags = place.tags ?? [];
  const famous = FAMOUS_RELIC_RE.test(place.name);
  // 遗迹 / 纪念碑 / 雕塑这类标签：开放数据把它们和真景点混在一个池子里，
  // 名字再好听也不是「来这座城市该去的地方」。
  if (!famous && tags.some((tag) => RELIC_TAG_RE.test(tag))) return true;
  // 遗址族按名字兜一层：没有真实口碑（评分）的，一律不进自动选点。
  // 「热度够高就放行」优先于「没评分就拦」——武侯祠这种只有热度数据、
  // 没有点评分的老牌名胜，不能因为评分字段是空的就被当成冷门旧居。
  if (!famous && LOW_VALUE_NAME_RE.test(place.name)) {
    if (popularity < HERITAGE_FAME_FLOOR && rating < 4.7) return true;
  }
  // 冷门小馆：地图上热度一般、口碑也没特别高的展馆，去一趟不如多走两条街。
  if (MICRO_MUSEUM_RE.test(place.name)) {
    if (popularity < MICRO_MUSEUM_FLOOR && rating < 4.6) return true;
  }
  return false;
}

/** 自动选点要不要排除这个点（带 must 标记的知识库必去点永远保留）。 */
export function autoSightBlocked(place: Place): boolean {
  if (place.tags?.includes("must")) return false;
  return isJunkSightName(place.name) || isLowValueSight(place);
}

export function cityShortName(city: string): string {
  return city.replace(/市$/, "").trim();
}
