"use client";

import type { ReactNode } from "react";
import { cn } from "../ui";

/**
 * 基础组件层（2026-12-01）。
 *
 * 复诊的结论是：只换了皮，没建骨架——没有 Button / Card / Field / Tabs 这些基础件，
 * 每个页面就各自发明一套，于是全站 16 种圆角、14 种阴影、72% 的文字一样大。
 *
 * 这里定义的六个件覆盖了「设置 / 概览 / 诊断」三页 80% 的界面语言：
 *   Button  3 变体（primary / secondary / ghost）+ 2 尺寸
 *   Card    2 变体（plain / panel）
 *   Field   标签 + 控件 + 说明 的固定三段式
 *   Tag     只读标签（比 Chip 轻，不可点）
 *   TabBar  分段切换（设置页的「去哪 / 怎么玩 / 确认」与概览页的「一日 / 日历」共用）
 *   Stat    一个数字 + 一个标签
 *
 * 纪律：圆角只用 12 / 18 / 26 三档（rounded-lg / 2xl / 3xl），
 * 阴影只用 shadow-soft / shadow-lift，字号只用 tokens 里的档位。
 * 这些都由 scripts/check-ui.mjs 与 check-type.mjs 守着。
 */

type ButtonVariant = "primary" | "secondary" | "ghost";
type ButtonSize = "md" | "lg";

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-45";

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-white shadow-soft hover:bg-accent-deep active:translate-y-px",
  secondary:
    "border border-line bg-card text-ink hover:border-ink/30 hover:bg-card/80",
  ghost: "text-ink-soft hover:bg-ink/5 hover:text-ink",
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  md: "min-h-10 px-4 text-meta",
  lg: "min-h-12 px-5 text-body",
};

export function Button({
  children,
  onClick,
  variant = "secondary",
  size = "md",
  disabled,
  className,
  type = "button",
  title,
  "aria-label": ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  className?: string;
  type?: "button" | "submit";
  title?: string;
  "aria-label"?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      className={cn(
        BUTTON_BASE,
        BUTTON_VARIANT[variant],
        BUTTON_SIZE[size],
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Card({
  children,
  as: Tag = "div",
  variant = "plain",
  className,
}: {
  children: ReactNode;
  as?: "div" | "section" | "article" | "aside";
  variant?: "plain" | "panel";
  className?: string;
}) {
  return (
    <Tag
      className={cn(
        "overflow-hidden",
        variant === "panel"
          ? "rounded-3xl border border-line/70 bg-card/88 shadow-soft backdrop-blur-sm"
          : "rounded-2xl border border-line bg-card",
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export function Field({
  label,
  hint,
  children,
  htmlFor,
  trailing,
  className,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  trailing?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-baseline gap-2">
        <label htmlFor={htmlFor} className="text-meta font-medium text-ink">
          {label}
        </label>
        {trailing}
      </div>
      {children}
      {hint ? (
        <p className="text-meta leading-relaxed text-ink-faint">{hint}</p>
      ) : null}
    </div>
  );
}

export function Tag({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "jade" | "amber";
  className?: string;
}) {
  const tones = {
    neutral: "border-line bg-paper/60 text-ink-soft",
    accent: "border-accent/25 bg-accent-soft text-accent-deep",
    jade: "border-jade/25 bg-jade-soft text-jade",
    amber: "border-amber/25 bg-amber-soft text-amber",
  } as const;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-lg border px-2 py-0.5 text-micro",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function TabBar<T extends string | number>({
  items,
  value,
  onChange,
  className,
}: {
  items: { id: T; label: string; hint?: string }[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={cn(
        "flex gap-1 rounded-2xl border border-line bg-card/70 p-1",
        className,
      )}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={String(item.id)}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              "flex-1 rounded-lg px-3 py-2 text-left transition",
              active ? "bg-ink text-paper" : "text-ink-soft hover:bg-ink/5",
            )}
          >
            <span className="block text-meta font-medium">{item.label}</span>
            {item.hint ? (
              <span
                className={cn(
                  "mt-0.5 block text-micro",
                  active ? "text-paper/70" : "text-ink-faint",
                )}
              >
                {item.hint}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function Stat({
  value,
  label,
  className,
}: {
  value: ReactNode;
  label: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      <span className="text-h3 leading-none tabular-nums text-ink">{value}</span>
      <span className="text-micro text-ink-faint">{label}</span>
    </div>
  );
}
