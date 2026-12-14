// 残した付与経路(受付精算・主催者の手動付与)、チケット表示、停止中の付け忘れQRを、実際の関数で確認する。
// Firestore はメモリ上の代用品(本番にも外部にも接続しない)。同時実行・索引・ルールは確認できないため、tests/firestore/ の代わりにはならない。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";

const FAKE = `export const db = () => globalThis.__fakeDb;`;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (specifier === "@/lib/firebase/admin") return { url: `data:text/javascript,${encodeURIComponent(FAKE)}`, shortCircuit: true };
    if (specifier.startsWith("@/")) return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    return next(specifier, context);
  },
});

const store = new Map();
const snap = (ref) => ({ id: ref.id, ref, exists: store.has(ref.path), data: () => (store.has(ref.path) ? { ...store.get(ref.path) } : undefined) });
const write = (ref, d, merge) => {
  const out = merge ? { ...store.get(ref.path) } : {};
  for (const [k, v] of Object.entries(d)) out[k] = typeof v?.operand === "number" ? (out[k] ?? 0) + v.operand : v; // FieldValue.increment
  store.set(ref.path, out);
};
const doc = (path) => ({ path, id: path.split("/").pop(), collection: (c) => col(`${path}/${c}`), get() { return Promise.resolve(snap(this)); } });
const col = (path, filters = []) => ({
  doc: (id) => doc(`${path}/${id}`),
  where: (f, op, v) => col(path, [...filters, [f, op, v]]),
  get: async () => ({ docs: [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/")).map((k) => snap(doc(k))).filter((s) => filters.every(([f, op, v]) => (op === "in" ? v.includes(s.data()[f]) : s.data()[f] === v))) }),
});
const tx = {
  get: (x) => x.get(),
  create: (ref, d) => { assert.ok(!store.has(ref.path), `already exists: ${ref.path}`); write(ref, d); },
  set: (ref, d, o) => write(ref, d, o?.merge),
  update: (ref, d) => { assert.ok(store.has(ref.path), `missing: ${ref.path}`); write(ref, d, true); },
};
globalThis.__fakeDb = { collection: (c) => col(c), runTransaction: (fn) => fn(tx), getAll: async (...refs) => refs.map(snap) };

const S = await import("@/lib/repo/stamps");
const A = await import("@/lib/repo/stampadmin");
const { qrToken, QR_STAMP_ENABLED } = await import("@/lib/domain/stamps");
const { formSecret } = await import("@/lib/repo/formtoken");

const NOW = Date.now(), H = 3600e3;
function seed({ card, reg = {} } = {}) {
  store.clear();
  store.set("events/e1", { title: "テスト", sport: "badminton", venue: "会場", startAt: new Date(NOW - H).toISOString(), endAt: new Date(NOW + H).toISOString(), feeYen: 500, capacity: 20, belongings: "", notes: "", status: "published" });
  store.set("members/m1", { nickname: "甲" });
  store.set("events/e1/registrations/r1", { memberId: "m1", status: "confirmed", feeYen: 500, partySize: 1, checkedIn: true, paidYen: 500, ...reg });
  if (card) store.set("stampCards/m1_badminton", { memberId: "m1", sport: "badminton", points: 0, ...card });
}
const card = () => store.get("stampCards/m1_badminton");

test("受付精算: 受付+支払いがそろうと1回だけ付き、via は reception(カード未作成は作ってON)", async () => {
  seed();
  assert.equal(await S.settleVisitStamp("e1", "r1", NOW), "awarded");
  assert.deepEqual([card().points, card().enabled, card().visits], [1, true, 1]);
  assert.equal(store.get("events/e1/stampTaps/m1").via, "reception");
  assert.equal(await S.settleVisitStamp("e1", "r1", NOW), "already");
  assert.equal(card().points, 1);
});

test("受付精算: 未受付・支払い不足は待ち、明示OFFは付かない。過去の via: tag の記録がある回には重ねて付かない", async () => {
  for (const reg of [{ checkedIn: false }, { paidYen: 499 }]) { seed({ reg }); assert.equal(await S.settleVisitStamp("e1", "r1", NOW), "waiting"); assert.equal(card(), undefined); }
  seed({ card: { enabled: false } });
  assert.equal(await S.settleVisitStamp("e1", "r1", NOW), "off");
  assert.equal(card().points, 0);
  seed({ card: { enabled: true, points: 1 } });
  store.set("events/e1/stampTaps/m1", { via: "tag" });
  assert.equal(await S.settleVisitStamp("e1", "r1", NOW), "already");
  assert.deepEqual([card().points, store.get("events/e1/stampTaps/m1").via], [1, "tag"]);
});

test("チケット: 受付で付いたら取得済みになり、申込の人数も反映する", async () => {
  seed({ reg: { partySize: 3, paidYen: 1500 } });
  const ticket = async () => (await S.getTickets("m1", NOW)).find((t) => t.sport === "badminton");
  assert.deepEqual([(await ticket()).tapped, (await ticket()).partySize], [false, 3]);
  assert.equal(await S.settleVisitStamp("e1", "r1", NOW), "awarded");
  const t = await ticket();
  assert.deepEqual([t.tapped, t.partySize, t.feeYen, t.tapPoints], [true, 3, 500, 1]);
});

test("主催者の手動付与: 理由が必須で監査記録が残り、同じ操作の再送は二重にならない", async () => {
  seed();
  const op = { memberId: "m1", sport: "badminton", count: 2, reason: "受付忘れ", note: "", opId: "op1", confirm: false, by: "admin" };
  assert.deepEqual(await A.adminAdjustPoints({ ...op, reason: "" }, NOW), { result: "invalid" });
  assert.equal(card(), undefined);
  assert.deepEqual(await A.adminAdjustPoints(op, NOW), { result: "ok", couponsIssued: 0 });
  assert.equal(card().points, 2);
  const led = store.get("stampLedger/op1");
  assert.deepEqual([led.kind, led.delta, led.reason, led.by], ["bonus", 2, "受付忘れ", "admin"]);
  assert.deepEqual(await A.adminAdjustPoints(op, NOW), { result: "duplicate" });
  assert.equal(card().points, 2);
});

test("付け忘れ用QRは停止中: 正しい署名でも何も書かず、管理画面用の署名も出さない", { skip: QR_STAMP_ENABLED }, async () => {
  seed({ card: { enabled: false } });
  const before = JSON.stringify([...store]);
  assert.deepEqual(await S.tapQr("m1", "e1", 2, qrToken(formSecret(), "e1", 2), NOW), { result: "retired" });
  assert.equal(JSON.stringify([...store]), before);
  assert.equal(S.adminQrTokens("e1"), null);
});

test("会場タグ: スタンプ側に付与の関数はなく、URLは受付(/checkin)への入口で、それ自体は何も書かない", () => {
  for (const name of ["tap", "tapBySport", "verifyTag", "currentTagToken", "bumpTagVersion", "adminStampTags"]) assert.equal(S[name], undefined, name);
  const route = readFileSync(new URL("../src/app/stamp/t/[sport]/[token]/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(route, /checkInMember|checkInGuest|settleVisitStamp|\.set\(|\.create\(/);
  assert.ok(route.includes("`/checkin?s=${sport}`") && route.includes('"/stamp?tap=retired"'));
  assert.equal(existsSync(new URL("../src/app/admin/(protected)/stamp/CopyButton.tsx", import.meta.url)), false);
});
