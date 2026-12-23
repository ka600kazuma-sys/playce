// 改善(2026-12-23): 中止・変更の表示と通知、前日リマインド、入金取消でのスタンプ取り消し、クーポン金額、申込の入口、はじめての方へ。
// Firestore はメモリ上の代用品、通知の送信は記録するだけ(本番にも外部にも接続せず、実通知は送らない。名前は架空)。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const mod = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
const FAKES = {
  "server-only": "",
  "@/lib/firebase/admin": "export const db = () => globalThis.__db; export const adminAuth = () => null;",
  "@/lib/firebase/messaging": "export const sendToTokens = async (t, d) => { globalThis.__sent.push({ tokens: t, ...d }); return t.map(() => ({ ok: !globalThis.__fail })); };",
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
const N = await import("@/lib/domain/eventNotice");
const { applyCoupon, couponFeeText } = await import("@/lib/domain/stampcard2");
const { jobAuthorized } = await import("@/lib/domain/jobAuth");
const push = await import("@/lib/repo/push");
const eventPush = await import("@/lib/repo/eventPush");
const adminEvents = await import("@/lib/repo/adminEvents");
const registrations = await import("@/lib/repo/registrations");
const ops = await import("@/lib/repo/ops");
const rec = await import("@/lib/repo/reception");
const stamps = await import("@/lib/repo/stamps");
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

const H = 3600e3, DAY = 24 * H;
const jst = (ms) => `${new Date(ms + 9 * H).toISOString().slice(0, 19)}+09:00`;
const ev = (start, o = {}) => ({ title: "練習会", sport: "badminton", venue: "架空体育館", startAt: jst(start), endAt: jst(start + 2 * H), feeYen: 500, capacity: 20, belongings: "", notes: "", status: "published", stampMultiplier: 1, ...o });
const reg = (memberId, o = {}) => ({ nickname: memberId ?? "架空ゲスト", members: [], partySize: 1, status: "confirmed", feeYen: 500, paidYen: 0, checkedIn: false, source: "web", offerExpiresAt: null, createdAt: Date.now() - DAY, ...(memberId ? { memberId } : {}), ...o });

let store;
async function reset(docs = {}) {
  store = new Map(Object.entries(docs));
  globalThis.__db = createMemDb(store);
  globalThis.__sent = [];
  for (const m of ["m1", "m2", "m3"]) {
    store.set(`members/${m}`, { nickname: m });
    const { hashSecret } = await import("@/lib/domain/registration");
    store.set(`memberSessions/${hashSecret(`s-${m}`)}`, { memberId: m, expiresAt: Date.now() + 30 * DAY });
    await push.saveSubscription(m, `s-${m}`, `${m}_${"x".repeat(40)}`);
  }
}
const sentTo = () => globalThis.__sent.map((s) => s.tokens.map((t) => t.split("_")[0]).sort().join(","));

// ---- ② 判定と表示 ----
test("変更の分類: 中止・延期・再開・日時/会場の変更だけを知らせる。料金だけ・下書き・終了済みは対象外", () => {
  const now = Date.now(), a = ev(now + 5 * DAY);
  const c = (patch, prev = a) => N.classifyChange(prev, { ...prev, ...patch }, now);
  assert.equal(c({ status: "cancelled" }), "cancelled");
  assert.equal(c({ status: "postponed" }), "postponed");
  assert.equal(c({ venue: "別の体育館" }), "changed");
  assert.equal(c({ startAt: jst(now + 6 * DAY) }), "changed");
  assert.equal(c({ feeYen: 800 }), null);
  assert.equal(c({ status: "hidden" }), null);
  assert.equal(c({ status: "published" }, { ...a, status: "cancelled" }), "reopened");
  assert.equal(c({ status: "cancelled" }, { ...a, status: "cancelled" }), null);
  assert.equal(N.classifyChange(ev(now - 5 * DAY), ev(now - 5 * DAY, { status: "cancelled" }), now), null);
});

test("本人の表示: 中止・延期の開催は「参加確定」と出さない。取り消した申込はそのまま", () => {
  assert.equal(N.statusLabel("confirmed", "cancelled"), "開催中止");
  assert.equal(N.statusLabel("waitlisted", "postponed"), "開催延期");
  assert.equal(N.statusLabel("cancelled", "cancelled"), "キャンセル済み");
  assert.equal(N.statusLabel("confirmed", "published"), "参加確定");
  assert.match(N.eventAlert("cancelled", null, 0), /中止/);
  const notice = { seq: 1, at: 100, kind: "changed", fields: ["会場"] };
  assert.match(N.eventAlert("published", notice, 50), /会場/);
  assert.equal(N.eventAlert("published", notice, 200), null, "申込より前の変更は出さない");
});

test("翌日の判定は日本時間の日付", () => {
  const at = Date.parse("2026-12-23T23:30:00+09:00");
  assert.equal(N.startsTomorrow("2026-12-24T00:30:00+09:00", at), true);
  assert.equal(N.startsTomorrow("2026-12-23T23:45:00+09:00", at), false);
  assert.equal(N.startsTomorrow("2026-12-25T00:00:00+09:00", at), false);
});

// ---- ② 通知 ----
test("中止・会場変更の通知: 申込者だけに1回。同じ内容の保存では送らず、再開後の再中止は改めて送る", async () => {
  const start = Date.now() + 5 * DAY;
  await reset({ "events/e1": ev(start), "events/e1/registrations/r1": reg("m1"), "events/e1/registrations/r2": reg("m2", { status: "cancelled" }) });
  const save = (patch) => adminEvents.updateEvent("e1", ev(start, patch), "主催者");
  await save({ venue: "別の体育館" });
  assert.deepEqual(sentTo(), ["m1"]); assert.match(globalThis.__sent[0].body, /会場を変更/); assert.equal(globalThis.__sent[0].url, "/events/e1/mine");
  await save({ venue: "別の体育館" });
  assert.equal(globalThis.__sent.length, 1, "変更のない保存では送らない");
  await save({ venue: "別の体育館", status: "cancelled" });
  assert.equal(globalThis.__sent.at(-1).title, "開催中止のお知らせ");
  const mine = await registrations.getMemberRegistration("e1", "m1");
  assert.equal(N.statusLabel(mine.status, mine.event.status), "開催中止");
  assert.equal(await registrations.changeRegistrationById("e1", "r1", "edit", { nickname: "m1", members: [] }, "m1"), "closed", "中止の開催は変更できない");
  await save({ venue: "別の体育館" });
  await save({ venue: "別の体育館", status: "cancelled" });
  assert.deepEqual(globalThis.__sent.map((s) => s.title), ["開催内容が変わりました", "開催中止のお知らせ", "開催再開のお知らせ", "開催中止のお知らせ"]);
  assert.equal(store.get("events/e1").changeNotice.seq, 4);
});

test("繰上げの通知: 繰り上がった会員だけに1回", async () => {
  await reset({ "events/e1": ev(Date.now() + 5 * DAY, { capacity: 1 }), "events/e1/registrations/r1": reg("m1"), "events/e1/registrations/r2": reg("m2", { status: "waitlisted" }) });
  assert.equal(await registrations.changeRegistrationById("e1", "r1", "cancel", undefined, "m1"), "ok");
  assert.deepEqual(sentTo(), ["m2"]); assert.match(globalThis.__sent[0].title, /繰り上が/);
  await eventPush.notifyPromoted("e1", ["r2"]);
  assert.equal(globalThis.__sent.length, 1, "同じ繰上げは二度送らない");
});

test("前日リマインド: 翌日の公開開催の参加確定の会員だけに1回。中止・2日後は送らない", async () => {
  const now = Date.parse("2026-12-23T18:00:00+09:00"), tomorrow = Date.parse("2026-12-24T19:00:00+09:00");
  await reset({
    "events/t": ev(tomorrow), "events/t/registrations/a": reg("m1"), "events/t/registrations/b": reg("m2", { status: "waitlisted" }),
    "events/x": ev(tomorrow, { status: "cancelled" }), "events/x/registrations/a": reg("m3"),
    "events/later": ev(tomorrow + DAY), "events/later/registrations/a": reg("m3"),
  });
  assert.deepEqual(await eventPush.sendDayBeforeReminders(now), { events: 1, sent: 1, failed: 0 });
  assert.deepEqual(await eventPush.sendDayBeforeReminders(now + H), { events: 1, sent: 0, failed: 0 });
  assert.deepEqual(sentTo(), ["m1"]); assert.equal(globalThis.__sent[0].title, "明日は開催日です");
});

test("定期実行の認証: 未設定・短い合言葉・誤りは拒否", async () => {
  const s = "k".repeat(32);
  assert.equal(jobAuthorized(`Bearer ${s}`, s), true);
  for (const [h, secret] of [[`Bearer ${s}`, ""], ["Bearer short", "short"], [`Bearer ${"z".repeat(32)}`, s], [s, s], [null, s]]) assert.equal(jobAuthorized(h, secret), false);
  delete process.env.AUTO_JOB_SECRET;
  const { POST } = await import("@/app/api/internal/reminders/route");
  assert.equal((await POST(new Request("http://x/api/internal/reminders", { method: "POST" }))).status, 401);
});

// ---- ③ 入金取消とスタンプ ----
const now = () => Date.now();
const opsSetup = async (o = {}) => reset({ "events/e1": ev(now() - 10 * 60e3), "events/e1/registrations/r1": reg("m1", o) });
const card = () => store.get("stampCards/m1_badminton");
const tap = () => store.get("events/e1/stampTaps/m1");

test("運営画面: 支払いでスタンプ、未払いに戻すと戻り、もう一度払うと付く。現金⇔PayPayの訂正では変わらない", async () => {
  await opsSetup();
  const set = (choice) => ops.updatePerson("e1", "r1", "rep", { choice }, "主催者");
  assert.equal(await set("cash"), "ok"); assert.equal(card().points, 1); assert.ok(tap());
  await set("paypay"); assert.equal(card().points, 1);
  assert.equal(await set("unpaid"), "ok");
  assert.equal(card().points, 0); assert.equal(card().visits, 0); assert.equal(tap(), undefined);
  await set("unpaid"); assert.equal(card().points, 0, "二度目の取り消しで減らない");
  await set("cash"); assert.equal(card().points, 1);
});

test("受付画面の入金取消でもスタンプが戻る", async () => {
  await opsSetup({ checkedIn: true });
  assert.equal(await rec.recordPayment("e1", "pay1", [{ regId: "r1", amountYen: 500 }], "主催者"), "ok");
  assert.equal(card().points, 1);
  assert.equal(await rec.voidPayment("e1", "pay1", "誤入力", "主催者"), "ok");
  assert.equal(card().points, 0); assert.equal(tap(), undefined);
  assert.equal(store.get("events/e1/registrations/r1").paidYen, 0);
});

test("例外は戻さない: タグ受付(支払い不要)・手動付与の記録・免除への変更", async () => {
  await opsSetup({ checkedIn: true, tagCheckedAt: now() });
  await stamps.settleVisitStamp("e1", "r1"); assert.equal(tap().via, "checkin");
  await ops.updatePerson("e1", "r1", "rep", { choice: "cash" }, "主催者");
  await ops.updatePerson("e1", "r1", "rep", { choice: "unpaid" }, "主催者");
  assert.equal(card().points, 1);

  await opsSetup();
  await ops.updatePerson("e1", "r1", "rep", { choice: "cash" }, "主催者");
  store.set("events/e1/stampTaps/m1", { ...tap(), via: "ops" });
  await ops.updatePerson("e1", "r1", "rep", { choice: "unpaid" }, "主催者");
  assert.equal(card().points, 1);

  await opsSetup();
  await ops.updatePerson("e1", "r1", "rep", { choice: "cash" }, "主催者");
  await ops.updatePerson("e1", "r1", "rep", { choice: "exempt" }, "主催者");
  assert.equal(card().points, 1);
});

test("取り消しで条件を割る未使用クーポンは取り消し、使用済みは残す。再支払いで未使用分は戻る", async () => {
  for (const used of [false, true]) {
    await opsSetup();
    store.set("stampCards/m1_badminton", { memberId: "m1", sport: "badminton", enabled: true, points: 2, lap: 1, model: 2, visits: 2 });
    const set = (choice) => ops.updatePerson("e1", "r1", "rep", { choice }, "主催者");
    await set("cash");
    const [key, coupon] = [...store].find(([k]) => k.startsWith("coupons/"));
    if (used) store.set(key, { ...coupon, status: "used" });
    await set("unpaid");
    assert.equal(card().points, 2);
    assert.equal(store.get(key).status, used ? "used" : "cancelled");
    await set("cash");
    assert.equal([...store.keys()].filter((k) => k.startsWith("coupons/")).length, 1);
    assert.equal(store.get(key).status, used ? "used" : "active");
  }
});

test("支払いで付いたあとにタグ受付した人は、入金取消でも戻さない", async () => {
  await opsSetup();
  await ops.updatePerson("e1", "r1", "rep", { choice: "cash" }, "主催者");
  store.set("events/e1/registrations/r1", { ...store.get("events/e1/registrations/r1"), tagCheckedAt: now() });
  await ops.updatePerson("e1", "r1", "rep", { choice: "unpaid" }, "主催者");
  assert.equal(card().points, 1); assert.ok(tap());
});

test("中止中の開催で取り消しがあっても、キャンセル待ちは繰り上げない", async () => {
  await reset({ "events/e1": ev(Date.now() + 5 * DAY, { capacity: 1, status: "cancelled" }), "events/e1/registrations/r1": reg("m1"), "events/e1/registrations/r2": reg("m2", { status: "waitlisted" }) });
  await registrations.changeRegistrationById("e1", "r1", "cancel", undefined, "m1");
  assert.equal(store.get("events/e1/registrations/r2").status, "waitlisted");
  assert.equal(globalThis.__sent.length, 0);
});

test("前日リマインド: 1台にも届かなければ失敗と数え、次の実行で送り直す", async () => {
  const now = Date.parse("2026-12-23T18:00:00+09:00");
  await reset({ "events/t": ev(Date.parse("2026-12-24T19:00:00+09:00")), "events/t/registrations/a": reg("m1") });
  globalThis.__fail = true;
  assert.deepEqual(await eventPush.sendDayBeforeReminders(now), { events: 1, sent: 0, failed: 1 });
  globalThis.__fail = false;
  assert.deepEqual(await eventPush.sendDayBeforeReminders(now + H), { events: 1, sent: 1, failed: 0 });
});

// ---- ③ クーポンの金額 ----
test("クーポン適用後の参加費は0円未満にならない", () => {
  assert.deepEqual(applyCoupon(500, { kind: "discount", yen: 100 }), { baseFeeYen: 500, discountYen: 100, feeYen: 400 });
  assert.deepEqual(applyCoupon(100, { kind: "discount", yen: 500 }), { baseFeeYen: 100, discountYen: 100, feeYen: 0 });
  assert.deepEqual(applyCoupon(500, { kind: "free" }), { baseFeeYen: 500, discountYen: 500, feeYen: 0 });
  assert.equal(applyCoupon(0, { kind: "discount", yen: 100 }).feeYen, 0);
  assert.equal(applyCoupon(500, { kind: "discount", yen: -100 }).feeYen, 500);
  assert.equal(applyCoupon(500, { kind: "discount", yen: NaN }).feeYen, 500);
  assert.equal(couponFeeText(500, 100), "参加費 500円 − クーポン 100円 = 400円");
});

// ---- ①④ 入口 ----
test("未ログインの申込はアカウントなしが主ボタン。ログイン中は従来どおり。申込画面の直接アクセスはゲスト申込へ", () => {
  const entry = read("src/components/ApplyEntry.tsx");
  assert.match(entry, /if \(loggedIn\) return <Link href=\{`\/events\/\$\{eventId\}\/apply`\}/);
  assert.ok(entry.indexOf("アカウントなしで申し込む") < entry.indexOf("会員で申し込む"));
  assert.match(read("src/app/events/[id]/apply/page.tsx"), /if \(!member\) redirect\(`\/g\/\$\{encodeURIComponent\(id\)\}`\)/);
  for (const f of ["src/components/CalendarView.tsx", "src/app/events/[id]/page.tsx"]) assert.match(read(f), /<ApplyEntry /);
});

test("はじめての方へ: メニューから開ける", async () => {
  const { visibleMenu } = await import("../src/lib/menu.ts");
  assert.equal(visibleMenu(false).find((i) => i.id === "guide")?.href, "/guide");
  const page = read("src/app/guide/page.tsx");
  for (const h of ["1人で参加する", "持ち物", "参加費の支払い", "当日の流れ", "キャンセル"]) assert.ok(page.includes(h), h);
});
