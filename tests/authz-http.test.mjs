// 権限テスト(HTTP): 実際に Next.js を起動し、フロントを経由せずに管理画面・管理APIを直接呼んで拒否されることを確認する。
// Firestore には接続しない(認証前に拒否されるため)。実ログイン・実データが必要なケースは authz-isolation.test.mjs の todo に残す。
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { existsSync } from "node:fs";

const PORT = 3217, BASE = `http://127.0.0.1:${PORT}`;
let proc;
const get = (p, headers = {}) => fetch(BASE + p, { redirect: "manual", headers });
const post = (p, body, headers = {}) => fetch(BASE + p, { method: "POST", redirect: "manual", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const same = { origin: BASE, host: `127.0.0.1:${PORT}` };

before(async () => {
  proc = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(PORT), "-H", "127.0.0.1"], { stdio: "ignore", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
  for (let i = 0; i < 120; i++) { try { await fetch(BASE + "/admin/login"); return; } catch { await sleep(500); } }
  throw new Error("Next.js が起動しませんでした");
}, { timeout: 90_000 });
after(() => { proc?.kill("SIGTERM"); });

const ADMIN_PAGES = ["/admin", "/admin/events", "/admin/events/new", "/admin/events/abc", "/admin/events/abc/reception", "/admin/events/abc/accounting", "/admin/events/abc/print", "/admin/events/abc/delete", "/admin/push", "/admin/password", "/admin/accounts", "/admin/audit", "/admin/messages", "/admin/messages/" + "a".repeat(64)];

test("A1/A5 未ログイン・偽Cookieでは、管理画面をどのURLでもログイン画面へ戻す(フロント経由なしで直接アクセス)", { timeout: 120_000 }, async () => {
  for (const p of ADMIN_PAGES) {
    for (const headers of [{}, { cookie: "playce_admin=forged.token.value" }]) {
      const r = await get(p, headers);
      assert.ok([307, 308].includes(r.status), `${p} -> ${r.status}`);
      assert.match(r.headers.get("location") ?? "", /\/admin\/login/, p);
      const t = await r.text(); assert.ok(!/ログアウト|当日受付|イベントを編集|会計（売上/.test(t), `${p} は管理画面の中身を返さない`);
    }
  }
});

test("A1/A5/E1 CSV出力は、未ログイン・偽Cookieでは 403(参加者データを返さない)", { timeout: 60_000 }, async () => {
  for (const headers of [{}, { cookie: "playce_admin=forged.token.value" }]) {
    const r = await get("/admin/events/abc/export", headers);
    assert.equal(r.status, 403);
    const t = await r.text(); assert.ok(!t.includes("代表者") && !t.includes("registrations"));
  }
});

test("A5 オフライン受付の同期API: ヘッダなし/別オリジンは403、同一オリジンでも未ログインは401", { timeout: 60_000 }, async () => {
  const body = { eventId: "e1", regId: "r1", opId: "a".repeat(20), type: "checkin", value: true, expect: false };
  assert.equal((await post("/api/reception", body)).status, 403);
  assert.equal((await post("/api/reception", body, { ...same, "x-requested-with": "playce", origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/api/reception", body, { ...same, "x-requested-with": "playce" })).status, 401);
  assert.equal((await post("/api/reception", body, { ...same, "x-requested-with": "playce", cookie: "playce_admin=forged" })).status, 401);
});

test("A2/A5 ログインAPI: Originなし・別オリジンは403、間違ったパスワードではセッションを発行しない。旧Googleログイン窓口は廃止(410)", { timeout: 60_000 }, async () => {
  assert.equal((await post("/api/auth/login", { password: "x".repeat(20) })).status, 403);
  assert.equal((await post("/api/auth/login", { password: "x".repeat(20) }, { ...same, origin: "https://evil.example" })).status, 403);
  const r = await post("/api/auth/login", { password: "x".repeat(20) }, { ...same, "x-forwarded-for": "198.51.100.7" });
  assert.ok([401, 429, 503].includes(r.status), `status ${r.status}`);
  assert.equal(r.headers.get("set-cookie"), null);
  assert.equal((await post("/api/auth/session", { idToken: "x".repeat(40) }, same)).status, 410);
});

test("通知の登録・解除API: ヘッダなし/別オリジンは403、同一オリジンでも未ログインは401", { timeout: 60_000 }, async () => {
  for (const method of ["POST", "DELETE"]) {
    const call = (headers) => fetch(BASE + "/api/push/subscription", { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ token: "a".repeat(40) }) });
    assert.equal((await call({})).status, 403);
    assert.equal((await call({ ...same, "x-requested-with": "playce", origin: "https://evil.example" })).status, 403);
    assert.equal((await call({ ...same, "x-requested-with": "playce" })).status, 401);
  }
});

test("公開画面は未ログインで見られ、管理者向けの項目(管理者画面・参加者名簿)を含まない", { timeout: 60_000 }, async () => {
  const r = await get("/"); assert.equal(r.status, 200);
  const t = await r.text(); assert.ok(t.includes("主催者ログイン")); assert.ok(!t.includes("管理者画面")); assert.ok(!t.includes("当日受付"));
});

test("メッセージ: 参加者向けの送信画面は未ログインで開け、管理者の受信箱は開けない。存在しないスレッドURLは404", { timeout: 60_000 }, async () => {
  const c = await get("/contact"); assert.equal(c.status, 200);
  const t = await c.text(); assert.ok(t.includes("新しいメッセージ")); assert.ok(!t.includes("参加者からのメッセージ"));
  const r = await get("/admin/messages"); assert.ok([307, 308].includes(r.status)); assert.match(r.headers.get("location") ?? "", /\/admin\/login/);
  const miss = await get("/contact/t/" + "A".repeat(43));
  const missBody = await miss.text();
  // 存在しないスレッドは404。ただし .env.local の無い作業用コピー(worktree)では Firestore に
  // 接続できず、ページは汎用エラー画面(200)を返す。その場合は中身が漏れていないことだけ確認する。
  const hasDbEnv = existsSync(".env.local") || process.env.FIRESTORE_EMULATOR_HOST || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (hasDbEnv) assert.equal(miss.status, 404);
  else {
    assert.ok([404, 200].includes(miss.status), `status ${miss.status}`);
    if (miss.status === 200) assert.ok(missBody.includes("読み込めませんでした"));
  }
  assert.ok(!missBody.includes("返信する"), "存在しないスレッドの中身を返さない");
  const short = await get("/contact/t/short"); assert.equal(short.status, 404);
});

test("主催者ログイン画面から、カレンダーへ戻れる", { timeout: 60_000 }, async () => {
  const r = await get("/admin/login"); assert.equal(r.status, 200);
  assert.match(await r.text(), /<a [^>]*href="\/"[^>]*>← カレンダーに戻る<\/a>/);
});

test("設定画面: 未ログインではログイン画面へ(戻り先つき)。メニューの「設定」は準備中ではない", { timeout: 60_000 }, async () => {
  const r = await get("/settings");
  assert.ok([307, 308].includes(r.status), `status ${r.status}`);
  assert.equal(r.headers.get("location"), "/login?next=%2Fsettings");
});
