/**
 * 城市玩法能力回归检查（npx tsx scripts/check-city-options.ts）。
 *
 * 背景（用户实测报的问题）：
 *   大多数内陆城市（杭州、成都、西安…）的「旅行风格」里也有「环海漫游」。
 *   点了之后引擎按海边偏好给湖边点位加成，产出和人预期对不上。
 *
 * 真相源是 content/city-facts.generated.ts 的城市能力画像：
 *   capabilities.sea / lake → 决定 coastal 风格、coast / boat 心愿是否成立。
 * 这里守三条：内陆不出现海类、沿海保留、任何入口（设置页 / 请求体）都过同一把关。
 */
import { readFileSync } from "node:fs";
import {
  cityWaterCapability,
  compatibleExperiencesForCity,
  compatibleStylesForCity,
  experiencesForCity,
  stylesForCity,
} from "../src/lib/city-options";

let failed = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  }
}

const styleIds = (city: string): string[] =>
  stylesForCity(city).map((style) => style.id);
const expIds = (city: string): string[] =>
  experiencesForCity(city).map((item) => item.id);

console.log("1) 内陆城市不出现海类玩法");
for (const city of ["杭州", "成都", "西安", "北京"]) {
  const caps = cityWaterCapability(city);
  ok(`${city} 被判定为无海`, caps.sea === false, JSON.stringify(caps));
  ok(`${city} 没有「环海漫游」`, !styleIds(city).includes("coastal"));
  ok(`${city} 没有「海边」心愿`, !expIds(city).includes("coast"));
}
ok("成都（无海无湖）也没有「坐船」", !expIds("成都").includes("boat"));
ok(
  "杭州（有西湖）保留「坐船」，但依然没有「海边」",
  expIds("杭州").includes("boat") && !expIds("杭州").includes("coast"),
);
ok(
  "内陆城市其余风格都在（不是整块内容被删）",
  ["citywalk", "classic", "culture", "foodie", "family"].every((id) =>
    styleIds("成都").includes(id),
  ),
);

console.log("\n2) 沿海城市照常保留");
for (const city of ["厦门", "青岛"]) {
  ok(`${city} 有「环海漫游」`, styleIds(city).includes("coastal"));
  ok(`${city} 有「海边 / 坐船」`, expIds(city).includes("coast") && expIds(city).includes("boat"));
}

console.log("\n3) 未知城市按中性口径（宁可不给海，也不给错）");
ok("不认识的县城没有「环海漫游」", !styleIds("某某县").includes("coastal"));

console.log("\n4) 换城市时旧选择被剔掉，且不会剔空");
ok(
  "杭州 + [citywalk, coastal] → 只留 citywalk",
  JSON.stringify(compatibleStylesForCity("杭州", ["citywalk", "coastal"])) ===
    JSON.stringify(["citywalk"]),
);
ok(
  "全是海类时退回「精华打卡」",
  JSON.stringify(compatibleStylesForCity("成都", ["coastal"])) ===
    JSON.stringify(["classic"]),
);
ok(
  "成都 + [coast, boat, food] → 只留 food",
  JSON.stringify(
    compatibleExperiencesForCity("成都", ["coast", "boat", "food"]),
  ) === JSON.stringify(["food"]),
);

console.log("\n5) 结构护栏：设置页与请求体都过同一把关");
const flow = readFileSync(
  new URL("../src/components/setup/SetupFlow.tsx", import.meta.url),
  "utf8",
);
ok(
  "三步设置页用 stylesForCity 渲染风格",
  /styleOptions\.map\(/.test(flow) && /stylesForCity\(city\.name\)/.test(flow),
);
ok(
  "三步设置页用 experiencesForCity 渲染心愿",
  /experienceOptions\.map\(/.test(flow),
);
const panel = readFileSync(
  new URL("../src/components/SetupPanel.tsx", import.meta.url),
  "utf8",
);
ok(
  "设置抽屉同样按城市过滤",
  /stylesForCity\(city\.name\)/.test(panel) &&
    /experiencesForCity\(city\.name\)/.test(panel),
);
const app = readFileSync(
  new URL("../src/components/PlannerApp.tsx", import.meta.url),
  "utf8",
);
ok(
  "发请求前按城市再过滤一次",
  /compatibleStylesForCity\(nextCity\.name, nextStyles\)/.test(app),
);
const validate = readFileSync(
  new URL("../src/lib/plan/validate.ts", import.meta.url),
  "utf8",
);
ok(
  "服务端校验兜底（聊天 / 旧客户端也绕不过）",
  /styleAllowedForCity\(city, style\)/.test(validate) &&
    /experienceAllowedForCity\(city, id\)/.test(validate),
);

if (failed) {
  console.error(`\n${failed} 项未通过`);
  process.exit(1);
}
console.log("\n全部通过");
