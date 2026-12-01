// 排版护栏：字号只许用阶梯令牌，黄油体只许上标题。
//
// 背景（2026-12-01 复诊）：全站 482 处 text-micro，占文字总量 72%，
// 界面「看起来不像成品」的第一原因就是没有层级；同时 61 处 font-serif
// 里有一半是拿海报用的黄油体去排 13–17px 的小字，小字号下字形上沿平、
// 笔画粗，看着像被削了顶。
//
// 这条检查拦四件事：
//   1. 又写回 text-[13px] 这种硬编码——改一次全站就要全文搜，令牌就没意义了；
//   2. 低于 13px 的字号——中文正文的下限；
//   3. Tailwind 自带的 text-sm / text-lg / text-xl 之类——它们绕过令牌，
//      是「令牌层只管颜色和字号，却管不住实际用法」的漏洞；
//   4. font-serif 配 body/meta/micro——黄油体只留给 ≥20px 的标题。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOTS = ["src/components", "src/app"];
const MIN_PX = 13;
const ANY_PX = /text-\[(\d+(?:\.\d+)?)(px|rem|em)\]/g;
/** Tailwind 内置字号：一律不许用，只能走 @theme 里的阶梯。 */
const BUILTIN_SIZE = /\btext-(?:xs|sm|base|lg|xl|2xl|3xl|4xl|5xl)\b/g;
/** 阶梯里的「小字档」，黄油体不许配它们。 */
const SMALL_STEP = /\btext-(?:micro|meta|body|body-lg)\b/;
const ALLOWED =
  "text-micro(13) / text-meta(14) / text-body(15) / text-body-lg(17) / text-h3(20) / text-h3-lg(22) / text-h2(26) / text-h1(30) / text-display(34)";

/**
 * 所有合法的 text-* 类名。不在这张表里的 text-xxx 会**静默失效**
 * （Tailwind 生成不出类，元素回落到父级字号）——这正是
 * `text-h1` / `text-h3-lg` 被用了 10 次却一直没生效的原因。
 * 所以这张表既是白名单，也是「拼错会报错」的护栏。
 */
const SIZE_TOKENS = new Set([
  "micro", "meta", "body", "body-lg", "h3", "h3-lg", "h1", "h2", "display",
]);
const COLOR_TOKENS = new Set([
  "ink", "ink-soft", "ink-faint", "paper", "paper-deep", "card", "line",
  "accent", "accent-deep", "accent-soft", "jade", "jade-soft", "amber",
  "amber-soft", "danger", "danger-soft", "white", "black", "transparent", "current", "inherit",
]);
const OTHER_TEXT = new Set([
  "left", "center", "right", "justify", "start", "end", "balance", "pretty",
  "wrap", "nowrap", "clip", "ellipsis", "truncate",
]);
const TEXT_CLASS = /\btext-([a-z0-9-]+)\b/g;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(tsx|ts)$/.test(name)) out.push(path);
  }
  return out;
}

const arbitrary = [];
const tooSmall = [];
const builtin = [];
const serifTooSmall = [];
const unknownToken = [];

for (const root of ROOTS) {
  let files = [];
  try {
    files = walk(root);
  } catch {
    continue;
  }
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      const at = { file: relative(process.cwd(), file), line: index + 1, token: "" };
      for (const match of line.matchAll(ANY_PX)) {
        arbitrary.push({ ...at, token: match[0] });
        const px = match[2] === "px" ? Number(match[1]) : Number(match[1]) * 16;
        if (px < MIN_PX) tooSmall.push({ ...at, token: match[0] });
      }
      for (const match of line.matchAll(BUILTIN_SIZE)) {
        builtin.push({ ...at, token: match[0] });
      }
      for (const match of line.matchAll(TEXT_CLASS)) {
        const name = match[1];
        if (SIZE_TOKENS.has(name) || COLOR_TOKENS.has(name) || OTHER_TEXT.has(name)) continue;
        // 带透明度后缀的颜色（text-ink/60）与 text-[..] 不在这里判。
        if (name.startsWith("[")) continue;
        unknownToken.push({ ...at, token: match[0] });
      }
      if (line.includes("font-serif") && SMALL_STEP.test(line)) {
        const hit = line.match(SMALL_STEP);
        serifTooSmall.push({ ...at, token: hit ? hit[0] : "font-serif" });
      }
    });
  }
}

const report = (title, items, hint) => {
  if (!items.length) return false;
  console.error(`\n${title}（共 ${items.length} 处）${hint ? `：${hint}` : ""}`);
  for (const item of items.slice(0, 15)) {
    console.error(`  ${item.file}:${item.line}  ${item.token}`);
  }
  if (items.length > 15) console.error(`  …还有 ${items.length - 15} 处`);
  return true;
};

let bad = false;
bad = report(`字号过小（< ${MIN_PX}px）`, tooSmall) || bad;
bad = report("禁止任意值字号", arbitrary, `改用阶梯：${ALLOWED}`) || bad;
bad = report(
  "不存在的字号令牌（会被静默忽略）",
  unknownToken,
  `只有这些是字号：${ALLOWED}`,
) || bad;
bad = report("禁止 Tailwind 内置字号", builtin, `改用阶梯：${ALLOWED}`) || bad;
bad = report(
  "黄油体不许排小字",
  serifTooSmall,
  "font-serif 只配 text-h3 / text-h2 / text-display；正文与按钮用黑体",
) || bad;

if (bad) process.exit(1);

console.log(
  `排版检查通过：字号都在阶梯内且不小于 ${MIN_PX}px，黄油体只出现在标题级。`,
);
