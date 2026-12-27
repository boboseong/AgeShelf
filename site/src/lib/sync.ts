// 로그인 동기화 (PLAN 13) — 가벼운 시작부. Firebase SDK 는 무거워서 여기서 바로 부르지 않고,
// 로그인한 적이 있는 기기(ageshelf.uid)이거나 내 책 페이지가 로그인 버튼을 준비할 때만 ./firebase-sync 를 나눠 불러온다.
// 기록 자체는 늘 card.js 의 AgeShelfRead(localStorage)가 들고 있고, 로그인하면 그것이 계정 문서 shelves/{uid} 의 사본이 된다.
import { FIREBASE_CONFIG } from '../firebase.config';

export const K = { uid: 'ageshelf.uid', synced: 'ageshelf.sync.uid', dirty: 'ageshelf.sync.dirty', wdirty: 'ageshelf.sync.wdirty' };

export type AuthUser = { name: string; email: string; photo: string };
export type AuthState = {
  ready: boolean;          // 설정이 있어 로그인 기능을 쓸 수 있는지
  loaded: boolean;         // SDK 를 불러와 버튼을 누를 수 있는지
  user: AuthUser | null;
  ownerConflict?: boolean; // 다른 계정의 기기 사본은 표시하거나 내보내지 않는다.
  phase: 'out' | 'checking' | 'syncing' | 'synced' | 'offline' | 'error';
  msg?: string;
};

const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch (e) {} },
  del: (k: string) => { try { localStorage.removeItem(k); } catch (e) {} },
};

// 계정에 아직 못 올린 책: { isbn: 바뀐 횟수 }. 올리는 사이에 또 바뀌면 횟수가 달라져 지우지 않는다
const pending = (key: string) => ({
  all(): Record<string, number> { try { return JSON.parse(ls.get(key) || '{}') || {}; } catch (e) { return {}; } },
  add(list: string[]) { if (!list.length) return; const d = this.all(); for (const k of list) d[k] = (d[k] || 0) + 1; ls.set(key, JSON.stringify(d)); },
  clear(sent: Record<string, number>) { const d = this.all(); for (const [k, n] of Object.entries(sent)) if (d[k] === n) delete d[k]; ls.set(key, JSON.stringify(d)); },
  reset() { ls.del(key); },
});
export const dirty = pending(K.dirty);     // 읽은 책
export const wdirty = pending(K.wdirty);   // 빌릴 책 (PLAN 14)

let state: AuthState = { ready: !!FIREBASE_CONFIG, loaded: false, user: null, phase: ls.get(K.uid) ? 'checking' : 'out' };
export function setState(p: Partial<AuthState>) {
  const hidden = !!state.ownerConflict;
  state = { ...state, ...p };
  document.dispatchEvent(new CustomEvent('ageshelf:auth', { detail: state }));
  if (hidden !== !!state.ownerConflict) document.dispatchEvent(new CustomEvent('ageshelf:read'));
}

// 계정 백업은 미리보기 때 확인한 서버 문서가 그대로일 때만 쓴다.
export type SaveBackup = (books: Record<string, unknown>, current: () => boolean) => Promise<boolean>;
type Engine = {
  signIn(): void; signOut(): Promise<boolean>; flush(): void; retryMirror(): boolean;
  readonly saveBackup: SaveBackup | null;
  readonly recovery: { books: Record<string, unknown>; saveBackup: SaveBackup } | null;
  recovered(): void;
};
let engine: Engine | null = null;
let loading: Promise<Engine | null> | null = null;
function load(): Promise<Engine | null> {
  if (!FIREBASE_CONFIG) return Promise.resolve(null);
  loading ??= import('./firebase-sync')
    .then((m) => { engine = m.start(FIREBASE_CONFIG!); setState({ loaded: true }); return engine; })
    .catch(() => { setState({ phase: 'error', msg: '로그인 기능을 불러오지 못했어요' }); return null; });
  return loading;
}

// 이 기기에서 기록이 바뀌면(detail.changed) 로그인 중일 때 올릴 목록에 넣는다
document.addEventListener('ageshelf:read', (e) => {
  const ch = (e as CustomEvent).detail?.changed as string[] | undefined;
  if (!ch || !ls.get(K.uid)) return;
  dirty.add(ch);
  engine?.flush();
});

document.addEventListener('ageshelf:want', (e) => {
  const ch = (e as CustomEvent).detail?.changed as string[] | undefined;
  if (!ch || !ls.get(K.uid)) return;
  wdirty.add(ch);
  engine?.flush();
});

(window as any).AgeShelfAuth = {
  get state() { return state; },
  retryMirror: () => engine?.retryMirror(),
  get saveBackup() { return state.user && state.phase === 'synced' ? engine?.saveBackup : null; },
  get recovery() { return state.user ? engine?.recovery : null; },
  recovered: () => engine?.recovered(),
  prepare: () => load(),                               // 내 책: 버튼을 누르는 순간 팝업이 막히지 않게 미리 불러 둔다
  signIn: () => { if (engine) engine.signIn(); else load().then((en) => en?.signIn()); },
  signOut: () => engine?.signOut(),
};

if (FIREBASE_CONFIG && ls.get(K.uid)) load();
