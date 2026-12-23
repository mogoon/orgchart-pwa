/* GroovePlay 조직도 PWA service worker */
const CACHE = "grooveplay-org-v39";
const ASSETS = [
  "./",
  "./index.html",
  "./print.html",
  "./share.js",
  "./vendor/rz/rz-core.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png",
  "./apple-touch-icon.png"
];

self.addEventListener("install", e => {
  e.waitUntil(
    // 브라우저 HTTP 캐시에 남은 옛 파일을 담지 않도록 항상 새로 받아 온다
    caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, {cache: "reload"}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// 페이지(HTML)는 네트워크 우선 — 배포하면 새로고침 한 번에 반영되고, 오프라인이면 캐시로 연다.
// 그 밖의 자산은 캐시 우선, 없으면 네트워크 후 캐시에 저장
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  // 앱 자산 · 폰트 CDN만 처리 — 그 외 요청은 브라우저 기본 동작
  const allowed = url.origin === self.location.origin ||
                  url.origin === "https://cdn.jsdelivr.net";
  if (!allowed) return;
  const isPage = url.origin === self.location.origin &&
                 (e.request.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith(".html"));
  if (isPage) {
    e.respondWith(
      fetch(e.request, {cache: "no-cache"}).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
        }
        return res;
      }).catch(() =>
        caches.match(e.request, {ignoreSearch: true}).then(hit => hit || caches.match("./index.html"))
      )
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then(hit => {
      if (hit) return hit;
      return fetch(e.request).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
        }
        return res;
      }).catch(() => {
        // 오프라인 폴백은 페이지 이동 요청에만 적용
        if (e.request.mode === "navigate") return caches.match("./index.html");
        return Response.error();
      });
    })
  );
});
