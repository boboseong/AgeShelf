// 페이지 맨 아래 방문자 수 (PLAN 18). Firestore visits/{한국 날짜} 와 visits/total 의 n 을 하루에 한 번, 1씩 올린다.
// 모든 페이지에서 도는 코드라 Firebase SDK(gzip 약 180KB) 대신 REST 로 부른다. 실제 사이트에서만 켜지고(개발 서버는 세지 않는다),
// 숫자를 못 받으면(한도 초과, 차단, 오프라인) 아무것도 보이지 않는다.
import { FIREBASE_CONFIG } from '../firebase.config';
import { LIVE_HOST } from '../config';

const KEY = 'ageshelf.visit';   // { day: 센 날, at: 숫자를 받은 때, today, total }
const FRESH = 10 * 60 * 1000;   // 이 시간 안에 다시 열면 받아 둔 숫자를 쓴다 (읽기 한도를 아낀다)
type Seen = { day: string; at?: number; today?: number; total?: number };

const kday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

function show(today: number, total: number) {
  const el = document.getElementById('visits');
  if (!el || !(today > 0) || !(total > 0)) return;
  const [a, b] = el.querySelectorAll('b');
  a.textContent = today.toLocaleString('ko-KR');
  b.textContent = total.toLocaleString('ko-KR');
  el.hidden = false;
}

async function run(cfg: { apiKey: string; projectId: string }) {
  const root = `projects/${cfg.projectId}/databases/(default)/documents`;
  const call = async (method: string, body: unknown) => {
    const r = await fetch(`https://firestore.googleapis.com/v1/${root}:${method}?key=${cfg.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true,   // 바로 다른 페이지로 넘어가도 끝까지 보낸다
    });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  };
  const day = kday();
  const docs = [`${root}/visits/${day}`, `${root}/visits/total`];
  const save = (s: Seen) => localStorage.setItem(KEY, JSON.stringify(s));
  const keep = (today: number, total: number) => { show(today, total); try { save({ day, at: Date.now(), today, total }); } catch { /* 저장이 막힌 브라우저 */ } };

  let seen: Seen | null = null;
  try { seen = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* 깨진 값은 처음 온 것으로 본다 */ }

  if (seen?.day !== day && !navigator.webdriver && !/bot|crawl|spider|lighthouse/i.test(navigator.userAgent)) {
    // 보내기 전에 적어 둔다: 탭 여러 개를 열거나 답을 받기 전에 페이지를 옮겨도 두 번 세지 않게.
    // 저장이 막힌 브라우저는 페이지마다 세게 되므로 세지 않고 읽기만 한다
    let marked = false;
    try { save({ day }); marked = true; } catch { /* 아래에서 읽기만 */ }
    if (marked) {
      try {
        const res = await call('commit', { writes: docs.map((document) => ({ transform: { document, fieldTransforms: [{ fieldPath: 'n', increment: { integerValue: '1' } }] } })) });
        const [today, total] = res.writeResults.map((w: any) => Number(w.transformResults[0].integerValue));   // 올린 뒤의 값이 함께 온다
        return keep(today, total);
      } catch (e) {
        if (seen) save(seen); else localStorage.removeItem(KEY);   // 못 셌으면 다음 페이지에서 다시
        throw e;
      }
    }
  }
  if (seen?.day === day && seen.at && Date.now() - seen.at < FRESH) return show(seen.today!, seen.total!);
  const got: any[] = await call('batchGet', { documents: docs });
  const n = (name: string) => Number(got.find((g) => g.found?.name === name)?.found.fields.n.integerValue ?? 0);
  if (seen?.day === day) keep(n(docs[0]), n(docs[1])); else show(n(docs[0]), n(docs[1]));
}

if (FIREBASE_CONFIG && location.hostname === LIVE_HOST) {
  const go = () => run(FIREBASE_CONFIG!).catch(() => {});
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
}
