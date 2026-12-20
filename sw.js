// 캠린더 서비스 워커: 설치형 웹앱(공유 목록 등록)에 필요하다. 캐시는 쓰지 않고 항상 최신 화면을 받는다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
