// 의견 보내기 (PLAN 19) — 로그인 없이 보낸다. Firebase SDK(약 180KB)를 받지 않게 Firestore REST 로 한 번에 두 문서를 쓴다:
// feedback/{id} 의견 하나, feedback_days/{날} 그날 받은 수(firestore.rules 가 하루 상한을 이것으로 막는다).
import { FIREBASE_CONFIG } from '../firebase.config';
import { SITE_BASE, SITE_NAME } from '../config';

const EMULATOR = import.meta.env.DEV && !!import.meta.env.PUBLIC_FIREBASE_EMULATOR;   // 개발 서버에서 시험할 때만
const K = { sent: 'ageshelf.fb.sent', owner: 'ageshelf.owner', uid: 'ageshelf.uid' };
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

async function send(text: string) {
  const { projectId, apiKey } = FIREBASE_CONFIG!;
  const root = `projects/${projectId}/databases/(default)/documents`;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, '0')).join('');
  const day = String(today()), s = (v: string) => ({ stringValue: v });
  const path = location.pathname.replace(SITE_BASE, '') + location.search;
  const title = document.title.replace(` · ${SITE_NAME}`, '');
  const res = await fetch(`${EMULATOR ? 'http://127.0.0.1:8080' : 'https://firestore.googleapis.com'}/v1/${root}:commit?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout?.(15000),
    body: JSON.stringify({ writes: [
      {
        update: { name: `${root}/feedback/${id}`, fields: { text: s(text), page: s(path.slice(0, 200)), title: s(title.slice(0, 120)), dev: s(device()), day: s(day), read: { booleanValue: false } } },
        updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: false },
      },
      {
        update: { name: `${root}/feedback_days/${day}`, fields: { last: s(id) } },
        updateMask: { fieldPaths: ['last'] },
        updateTransforms: [{ fieldPath: 'n', increment: { integerValue: '1' } }],
      },
    ] }),
  });
  if (!res.ok) throw new Error(String(res.status));
  ls.set(K.sent, `${day}:${sentToday() + 1}`);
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
    if (sentToday() >= DEVICE_MAX) { say('오늘은 더 보낼 수 없어요. 내일 다시 보내 주세요.'); return; }
    busy = true; paint();
    try {
      if (!trap.value) await send(v);   // 사람 눈에 안 보이는 칸을 채운 것은 자동 프로그램: 보낸 척만 한다
      text.value = ''; busy = false; paint(); dlg.close();
      (window as any).AgeShelfReadToast('의견을 보냈어요. 고맙습니다!');
    } catch (err) {
      busy = false; paint();
      say('보내지 못했어요. 잠시 뒤에 다시 눌러 주세요.');
    }
  });
}

// 머리글: 받은 의견 페이지를 연 적이 있는 운영자 기기에서는 [의견 보내기] 자리에 '받은 의견 N' (그 밖의 사람은 아무것도 더 받지 않는다)
const mail = document.getElementById('fbMail'), top = document.getElementById('fbBtn');
if (mail && top) {
  let on = false;
  const check = () => {
    const uid = ls.get(K.uid), mine = !!uid && ls.get(K.owner) === uid;
    mail.hidden = !mine; top.hidden = mine;
    if (!mine || on || !(window as any).AgeShelfAuth?.state.user) return;
    on = true;
    import('./inbox').then((m) => m.watchNew((n) => {
      mail.querySelector('b')!.textContent = n ? String(n) : '';
      mail.setAttribute('aria-label', n ? `받은 의견, 새 의견 ${n}개` : '받은 의견');
    })).catch(() => {});
  };
  document.addEventListener('ageshelf:auth', check);
  document.addEventListener('ageshelf:owner', check);
  check();
}
