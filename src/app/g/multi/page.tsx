import { getPublicEvent } from "@/lib/repo/events";
import { getGuestAvailability } from "@/lib/repo/guest";
import { SPORT_LABEL } from "@/lib/domain/events";
import { MULTI_EVENT_IDS, multiTitle } from "@/lib/domain/guestMulti";
import { dateText, timeText } from "@/lib/format";
import { MultiReserve, type MultiItem } from "./MultiReserve";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer", robots: { index: false, follow: false } };

// 複数イベントまとめて申込(試作)。固定URL /g/multi(/g/[id] より優先される固定の道)。
export default async function MultiPage() {
  const items: (MultiItem | null)[] = await Promise.all(MULTI_EVENT_IDS.map(async (id) => {
    try {
      const e = await getPublicEvent(id);
      if (!e) return null;
      const av = await getGuestAvailability(e).catch(() => null);
      const state = e.status === "cancelled" ? "中止" : e.status === "postponed" ? "延期" : av === "open" ? "" : av === "full" ? "満員" : av === "closed" ? "受付終了" : "確認できません";
      return { id: e.id, title: multiTitle(e.id, e.title), sport: SPORT_LABEL[e.sport], when: `${dateText(e.startAt)} ${timeText(e.startAt)}〜${timeText(e.endAt)}`, venue: e.venue, fee: `${e.feeYen.toLocaleString()}円`, startAt: e.startAt, unavailable: state };
    } catch { return { id, title: "読み込めませんでした", sport: "", when: "", venue: "", fee: "", startAt: "", unavailable: "確認できません" }; }
  }));
  const list = items.filter((x): x is MultiItem => x !== null).sort((a, b) => a.startAt.localeCompare(b.startAt));
  return (
    <main className="mx-auto max-w-xl space-y-4 p-4">
      <h1 className="text-xl font-bold">まとめて参加申込</h1>
      <p className="text-sm text-gray-600">参加したいイベントにチェックを入れて、ニックネームを入力し、「申し込む」を押してください。ログイン・アプリは不要です。</p>
      <MultiReserve items={list} />
    </main>
  );
}
