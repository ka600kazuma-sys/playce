import test from "node:test";
import assert from "node:assert/strict";
import { newThreadSchema, postBodySchema, nextStatusAfterPost, THREAD_STATUS_LABEL, MAX_BODY } from "../src/lib/domain/messages.ts";

test("メッセージ入力の検証: ニックネーム・本文は必須、長さ上限、イベントIDは安全な文字だけ", () => {
  assert.equal(newThreadSchema.safeParse({ nickname: "太郎", body: "質問です" }).success, true);
  assert.equal(newThreadSchema.safeParse({ nickname: "", body: "x" }).success, false);
  assert.equal(newThreadSchema.safeParse({ nickname: "a", body: "   " }).success, false);
  assert.equal(newThreadSchema.safeParse({ nickname: "a".repeat(31), body: "x" }).success, false);
  assert.equal(newThreadSchema.safeParse({ nickname: "a", body: "x".repeat(MAX_BODY + 1) }).success, false);
  assert.equal(newThreadSchema.safeParse({ nickname: "a", body: "x".repeat(MAX_BODY) }).success, true);
  assert.equal(newThreadSchema.safeParse({ nickname: "a", body: "x", eventId: "../etc" }).success, false);
  assert.equal(newThreadSchema.safeParse({ nickname: "a", body: "x", eventId: "abc_123-X" }).success, true);
  assert.equal(postBodySchema.safeParse({ body: "" }).success, false);
  assert.equal(newThreadSchema.parse({ nickname: "  太郎  ", body: " こんにちは " }).nickname, "太郎"); // 前後の空白は除く
});
test("状態の遷移: 参加者の投稿で完了は未対応に戻る/主催者の返信で未対応は対応中になる/それ以外は変えない", () => {
  assert.equal(nextStatusAfterPost("participant", "done"), "open");
  assert.equal(nextStatusAfterPost("participant", "inprogress"), "inprogress");
  assert.equal(nextStatusAfterPost("participant", "open"), "open");
  assert.equal(nextStatusAfterPost("organizer", "open"), "inprogress");
  assert.equal(nextStatusAfterPost("organizer", "done"), "done");
  assert.equal(nextStatusAfterPost("organizer", "inprogress"), "inprogress");
});
test("状態の表示名", () => {
  assert.deepEqual(Object.values(THREAD_STATUS_LABEL), ["未対応", "対応中", "対応完了"]);
});

// ---- メッセージの見やすさ改善(2026-12-12): 冒頭表示とヘッダーのバッジ ----
import { makeSnippet, computeBadge, badgeLabel, BADGE_MAX_COOKIES } from "../src/lib/domain/messages.ts";

test("冒頭表示: 40文字で切って…を付ける/改行・連続空白は1つの空白/短い文はそのまま/絵文字を壊さない", () => {
  assert.equal(makeSnippet("短い"), "短い");
  assert.equal(makeSnippet("あ".repeat(40)), "あ".repeat(40));
  assert.equal(makeSnippet("あ".repeat(41)), "あ".repeat(40) + "…");
  assert.equal(makeSnippet("a\n\n  b\tc"), "a b c");
  assert.equal(Array.from(makeSnippet("😀".repeat(50))).length, 41);
});
test("バッジ: 参加者は自分のスレッドの未読の返信だけを数える/Cookieなし・未読なしは0", () => {
  assert.equal(computeBadge({ isAdmin: false, adminOpenCount: 9, ownThreads: [] }).count, 0);
  assert.equal(computeBadge({ isAdmin: false, adminOpenCount: 9, ownThreads: [{ unreadByParticipant: false }, {}] }).count, 0);
  const b = computeBadge({ isAdmin: false, adminOpenCount: 9, ownThreads: [{ unreadByParticipant: true }, { unreadByParticipant: false }, { unreadByParticipant: true }] });
  assert.deepEqual(b, { kind: "member", count: 2, href: "/contact" });
});
test("バッジ: 管理者の未対応件数は管理者セッションがあるときだけ。参加者・未ログインには出ない", () => {
  assert.deepEqual(computeBadge({ isAdmin: true, adminOpenCount: 3, ownThreads: [] }), { kind: "admin", count: 3, href: "/admin/messages" });
  const notAdmin = computeBadge({ isAdmin: false, adminOpenCount: 3, ownThreads: [] });
  assert.equal(notAdmin.kind, "member"); assert.equal(notAdmin.count, 0); assert.notEqual(notAdmin.href, "/admin/messages");
  assert.equal(computeBadge({ isAdmin: true, adminOpenCount: -2, ownThreads: [] }).count, 0);
  assert.equal(computeBadge({ isAdmin: true, adminOpenCount: NaN, ownThreads: [] }).count, 0);
});
test("バッジ: 応答は kind/count/href だけ(本文・冒頭・他人の件数の項目を持たない)/ラベル", () => {
  const b = computeBadge({ isAdmin: false, adminOpenCount: 0, ownThreads: [{ unreadByParticipant: true }] });
  assert.deepEqual(Object.keys(b).sort(), ["count", "href", "kind"]);
  assert.equal(badgeLabel(computeBadge({ isAdmin: false, adminOpenCount: 0, ownThreads: [] })), "主催者への連絡");
  assert.equal(badgeLabel(b), "主催者への連絡・1件");
  assert.ok(BADGE_MAX_COOKIES >= 1 && BADGE_MAX_COOKIES <= 20);
});
import { readFileSync } from "node:fs";
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("プライバシー(静的): 公開の参加者一覧・公開API・ゲストAPIはメッセージのコードを読み込まない/参加者向け画面は冒頭(lastSnippet)を使わない", () => {
  for (const f of ["src/lib/domain/participants.ts", "src/lib/repo/participants.ts", "src/app/api/public/calendar/route.ts", "src/app/api/guest/reserve/route.ts", "src/app/api/guest/cancel/route.ts", "src/app/page.tsx", "src/components/CalendarView.tsx"]) {
    const s = src(f);
    assert.ok(!/repo\/messages|lastSnippet|unreadBy/.test(s), `${f} がメッセージ項目に触れている`);
  }
  for (const f of ["src/app/contact/page.tsx", "src/app/contact/t/[token]/page.tsx", "src/components/SiteShell.tsx"]) assert.ok(!src(f).includes("lastSnippet"), `${f} が冒頭を使っている`);
  const repo = src("src/lib/repo/messages.ts");
  assert.ok(repo.includes("toParticipantView"), "参加者向けの変換がない");
  assert.equal((repo.match(/toParticipantView\(/g) ?? []).length >= 2, true); // getThreadByToken と getThreadSummary
});
test("プライバシー(静的): バッジAPIは private, no-store・件数だけ返す/ヘッダー設定にも no-store", () => {
  const route = src("src/app/api/messages/badge/route.ts");
  assert.ok(route.includes("private, no-store"));
  assert.ok(/Response\.json\(\{ kind: b\.kind, count: b\.count, href: b\.href \}/.test(route));
  assert.ok(src("next.config.ts").includes('"/api/messages/badge"'));
});
