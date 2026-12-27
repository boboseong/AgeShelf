// 로그인 동기화 (PLAN 13) — Firebase 부분. sync.ts 가 필요할 때만 나눠 불러온다.
// 계정 문서: Firestore shelves/{uid} = { books: { isbn: 기록(card.js 와 같은 꼴) }, want: { isbn: 빌릴 책 기록 (PLAN 14) }, upd: 서버 시각 }
// - 이 기기에서 이 계정으로 처음 로그인하면 합친다: 계정에 없거나 이 기기 쪽이 나중에 읽은(at 이 큰) 책을 올린다.
// - 그 뒤로는 계정 문서를 실시간으로 받아 이 기기 기록을 그 사본으로 두고, 이 기기에서 바뀐 책만 그때그때 올린다(못 올린 건 dirty 에 남아 다음에).
// - 로그아웃하면 남은 것을 올린 뒤 이 기기의 사본을 비운다(계정에는 그대로). 같은 기기에서 다른 계정 기록이 섞이지 않게.
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut, type User } from 'firebase/auth';
import { getFirestore, doc, setDoc, onSnapshot, runTransaction, snapshotEqual, deleteField, serverTimestamp, type DocumentReference, type Unsubscribe } from 'firebase/firestore';
import { K, dirty, wdirty, setState, type SaveBackup } from './sync';

type Rec = { r: number; at: number; [k: string]: unknown };
// merge는 생략한 필드를 남긴다. 첫 서버 응답 전 재전송도 수정 시각 삭제를 명시한다.
const accountBook = (book: Rec | null) => {
  if (!book) return deleteField();
  return book.updatedAt === undefined ? { ...book, updatedAt: deleteField() } : book;
};
const R = () => (window as any).AgeShelfRead as {
  all(): Record<string, Rec>; stored(): { issue?: 'blocked' | 'corrupt'; books?: Record<string, Rec> };
  mirror(b: Record<string, Rec>): boolean; clearAccount(): boolean;
};
type Want = { at: number; [k: string]: unknown };
const W = () => (window as any).AgeShelfWant as { all(): Record<string, Want>; get(i: string): Want | null; mirror(b: Record<string, Want>): void };
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); return true; } catch { return false; } },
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
  let remote: Record<string, Rec> | null = null, remoteWant: Record<string, Want> = {}, flushing = false, again = false;
  let saveBackup: SaveBackup | null = null, generation = 0, firstLogin = false;
  let mirrorFailed = false, readBlocked = false;
  let markerRetry: { uid: string | null; owner: string | null } | null = null;

  const who = (u: User) => ({ name: u.displayName || '', email: u.email || '', photo: u.photoURL || '' });
  function markerFailed(uid: string | null, owner: string | null) {
    ++generation;
    unsub?.(); unsub = null;
    markerRetry = { uid, owner };
    setState({ user: user && who(user), phase: 'error', msg: '계정 표시를 저장하지 못했어요. 브라우저 저장 공간과 권한을 확인하고 다시 시도해 주세요.' });
  }
  function retryMarker() {
    if (!markerRetry) return false;
    // 실패 당시의 두 표시가 그대로일 때만 재시도한다. 다른 탭이 전환한 계정은 건드리지 않는다.
    if (user && ls.get(K.uid) === markerRetry.uid && ls.get(K.synced) === markerRetry.owner) identify(user);
    return true;
  }
  // 다른 탭의 계정 전환은 Firebase 알림보다 먼저 저장소에 반영될 수 있다.
  function ownsCopy() {
    if (!user || markerRetry) return false;
    try {
      const owner = localStorage.getItem(K.synced);
      return localStorage.getItem(K.uid) === user.uid && (owner === user.uid || (firstLogin && !owner));
    } catch { return false; }
  }
  const clean = () => !flushing && !Object.keys(dirty.all()).length && !Object.keys(wdirty.all()).length;
  const idle = () => {
    if (!ownsCopy()) return;
    const issue = R().stored().issue;
    readBlocked = issue === 'blocked';
    if (issue) return setState({ phase: 'error', msg: issue === 'corrupt'
      ? '이 기기 기록이 손상돼 읽은 책 동기화를 멈췄어요. 백업 파일로 복구해 주세요.'
      : '읽은 책 기록에 접근할 수 없어요. 브라우저 저장 권한을 확인해 주세요.' });
    if (!clean()) return;
    if (mirrorFailed) setState({ phase: 'error', msg: '계정 기록을 이 기기에 저장하지 못했어요. 브라우저 저장 공간과 권한을 확인해 주세요.' });
    else setState({ phase: !navigator.onLine ? 'offline' : saveBackup ? 'synced' : 'syncing', msg: '' });
  };

  // 계정 기록 + 아직 못 올린 이 기기 변경 → 이 기기 사본
  function apply() {
    if (!remote || !ownsCopy()) return;
    const books: Record<string, Rec> = { ...remote };
    const local = R().stored().books;
    if (local) for (const k of Object.keys(dirty.all())) { if (local[k]) books[k] = local[k]; else delete books[k]; }
    mirrorFailed = !local || !R().mirror(books);
    const want: Record<string, Want> = { ...remoteWant };
    for (const k of Object.keys(wdirty.all())) { const x = W().get(k); if (x) want[k] = x; else delete want[k]; }
    W().mirror(want);
  }

  async function flush() {
    if (!ref || firstLogin || !ownsCopy()) return;
    if (flushing) { again = true; return; }
    const target = ref;
    flushing = true;
    try {
      do {
        again = false;
        // 읽을 수 없는 사본은 명시적인 삭제와 다르다. 첫 서버 응답 전 재전송도 보류한다.
        const local = R().stored().books;
        const sent = local ? dirty.all() : {}, keys = Object.keys(sent), wsent = wdirty.all(), wkeys = Object.keys(wsent);
        if (!keys.length && !wkeys.length) break;
        setState({ phase: navigator.onLine ? 'syncing' : 'offline' });
        const books: Record<string, unknown> = {}, want: Record<string, unknown> = {};
        if (local) for (const k of keys) books[k] = accountBook(local[k]);
        for (const k of wkeys) want[k] = W().get(k) ?? deleteField();
        // 바뀐 쪽만 보낸다. merge 에서 빈 맵({})을 보내면 그 칸이 통째로 비워진다
        if (!ownsCopy() || ref !== target) break;
        await setDoc(target, { ...(keys.length ? { books } : {}), ...(wkeys.length ? { want } : {}), upd: serverTimestamp() }, { merge: true });
        if (!ownsCopy() || ref !== target) break; // 새 계정의 같은 ISBN·횟수는 이 쓰기의 응답이 아니다.
        if (keys.length) dirty.clear(sent);
        if (wkeys.length) wdirty.clear(wsent);
      } while (again);
    } catch (e) {
      setState({ phase: 'error', msg: errMsg(e) });
      flushing = false;
      return;
    }
    flushing = false;
    if (again && ref !== target) flush(); else idle();
  }

  function watch() {
    if (retryMarker() || !user || !ref || !ownsCopy()) return;
    const session = ++generation, target = ref, uid = user.uid;
    unsub?.();
    saveBackup = null;
    setState({ user: who(user), ownerConflict: false, phase: navigator.onLine ? 'syncing' : 'offline', msg: '' });
    // 내용이 같은 캐시 → 서버 전환도 받아야 한다. 이전 계정·연결의 늦은 응답은 버린다.
    unsub = onSnapshot(target, { includeMetadataChanges: true }, (snap) => {
      if (session !== generation || !ownsCopy()) return;
      saveBackup = null;
      const confirmed = navigator.onLine && !snap.metadata.fromCache && !snap.metadata.hasPendingWrites;
      // 첫 로그인은 서버 기록을 받기 전까지 이 기기의 기록을 덮거나 올리지 않는다.
      if (firstLogin && !confirmed) return;
      const data = snap.data();
      const rb = (data?.books || {}) as Record<string, Rec>, rw = (data?.want || {}) as Record<string, Want>;
      const merge = firstLogin;
      if (merge) {
        const stored = R().stored();
        if (stored.issue === 'blocked') { idle(); return; }
        if (!ls.set(K.synced, uid)) { markerFailed(uid, null); return; }
        const up = Object.entries(stored.books || {}).filter(([k, x]) => !rb[k] || (x.at || 0) > (rb[k].at || 0)).map(([k]) => k);
        dirty.add(up);
        // 빌릴 책: 계정에 없는 것만 올리되, 담은 뒤에 다른 기기에서 이미 읽은 책은 올리지 않는다
        wdirty.add(Object.entries(W().all()).filter(([k, x]) => !rw[k] && !((rb[k]?.at || 0) > (x.at || 0))).map(([k]) => k));
        firstLogin = false;
      }
      remote = rb;
      remoteWant = rw;
      apply();
      if (confirmed && (mirrorFailed || JSON.stringify(remote) === JSON.stringify(R().all()))) {
        // 미리보기마다 이 함수를 기억한다. 서버가 다시 시도할 때도 같은 문서와 로컬 기록인지 확인한다.
        saveBackup = (books, current) => runTransaction(db, async (tx) => {
          const latest = await tx.get(target);
          if (!current() || !snapshotEqual(snap, latest)) return false;
          if (!Object.keys(books).length) return true; // 파일과 같으면 계정은 그대로 두고 손상된 사본만 복구한다.
          const updates = Object.fromEntries(Object.entries(books).map(([k, b]) => [k, accountBook(b as Rec)]));
          tx.set(target, { books: updates, upd: serverTimestamp() }, { merge: true });
          return true;
        });
      }
      if (merge || (readBlocked && !R().stored().issue)) flush(); else idle();
    }, (e) => {
      if (session !== generation) return;
      saveBackup = null;
      setState({ phase: 'error', msg: errMsg(e) });
    });
    flush();
  }

  function identify(u: User | null) {
    const previous = user?.uid;
    ++generation;
    markerRetry = null;
    saveBackup = null;
    mirrorFailed = readBlocked = false;
    unsub?.(); unsub = null; remote = null; remoteWant = {}; user = u; ref = null;
    const issue = R().stored().issue;
    // 소유 표시 자체를 읽지 못했을 때도 다른 계정으로 넘기거나 지우지 않는다.
    let owner, marker;
    try { owner = localStorage.getItem(K.synced); marker = localStorage.getItem(K.uid); }
    catch {
      readBlocked = true;
      setState({ user: null, ownerConflict: true, phase: 'error', msg: '브라우저 저장 권한을 확인해 주세요.' });
      return;
    }
    const marked = marker === 'pending' ? null : marker;
    if ((u && owner && owner !== u.uid) || (issue && (owner || marked) && (owner || marked) !== u?.uid) ||
        (!u && previous && ((owner && owner !== previous) || (marked && marked !== previous)))) {
      setState({ user: null, ownerConflict: true, phase: 'error', msg: '기존 계정으로 로그인해 읽은 책 기록을 확인해 주세요.' });
      return;
    }
    if (!u) {
      // 로그인이 풀린 기기: 표시만 지우고 이 기기 기록은 그대로 둔다(다음 로그인 때 다시 합친다)
      ls.del(K.uid); ls.del(K.synced);
      if (!issue) dirty.reset();
      wdirty.reset();
      setState({ user: null, ownerConflict: false, phase: 'out', msg: '' });
      return;
    }
    if (marker !== u.uid && !ls.set(K.uid, u.uid)) { markerFailed(marker, owner); return; }
    ref = doc(db, 'shelves', u.uid);
    firstLogin = ls.get(K.synced) !== u.uid;
    watch();
  }
  onAuthStateChanged(auth, identify);
  // card.js가 다른 탭의 사본을 화면에 반영하기 전에 소유 표시부터 확인한다.
  addEventListener('storage', (e) => {
    if (!user || !ref || markerRetry || ![K.uid, K.synced, 'ageshelf.read', null].includes(e.key)) return;
    if (!ownsCopy()) {
      ++generation;
      unsub?.(); unsub = null;
      saveBackup = null;
      setState({ ownerConflict: true, phase: 'checking', msg: '계정을 다시 확인하고 있어요.' });
    } else if (!unsub) watch();
  }, true);
  addEventListener('online', watch);
  addEventListener('offline', () => {
    saveBackup = null;
    if (user) setState({ phase: 'offline' });
  });

  return {
    flush,
    get recovery() {
      // 손상 원문은 바꾸지 않고, 서버가 확인한 책과 비교할 때만 복구를 허용한다.
      if (!saveBackup || !remote || !ownsCopy() || !navigator.onLine || flushing || Object.keys(wdirty.all()).length ||
          R().stored().issue !== 'corrupt') return null;
      return { books: remote, saveBackup };
    },
    recovered() { mirrorFailed = false; idle(); },
    // 같은 서버 문서의 알림이 더 오지 않아도 다음 편집·파일 선택 때 사본 저장을 재시도한다.
    retryMirror() {
      if (retryMarker()) return false;
      // 권한이 돌아오면 손상된 사본도 비교를 위한 계정 확인은 재개한다.
      const issue = R().stored().issue;
      if (readBlocked && navigator.onLine && issue !== 'blocked') {
        readBlocked = false;
        if (ref) watch(); else identify(user);
        return false;
      }
      if (user && !ownsCopy()) return false;
      if (issue === 'corrupt' || !mirrorFailed) return true;
      if (!saveBackup || !ownsCopy() || !navigator.onLine || !clean()) return false;
      apply();
      idle();
      return !mirrorFailed;
    },
    get saveBackup() {
      if (mirrorFailed || !saveBackup || !ownsCopy() || !navigator.onLine || !clean() ||
          JSON.stringify(remote) !== JSON.stringify(R().all())) return null;
      return saveBackup;
    },
    signIn() {
      setState({ msg: '' });
      // 팝업이 기본. 팝업이 막히는 브라우저면 이 창에서 로그인 페이지로 넘어갔다 돌아온다(돌아오면 ageshelf.uid 표시로 다시 불러와 이어 감)
      signInWithPopup(auth, provider).catch((e) => {
        if (e?.code === 'auth/popup-blocked' || e?.code === 'auth/operation-not-supported-in-this-environment') {
          if (!ls.get(K.uid)) ls.set(K.uid, 'pending');
          signInWithRedirect(auth, provider).catch((e2) => setState({ phase: 'error', msg: errMsg(e2) }));
        } else if (e?.code !== 'auth/popup-closed-by-user' && e?.code !== 'auth/cancelled-popup-request') {
          setState({ phase: user ? 'error' : 'out', msg: errMsg(e) });
        }
      });
    },
    async signOut() {
      if (retryMarker() || !ownsCopy()) return false;
      // 쓰기 중에는 다음 차례에 보낼 책도 아직 기기 사본에서 읽어야 한다.
      // 오프라인 쓰기를 기다리며 멈추지 않고, 저장이 끝난 뒤 다시 로그아웃하도록 한다.
      if (firstLogin || !clean()) {
        if (!firstLogin && !flushing && navigator.onLine) flush();
        return false;
      }
      ++generation;
      saveBackup = null;
      // 사본을 지울 수 없으면 다음 로그인에서 다른 계정과 합쳐지지 않도록 현재 계정을 유지한다.
      if (!R().clearAccount()) { watch(); return false; }
      unsub?.(); unsub = null;
      try { await signOut(auth); }   // onAuthStateChanged(null) 이 표시를 지운다
      catch (e) { watch(); throw e; }
      W().mirror({});
      return true;
    },
  };
}
