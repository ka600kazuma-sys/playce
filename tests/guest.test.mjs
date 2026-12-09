// ゲストWeb予約(第1段階)の判定ロジック。Firestore には接続しない。
// トランザクションの競合再試行は、Firestore と同じ「読んだ後に他が書き込んだらやり直す」方式の小さな模擬(SimStore)で確認する。
import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  deriveGuestToken, guestRegId, guestIdemHash, isIdemKeyShape, isGuestTokenShape, guestNicknameSchema, planGuestReservation, guestAvailability,
  newReservationNo, normalizeReservationNo, guestCompanionsSchema, MAX_GUEST_COMPANIONS, canLinkGuest, sourceLabel, UNLINKED, GUEST_SOURCE,
} from "../src/lib/domain/guest.ts";
import { rebalance, isTokenShape, newToken } from "../src/lib/domain/registration.ts";
import { matches } from "../src/lib/domain/reception.ts";

const H = 3600e3;
const NOW = new Date("2026-12-10T00:00:00Z");
const ev = (o = {}) => ({ title: "t", sport: "badminton", venue: "v", startAt: new Date(NOW.getTime() + 48 * H).toISOString(), endAt: new Date(NOW.getTime() + 50 * H).toISOString(), feeYen: 500, capacity: 2, belongings: "", notes: "", status: "published", stampMultiplier: 1, ...o });
const SECRET = "test-secret";
const key = (n) => `k${String(n).padStart(21, "0")}`;

// Firestore の楽観的同時実行を模擬する。reserve は repo/guest.ts の reserveGuest と同じ手順(読む→判定→作成)。
class SimStore {
  constructor(event) { this.event = event; this.docs = new Map(); this.version = 0; this.retries = 0; }
  async reserve(eventId, nickname, k, now = NOW, rand, members = []) {
    const token = deriveGuestToken(SECRET, eventId, k), regId = guestRegId(token), idemHash = guestIdemHash(eventId, k);
    for (;;) {
      const v = this.version;
      const rows = [...this.docs].map(([id, d]) => ({ id, status: d.status, partySize: d.partySize, reservationNo: d.reservationNo, idemHash: d.idemHash, nickname: d.nickname, members: d.members }));
      const plan = planGuestReservation({ event: this.event, rows, regId, idemHash, nickname, members, now, rand });
      await new Promise((r) => setImmediate(r)); // 他の予約と交互に動かす
      if (plan.kind === "existing") return { ok: true, token, replay: true, reservationNo: this.docs.get(regId).reservationNo };
      if (plan.kind !== "create") return { ok: false, code: plan.kind };
      if (this.version !== v) { this.retries++; continue; } // 読んだ後に変更された → やり直し
      if (this.docs.has(regId)) throw new Error("create: already exists");
      this.docs.set(regId, { nickname, members, partySize: 1 + members.length, status: "confirmed", source: GUEST_SOURCE, reservationNo: plan.reservationNo, idemHash, link: UNLINKED, createdAt: this.version, offerExpiresAt: null });
      this.version++;
      return { ok: true, token, replay: false, reservationNo: plan.reservationNo };
    }
  }
  cancel(token) {
    const d = this.docs.get(guestRegId(token));
    if (!d) return "not_found";
    if (d.status === "cancelled") return "already_cancelled";
    d.status = "cancelled"; d.cancelledAt = 1; this.version++;
    return "ok";
  }
  active() { return [...this.docs.values()].filter((d) => d.status === "confirmed").reduce((n, d) => n + d.partySize, 0); }
}

test("1. 同じ冪等キーの重複送信(連打・同時・再送)は予約1件にまとまり、同じリンクを返す", async () => {
  const s = new SimStore(ev({ capacity: 10 }));
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => s.reserve("e1", "たろう", key(1))));
  assert.equal(s.docs.size, 1);
  assert.equal(rs.filter((r) => !r.replay).length, 1);
  assert.equal(new Set(rs.map((r) => r.token)).size, 1);
  const again = await s.reserve("e1", "たろう", key(1)); // 通信リトライ
  assert.equal(again.replay, true); assert.equal(again.token, rs[0].token); assert.equal(s.docs.size, 1);
});
test("1b. 同じキーで別のニックネーム・別イベントは、上書きも流用もしない", async () => {
  const s = new SimStore(ev({ capacity: 10 }));
  await s.reserve("e1", "たろう", key(1));
  assert.equal((await s.reserve("e1", "はなこ", key(1))).code, "idem_conflict");
  assert.equal(s.docs.size, 1);
  assert.notEqual(deriveGuestToken(SECRET, "e1", key(1)), deriveGuestToken(SECRET, "e2", key(1)));
  assert.notEqual(deriveGuestToken("other", "e1", key(1)), deriveGuestToken(SECRET, "e1", key(1)));
});
test("1c. 締切後でも、取れていた予約の再送は同じ結果(予約済み)を返す", async () => {
  const s = new SimStore(ev());
  await s.reserve("e1", "たろう", key(1));
  const late = new Date(NOW.getTime() + 49 * H);
  assert.equal((await s.reserve("e1", "たろう", key(1), late)).replay, true);
  assert.equal((await s.reserve("e1", "はなこ", key(2), late)).code, "closed");
});

test("2. 最後の1枠への同時申込で定員を超えない(競合は再試行され、負けた側は満員になる)", async () => {
  const s = new SimStore(ev({ capacity: 3 }));
  await s.reserve("e1", "a", key(1)); await s.reserve("e1", "b", key(2));
  const rs = await Promise.all([10, 11, 12, 13, 14, 15].map((n) => s.reserve("e1", `n${n}`, key(n))));
  assert.equal(rs.filter((r) => r.ok).length, 1);
  assert.equal(rs.filter((r) => !r.ok && r.code === "full").length, 5);
  assert.equal(s.active(), 3);
  assert.ok(s.retries > 0, "競合の再試行が起きている");
});

test("3. トークンで確認でき、キャンセルで枠が空き、同じイベントへ再予約できる", async () => {
  const s = new SimStore(ev({ capacity: 1 }));
  const a = await s.reserve("e1", "たろう", key(1));
  assert.equal((await s.reserve("e1", "はなこ", key(2))).code, "full");
  assert.equal(s.cancel(a.token), "ok");
  assert.equal(s.cancel(a.token), "already_cancelled"); // 再度開いてもキャンセル済み
  assert.equal(s.active(), 0);
  const b = await s.reserve("e1", "たろう", key(3)); // 新しいキー=新しい予約
  assert.equal(b.ok, true); assert.notEqual(b.token, a.token);
  assert.equal(s.docs.get(guestRegId(a.token)).status, "cancelled"); // 履歴は消さない
});
test("3b. キャンセル済みの予約は、同じキーの再送で復活せず、成功(ok:true)でもなく already_cancelled を返す", async () => {
  const s = new SimStore(ev({ capacity: 1 }));
  const a = await s.reserve("e1", "たろう", key(1)); s.cancel(a.token);
  const again = await s.reserve("e1", "たろう", key(1));
  assert.deepEqual([again.ok, again.code], [false, "already_cancelled"]);
  assert.equal(s.docs.get(guestRegId(a.token)).status, "cancelled"); assert.equal(s.active(), 0);
  // 新しい冪等キー(クライアントが sessionStorage を消した後)なら、同じイベントへ再予約できる
  const fresh = await s.reserve("e1", "たろう", key(2));
  assert.equal(fresh.ok, true); assert.notEqual(fresh.token, a.token); assert.equal(s.active(), 1);
});
test("3b2. 失効(expired)の予約の再送は成功として返さない。ニックネーム不一致は idem_conflict が優先", () => {
  const base = { event: ev(), regId: "r", idemHash: "h", now: NOW };
  const row = (status, nickname = "a") => [{ id: "r", status, partySize: 1, idemHash: "h", nickname }];
  assert.equal(planGuestReservation({ ...base, nickname: "a", rows: row("expired") }).kind, "closed");
  assert.equal(planGuestReservation({ ...base, nickname: "a", rows: row("offered") }).kind, "existing");
  assert.equal(planGuestReservation({ ...base, nickname: "a", rows: row("confirmed") }).kind, "existing");
  assert.equal(planGuestReservation({ ...base, nickname: "b", rows: row("cancelled") }).kind, "idem_conflict");
});
test("3c. キャンセルで空いた枠は、既存の規則でキャンセル待ちに繰り上がる", () => {
  const rows = [{ id: "g", status: "cancelled", partySize: 1, createdAt: 1, offerExpiresAt: null }, { id: "w", status: "waitlisted", partySize: 1, createdAt: 2, offerExpiresAt: null }];
  assert.equal(rebalance(1, rows, new Date(NOW.getTime() + 48 * H), NOW).get("w").status, "offered");
});

test("4. 無効・改ざん・別イベントのトークンでは、予約IDが一致せず何も見えない", async () => {
  const s = new SimStore(ev({ capacity: 5 }));
  const a = await s.reserve("e1", "たろう", key(1));
  const tampered = a.token.slice(0, -1) + (a.token.endsWith("A") ? "B" : "A");
  for (const t of [tampered, "x".repeat(43), "short", "", a.token + "x"]) {
    if (isGuestTokenShape(t)) assert.equal(s.docs.has(guestRegId(t)), false); else assert.equal(isGuestTokenShape(t), false);
    assert.equal(s.cancel(t), "not_found");
  }
  assert.equal(s.docs.get(guestRegId(a.token)).status, "confirmed");
  assert.notEqual(guestRegId(a.token), guestRegId(tampered));
});
test("4b. アプリ会員の管理URLトークンと、ゲストのトークンは別の予約IDになる(相互に開けない)", () => {
  const app = newToken(); // 既存方式: 予約ID = sha256(token)
  assert.notEqual(guestRegId(app.token), app.hash);
  assert.notEqual(guestRegId(deriveGuestToken(SECRET, "e1", key(1))), guestRegId(app.token));
  assert.equal(isTokenShape(deriveGuestToken(SECRET, "e1", key(1))), true);
});

test("5. 満員時は予約が作られない(ok:false, code:full)。待ちの人がいる間も満員扱い", async () => {
  const s = new SimStore(ev({ capacity: 1 }));
  await s.reserve("e1", "a", key(1));
  const r = await s.reserve("e1", "b", key(2));
  assert.deepEqual([r.ok, r.code, s.docs.size], [false, "full", 1]);
  const waiting = [{ id: "w", status: "waitlisted", partySize: 1 }];
  assert.equal(guestAvailability(ev({ capacity: 5 }), waiting, NOW), "full");
});
test("6. 締切後・非公開・中止は予約が作られない", async () => {
  const past = ev({ startAt: new Date(NOW.getTime() - H).toISOString(), endAt: new Date(NOW.getTime() + H).toISOString() });
  const r1 = await new SimStore(past).reserve("e1", "a", key(1));
  assert.deepEqual([r1.ok, r1.code], [false, "closed"]);
  for (const [status, code] of [["cancelled", "closed"], ["postponed", "closed"], ["draft", "not_found"], ["hidden", "not_found"]]) {
    const s = new SimStore(ev({ status })); const r = await s.reserve("e1", "a", key(1));
    assert.deepEqual([r.ok, r.code, s.docs.size], [false, code, 0], status);
  }
  assert.equal((await new SimStore(null).reserve("e1", "a", key(1))).code, "not_found");
});
test("7. 同名ニックネーム2人は別予約・別トークン・別予約番号", async () => {
  const s = new SimStore(ev({ capacity: 10 }));
  const a = await s.reserve("e1", "たろう", key(1)), b = await s.reserve("e1", "たろう", key(2));
  assert.equal(s.docs.size, 2); assert.notEqual(a.token, b.token); assert.notEqual(a.reservationNo, b.reservationNo);
});
test("7b. 予約番号は W-XXXX 形式・イベント内で重複せず、衝突時は引き直す", () => {
  assert.match(newReservationNo(new Set()), /^W-[2-9A-HJ-NP-Z]{4}$/);
  let i = 0; const seq = [0, 0, 0, 0, 1, 1, 1, 1];
  assert.equal(newReservationNo(new Set(["W-2222"]), () => seq[i++]), "W-3333");
  assert.throws(() => newReservationNo(new Set(), () => 0).length && newReservationNo(new Set(["W-2222"]), () => 0));
  assert.equal(normalizeReservationNo("w k7m4"), "W-K7M4"); assert.equal(normalizeReservationNo("K7M4"), "");
  assert.equal(matches("wk7m4", ["たろう", "W-K7M4", "WK7M4"]), true); // 受付の検索で、ハイフンなしでも照合できる
});
test("8. 管理一覧用の表示で Web申込・未連携 / アプリ連携済み を判別できる", () => {
  assert.equal(sourceLabel(GUEST_SOURCE, UNLINKED), "Web申込・未連携");
  assert.equal(sourceLabel(GUEST_SOURCE, { state: "linked", memberId: "m1", linkedAt: 1 }), "Web申込・アプリ連携済み");
  assert.equal(sourceLabel("web", undefined), null);
});

test("入力検証: 空・長すぎ・制御文字を拒否、前後の空白は除去", () => {
  assert.equal(guestNicknameSchema.safeParse("  たろう ").data, "たろう");
  for (const bad of ["", "   ", "a".repeat(31), "a\u0000b", "a\nb", "a\u202ab", "a\u200bb", "a\u2028b", 5, null]) assert.equal(guestNicknameSchema.safeParse(bad).success, false, JSON.stringify(bad));
  assert.equal(isIdemKeyShape("short"), false); assert.equal(isIdemKeyShape(key(1)), true); assert.equal(isIdemKeyShape("a/b".padEnd(30, "x")), false);
});
test("Phase2: 連携済みの予約は別アカウントへ付け替えられない", () => {
  assert.equal(canLinkGuest(UNLINKED, "m1"), "ok");
  assert.equal(canLinkGuest({ state: "linked", memberId: "m1", linkedAt: 1 }, "m2"), "already_linked");
  assert.equal(canLinkGuest({ state: "linked", memberId: "m1", linkedAt: 1 }, "m1"), "same_member");
});

test("決定: ゲスト予約の作成ドキュメントに publicHidden を設定しない(参加者一覧にニックネームで表示)", () => {
  const src = readFileSync(new URL("../src/lib/repo/guest.ts", import.meta.url), "utf8");
  assert.ok(!/publicHidden\s*:/.test(src));
});

test("満員ページ: Instagram DM 相談リンクは満員(av===\"full\")のブロックにだけある。締切・中止・延期の表示には出ない", () => {
  const src = readFileSync(new URL("../src/app/g/[id]/page.tsx", import.meta.url), "utf8");
  const url = "https://ig.me/m/playce.himeji.kakogawa";
  assert.equal(src.split(url).length - 1, 1, "リンクは1か所だけ");
  const full = src.slice(src.indexOf('av === "full" &&'), src.indexOf('av === "closed" &&'));
  assert.ok(full.includes(url) && full.includes("InstagramのDMでご相談ください"));
  assert.ok(src.includes('rel="noopener noreferrer"'));
});

// ---- 同行者(パーティー予約) ----
const party = (n) => Array.from({ length: n }, (_, i) => `連れ${i + 1}`);
test("C1. 代表者+同行者の予約は、ちょうど partySize 席を使う", async () => {
  const s = new SimStore(ev({ capacity: 10 }));
  const r = await s.reserve("e1", "たろう", key(1), NOW, undefined, party(2));
  assert.equal(r.ok, true);
  const d = [...s.docs.values()][0];
  assert.deepEqual([d.partySize, d.members], [3, ["連れ1", "連れ2"]]);
  assert.equal(s.active(), 3);
  await s.reserve("e1", "はなこ", key(2)); // 同行者なしは1席
  assert.equal(s.active(), 4);
});
test("C2. 残り席より大きいパーティーは丸ごと拒否(full・予約なし・席数不変)。1人なら入る", async () => {
  const s = new SimStore(ev({ capacity: 4 }));
  await s.reserve("e1", "先客", key(1), NOW, undefined, party(1)); // 2席使用、残り2
  const before = s.active();
  const r = await s.reserve("e1", "大人数", key(2), NOW, undefined, party(2)); // 3人
  assert.deepEqual([r.ok, r.code], [false, "full"]);
  assert.equal(s.docs.size, 1); assert.equal(s.active(), before);
  assert.equal((await s.reserve("e1", "ぴったり", key(3), NOW, undefined, party(1))).ok, true); // 2人は入る
  assert.equal(s.active(), 4);
  assert.equal(guestAvailability(ev({ capacity: 4 }), [], NOW, 5), "full");
});
test("C3. パーティーのキャンセルで、全席が一度に空く", async () => {
  const s = new SimStore(ev({ capacity: 4 }));
  const r = await s.reserve("e1", "たろう", key(1), NOW, undefined, party(3));
  assert.equal(s.active(), 4);
  assert.equal((await s.reserve("e1", "x", key(2))).code, "full");
  assert.equal(s.cancel(r.token), "ok");
  assert.equal(s.active(), 0);
  assert.equal((await s.reserve("e1", "y", key(3), NOW, undefined, party(3))).ok, true);
});
test("C3b. キャンセル後の繰上げ: 空いた全席ぶんの人数で、待ちの申込が繰り上がる(既存の rebalance)", () => {
  const rows = [
    { id: "g", status: "cancelled", partySize: 3, createdAt: 1, offerExpiresAt: null },
    { id: "w", status: "waitlisted", partySize: 3, createdAt: 2, offerExpiresAt: null },
  ];
  const p = rebalance(3, rows, new Date(NOW.getTime() + 48 * H), NOW);
  assert.equal(p.get("w")?.status, "offered");
});
test("C4. 同じ冪等キー+同じ同行者の再送は1件。同行者が違えば idem_conflict", async () => {
  const s = new SimStore(ev({ capacity: 10 }));
  const rs = await Promise.all([1, 2, 3].map(() => s.reserve("e1", "たろう", key(1), NOW, undefined, party(2))));
  assert.equal(s.docs.size, 1); assert.equal(rs.filter((r) => !r.replay).length, 1);
  assert.equal((await s.reserve("e1", "たろう", key(1), NOW, undefined, party(2))).replay, true);
  assert.equal((await s.reserve("e1", "たろう", key(1), NOW, undefined, party(3))).code, "idem_conflict");
  assert.equal((await s.reserve("e1", "たろう", key(1), NOW, undefined, [])).code, "idem_conflict");
  assert.equal((await s.reserve("e1", "たろう", key(1), NOW, undefined, ["連れ2", "連れ1"])).code, "idem_conflict");
  assert.equal(s.docs.size, 1); assert.equal(s.active(), 3);
});
test("C5. 同行者の人数の上限はアプリと同じ(代表者を含め10人=同行者9人)。超過・空・制御文字は拒否", () => {
  assert.equal(MAX_GUEST_COMPANIONS, 9);
  assert.equal(guestCompanionsSchema.safeParse(party(9)).success, true);
  assert.equal(guestCompanionsSchema.safeParse(party(10)).success, false);
  assert.equal(guestCompanionsSchema.safeParse([""]).success, false);
  assert.equal(guestCompanionsSchema.safeParse(["a".repeat(31)]).success, false);
  assert.equal(guestCompanionsSchema.safeParse(["a\u202eb"]).success, false);
  assert.deepEqual(guestCompanionsSchema.parse(["  連れ  "]), ["連れ"]);
});
test("C6. 同行者9人(10席)の予約は定員10なら通り、定員9なら丸ごと拒否", async () => {
  assert.equal((await new SimStore(ev({ capacity: 10 })).reserve("e1", "a", key(1), NOW, undefined, party(9))).ok, true);
  const s = new SimStore(ev({ capacity: 9 }));
  assert.equal((await s.reserve("e1", "a", key(1), NOW, undefined, party(9))).code, "full"); assert.equal(s.docs.size, 0);
});
test("C7. API・画面・管理画面の配線(静的確認): 同行者を受け取り、partySize=1+人数で保存し、読み取り経路が同行者を使う", () => {
  const rd = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  assert.match(rd("src/app/api/guest/reserve/route.ts"), /guestCompanionsSchema/);
  assert.match(rd("src/lib/repo/guest.ts"), /partySize: 1 \+ members\.length/);
  assert.match(rd("src/app/g/[id]/GuestReserve.tsx"), /同行者を追加/);
  assert.match(rd("src/lib/repo/participants.ts"), /members: x\.members/); // 参加者一覧の読み出しは、ゲスト予約の同行者も読む(source で区別しない)
  assert.match(rd("src/lib/repo/reception.ts"), /members: d\.members \?\? \[\]/); // 受付・名簿・CSVも同様
});
