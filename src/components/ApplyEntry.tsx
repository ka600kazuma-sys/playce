import Link from "next/link";

// 「参加申込」の入口。ログイン中は従来どおり1つのボタン。未ログインは、アカウントなし(ゲスト)を主役にして、会員の申込も選べる。
export function ApplyEntry({ eventId, loggedIn }: { eventId: string; loggedIn: boolean }) {
  const main = "grid min-h-[52px] place-items-center rounded-2xl bg-navy-deep text-lg font-semibold tracking-widest text-white";
  if (loggedIn) return <Link href={`/events/${eventId}/apply`} className={main} data-ga-event-link={eventId}>参加申込</Link>; // data-ga-event-link はサーバー確認済みの開催ID(click_signup の計測条件)
  return (
    <div className="grid gap-2">
      <Link href={`/g/${eventId}`} className={main} data-testid="apply-guest">アカウントなしで申し込む</Link>
      <Link href={`/login?next=${encodeURIComponent(`/events/${eventId}/apply`)}`} data-testid="apply-member" className="grid min-h-11 place-items-center rounded-2xl border border-line text-sm font-semibold text-navy">会員で申し込む</Link>
    </div>
  );
}
