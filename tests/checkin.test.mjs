// タグかざし受付: 時間・イベントの選び方・区分(純粋関数)と、受付の実際の関数。
// Firestore はメモリ上の代用品(本番にも外部にも接続しない)。同時実行・索引・ルールは確認できない。
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createHmac } from "node:crypto";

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
let auto = 0;
const snap = (ref) => ({ id: ref.id, ref, exists: store.has(ref.path), data: () => (store.has(ref.path) ? { ...store.get(ref.path) } : undefined) });
const write = (ref, d, merge) => {
  const out = merge ? { ...store.get(ref.path) } : {};
  for (const [k, v] of Object.entries(d)) out[k] = typeof v?.operand === "number" ? (out[k] ?? 0) + v.operand : v;
  store.set(ref.path, out);
};
const doc = (path) => ({ path, id: path.split("/").pop(), collection: (c) => col(`${path}/${c}`), get() { return Promise.resolve(snap(this)); } });
const col = (path, filters = []) => ({
  doc: (id = `auto${++auto}`) => doc(`${path}/${id}`),
  where: (f, op, v) => col(path, [...filters, [f, op, v]]),
  get: async () => ({ docs: [...store.keys()].filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/")).map((k) => snap(doc(k))).filter((s) => filters.every(([f, op, v]) => (op === "in" ? v.includes(s.data()[f]) : s.data()[f] === v))) }),
});
const tx = {
  get: (x) => x.get(),
  create: (ref, d) => { assert.ok(!store.has(ref.path), `already exists: ${ref.path}`); write(ref, d); },
  set: (ref, d, o) => write(ref, d, o?.merge),
  update: (ref, d) => { assert.ok(store.has(ref.path), `missing: ${ref.path}`); write(ref, d, true); },
};
globalThis.__fakeDb = {
  collection: (c) => col(c), runTransaction: (fn) => fn(tx), getAll: async (...refs) => refs.map(snap),
  batch: () => ({ set: tx.set, commit: async () => {} }),
};

const D = await import("@/lib/domain/checkin");
const C = await import("@/lib/repo/checkin");
const S = await import("@/lib/repo/stamps");
const Q = await import("@/lib/repo/receptionqr");
const { toPublicParticipants } = await import("@/lib/domain/participants");
const { formSecret } = await import("@/lib/repo/formtoken");

const H = 3600e3, MIN = 60e3;
const at = (s) => new Date(s).getTime();
const NOW = at("2026-12-20T13:30:00+09:00");
const ev = (o = {}) => ({ title: "練習会", sport: "badminton", venue: "会場", startAt: "2026-12-20T13:00:00+09:00", endAt: "2026-12-20T15:00:00+09:00", feeYen: 500, capacity: 20, belongings: "", notes: "", status: "published", stampMultiplier: 1, ...o });
const seed = (events = { e1: ev() }) => {
  store.clear();
  for (const [id, e] of Object.entries(events)) store.set(`events/${id}`, e);
  store.set("members/m1", { nickname: "たろう" });
};
const regs = (e = "e1") => [...store].filter(([k]) => k.startsWith(`events/${e}/registrations/`)).map(([, v]) => v);
const card = (m = "m1") => store.get(`stampCards/${m}_badminton`);

test("受付時間: 開始2時間前〜終了1時間後。+09:00 と Z は同じ時刻として扱う", () => {
  for (const e of [ev(), ev({ startAt: "2026-12-20T04:00:00.000Z", endAt: "2026-12-20T06:00:00.000Z" })]) {
    const p = (s) => D.checkinPhase(e, at(s));
    assert.equal(p("2026-12-20T10:59:59+09:00"), null);
    assert.equal(p("2026-12-20T11:00:00+09:00"), "upcoming");
    assert.equal(p("2026-12-20T13:00:00+09:00"), "ongoing");
    assert.equal(p("2026-12-20T15:00:00+09:00"), "ongoing");
    assert.equal(p("2026-12-20T16:00:00+09:00"), "ended");
    assert.equal(p("2026-12-20T16:00:01+09:00"), null);
  }
});

test("イベントの選び方: 開催中 → これから → 終了直後。同じ中では本人の申込 → タグの競技 → 時刻が近い順", () => {
  const e = (id, s, en, sport = "badminton") => ({ id, sport, startAt: `2026-12-20T${s}:00+09:00`, endAt: `2026-12-20T${en}:00+09:00` });
  const list = [e("ended", "11:00", "13:00"), e("later", "15:00", "17:00"), e("soon", "14:00", "16:00"), e("now", "13:00", "15:00"), e("vb", "13:00", "15:00", "volleyball"), e("far", "18:00", "20:00")];
  const ids = (mine, sport) => D.rankForCheckin(list, NOW, new Set(mine), sport).map((x) => x.id);
  assert.deepEqual(ids([], "badminton"), ["now", "vb", "soon", "later", "ended"]);
  assert.equal(ids([], "volleyball")[0], "vb");
  assert.equal(ids(["vb"], "badminton")[0], "vb");
  assert.equal(ids(["later"], null)[0], "now", "申込があっても、開催中が優先");
});

test("区分の表示と、公開一覧の表示元", () => {
  assert.deepEqual(["web", "guest_web", "tag_guest", "tag"].map((s) => D.entryLabel(s)), ["事前申込(アプリ)", "Web申込", "ニックネームのみ", "当日参加(アプリ)"]);
  assert.equal(D.entryLabel("guest_web", true), "Web申込・アプリ連携済み");
  const p = toPublicParticipants([{ nickname: "甲", partySize: 1, status: "confirmed", createdAt: 1, source: "tag_guest" }, { nickname: "乙", partySize: 1, status: "confirmed", createdAt: 2, source: "tag" }]);
  assert.deepEqual(p.origins, ["web", "app"]);
});

test("会員(申込なし): 1回だけ当日参加になり、支払い前にスタンプが1個付く。再度かざしても増えず、支払い後の精算とも二重にならない", async () => {
  seed();
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "ok");
  assert.equal(await C.checkInMember("m1", "e1", null, NOW + MIN), "already");
  assert.equal(regs().length, 1);
  assert.deepEqual([regs()[0].source, regs()[0].checkedIn, regs()[0].checkInVia, regs()[0].paidYen], ["tag", true, "tag", 0]);
  assert.equal(card().points, 1);
  assert.equal(store.get("events/e1/stampTaps/m1").via, "checkin");
  store.get("events/e1/registrations/tag_m1").paidYen = 500;
  assert.equal(await S.settleVisitStamp("e1", "tag_m1", NOW + H), "already");
  assert.equal(card().points, 1);
});

test("事前申込の会員: その申込が受付済みになる(2件にしない)。先に受付精算で付いていれば、増えない", async () => {
  seed();
  store.set("events/e1/registrations/r1", { memberId: "m1", nickname: "たろう", status: "confirmed", partySize: 1, feeYen: 500, paidYen: 500, checkedIn: true, source: "web" });
  await S.settleVisitStamp("e1", "r1", NOW);
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "already");
  assert.deepEqual([regs().length, card().points], [1, 1]);
});

test("受付精算(タグ以外)は、これまでどおり支払い確認まで付かない", async () => {
  seed();
  store.set("events/e1/registrations/r1", { memberId: "m1", status: "confirmed", partySize: 1, feeYen: 500, paidYen: 0, checkedIn: true });
  assert.equal(await S.settleVisitStamp("e1", "r1", NOW), "waiting");
  assert.equal(card(), undefined);
});

test("0円の回・スタンプカードOFF: 参加は記録し、スタンプは付かない", async () => {
  seed({ e1: ev({ feeYen: 0 }) });
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "ok");
  assert.equal(card(), undefined);
  assert.equal((await C.checkinState({ id: "e1", ...ev({ feeYen: 0 }) }, { memberId: "m1" })).stamp, "free");
  seed();
  store.set("stampCards/m1_badminton", { memberId: "m1", sport: "badminton", points: 0, enabled: false });
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "ok");
  assert.equal(card().points, 0);
});

test("時間外・受付OFF・非公開は、何も記録しない", async () => {
  for (const [event, when, off] of [[ev(), at("2026-12-20T10:00:00+09:00")], [ev(), at("2026-12-20T16:01:00+09:00")], [ev({ status: "cancelled" }), NOW], [ev(), NOW, true]]) {
    seed({ e1: event });
    if (off) await C.setCheckinEnabled("e1", false, "admin");
    assert.equal(await C.checkInMember("m1", "e1", null, when), "closed");
    assert.equal(await C.checkInGuest("e1", "はなこ", "g".repeat(43), when), "closed");
    assert.deepEqual([regs().length, card()], [0, undefined]);
  }
});

test("受付OFFのイベントは、受付の対象に出ない。ONに戻すと出る(初期値はON)", async () => {
  seed();
  assert.equal((await C.checkinBoard(NOW)).open.length, 1);
  await C.setCheckinEnabled("e1", false, "admin");
  const b = await C.checkinBoard(NOW);
  assert.deepEqual([b.open.length, b.stopped], [0, true]);
  await C.setCheckinEnabled("e1", true, "admin");
  assert.equal((await C.checkinBoard(NOW)).open.length, 1);
});

test("ニックネームのみ: 同じ端末は1件。スタンプなし。同じ名前の別の端末は断る。取り消された端末は入り直せない", async () => {
  seed();
  const a = "a".repeat(43), b = "b".repeat(43);
  assert.equal(await C.checkInGuest("e1", "はなこ", a, NOW), "ok");
  assert.equal(await C.checkInGuest("e1", "はなこ", a, NOW), "already");
  assert.equal(await C.checkInGuest("e1", "ハナコ２", a, NOW), "already");
  assert.equal(await C.checkInGuest("e1", "はなこ", b, NOW), "samename");
  assert.deepEqual([regs().length, regs()[0].source, regs()[0].memberId], [1, "tag_guest", undefined]);
  assert.equal((await C.checkinState({ id: "e1", ...ev() }, { guestToken: a })).checkedIn, true);
  assert.equal((await C.checkinState({ id: "e1", ...ev() }, { guestToken: b })).checkedIn, false);
  regs(); store.get(`events/e1/registrations/${C.tagGuestRegId("e1", a)}`).status = "cancelled";
  assert.equal(await C.checkInGuest("e1", "はなこ", a, NOW), "removed");
});

test("ニックネームのみ → アプリ登録: 同じ記録が会員の参加に変わり、スタンプが付く。端末を借りた別の人の記録は取らない", async () => {
  const a = "a".repeat(43);
  seed();
  await C.checkInGuest("e1", "はなこ", a, NOW);
  assert.equal(await C.checkInMember("m1", "e1", a, NOW, { claim: true }), "ok");
  assert.deepEqual([regs().length, regs()[0].memberId, regs()[0].source, card().points], [1, "m1", "tag", 1]);
  seed();
  await C.checkInGuest("e1", "はなこ", a, NOW);
  assert.equal(await C.checkInMember("m1", "e1", a, NOW), "ok");
  assert.equal(regs().length, 2);
});

test("Web申込の人: ニックネームが同じ未受付の申込が、受付済みになる(2件にしない)。会員でかざすと連携してスタンプも付く", async () => {
  const web = () => store.set("events/e1/registrations/w1", { nickname: "たろう", status: "confirmed", partySize: 1, feeYen: 500, paidYen: 0, checkedIn: false, source: "guest_web", createdAt: 1 });
  seed(); web();
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "ok");
  assert.deepEqual([regs().length, regs()[0].memberId, regs()[0].source, regs()[0].checkedIn, card().points], [1, "m1", "guest_web", true, 1]);
  seed(); web();
  const a = "a".repeat(43);
  assert.equal(await C.checkInGuest("e1", "たろう", a, NOW), "ok");
  assert.equal((await C.checkinState({ id: "e1", ...ev() }, { guestToken: a })).checkedIn, true);
  assert.equal(await C.checkInGuest("e1", "たろう", a, NOW), "already");
  assert.equal(await C.checkInMember("m1", "e1", a, NOW), "ok"); // あとで登録しても、同じ申込のまま
  assert.deepEqual([regs().length, regs()[0].memberId], [1, "m1"]);
});

test("定員: 会員は承認待ちになり、承認すると「タグ受付」で参加してスタンプが付く。ニックネームのみは記録しない", async () => {
  seed({ e1: ev({ capacity: 1 }) });
  store.set("events/e1/registrations/x", { nickname: "先客", status: "confirmed", partySize: 1 });
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "full");
  assert.equal(await C.checkInGuest("e1", "はなこ", "a".repeat(43), NOW), "full");
  assert.equal(regs().length, 1);
  assert.equal(await Q.decideWalkin("e1", "m1", true, "admin", NOW), "ok");
  const r = store.get("events/e1/registrations/qr_m1");
  assert.deepEqual([r.source, r.checkInVia, card().points], ["tag", "tag", 1]);
});

test("主催者が取り消した会員は、かざし直しても参加にならない。会計確定後は新しい参加を作らない", async () => {
  seed();
  store.set("events/e1/registrations/r1", { memberId: "m1", status: "cancelled", cancelledBy: "admin", partySize: 1 });
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "removed");
  seed();
  store.set("accounting/e1", { closed: true });
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "accounting");
  assert.equal(regs().length, 0);
});

test("書き込み済みの会場タグ: 正しい署名だけを受付の入口にする(版・競技の違いは不可)", async () => {
  seed();
  const tok = (sport, v) => `${v}.${createHmac("sha256", formSecret()).update(`stamp-tag:v2:${sport}:${v}`).digest("base64url").slice(0, 32)}`;
  assert.equal(await C.verifyOldTag("badminton", tok("badminton", 1)), true);
  assert.equal(await C.verifyOldTag("volleyball", tok("badminton", 1)), false);
  store.set("stampTags/badminton", { version: 2 });
  assert.equal(await C.verifyOldTag("badminton", tok("badminton", 1)), false);
  assert.equal(await C.verifyOldTag("badminton", tok("badminton", 2)), true);
  assert.equal(await C.verifyOldTag("badminton", "x"), false);
});

test("かざした直後の付与に失敗しても、受付画面の再確認で、支払いを待たずに付く。主催者が先に受付した人も、かざせば対象", async () => {
  seed();
  store.set("events/e1/registrations/r1", { memberId: "m1", nickname: "たろう", status: "confirmed", partySize: 1, feeYen: 500, paidYen: 0, checkedIn: true, source: "web" });
  assert.equal(await S.settleEventStamps("e1", NOW), 0); // かざす前は、支払い待ち
  store.set("stampConfig/default", { lapRewards: "broken" }); // 付与だけが失敗する状態
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "already");
  assert.equal(card(), undefined);
  store.delete("stampConfig/default");
  assert.equal(await S.settleEventStamps("e1", NOW + 3 * H), 1);
  assert.equal(card().points, 1);
});

test("複数人のWeb予約は、ニックネームの一致だけでは受け付けない(主催者が受付する)", async () => {
  seed();
  store.set("events/e1/registrations/w1", { nickname: "たろう", members: ["友"], status: "confirmed", partySize: 2, feeYen: 500, checkedIn: false, source: "guest_web" });
  assert.equal(await C.checkInMember("m1", "e1", null, NOW), "reserved");
  assert.equal(await C.checkInGuest("e1", "たろう", "a".repeat(43), NOW), "reserved");
  assert.deepEqual([regs().length, regs()[0].checkedIn, regs()[0].memberId], [1, false, undefined]);
});

test("かざして受付したあとは、本人の操作では取り消せない", async () => {
  const R = await import("@/lib/repo/registrations");
  const start = Date.now() + H; // 開始1時間前(受付時間内・取り消しの締切前)
  seed({ e1: ev({ startAt: new Date(start).toISOString(), endAt: new Date(start + 2 * H).toISOString() }) });
  assert.equal(await C.checkInMember("m1", "e1", null), "ok");
  assert.equal(await R.changeRegistrationById("e1", "tag_m1", "cancel", undefined, "m1"), "invalid_state");
  assert.equal(regs()[0].status, "confirmed");
});
