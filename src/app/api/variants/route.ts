import { NextResponse } from "next/server";

import { variantBriefs, type VariantOption } from "@/lib/plan/variant-brief";
import { sanitizeTripInput } from "@/lib/plan/validate";
import { checkRoute, clientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
// 两版排线，热缓存 ~1.3 秒；冷启动要走一次发现。
export const maxDuration = 180;

/**
 * 「另一版长什么样」。
 *
 * 概览页的版本卡片要在点之前就能比：景点几个、路上占比、必去覆盖、几点回店。
 * 这些数只能真排出来，所以用后台请求补——它不参与首屏，晚一点到没关系。
 * 失败一律返回空数组：卡片退化成「点一下按这一版重排」，不影响任何主流程。
 */
export async function POST(
  request: Request,
): Promise<NextResponse<{ variants: VariantOption[]; error?: string }>> {
  const limit = checkRoute("variants", clientIp(request));
  if (!limit.ok) {
    return NextResponse.json(
      { variants: [], error: "比得有点快，先缓一下。" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } },
    );
  }
  const body = await request.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ variants: [], error: "缺少行程参数" }, { status: 400 });
  }
  try {
    const input = sanitizeTripInput(body);
    const variants = await variantBriefs(input);
    return NextResponse.json({ variants });
  } catch (error) {
    console.error("[variants]", error);
    return NextResponse.json(
      { variants: [], error: "另一版没跑出来" },
      { status: 502 },
    );
  }
}
