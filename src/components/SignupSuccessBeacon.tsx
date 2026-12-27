"use client";
import { useEffect } from "react";
import { trackSignupSuccess } from "@/lib/analytics/client";

/** 会員の申込が実際に登録できた直後(?new=1 の画面)に、申込成功を1回だけ GA4 へ送る。再読み込みで二重に送らないよう、URLから new を消す。 */
export function SignupSuccessBeacon({ eventId, status, createdAt }: { eventId: string; status: string; createdAt: number }) {
  useEffect(() => {
    trackSignupSuccess({ eventId, method: "member", status: status === "confirmed" ? "confirmed" : "waitlisted", dedupeKey: `m:${eventId}:${createdAt}` });
    try { const u = new URL(location.href); if (u.searchParams.has("new")) { u.searchParams.delete("new"); history.replaceState(history.state, "", u.pathname + u.search); } } catch { /* 消せなくても、送信は1回だけ(dedupeKey) */ }
  }, [eventId, status, createdAt]);
  return null;
}
