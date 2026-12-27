import { notFound } from "next/navigation";
import { getGuestReservation } from "@/lib/repo/guest";
import { allow, requestIp } from "@/lib/repo/ratelimit";
import { guestStatusLabel } from "@/lib/domain/guest";
import { eventAlert, statusLabel } from "@/lib/domain/eventNotice";
import { dateText, timeText } from "@/lib/format";
import { GuestCancel } from "./GuestCancel";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

// 予約の確認・キャンセル(確認・キャンセル用リンク)。トークンが不正・存在しないときは、他人の情報を出さず404。
export default async function GuestManagePage({ params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params;
  if (!(await allow("guestmanage", await requestIp()))) return <main className="mx-auto max-w-xl p-4">短時間にアクセスが集中しています。しばらくしてからもう一度お試しください。</main>;
  let r;
  try { r = await getGuestReservation(id, token); } catch { return <main className="mx-auto max-w-xl p-4">読み込めませんでした。時間をおいて再度お試しください。</main>; }
  if (!r) notFound();
  const cancelled = r.status === "cancelled" || r.status === "expired";
  const alert = cancelled ? null : eventAlert(r.event.status, r.event.notice, r.createdAt);
  return (
    <main className="mx-auto max-w-xl space-y-4 p-4">
      <h1 className="text-xl font-bold">予約の確認</h1>
      <p className="inline-block rounded border px-3 py-1 text-sm font-semibold" data-testid="guest-state">{!cancelled && (r.event.status === "cancelled" || r.event.status === "postponed") ? statusLabel(r.status, r.event.status) : guestStatusLabel(r.status)}</p>
      {alert && <p role="alert" data-testid="event-alert" className="rounded border border-red-400 p-3 text-sm font-semibold">{alert}</p>}
      {cancelled && <p role="alert" className="rounded border p-3 font-semibold">この予約はキャンセル済みです。参加枠は解放されています。</p>}
      <dl className="space-y-1 rounded border p-3 text-sm">
        <div><dt className="inline font-semibold">イベント: </dt><dd className="inline">{r.event.title}</dd></div>
        <div><dt className="inline font-semibold">日時: </dt><dd className="inline">{dateText(r.event.startAt)} {timeText(r.event.startAt)}〜{timeText(r.event.endAt)}</dd></div>
        <div><dt className="inline font-semibold">会場: </dt><dd className="inline">{r.event.venue}</dd></div>
        <div><dt className="inline font-semibold">参加費: </dt><dd className="inline">{r.feeYen.toLocaleString()}円</dd></div>
        <div><dt className="inline font-semibold">代表者: </dt><dd className="inline">{r.nickname}</dd></div>
        {r.members.length > 0 && <div><dt className="inline font-semibold">同行者: </dt><dd className="inline" data-testid="guest-companions">{r.members.join("、")}</dd></div>}
        <div><dt className="inline font-semibold">合計人数: </dt><dd className="inline">{r.partySize}人</dd></div>
        <div><dt className="inline font-semibold">予約番号: </dt><dd className="inline text-lg font-bold">{r.reservationNo}</dd></div>
      </dl>
      {r.canCancel && <GuestCancel eventId={id} token={token} />}
      {!cancelled && !r.canCancel && r.event.status !== "cancelled" && <p className="text-sm">{r.received ? "受付が済んでいるため" : "開催が始まっているため"}、ここからはキャンセルできません。</p>}
      <p className="text-xs text-gray-600">このリンクは他の人に共有しないでください。リンクをなくした場合は、運営にお問い合わせください(本人確認ができない場合、ニックネームだけでは予約の開示・変更はできません)。</p>
    </main>
  );
}
