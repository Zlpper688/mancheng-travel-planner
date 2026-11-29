import type { Metadata } from "next";
import HistoryApp from "@/components/HistoryApp";

export const metadata: Metadata = {
  title: "我的旅行历史 · 漫城",
  description: "把每一次景点打卡变成一块立方体，搭建属于自己的旅行城市。",
};

export default function HistoryPage() {
  return <HistoryApp />;
}
