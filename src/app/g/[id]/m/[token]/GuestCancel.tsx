"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

export function GuestCancel({ eventId, token }: { eventId: string; token: string }) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const [err, setErr] = useState<string | null>(null);
  async function cancel() {
    if (lock.current || !confirm("この予約をキャンセルします。よろしいですか?")) return;
    lock.current = true; setSending(true); setErr(null);
    try {
      const res = await fetch("/api/guest/cancel", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "guest" }, body: JSON.stringify({ eventId, token }) });
      const j = await res.json().catch(() => null) as { ok?: boolean; code?: string } | null;
      if (j?.ok === true) router.refresh();
      else setErr(j?.code === "closed" ? "開催が始まっているため、キャンセルできません。" : j?.code === "busy" ? "短時間に操作が集中しています。しばらくしてからお試しください。" : "キャンセルできたか確認できませんでした。もう一度お試しください。");
    } catch { setErr("通信できませんでした。キャンセルできたか確認できていません。もう一度お試しください。"); }
    finally { lock.current = false; setSending(false); }
  }
  return (
    <div className="space-y-2">
      {err && <p role="alert" className="rounded border border-red-400 p-3 text-sm">{err}</p>}
      <button type="button" onClick={cancel} disabled={sending} className="w-full rounded border border-red-500 p-3 font-semibold text-red-700 disabled:opacity-50">{sending ? "処理中…" : "この予約をキャンセルする"}</button>
    </div>
  );
}
