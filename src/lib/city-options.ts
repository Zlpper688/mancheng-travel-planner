import { CITY_FACTS, NEUTRAL_FACTS } from "@/content/city-facts.generated";
import { STYLES } from "./constants";
import { EXPERIENCE_OPTIONS, type ExperienceOption } from "./plan/experience-options";
import type { ExperienceId, StyleId } from "./types";

/**
 * 城市能提供什么玩法——设置页与换城市逻辑共用的一份口径。
 *
 * 之前设置页直接铺开 STYLES 全量清单：杭州、成都这种内陆城市也能选
 * 「环海漫游」。选完引擎只能按「海边」偏好给湖边点位加成，产出和人预期对不上，
 * 用户的原话是「有些城市没有海，为什么会有环海漫游」。
 *
 * 真相源是 content/city-facts.generated.ts（离线生成的城市能力画像），
 * 与聊天侧 chat/draft.ts 的剔除规则一致：无海去 coastal / coast，无海无湖去 boat。
 */
function factsForCity(city: string) {
  const raw = city.trim();
  const short = raw.replace(/(市|特别行政区|自治州|地区|盟|县)$/, "");
  return CITY_FACTS[raw] ?? CITY_FACTS[short] ?? NEUTRAL_FACTS;
}

export interface CityWaterCapability {
  sea: boolean;
  lake: boolean;
  /** 有海或湖就能坐船；两者都没有时「坐船」也只是个空选项。 */
  water: boolean;
}

export function cityWaterCapability(city: string): CityWaterCapability {
  const caps = factsForCity(city).capabilities;
  return { sea: caps.sea, lake: caps.lake, water: caps.sea || caps.lake };
}

/** 设置页可选的旅行风格：内陆城市不出现「环海漫游」。 */
export function stylesForCity(city: string) {
  const { sea } = cityWaterCapability(city);
  return STYLES.filter((style) => (style.id === "coastal" ? sea : true));
}

export function styleAllowedForCity(city: string, id: StyleId): boolean {
  return stylesForCity(city).some((style) => style.id === id);
}

export function experienceAllowedForCity(
  city: string,
  id: ExperienceId,
): boolean {
  const { sea, water } = cityWaterCapability(city);
  if (id === "coast") return sea;
  if (id === "boat") return water;
  return true;
}

/** 设置页可勾的「最想做的事」：同样按城市能力剔除海/船类。 */
export function experiencesForCity(city: string): ExperienceOption[] {
  return EXPERIENCE_OPTIONS.filter((option) =>
    experienceAllowedForCity(city, option.id),
  );
}

/** 换城市时把旧选择里已经不成立的项剔掉，避免「杭州 + 环海漫游」这种组合。 */
export function compatibleStylesForCity(
  city: string,
  styles: StyleId[],
): StyleId[] {
  const kept = styles.filter((id) => styleAllowedForCity(city, id));
  // 至少保留一种风格：全是海类时退回「精华打卡」，别让引擎收到空数组。
  return kept.length ? kept : ["classic"];
}

export function compatibleExperiencesForCity(
  city: string,
  experiences: ExperienceId[],
): ExperienceId[] {
  return experiences.filter((id) => experienceAllowedForCity(city, id));
}
