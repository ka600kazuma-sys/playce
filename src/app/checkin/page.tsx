import Link from "next/link";
import { cookies, headers } from "next/headers";
import { getMember } from "@/lib/auth/member";
import { isGuestTokenShape } from "@/lib/domain/guest";
import { NICK_MAX, PW_MIN } from "@/lib/domain/member";
import { STAMP_SPORT_LABEL, isStampSport } from "@/lib/domain/stamps";
import { dateText, timeText } from "@/lib/format";
import type { PublicEvent } from "@/lib/domain/events";
import { checkinBoard, checkinState, pickEvent, type StampState } from "@/lib/repo/checkin";
import { AutoSubmit } from "./AutoSubmit";
import { checkInAction, guestCheckInAction, signupCheckInAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "参加受付 | PLAYCE", robots: { index: false, follow: false } };

const PROBLEM: Record<string, string> = {
  closed: "今は受付時間外、または受付を停止しています。",
  full: "定員に達しているため、この画面では受け付けできません。主催者に声をかけてください。",
  waiting: "キャンセル待ちの状態です。主催者に声をかけてください。",
  removed: "この参加は取り消されています。主催者に声をかけてください。",
  samename: "同じニックネームの参加があります。アプリ登録済みの方はログインしてください。別の方は、区別できるニックネームにしてください。",
  reserved: "同じニックネームのWeb予約(複数人)があります。主催者に声をかけてください。",
  accounting: "会計の確定後のため、受け付けできません。主催者に声をかけてください。",
  invalid: "受け付けできませんでした。主催者に声をかけてください。",
  busy: "アクセスが集中しています。少し待って、もう一度お試しください。",
  error: "受け付けできませんでした。通信を確認して、もう一度お試しください。",
};
const STAMP: Record<StampState, string> = {
  awarded: "スタンプを付けました。",
  off: "スタンプカードがOFFのため、スタンプは付いていません。",
  free: "参加費0円の回のため、スタンプは付きません。",
  unsupported: "このイベントは、スタンプの対象外です。",
  pending: "スタンプは、まだ付いていません。主催者に声をかけてください。",
  guest: "ニックネームのみの参加には、スタンプは付きません。",
};
const eventLine = (e: PublicEvent) => `${dateText(e.startAt)} ${timeText(e.startAt)}〜${timeText(e.endAt)} / ${e.venue}`;
const input = "mt-1 block w-full rounded border border-line p-3 text-base";
const Trap = () => <div aria-hidden="true" style={{ position: "absolute", left: "-10000px" }}><label>ウェブサイト<input name="website" tabIndex={-1} autoComplete="off" /></label></div>;
const Card = ({ e }: { e: PublicEvent }) => (
  <div className="rounded-2xl border border-line p-4">
    <p className="font-semibold text-ink">{e.title}</p>
    <p className="text-sm text-soft">{eventLine(e)}{isStampSport(e.sport) && ` / ${STAMP_SPORT_LABEL[e.sport]}`}</p>
  </div>
);
const Shell = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <main className="mx-auto max-w-sm space-y-4 py-6">
    <h1 className="font-serif text-xl font-medium text-navy">{title}</h1>
    {children}
  </main>
);

function SignupForm({ eventId, sport, nickname }: { eventId: string; sport: string; nickname?: string }) {
  return (
    <form action={signupCheckInAction} className="space-y-3 rounded-2xl border border-line p-4">
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="s" value={sport} />
      {nickname && <input type="hidden" name="claim" value="1" />}
      <Trap />
      <label className="block text-sm font-semibold">ニックネーム(最大{NICK_MAX}文字)
        <input name="nickname" required maxLength={NICK_MAX} autoComplete="nickname" defaultValue={nickname} className={input} />
      </label>
      <label className="block text-sm font-semibold">パスワード({PW_MIN}文字以上)
        <input type="password" name="password" required minLength={PW_MIN} maxLength={100} autoComplete="new-password" className={input} />
      </label>
      <label className="block text-sm font-semibold">パスワード(もう一度)
        <input type="password" name="again" required minLength={PW_MIN} maxLength={100} autoComplete="new-password" className={input} />
      </label>
      <button className="w-full rounded-2xl bg-navy-deep p-3 text-lg font-semibold text-white">{nickname ? "登録してスタンプをもらう" : "登録して参加する"}</button>
    </form>
  );
}

// 会場のNFCタグ・QRの行き先。受付時間内に開くと参加になる。会員は自動で受付、未ログインは「登録して参加」か「ニックネームだけで参加」。
export default async function CheckinPage({ searchParams }: { searchParams: Promise<{ s?: string; r?: string; e?: string; err?: string }> }) {
  const sp = await searchParams;
  const sport = isStampSport(sp.s) ? sp.s : "";
  let board, member, event: PublicEvent | null = null, state, token: string | null = null;
  try {
    [board, member] = await Promise.all([checkinBoard(), getMember()]);
    const cookie = (await cookies()).get("playce_checkin")?.value;
    token = isGuestTokenShape(cookie) ? cookie : null;
    const who = member ? { memberId: member.id } : { guestToken: token };
    event = board.open.find((x) => x.id === sp.e) ?? (await pickEvent(board.open, who, sport));
    state = event ? await checkinState(event, who) : null;
  } catch {
    return <Shell title="参加受付"><p role="alert" className="rounded border border-red-400 p-3 text-sm">読み込めませんでした。もう一度かざすか、主催者に声をかけてください。</p></Shell>;
  }

  if (!event || !state) {
    return (
      <Shell title={board.stopped ? "受付を停止しています" : "今は受付時間外です"}>
        <p className="text-sm text-soft">{board.stopped ? "主催者に声をかけてください。" : "受付できるのは、開始の2時間前から終了の1時間後までです。"}</p>
        {board.next && <><h2 className="text-sm font-semibold">次回のイベント</h2><Card e={board.next} /></>}
        <Link href="/" className="block rounded-2xl border border-line p-3 text-center font-semibold">カレンダーを見る</Link>
        {!member && <Link href="/signup?next=%2Fcheckin" className="block rounded-2xl border border-line p-3 text-center font-semibold">はじめての方はアプリ登録</Link>}
      </Shell>
    );
  }

  const problem = sp.err?.slice(0, 200) ?? (sp.r ? PROBLEM[sp.r] : undefined);
  const alert = problem && <p role="alert" className="rounded border border-red-400 p-3 text-sm">{problem}</p>;
  // 他のサイトのリンクから開いた場合は、自動では受け付けず、ボタンを押してもらう(本人の知らない受付を防ぐ)。タグ・QR・アドレス入力は "none"。
  // どこから来たか分からない(ヘッダーを送らない古いブラウザ)場合も、ボタンにする。
  const from = (await headers()).get("sec-fetch-site");
  const auto = from === "none" || from === "same-origin";
  const hidden = <><input type="hidden" name="eventId" value={event.id} /><input type="hidden" name="s" value={sport} /></>;

  // 会員が受付済みで、スタンプがまだ付けられる状態なら、結果がない(かざし直した)ときに、もう一度受付を送る。
  if (state.checkedIn && !(member && state.stamp === "pending" && !sp.r)) {
    return (
      <Shell title={sp.r === "ok" ? "参加を受け付けました" : "受付済みです"}>
        <p className="text-sm">{state.nickname}さん</p>
        <Card e={event} />
        <p className="rounded-2xl bg-tint p-3 text-sm font-semibold" data-testid="checkin-stamp">{STAMP[state.stamp]}</p>
        <p className="text-xs text-soft">参加費は、主催者にお支払いください。お連れの方は、ご自身のスマホでかざすか、主催者に声をかけてください。</p>
        {member
          ? <Link href="/stamp" className="block rounded-2xl border border-line p-3 text-center font-semibold">スタンプカードを見る</Link>
          : <><h2 className="pt-2 text-sm font-semibold">アプリ登録すると、次回からかざすだけで参加でき、スタンプも貯まります</h2><SignupForm eventId={event.id} sport={sport} nickname={state.nickname.slice(0, NICK_MAX)} /></>}
      </Shell>
    );
  }

  if (member) {
    return (
      <Shell title="参加受付">
        {alert}
        <p className="text-sm">{member.nickname}さん</p>
        <Card e={event} />
        {sp.r /* 結果が出たあとは、自動では送り直さない(くり返しを防ぐ) */
          ? <Link href={sport ? `/checkin?s=${sport}` : "/checkin"} className="block rounded-2xl border border-line p-3 text-center font-semibold">もう一度試す</Link>
          : <form action={checkInAction}>{hidden}<AutoSubmit auto={auto} /></form>}
      </Shell>
    );
  }

  const here = sport ? `/checkin?s=${sport}` : "/checkin";
  return (
    <Shell title="参加受付">
      {alert}
      <Card e={event} />
      <p className="text-xs text-soft">参加すると、ニックネームが参加者一覧として、誰でも見られる場所に表示されます。本名は使わないでください。</p>
      <Link href={`/login?next=${encodeURIComponent(here)}`} className="block rounded-2xl border border-navy p-3 text-center font-semibold text-navy">アプリ登録済みの方はログイン</Link>
      <h2 className="pt-2 font-semibold">はじめての方: アプリ登録して参加(スタンプが貯まります)</h2>
      <SignupForm eventId={event.id} sport={sport} />
      <h2 className="pt-2 font-semibold">ニックネームだけで参加(スタンプは付きません)</h2>
      <form action={guestCheckInAction} className="space-y-3 rounded-2xl border border-line p-4">
        {hidden}
        <Trap />
        <label className="block text-sm font-semibold">ニックネーム
          <input name="nickname" required maxLength={30} autoComplete="nickname" className={input} />
        </label>
        <button className="w-full rounded-2xl border border-navy p-3 text-lg font-semibold text-navy">ニックネームだけで参加する</button>
      </form>
    </Shell>
  );
}
