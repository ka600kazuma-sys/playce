# Web Push 通知 実装レポート(準備のみ・本番未反映)

## ブランチ・状態
- ブランチ: `feature/web-push`(main の 21b8f7b から。作業前から作成済みだったものを使用)。**push・deploy・本番データ変更は行っていない**。ローカル commit のみ。
- 秘密情報: VAPID 秘密鍵などは使っていない・生成していない(FCM 方式のため。VAPID 公開鍵は Firebase コンソールで発行する公開値)。gitleaks: 検出なし。

## 追加・変更ファイル
追加: `src/lib/domain/push.ts`(判定の純粋関数) / `src/lib/repo/push.ts`(購読・宛先・送信・履歴) / `src/lib/firebase/messaging.ts`(FCM 送信) / `src/app/api/push/subscription/route.ts`(登録 POST・解除 DELETE) / `src/app/account/PushToggle.tsx`(ON/OFF) / `src/app/admin/(protected)/push/{page,actions}.tsx|ts`(送信画面) / `public/firebase-messaging-sw.js` / `public/icons/prefuku-{192,maskable-512}.png` / `tests/push.test.mjs`
変更: `src/app/account/page.tsx`(欄の追加) / `src/app/admin/(protected)/layout.tsx`(「通知」リンク) / `src/app/manifest.ts` / `src/lib/repo/ratelimit.ts`(`push`・`pushsend`) / `src/lib/repo/members.ts`(会員削除時に購読も削除) / `next.config.ts`(SW の no-cache) / `apphosting.yaml`(コメントアウトの追記例のみ) / `.env.example` / `tests/authz-http.test.mjs`(通知API・`/admin/push` の拒否) / `docs/security-review.md`

## 仕組み
- **データ**(すべて Admin SDK 経由。rules は全拒否のまま): `pushSubscriptions/{トークンのハッシュ}` = `{memberId, sessionId, token, createdAt, updatedAt}`(1会員10端末まで) / `pushSends/{送信ID}` = 日時・送信者・件名・本文・宛先種別・開催ID/名・人数・対象数(端末)・成功数・失敗数・削除数・失敗理由コード・状態。
- **登録/解除 API** `/api/push/subscription`: 同一オリジン+`X-Requested-With: playce`、会員ログイン必須(会員IDはセッションから決定)、30回/10分。解除は本人の購読のみ(他人のは何もせず同じ応答)。
- **送信対象**: 購読の `sessionId`(登録した端末のログイン)が有効な間だけ。ログアウト・引き継ぎ・パスワード変更・期限切れ・会員削除後は対象外になり、送信時に片付ける。マイページを開くと、ON の端末は登録を自動更新(トークン更新・再ログインに追従)。
- **管理画面 `/admin/push`**: `requireAdmin()`。宛先はリンクで選択(すべての会員 / 今後の公開開催の申込者。中止・延期も可)→ 人数(○人・○端末)を表示 → タイトル(50字)・本文(200字)・確認チェック → 送信。送信IDで二重送信を防止(同じIDは `duplicate`)、10回/10分、バッチ(500件)ごとに履歴へ保存。履歴30件を同画面に表示。失敗のうち「トークン無効」のみ購読を削除(読み取り後に再登録された購読は消さない)。
- **Service Worker** `/firebase-messaging-sw.js`: Firebase SDK も設定値も読み込まない素の実装(外部スクリプトなし)。FCM の data メッセージを `showNotification`(icon=`/icons/prefuku-512.png`)で表示。タップ時は同一オリジンの URL(既定 `/`)だけを開き、同じ URL が開いていれば前面化。`fetch` は扱わない(画面・キャッシュは不変)。登録は通知を ON にする/ON の端末が開いたときだけ。※指示の「SW の設定値を NEXT_PUBLIC_* から構成」は、SDK を SW に入れない設計のため不要になった(クライアント側の初期化には `NEXT_PUBLIC_*` を使用。送信者IDはアプリIDから導出)。
- **既存 SW との衝突**: リポジトリ内に既存の Service Worker はない(ふりたは Application Cache)。

## iOS 案内の挙動
`pushSupport()` が、iPhone/iPad(iPadOS の Mac 偽装 UA も含む)かつ `display-mode: standalone` でない場合に「ホーム画面に追加すると通知を受け取れます(iOS 16.4以上)」と手順を表示(ボタンなし)。ホーム画面アプリはログインが別になるため、パスワード設定を勧める文も付けた。standalone でも PushManager 等がなければ「利用できません(OS更新)」。VAPID 鍵・API キー・送信者ID が未設定なら「準備中」表示。拒否済みなら設定変更の案内。Android/PC はそのまま ON 可能(許可の要求はボタン直後に実行)。

## アイコン
- マスター: `public/icons/prefuku-512.png`(供給済み・無加工。SHA1 82febb03…)。`~/PLAYCE_newyear/assets/prefuku.png` は使っていない。
- 派生: `prefuku-192.png`(192×192、リサイズのみ) / `prefuku-maskable-512.png`(絵を360pxに縮小して中央に置き、周囲を元絵の背景の濃紺 rgb(9,23,46)で補い、境目はぼかし。キャラの改変なし。目視確認済み)。
- 適用: manifest の icons = prefuku-192(any)・prefuku-512(any)・prefuku-maskable-512(maskable)。既存 `icon-192.png`/`icon-512.png` は**ファイルを残し、manifest からの参照だけ外した**。通知アイコン = `/icons/prefuku-512.png`。**badge は付けていない**(単色シルエットが前提で、実素材から妥当に作れないため)。
- **要判断**: iPhone のホーム画面アイコン(と iOS の通知アイコン)は `src/app/apple-icon.png` を使うため**旧アイコンのまま**。プレふくにするなら、これを差し替える必要がある(指示にないため未変更)。

## テスト・検査(結果)
- `npm test`: **181件中 180 成功・1 失敗**(新規 push 13件+通知API拒否1件は成功)。失敗1件は既存の `authz-http` の「メッセージ…存在しないスレッドURLは404」。**本番 DB に接続しない設定で実行したため**(DB 読み取り失敗時にこのページが 404 でなく 200 を返す)で、今回の変更とは無関係。本番に接続する設定(`.env.local` のまま)での実行は、後述の理由で避けたため**この1件の合格は未確認**(作業前の接続ありの実行では167件全成功)。
- `npx tsc --noEmit`: 成功。`npm run build`: 成功。lint: 新規ファイルに問題なし(既存ファイルに既存の error 1・warning 8)。
- `tests/firestore/*` は本番接続になるため**実行していない**。FCM・Firestore はメモリ上の代用品での確認。
- 依存: `npm audit` High 以上なし。osv-scanner は moderate 以下のみ(fast-xml-parser 5.12.0 等、既存・未修正)。
- Codex レビュー(読み取り専用): 2回実施。修正済み: 宛先選択と送信フォームのずれ / 送信途中の履歴欠落 / 無効判定での再登録の巻き込み削除 / 状態確認失敗で OFF できない。許容: 他会員のトークンを知っていれば購読の持ち主を入れ替えられる(トークンは推測不能・正規の切替に必要) / 全購読の読み取り(小規模前提) / 確認失敗後は「OFF→ON」で再試行。

## 重要な報告(本番への接触)
この端末の `.env.local` は本番(playce-e1455)を指し、認証情報(ADC)もあるため、既存の `tests/authz-http.test.mjs` は本番 Firestore に接続する。作業前に `npm test` を1回(接続あり)実行しており、**主催者ログインの回数制限カウンタ(`ratelimits`、TTL つき)が本番に1件書き込まれた可能性が高い**。公開画面の読み取りも発生。以降は認証情報を無効化して実行。影響は軽微と考えるが、本番データへの書き込みである。

## 本番公開に残っている作業
1. Firebase コンソール > プロジェクト設定 > Cloud Messaging > Web Push 証明書で**鍵ペアを生成**し、公開鍵を `apphosting.yaml` の `NEXT_PUBLIC_FIREBASE_VAPID_KEY`(コメントを外して値を入れる)に設定。
2. Google Cloud: **Firebase Cloud Messaging API(v1)が有効**か確認。ブラウザ用 API キー(`playce-firebase-web-api-key`)にリソース制限がある場合は **Firebase Installations API / FCM Registration API を許可**。
3. App Hosting の実行サービスアカウントが FCM を送れる権限(`cloudmessaging.messages.create`、通常は Firebase Admin 系ロールに含まれる)を持つか確認(**未確認**)。
4. 反映: **main への push が自動ロールアウト**(本番公開)になるため、ユーザーの承認後に。反映後、PC/Android/iPhone(ホーム画面追加)で、ON → 送信 → 受信 → タップ → OFF を実機確認。送信テストは自分だけの宛先(開催の申込者に自分だけ)から。
5. `NEXT_PUBLIC_*` はビルド時に埋め込まれるため、鍵設定後に再ビルド(再ロールアウト)が必要。

## ユーザー判断が要る点
- iPhone のホーム画面・通知アイコンをプレふくにするか(`apple-icon.png` の差し替え)。
- FCM 登録トークン方式(指示どおり)は、公式で FID 方式への移行が案内されている(`getToken` に非推奨表記。導入版は未確認)。当面は動作するが、将来の移行を見込むか。
- 規模が大きくなる場合の送信方式(現在は管理画面の操作内で同期送信、全購読を読み取る)。
- 本番への接触(上記)について、`.env.local` が本番を指す状態でのテスト運用を見直すか。
