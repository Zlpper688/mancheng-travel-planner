/**
 * 「这是不是同一个地方」的判定。
 *
 * 抽成独立模块是因为两个地方要用同一把尺子：
 *   · audit.ts —— 事后体检，把「同一个点排进两天」报出来；
 *   · select 的跨天去重 —— 排线时就不让这种事发生。
 * 两边各写一套的话，迟早出现「体检说重复、去重却说没重复」。
 */

/**
 * 判定键。
 *
 * 只比 id 是不够的：同一处景点在 OSM / 维基数据 / 本地知识库里各有各的 id，
 * 名字还会带后缀（「厦门大学」vs「厦门大学（思明校区）」）。实测就有一次
 * 3 天行程里排进了两次厦大、两次沙坡尾，而按 id 判重一声没吭。
 * 所以键取「去括号、去符号后的名字 + 类别」，坐标只在名字对不上时做兜底。
 */
export function placeKeyOf(place: {
  name: string;
  category: string;
  lat: number;
  lng: number;
}): string {
  const name = place.name
    .replace(/[（(【\[].*?[）)】\]]/g, "")
    .replace(/[\s·•\-—_]/g, "")
    .toLowerCase();
  return `${place.category}|${name}`;
}

/** 名字不同但离得极近（150 m 内）也算同一处，兜住「XX 东门 / XX 景区」这类录法。 */
export function nearSamePlace(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): boolean {
  const dLat = (a.lat - b.lat) * 111.32;
  const dLng =
    (a.lng - b.lng) * 111.32 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLng) <= 0.15;
}

/** 两处点位是不是「同一处」：键相同，或坐标在 150 m 内。 */
export function isSameSpot(
  a: { name: string; category: string; lat: number; lng: number },
  b: { name: string; category: string; lat: number; lng: number },
): boolean {
  return placeKeyOf(a) === placeKeyOf(b) || nearSamePlace(a, b);
}

/**
 * 名字是不是「同一处」的两种叫法：相同，或一方包含另一方（短名 ≥3 字）。
 *
 * 只用在**同一天**的判重上（跨天判「同一片」另有同名函数）：近 + 名字相关
 * 才算重录。只看距离会把景区里相邻的两个真景点（太清宫财神殿 / 观海亭，66 m）
 * 当成重复，砍掉一个之后那天反而变秃。
 */
export function namesRelate(a: { name: string }, b: { name: string }): boolean {
  const left = a.name.replace(/[（(【\[].*?[）)】\]]/g, "").trim();
  const right = b.name.replace(/[（(【\[].*?[）)】\]]/g, "").trim();
  if (left === right) return true;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return short.length >= 3 && long.includes(short);
}

/**
 * 同一天里的「同一个点」：键相同，或「离得极近且名字相关」。
 *
 * 与 `isSameSpot` 的区别就是后半句：远的不管（那是同片区）、近但名字毫不相干的
 * 也不管（那是景区里两个挨着的景点）。同一天判重宁可漏报，也不要把真景点砍掉。
 */
export function isSameStop(
  a: { name: string; category: string; lat: number; lng: number },
  b: { name: string; category: string; lat: number; lng: number },
): boolean {
  if (placeKeyOf(a) === placeKeyOf(b)) return true;
  return nearSamePlace(a, b) && namesRelate(a, b);
}
