"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { trackRoute } from "@/lib/analytics/client";

/** GA4 の入口(測定IDが設定されているときだけ動く)。ページ表示のたびに、許可リスト内のページだけ page_view を送る。 */
export function Analytics() {
  const pathname = usePathname();
  useEffect(() => { trackRoute(pathname); }, [pathname]);
  return null;
}
