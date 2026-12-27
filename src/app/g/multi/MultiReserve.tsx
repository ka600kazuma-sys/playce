"use client";
import { trackSignupSuccess } from "@/lib/analytics/client";
import { useRef, useState } from "react";
import { HeardFromField } from "@/components/HeardFromField";
import { ApplyButton, SuccessCheck } from "@/components/ApplyButton";
import { MULTI_MAX, buildReserveBody, failText, summarize, type MultiOutcome } from "@/lib/domain/guestMulti";

export type MultiItem = { id: string; title: string; sport: string; when: string; venue: string; fee: string; startAt: string; unavailable: string };
const MAX_COMPANIONS = 9; // 既存のゲスト申込と同じ(代表者を含めて最大10人)

const newKey = () => { const b = new Uint8Array(18); crypto.getRandomValues(b); return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
// イベントごとの冪等キー(同じタブでの再送は同じキー=二重にならない)。/g/{ID} 単独ページのキーとは別枠。
const keyFor = (id: string) => { try { const k = sessionStorage.getItem(`guestkey-multi:${id}`); if (k) return k; const n = newKey(); sessionStorage.setItem(`guestkey-multi:${id}`, n); return n; } catch { return newKey(); } };
const dropKey = (id: string) => { try { sessionStorage.removeItem(`guestkey-multi:${id}`); } catch { /* 次回は新しいキー */ } };

export function MultiReserve({ items }: { items: MultiItem[] }) {
  const [nick, setNick] = useState("");
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [comp, setComp] = useState<Record<string, string[]>>({});
  const [results, setResults] = useState<Record<string, MultiOutcome | undefined>>({});
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const [website, setWebsite] = useState("");
  const [heardFrom, setHeardFrom] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const isDone = (id: string) => results[id]?.ok === true;
  const targets = items.filter((i) => checked[i.id] && !i.unavailable && !isDone(i.id));
  const sum = summarize(items.filter((i) => checked[i.id] || isDone(i.id)).map((i) => i.id), results);
  const nameLocked = Object.values(results).some((r) => r?.ok === true); // 1件でも成功したら、ニックネームは変えない(別名で重複申込になるのを防ぐ)

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (lock.current || targets.length === 0) return;
    lock.current = true; setSending(true);
    const next = { ...results };
    for (const it of targets) { // 1件ずつ順に送る(既存の予約APIを、イベントごとに呼ぶ)
      let out: MultiOutcome;
      try {
        const res = await fetch("/api/guest/reserve", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "guest" }, body: JSON.stringify(buildReserveBody({ eventId: it.id, nickname: nick, key: keyFor(it.id), companions: comp[it.id] ?? [], heardFrom, website })) });
        const j = await res.json().catch(() => null) as { ok?: boolean; code?: string; message?: string; reservationNo?: string; path?: string; replay?: boolean } | null;
        if (res.ok && j?.ok === true && typeof j.path === "string" && typeof j.reservationNo === "string") { out = { ok: true, reservationNo: j.reservationNo, path: j.path, replay: j.replay === true }; trackSignupSuccess({ eventId: it.id, method: "guest", dedupeKey: `g:${it.id}:${j.reservationNo}` }); }
        else if (j && j.ok === false && j.code && j.code !== "error") { if (j.code === "already_cancelled") dropKey(it.id); out = { ok: false, code: j.code, message: j.message }; }
        else out = { ok: false, code: "unknown" };
      } catch { out = { ok: false, code: "unknown" }; }
      next[it.id] = out; setResults({ ...next });
    }
    lock.current = false; setSending(false);
  }

  async function copy(id: string, path: string) {
    try { await navigator.clipboard.writeText(`${location.origin}${path}`); setCopied(id); } catch { setCopied(null); }
  }
  const setRows = (id: string, rows: string[]) => setComp({ ...comp, [id]: rows });
  const anyChecked = items.some((i) => checked[i.id] && !isDone(i.id) && !i.unavailable);

  return (
    <form onSubmit={submit} className="space-y-4">
      <div aria-hidden="true" style={{ position: "absolute", left: "-10000px" }}><label>ウェブサイト<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label></div>

      {sum.kind === "all" && (
        <section className="space-y-2 rounded border p-3 text-center" role="status" data-testid="multi-all-ok">
          <SuccessCheck /><h2 className="text-xl font-bold">すべて予約できました！</h2>
        </section>
      )}
      {sum.kind === "partial" && <p role="alert" className="rounded border border-red-400 p-3 text-sm font-semibold" data-testid="multi-partial">一部のイベントは予約できていません。下の表示を確認してください。</p>}
      {sum.kind === "none" && <p role="alert" className="apply-shake rounded border border-red-400 p-3 text-sm font-semibold" data-testid="multi-none">予約できていません。下の表示を確認してください。</p>}

      <div>
        <label className="block text-sm font-semibold" htmlFor="multi-nick">ニックネーム(全イベント共通)</label>
        <input id="multi-nick" value={nick} onChange={(e) => setNick(e.target.value)} maxLength={30} required readOnly={nameLocked} autoComplete="off" className="mt-1 w-full rounded border p-3 text-base read-only:bg-gray-100" placeholder="例: たろう" />
        <p className="mt-1 text-xs text-gray-600">メールアドレス・電話番号・パスワード・アプリは不要です。代表者と同行者のニックネームは、各イベントの参加者一覧に「Web」の表示つきで載ります。本名は使わないでください。{nameLocked && "(予約できた分があるため、ニックネームは変更できません)"}</p>
      </div>

      <p className="text-xs text-gray-600">一度に選べるのは{MULTI_MAX}件までです。</p>
      <ul className="space-y-2" aria-label="イベント一覧">
        {items.map((it) => {
          const r = results[it.id];
          const done = r?.ok === true;
          const off = !!it.unavailable;
          const atMax = !checked[it.id] && items.filter((i) => checked[i.id] && !isDone(i.id)).length >= MULTI_MAX; // 予約できた分は数えない
          const on = !!checked[it.id] && !off;
          const rows = comp[it.id] ?? [];
          return (
            <li key={it.id} className={`rounded border ${on ? "border-navy bg-tint" : ""} ${off ? "opacity-60" : ""}`} data-testid={`multi-item-${it.id}`}>
              <label className="flex min-h-14 cursor-pointer items-start gap-3 p-3">
                <input type="checkbox" className="mt-1 h-6 w-6 shrink-0" checked={on || done} disabled={off || done || sending || atMax} onChange={(e) => setChecked({ ...checked, [it.id]: e.target.checked })} aria-label={`${it.when} ${it.title}`} />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block font-semibold">{it.title}{off && <span className="ml-2 rounded border px-1 text-xs font-normal">{it.unavailable}</span>}</span>
                  <span className="block">{it.when}</span>
                  <span className="block">{it.venue}</span>
                  <span className="block">参加費 {it.fee}</span>
                </span>
              </label>
              {r?.ok === true && (
                <div className="space-y-1 border-t p-3 text-sm" data-testid={`multi-ok-${it.id}`}>
                  <p className="font-semibold">予約できました(予約番号 <span className="text-base font-bold">{r.reservationNo}</span>){r.replay ? " ※すでに予約済みでした" : ""}</p>
                  <p>代表者: {nick.trim()}{(comp[it.id] ?? []).filter((x) => x.trim()).length > 0 && ` / 同行者: ${(comp[it.id] ?? []).filter((x) => x.trim()).map((x) => x.trim()).join("、")}`}</p>
                  <button type="button" onClick={() => copy(it.id, r.path)} className="min-h-11 w-full rounded border px-3 text-sm">{copied === it.id ? "コピーしました" : "予約確認・キャンセル用リンクをコピー"}</button>
                </div>
              )}
              {r?.ok === false && <p role="alert" className="border-t p-3 text-sm text-red-700" data-testid={`multi-fail-${it.id}`}>{failText(r)}</p>}
              {on && !done && (
                <fieldset className="space-y-2 border-t p-3">
                  <legend className="px-1 text-sm font-semibold">同行者のニックネーム(任意・最大{MAX_COMPANIONS}人)</legend>
                  {rows.map((v, i) => (
                    <div key={i} className="flex gap-2">
                      <input value={v} onChange={(e) => setRows(it.id, rows.map((x, j) => (j === i ? e.target.value : x)))} maxLength={30} aria-label={`${it.title} 同行者${i + 1}のニックネーム`} className="block w-full rounded border p-3 text-base" autoComplete="off" />
                      <button type="button" onClick={() => setRows(it.id, rows.filter((_, j) => j !== i))} className="min-h-11 rounded border px-3" aria-label="この同行者を削除">削除</button>
                    </div>
                  ))}
                  {rows.length < MAX_COMPANIONS && <button type="button" onClick={() => setRows(it.id, [...rows, ""])} className="min-h-11 rounded border px-3 text-sm">＋ 同行者を追加</button>}
                  <p className="text-xs text-gray-600">同行者はこのイベントだけの登録です。人数分の席が空いていない場合は、このイベントは全員まとめて予約できません。</p>
                </fieldset>
              )}
            </li>
          );
        })}
      </ul>

      {sum.kind !== "all" && <HeardFromField value={heardFrom} onChange={setHeardFrom} />}
      {sum.kind !== "all" && (
        <div className="space-y-1">
          <ApplyButton sending={sending} disabled={nick.trim() === "" || !anyChecked} label={sum.kind === "partial" || sum.kind === "none" ? "予約できていない分をもう一度申し込む" : "申し込む"} />
          {!anyChecked && <p className="text-center text-xs text-gray-600">イベントにチェックを入れてください。</p>}
        </div>
      )}
      <p className="text-xs text-gray-600">メールでの通知はありません。予約確認・キャンセル用リンクは、あとから確認できるよう保存してください。リンクを知っている人は予約の確認・キャンセルができます。</p>
    </form>
  );
}
