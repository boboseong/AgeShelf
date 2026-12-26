// site/에서 node --test tests/read-import*.test.mjs. 실제 동기화 코드에 가짜 계정·저장소만 연결한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const card = await read('public/js/card.js');
const modules = {};
for (const name of ['sync', 'firebase-sync']) {
  const source = await read('src/lib/' + name + '.ts');
  modules['./' + name] = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
const A = '9780000000001', B = '9780000000002', at = 1700000000000;
const old = { at, r: 2, updatedAt: at, memo: '옛 메모' };
const latest = { at, r: 5, updatedAt: at + 1, memo: '최신 메모' };
const backup = JSON.stringify({ books: { [A]: old, [B]: old } });

async function setup({ uid = 'one', first = false, local = {}, books = {} } = {}) {
  const data = new Map([['ageshelf.read', JSON.stringify({ v: 1, books: local })]]);
  if (uid) data.set('ageshelf.uid', uid);
  if (uid && !first) data.set('ageshelf.sync.uid', uid);
  const localStorage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  const window = new EventTarget(), document = new EventTarget(), navigator = { onLine: true };
  document.querySelectorAll = () => [];
  const context = createContext({ window, document, navigator, localStorage, CustomEvent, addEventListener: window.addEventListener.bind(window) });
  runInContext(card, context);
  const s = {
    data, localStorage, books, writes: [], read: window.AgeShelfRead,
    network(online) { navigator.onLine = online; window.dispatchEvent(new Event(online ? 'online' : 'offline')); },
    emit(meta) { s.receive(snapshot(meta)); },
    preview() { return s.read.previewImport(backup); },
    apply(plan) { return s.read.applyImport(plan, new Set()); },
  };
  function snapshot(meta) {
    const books = structuredClone(s.books);
    return { data: () => ({ books }), metadata: { fromCache: false, hasPendingWrites: false, ...meta } };
  }
  const deps = {
    '../firebase.config': { FIREBASE_CONFIG: {} },
    'firebase/app': { initializeApp() {} },
    'firebase/auth': {
      getAuth: () => ({}), GoogleAuthProvider: class { setCustomParameters() {} },
      onAuthStateChanged(_, fn) { s.auth = (id = uid) => fn(id ? { uid: id } : null); },
    },
    'firebase/firestore': {
      getFirestore() {}, doc: (_, path, uid) => ({ path, uid }),
      onSnapshot(ref, options, fn, fail) {
        assert.equal(options.includeMetadataChanges, true);
        s.receive = fn;
        s.fail = fail;
        return () => {};
      },
      serverTimestamp: () => at, snapshotEqual: (a, b) => isDeepStrictEqual(a.data(), b.data()),
      setDoc(ref, body) { s.writes.push({ ref, body, ordinary: true }); },
      async runTransaction(_, callback) {
        let write;
        const tx = {
          get: async () => { await s.onRead?.(); return snapshot(); },
          set: (ref, body, options) => { write = { ref, body, options }; },
        };
        let saved = await callback(tx);
        if (write && s.retry) {
          s.retry();
          write = undefined;
          saved = await callback(tx);
        }
        if (write) {
          s.writes.push(write);
          Object.assign(s.books, structuredClone(write.body.books));
          s.beforeAck?.();
        }
        return saved;
      },
    },
  };
  for (const [key, source] of Object.entries(modules)) {
    const exports = deps[key] = {};
    runInContext('(function(require, exports) {' + source + '})', context)(name => deps[name], exports);
  }
  await window.AgeShelfAuth.prepare();
  s.state = () => window.AgeShelfAuth.state;
  return s;
}

test('로그인 확인 중·첫 응답 전·캐시·미승인 쓰기에는 가져올 수 없고 서버 응답 뒤에만 비교한다', async () => {
  const s = await setup({ books: { [A]: latest } });
  assert.equal(s.preview(), false);
  await s.auth();
  assert.notEqual(s.state().phase, 'synced');
  assert.equal(s.preview(), false);
  s.emit({ fromCache: true });
  assert.equal(s.preview(), false);
  s.emit({ hasPendingWrites: true });
  assert.equal(s.preview(), false);
  s.emit();
  const plan = s.preview();
  assert.equal(s.state().phase, 'synced');
  assert.equal(plan.added.length, 1);
  assert.equal(plan.conflicts[0].newer, false);
  assert.equal(await s.apply(plan), 1);
  assert.deepEqual(s.books[A], latest);
  assert.equal(s.books[B].memo, old.memo);
  assert.equal(s.read.get(B).memo, old.memo);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].options.merge, true);
  assert.equal(s.data.has('ageshelf.sync.dirty'), false);
});

test('오프라인·재연결 초기·이전 연결의 응답은 무효이고 다시 연결해도 예전 미리보기는 적용하지 않는다', async () => {
  const s = await setup();
  await s.auth();
  s.emit();
  const plan = s.preview(), previous = s.receive;
  s.network(false);
  assert.equal(s.preview(), false);
  assert.equal(await s.apply(plan), -1);
  s.network(true);
  previous({ data: () => ({}), metadata: { fromCache: false, hasPendingWrites: false } });
  assert.equal(s.preview(), false);
  s.emit();
  assert.equal(await s.apply(plan), -1);
  s.emit({ fromCache: true });
  assert.equal(s.preview(), false);
  assert.deepEqual(s.writes, []);
  assert.equal(s.data.has('ageshelf.sync.dirty'), false);
});

test('첫 로그인 병합은 독서일을 따르며 다른 계정으로 전환하면 기존 미리보기를 거절한다', async () => {
  const later = { ...old, at: at + 5 };
  const s = await setup({ first: true, books: { [A]: latest, [B]: latest }, local: { [A]: old, [B]: later } });
  const login = s.auth();
  assert.equal(s.preview(), false);
  await login;
  assert.deepEqual(s.writes, []);
  s.emit();
  assert.deepEqual(Object.keys(s.writes[0].body.books), [B]);
  await Promise.resolve();
  s.books[B] = later;
  s.emit();
  assert.equal(s.read.get(A).memo, latest.memo);
  const plan = s.preview();
  s.data.set('ageshelf.uid', 'two');
  assert.equal(s.preview(), false);
  await s.auth('two');
  assert.equal(s.preview(), false);
  s.emit();
  assert.equal(await s.apply(plan), -1);
  assert.equal(s.writes.length, 1);
});

test('알림이 늦은 다른 기기의 수정·트랜잭션 재시도·처리 중 계정 변경 모두 파일 전체를 중단한다', async () => {
  for (const change of ['unseen', 'retry', 'signout']) {
    const s = await setup();
    await s.auth();
    s.emit();
    const plan = s.preview();
    if (change === 'unseen') s.books[A] = latest;
    if (change === 'retry') s.retry = () => { s.books[A] = latest; };
    if (change === 'signout') s.onRead = () => s.auth(null);
    assert.equal(await s.apply(plan), -1);
    assert.deepEqual(s.writes, []);
    assert.equal(s.read.get(B), null);
    assert.equal(s.data.has('ageshelf.sync.dirty'), false);
  }
});

test('이전 계정의 늦은 첫 로그인 응답은 현재 계정에 기록을 보내지 않는다', async () => {
  const s = await setup({ first: true, books: { [A]: latest }, local: { [A]: old } });
  await s.auth();
  const respond = s.receive;
  await s.auth('two');
  s.emit();
  respond({ data: () => ({}), metadata: { fromCache: false, hasPendingWrites: false } });
  assert.deepEqual(s.writes, []);
  assert.equal(s.data.get('ageshelf.sync.uid'), 'two');
  assert.equal(s.preview().conflicts[0].current.memo, latest.memo);
});

test('첫 로그인은 빈 캐시로 병합하지 않고 오프라인 실패 뒤 재연결 때 서버 기록과 비교한다', async () => {
  for (const offline of [true, false]) {
    const s = await setup({ first: true, books: { [A]: latest }, local: { [A]: old } });
    if (offline) s.network(false);
    await s.auth();
    s.receive({ data: () => ({ books: {} }), metadata: { fromCache: true, hasPendingWrites: false } });
    assert.equal(s.read.get(A).memo, old.memo);
    assert.notEqual(s.state().phase, 'synced');
    assert.equal(s.data.has('ageshelf.sync.uid'), false);
    assert.deepEqual(s.writes, []);
    if (offline) {
      const previous = s.receive;
      s.fail({ code: 'unavailable' });
      s.network(true);
      assert.notEqual(s.receive, previous);
    }
    assert.equal(s.preview(), false);
    s.emit();
    assert.equal(s.state().phase, 'synced');
    assert.equal(s.preview().conflicts[0].current.memo, latest.memo);
    assert.deepEqual(s.writes, []);
  }
});

test('계정 반영 뒤 응답 직전에 연결이 끊기면 기기 미반영을 알리고 재연결 때 사본을 받는다', async () => {
  const s = await setup();
  await s.auth();
  s.emit();
  s.beforeAck = () => s.network(false);
  assert.equal(await s.apply(s.preview()), -4);
  assert.equal(Object.keys(s.books).length, 2);
  assert.equal(s.read.count(), 0);
  s.network(true);
  s.emit();
  assert.equal(s.read.count(), 2);
  assert.equal(s.writes.length, 1);
});

test('계정 쓰기 실패는 로컬 저장이나 오프라인 재전송으로 대체하지 않는다', async () => {
  const s = await setup();
  await s.auth();
  s.emit();
  s.onRead = () => { throw new Error('offline'); };
  assert.equal(await s.apply(s.preview()), -3);
  assert.equal(s.read.count(), 0);
  assert.equal(s.data.has('ageshelf.sync.dirty'), false);
  assert.deepEqual(s.writes, []);
});

test('계정 응답과 사본 도착 순서에 관계없이 한 번만 전송하고 기기 저장 실패를 구분한다', async () => {
  for (const early of [true, false]) {
    for (const fail of [true, false]) {
      const s = await setup();
      await s.auth();
      s.emit();
      const plan = s.preview();
      if (early) s.beforeAck = () => s.emit();
      if (fail) s.localStorage.setItem = () => { throw new Error('quota'); };
      assert.equal(await s.apply(plan), fail ? -4 : 2);
      if (!early) s.emit();
      assert.equal(s.books[A].memo, old.memo);
      assert.equal(s.writes.length, 1);
      assert.equal(s.data.has('ageshelf.sync.dirty'), false);
    }
  }
});

test('계정 표식이 없는 기기에서는 오프라인에도 로컬 파일을 합친다', async () => {
  const s = await setup({ uid: null });
  await s.auth();
  s.network(false);
  assert.equal(s.apply(s.preview()), 2);
  assert.equal(s.read.get(A).memo, old.memo);
  assert.deepEqual(s.writes, []);
});
