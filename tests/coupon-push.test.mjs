// クーポン使用の主催者宛て通知。実際の Server Action を、メモリ上の代用DB・代用の送信で動かす(本番にも外部にも接続しない。名前は架空)。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const mod = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
const FAKES = {
  "server-only": "",
  "next/cache": "export const revalidatePath = () => {};",
  "next/headers": "export const headers = async () => new Headers(); export const cookies = async () => ({ get: () => undefined });",
  "@/lib/firebase/admin": "export const db = () => globalThis.__db;",
  "@/lib/firebase/messaging": "export const sendToTokens = (...a) => globalThis.__send(...a);",
  "@/lib/auth/member": "export const getMember = async () => globalThis.__member;",
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in FAKES) return mod(FAKES[specifier]);
    if (specifier.startsWith("@/")) return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    if (specifier.startsWith("./") && context.parentURL?.includes("/src/") && !context.parentURL.includes("node_modules") && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const { createMemDb } = await import("../src/lib/preview/memdb.ts");
const { consumeCouponAction } = await import("../src/app/stamp/points/actions.ts");
const { couponUsePush } = await import("../src/lib/domain/adminPush.ts");
const P = await import("../src/lib/repo/adminPush.ts");
const S = await import("../src/lib/repo/adminSessions.ts");
const { fingerprint } = await import("../src/lib/domain/password.ts");
const { hashSecret } = await import("../src/lib/domain/registration.ts");

process.env.ADMIN_PASSWORD_HASH = "test-hash";
const tok = (n) => `${n}_${"x".repeat(40)}`;
const DAY = 864e5;
let store, calls, send;
const okSend = async (tokens, payload) => { calls.push({ tokens, payload }); return tokens.map(() => ({ ok: true })); };

async function reset(coupon = {}) {
  store = new Map(); globalThis.__db = createMemDb(store);
  calls = []; send = okSend; globalThis.__send = (...a) => send(...a);
  globalThis.__member = { id: "m1", nickname: "たろう" };
  store.set("members/m1", { nickname: "たろう" });
  store.set("coupons/c1", { memberId: "m1", sport: "badminton", kind: "discount", yen: 100, issuedAt: Date.now() - 3 * DAY, status: "active", usedAt: null, expiresAt: null, ...coupon });
  const { token } = await S.createSession(fingerprint("test-hash"));
  await P.saveAdminSubscription(token, tok("admin"));
  return token;
}

test("本文: ニックネーム・クーポン内容・日本時間の使用日時だけ。無料券の表記と長いニックネームの切り詰め", () => {
  const at = Date.parse("2026-12-22T16:05:00Z"); // 日本時間では翌日
  assert.deepEqual(couponUsePush("たろう", { kind: "discount", yen: 100 }, at), { title: "PLAYCE クーポン使用", body: "たろうさん 100円引き 12/23(水) 1:05使用", url: "/admin" });
  assert.equal(couponUsePush("はなこ", { kind: "free", yen: 0 }, Date.parse("2026-12-23T19:30:00+09:00")).body, "はなこさん 参加費1回無料 12/23(水) 19:30使用");
  assert.ok(couponUsePush("あ".repeat(50), { kind: "discount", yen: 200 }, at).body.startsWith("あ".repeat(20) + "さん 200円引き"));
});

test("使用が確定すると、主催者の端末へ1通。会員の通知端末には送らない", async () => {
  await reset();
  store.set(`pushSubscriptions/${hashSecret(tok("member"))}`, { memberId: "m1", sessionId: "s", token: tok("member"), updatedAt: 1 });
  const r = await consumeCouponAction("c1");
  assert.equal(r.result, "ok");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].tokens, [tok("admin")]);
  assert.deepEqual(calls[0].payload, couponUsePush("たろう", { kind: "discount", yen: 100 }, r.usedAt));
});

test("同じクーポンの再送・連打では、通知は1通だけ", async () => {
  await reset();
  const all = await Promise.all([1, 2, 3, 4].map(() => consumeCouponAction("c1")));
  assert.equal(all.filter((r) => r.result === "ok").length, 1);
  assert.equal((await consumeCouponAction("c1")).result, "not_active");
  assert.equal(calls.length, 1);
});

test("使えなかったとき(当日発行・期限切れ・他人の券・未ログイン)は通知しない", async () => {
  const rejected = async (expected) => { assert.equal((await consumeCouponAction("c1")).result, expected); assert.equal(calls.length, 0, expected); };
  await reset({ issuedAt: Date.now() }); await rejected("same_day");
  await reset({ expiresAt: Date.now() - 1 }); await rejected("expired");
  await reset({ memberId: "other" }); await rejected("not_found");
  await reset(); globalThis.__member = null; await rejected("login");
});

test("宛先: ログアウトした主催者の端末には送らず、登録を消す", async () => {
  const session = await reset();
  store.delete(`adminSessions/${hashSecret(session)}`);
  assert.equal((await consumeCouponAction("c1")).result, "ok");
  assert.equal(calls.length, 0);
  assert.equal([...store.keys()].filter((k) => k.startsWith("adminPushSubscriptions/")).length, 0);
});

test("通知が失敗(送信エラー・宛先の読み取りエラー)しても、クーポンの使用は成功する", async () => {
  const log = console.error; console.error = () => {};
  try {
    await reset();
    send = async () => { throw Object.assign(new Error("x"), { code: "messaging/internal-error" }); };
    assert.equal((await consumeCouponAction("c1")).result, "ok");
    assert.equal(store.get("coupons/c1").status, "used");
    await reset();
    const db = globalThis.__db;
    globalThis.__db = { ...db, collection: (c) => { if (c === "adminPushSubscriptions") throw new Error("down"); return db.collection(c); } };
    assert.equal((await consumeCouponAction("c1")).result, "ok");
    assert.equal(store.get("coupons/c1").status, "used");
  } finally { console.error = log; }
});

// 許可メンバー(role=staff)の端末を、代用DBに作る。
async function addStaffDevice() {
  const now = Date.now(), memberToken = tok("mtok"), grantedAt = now - 1000;
  store.set("members/m2", { nickname: "ふくしゅさい" });
  store.set("adminMembers/m2", { name: "ふくしゅさい", grantedAt, grantedBy: "x" });
  store.set(`memberSessions/${hashSecret(memberToken)}`, { memberId: "m2", createdAt: now - 5000, expiresAt: now + DAY });
  const { token } = await S.createMemberAdminSession("m2", memberToken, grantedAt);
  await P.saveAdminSubscription(token, tok("staff"));
}

test("クーポン通知: 許可メンバーの端末には送らず、主催者本人(共有パスワード)の端末には送る。許可メンバーの登録は消さない", async () => {
  await reset();
  await addStaffDevice();
  assert.equal((await consumeCouponAction("c1")).result, "ok");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].tokens, [tok("admin")]);
  assert.ok(store.has(`adminPushSubscriptions/${hashSecret(tok("staff"))}`));
});

test("クーポン通知: 個人アカウントの主催者(owner)の端末にも送る", async () => {
  await reset();
  const pw = "acct-hash";
  store.set("adminAccounts/a1", { name: "あ", active: true, passwordHash: pw });
  const { token } = await S.createSession(fingerprint(pw), "a1");
  await P.saveAdminSubscription(token, tok("acct"));
  await consumeCouponAction("c1");
  assert.deepEqual(calls[0].tokens.sort(), [tok("acct"), tok("admin")].sort());
});

test("他の通知(申込・メッセージ)の宛先は従来通り: 許可メンバーにも届く", async () => {
  await reset();
  await addStaffDevice();
  const ev = { id: "e1", startAt: "2026-12-25T10:00:00Z", sport: "badminton" };
  await P.notifyAdminsOfSignup(ev, "たろう", 1, false);
  assert.deepEqual(calls[0].tokens.sort(), [tok("admin"), tok("staff")].sort());
  calls.length = 0;
  await P.notifyAdminsOfMessage("t1");
  assert.deepEqual(calls[0].tokens.sort(), [tok("admin"), tok("staff")].sort());
});
