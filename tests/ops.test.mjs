// 主催者の運営画面。実際の計算・読み書き・Server Action を、メモリ上の代用DBで動かす(本番にも外部にも接続しない。名前は架空)。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const mod = (code) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
const FAKES = {
  "server-only": "",
  "@/lib/firebase/admin": "export const db = () => globalThis.__db; export const adminAuth = () => null;",
  "@/lib/firebase/messaging": "export const sendToTokens = async (t) => t.map(() => ({ ok: true }));",
  "@/lib/auth/session": `
    export const requireAdmin = async () => globalThis.__admin;
    export const requireOwner = async () => { if (globalThis.__admin.role !== "owner") throw Object.assign(new Error("redirect"), { to: "/admin?denied=1" }); return globalThis.__admin; };`,
  "next/navigation": "export const redirect = (to) => { throw Object.assign(new Error('redirect'), { to }); }; export const notFound = () => { throw new Error('notFound'); };",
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
const { seedStore } = await import("../src/lib/preview/seed.ts");
const { isOpsPreview } = await import("../src/lib/preview/mode.ts");
const { amountDue } = await import("../src/lib/domain/reception.ts");
const { board, countsInTotals, defaultEventId, payMeansArrived, people, stampCardText, stampState, totalsAll } = await import("../src/lib/domain/ops.ts");
const ops = await import("../src/lib/repo/ops.ts");
const acc = await import("../src/lib/repo/accounting.ts");
const rec = await import("../src/lib/repo/reception.ts");
const { settleVisitStamp } = await import("../src/lib/repo/stamps.ts");
const actions = await import("../src/app/admin/(protected)/opsActions.ts");

let store;
const reset = () => { store = seedStore(); globalThis.__db = createMemDb(store); globalThis.__admin = { name: "テスト主催者", role: "owner", id: null }; };
const E = "pv-today";
const under = (prefix) => [...store].filter(([k]) => k.startsWith(prefix) && k.split("/").length === prefix.split("/").length).map(([, v]) => v);
const payments = (e = E) => under(`events/${e}/payments/`);
const live = (e = E) => payments(e).filter((p) => !p.voided).reduce((n, p) => n + p.amountYen, 0);
const regOf = (id, e = E) => store.get(`events/${e}/registrations/${id}`);
const get = async (name, e = E) => (await ops.loadBoard(e)).participants.find((p) => p.name === name);
const to = async (p) => { try { await p; } catch (e) { return e.to; } return null; };
const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

test("プレビューモードは、開発サーバー+フラグのときだけ有効(本番ビルド・Cloud Runでは無効)", () => {
  assert.equal(isOpsPreview({ NODE_ENV: "development", PLAYCE_OPS_PREVIEW: "1" }), true);
  assert.equal(isOpsPreview({ NODE_ENV: "production", PLAYCE_OPS_PREVIEW: "1" }), false);
  assert.equal(isOpsPreview({ PLAYCE_OPS_PREVIEW: "1" }), false);
  assert.equal(isOpsPreview({ NODE_ENV: "development" }), false);
  assert.equal(isOpsPreview({ NODE_ENV: "development", PLAYCE_OPS_PREVIEW: "1", K_SERVICE: "x" }), false);
});

test("参加費: 調整がなければ従来どおり 人数×料金、免除・個別額は1人ずつ反映", () => {
  assert.equal(amountDue({ partySize: 3, feeYen: 500 }), 1500);
  assert.equal(amountDue({ partySize: 3, feeYen: 500, members: ["a", "a"], ops: { rep: { host: true }, "c:1:a": { feeYen: 300 } } }), 800);
});

test("集計: アプリ・Web・同行者・手動が並び、支払い状況ごとの合計が入金記録と一致する", async () => {
  reset();
  const b = await ops.loadBoard(E);
  assert.deepEqual(b.participants.map((p) => p.kind), ["app", "app", "app", "app", "web", "companion", "manual"]);
  assert.deepEqual([b.count, b.cashYen, b.paypayYen, b.receivedYen, b.expenseYen, b.balanceYen, b.unpaidCount, b.unpaidYen], [7, 500, 500, 1000, 2400, -1400, 4, 2000]);
  assert.equal(b.receivedYen, live(), "入金済み=既存の入金記録の合計");
});

test("受付画面の入金(方法なし)は、人に割り当てて表示し、二重に数えない", () => {
  const regs = [{ id: "r", nickname: "甲", members: ["乙"], partySize: 2, status: "confirmed", feeYen: 500, paidYen: 500, source: "web", createdAt: 1, memberId: null }];
  const pays = [{ id: "p", at: 1, amountYen: 500, voided: false, allocations: [{ regId: "r", amountYen: 500 }] }];
  assert.deepEqual(people(regs, pays).map((p) => [p.status, p.remainingYen]), [["received", 0], ["unpaid", 500]]);
  const b = board(regs, pays, []);
  assert.deepEqual([b.receivedYen, b.otherYen, b.cashYen, b.unpaidYen], [500, 500, 0, 500]);
});

test("支払い状況: 二重送信でも入金は1件。現金→PayPay→未払いで取消が残る", async () => {
  reset();
  const p = await get("テスト参加者D");
  const set = (choice) => ops.updatePerson(E, p.regId, p.key, { choice }, "t");
  assert.deepEqual(await Promise.all([set("cash"), set("cash")]), ["ok", "ok"]);
  assert.equal(live(), 1500); assert.equal(regOf(p.regId).paidYen, 500);
  await set("paypay");
  assert.equal(live(), 1500); assert.equal((await get(p.name)).status, "paypay");
  await set("unpaid");
  assert.equal(live(), 1000); assert.equal(regOf(p.regId).paidYen, 0);
  assert.equal(payments().filter((x) => x.voided).length, 2, "記録は消さず取消にする");
});

test("受付画面の入金がある人は、運営画面から未払い・免除にできず、二重に受け取れない", async () => {
  reset();
  assert.equal(await rec.recordPayment(E, "k1", [{ regId: "r4", amountYen: 500 }], "受付"), "ok");
  const p = await get("テスト参加者D");
  assert.equal(p.status, "received");
  for (const choice of ["unpaid", "exempt", "cash"]) assert.equal(await ops.updatePerson(E, "r4", "rep", { choice }, "t"), "reception_paid");
  assert.equal(await rec.recordPayment(E, "k2", [{ regId: "r4", amountYen: 500 }], "受付"), "invalid", "受付側も超過を拒否");
  assert.equal(live(), 1500);
});

test("運営画面で受け取った人は、受付画面でも支払い済み(超過を拒否)", async () => {
  reset();
  await ops.updatePerson(E, "r4", "rep", { choice: "cash" }, "t");
  assert.equal(await rec.recordPayment(E, "k3", [{ regId: "r4", amountYen: 500 }], "受付"), "invalid");
});

test("同行者は1人ずつ。免除と主催者は請求から外れ、受付の請求額にも反映される", async () => {
  reset();
  const c = await get("テスト同行者F");
  await ops.updatePerson(E, "r5", c.key, { choice: "exempt" }, "t");
  assert.equal(amountDue(regOf("r5")), 500);
  await ops.updatePerson(E, "r5", "rep", { host: true }, "t");
  assert.equal(amountDue(regOf("r5")), 0);
  assert.equal(await ops.updatePerson(E, "r2", "rep", { host: true }, "t"), "paid", "入金済みの人は、先に未払いに戻す");
  assert.equal(regOf("r2").ops, undefined);
});

test("特別枠は印だけ。参加費は変わらない", async () => {
  reset();
  await ops.updatePerson(E, "r4", "rep", { special: true }, "t");
  const p = await get("テスト参加者D");
  assert.deepEqual([p.special, p.feeYen, p.status], [true, 500, "unpaid"]);
});

test("名前の編集: 申込者のニックネームは変えない。手動追加分は変える", async () => {
  reset();
  await ops.updatePerson(E, "r4", "rep", { name: "表示名X" }, "t");
  assert.equal(regOf("r4").nickname, "テスト参加者D"); assert.ok(await get("表示名X"));
  await ops.updatePerson(E, "r6", "rep", { name: "表示名Y" }, "t");
  assert.equal(regOf("r6").nickname, "表示名Y");
});

test("手動追加: 同じ送信は1件、公開一覧に出さない。入金があると削除できず、戻せば削除(取消)", async () => {
  reset();
  const input = { name: "手動H", feeYen: 700, host: false, special: false, choice: "cash" };
  await ops.addManual(E, "abc", input, "t"); await ops.addManual(E, "abc", input, "t");
  const r = regOf("ops_abc");
  assert.deepEqual([r.source, r.publicHidden, r.paidYen, live()], ["ops", true, 700, 1700]);
  assert.equal(await ops.deleteManual(E, "ops_abc", "t"), "paid");
  await ops.updatePerson(E, "ops_abc", "rep", { choice: "unpaid" }, "t");
  assert.equal(await ops.deleteManual(E, "ops_abc", "t"), "ok");
  assert.equal(regOf("ops_abc").status, "cancelled"); assert.equal(await get("手動H"), undefined);
});

test("申込者の削除は一覧からの除外だけ(申込は取り消さない)。入金がある人は除外できない", async () => {
  reset();
  assert.equal(await ops.deleteManual(E, "r4", "t"), "not_manual");
  assert.equal(await ops.updatePerson(E, "r4", "rep", { excluded: true }, "t"), "ok");
  const b = await ops.loadBoard(E);
  assert.deepEqual([b.count, b.excluded.length, regOf("r4").status], [6, 1, "confirmed"]);
  assert.equal(await ops.updatePerson(E, "r2", "rep", { excluded: true }, "t"), "paid");
  await ops.updatePerson(E, "r4", "rep", { excluded: false }, "t");
  assert.equal((await ops.loadBoard(E)).count, 7);
});

test("会計確定後は、お金も経費も変更できない", async () => {
  reset();
  store.set(`accounting/${E}`, { closed: true });
  assert.equal(await ops.updatePerson(E, "r4", "rep", { choice: "cash" }, "t"), "closed");
  assert.equal(await ops.updatePerson(E, "r4", "rep", { host: true }, "t"), "closed");
  assert.equal(await ops.addManual(E, "z", { name: "乙", feeYen: 1, host: false, special: false, choice: "unpaid" }, "t"), "closed");
  assert.equal(await acc.addExpense(E, "k", { category: "その他", description: "x", amountYen: 1 }, "t"), "closed");
  const [id] = [...store.keys()].filter((k) => k.startsWith(`events/${E}/expenses/`)).map((k) => k.split("/").pop());
  assert.equal(await acc.editExpense(E, id, { description: "y", amountYen: 2 }, "t"), "closed");
});

test("経費: 修正は取消+新規、削除は取消。合計は二重にならない", async () => {
  reset();
  const [x] = (await ops.loadBoard(E)).expenses;
  assert.equal(await acc.editExpense(E, x.id, { description: "体育館代", amountYen: 3000 }, "t"), "ok");
  assert.equal(await acc.editExpense(E, x.id, { description: "体育館代", amountYen: 3000 }, "t"), "invalid", "再送");
  let b = await ops.loadBoard(E);
  assert.equal(b.expenseYen, 3000);
  await acc.voidExpense(E, b.expenses[0].id, "削除", "t");
  b = await ops.loadBoard(E);
  assert.equal(b.expenseYen, 0); assert.equal(under(`events/${E}/expenses/`).length, 2);
});

test("スタンプ: 付与は1回だけ。受付の自動付与とも二重にならない。アプリ未登録・同行者は対象外", async () => {
  reset();
  assert.equal(await ops.grantEventStamp(E, "r4", "t"), "ok");
  assert.equal(await ops.grantEventStamp(E, "r4", "t"), "duplicate");
  assert.equal(store.get("stampCards/pm3_badminton").points, 1);
  Object.assign(regOf("r4"), { checkedIn: true, paidYen: 500 });
  assert.equal(await settleVisitStamp(E, "r4"), "already");
  assert.equal(await ops.grantEventStamp(E, "r2", "t"), "duplicate", "すでに付与済み");
  assert.equal(await ops.grantEventStamp(E, "r6", "t"), "invalid");
  assert.equal(stampState({ index: 1, memberId: null, kind: "companion" }, "badminton", false).can, false);
  assert.equal(stampState({ index: 0, memberId: null, kind: "web" }, "badminton", false).can, false);
  assert.equal(stampState({ index: 0, memberId: "m", kind: "app" }, "other", false).can, false);
});

test("権限: お金に関係しない操作だけの人は、支払い・経費・除外・スタンプを実行できない", async () => {
  reset();
  globalThis.__admin = { name: "担当", role: "staff", id: null };
  const before = JSON.stringify([...store]);
  const calls = [
    actions.moneyAction(E, "r4", "rep", form({ choice: "cash" })), actions.excludeAction(E, "r4", "rep", true), actions.stampAction(E, "r4"),
    actions.addCostAction(E, form({ key: "a", description: "x", amount: "1" })), actions.editCostAction(E, "ex1", form({ description: "x", amount: "1" })), actions.deleteCostAction(E, "ex1"),
  ];
  for (const c of calls) assert.equal(await to(c), "/admin?denied=1");
  assert.equal(JSON.stringify([...store]), before, "何も書き換わらない");
});

test("権限: 追加・編集でお金の項目を直接送っても無視される", async () => {
  reset();
  globalThis.__admin = { name: "担当", role: "staff", id: null };
  await to(actions.addPersonAction(E, form({ key: "s1", name: "追加I", feeYen: "0", host: "on", choice: "cash" })));
  const r = regOf("ops_s1");
  assert.deepEqual([r.feeYen, r.paidYen, r.ops.rep], [500, 0, {}]);
  await to(actions.editPersonAction(E, "r4", "rep", form({ was_name: "テスト参加者D", name: "別名", was_feeYen: "500", feeYen: "0", was_choice: "unpaid", choice: "cash", was_host: "", host: "on" })));
  assert.deepEqual(regOf("r4").ops.rep, { name: "別名" });
  assert.equal(live(), 1000);
});

test("全開催の集計と開催の初期選択", async () => {
  reset();
  const { listAllEvents } = await import("../src/lib/repo/adminEvents.ts");
  const rows = await ops.loadTotals(await listAllEvents());
  assert.equal(rows.length, 3, "先の予定(お金の記録なし)は含めない");
  const t = totalsAll(rows);
  assert.deepEqual([t.events, t.count, t.receivedYen, t.expenseYen, t.balanceYen, t.unpaidYen], [3, 22, 8200, 9000, -800, 3200]);
  assert.equal(countsInTotals({ status: "cancelled", startDay: "2000-01-01" }, "2001-01-01", false), false);
  assert.equal(countsInTotals({ status: "cancelled", startDay: "2000-01-01" }, "2001-01-01", true), true);
  const list = [{ id: "a", day: "2030-01-01", status: "published" }, { id: "b", day: "2030-01-05", status: "published" }, { id: "c", day: "2030-01-09", status: "published" }];
  assert.equal(defaultEventId(list, "2030-01-05"), "b");
  assert.equal(defaultEventId(list, "2030-01-07"), "b");
  assert.equal(defaultEventId(list, "2029-01-01"), "a");
  assert.equal(defaultEventId([], "2029-01-01"), null);
});

test("古い編集画面の保存で、別の端末の入金を打ち消さない(変えた項目だけ反映)", async () => {
  reset();
  await ops.updatePerson(E, "r4", "rep", { choice: "cash" }, "t"); // 別の端末
  await to(actions.editPersonAction(E, "r4", "rep", form({ was_name: "テスト参加者D", name: "別名", was_feeYen: "500", feeYen: "500", was_choice: "unpaid", choice: "unpaid", was_host: "", was_special: "" })));
  assert.equal(live(), 1500);
  assert.deepEqual(regOf("r4").ops.rep, { name: "別名" });
});

test("個別の参加費を付けた人にもクーポンが効く。受付の料金変更も効く", async () => {
  reset();
  const { redeemCoupon } = await import("../src/lib/repo/stampadmin.ts");
  await ops.updatePerson(E, "r4", "rep", { feeYen: 400 }, "t");
  store.set("coupons/cp1", { memberId: "pm3", sport: "badminton", kind: "discount", yen: 100, status: "active", issuedAt: 0 });
  assert.equal(await redeemCoupon(E, "r4", "cp1", "t"), "ok");
  assert.equal(amountDue(regOf("r4")), 300);
  assert.equal(await rec.setFeeOverride(E, "r4", 200, "理由", "t"), "ok");
  assert.equal(amountDue(regOf("r4")), 200);
});

test("除外した人は、受付画面の請求からも外れる", async () => {
  reset();
  const c = await get("テスト同行者F");
  await ops.updatePerson(E, "r5", c.key, { excluded: true }, "t");
  assert.equal(amountDue(regOf("r5")), 500);
  await ops.updatePerson(E, "r5", c.key, { excluded: false }, "t");
  assert.equal(amountDue(regOf("r5")), 1000);
});

test("お金が変わらない操作(名前の修正)では、自動スタンプを確定しない", async () => {
  reset();
  Object.assign(regOf("r4"), { checkedIn: true, paidYen: 500 });
  await ops.updatePerson(E, "r4", "rep", { name: "別名" }, "担当");
  assert.equal(store.get(`events/${E}/stampTaps/pm3`), undefined);
});

test("受付で料金を下げて1人分が余っても、運営画面と受付の残額が合う", () => {
  const regs = [{ id: "r", nickname: "甲", members: ["乙"], partySize: 2, status: "confirmed", feeYen: 1000, paidYen: 1500, source: "web", createdAt: 1, memberId: null }];
  const pays = [{ id: "p", at: 1, amountYen: 1500, voided: false, method: "cash", allocations: [{ regId: "r", amountYen: 1500, person: "rep" }] }];
  assert.equal(board(regs, pays, []).unpaidYen, 500);
});

// ---- 2026-12-22: 運営画面の支払いだけでは、受付チェックがなくスタンプが付かなかった ----
const HOUR = 3600e3;
const jstAt = (ms) => `${new Date(ms + 9 * HOUR).toISOString().slice(0, 19)}+09:00`;
const at = (offsetMs) => Object.assign(store.get(`events/${E}`), { startAt: jstAt(Date.now() + offsetMs), endAt: jstAt(Date.now() + offsetMs + 2 * HOUR) });
const tapOf = (m) => store.get(`events/${E}/stampTaps/${m}`);
const cardPoints = (m) => store.get(`stampCards/${m}_badminton`)?.points ?? 0;

test("支払い=来場とみなす時間: 開始2時間前〜終了6時間後だけ", () => {
  const e = { startAt: "2026-12-22T19:00:00+09:00", endAt: "2026-12-22T21:00:00+09:00" }, t = (s) => Date.parse(`2026-12-${s}+09:00`);
  assert.equal(payMeansArrived(e, t("22T16:59:00")), false);
  assert.equal(payMeansArrived(e, t("22T17:00:00")), true);
  assert.equal(payMeansArrived(e, t("23T03:00:00")), true);
  assert.equal(payMeansArrived(e, t("23T03:01:00")), false);
  assert.equal(payMeansArrived({ startAt: "x", endAt: "y" }, t("22T19:00:00")), false);
});

test("開催時間内に運営画面で支払いを受けると、受付済みになりスタンプが自動で1回だけ付く", async () => {
  reset(); at(-HOUR);
  const p = await get("テスト参加者D");
  assert.equal(tapOf("pm3"), undefined);
  assert.equal(await ops.updatePerson(E, p.regId, p.key, { choice: "cash" }, "主催者"), "ok");
  assert.equal(regOf("r4").checkedIn, true);
  assert.equal(regOf("r4").checkInVia, "ops");
  assert.equal(tapOf("pm3").via, "reception");
  assert.equal(cardPoints("pm3"), 1);
  // 未払いに戻して、もう一度支払いにしても、2回は付かない
  await ops.updatePerson(E, p.regId, p.key, { choice: "unpaid" }, "主催者");
  await ops.updatePerson(E, p.regId, p.key, { choice: "paypay" }, "主催者");
  assert.equal(cardPoints("pm3"), 1);
});

test("開催時間の外の支払いでは、受付にもスタンプにもならない。免除だけでも受付にしない", async () => {
  for (const offset of [5 * HOUR, -30 * HOUR]) {
    reset(); at(offset);
    const p = await get("テスト参加者D");
    assert.equal(await ops.updatePerson(E, p.regId, p.key, { choice: "cash" }, "主催者"), "ok");
    assert.equal(regOf("r4").checkedIn, false);
    assert.equal(tapOf("pm3"), undefined);
  }
  reset(); at(-HOUR);
  const p = await get("テスト参加者D");
  await ops.updatePerson(E, p.regId, p.key, { choice: "exempt" }, "主催者");
  assert.equal(regOf("r4").checkedIn, false);
  assert.equal(tapOf("pm3"), undefined);
});

test("付与済みの人には、本人のカードのいまの状態を添える(5ポイント到達・OFF・記録なしが分かる)", async () => {
  reset();
  assert.deepEqual((await ops.loadBoard(E)).stampCards.pm1, { at: tapOf("pm1").at, lap: 1, points: 1, enabled: true, exists: true });
  Object.assign(store.get("stampCards/pm1_badminton"), { lap: 2, points: 0, enabled: false });
  const c = (await ops.loadBoard(E)).stampCards.pm1;
  assert.match(stampCardText(c), /2周目 0\/5\(5ポイント到達で次の周へ\)・カードOFF/);
  store.delete("stampCards/pm1_badminton");
  assert.match(stampCardText((await ops.loadBoard(E)).stampCards.pm1), /カードの記録がありません/);
});

test("参加者のスタンプ画面は、開いたままでも最新を取り直す", async () => {
  const { readFile } = await import("node:fs/promises");
  for (const f of ["../src/app/stamp/page.tsx", "../src/app/stamp/points/page.tsx"]) assert.match(await readFile(new URL(f, import.meta.url), "utf8"), /<AutoRefresh seconds=\{30\} \/>/);
});

test("事前に入金済みの人の支払い方法を訂正しただけでは、受付にもスタンプにもならない", async () => {
  reset(); at(5 * HOUR);
  const p = await get("テスト参加者D");
  await ops.updatePerson(E, p.regId, p.key, { choice: "cash" }, "主催者"); // 事前の入金
  at(-HOUR);
  assert.equal(await ops.updatePerson(E, p.regId, p.key, { choice: "paypay" }, "主催者"), "ok");
  assert.equal(regOf("r4").checkedIn, false);
  assert.equal(tapOf("pm3"), undefined);
});
