// 로그인 동기화 (PLAN 13) — Firebase 부분. sync.ts 가 필요할 때만 나눠 불러온다.
// 계정 문서: Firestore shelves/{uid} = { books: { isbn: 기록(card.js 와 같은 꼴) }, upd: 서버 시각 }
// - 이 기기에서 이 계정으로 처음 로그인하면 합친다: 계정에 없거나 이 기기 쪽이 나중에 읽은(at 이 큰) 책을 올린다.
// - 그 뒤로는 계정 문서를 실시간으로 받아 이 기기 기록을 그 사본으로 두고, 이 기기에서 바뀐 책만 그때그때 올린다(못 올린 건 dirty 에 남아 다음에).
// - 로그아웃하면 남은 것을 올린 뒤 이 기기의 사본을 비운다(계정에는 그대로). 같은 기기에서 다른 계정 기록이 섞이지 않게.
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut, type User } from 'firebase/auth';
import { getFirestore, doc, getDoc, setDoc, onSnapshot, deleteField, serverTimestamp, type DocumentReference, type Unsubscribe } from 'firebase/firestore';
import { K, dirty, setState } from './sync';

type Rec = { r: number; at: number; [k: string]: unknown };
const R = () => (window as any).AgeShelfRead as { all(): Record<string, Rec>; get(i: string): Rec | null; mirror(b: Record<string, Rec>): void };
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch (e) {} },
  del: (k: string) => { try { localStorage.removeItem(k); } catch (e) {} },
};
const ERR: Record<string, string> = {
  'auth/network-request-failed': '인터넷 연결을 확인해 주세요',
  'auth/unauthorized-domain': '이 주소에서는 로그인을 쓸 수 없어요 (Firebase 승인 도메인 확인)',
  'auth/too-many-requests': '잠시 뒤에 다시 해 주세요',
  'permission-denied': '계정 저장소에 접근할 수 없어요 (보안 규칙 확인)',
};
const errMsg = (e: any) => ERR[e?.code] || '문제가 생겼어요. 잠시 뒤에 다시 해 주세요';

export function start(cfg: object) {
  const app = initializeApp(cfg);
  const auth = getAuth(app);
  auth.languageCode = 'ko';
  const db = getFirestore(app);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  let user: User | null = null, ref: DocumentReference | null = null, unsub: Unsubscribe | null = null;
  let remote: Record<string, Rec> | null = null, flushing = false, again = false;

  const who = (u: User) => ({ name: u.displayName || '', email: u.email || '', photo: u.photoURL || '' });
  const idle = () => { if (!flushing && !Object.keys(dirty.all()).length) setState({ phase: navigator.onLine ? 'synced' : 'offline', msg: '' }); };

  // 계정 기록 + 아직 못 올린 이 기기 변경 → 이 기기 사본
  function apply() {
    if (!remote) return;
    const books: Record<string, Rec> = { ...remote };
    for (const k of Object.keys(dirty.all())) { const x = R().get(k); if (x) books[k] = x; else delete books[k]; }
    R().mirror(books);
  }

  async function flush() {
    if (!user || !ref) return;
    if (flushing) { again = true; return; }
    flushing = true;
    try {
      do {
        again = false;
        const sent = dirty.all(), keys = Object.keys(sent);
        if (!keys.length) break;
        setState({ phase: navigator.onLine ? 'syncing' : 'offline' });
        const books: Record<string, unknown> = {};
        for (const k of keys) books[k] = R().get(k) ?? deleteField();
        await setDoc(ref, { books, upd: serverTimestamp() }, { merge: true });
        dirty.clear(sent);
      } while (again);
    } catch (e) {
      setState({ phase: 'error', msg: errMsg(e) });
      flushing = false;
      return;
    }
    flushing = false;
    idle();
  }

  onAuthStateChanged(auth, async (u) => {
    unsub?.(); unsub = null; remote = null; user = u; ref = null;
    if (!u) {
      // 로그인이 풀린 기기: 표시만 지우고 이 기기 기록은 그대로 둔다(다음 로그인 때 다시 합친다)
      ls.del(K.uid); ls.del(K.synced); dirty.reset();
      setState({ user: null, phase: 'out', msg: '' });
      return;
    }
    ls.set(K.uid, u.uid);
    ref = doc(db, 'shelves', u.uid);
    setState({ user: who(u), phase: 'syncing', msg: '' });
    try {
      if (ls.get(K.synced) !== u.uid) {
        const rb = ((await getDoc(ref)).data()?.books || {}) as Record<string, Rec>;
        const up = Object.entries(R().all()).filter(([k, x]) => !rb[k] || (x.at || 0) > (rb[k].at || 0)).map(([k]) => k);
        dirty.add(up);
        ls.set(K.synced, u.uid);
      }
      unsub = onSnapshot(ref, (snap) => {
        remote = (snap.data()?.books || {}) as Record<string, Rec>;
        apply();
        if (!snap.metadata.hasPendingWrites) idle();
      }, (e) => setState({ phase: 'error', msg: errMsg(e) }));
      flush();
    } catch (e) {
      setState({ phase: 'error', msg: errMsg(e) });
    }
  });
  addEventListener('online', () => { flush(); idle(); });
  addEventListener('offline', () => { if (user) setState({ phase: 'offline' }); });

  return {
    flush,
    signIn() {
      setState({ msg: '' });
      // 팝업이 기본. 팝업이 막히는 브라우저면 이 창에서 로그인 페이지로 넘어갔다 돌아온다(돌아오면 ageshelf.uid 표시로 다시 불러와 이어 감)
      signInWithPopup(auth, provider).catch((e) => {
        if (e?.code === 'auth/popup-blocked' || e?.code === 'auth/operation-not-supported-in-this-environment') {
          ls.set(K.uid, 'pending');
          signInWithRedirect(auth, provider).catch((e2) => setState({ phase: 'error', msg: errMsg(e2) }));
        } else if (e?.code !== 'auth/popup-closed-by-user' && e?.code !== 'auth/cancelled-popup-request') {
          setState({ phase: user ? 'error' : 'out', msg: errMsg(e) });
        }
      });
    },
    async signOut() {
      await flush();
      unsub?.(); unsub = null;
      await signOut(auth);   // onAuthStateChanged(null) 이 표시를 지운다
      R().mirror({});        // 이 기기 사본 비우기 — 계정에는 그대로 있다
    },
  };
}
