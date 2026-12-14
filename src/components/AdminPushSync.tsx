"use client";
import { useEffect } from "react";
import { SUBSCRIBED_EVENT, syncAdminPush } from "@/lib/push/client";

// 主催者ログイン中にだけ置く。画面には何も出さない。
export default function AdminPushSync() {
  useEffect(() => {
    const sync = () => { syncAdminPush().catch(() => {}); };
    sync();
    window.addEventListener(SUBSCRIBED_EVENT, sync); // この画面を開いたまま通知を ON にした場合
    return () => window.removeEventListener(SUBSCRIBED_EVENT, sync);
  }, []);
  return null;
}
