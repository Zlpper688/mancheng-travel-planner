"use client";

import type { ReactNode } from "react";
import { Icon } from "../Icon";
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

type ButtonVariant = "primary" | "secondary" | "ghost" | "jade" | "jadeSoft";
type ButtonSize = "sm" | "md" | "lg";

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-45";

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-white shadow-soft hover:bg-accent-deep active:translate-y-px",
  /**
   * 第二个实心动作，用在「和主按钮并排、但语义不同」的入口上——
   * 例如开始安排页的「打开图鉴」。都用 accent 会让两个按钮抢同一件事，
   * 所以图鉴走青（jade），「直接排」走绿（accent）。
   *
   * jadeSoft 是它的弱化版（底部操作条那种常驻入口），不要用 className 覆盖
   * secondary 的颜色——两套 bg 撞在同一个元素上，最后谁赢取决于 Tailwind 的
   * 生成顺序，不是类名顺序。
   */
  jade: "bg-jade text-white shadow-soft hover:opacity-90 active:translate-y-px",
  jadeSoft:
    "border border-jade/45 bg-jade-soft/50 text-jade hover:border-jade hover:bg-jade-soft",
  secondary:
    "border border-line bg-card text-ink hover:border-ink/30 hover:bg-card/80",
  ghost: "text-ink-soft hover:bg-ink/5 hover:text-ink",
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: "min-h-7 px-2 text-micro",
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
  ariaExpanded,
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
  ariaExpanded?: boolean;
  "aria-label"?: string;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-expanded={ariaExpanded}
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

/**
 * 带标题栏的卡片。原来「概览 / 诊断 / 图鉴」三页各写了一份
 * `section + border-b + h3 + aside`，行高、内距、标题字体都略有出入——
 * 并排放在一起就是「不像一个产品」。这里收成一个，标题栏高度固定 46px。
 */
export function Section({
  title,
  aside,
  children,
  variant = "plain",
  className,
  bodyClassName,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  variant?: "plain" | "panel";
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <Card as="section" variant={variant} className={className}>
      <div className="flex min-h-[46px] flex-wrap items-center gap-x-2 gap-y-1 border-b border-line/70 px-4 py-2.5">
        <h3 className="font-serif text-h3 leading-none tracking-wide text-ink">{title}</h3>
        {aside ? (
          <div className="ml-auto flex flex-wrap items-center gap-2">{aside}</div>
        ) : null}
      </div>
      <div className={cn("px-4 py-3", bodyClassName)}>{children}</div>
    </Card>
  );
}

/**
 * 标签 / 筛选片。`onClick` 有值就可点，`active` 表示当前选中（反白）。
 * 全站只有这一种胶囊：13px、px-2.5、rounded-full，带不带点由 `dot` 决定。
 */
export function Chip({
  children,
  tone = "neutral",
  active = false,
  onClick,
  title,
  dot,
  dotColor,
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "ok" | "warn";
  active?: boolean;
  onClick?: () => void;
  title?: string;
  dot?: boolean;
  dotColor?: string;
  className?: string;
}) {
  const tones = {
    neutral: "border-line bg-card text-ink-soft",
    ok: "border-accent/25 bg-accent-soft/70 text-accent-deep",
    warn: "border-amber/25 bg-amber-soft text-amber",
  } as const;
  const look = active
    ? "border-ink bg-ink text-paper"
    : tones[tone];
  const inner = (
    <>
      {dot || dotColor ? (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-current"
          style={dotColor ? { background: dotColor } : undefined}
        />
      ) : null}
      {children}
    </>
  );
  if (!onClick) {
    return (
      <span
        title={title}
        className={cn(
          "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-micro leading-none",
          look,
          className,
        )}
      >
        {inner}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-micro leading-none transition",
        look,
        !active && "hover:border-ink/30 hover:text-ink",
        className,
      )}
    >
      {inner}
    </button>
  );
}

/**
 * 说明块。以前「没有必去清单」「没有体检记录」「扫描失败」各自写一个
 * 带底色的 div，颜色和圆角都不一样；这里按语义分四档。
 */
export function Notice({
  children,
  tone = "info",
  icon,
  dashed = false,
  className,
}: {
  children: ReactNode;
  tone?: "info" | "ok" | "warn" | "danger";
  icon?: string;
  dashed?: boolean;
  className?: string;
}) {
  const tones = {
    info: "border-line bg-paper/60 text-ink-soft",
    ok: "border-accent/20 bg-accent-soft/60 text-ink-soft",
    warn: "border-amber/25 bg-amber-soft/50 text-ink-soft",
    danger: "border-danger/25 bg-danger-soft text-ink-soft",
  } as const;
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-xl border px-3 py-2.5 text-meta leading-relaxed",
        dashed ? "border-dashed" : "",
        tones[tone],
        className,
      )}
    >
      {icon ? (
        <Icon
          name={icon}
          size={14}
          className={cn(
            "mt-0.5 shrink-0",
            tone === "warn" ? "text-amber" : tone === "danger" ? "text-danger" : "text-accent",
          )}
        />
      ) : null}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** 搜索框：图标 + 输入 + 清空。图鉴页与导入页共用同一个高度与圆角。 */
export function SearchField({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-xl border border-line bg-card px-3 py-2",
        className,
      )}
    >
      <Icon name="search" size={14} className="shrink-0 text-ink-faint" />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full bg-transparent text-body text-ink outline-none placeholder:text-ink-faint/80"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="清空搜索"
          className="shrink-0 rounded-full p-0.5 text-ink-faint transition hover:text-ink"
        >
          <Icon name="x" size={13} />
        </button>
      ) : null}
    </div>
  );
}

/**
 * 大数字 + 标签 + 一句解释。诊断页三个计数器用它——
 * 数字用 display 档而不是 34px 手写值，三张卡片的基线才会齐。
 */
export function Metric({
  value,
  label,
  note,
  tone = "ok",
}: {
  value: ReactNode;
  label: ReactNode;
  note?: ReactNode;
  tone?: "ok" | "warn" | "danger";
}) {
  const color =
    tone === "danger" ? "text-danger" : tone === "warn" ? "text-amber" : "text-accent";
  return (
    <div className="rounded-2xl border border-line bg-card p-3.5">
      <p className={cn("tnum font-serif text-display leading-[1.15]", color)}>{value}</p>
      <p className="mt-1 text-meta font-medium text-ink">{label}</p>
      {note ? (
        <p className="mt-0.5 text-micro leading-relaxed text-ink-faint">{note}</p>
      ) : null}
    </div>
  );
}

/** 键值行：`dt` 左灰、`dd` 右黑，行间细线。诊断页的「引擎做了什么」「尺子」共用。 */
export function Facts({
  items,
  className,
}: {
  items: { label: ReactNode; value: ReactNode; title?: string }[];
  className?: string;
}) {
  return (
    <dl className={cn("divide-y divide-line text-meta", className)}>
      {items.map((item, index) => (
        <div
          key={typeof item.label === "string" ? item.label : index}
          className="flex items-baseline justify-between gap-2 py-1.5"
        >
          <dt className="shrink-0 text-ink-faint">{item.label}</dt>
          <dd
            className="min-w-0 truncate text-right font-medium text-ink"
            title={item.title}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
