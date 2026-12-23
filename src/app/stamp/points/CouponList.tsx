"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { consumeCouponAction, type ConsumeState } from "./actions";

export type CouponItem = { id: string; kind: "discount" | "free"; name: string; detail: string; note: string; usable: boolean };

const ERRORS: Record<Exclude<ConsumeState["result"], "ok">, string> = {
  not_active: "このクーポンは、すでに使用済みか、取り消されています。",
  not_found: "このクーポンは見つかりませんでした。",
  expired: "このクーポンは、有効期限が切れています。",
  same_day: "発行された日は使えません。次回の参加から使えます。",
  login: "ログインが切れました。ログインし直してください。",
  busy: "操作が続いたため、少し時間をおいてからお試しください。",
  error: "結果を確認できませんでした。画面を開き直して、クーポンの状態を確認してください。",
};
const timeLabel = (ms: number) => new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));

// 使えるクーポンの一覧。タップ → 確認 → 使用。結果は同じダイアログに出し、受付の主催者が目で確認できるようにする。
export default function CouponList({ coupons }: { coupons: CouponItem[] }) {
  const [target, setTarget] = useState<CouponItem | null>(null); // 使用後は一覧から消えるため、選んだ内容を控えておく
  const [done, setDone] = useState<{ id: string; state: ConsumeState } | null>(null);
  const result = done && done.id === target?.id ? done.state : null; // 別のクーポンの結果は出さない
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (target && !d.open) d.showModal(); if (!target && d.open) d.close(); }, [target]);

  const doneRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (result?.result === "ok") doneRef.current?.focus(); }, [result]); // 押したボタンが消えるので、結果へ移す

  const close = () => { setTarget(null); setDone(null); };
  const consume = () => {
    if (!target || pending) return;
    const id = target.id;
    startTransition(async () => {
      try { setDone({ id, state: await consumeCouponAction(id) }); } catch { setDone({ id, state: { result: "error" } }); }
    });
  };
  const body = (c: CouponItem) => <><b>{c.name}</b><span>{c.detail}</span><small>{c.note}</small></>;

  return (
    <>
      <ul>{coupons.map((c) => (
        <li key={c.id}>
          {c.usable
            ? <button type="button" className={`pt-coupon ${c.kind}`} aria-haspopup="dialog" onClick={() => { setDone(null); setTarget(c); }}>{body(c)}<span className="pt-tap">タップして使う</span></button>
            : <div className={`pt-coupon ${c.kind}`}>{body(c)}</div>}
        </li>))}</ul>
      <dialog ref={ref} className="pt-dialog" aria-label="クーポンの使用" onClose={close} onCancel={(e) => { if (pending || result?.result === "ok") e.preventDefault(); /* 使用後の画面は、主催者に見せるまで Esc で閉じない */ }}>
        {target && (result === null ? (
          <>
            <p className="q">{target.name}クーポンを使用しますか？</p>
            <p className="s">{target.detail}</p>
            <p className="pt-show">支払い前に使用して、主催者に画面を見せてください。使うと主催者に通知されます。</p>
            <div className="pt-actions">
              <button type="button" className="pt-primary" onClick={consume} disabled={pending}>{pending ? "処理中…" : "使用"}</button>
              <button type="button" className="pt-secondary" onClick={close} disabled={pending} autoFocus>キャンセル</button>
            </div>
          </>
        ) : (
          <>
            <div role="status" ref={doneRef} tabIndex={-1}>
              {result.result === "ok"
                ? <><p className="done">使用しました</p><p className="used-at">{timeLabel(result.usedAt)}</p><p className="used-name">{target.name}クーポン</p><p className="s">{target.detail}</p><p className="pt-show">支払い前に主催者に<br />この画面を見せてください</p></>
                : <p className="err">{ERRORS[result.result]}</p>}
            </div>
            <div className="pt-actions"><button key="close" type="button" className="pt-secondary" onClick={close} autoFocus={result.result !== "ok"}>{result.result === "ok" ? "主催者に見せたので閉じる" : "閉じる"}</button></div>
          </>
        ))}
      </dialog>
    </>
  );
}
