// 의견 보내기 (PLAN 19) — 로그인 없이 적은 글을 Apps Script 웹 앱(apps-script/feedback.gs)에 보내면 운영자에게 메일로 간다.
import { FEEDBACK_URL, SITE_BASE, SITE_NAME } from '../config';

const K = { sent: 'ageshelf.fb.sent' };
const FULL = '오늘은 더 보낼 수 없어요. 내일 다시 보내 주세요.';
const DEVICE_MAX = 10;   // 한 기기에서 하루에 보낼 수 있는 수
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch (e) {} },
};
const today = () => Math.floor(Date.now() / 86400000);
const sentToday = () => { const [d, n] = (ls.get(K.sent) || '').split(':').map(Number); return d === today() ? n || 0 : 0; };

function device() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return '아이폰';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return '아이패드';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? '안드로이드폰' : '안드로이드 태블릿';
  return 'PC';
}

// 보낸 결과: ok · full(오늘 받을 수 있는 수가 참). 그 밖에는 오류로 친다
async function send(text: string): Promise<'ok' | 'full'> {
  const res = await fetch(FEEDBACK_URL, {
    method: 'POST',
    body: JSON.stringify({   // 문자열로 보내 text/plain 이 되게 한다. application/json 이면 브라우저가 먼저 묻는데(CORS) Apps Script 는 그 물음에 답하지 못한다
      text,
      page: (location.pathname.replace(SITE_BASE, '') + location.search).slice(0, 200),
      title: document.title.replace(` · ${SITE_NAME}`, '').slice(0, 120),
      dev: device(),
    }),
    signal: AbortSignal.timeout?.(30000),
  });
  const { result } = await res.json();
  if (result === 'full') return 'full';
  if (result !== 'ok') throw new Error(result);
  ls.set(K.sent, `${today()}:${sentToday() + 1}`);
  return 'ok';
}

const dlg = document.getElementById('fbDialog') as HTMLDialogElement | null;
if (dlg) {
  const form = dlg.querySelector('form')!, text = dlg.querySelector('textarea')!, msg = dlg.querySelector<HTMLElement>('.fb-msg')!;
  const btn = dlg.querySelector<HTMLButtonElement>('.fb-send')!, trap = dlg.querySelector<HTMLInputElement>('.fb-trap input')!;
  const max = text.maxLength;
  let busy = false;
  const say = (t: string) => { msg.textContent = t; msg.hidden = !t; };
  const paint = () => {
    btn.disabled = busy || text.value.trim().length < 2;
    btn.textContent = busy ? '보내는 중…' : '보내기';
    if (text.value.length > max - 100) say(`${text.value.length.toLocaleString()} / ${max.toLocaleString()}자`); else if (!busy) say('');
  };
  document.addEventListener('click', (e) => {
    if (!(e.target as Element).closest?.('[data-feedback]')) return;
    paint(); dlg.showModal(); text.focus();
  });
  text.addEventListener('input', paint);
  dlg.querySelector('.fb-x')!.addEventListener('click', () => dlg.close());
  // 창 바깥을 누르면 닫는다. 쓰던 글은 남아 있어 다시 열면 이어 쓴다 (글을 끌어 고르다 바깥에서 손을 떼는 것은 닫지 않는다)
  let downOut = false;
  dlg.addEventListener('pointerdown', (e) => { downOut = e.target === dlg; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg && downOut) dlg.close(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = text.value.trim();
    if (busy || v.length < 2) return;
    if (sentToday() >= DEVICE_MAX) { say(FULL); return; }
    busy = true; paint();
    try {
      // 사람 눈에 안 보이는 칸을 채운 것은 자동 프로그램: 보낸 척만 한다
      if (!trap.value && await send(v) === 'full') { busy = false; paint(); say(FULL); return; }
      text.value = ''; busy = false; paint(); dlg.close();
      (window as any).AgeShelfReadToast('의견을 보냈어요. 고맙습니다!');
    } catch (err) {
      busy = false; paint();
      say('보내지 못했어요. 잠시 뒤에 다시 눌러 주세요.');
    }
  });
}
