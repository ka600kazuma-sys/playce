import Link from "next/link";
import { notFound } from "next/navigation";
import { getMember } from "@/lib/auth/member";
import { getPublicEvent } from "@/lib/repo/events";
import { getGuestAvailability } from "@/lib/repo/guest";
import { SPORT_LABEL } from "@/lib/domain/events";
import { dateText, timeText } from "@/lib/format";
import { venueLinks } from "@/lib/repo/venues";
import { GuestReserve } from "./GuestReserve";

export const dynamic = "force-dynamic";
export const metadata = { referrer: "no-referrer" };

// ゲスト向けの公開イベントページ(/g/{イベントID})。ログイン・アプリ不要。Instagram・LINEのリンク先にする。
export default async function GuestEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let e;
  try { e = await getPublicEvent(id); } catch { return <main className="mx-auto max-w-xl p-4">読み込めませんでした。時間をおいて再度お試しください。</main>; }
  if (!e) notFound();
  const av = await getGuestAvailability(e).catch(() => null);
  const member = await getMember().catch(() => null);
  const mapHref = (await venueLinks([e.venue]).catch(() => ({} as Record<string, string>)))[e.venue];
  const when = `${dateText(e.startAt)} ${timeText(e.startAt)}〜${timeText(e.endAt)}`;
  const fee = `${e.feeYen.toLocaleString()}円`;
  const label = e.status === "cancelled" ? "中止" : e.status === "postponed" ? "延期" : av === "open" ? "受付中" : av === "full" ? "満員" : av === "closed" ? "受付終了" : "確認できません";
  return (
    <main data-ga-event={e.id} data-ga-sport={e.sport} className="mx-auto max-w-xl space-y-4 p-4">
      <h1 className="text-xl font-bold">{e.title}</h1>
      <p className="inline-block rounded border px-3 py-1 text-sm font-semibold" data-testid="guest-status">{label}</p>
      <dl className="space-y-1 text-sm">
        <div><dt className="inline font-semibold">日時: </dt><dd className="inline">{when}</dd></div>
        <div><dt className="inline font-semibold">競技: </dt><dd className="inline">{SPORT_LABEL[e.sport]}</dd></div>
        <div><dt className="inline font-semibold">会場: </dt><dd className="inline">{mapHref ? <a href={mapHref} target="_blank" rel="noopener noreferrer" className="text-navy underline underline-offset-2">{e.venue}</a> : e.venue}</dd></div>
        <div><dt className="inline font-semibold">参加費: </dt><dd className="inline">{fee}</dd></div>
        {e.belongings && <div><dt className="inline font-semibold">持ち物: </dt><dd className="inline">{e.belongings}</dd></div>}
        {e.notes && <div><dt className="inline font-semibold">注意事項: </dt><dd className="inline">{e.notes}</dd></div>}
      </dl>
      {e.status === "cancelled" && <p role="alert" className="rounded border p-3 font-semibold">このイベントは中止になりました。予約はできません。</p>}
      {e.status === "postponed" && <p role="alert" className="rounded border p-3 font-semibold">このイベントは延期になりました。予約はできません。</p>}
      {av === "full" && (
        <div role="alert" className="space-y-2 rounded border p-3" data-testid="guest-full">
          <p className="font-semibold">満員のため、予約できません。</p>
          <p className="text-sm">満員です。キャンセルが出る場合もありますので、参加希望の方は<a href="https://ig.me/m/playce.himeji.kakogawa" target="_blank" rel="noopener noreferrer" className="font-semibold text-navy underline underline-offset-2">InstagramのDMでご相談ください</a>。</p>
        </div>
      )}
      {av === "closed" && e.status === "published" && <p role="alert" className="rounded border p-3 font-semibold">受付を終了しました。予約できません。</p>}
      {av === null && <p role="alert" className="rounded border p-3">空き状況を確認できませんでした。時間をおいて開き直してください。</p>}
      {av === "open" && <GuestReserve info={{ id: e.id, title: e.title, when, venue: e.venue, fee }} />}
      {!member && e.status === "published" && av !== "closed" && (
        <p className="text-sm">
          <Link href={`/login?next=${encodeURIComponent(`/events/${e.id}/apply`)}`} className="font-semibold text-blue underline">会員で申し込む</Link>
          {av === "full" && "(会員は、キャンセル待ちに登録できます)"} ・ <Link href="/guide" className="text-blue underline">はじめての方へ</Link>
        </p>
      )}
    </main>
  );
}
