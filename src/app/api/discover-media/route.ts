import { NextResponse } from "next/server";

const QUERIES: Record<string, string> = {
  gulangyu: "gulangyu xiamen", "west-lake": "west lake hangzhou", "forbidden-city": "forbidden city beijing",
  zhangjiajie: "zhangjiajie", xihuangshan: "huangshan china", dujiangyan: "dujiangyan china",
  hongcun: "hongcun china", lijiang: "lijiang china", qilian: "qinghai lake china",
  wuzhen: "wuzhen china", sanya: "wuzhizhou island", longji: "longji rice terraces",
  potala: "potala palace", pudacuo: "pudacuo china",
};
const VIDEO_IDS: Record<string, number> = { "west-lake": 322063, zhangjiajie: 267749 };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = params.get("id") || "";
  const query = (params.get("q") || QUERIES[id] || "").trim();
  if (!query || query.length > 100) return NextResponse.json({ error: "请输入不超过 100 个字符的关键词" }, { status: 400 });
  const key = process.env.PIXABAY_API_KEY;
  if (!key) return NextResponse.json({ error: "未配置 Pixabay API Key" }, { status: 503 });

  async function search(kind: "photo" | "video") {
    const url = new URL(kind === "video" ? "https://pixabay.com/api/videos/" : "https://pixabay.com/api/");
    url.searchParams.set("key", key!);
    if (kind === "video" && VIDEO_IDS[id] && !params.has("q")) url.searchParams.set("id", String(VIDEO_IDS[id]));
    else url.searchParams.set("q", query);
    url.searchParams.set("safesearch", "true");
    url.searchParams.set("per_page", "3");
    if (kind === "photo") url.searchParams.set("image_type", "photo");
    const response = await fetch(url, { next: { revalidate: 86400 } });
    if (!response.ok) throw new Error("Pixabay request failed");
    const data = await response.json();
    return (data.hits || []).map((hit: { pageURL: string; user: string; isAiGenerated?: boolean; webformatURL?: string; videos?: { small?: { url: string }; medium?: { url: string } } }) => ({
      url: kind === "video" ? (hit.videos?.small?.url || hit.videos?.medium?.url) : hit.webformatURL,
      pageUrl: hit.pageURL, author: hit.user, isAiGenerated: typeof hit.isAiGenerated === "boolean" ? hit.isAiGenerated : null,
    })).filter((item: { url?: string }) => item.url);
  }
  const [photos, videos] = await Promise.allSettled([search("photo"), search("video")]);
  if (photos.status === "rejected" && videos.status === "rejected") return NextResponse.json({ error: "素材服务暂时不可用" }, { status: 502 });
  return NextResponse.json({ query, photos: photos.status === "fulfilled" ? photos.value : [], videos: videos.status === "fulfilled" ? videos.value : [], partial: photos.status === "rejected" || videos.status === "rejected" });
}
