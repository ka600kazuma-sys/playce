import Link from "next/link";
import { requireAdmin } from "@/lib/auth/session";
import { unreadCount } from "@/lib/repo/messages";
import { listAllEvents } from "@/lib/repo/adminEvents";
import { loadBoard, loadTotals, type EventBoard } from "@/lib/repo/ops";
import { PAY_CHOICES, PAY_LABEL, defaultEventId, stampCardText, stampState, totalsAll, type Person } from "@/lib/domain/ops";
import { SPORT_LABEL, STATUS_LABEL, type PublicEvent } from "@/lib/domain/events";
import { timeText, ymd } from "@/lib/format";
import { AutoCheck, AutoSelect, ConfirmButton } from "./OpsControls";
import { addCostAction, addPersonAction, deleteCostAction, deleteManualAction, editCostAction, editPersonAction, excludeAction, moneyAction, stampAction } from "./opsActions";

export const dynamic = "force-dynamic";

const yen = (n: number) => `¥${n.toLocaleString()}`;
const uid = () => crypto.randomUUID().replaceAll("-", "");
const ERR: Record<string, string> = {
  not_found: "対象が見つかりません。画面を開き直してください。", invalid: "入力が正しくありません。名前は30文字以内、金額は0以上の整数で入力してください。",
  closed: "会計が確定済みのため変更できません。会計画面で確定を解除してください。", reception_paid: "受付画面で受け取った入金があります。変更するときは、受付画面の入金履歴で取り消してください。",
  paid: "入金済みの記録があるため、この操作はできません。先に支払い状況を「未払い」に戻してください。", not_manual: "申込者は削除できません。一覧からの除外を使ってください。",
  duplicate: "この開催のスタンプは、すでに付与されています。", error: "処理できませんでした。時間をおいて再度お試しください。",
};
const KIND: Record<Person["kind"], string> = { app: "アプリ", web: "Web", companion: "同行", manual: "手動" };

const card = "rounded-2xl border border-[#dde4ef] bg-white";
const input = "w-full min-w-0 rounded-xl border border-[#c5d0e0] bg-white p-3 text-base";
const primary = "w-full rounded-xl bg-[#17365b] p-3.5 text-base font-bold text-white";
const small = "rounded-lg border border-[#c5d0e0] bg-white px-3 py-2 text-sm font-semibold";

type Query = { e?: string; tab?: string; edit?: string; err?: string; ok?: string; denied?: string };

export default async function AdminHome({ searchParams }: { searchParams: Promise<Query> }) {
  const admin = await requireAdmin(), money = admin.role === "owner"; // ページ単位でも検証する。お金・スタンプは主催者だけに出す
  const sp = await searchParams;
  const [unread, events] = await Promise.all([unreadCount().catch(() => 0), listAllEvents().catch(() => null)]);
  const today = ymd(new Date().toISOString());
  const list = events ?? [];
  const chosen = list.find((x) => x.id === sp.e) ?? list.find((x) => x.id === defaultEventId(list.map((x) => ({ id: x.id, day: ymd(x.startAt), status: x.status })), today));
  const tab = !money ? "people" : sp.tab === "expenses" || sp.tab === "totals" ? sp.tab : "people";
  const b = chosen ? await loadBoard(chosen.id).catch(() => null) : null;
  const todays = list.filter((x) => ymd(x.startAt) === today && x.status === "published").reverse();
  const href = (q: Record<string, string>) => `/admin?${new URLSearchParams({ ...(chosen ? { e: chosen.id } : {}), tab, ...q })}`;

  return (
    <main className="text-[#16294a]">
      <div aria-hidden="true" className="fixed inset-0 -z-10 bg-[#eef2f8]" />
      <header className="border-b border-[#d3dceb] pb-4">
        <p className="flex items-center gap-3"><span className="text-2xl font-black tracking-[.18em]">PLAYCE</span><span className="border-l border-[#b8c4d8] pl-3 text-sm font-semibold text-[#566783]">運営アプリ</span></p>
        <h1 className="mt-5 text-[22px] font-black leading-snug">プレイスの運営を、ひとつに。</h1>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Link href="/admin/messages" className={small}>メッセージ{unread > 0 && <span className="ml-1 rounded bg-[#c62839] px-1.5 text-xs text-white">未読 {unread}</span>}</Link>
          <Link href="/admin/events/new" className="rounded-xl bg-[#17365b] px-5 py-3 font-bold text-white">＋ 開催を追加</Link>
        </div>
      </header>

      {sp.denied && <p role="alert" className="mt-3 rounded-xl border border-red-400 bg-white p-3 text-sm">その操作をする権限がありません。</p>}
      {sp.err && <p role="alert" className="mt-3 rounded-xl border border-red-400 bg-white p-3 text-sm font-semibold text-red-800">{ERR[sp.err] ?? ERR.error}</p>}
      {sp.ok && <p role="status" className="mt-3 rounded-xl border border-[#8fb35a] bg-[#f0fadc] p-3 text-sm">保存しました。</p>}
      {todays.length > 0 && (
        <section className="mt-4 space-y-2">
          <h2 className="text-sm font-bold">今日の受付</h2>
          {todays.map((x) => <Link key={x.id} href={`/admin/events/${x.id}/reception`} className={`${card} block p-3 text-sm font-semibold`}>{timeText(x.startAt)}〜 {x.title} の受付画面を開く</Link>)}
        </section>
      )}

      {events === null ? <p role="alert" className="mt-4">開催の情報を取得できませんでした。</p> : !chosen ? <p className="mt-4">開催がまだありません。「＋ 開催を追加」から作成してください。</p> : (
        <>
          <EventPicker events={list} chosen={chosen} tab={tab} money={money} />
          {!b ? <p role="alert" className="mt-4">参加者の情報を取得できませんでした。</p> : (
            <>
              <section aria-label="この開催の集計" className="mt-4 grid grid-cols-2 gap-3">
                <Stat label="参加人数" value={<>{b.count}<span className="ml-1 text-base">人</span></>} />
                {money && <>
                  <Stat label="入金済み" value={yen(b.receivedYen)} />
                  <Stat label="経費合計" value={yen(b.expenseYen)} />
                  <Stat label="収支" value={yen(b.balanceYen)} note="入金済み − 経費" tone={b.balanceYen < 0 ? "bg-[#ffe1d7] border-[#f4c3b3]" : "bg-white border-[#dde4ef]"} />
                </>}
              </section>

              {money && (
                <nav id="tabs" aria-label="表示の切り替え" className="mt-5 grid scroll-mt-2 grid-cols-3 gap-1 rounded-2xl bg-[#dfe6f0] p-1.5 text-sm font-bold">
                  {([["people", "参加者"], ["expenses", "経費"], ["totals", "全開催の集計"]] as const).map(([k, label]) => (
                    <Link key={k} href={`${href({ tab: k })}#tabs`} aria-current={tab === k ? "page" : undefined} className={`rounded-xl px-1 py-3 text-center ${tab === k ? "bg-[#dcf4a6] shadow-sm" : "text-[#566783]"}`}>{label}</Link>
                  ))}
                </nav>
              )}
              {money && b.closed && tab !== "totals" && <p className="mt-3 rounded-xl bg-[#fff1d0] p-3 text-sm">この開催は会計が確定済みです。お金の変更はできません。</p>}

              {tab === "people" && <People b={b} event={chosen} money={money} edit={sp.edit} href={href} />}
              {tab === "expenses" && <Expenses b={b} event={chosen} edit={sp.edit} href={href} />}
              {tab === "totals" && <Totals events={list} />}
              {money && <p className="mt-3 text-xs leading-relaxed text-[#566783]">支払い済みの金額を収入として集計します。PayPayの入金確認は手動です。</p>}
            </>
          )}
        </>
      )}
    </main>
  );
}

function Stat({ label, value, note, tone = "bg-white border-[#dde4ef]" }: { label: string; value: React.ReactNode; note?: string; tone?: string }) {
  return (
    <div className={`rounded-2xl border p-4 ${tone}`}>
      <p className="text-sm font-semibold text-[#566783]">{label}</p>
      <p className="mt-1 break-all text-[28px] font-black leading-tight">{value}</p>
      {note && <p className="mt-1 text-xs font-semibold">{note}</p>}
    </div>
  );
}

function EventPicker({ events, chosen, tab, money }: { events: PublicEvent[]; chosen: PublicEvent; tab: string; money: boolean }) {
  const labelOf = (x: PublicEvent) => `${ymd(x.startAt)}　${SPORT_LABEL[x.sport]}`;
  return (
    <section className="mt-5">
      <form action="/admin" className="flex items-end gap-2">
        <input type="hidden" name="tab" value={tab} />
        <label className="block min-w-0 flex-1 text-sm font-semibold text-[#566783]">開催を選択
          <AutoSelect key={chosen.id} name="e" defaultValue={chosen.id} className={`${input} mt-1 font-bold text-[#16294a]`}>
            {events.map((x) => <option key={x.id} value={x.id}>{labelOf(x)}{events.some((y) => y.id !== x.id && labelOf(y) === labelOf(x)) ? ` ${timeText(x.startAt)}` : ""}{x.status === "published" ? "" : `（${STATUS_LABEL[x.status]}）`}</option>)}
          </AutoSelect>
        </label>
        <noscript><button className={small}>表示</button></noscript>
      </form>
      <p className="mt-2 text-sm text-[#566783]">{chosen.venue}{money && ` ・ 基本参加費 ${yen(chosen.feeYen)}`}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Link href={`/admin/events/${chosen.id}`} className={small}>✏️ 開催を編集</Link>
        <Link href={`/admin/events/${chosen.id}/reception`} className={small}>受付</Link>
        {money && <Link href={`/admin/events/${chosen.id}/accounting`} className={small}>会計</Link>}
        <Link href={`/admin/events/${chosen.id}/delete`} className={small}>🗑 削除</Link>
      </div>
    </section>
  );
}

type Href = (q: Record<string, string>) => string;

const check = "h-5 w-5 accent-[#17365b]";
function Flags({ host, special, auto, disabled }: { host: boolean; special: boolean; auto?: boolean; disabled?: boolean }) {
  const box = (name: string, label: string, on: boolean) => (
    <label className="flex items-center gap-1.5">
      {auto ? <AutoCheck name={name} defaultChecked={on} disabled={disabled} className={check} /> : <input type="checkbox" name={name} defaultChecked={on} disabled={disabled} className={check} />}
      {label}
    </label>
  );
  return (
    <span className="flex gap-4 text-sm font-semibold">
      <input type="hidden" name="was_host" value={host ? "on" : ""} /><input type="hidden" name="was_special" value={special ? "on" : ""} />
      {box("host", "主催者", host)}
      {box("special", "特別枠", special)}
    </span>
  );
}

function People({ b, event, money, edit, href }: { b: EventBoard; event: PublicEvent; money: boolean; edit?: string; href: Href }) {
  return (
    <section className={`${card} mt-4 p-4`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-black">参加者リスト</h2>
        {money && <span className="rounded-lg bg-[#fff1d0] px-3 py-1.5 text-sm font-bold text-[#6b4a00]">未払い {b.unpaidCount}人</span>}
      </div>

      <form key={uid()} action={addPersonAction.bind(null, event.id)} className="mt-3 space-y-3 rounded-2xl bg-[#f4f7fc] p-3">
        <input type="hidden" name="key" value={uid()} />
        <label className="block text-sm font-semibold text-[#566783]">名前・ニックネーム<input name="name" required maxLength={30} placeholder="参加者の名前" className={`${input} mt-1`} /></label>
        {money && <>
          <label className="block text-sm font-semibold text-[#566783]">参加費（円）<input name="feeYen" type="number" min={0} max={1000000} defaultValue={event.feeYen} required className={`${input} mt-1`} /></label>
          <Flags host={false} special={false} />
          <label className="block text-sm font-semibold text-[#566783]">支払い状況
            <select name="choice" defaultValue="unpaid" className={`${input} mt-1`}>{PAY_CHOICES.map((c) => <option key={c} value={c}>{PAY_LABEL[c]}</option>)}</select>
          </label>
        </>}
        <button className={primary}>参加者を追加</button>
        <p className="text-xs text-[#566783]">ここで追加した名前は、公開の参加者一覧には表示しません（人数には含まれます）。</p>
      </form>

      {b.participants.length === 0 && <p className="mt-3 text-sm text-[#566783]">参加者はまだいません。</p>}
      <ol className="mt-2 divide-y divide-[#e4e9f2]">
        {b.participants.map((p, i) => <Row key={`${p.regId}|${p.key}`} n={i + 1} p={p} b={b} event={event} money={money} editing={edit === `${p.regId}|${p.key}`} href={href} />)}
      </ol>
      {b.waiting > 0 && <p className="mt-2 text-xs text-[#566783]">ほかにキャンセル待ち・繰上げ回答待ちが{b.waiting}人います（受付画面で確認できます）。</p>}

      {money && (
        <dl className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-1 rounded-2xl bg-[#f4f7fc] p-3 text-sm">
          {([["現金", b.cashYen], ["PayPay", b.paypayYen], ["未払い", b.unpaidYen], ...(b.otherYen > 0 ? [["受付入金（方法の記録なし）", b.otherYen] as const] : [])] as const).map(([k, v]) => (
            <div key={k} className="flex gap-2"><dt>{k}</dt><dd className="font-black">{yen(v)}</dd></div>
          ))}
        </dl>
      )}

      {money && b.excluded.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-semibold">一覧から除外した人（{b.excluded.length}）</summary>
          <p className="mt-1 text-xs text-[#566783]">申込は取り消していません。取り消すときは受付画面で操作してください。</p>
          <ul className="mt-2 space-y-2">{b.excluded.map((p) => (
            <li key={`${p.regId}|${p.key}`} className="flex items-center justify-between gap-2"><span>{p.name}</span>
              <form action={excludeAction.bind(null, event.id, p.regId, p.key, false)}><button className={small}>一覧に戻す</button></form>
            </li>))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Row({ n, p, b, event, money, editing, href }: { n: number; p: Person; b: EventBoard; event: PublicEvent; money: boolean; editing: boolean; href: Href }) {
  const bind = [event.id, p.regId, p.key] as const;
  const stamp = money ? stampState(p, event.sport, !!p.memberId && b.stamped.includes(p.memberId)) : null;
  const paidAtReception = p.status === "received";
  const cardNow = stamp && !stamp.can && stamp.given ? b.stampCards[p.memberId!] : undefined;
  return (
    <li className="flex gap-3 py-3">
      <span className="mt-1 grid h-9 w-9 flex-none place-items-center rounded-lg bg-[#e8edf6] text-sm font-bold text-[#566783]">{n}</span>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="break-all font-black">{p.name} <span className="rounded bg-[#e8edf6] px-1.5 py-0.5 text-[11px] font-bold text-[#566783]">{p.kind === "companion" ? `${p.companionOf}さん同行` : KIND[p.kind]}</span></p>
            {p.name !== p.appliedName && <p className="text-xs text-[#566783]">申込の名前: {p.appliedName}</p>}
            {money && <p className="text-sm font-semibold text-[#566783]">{p.host ? "¥0（参加費免除）" : p.status === "exempt" ? "¥0（免除）" : yen(p.feeYen)}{p.status === "unpaid" && p.remainingYen < p.feeYen && `（残り ${yen(p.remainingYen)}）`}</p>}
          </div>
          {money && (p.host ? <span className="flex-none rounded-xl bg-[#e3f3c4] px-3 py-3 text-sm font-bold text-[#2f4a12]">参加費免除</span>
            : paidAtReception ? <span className="flex-none rounded-xl bg-[#e3f3c4] px-3 py-3 text-sm font-bold text-[#2f4a12]">受付で入金済み</span>
            : (
              <form action={moneyAction.bind(null, ...bind)}>
                <AutoSelect key={uid()} name="choice" defaultValue={p.status === "none" ? "unpaid" : p.status} disabled={b.closed} aria-label={`${p.name}の支払い状況`} className={`${input} !w-28 !px-2 font-semibold`}>
                  {PAY_CHOICES.map((c) => <option key={c} value={c}>{PAY_LABEL[c]}</option>)}
                </AutoSelect>
                <noscript><button className={small}>保存</button></noscript>
              </form>
            ))}
        </div>

        {money && !editing && (
          <form key={uid()} action={moneyAction.bind(null, ...bind)}>
            <Flags host={p.host} special={p.special} auto disabled={b.closed} />
            <noscript><button className={small}>保存</button></noscript>
          </form>
        )}

        {editing ? (
          <form key={uid()} action={editPersonAction.bind(null, ...bind)} className="space-y-2 rounded-xl bg-[#f4f7fc] p-3">
            <input type="hidden" name="was_name" value={p.name} />
            <label className="block text-sm font-semibold">名前<input name="name" defaultValue={p.name} required maxLength={30} className={`${input} mt-1`} /></label>
            {p.kind !== "manual" && <p className="text-xs text-[#566783]">この画面の表示名だけを変えます。申込のニックネームは変わりません。</p>}
            {money && !b.closed && <>
              <input type="hidden" name="was_feeYen" value={p.baseFeeYen} />
              <label className="block text-sm font-semibold">参加費（円）<input name="feeYen" type="number" min={0} max={1000000} defaultValue={p.baseFeeYen} required className={`${input} mt-1`} /></label>
              <Flags host={p.host} special={p.special} />
              {!paidAtReception && !p.host && <input type="hidden" name="was_choice" value={p.status === "none" ? "" : p.status} />}
              {!paidAtReception && !p.host && <label className="block text-sm font-semibold">支払い状況<select name="choice" defaultValue={p.status === "none" ? "" : p.status} className={`${input} mt-1`}>{p.status === "none" && <option value="">変更しない</option>}{PAY_CHOICES.map((c) => <option key={c} value={c}>{PAY_LABEL[c]}</option>)}</select></label>}
            </>}
            <div className="flex items-center gap-2"><button className={`${primary} !w-auto !p-2.5 px-5`}>保存</button><Link href={`${href({})}#tabs`} className={small}>やめる</Link></div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {stamp && (stamp.can
              ? <form action={stampAction.bind(null, event.id, p.regId)} className="mr-auto"><button className="rounded-lg bg-[#17365b] px-3 py-2 text-sm font-bold text-white">スタンプを付ける</button></form>
              : stamp.given ? <span className="mr-auto rounded-lg bg-[#e3f3c4] px-3 py-2 text-sm font-bold text-[#2f4a12]">✓ スタンプ付与済み{cardNow?.at != null && ` ${timeText(new Date(cardNow.at).toISOString())}`}</span>
              : <span className="w-full text-[11px] text-[#5f6e88]">スタンプ不可: {stamp.reason}</span>)}
            {cardNow && <span className="order-last w-full text-[11px] text-[#5f6e88]">{stampCardText(cardNow)}</span>}
            <Link href={`${href({ edit: `${p.regId}|${p.key}` })}#tabs`} aria-label={`${p.name}を編集`} className={small}>✏️</Link>
            {p.kind === "manual" ? (
              <form action={deleteManualAction.bind(null, event.id, p.regId)}><ConfirmButton message={`${p.name}さんを削除しますか？`} aria-label={`${p.name}を削除`} className={small}>🗑</ConfirmButton></form>
            ) : money && (
              <form action={excludeAction.bind(null, ...bind, true)}><ConfirmButton message={`${p.name}さんを運営リストから除外しますか？（申込は取り消しません）`} aria-label={`${p.name}を一覧から除外`} className={small}>🗑</ConfirmButton></form>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function Expenses({ b, event, edit, href }: { b: EventBoard; event: PublicEvent; edit?: string; href: Href }) {
  const fields = (description = "", amount?: number) => <>
    <label className="block text-sm font-semibold text-[#566783]">内容<input name="description" required maxLength={100} defaultValue={description} placeholder="体育館代、シャトル代など" className={`${input} mt-1`} /></label>
    <label className="block text-sm font-semibold text-[#566783]">金額（円）<input name="amount" type="number" min={1} max={10000000} required defaultValue={amount} className={`${input} mt-1`} /></label>
  </>;
  return (
    <section className={`${card} mt-4 p-4`}>
      <h2 className="text-lg font-black">経費の記録</h2>
      {!b.closed && (
        <form key={uid()} action={addCostAction.bind(null, event.id)} className="mt-3 space-y-3 rounded-2xl bg-[#f4f7fc] p-3">
          <input type="hidden" name="key" value={uid()} />
          {fields()}
          <button className={primary}>経費を追加</button>
        </form>
      )}
      {b.expenses.length === 0 && <p className="mt-3 text-sm text-[#566783]">経費はまだありません。</p>}
      <ul className="mt-2 divide-y divide-[#e4e9f2]">
        {b.expenses.map((x) => (
          <li key={x.id} className="py-3">
            {edit === x.id && !b.closed ? (
              <form key={uid()} action={editCostAction.bind(null, event.id, x.id)} className="space-y-2 rounded-xl bg-[#f4f7fc] p-3">
                {fields(x.description, x.amountYen)}
                <div className="flex items-center gap-2"><button className={`${primary} !w-auto !p-2.5 px-5`}>保存</button><Link href={`${href({})}#tabs`} className={small}>やめる</Link></div>
              </form>
            ) : (
              <>
                <p className="flex justify-between gap-3 font-black"><span className="min-w-0 break-all">{x.description}</span><span>{yen(x.amountYen)}</span></p>
                {!b.closed && (
                  <div className="mt-2 flex justify-end gap-2">
                    <Link href={`${href({ edit: x.id })}#tabs`} aria-label={`${x.description}を編集`} className={small}>✏️</Link>
                    <form action={deleteCostAction.bind(null, event.id, x.id)}><ConfirmButton message="この経費を削除（取消）しますか？" aria-label={`${x.description}を削除`} className={small}>🗑</ConfirmButton></form>
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

async function Totals({ events }: { events: PublicEvent[] }) {
  const rows = await loadTotals(events).catch(() => null);
  if (!rows) return <p role="alert" className="mt-4">集計を取得できませんでした。</p>;
  const t = totalsAll(rows);
  return (
    <section className={`${card} mt-4 p-4`}>
      <h2 className="text-lg font-black">全開催の集計</h2>
      <div className="mt-3 rounded-2xl bg-[#14294a] p-5 text-white">
        <p className="text-sm text-[#b9c6dd]">累計収支</p>
        <p className="break-all text-3xl font-black">{yen(t.balanceYen)}</p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div><p className="text-sm text-[#b9c6dd]">開催回数</p><p className="text-3xl font-black">{t.events}<span className="ml-1 text-base">回</span></p></div>
          <div><p className="text-sm text-[#b9c6dd]">延べ参加者</p><p className="text-3xl font-black">{t.count}<span className="ml-1 text-base">人</span></p></div>
        </div>
      </div>
      <p className="mt-3 flex flex-wrap justify-between gap-2 rounded-2xl bg-[#f4f7fc] p-3 text-sm font-semibold"><span>入金 {yen(t.receivedYen)}</span><span>経費 {yen(t.expenseYen)}</span><span>未払い {yen(t.unpaidYen)}</span></p>
      <ul className="mt-2 divide-y divide-[#e4e9f2]">
        {rows.map((r) => (
          <li key={r.id} className="flex items-start justify-between gap-3 py-3">
            <div>
              <p className="text-sm text-[#566783]">{ymd(r.startAt)}</p>
              <p className="font-black">{SPORT_LABEL[r.sport as PublicEvent["sport"]]}</p>
              <p className="mt-1 font-semibold">{r.count}人</p>
              <p className="text-sm text-[#566783]">入金 {yen(r.receivedYen)} / 経費 {yen(r.expenseYen)}</p>
            </div>
            <div className="text-right">
              <p className={`text-lg font-black ${r.balanceYen < 0 ? "text-[#b4513a]" : ""}`}>{yen(r.balanceYen)}</p>
              <Link href={`/admin?e=${r.id}&tab=people#tabs`} className="text-sm font-bold text-[#2b4d7a]">詳細を見る</Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
