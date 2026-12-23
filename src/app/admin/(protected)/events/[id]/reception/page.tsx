import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth/session";
import { getEventAny } from "@/lib/repo/adminEvents";
import { listPayments, listRegs } from "@/lib/repo/reception";
import { amountDue, balance, matches, totals } from "@/lib/domain/reception";
import { entryLabel } from "@/lib/domain/checkin";
import { HEARD_FROM_LABEL, summarizeAttribution, visitOf } from "@/lib/domain/attribution";
import { getCheckinEnabled } from "@/lib/repo/checkin";
import { publicOrigin } from "@/lib/domain/origin";
import { headers } from "next/headers";
import { dateText, timeText } from "@/lib/format";
import { TabletCode } from "./TabletCode";
import { QuickReception } from "./QuickReception";
import { addMemberParticipantAction, visitAction, checkInAction, decideWalkinAction, useCouponAction, feeAction, groupPayAction, listVisibilityAction, payAction, removeParticipantAction, voidAction, walkInAction, checkinToggleAction } from "./actions";
import { listMembers } from "@/lib/repo/members";
import { eventStampStatus } from "@/lib/repo/stampadmin";
import { settleEventStamps } from "@/lib/repo/stamps";
import { listWalkinRequests } from "@/lib/repo/receptionqr";

export const dynamic = "force-dynamic";
const yen = (n: number) => `${n.toLocaleString()}円`;
const jt = (ms: number) => `${dateText(new Date(ms).toISOString())} ${timeText(new Date(ms).toISOString())}`;

export default async function Reception({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ q?: string; err?: string; ok?: string }> }) {
  const admin = await requireAdmin(), money = admin.role === "owner"; // 副主催者には、金額・支払い・スタンプ・クーポンを出さない
  const { id } = await params;
  const sp = await searchParams;
  const q = (sp.q ?? "").slice(0, 50);
  let e, regs, pays;
  const membersAll = await listMembers().catch(() => []);
  if (money) await settleEventStamps(id).catch(() => 0); // 受付・支払いが済んでいて、確定だけが残っているものを確定し直す
  const ss = await (money ? eventStampStatus(id) : Promise.resolve({} as Awaited<ReturnType<typeof eventStampStatus>>)).catch(() => ({} as Awaited<ReturnType<typeof eventStampStatus>>)); // スタンプの状況(表示専用。付与・クーポン使用はサーバーで再判定する)
  const reqs = await listWalkinRequests(id).catch(() => []);
  try { [e, regs, pays] = await Promise.all([getEventAny(id), listRegs(id), money ? listPayments(id) : []]); }
  catch { return <main className="p-4">読み込めませんでした。時間をおいて再度お試しください。</main>; }
  if (!e) notFound();
  const tagOn = await getCheckinEnabled(id).catch(() => null);
  const h = await headers();
  const origin = publicOrigin({ configured: process.env.PUBLIC_ORIGIN, forwardedHost: h.get("x-forwarded-host"), host: h.get("host"), allowHeaders: process.env.NODE_ENV !== "production" });
  const active = regs.filter((r) => r.status === "confirmed");
  const shown = active.filter((r) => matches(q, [r.nickname, ...r.members, r.reservationNo ?? "", (r.reservationNo ?? "").replace("-", "")]));
  const ig = summarizeAttribution(regs); // この回の Instagram 経由の集計(検索の絞り込みに関係なく、全員分)
  const t = totals(regs.map((r) => ({ ...r, counts: r.status === "confirmed" })));
  const checked = active.filter((r) => r.checkedIn);
  const waiting = regs.filter((r) => r.status === "waitlisted" || r.status === "offered").length;
  const groupKey = crypto.randomUUID().replaceAll("-", "");
  const nameOf = (rid: string) => regs.find((r) => r.id === rid)?.nickname ?? "（不明）";

  return (
    <main className="space-y-4">
      <Link href={`/admin/events/${id}`} className="text-sm">← イベント編集</Link>
      <h1 className="text-xl font-bold">当日受付: {e.title}</h1>
      <p className="text-sm text-gray-600">{dateText(e.startAt)} {timeText(e.startAt)}〜{timeText(e.endAt)}</p>
      {sp.ok && <p className="rounded border p-3 text-sm">記録しました。</p>}
      {sp.err && <p role="alert" className="rounded border border-red-400 p-3 text-sm">{sp.err}</p>}

      <section className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded border p-2">受付 {checked.reduce((n, r) => n + r.partySize, 0)} / {active.reduce((n, r) => n + r.partySize, 0)} 人{waiting > 0 && <span>（待ち {waiting} 件）</span>}</div>
        {money && <div className="rounded border p-2">予定額 {yen(t.expected)}<br />入金実績 {yen(t.received)}<br />未収 {yen(t.outstanding)}</div>}
      </section>

      <section className="space-y-1 rounded border p-3 text-sm" data-testid="attribution">
        <h2 className="font-semibold">この回のInstagram経由</h2>
        <p>申込 <strong>{ig.applied}人</strong>{ig.applied > 0 && <span className="text-gray-600">（うち同行者 {ig.appliedCompanions}人・キャンセル待ち等 {ig.appliedWaiting}人）</span>}</p>
        <p>来場した初参加 <strong>{ig.arrivedFirst}人</strong><span className="text-gray-600">（来場した参加済み {ig.arrivedReturning}人・来場したが未入力 {ig.arrivedUnmarked}人）</span></p>
        <p className="text-xs text-gray-600">流入元は申込時の自己申告で、同行者は代表者の回答に含めます(本人が自分でも申し込んでいれば、本人の回答を優先)。不明の人は {ig.unknownSource}人（全{ig.people}人中）。下の各参加者の「初参加」「参加済み」で印を付けてください（付けなくても受付できます）。一緒に受付した中に来ていない人がいれば「欠席」を付けます。選んだ印をもう一度押すと、未入力に戻ります。</p>
      </section>

      <section className="space-y-2 rounded border p-3 text-sm">
        <h2 className="font-semibold">タグ受付: {tagOn === null ? "状態を読み込めませんでした" : tagOn ? "ON" : "OFF(停止中)"}</h2>
        <p>タグ受付 {active.filter((r) => r.tapped).reduce((n, r) => n + r.partySize, 0)}人 ・ ニックネームのみ {active.filter((r) => r.source === "tag_guest").length}人</p>
        {money && tagOn !== null && (
          <form action={checkinToggleAction.bind(null, id, !tagOn)}>
            <input type="hidden" name="q" value={q} />
            <button className={`rounded border px-4 py-2 font-semibold ${tagOn ? "border-red-400 text-red-700" : "bg-black text-white"}`}>{tagOn ? "このイベントのタグ受付を止める" : "タグ受付を再開する"}</button>
          </form>
        )}
        <p className="text-xs text-gray-600">ONのときは、開始の2時間前から終了の1時間後まで受け付けます。タグに書き込むURL: <span className="break-all font-mono">{origin ?? ""}/checkin</span></p>
        <Link href={`/admin/events/${id}/reception`} className="inline-block rounded border px-3 py-1.5">一覧を更新</Link>
      </section>

      {money && <TabletCode eventId={id} />}

      {reqs.length > 0 && (
        <section className="space-y-2 rounded border border-amber-400 p-3 text-sm">
          <h2 className="font-semibold">承認待ちの当日参加({reqs.length}件)</h2>
          <ul className="space-y-2">{reqs.map((x) => (
            <li key={x.memberId} className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{x.nickname}</span><span className="text-gray-600">{x.reason === "full" ? "定員に達しています" : "開催終了後の登録"} ・ {jt(x.at)}</span>
              <form action={decideWalkinAction.bind(null, id, x.memberId, true)}><input type="hidden" name="q" value={q} /><button className="rounded border border-green-700 px-3 py-1.5 text-green-800">承認(受付済みで追加)</button></form>
              <form action={decideWalkinAction.bind(null, id, x.memberId, false)}><input type="hidden" name="q" value={q} /><button className="rounded border px-3 py-1.5">却下</button></form>
            </li>))}</ul>
        </section>
      )}

      <QuickReception eventId={id} money={money} queue={admin.id ? `.${admin.id}` : ""} regs={active.map((r) => ({ id: r.id, nickname: r.nickname, members: r.members, partySize: r.partySize, checkedIn: r.checkedIn, balance: money ? Math.max(0, balance(r)) : 0, reconfirm: r.reconfirm }))} />

      <form className="flex gap-2" action="">
        <input name="q" defaultValue={q} placeholder="ニックネーム・予約番号(W-XXXX)で検索" className="w-full rounded border p-3 text-base" autoComplete="off" />
        <button className="rounded border px-4">検索</button>
      </form>

      {money && <form id="group" action={groupPayAction.bind(null, id)} className="space-y-2 rounded border p-3">
        <input type="hidden" name="key" value={groupKey} />
        <input type="hidden" name="q" value={q} />
        <p className="text-sm font-semibold">まとめて支払い（チェックした人の残額を受け取る）</p>
        <button className="w-full rounded bg-black p-3 font-semibold text-white">選択した人の残額を受け取る</button>
      </form>}

      <ul className="space-y-2">
        {shown.length === 0 && <li className="text-sm text-gray-500">該当する参加者がいません。</li>}
        {shown.map((r) => {
          const bal = balance(r);
          return (
            <li key={r.id} className="space-y-2 rounded border p-3">
              <div className="flex items-start gap-2">
                {money && bal > 0 && <><input type="checkbox" form="group" name="reg" value={r.id} className="mt-1 h-5 w-5" aria-label={`${r.nickname}をまとめ支払いに含める`} />
                  <input type="hidden" form="group" name={`amount_${r.id}`} value={bal} /></>}
                <div className="flex-1">
                  <div className="font-semibold">{r.nickname} <span className="text-sm font-normal">{r.partySize}人 （{entryLabel(r.source, r.guestLinked)}）</span>{r.tapped && <span className="ml-2 rounded bg-emerald-100 px-2 py-0.5 text-xs font-semibold">タグ受付</span>}{r.reservationNo && <span className="ml-2 rounded bg-sky-100 px-2 py-0.5 text-xs font-semibold" data-testid="resno">予約番号 {r.reservationNo}</span>}{r.reconfirm && <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-normal">日程の継続確認待ち</span>}</div>
                  {r.members.length > 0 && <div className="text-xs text-gray-500">同行: {r.members.join("、")}</div>}
                  {money && <div className="text-sm">料金 {yen(r.feeYen)}×{r.partySize} = {yen(amountDue(r))}{amountDue(r) !== r.feeYen * r.partySize && "(運営画面で調整あり)"} / 入金 {yen(r.paidYen)} / <strong>{bal > 0 ? `残 ${yen(bal)}` : "支払い済み"}</strong></div>}
                </div>
              </div>
              {!money && <div className="rounded-xl bg-blue-50 p-2 text-sm">{entryLabel(r.source, r.guestLinked)} ・ {r.checkedIn ? "受付済み" : "未受付"}</div>}
              {money && <div className="rounded-xl bg-blue-50 p-2 text-sm">
                {r.tapped ? "タグ受付 ・ " : ""}{entryLabel(r.source, r.guestLinked)} ・ {r.checkedIn ? `受付済み${ss[r.id]?.checkedInAt ? `(${jt(ss[r.id].checkedInAt as number)})` : ""}` : "未受付"} ・ {bal <= 0 && amountDue(r) > 0 ? "支払い確認済み" : amountDue(r) === 0 ? "参加費0円" : "未払い"} ・ スタンプ{ss[r.id]?.state === "awarded" ? "付与済み(入金を取り消すと、支払い確認で付いたスタンプは戻ります。タグ受付・手動で付いた分と、受付の取り消しでは戻りません)" : ss[r.id]?.state === "waiting" ? "未付与(受付+支払い確認、またはタグ受付で付きます。参加費0円・カードOFFは付きません)" : r.memberId ? "対象外" : "対象外(会員未連携)"}
                {ss[r.id]?.couponYen != null && <span> ・ クーポン {yen(ss[r.id].couponYen as number)} 引き 適用済み</span>}
                {(ss[r.id]?.coupons.length ?? 0) > 0 && (
                  <form action={useCouponAction.bind(null, id, r.id)} className="mt-1 flex flex-wrap gap-1">
                    <input type="hidden" name="q" value={q} />
                    <select name="couponId" className="rounded border p-2" aria-label="使うクーポン">
                      {ss[r.id].coupons.map((c) => <option key={c.id} value={c.id}>{c.kind === "free" ? "参加費無料" : `${yen(c.yen)}引き`}({c.lap > 0 ? `${c.lap}周目${c.threshold}pt` : "管理者発行"})</option>)}
                    </select>
                    <button className="rounded border border-blue-700 px-3 py-1.5 font-semibold text-blue-800">クーポンを使う</button>
                  </form>
                )}
              </div>}
              <div className="space-y-1 text-sm">
                <div className="text-xs text-gray-600">知ったきっかけ: {r.heardFrom ? HEARD_FROM_LABEL[r.heardFrom] : "不明"}</div>
                {[r.nickname, ...r.members].map((name, i) => {
                  const v = visitOf(r, i);
                  return (
                    <form key={i} action={visitAction.bind(null, id, r.id, i, r.members)} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="q" value={q} />
                      <span className="min-w-24 flex-1">{name}{i > 0 && <span className="text-xs text-gray-500">（同行）</span>}</span>
                      {([["first", "初参加"], ["returning", "参加済み"], ["absent", "欠席"]] as const).map(([value, label]) => (
                        // 選択中の印をもう一度押すと、未入力に戻る
                        <button key={value} name="visit" value={v === value ? "" : value} aria-pressed={v === value} aria-label={v === value ? `${name}の「${label}」を解除` : `${name}を${label}にする`}
                          className={`rounded border px-3 py-1.5 ${v === value ? "bg-navy font-semibold text-white" : ""}`}>{label}</button>
                      ))}
                    </form>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2">
                <form action={checkInAction.bind(null, id, r.id, !r.checkedIn)}>
                  <input type="hidden" name="q" value={q} />
                  <button className={`rounded border px-4 py-2 ${r.checkedIn ? "bg-green-100" : ""}`}>{r.checkedIn ? "受付済み（取り消す）" : "受付する"}</button>
                </form>
                {money && bal > 0 && (
                  <form action={payAction.bind(null, id, r.id)} className="flex gap-1">
                    <input type="hidden" name="key" value={`${groupKey.slice(0, 16)}${r.id.slice(0, 16)}`.replace(/[^A-Za-z0-9_-]/g, "")} />
                    <input type="hidden" name="q" value={q} />
                    <input type="number" name="amount" defaultValue={bal} min={1} max={bal} className="w-24 rounded border p-2" aria-label="支払い額" />
                    <button className="rounded border px-3 py-2">支払い受取</button>
                  </form>
                )}
              </div>
              <form action={listVisibilityAction.bind(null, id, r.id, !r.publicHidden)} className="text-sm">
                <input type="hidden" name="q" value={q} />
                <button className="rounded border px-3 py-1.5">{r.publicHidden ? "公開の参加者一覧に表示する(いま:非表示)" : "公開の参加者一覧から隠す"}</button>
              </form>
              <details className="text-sm"><summary className="cursor-pointer text-red-700">この参加者を削除(取消)</summary>
                <form action={removeParticipantAction.bind(null, id, r.id)} className="mt-2 space-y-2">
                  <input type="hidden" name="q" value={q} />
                  <p className="text-xs text-gray-600">申込を取り消します(記録は残ります)。開始前なら、空いた枠に、キャンセル待ちが繰り上がります。入金済みの場合は、{money ? "先に入金を取り消してください" : "権限のある人に依頼してください"}。</p>
                  <label className="flex items-center gap-2"><input type="checkbox" name="confirm" className="h-5 w-5" /> 取り消すことを確認しました</label>
                  <button className="rounded border border-red-400 px-3 py-2 text-red-700">削除(取消)する</button>
                </form>
              </details>
              {money && <details className="text-sm"><summary className="cursor-pointer">個別料金を変更</summary>
                <form action={feeAction.bind(null, id, r.id)} className="mt-2 flex flex-wrap gap-1">
                  <input type="hidden" name="q" value={q} />
                  <input type="number" name="fee" min={0} defaultValue={r.feeYen} className="w-24 rounded border p-2" aria-label="1人あたりの料金" />
                  <input name="reason" required maxLength={200} placeholder="理由（必須）" className="flex-1 rounded border p-2" />
                  <button className="rounded border px-3 py-2">変更</button>
                </form>
              </details>}
            </li>
          );
        })}
      </ul>

      <form action={addMemberParticipantAction.bind(null, id)} className="space-y-2 rounded border p-3">
        <p className="text-sm font-semibold">メンバーを参加者に追加(定員に関係なく、参加確定で登録)</p>
        <input type="hidden" name="q" value={q} />
        <div className="flex gap-2">
          <select name="memberId" required defaultValue="" className="w-full rounded border p-3 text-base" aria-label="メンバー">
            <option value="" disabled>メンバーを選ぶ</option>
            {membersAll.map((m) => <option key={m.id} value={m.id}>{m.nickname}</option>)}
          </select>
          <input type="number" name="partySize" min={1} max={10} defaultValue={1} className="w-20 rounded border p-3" aria-label="人数" />
        </div>
        {membersAll.length === 0 && <p className="text-xs text-gray-500">メンバーがまだいません。「メンバー」の画面で、追加してください。</p>}
        <button className="w-full rounded border p-3">参加者に追加する</button>
      </form>

      <form action={walkInAction.bind(null, id)} className="space-y-2 rounded border p-3">
        <p className="text-sm font-semibold">飛び入り追加（受付済みで登録）</p>
        <input type="hidden" name="q" value={q} />
        <div className="flex gap-2">
          <input name="nickname" required maxLength={30} placeholder="ニックネーム" className="w-full rounded border p-3 text-base" autoComplete="off" />
          <input type="number" name="partySize" min={1} max={10} defaultValue={1} className="w-20 rounded border p-3" aria-label="人数" />
        </div>
        <button className="w-full rounded border p-3">追加する</button>
      </form>

      {money && <section className="rounded border p-3 text-sm">
        <h2 className="mb-2 font-semibold">入金履歴</h2>
        {pays.length === 0 && <p className="text-gray-500">入金はまだありません。</p>}
        <ul className="space-y-2">{pays.map((p) => (
          <li key={p.id} className={p.voided ? "text-gray-400 line-through" : ""}>
            <div>{dateText(new Date(p.at).toISOString())} {timeText(new Date(p.at).toISOString())} / {yen(p.amountYen)} / {p.allocations.map((a) => nameOf(a.regId)).join("、")} / {p.by}</div>
            {p.voided ? <div className="no-underline">取消済み: {p.voidReason}</div> : (
              <form action={voidAction.bind(null, id, p.id)} className="mt-1 flex gap-1">
                <input type="hidden" name="q" value={q} />
                <input name="reason" required maxLength={200} placeholder="取消の理由" className="flex-1 rounded border p-2" />
                <button className="rounded border px-3 py-2">取り消す</button>
              </form>
            )}
          </li>
        ))}</ul>
      </section>}
      {money && <a href={`/admin/events/${id}/export`} className="block rounded border p-3 text-center text-sm">申込者一覧をCSVで出力</a>}
      <Link href={`/admin/events/${id}/print`} className="block rounded border p-3 text-center text-sm">印刷用の受付名簿</Link>
    </main>
  );
}
