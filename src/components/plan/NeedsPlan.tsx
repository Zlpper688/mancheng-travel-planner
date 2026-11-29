"use client";

/**
 * 「这一页要先有行程」的落地页（逐日 / 待办 / 诊断共用）。
 *
 * 为什么要有它：这三个页读的都是 PlanResult。以前没行程时，视图分发被
 * 一句 `!plan ? <PlanPanel/>` 整体兜住 —— 竖栏高亮会跳到「逐日」，内容却还是
 * 那张「生成行程」的卡片；「图鉴」更糟，它本来不需要行程，点了却什么也不出来。
 * 用户看到的就是「这几个按钮没用了」。
 *
 * 现在分发按视图走，缺行程的页落到这里：说清这页是干什么的，并给两个真出口
 * （排一版 / 先去挑地方）。按钮都真的会做事，没有点了不动的装饰。
 */
import { Icon } from "../Icon";
import { cn } from "../ui";

export type NeedsPlanView = "workspace" | "todo" | "health";

const COPY: Record<
  NeedsPlanView,
  { eyebrow: string; title: string; body: string; icon: string }
> = {
  workspace: {
    eyebrow: "逐日 · 一天一页",
    title: "先排一版，才有「这一天」可看",
    body: "这一页把行程按天拆开：几点出门、几点到哪、路上多久、晚饭落在哪，右边配当天的地图。现在还没有行程，所以它是空的。",
    icon: "list",
  },
  todo: {
    eyebrow: "行前 · 待办",
    title: "还没有行程，暂时没什么要订的",
    body: "这一页只列「不预约就进不去」的地方 —— 要等你排出行程，才知道会去哪几个、哪天去、几点到。没有行程就先列清单，等于让你白订。",
    icon: "checklist",
  },
  health: {
    eyebrow: "引擎 · 诊断",
    title: "还没有行程，没什么可体检的",
    body: "这一页会写清引擎为什么这么排：哪里绕了路、哪天排得太紧、哪些提醒可以不管。得先有一版行程，它才有得说。",
    icon: "activity",
  },
};

export default function NeedsPlan({
  view,
  loading,
  onGenerate,
  onOpenCatalog,
}: {
  view: NeedsPlanView;
  loading: boolean;
  onGenerate: () => void;
  onOpenCatalog: () => void;
}) {
  const copy = COPY[view];
  return (
    <div className="mx-auto max-w-[1180px]">
      <section className="overflow-hidden rounded-[26px] border border-line/70 bg-card/88 shadow-soft backdrop-blur-sm">
        <div className="border-b border-line/60 px-4 py-4 sm:px-6 sm:py-5">
          <p className="text-micro tracking-[0.24em] text-ink-faint">{copy.eyebrow}</p>
          <h2 className="mt-1.5 font-serif text-h2 leading-tight tracking-wide text-ink">
            {copy.title}
          </h2>
        </div>

        <div className="px-4 py-6 sm:px-6 sm:py-8">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-paper-deep text-ink-soft">
              <Icon name={copy.icon} size={18} />
            </span>
            <p className="max-w-[62ch] text-meta leading-relaxed text-ink-soft">{copy.body}</p>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onGenerate}
              disabled={loading}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-meta font-medium text-paper transition hover:bg-accent-deep",
                loading && "cursor-progress opacity-70",
              )}
            >
              {loading ? (
                <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-paper/40 border-t-paper" />
              ) : (
                <Icon name="sparkles" size={13} />
              )}
              {loading ? "正在排这一版…" : "生成这一版行程"}
            </button>
            <button
              type="button"
              onClick={onOpenCatalog}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-4 py-2 text-meta text-ink-soft transition hover:border-ink/25 hover:text-ink"
            >
              <Icon name="compass" size={13} />
              先去图鉴挑几个地方
            </button>
          </div>

          <p className="mt-3 text-micro leading-relaxed text-ink-faint">
            想换城市、天数或节奏，也可以从左边「设置」进来改，改完会直接重排。
          </p>
        </div>
      </section>
    </div>
  );
}
