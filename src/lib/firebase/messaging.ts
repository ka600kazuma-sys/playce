import "server-only";
import { getApps } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { db } from "@/lib/firebase/admin";

export type SendOutcome = { ok: boolean; code?: string };

// 最大500件。data だけを送り、表示は Service Worker が行う(二重に表示されないように)。
export async function sendToTokens(tokens: string[], data: Record<string, string>): Promise<SendOutcome[]> {
  db(); // アプリを初期化
  const r = await getMessaging(getApps()[0]).sendEachForMulticast({ tokens, data, webpush: { headers: { Urgency: "high", TTL: "86400" } } });
  return r.responses.map((x) => ({ ok: x.success, code: x.error?.code }));
}
