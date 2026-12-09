// PLAYCE の通知用 Service Worker。通知の表示と、タップしたときの移動だけを行う(fetch は扱わず、画面の読み込み・キャッシュは変えない)。
// FCM からは data だけのメッセージが届くため、Firebase SDK や設定値は読み込まない。
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { /* 形式が違っても、下の既定の文で表示する */ }
  const d = payload.data || payload.notification || {};
  // iPhone は、受け取った通知を必ず表示しないと購読を取り消すことがある。
  event.waitUntil(self.registration.showNotification(String(d.title || "PLAYCE"), {
    body: String(d.body || "新しいお知らせがあります"),
    icon: "/icons/prefuku-512.png",
    data: { url: String(d.url || "/") },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // 移動先は、このサイト内だけ。
  let url = new URL("/", self.location.origin);
  try {
    const u = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
    if (u.origin === self.location.origin) url = u;
  } catch { /* 既定のトップへ */ }
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // 同じ画面が開いていれば前面に出す。違う画面は、入力中の内容を失わないよう移動させず、新しく開く。
    const same = list.find((c) => c.url === url.href);
    return same ? same.focus() : self.clients.openWindow(url.href);
  })());
});
