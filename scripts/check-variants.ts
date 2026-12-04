/**
 * 行程版本回归（npx tsx scripts/check-variants.ts）。
 *
 * 证明四件事：
 *   1. 排线不再依赖随机种子——同一个输入换 12 个种子，选点一个点都不变。
 *      这正是算法方案 §1.1 里「14:30 出门、没有午饭」那一类事故的根因。
 *   2. 同一输入连续两次调用完全一致（刷新不丢、发给别人的链接也一样）。
 *   3. 两个版本真的不一样，而且不是靠把一天削空换来的：轻松版点数更少，
 *      但每天仍有至少 2 个景点（宪法三：一天一个点是 P1）。
 *   4. 版本只在用户没表态时生效：用户自己填了偏好，版本让位。
 * 外加分享链接：v/g 能原样往返，老链接（没有这两个字段）回落到经典。
 *
 * 最后一节是**已知限制**：把偏好权重推到极限也改不动厦门的选点（候选池太薄）。
 * 它不是失败项，是一条可升级信号——等求解器/更厚的池子落地后这里会开始变化，
 * 到那时才该把「小众」版加回来。写在测试里，比写在文档里更难被忘掉。
 */
import { DEMO_HOTELS, XIAMEN_SIGHTS } from "../src/content/demo-xiamen";
import { DEFAULT_PARAMS } from "../src/lib/plan/params";
import {
  DEFAULT_VARIANT,
  VARIANTS,
  VARIANT_ORDER,
  applyVariantParams,
  describeVariant,
  prefsForVariant,
  variantOf,
} from "../src/lib/plan/variants";
import { NEUTRAL_PREFS, type TripVector } from "../src/lib/plan/prefs";
import { planKey } from "../src/lib/plan/prefetch-trip";
import { selectDays } from "../src/lib/plan/select";
import { decodeRecipe, encodeRecipe, type TripRecipe } from "../src/lib/share";
import type { Place } from "../src/lib/types";

let failed = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name} ${detail}`);
    failed += 1;
  }
}

const hotel: Place = DEMO_HOTELS[0];
// 用真实语料，不造夹具：造出来的池子可以随意调到刚好翻盘，
// 那样测的是「我会调参数」，不是「版本真的进了引擎」。
const pool = XIAMEN_SIGHTS.filter(
  (item) => !["food", "cafe", "hotel", "other"].includes(item.category),
);
const pace = "balanced" as const;
const base = {
  sights: pool,
  hotel,
  days: 3,
  pace,
  styles: ["citywalk"] as const,
  radiusKm: 12,
  transport: "auto" as const,
  city: "厦门",
};

function selectFor(seed: number, id: keyof typeof VARIANTS) {
  const variant = VARIANTS[id];
  return selectDays({
    ...base,
    styles: [...base.styles],
    seed,
    prefs: prefsForVariant(variant),
    params: applyVariantParams(DEFAULT_PARAMS, variant, pace),
  });
}

const signature = (seed: number, id: keyof typeof VARIANTS) =>
  selectFor(seed, id).days.map((day) => day.places.map((item) => item.id).join(">"));

const flat = (id: keyof typeof VARIANTS) =>
  selectFor(42, id).days.flatMap((day) => day.places.map((item) => item.id));

console.log("1) 同输入换种子，选点一个都不变");
const seeds = [1, 2, 3, 5, 7, 11, 42, 99, 256, 1024, 2048, 4096];
for (const id of VARIANT_ORDER) {
  const reference = signature(seeds[0], id).join("|");
  const drift = seeds.slice(1).filter((seed) => signature(seed, id).join("|") !== reference);
  ok(
    `「${VARIANTS[id].label}」版：${seeds.length} 个种子结果完全一致`,
    drift.length === 0,
    `有 ${drift.length} 个种子排出了不同结果（${drift.slice(0, 3).join(",")}）`,
  );
}

console.log("\n2) 同一输入连续两次调用完全一致");
for (const id of VARIANT_ORDER) {
  ok(`「${VARIANTS[id].label}」版可复现`, signature(42, id).join("|") === signature(42, id).join("|"));
}

console.log("\n3) 两版真的不一样，且没有把一天削空");
const classicDays = signature(42, "classic");
const easyDays = signature(42, "easy");
ok("轻松版与经典版不是同一份行程", classicDays.join("|") !== easyDays.join("|"));
ok(
  "轻松版每天的点数更少（这是它的定义，不是副作用）",
  easyDays.every((ids, index) => ids.split(">").filter(Boolean).length <= classicDays[index].split(">").filter(Boolean).length),
);
ok(
  "轻松版每天都还有至少 2 个景点（不会把一天削到只剩一个）",
  easyDays.every((ids) => ids.split(">").filter(Boolean).length >= 2),
  easyDays.join(" ｜ "),
);
const namesOf = (id: keyof typeof VARIANTS) =>
  selectFor(42, id).days.flatMap((day) => day.places.map((item) => item.name));
ok(
  "轻松版仍排进岛上的主景（必去覆盖没有被版本牺牲）",
  namesOf("easy").some((name) => name.includes("鼓浪屿")),
  namesOf("easy").join(" / "),
);

console.log("\n4) 版本只在用户没表态时生效");
const explicit: TripVector = { ...NEUTRAL_PREFS, novelty: 0.95, walkComfort: 0.9 };
ok("用户自己填了偏好：版本不覆盖", JSON.stringify(prefsForVariant(VARIANTS.easy, explicit)) === JSON.stringify(explicit));
ok("用户没表态：用版本预设", JSON.stringify(prefsForVariant(VARIANTS.easy)) === JSON.stringify(VARIANTS.easy.prefs));
ok("经典版就是中性偏好（与旧行为一致）", JSON.stringify(VARIANTS.classic.prefs) === JSON.stringify(NEUTRAL_PREFS));
ok("经典版不做容量位移", applyVariantParams(DEFAULT_PARAMS, VARIANTS.classic, pace) === DEFAULT_PARAMS);
ok(
  "轻松版每天少排一个（上限 -1，下限不低于 2）",
  JSON.stringify(applyVariantParams(DEFAULT_PARAMS, VARIANTS.easy, pace).sightsPerDay[pace]) === "[2,4]",
);
ok("非法版本号回落经典，不抛错", variantOf("whatever").id === DEFAULT_VARIANT && variantOf(undefined).id === DEFAULT_VARIANT);
ok("版本说明里带版本名", VARIANT_ORDER.every((id) => describeVariant(VARIANTS[id]).includes(VARIANTS[id].label)));

console.log("\n5) 分享链接带得上版本与同行老人");
const recipe: TripRecipe = {
  city: { name: "厦门", lng: 118.089, lat: 24.48, address: "福建省厦门市" },
  hotel: { id: "h", name: "中山路一带", category: "hotel", lat: 24.456, lng: 118.08, source: "demo" },
  days: 3,
  date: "2026-12-02",
  pace,
  styles: ["citywalk"],
  transport: "auto",
  budgetTier: "comfort",
  adults: 2,
  children: 0,
  seniors: 2,
  seed: 42,
  variant: "easy",
  farDays: null,
};
const decoded = decodeRecipe(`?${encodeRecipe(recipe)}`, recipe);
ok("版本原样往返", decoded?.variant === "easy", `得到 ${decoded?.variant}`);
ok("同行老人原样往返", decoded?.seniors === 2, `得到 ${decoded?.seniors}`);

const legacy = decodeRecipe(
  "?q=%E5%8E%A6%E9%97%A8&qx=118.089&qy=24.48&h=%E4%B8%AD%E5%B1%B1%E8%B7%AF&hx=118.08&hy=24.456&d=3&dt=2026-12-02&p=balanced&s=citywalk&sd=42",
  {
    ...recipe,
    handle: undefined,
    variant: DEFAULT_VARIANT,
    seniors: 0,
  } as TripRecipe,
);
ok(
  "老链接（没有 v/g）回落到经典、老人 0",
  legacy?.variant === "classic" && legacy?.seniors === 0,
  `得到 ${legacy?.variant}/${legacy?.seniors}`,
);
ok(
  "经典版不把 v 写进地址（链接短一点）",
  !new URLSearchParams(encodeRecipe({ ...recipe, variant: "classic" })).has("v"),
);

console.log("\n6) 单飞键：版本要区分，种子不该区分");
const keyInput = {
  city: "厦门",
  center: [118.073, 24.456] as [number, number],
  days: 3,
  date: "2026-12-02",
  pace,
  styles: ["citywalk"] as const,
  transport: "auto" as const,
  budgetTier: "comfort" as const,
  adults: 2,
  children: 0,
  seed: 42,
};
ok(
  "同输入换种子 → 同一个单飞键（内容一样，不该算两遍）",
  planKey({ ...keyInput, styles: [...keyInput.styles] }) ===
    planKey({ ...keyInput, styles: [...keyInput.styles], seed: 7 }),
);
ok(
  "换成轻松版 → 不同的单飞键（否则会串版）",
  planKey({ ...keyInput, styles: [...keyInput.styles] }) !==
    planKey({ ...keyInput, styles: [...keyInput.styles], variant: "easy" }),
);

console.log("\n7) 已知限制：只改偏好权重改不动选点（可升级信号，不算失败）");
const weightOnly = selectDays({
  ...base,
  styles: [...base.styles],
  seed: 42,
  // 只推「名气/小众/出片/小吃」四维；走路意愿保持中性——
  // 走路的权重是能量出效果的（那正是轻松版的杠杆），不能混进来。
  prefs: { ...NEUTRAL_PREFS, novelty: 0, photoScore: 1, localFoodWeight: 1 },
}).days.flatMap((day) => day.places.map((item) => item.id));
if (weightOnly.join("|") === flat("classic").join("|")) {
  console.log(
    "  · 只推名气/小众/出片/小吃四维到极限，选点仍与经典一致——厦门同簇可替换点太少。",
  );
  console.log(
    "    「小众」版因此没有上线（点了不动等于骗人）。等候选池变厚或求解器落地后，" +
      "这一段会开始打印不同结果，那时再把版本加回来。",
  );
} else {
  console.log("  · 权重已经能改变选点——可以开始评估加回「小众」版了。");
}

console.log(
  failed === 0
    ? "\n通过：排线确定、两版可辨、用户偏好优先、老链接不炸"
    : `\n失败 ${failed} 项`,
);
if (failed > 0) process.exit(1);
