// 既存メンバー全員のスタンプカード(バドミントン・バレーボール)をONにする移行。2回実行しても、2回目の変更は0件。
// 注意: 自分でOFFにした人も、ONになる。ポイント・周回は変えない。
// 使い方(プロジェクトのルートで):
//   確認だけ(書き込みなし): node --env-file=.env.local scripts/enable-stamp-cards.mjs --dry-run
//   実行(書き込みあり)    : node --env-file=.env.local scripts/enable-stamp-cards.mjs
// 認証は、gcloud の ADC(鍵ファイルは使わない)。接続先は GCLOUD_PROJECT(FIRESTORE_EMULATOR_HOST があればエミュレータ)。
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { enableAction, newCardFields } from "../src/lib/domain/stampcard2.ts";
import { STAMP_SPORTS, STAMP_SPORT_LABEL } from "../src/lib/domain/stamps.ts";

// 1回のまとまり(トランザクション)の書き込みは、最大 200人 × 2競技 = 400件。
const MEMBERS_PER_BATCH = 200;

const args = process.argv.slice(2);
// 打ち間違い(--dryrun など)で本実行にならないよう、知らない引数は拒否する。
if (args.some((a) => a !== "--dry-run")) { console.error(`× 不明な引数です: ${args.join(" ")}(使えるのは --dry-run だけ)`); process.exit(1); }
const dryRun = args.includes("--dry-run");
const projectId = process.env.GCLOUD_PROJECT;
if (!projectId) { console.error("× GCLOUD_PROJECT がありません。--env-file=.env.local を付けて実行してください。"); process.exit(1); }
const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const db = getFirestore(initializeApp({ projectId, ...(emulator ? {} : { credential: applicationDefault() }) }));

const emptyCount = () => ({ create: 0, enable: 0, keep: 0 });
const total = Object.fromEntries(STAMP_SPORTS.map((s) => [s, emptyCount()]));
let members = 0, done = 0;

// ids のメンバーについて、現状を読み、必要な書き込みをする。tx がなければ読むだけ(dry-run)。
// メンバーとカードを同じトランザクションで読むため、削除されたメンバーのカードは作らず、同時の操作も上書きしない。
async function handle(ids, tx) {
  const read = (...refs) => (tx ? tx.getAll(...refs) : db.getAll(...refs));
  const memberRefs = ids.map((id) => db.collection("members").doc(id));
  const cardRefs = ids.flatMap((id) => STAMP_SPORTS.map((s) => db.collection("stampCards").doc(`${id}_${s}`)));
  const snaps = await read(...memberRefs, ...cardRefs);
  const mems = snaps.slice(0, ids.length), cards = snaps.slice(ids.length);
  const count = Object.fromEntries(STAMP_SPORTS.map((s) => [s, emptyCount()]));
  let found = 0;
  const now = Date.now();
  ids.forEach((id, i) => {
    if (!mems[i].exists) return; // 一覧を取ったあとに削除された
    found++;
    STAMP_SPORTS.forEach((sport, j) => {
      const snap = cards[i * STAMP_SPORTS.length + j];
      const action = enableAction(snap.data());
      count[sport][action]++;
      if (!tx || action === "keep") return;
      if (action === "create") tx.create(snap.ref, { ...newCardFields(id, sport, now), points: 0 });
      else tx.update(snap.ref, { enabled: true, enabledAt: now, updatedAt: now });
    });
  });
  return { count, found };
}

function report() {
  const sum = emptyCount();
  console.log(`\n対象メンバー数: ${members}`);
  for (const s of STAMP_SPORTS) {
    const c = total[s];
    for (const k of Object.keys(sum)) sum[k] += c[k];
    console.log(`  ${STAMP_SPORT_LABEL[s]}: 新規作成 ${c.create} / OFF→ON ${c.enable} / 既にON(変更なし) ${c.keep}`);
  }
  console.log(`  合計(カード): 新規作成 ${sum.create} / OFF→ON ${sum.enable} / 既にON(変更なし) ${sum.keep}`);
}

console.log(`接続先: ${projectId}${emulator ? `(エミュレータ ${emulator})` : ""}`);
console.log(dryRun ? "モード: dry-run(書き込みません)" : "モード: 実行(書き込みます)");
try {
  const ids = (await db.collection("members").select().get()).docs.map((d) => d.id);
  for (let i = 0; i < ids.length; i += MEMBERS_PER_BATCH) {
    const chunk = ids.slice(i, i + MEMBERS_PER_BATCH);
    const r = dryRun ? await handle(chunk) : await db.runTransaction((tx) => handle(chunk, tx));
    // 集計は、まとまりが確定してから足す(トランザクションの再試行で二重に数えない)。
    members += r.found;
    for (const s of STAMP_SPORTS) for (const k of Object.keys(total[s])) total[s][k] += r.count[s][k];
    done += chunk.length;
    console.log(`進捗: ${done} / ${ids.length} 人`);
  }
  report();
  console.log(dryRun ? "\ndry-run のため、何も書き込んでいません。" : "\n完了しました。");
} catch (e) {
  console.error(`× 失敗しました: ${e instanceof Error ? e.message : e}`);
  report();
  console.error(`上の集計は、失敗する前に${dryRun ? "読み取れた" : "書き込みが確定した"}分です。原因を直して、もう一度実行できます(ONのカードは変更しません)。`);
  process.exitCode = 1;
}
