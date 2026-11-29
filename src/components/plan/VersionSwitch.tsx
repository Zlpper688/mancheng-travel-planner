"use client";

import { VARIANTS, VARIANT_ORDER, type VariantId } from "@/lib/plan/variants";

/**
 * 版本切换：经典 / 小众 / 轻松。
 *
 * 取代原来的「换一版」——那个按钮换的是随机种子，点两次等于抽两次奖：
 * 同一个输入可能排出「07:30 出门」也可能排出「14:30 出门、没有午饭」。
 * 现在三个版本各有明确的取向，点之前就知道会得到什么，且同一版永远一样。
 *
 * 可访问性：三个按钮在同一个 role="group" 里，当前版本用 aria-pressed 标出，
 * 每个按钮的 title 是这一版的完整说明（鼠标悬停可读，读屏也会念）。
 */
export default function VersionSwitch({
  value,
  onChange,
  busy = false,
  compact = false,
}: {
  value: VariantId;
  onChange: (next: VariantId) => void;
  busy?: boolean;
  /** 窄容器（页头、底部操作条）用更小的内边距。 */
  compact?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="行程版本"
      className="inline-flex items-center gap-0.5 rounded-full border border-line bg-card p-0.5"
    >
      {VARIANT_ORDER.map((id) => {
        const spec = VARIANTS[id];
        const active = id === value;
        return (
          <button
            key={id}
            type="button"
            title={spec.blurb}
            aria-pressed={active}
            disabled={busy || active}
            onClick={() => onChange(id)}
            className={[
              "rounded-full font-medium transition",
              compact ? "px-2 py-1 text-[11.5px]" : "px-2.5 py-1.5 text-[12px]",
              active
                ? "bg-accent-soft text-accent"
                : "text-ink-faint hover:bg-paper-deep hover:text-ink disabled:cursor-not-allowed disabled:opacity-60",
            ].join(" ")}
          >
            {spec.label}
          </button>
        );
      })}
    </div>
  );
}
