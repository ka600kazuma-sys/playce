// ゲストWeb予約: 実Firestore。npm run test:firestore で実行(本番データに接続するため、承認済みの環境でのみ)。zz_test_* の専用イベントを作り、終了時に削除する。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

if (process.env.RUN_FIRESTORE_TESTS !== "1" || process.env.FIRESTORE_EMULATOR_HOST) {
  test("ゲストWeb予約", { skip: "npm run test:firestore で実行" }, () => {});
} else {
  const { db } = await import("@/lib/firebase/admin");
  const G = await import("@/lib/repo/guest");
  const R = await import("@/lib/repo/reception");
  const eventIds = [];
  after(async () => { for (const id of eventIds) await db().recursiveDelete(db().collection("events").doc(id)); });
  const iso = (ms) => new Date(ms).toISOString().replace("Z", "+00:00");
  const H = 3600e3, SECRET = "live-test-secret";
  const mk = async (o = {}) => { const id = `zz_test_${randomBytes(4).toString("hex")}`; await db().collection("events").doc(id).set({ title: "【自動テスト】ゲスト", sport: "badminton", venue: "テスト会場", startAt: iso(Date.now() + 48 * H), endAt: iso(Date.now() + 50 * H), feeYen: 500, capacity: 3, belongings: "", notes: "", status: "published", stampMultiplier: 1, ...o }); eventIds.push(id); return id; };
  const key = () => randomBytes(18).toString("base64url");
  const T = { timeout: 120_000 };

  test("同じ冪等キーの同時送信は1件", T, async () => {
    const id = await mk({ capacity: 10 }), k = key();
    const rs = await Promise.all(Array.from({ length: 6 }, () => G.reserveGuest(id, "たろう", k, SECRET)));
    assert.ok(rs.every((r) => r.ok) && new Set(rs.map((r) => r.token)).size === 1);
    assert.equal((await db().collection("events").doc(id).collection("registrations").get()).size, 1);
  });
  test("最後の1枠への同時申込で定員を超えない・満員は未成功", T, async () => {
    const id = await mk({ capacity: 3 });
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => G.reserveGuest(id, `n${i}`, key(), SECRET)));
    assert.equal(rs.filter((r) => r.ok).length, 3);
    assert.ok(rs.filter((r) => !r.ok).every((r) => r.code === "full"));
  });
  test("確認→キャンセル→枠解放→再予約、無効トークンは見えない、同名は別予約、管理一覧で判別", T, async () => {
    const id = await mk({ capacity: 2 });
    const a = await G.reserveGuest(id, "たろう", key(), SECRET), b = await G.reserveGuest(id, "たろう", key(), SECRET);
    assert.ok(a.ok && b.ok && a.token !== b.token && a.reservationNo !== b.reservationNo);
    assert.equal((await G.reserveGuest(id, "x", key(), SECRET)).code, "full");
    const mine = await G.getGuestReservation(id, a.token);
    assert.equal(mine.nickname, "たろう"); assert.equal(mine.status, "confirmed");
    assert.equal(await G.getGuestReservation(id, a.token.slice(0, -1) + (a.token.endsWith("A") ? "B" : "A")), null);
    assert.equal(await G.cancelGuestReservation(id, "z".repeat(43)), "not_found");
    assert.equal(await G.cancelGuestReservation(id, a.token), "ok");
    assert.equal((await G.getGuestReservation(id, a.token)).status, "cancelled");
    assert.equal(await G.cancelGuestReservation(id, a.token), "already_cancelled");
    assert.ok((await G.reserveGuest(id, "たろう", key(), SECRET)).ok);
    const list = await R.listRegs(id);
    assert.ok(list.every((r) => r.source === "guest_web" && r.guestLinked === false && /^W-/.test(r.reservationNo)));
  });
  test("同行者つき予約: partySize席を使い、満員なら丸ごと拒否、冪等、キャンセルで全席解放、一覧に同行者が出る(未実行)", T, async () => {
    const id = await mk({ capacity: 4 }), k = key();
    const a = await G.reserveGuest(id, "たろう", k, SECRET, ["連れ1", "連れ2"]);
    assert.ok(a.ok);
    assert.equal((await G.reserveGuest(id, "たろう", k, SECRET, ["連れ1", "連れ2"])).replay, true);
    assert.equal((await G.reserveGuest(id, "たろう", k, SECRET, ["連れ1"])).code, "idem_conflict");
    assert.equal((await G.reserveGuest(id, "大人数", key(), SECRET, ["a", "b"])).code, "full"); // 残り1席
    const list = await R.listRegs(id);
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].partySize, list[0].members], [3, ["連れ1", "連れ2"]]);
    const mine = await G.getGuestReservation(id, a.token);
    assert.deepEqual([mine.partySize, mine.members], [3, ["連れ1", "連れ2"]]);
    assert.equal(await G.cancelGuestReservation(id, a.token), "ok");
    assert.ok((await G.reserveGuest(id, "新", key(), SECRET, ["a", "b", "c"])).ok); // 4席ぶん空いている
  });
  test("締切後・非公開・中止は予約できない", T, async () => {
    for (const [o, code] of [[{ startAt: iso(Date.now() - H), endAt: iso(Date.now() + H) }, "closed"], [{ status: "draft" }, "not_found"], [{ status: "cancelled" }, "closed"]]) {
      const id = await mk(o); const r = await G.reserveGuest(id, "a", key(), SECRET);
      assert.deepEqual([r.ok, r.code], [false, code]);
    }
  });
}
