import Link from "next/link";
import { listPublicEvents } from "@/lib/repo/events";
import { getGuestAvailability } from "@/lib/repo/guest";
import { getMember } from "@/lib/auth/member";
import { NEXT_SPORTS, nextEvents } from "@/lib/domain/attribution";
import { SPORT_LABEL, type PublicEvent } from "@/lib/domain/events";
import { dateText, timeText } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "次回の開催" };

const LABEL = { open: "受付中", full: "満員", closed: "受付終了" } as const;

// 次回の開催(SNSのプロフィールのリンク先)。競技ごとに対象の回を選ぶ。表示するのは公開情報だけ。
// 未ログインはニックネームだけの申込ページ(/g/{id})へ、ログイン中はイベント詳細へ進む。?sport= で競技を絞れる。
export default async function NextPage({ searchParams }: { searchParams: Promise<{ sport?: string }> }) {
  const { sport } = await searchParams;
  let events: PublicEvent[];
  try { events = await listPublicEvents(); } catch { return <main className="mx-auto max-w-xl p-4">読み込めませんでした。時間をおいて再度お試しください。</main>; }
  const only = NEXT_SPORTS.find((s) => s === sport);
  const now = new Date().getTime();
  const member = await getMember().catch(() => null);
  const groups = await Promise.all((only ? [only] : NEXT_SPORTS).map(async (s) => ({
    sport: s,
    list: await Promise.all(nextEvents(events, s, now).map(async (e) => ({ e, av: await getGuestAvailability(e).catch(() => null) }))),
  })));
  return (
    <main className="mx-auto max-w-xl space-y-5 py-4">
      <h1 className="text-xl font-bold">次回の開催</h1>
      {groups.map((g) => (
        <section key={g.sport} className="space-y-2">
          <h2 className="font-serif text-lg font-semibold text-navy">{SPORT_LABEL[g.sport]}</h2>
          {g.list.length === 0 && <p className="text-sm text-soft">予定が決まり次第、掲載します。</p>}
          {g.list.map(({ e, av }) => (
            <Link key={e.id} href={member ? `/events/${e.id}` : `/g/${e.id}`} className="block rounded-2xl border border-line p-3">
              <div className="text-sm text-soft">{dateText(e.startAt)} {timeText(e.startAt)}〜{timeText(e.endAt)}</div>
              <div className="font-semibold">{e.title}</div>
              <div className="text-sm">{e.venue} / {e.feeYen.toLocaleString()}円{av && <span className="ml-2 rounded-md bg-tint px-2 py-0.5 text-xs font-semibold text-navy">{LABEL[av]}</span>}</div>
            </Link>
          ))}
        </section>
      ))}
      <p className="text-sm">{only && <><Link href="/next" className="text-blue underline">ほかの競技も見る</Link> ・ </>}<Link href="/" className="text-blue underline">カレンダーを見る</Link></p>
    </main>
  );
}
