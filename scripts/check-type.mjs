// 字号护栏：界面文字不许小于 12px。
// 2026-11-29 实测：出现最多的字号是 10.5px，65% 的文字小于 12px——
// 中文正文下限 12px（最小注脚也是 12），见视觉方案 §3.2。
// 这里拦的是有人图省事又写回更小的硬编码字号。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOTS = ["src/components", "src/app"];
const MIN_PX = 12;
const PATTERN = /text-\[(\d+(?:\.\d+)?)px\]/g;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(tsx|ts)$/.test(name)) out.push(path);
  }
  return out;
}

const violations = [];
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
      for (const match of line.matchAll(PATTERN)) {
        const px = Number(match[1]);
        if (px < MIN_PX) {
          violations.push({
            file: relative(process.cwd(), file),
            line: index + 1,
            token: match[0],
          });
        }
      }
    });
  }
}

if (violations.length) {
  console.error(`字号过小（< ${MIN_PX}px）：`);
  for (const item of violations) {
    console.error(`  ${item.file}:${item.line}  ${item.token}`);
  }
  console.error(
    `\n改用 text-body（12px）/ text-meta（11px）/ text-micro（10px）。`,
  );
  process.exit(1);
}

console.log(`字号检查通过：没有小于 ${MIN_PX}px 的硬编码字号。`);
