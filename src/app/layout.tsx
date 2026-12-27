import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { getAdmin } from "@/lib/auth/session";
import { getMemberForRender } from "@/lib/auth/member";
import { grantedAdmin } from "@/lib/repo/adminSessions";
import { hashSecret } from "@/lib/domain/registration";
import { SiteShell } from "@/components/SiteShell";
import { Analytics } from "@/components/Analytics";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "PLAYCE イベントカレンダー",
  description: "PLAYCEのスポーツイベントカレンダー。ニックネームで参加申込できます。",
};

export const viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" as const, themeColor: "#ffffff" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // メニューの出し分け用。保護はサーバー側(requireAdmin)が行う。確認できなければ参加者として扱う。
  // 2つの確認は互いに独立なので、同時に行う(待ち時間を足し算にしない)。
  const [admin, member] = await Promise.all([
    getAdmin().catch(() => null),
    getMemberForRender().then((m) => m ?? null, () => null),
  ]);
  // 利用を許可されたメンバーには「管理者画面」への入口を出す(パスワードでログイン中なら、いつものリンク)。
  const canEnter = !!member && (!admin || admin.member === true) && (await grantedAdmin(member.id).then((g) => !!g, () => false));
  return (
    <html
      lang="ja"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col"><SiteShell isAdmin={!!admin} canEnter={canEnter} memberNickname={member?.nickname ?? null} pushOwner={member ? hashSecret(member.id).slice(0, 16) : null}>{children}</SiteShell><Analytics /></body>
    </html>
  );
}
