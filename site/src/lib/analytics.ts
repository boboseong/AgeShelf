// 방문 통계 (PLAN 13-7) — Google 애널리틱스 4. firebase.config.ts 의 measurementId 가 있고 실제 사이트에서 열렸을 때만 켜진다
// (개발 서버·미리보기는 세지 않는다). 광고용 기능은 모두 끈다. 책·검색 기록이나 계정 정보는 따로 보내지 않는다.
import { FIREBASE_CONFIG } from '../firebase.config';
import { SITE_BASE } from '../config';

const ID = FIREBASE_CONFIG?.measurementId;
const LIVE_HOST = 'boboseong.github.io';

function start(id: string) {
  const w = window as any;
  w.dataLayer = w.dataLayer || [];
  // gtag.js 는 배열이 아니라 arguments 객체를 받아야 명령으로 읽는다
  const gtag: (...args: unknown[]) => void = function () { w.dataLayer.push(arguments); };

  // 이 사이트는 필터를 누르거나 검색어를 한 글자 칠 때마다 history 로 주소를 고친다. GA 의 '향상된 측정'은 history 를 감싸서
  // 그때마다 페이지뷰를 하나씩 세므로, 감싸지 못하게 원래 함수를 고정한다. 페이지뷰는 페이지를 열 때 한 번만 보낸다
  for (const k of ['pushState', 'replaceState'] as const) {
    const native = history[k].bind(history);
    Object.defineProperty(history, k, { configurable: true, get: () => native, set: () => {} });
  }

  gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' });
  gtag('js', new Date());
  // 페이지뷰는 config 가 보내는 것 하나만 쓴다. send_page_view:false 로 끄고 직접 보냈더니 실제 사이트에서 두 번씩 갔다(2026-12-22).
  // 책 상세는 자료를 받은 뒤에야 제목이 책 이름이 된다. 보고서에 책 이름으로 나오게 config 를 그때 부른다(못 받으면 4초 뒤)
  let configured = false;
  const config = () => { if (configured) return; configured = true; gtag('config', id, { allow_google_signals: false, allow_ad_personalization_signals: false }); };
  const isBook = location.pathname.replace(/\/$/, '') === `${SITE_BASE}/b`;
  if (isBook && !w.__bookTitled) { document.addEventListener('ageshelf:booktitle', config, { once: true }); setTimeout(config, 4000); }
  else config();

  // 담기·별점: 새로 담긴 횟수만 센다(어떤 책인지는 보내지 않는다). 빼기·메모·별점 바꾸기, 계정에서 받은 기록(changed 없음),
  // 파일에서 한꺼번에 불러온 것은 세지 않는다
  const count = (event: string, store: string, name: string) => {
    let known = new Set(Object.keys(w[store].all()));
    document.addEventListener(event, (e) => {
      const ch = (e as CustomEvent).detail?.changed as string[] | undefined;
      if (ch?.length === 1 && !known.has(ch[0]) && w[store].get(ch[0])) gtag('event', name);
      known = new Set(Object.keys(w[store].all()));
    });
  };
  count('ageshelf:want', 'AgeShelfWant', 'book_want');
  count('ageshelf:read', 'AgeShelfRead', 'book_rate');

  const s = document.createElement('script');
  s.async = true; s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(s);
}

if (ID && location.hostname === LIVE_HOST) start(ID);
