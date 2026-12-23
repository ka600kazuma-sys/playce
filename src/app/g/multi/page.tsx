import Link from "next/link";
import { listPublicEvents } from "@/lib/repo/events";
import { getGuestAvailability } from "@/lib/repo/guest";
import { SPORT_LABEL, type PublicEvent } from "@/lib/domain/events";
import { multiTitle, pickMultiEvents } from "@/lib/domain/guestMulti";
import { dateText, timeText } from "@/lib/format";
import { MultiReserve, type MultiItem } from "./MultiReserve";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer", robots: { index: false, follow: false } };

// 複数イベントまとめて申込。固定URL /g/multi(/g/[id] より優先される固定の道)。
export default async function MultiPage() {
  let upcoming: PublicEvent[] = [], error = false;
  try { upcoming = pickMultiEvents(await listPublicEvents(), new Date().getTime()); } catch { error = true; }
  const list: MultiItem[] = await Promise.all(upcoming.map(async (e) => {
    const av = await getGuestAvailability(e).catch(() => null);
    const state = av === "open" ? "" : av === "full" ? "満員" : av === "closed" ? "受付終了" : "確認できません";
    return { id: e.id, title: multiTitle(e.id, e.title), sport: SPORT_LABEL[e.sport], when: `${dateText(e.startAt)} ${timeText(e.startAt)}〜${timeText(e.endAt)}`, venue: e.venue, fee: `${e.feeYen.toLocaleString()}円`, startAt: e.startAt, unavailable: state };
  }));
  return (
    <main className="mx-auto max-w-xl space-y-4 p-4">
      <h1 className="text-xl font-bold">まとめて参加申込</h1>
      <p className="text-sm text-gray-600">参加したいイベントにチェックを入れて、ニックネームを入力し、「申し込む」を押してください。ログイン・アプリは不要です。</p>
      <p className="text-sm"><Link href="/guide" className="text-blue underline">はじめての方へ</Link></p>
      {error ? <p role="alert" className="rounded border p-3 text-sm">読み込めませんでした。時間をおいて再度お試しください。</p>
        : list.length === 0 ? <p className="rounded border p-3 text-sm">いま申し込めるイベントはありません。<Link href="/" className="text-blue underline">カレンダーを見る</Link></p>
        : <MultiReserve items={list} />}
    </main>
  );
}
