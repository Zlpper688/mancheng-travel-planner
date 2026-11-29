// 字号护栏：界面里只许用七档阶梯，不许再写任意值。
//
// 2026-11-29 实测：源码里 21 种字号、416 处 text-[Npx]，65% 的文字小于 12px。
// 方案 §3.2 定的阶梯是 12 / 13 / 15 / 16 / 20 / 24 / 32 七档，
// 已写进 globals.css 的 @theme（micro / meta / body / body-lg / h3 / h2 / display）。
//
// 这条检查拦两件事：
//   1. 又写回 text-[13px] 这种硬编码——改一次全站就要全文搜，令牌就没意义了；
//   2. 低于 12px 的字号——中文正文的下限，方案里写死的。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOTS = ["src/components", "src/app"];
const MIN_PX = 12;
const ANY_PX = /text-\[(\d+(?:\.\d+)?)px\]/g;
const ALLOWED =
  "text-micro(12) / text-meta(13) / text-body(15) / text-body-lg(16) / text-h3(20) / text-h2(24) / text-display(32)";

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
      for (const match of line.matchAll(ANY_PX)) {
        const item = {
          file: relative(process.cwd(), file),
          line: index + 1,
          token: match[0],
        };
        arbitrary.push(item);
        if (Number(match[1]) < MIN_PX) tooSmall.push(item);
      }
    });
  }
}

if (tooSmall.length) {
  console.error(`字号过小（< ${MIN_PX}px）：`);
  for (const item of tooSmall) console.error(`  ${item.file}:${item.line}  ${item.token}`);
}

if (arbitrary.length) {
  console.error(`\n禁止任意值字号（共 ${arbitrary.length} 处），改用七档阶梯：${ALLOWED}`);
  for (const item of arbitrary.slice(0, 20)) {
    console.error(`  ${item.file}:${item.line}  ${item.token}`);
  }
  if (arbitrary.length > 20) console.error(`  …还有 ${arbitrary.length - 20} 处`);
}

if (tooSmall.length || arbitrary.length) process.exit(1);

console.log(`字号检查通过：没有任意值字号，也没有小于 ${MIN_PX}px 的字。`);
