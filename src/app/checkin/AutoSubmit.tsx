"use client";
import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";

// 開いたら、そのまま受付を送る(かざすだけで参加)。画面を描く GET では記録しないため、先読みやリンクのプレビューでは受け付けない。
// 自動で送れないときは、ボタンを押せば同じ受付になる。
export function AutoSubmit({ auto }: { auto: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const sent = useRef(false);
  const { pending } = useFormStatus();
  useEffect(() => {
    if (!auto || sent.current) return;
    sent.current = true;
    ref.current?.form?.requestSubmit();
  }, [auto]);
  return <button ref={ref} disabled={pending} className="w-full rounded-2xl bg-navy-deep p-4 text-lg font-semibold text-white disabled:opacity-60">{pending ? "受付しています…" : "参加を受け付ける"}</button>;
}
