// 캠린더 서비스 워커: 크롬이 '설치 가능한 앱'으로 인정하려면 실제로 일하는 fetch 처리가 필요하다.
// 화면 요청은 항상 네트워크에서 최신 버전을 받고, 연결이 끊겼을 때만 안내 문구를 보여 준다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font-family:sans-serif;padding:40px;text-align:center"><h2>인터넷에 연결되어 있지 않아요</h2><p>연결된 뒤 다시 열어 주세요.</p>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
