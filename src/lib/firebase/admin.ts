import "server-only";
import { getApps, initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { opsPreview } from "@/lib/preview/mode";
import { createMemDb } from "@/lib/preview/memdb";
import { seedStore } from "@/lib/preview/seed";

// プレビュー中は、本物の Firestore を初期化しない(どの画面からも接続できない)。
const previewDb = () => ((globalThis as { __playcePreviewDb?: unknown }).__playcePreviewDb ??= createMemDb(seedStore())) as ReturnType<typeof getFirestore>;

// エミュレータ(FIRESTORE_EMULATOR_HOST)または本番の認証情報で初期化する。秘密情報はコードに書かない。
export function db() {
  if (opsPreview()) return previewDb();
  const app =
    getApps()[0] ??
    initializeApp({
      projectId: process.env.GCLOUD_PROJECT ?? "demo-playce",
      ...(process.env.FIRESTORE_EMULATOR_HOST ? {} : { credential: applicationDefault() }),
    });
  return getFirestore(app);
}

export function adminAuth() {
  db(); // アプリを初期化
  return getAuth(getApps()[0]);
}
