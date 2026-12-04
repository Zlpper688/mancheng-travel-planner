// 形状护栏：圆角只许三档，阴影只许两档。
//
// 背景（2026-12-01 复诊）：全站 16 种圆角（rounded-full 211、rounded-xl 88、
// rounded-2xl 43，外加 8 种任意值）、14 种阴影（含 9 种手写的 shadow-[0_8px_18px_…]）。
// 「每个组件各画各的框」的直接后果就是看起来不像一个产品。
//
// 收敛方式不是把 200 多个类全改一遍，而是重定义 Tailwind 的圆角刻度
// （见 globals.css 的 --radius-*），再在这里拦住新的手写值：
//   control 12px（rounded-lg / xl）｜card 18px（rounded-2xl）｜panel 26px（rounded-3xl）
//   胶囊 rounded-full 是形状，不在这三档里
//   阴影只有 shadow-soft / shadow-lift；inset 内阴影属于特效，放行
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOTS = ["src/components", "src/app"];

/** 任意值圆角：一律不许（除了 rounded-full 这种形状类的写法）。 */
const ARBITRARY_RADIUS = /\brounded(?:-[tblr]{1,2})?-\[[^\]]+\]/g;
/** 任意值阴影：inset 特效放行，其余不许。 */
const ARBITRARY_SHADOW = /\bshadow-\[(?!inset)[^\]]*\]/g;
/** Tailwind 内置阴影档位：只能走 soft / lift。 */
const BUILTIN_SHADOW = /(?<!drop-)\bshadow-(?:sm|md|lg|xl|2xl)\b/g;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(tsx|ts)$/.test(name)) out.push(path);
  }
  return out;
}

const radius = [];
const shadow = [];
const builtinShadow = [];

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
      const at = { file: relative(process.cwd(), file), line: index + 1 };
      for (const match of line.matchAll(ARBITRARY_RADIUS)) {
        radius.push({ ...at, token: match[0] });
      }
      for (const match of line.matchAll(ARBITRARY_SHADOW)) {
        shadow.push({ ...at, token: match[0] });
      }
      for (const match of line.matchAll(BUILTIN_SHADOW)) {
        builtinShadow.push({ ...at, token: match[0] });
      }
    });
  }
}

const report = (title, items, hint) => {
  if (!items.length) return false;
  console.error(`\n${title}（共 ${items.length} 处）${hint ? `：${hint}` : ""}`);
  for (const item of items.slice(0, 12)) {
    console.error(`  ${item.file}:${item.line}  ${item.token}`);
  }
  if (items.length > 12) console.error(`  …还有 ${items.length - 12} 处`);
  return true;
};

let bad = false;
bad = report(
  "任意值圆角",
  radius,
  "只有三档：rounded-lg/xl(12) · rounded-2xl(18) · rounded-3xl(26)，胶囊用 rounded-full",
) || bad;
bad = report("任意值阴影", shadow, "只有 shadow-soft / shadow-lift；inset 内阴影可以保留") || bad;
bad = report("禁止 Tailwind 内置阴影", builtinShadow, "改用 shadow-soft / shadow-lift") || bad;

if (bad) process.exit(1);

console.log("形状检查通过：圆角三档、阴影两档，没有手写的任意值。");
