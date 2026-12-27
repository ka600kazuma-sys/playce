"use client";
import { useRef, useState } from "react";
import { HeardFromField } from "@/components/HeardFromField";
import { ApplyButton, SuccessCheck } from "@/components/ApplyButton";
import { trackSignupSuccess } from "@/lib/analytics/client";

type Info = { id: string; title: string; when: string; venue: string; fee: string };
type Done = { reservationNo: string; link: string; nickname: string; members: string[] };
const MAX_COMPANIONS = 9; // アプリの申込と同じ(代表者を含めて最大10人)

const newKey = () => { const b = new Uint8Array(18); crypto.getRandomValues(b); return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
// 同じ画面・同じタブでの再送は、同じ冪等キーを使う(押し直しても1件にまとまる)。
const keyFor = (id: string) => { try { const k = sessionStorage.getItem(`guestkey:${id}`); if (k) return k; const n = newKey(); sessionStorage.setItem(`guestkey:${id}`, n); return n; } catch { return newKey(); } };

const MSG: Record<string, string> = {
  full: "満員のため、予約できていません。", closed: "受付を終了しているため、予約できていません。", not_found: "このイベントは受付していないため、予約できていません。",
  busy: "短時間に操作が集中しています。予約できていません。しばらくしてからもう一度お試しください。",
  already_cancelled: "この申し込みはキャンセル済みです。予約できていません。新しく申し込む場合は、もう一度「申し込む」を押してください。",
  idem_conflict: "予約できていません。画面を開き直して、もう一度お試しください。", invalid: "入力内容を確認してください。予約できていません。", forbidden: "予約できていません。画面を開き直して、もう一度お試しください。",
};

export function GuestReserve({ info }: { info: Info }) {
  const [nick, setNick] = useState("");
  const [rows, setRows] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const lock = useRef(false); // 連打対策(state の反映前の2回目の押下も止める)
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [copied, setCopied] = useState(false);
  const [website, setWebsite] = useState("");
  const [heardFrom, setHeardFrom] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    const members = rows.map((r) => r.trim()).filter((r) => r !== ""); // 空の行は送らない
    lock.current = true; setSending(true); setErr(null);
    try {
      const res = await fetch("/api/guest/reserve", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "guest" }, body: JSON.stringify({ eventId: info.id, nickname: nick, key: keyFor(info.id), members, website, heardFrom }) });
      const j = await res.json().catch(() => null) as { ok?: boolean; code?: string; message?: string; reservationNo?: string; path?: string } | null;
      if (res.ok && j?.ok === true && typeof j.path === "string" && typeof j.reservationNo === "string") {
        trackSignupSuccess({ eventId: info.id, method: "guest", dedupeKey: `g:${info.id}:${j.reservationNo}` }); // 登録できたときだけ。同じ予約番号は1回だけ(通信が途切れて再送した場合も、登録は1件)
        setDone({ reservationNo: j.reservationNo, link: `${location.origin}${j.path}`, nickname: nick.trim(), members }); // 成功がはっきりしたときだけ完了画面へ
      } else if (j && j.ok === false && j.code && j.code !== "error") {
        if (j.code === "already_cancelled") { try { sessionStorage.removeItem(`guestkey:${info.id}`); } catch { /* 次回は新しいキーが作られる */ } } // 次の送信で新しい冪等キーにする(再予約できるように)
        setErr(j.message ? `${j.message}(予約できていません)` : MSG[j.code] ?? "予約できていません。");
      } else {
        setErr("通信できなかったため、予約できたか確認できていません。もう一度「申し込む」を押してください(押し直しても二重にはなりません)。");
      }
    } catch {
      setErr("通信できなかったため、予約できたか確認できていません。電波の良い場所で、もう一度「申し込む」を押してください(押し直しても二重にはなりません)。");
    } finally { lock.current = false; setSending(false); }
  }

  async function copy() {
    if (!done) return;
    try { await navigator.clipboard.writeText(done.link); setCopied(true); }
    catch { const el = document.getElementById("guest-link") as HTMLInputElement | null; el?.select(); setCopied(false); }
  }

  if (done) return (
    <section className="space-y-3" aria-live="polite" data-testid="guest-done">
      <div className="text-center"><SuccessCheck /></div>
      <h2 className="text-center text-2xl font-bold">予約できました！</h2>
      <dl className="space-y-1 rounded border p-3 text-sm">
        <div><dt className="inline font-semibold">イベント: </dt><dd className="inline">{info.title}</dd></div>
        <div><dt className="inline font-semibold">日時: </dt><dd className="inline">{info.when}</dd></div>
        <div><dt className="inline font-semibold">会場: </dt><dd className="inline">{info.venue}</dd></div>
        <div><dt className="inline font-semibold">参加費: </dt><dd className="inline">{info.fee}</dd></div>
        <div><dt className="inline font-semibold">代表者: </dt><dd className="inline" data-testid="guest-rep">{done.nickname}</dd></div>
        {done.members.length > 0 && <div><dt className="inline font-semibold">同行者: </dt><dd className="inline" data-testid="guest-companions">{done.members.join("、")}</dd></div>}
        <div><dt className="inline font-semibold">合計人数: </dt><dd className="inline" data-testid="guest-party">{1 + done.members.length}人</dd></div>
        <div><dt className="inline font-semibold">予約番号: </dt><dd className="inline text-lg font-bold" data-testid="guest-no">{done.reservationNo}</dd></div>
      </dl>
      <div className="space-y-2">
        <label className="block text-sm font-semibold" htmlFor="guest-link">予約確認・キャンセル用リンク</label>
        <input id="guest-link" readOnly value={done.link} onFocus={(e) => e.currentTarget.select()} className="w-full rounded border p-2 text-xs" />
        <button type="button" onClick={copy} className="w-full rounded bg-black p-3 font-semibold text-white">{copied ? "コピーしました" : "予約確認・キャンセル用リンクをコピー"}</button>
      </div>
      <p className="rounded border p-3 text-sm">メールでの通知はありません。あとから確認できるよう、このリンクをメモなどに保存してください。</p>
      <p className="text-xs text-gray-600">このリンクを知っている人は、予約の確認・キャンセルができます。他の人に共有しないでください。</p>
    </section>
  );

  return (
    <form onSubmit={submit} className="space-y-3">
      <div aria-hidden="true" style={{ position: "absolute", left: "-10000px" }}><label>ウェブサイト<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label></div>
      {err && <p key={err} role="alert" className="apply-shake rounded border border-red-400 p-3 text-sm" data-testid="guest-err">{err}</p>}
      <label className="block text-sm font-semibold" htmlFor="guest-nick">ニックネーム</label>
      <input id="guest-nick" value={nick} onChange={(e) => setNick(e.target.value)} maxLength={30} required autoComplete="off" className="w-full rounded border p-3" placeholder="例: たろう" />
      <p className="text-xs text-gray-600">メールアドレス・電話番号・パスワード・アプリは不要です。代表者と同行者のニックネームは、イベントの参加者一覧に「Web」の表示つきで載ります(同行者は「代表者さんの同行者」として、ログイン中のメンバーに表示されます)。本名は使わないでください。利用状況の把握のため、アクセス解析を使っています(入力内容は送りません)。<a href="/privacy" className="underline">詳しく・停止方法</a></p>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">同行者のニックネーム（任意・最大{MAX_COMPANIONS}人）</legend>
        <p className="text-xs text-gray-600">同行者の名前は、ログイン中のメンバーに表示されます。本名は避け、ご本人に伝えてから入力してください。人数分の席が空いていない場合は、全員まとめて予約できません。</p>
        {rows.map((v, i) => (
          <div key={i} className="flex gap-2">
            <input value={v} onChange={(e) => setRows(rows.map((x, j) => (j === i ? e.target.value : x)))} maxLength={30} aria-label={`同行者${i + 1}のニックネーム`} className="block w-full rounded border p-3 text-base" autoComplete="off" />
            <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} className="rounded border px-3" aria-label="この同行者を削除">削除</button>
          </div>
        ))}
        {rows.length < MAX_COMPANIONS && <button type="button" onClick={() => setRows([...rows, ""])} className="rounded border px-3 py-2 text-sm">＋ 同行者を追加</button>}
      </fieldset>
      <HeardFromField value={heardFrom} onChange={setHeardFrom} />
      <ApplyButton sending={sending} disabled={nick.trim() === ""} />
    </form>
  );
}
