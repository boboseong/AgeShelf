// site/에서 node --test tests/read-import*.test.mjs. 실제 동기화 코드에 가짜 계정·저장소만 연결한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const card = await read('public/js/card.js');
const dialog = (await read('src/components/ReadImport.astro')).match(/<script is:inline>([\s\S]*?)<\/script>/)[1];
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

function mergeBooks(books, patches) {
  for (const [isbn, patch] of Object.entries(structuredClone(patches))) {
    const book = { ...books[isbn], ...patch };
    if (book.updatedAt === null) delete book.updatedAt; // 가짜 deleteField()
    books[isbn] = book;
  }
}

async function setup({ uid = 'one', first = false, local = {}, books = {} } = {}) {
  const data = new Map([['ageshelf.read', JSON.stringify({ v: 1, books: local })]]);
  if (uid) data.set('ageshelf.uid', uid);
  if (uid && !first) data.set('ageshelf.sync.uid', uid);
  const localStorage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  const window = new EventTarget(), document = new EventTarget(), navigator = { onLine: true };
  document.querySelectorAll = () => [];
  const URL = { createObjectURL(blob) { s.download = blob; return 'blob:test'; }, revokeObjectURL() {} };
  const context = createContext({ window, document, navigator, localStorage, CustomEvent, Blob, URL, setTimeout: f => f(), addEventListener: window.addEventListener.bind(window) });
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
      getAuth: () => ({}), GoogleAuthProvider: class { setCustomParameters() {} }, signOut: () => s.auth(null),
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
      serverTimestamp: () => at, deleteField: () => null, snapshotEqual: (a, b) => isDeepStrictEqual(a.data(), b.data()),
      setDoc(ref, body) { s.writes.push({ ref, body, ordinary: true }); return s.onWrite?.(body); },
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
          mergeBooks(s.books, write.body.books);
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
  s.signOut = () => window.AgeShelfAuth.signOut();
  s.dialog = () => {
    // 실제 미리보기 스크립트가 쓰는 요소와 파일 선택 이벤트만 흉내 낸다.
    class Element extends EventTarget {
      open = false;
      children = [];
      click() { if (this.download && s.denyDownload) throw new Error('download denied'); this.dispatchEvent(new Event('click')); }
      querySelector(k) { return this[k] ??= new Element(); }
      querySelectorAll(k) { return k === 'span' ? [{}, {}] : this.children.map(row => row.input).filter(box => box.checked); }
      appendChild(el) { this.children.push(el); }
      replaceChildren() { this.children = []; }
      showModal() { this.open = true; }
      close() { this.open = false; this.dispatchEvent(new Event('close')); }
    }
    const root = new Element(), $ = id => root.querySelector(id);
    document.getElementById = $;
    document.createElement = () => new Element();
    $('shCompareRow').content = { cloneNode: () => new Element() };
    window.AgeShelfReadToast = message => { s.message = message; };
    runInContext(dialog, context);
    s.select = async () => {
      $('shFile').files = [{ text: async () => backup }];
      $('shFile').dispatchEvent(new Event('change'));
      await new Promise(setImmediate);
    };
    s.notify = () => deps['./sync'].setState({ loaded: true });
    s.storage = key => window.dispatchEvent(Object.assign(new Event('storage'), { key }));
    return $;
  };
  return s;
}

const broken = '{"v":1,"books":{"9780000000001":{"memo":"원본';
const dirtyA = JSON.stringify({ [A]: 1 });
const tick = () => new Promise(setImmediate);

test('손상된 기기 기록은 일반 저장·사본·삭제·잘못된 파일로 덮지 않고 원문 저장과 확인 후에만 교체한다', async () => {
  const s = await setup({ uid: null, local: { [A]: old } }), $ = s.dialog();
  await s.auth();
  assert.equal(s.read.count(), 1); // 손상 전 캐시가 있어도 보호한다.
  s.data.set('ageshelf.read', broken);
  assert.equal(s.read.stored().issue, 'corrupt');
  assert.equal(s.read.set(B, 2), false);
  assert.equal(s.read.memo(A, '수정'), false);
  assert.equal(s.read.remove(A), false);
  assert.equal(s.read.mirror({}), false);
  assert.equal(s.read.clearAccount(), false);
  assert.equal(s.read.previewImport('{"books":{}}'), null);
  assert.equal(s.read.previewImport('{"books":{"9780000000001":{"r":0}}}'), null);
  const plan = s.preview();
  assert.equal(s.read.applyImport(plan, new Set(), undefined, true), -6);
  await s.select();
  assert.equal($('shRecovery').hidden, false);
  assert.equal($('shApply').disabled, true);
  s.denyDownload = true;
  $('shOriginal').click();
  assert.equal($('shConfirm').disabled, true);
  assert.match($('shImportError').textContent, /내려받지 못/);
  s.denyDownload = false;
  $('shOriginal').click();
  assert.equal(await s.download.text(), broken);
  assert.equal($('shApply').disabled, true);
  $('shCancel').click();
  assert.equal(s.data.get('ageshelf.read'), broken);
  await s.select();
  assert.equal($('shConfirm').disabled, true);
  $('shOriginal').click();
  $('shConfirm').checked = true;
  $('shConfirm').dispatchEvent(new Event('change'));
  assert.equal($('shApply').disabled, false);
  const write = s.localStorage.setItem;
  s.localStorage.setItem = () => { throw new Error('quota'); };
  $('shApply').click();
  assert.equal(s.data.get('ageshelf.read'), broken);
  assert.equal($('shPreview').open, true);
  s.localStorage.setItem = write;
  $('shApply').click();
  assert.equal(s.read.get(B).memo, old.memo);
  assert.equal($('shPreview').open, false);
  assert.deepEqual([...s.data.keys()], ['ageshelf.read']);
});

test('이전 로그인에서 읽기 거부·손상·키 누락 시 첫 응답 전후 미전송을 삭제로 보내지 않고 정상 삭제는 전송한다', async () => {
  for (const issue of ['blocked', 'corrupt', null, 0, false, 'missing', 'deleted']) {
    const s = await setup({ books: { [A]: latest } });
    s.data.set('ageshelf.sync.dirty', dirtyA);
    const get = s.localStorage.getItem;
    if (issue === 'blocked') s.localStorage.getItem = k => { if (k === 'ageshelf.read') throw new Error('denied'); return get(k); };
    if (issue === 'corrupt') s.data.set('ageshelf.read', broken);
    if (!issue) s.data.set('ageshelf.read', JSON.stringify({ books: { [A]: issue } }));
    if (issue === 'missing') s.data.delete('ageshelf.read');
    await s.auth();
    if (issue === 'deleted') {
      assert.equal(s.writes[0].body.books[A], null);
      continue;
    }
    assert.equal(s.preview(), false);
    assert.equal(s.read.stored().issue, issue === 'blocked' ? 'blocked' : 'corrupt');
    assert.deepEqual(s.writes, []);
    s.emit({ fromCache: true });
    assert.equal(s.preview(), false);
    s.emit();
    assert.equal(s.state().phase, 'error');
    assert.equal(await s.signOut(), false);
    assert.equal(s.data.get('ageshelf.sync.dirty'), dirtyA);
    assert.deepEqual(s.writes, []);
    if (issue === 'blocked') {
      assert.equal(s.preview(), false);
      assert.equal(s.read.set(A, 3), false);
      assert.match(s.state().msg, /권한/);
    } else if (issue === 'missing') {
      s.dialog();
      const plan = s.preview();
      assert.equal(s.read.downloadOriginal(plan), true);
      assert.equal(await s.download.text(), dirtyA);
      assert.equal(await s.read.applyImport(plan, new Set(), undefined, true), 1);
      assert.equal(s.read.get(A).r, 5);
      assert.deepEqual(Object.keys(s.writes[0].body.books), [B]);
    } else {
      assert.match(s.state().msg, /손상/);
      assert.equal(s.data.get('ageshelf.read'), !issue ? JSON.stringify({ books: { [A]: issue } }) : broken);
    }
  }
});

test('읽기 권한이 돌아오면 파일 선택이 첫 로그인 병합과 미전송 기록 확인을 재시도한다', async () => {
  for (const first of [true, false]) {
    const local = { ...old, at: at + 3, updatedAt: at + 3 };
    const s = await setup({ first, local: { [A]: local }, books: { [A]: latest } });
    if (!first) s.data.set('ageshelf.sync.dirty', dirtyA);
    const get = s.localStorage.getItem;
    s.localStorage.getItem = k => { if (k === 'ageshelf.read') throw new Error('denied'); return get(k); };
    await s.auth();
    s.emit();
    assert.equal(s.read.canImport(), false);
    assert.deepEqual(s.writes, []);
    s.localStorage.getItem = get;
    s.onWrite = body => mergeBooks(s.books, body.books);
    assert.equal(s.read.canImport(), false);
    if (first) {
      s.emit({ fromCache: true });
      assert.deepEqual(s.writes, []);
      s.emit();
    }
    await tick();
    s.emit();
    assert.equal(s.writes.length, 1);
    assert.deepEqual(s.books[A], local);
    assert.equal(s.read.canImport(), true);
    assert.equal(s.preview().conflicts[0].current.at, local.at);
  }
});

test('계정 표시 없이 미전송 목록만 남으면 익명 인증 알림과 다음 로그인도 삭제하지 않는다', async () => {
  const s = await setup({ uid: null, books: { [A]: latest } });
  s.data.delete('ageshelf.read');
  s.data.set('ageshelf.sync.dirty', dirtyA);
  await s.auth(null);
  assert.equal(s.read.stored().issue, 'corrupt');
  assert.equal(s.data.get('ageshelf.sync.dirty'), dirtyA);
  assert.equal(s.read.set(B, 2), false);
  await s.auth('two');
  s.emit();
  assert.equal(s.data.get('ageshelf.sync.dirty'), dirtyA);
  assert.equal(s.data.has('ageshelf.read'), false);
  assert.deepEqual(s.writes, []);
});

test('권한 회복 뒤 손상이 드러나도 첫 로그인·기존 계정 확인은 재개하고 원본을 유지한다', async () => {
  for (const first of [true, false]) {
    const s = await setup({ first, books: { [A]: latest } });
    s.data.set('ageshelf.read', broken);
    s.data.set('ageshelf.sync.dirty', dirtyA);
    const get = s.localStorage.getItem;
    s.localStorage.getItem = k => { if (!first || k === 'ageshelf.read') throw new Error('denied'); return get(k); };
    await s.auth();
    if (first) s.emit();
    assert.equal(s.read.canImport(), false);
    s.localStorage.getItem = get;
    assert.equal(first ? s.read.canImport() : s.preview(), false);
    s.emit({ fromCache: true });
    assert.equal(s.preview(), false);
    s.emit();
    assert.equal(s.read.canImport(), true);
    assert.equal(s.preview().conflicts[0].current.r, 5);
    assert.equal(s.data.get('ageshelf.read'), broken);
    assert.equal(s.data.get('ageshelf.sync.dirty'), dirtyA);
    assert.deepEqual(s.writes, []);
  }
});

test('다른 탭 계정 전환 직후 이전 계정의 재연결·늦은 응답·로그아웃은 새 계정 사본과 미전송 목록을 건드리지 않는다', async () => {
  for (const mode of ['online', 'ack', 'snapshot', 'signOut']) {
    const s = await setup({ books: { [A]: old } });
    await s.auth();
    s.emit();
    let ack;
    if (mode === 'ack') {
      s.onWrite = () => new Promise(resolve => { ack = resolve; });
      assert.equal(s.read.set(A, 3), true);
    }
    if (mode === 'online') s.network(false);
    s.data.set('ageshelf.uid', 'two');
    s.data.set('ageshelf.sync.uid', 'two');
    const next = JSON.stringify({ v: 1, books: { [B]: latest } });
    s.data.set('ageshelf.read', next);
    if (mode !== 'signOut') s.data.set('ageshelf.sync.dirty', JSON.stringify({ [A]: 1, [B]: 1 }));
    const pending = s.data.get('ageshelf.sync.dirty');
    if (mode === 'online') s.network(true);
    if (mode === 'ack') ack();
    if (mode === 'snapshot') s.emit();
    if (mode === 'signOut') assert.equal(await s.signOut(), false);
    await tick();
    assert.equal(s.writes.length, mode === 'ack' ? 1 : 0);
    assert.equal(s.data.get('ageshelf.read'), next);
    assert.equal(s.data.get('ageshelf.sync.dirty'), pending);
    assert.equal(s.data.get('ageshelf.uid'), 'two');
    assert.equal(s.read.canImport(), false);
  }
});

test('첫 로그인 표시 저장이 실패하면 같은 소유일 때만 재시도하고 처음 병합을 한 번만 보낸다', async () => {
  for (const key of ['ageshelf.uid', 'ageshelf.sync.uid']) for (const switched of [false, true]) {
    const local = { ...old, at: at + 2, updatedAt: at + 2 };
    const s = await setup({ uid: null, local: { [A]: local }, books: { [A]: latest } });
    const write = s.localStorage.setItem;
    s.localStorage.setItem = (k, v) => { if (k === key) throw new Error('quota'); write(k, v); };
    await s.auth('one');
    if (key === 'ageshelf.sync.uid') s.emit();
    assert.equal(s.state().phase, 'error');
    assert.equal(s.read.get(A).at, local.at);
    assert.deepEqual(s.writes, []);
    assert.equal(s.data.has('ageshelf.sync.dirty'), false);
    s.localStorage.setItem = write;
    if (switched) {
      s.data.set('ageshelf.uid', 'two');
      s.data.set('ageshelf.sync.uid', 'two');
      s.network(true);
      assert.equal(s.read.canImport(), false);
      assert.equal(await s.signOut(), false);
      assert.equal(s.data.get('ageshelf.uid'), 'two');
      assert.deepEqual(s.writes, []);
      continue;
    }
    s.onWrite = body => mergeBooks(s.books, body.books);
    if (key === 'ageshelf.uid') s.network(true);
    else assert.equal(s.read.canImport(), false);
    s.emit({ fromCache: true });
    assert.deepEqual(s.writes, []);
    s.emit();
    await tick();
    s.emit();
    assert.equal(s.writes.length, 1);
    assert.deepEqual(s.books[A], local);
    assert.equal(s.read.canImport(), true);
    assert.equal(await s.signOut(), true);
  }
});

test('계정 소유가 충돌할 때만 기존 사본을 숨기고 원래 계정 복귀와 정상 로그아웃을 허용한다', async () => {
  const s = await setup({ books: { [A]: latest } });
  await s.auth();
  s.emit();
  const saved = s.data.get('ageshelf.read');
  await s.auth('two');
  assert.equal(s.state().ownerConflict, true);
  assert.equal(s.read.count(), 0);
  assert.equal(s.read.get(A), null);
  assert.equal(s.read.exportText(), null);
  assert.equal(s.read.canImport(), false);
  assert.equal(s.read.set(A, 2), false);
  assert.equal(s.data.get('ageshelf.read'), saved);
  await s.auth('one');
  s.emit();
  assert.equal(s.read.get(A).memo, latest.memo);
  assert.equal(await s.signOut(), true);
  s.books = {};
  await s.auth('two');
  s.emit();
  assert.equal(s.read.count(), 0);
  assert.equal(s.read.canImport(), true);
  assert.deepEqual(s.writes, []);
});

test('인증 알림 전 다른 탭의 계정 사본과 소유 확인이 거부된 캐시는 표시·내보내지 않는다', async () => {
  for (const blocked of [false, true]) {
    const s = await setup({ books: { [A]: old } });
    s.dialog();
    await s.auth();
    s.emit();
    assert.equal(s.read.get(A).memo, old.memo);
    const get = s.localStorage.getItem;
    if (blocked) {
      s.localStorage.getItem = () => { throw new Error('denied'); };
      await s.auth('two');
    } else {
      s.data.set('ageshelf.uid', 'two');
      s.data.set('ageshelf.sync.uid', 'two');
      s.data.set('ageshelf.read', JSON.stringify({ v: 1, books: { [B]: latest } }));
      s.storage('ageshelf.uid');
      assert.equal(s.read.exportText(), null);
      s.storage('ageshelf.read');
    }
    assert.equal(s.read.get(A), null);
    assert.equal(s.read.get(B), null);
    assert.equal(s.read.exportText(), null);
    assert.equal(s.read.canImport(), false);
    s.localStorage.getItem = get;
    if (!blocked) s.books = { [B]: latest };
    await s.auth(blocked ? 'one' : 'two');
    s.emit();
    assert.equal(s.read.get(blocked ? A : B).memo, blocked ? old.memo : latest.memo);
    assert.equal(s.read.canImport(), true);
    assert.deepEqual(s.writes, []);
  }
});

test('복구 도중 계정에만 반영됐으면 원본과 변경 목록을 지키고, 다음 확인은 계정에 중복 전송하지 않는다', async () => {
  const s = await setup({ books: { [A]: latest } }), $ = s.dialog();
  s.data.set('ageshelf.read', broken);
  s.data.set('ageshelf.sync.dirty', dirtyA);
  await s.auth();
  s.emit();
  const write = s.localStorage.setItem;
  s.localStorage.setItem = (k, v) => { if (k === 'ageshelf.read') throw new Error('quota'); write(k, v); };
  for (const retry of [false, true]) {
    await s.select();
    $('shOriginal').click();
    $('shConfirm').checked = true;
    $('shConfirm').dispatchEvent(new Event('change'));
    if (retry) assert.equal($('shApply').textContent, '계정 기록으로 기기 복구');
    $('shApply').click();
    await tick();
    assert.equal(s.writes.length, 1);
    if (!retry) {
      assert.match(s.message, /이 기기에는 적용되지/);
      assert.equal(s.data.get('ageshelf.read'), broken);
      assert.equal(s.data.get('ageshelf.sync.dirty'), dirtyA);
      s.localStorage.setItem = write;
      s.emit();
    }
  }
  assert.equal(s.read.get(A).r, 5);
  assert.equal(s.read.get(B).memo, old.memo);
  assert.equal(s.data.get('ageshelf.sync.dirty'), '{}');
});

test('손상 복구는 확인된 계정과 비교하고 선택한 변경만 전송한다. 먼저 도착한 서버 사본도 보존한다', async () => {
  const C = '9780000000003';
  for (const early of [true, false]) {
    const s = await setup({ first: !early, books: { [A]: latest, [C]: latest } }), $ = s.dialog();
    s.data.set('ageshelf.read', broken);
    s.data.set('ageshelf.sync.dirty', dirtyA);
    await s.auth();
    s.emit({ fromCache: true });
    assert.equal(s.preview(), false);
    s.emit();
    assert.equal(s.read.canImport(), true);
    assert.equal(s.preview().conflicts[0].current.r, 5);
    await s.select();
    $('shOriginal').click();
    $('shConfirm').checked = true;
    $('shConfirm').dispatchEvent(new Event('change'));
    assert.equal(s.data.get('ageshelf.read'), broken);
    if (early) s.beforeAck = () => s.emit();
    $('shApply').click();
    await tick();
    assert.equal(s.writes.length, 1);
    assert.deepEqual(Object.keys(s.writes[0].body.books), [B]);
    assert.deepEqual(s.books[A], latest);
    assert.equal(s.read.get(A).r, 5);
    assert.equal(s.read.get(C).r, 5);
    assert.equal(s.read.get(B).memo, old.memo);
    assert.equal(s.data.get('ageshelf.sync.dirty'), '{}');
    assert.equal(s.state().phase, 'synced');
    assert.equal(await s.signOut(), true);
    assert.equal([...s.data.values()].some(v => v.includes('원본')), false);
  }
});

test('손상 복구 중 원본·계정·서버·연결이 바뀌면 원본과 보류 중인 변경을 지킨다', async () => {
  for (const change of ['raw', 'account', 'logout', 'remote', 'offline', 'dirty']) {
    const s = await setup({ books: { [A]: latest } });
    s.dialog();
    s.data.set('ageshelf.read', broken);
    s.data.set('ageshelf.sync.dirty', dirtyA);
    await s.auth();
    s.emit();
    const plan = s.preview();
    assert.equal(s.read.downloadOriginal(plan), true);
    assert.equal(await s.apply(plan), -6);
    if (change === 'raw') s.data.set('ageshelf.read', broken + '추가');
    if (change === 'account' || change === 'logout') {
      await s.auth(change === 'account' ? 'two' : null);
      assert.equal(s.read.canImport(), false);
      assert.equal(s.data.get('ageshelf.uid'), 'one');
    }
    if (change === 'remote') s.books[B] = latest;
    if (change === 'offline') s.network(false);
    if (change === 'dirty') s.data.set('ageshelf.sync.dirty', '{"other":1}');
    assert.equal(await s.read.applyImport(plan, new Set(), undefined, true), -1);
    assert.deepEqual(s.writes, []);
    assert.ok(s.data.get('ageshelf.read').startsWith(broken));
    if (change !== 'dirty') assert.equal(s.data.get('ageshelf.sync.dirty'), dirtyA);
  }
});

test('미리보기는 로그인 확인과 동기화를 구분하고, 같은 인증 알림에는 비교와 선택을 유지한다', async () => {
  const s = await setup({ books: { [A]: latest } }), $ = s.dialog();
  await s.select();
  assert.match(s.message, /로그인.*확인/);
  await s.auth();
  await s.select();
  assert.match(s.message, /동기화/);
  assert.equal($('shPreview').open, false);
  s.emit();
  await s.select();
  assert.match($('shSyncNote').textContent, /로그인한 계정/);
  $('shConflicts').children[0].input.checked = true;
  $('shConflicts').dispatchEvent(new Event('change'));
  s.notify();
  assert.equal($('shPreview').open, true);
  assert.equal($('shConflicts').children[0].input.checked, true);
  assert.equal($('shApply').textContent, '2권 적용');
  s.network(false);
  assert.equal($('shPreview').open, false);
  assert.equal($('shApply').disabled, true);
  assert.match(s.message, /인터넷/);
  assert.deepEqual(s.writes, []);
});

test('오프라인 익명은 기기 저장을 안내하고 다른 탭 계정 변경·로그인·로그아웃·재동기화는 미리보기를 닫는다', async () => {
  for (const change of ['storage', 'signIn', 'signOut', 'switch', 'sync']) {
    const local = change === 'storage' || change === 'signIn';
    const s = await setup({ uid: local ? null : 'one' }), $ = s.dialog();
    await s.auth();
    if (local) s.network(false); else s.emit();
    await s.select();
    assert.equal($('shPreview').open, true);
    if (local) assert.match($('shSyncNote').textContent, /이 기기에만/);
    if (change === 'storage') {
      s.data.set('ageshelf.uid', 'two');
      s.storage('ageshelf.uid');
    } else if (change === 'sync') s.emit({ fromCache: true });
    else await s.auth(change === 'signOut' ? null : 'two');
    assert.equal($('shPreview').open, false);
    assert.equal($('shApply').disabled, true);
    assert.equal($('shSyncNote').textContent, '');
    assert.deepEqual(s.writes, []);
  }
});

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

test('실패한 일반 저장은 계정 변경으로 보내지 않고 같은 입력 재시도만 한 번 보낸다', async () => {
  const s = await setup({ local: { [A]: old }, books: { [A]: old } });
  await s.auth();
  s.emit();
  const write = s.localStorage.setItem;
  s.localStorage.setItem = (k, v) => { if (k === 'ageshelf.read') throw new Error('quota'); write(k, v); };
  assert.equal(s.read.set(A, 4), false);
  assert.equal(s.read.memo(A, '새 메모'), false);
  assert.equal(s.read.remove(A), false);
  assert.equal(s.read.put(B, latest), false);
  assert.deepEqual(s.writes, []);
  assert.equal(s.data.has('ageshelf.sync.dirty'), false);
  s.localStorage.setItem = write;
  assert.equal(s.read.memo(A, '새 메모'), true);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].body.books[A].memo, '새 메모');
  assert.equal(s.writes[0].body.books[A].r, old.r);
});

test('계정 사본 저장 실패 뒤 동일 응답을 받거나 다시 파일을 열면 최신 기록과 비교하고 복원한다', async () => {
  for (const resend of [true, false]) {
    const s = await setup({ local: { [A]: old }, books: { [A]: latest } });
    await s.auth();
    const write = s.localStorage.setItem;
    s.localStorage.setItem = () => { throw new Error('quota'); };
    s.emit();
    assert.equal(s.state().phase, 'error');
    assert.equal(s.read.get(A).memo, old.memo);
    assert.equal(s.preview(), false);
    assert.deepEqual(s.writes, []);
    s.localStorage.setItem = write;
    if (resend) {
      s.emit();
      assert.equal(s.read.get(A).memo, latest.memo);
    }
    const plan = s.preview();
    assert.equal(s.state().phase, 'synced');
    assert.equal(plan.conflicts[0].current.memo, latest.memo);
    assert.equal(await s.apply(plan), 1);
    assert.equal(s.writes.length, 1);
    assert.deepEqual(s.books[A], latest);
    assert.equal(s.books[B].memo, old.memo);
  }
});

test('로그아웃은 저장 공간이 부족해도 이 기기의 계정 사본을 지운다', async () => {
  const s = await setup({ books: { [A]: latest } });
  await s.auth();
  s.emit();
  s.localStorage.setItem = () => { throw new Error('quota'); };
  assert.equal(await s.signOut(), true);
  assert.equal(s.data.has('ageshelf.read'), false);
  assert.equal(s.read.count(), 0);
  assert.deepEqual(s.writes, []);
});

test('사본 재시도로 대상이 바뀌면 옛 기록 삭제·별점·메모를 중단하고 다음 작업부터 복구된 기록을 쓴다', async () => {
  for (const [initial, action, value] of [
    [old, 'remove'], [old, 'set', 3], [null, 'set', 4], [old, 'memo', '새 입력'],
  ]) {
    const s = await setup({ local: initial ? { [A]: initial } : {}, books: { [A]: latest } });
    await s.auth();
    const write = s.localStorage.setItem;
    s.localStorage.setItem = () => { throw new Error('quota'); };
    s.emit();
    s.localStorage.setItem = write;
    assert.equal(s.read[action](A, value), null);
    assert.deepEqual(s.writes, []);
    assert.equal(s.read.get(A).memo, latest.memo);
    const keep = s.read.get(A);
    assert.equal(s.read.remove(A), true);
    const undo = s.read.undo(A, keep);
    await Promise.resolve();
    assert.equal(undo(), true);
    assert.deepEqual(s.writes.at(-1).body.books[A], latest);
  }
});

test('실패한 되돌리기 재시도 전에 다른 기기에서 다시 저장한 책은 덮지 않는다', async () => {
  const s = await setup({ books: { [A]: old } });
  await s.auth();
  s.emit();
  assert.equal(s.read.remove(A), true);
  const undo = s.read.undo(A, old);
  await Promise.resolve();
  const write = s.localStorage.setItem;
  s.localStorage.setItem = () => { throw new Error('quota'); };
  assert.equal(undo(), false);
  s.localStorage.setItem = write;
  s.books[A] = latest;
  s.emit();
  assert.equal(undo(), null);
  assert.equal(s.read.get(A).memo, latest.memo);
  assert.equal(s.writes.length, 1);
});

test('로그아웃 때 삭제가 거부되면 빈 사본을 저장하고 둘 다 실패하면 계정을 유지한다', async () => {
  for (const blocked of [false, true]) {
    const s = await setup({ books: { [A]: latest } });
    await s.auth();
    s.emit();
    const remove = s.localStorage.removeItem;
    s.localStorage.removeItem = k => { if (k === 'ageshelf.read') throw new Error('denied'); remove(k); };
    if (blocked) s.localStorage.setItem = () => { throw new Error('denied'); };
    assert.equal(await s.signOut(), !blocked);
    assert.equal(!!s.state().user, blocked);
    assert.equal(s.read.count(), blocked ? 1 : 0);
    assert.equal(s.data.has('ageshelf.uid'), blocked);
  }
});

test('로그아웃은 진행 중인 쓰기와 다음 변경까지 끝나야 사본을 지우며 후속 별점을 삭제로 보내지 않는다', async () => {
  const s = await setup();
  await s.auth();
  s.emit();
  let ack;
  s.onWrite = () => new Promise(resolve => { ack = resolve; });
  s.read.set(A, 3);
  s.read.set(B, 5);
  assert.equal(await s.signOut(), false);
  assert.equal(s.writes.length, 1);
  assert.equal(s.read.rating(B), 5);
  ack();
  await new Promise(setImmediate);
  assert.equal(s.writes[1].body.books[B].r, 5);
  assert.equal(await s.signOut(), false);
  assert.equal(s.read.count(), 2);
  ack();
  await new Promise(setImmediate);
  assert.equal(await s.signOut(), true);
  assert.equal(s.read.count(), 0);
  assert.equal(s.writes.length, 2);
});

test('실패한 계정 쓰기가 남아 있으면 로그인을 유지하고 연결 회복 뒤 재전송한다', async () => {
  const s = await setup();
  await s.auth();
  s.emit();
  s.onWrite = () => Promise.reject(new Error('offline'));
  s.read.set(A, 5);
  await new Promise(setImmediate);
  s.network(false);
  assert.equal(await s.signOut(), false);
  assert.ok(s.state().user);
  assert.equal(s.read.rating(A), 5);
  assert.equal(JSON.parse(s.data.get('ageshelf.sync.dirty'))[A], 1);
  s.onWrite = null;
  s.network(true);
  await Promise.resolve();
  assert.equal(s.writes[1].body.books[A].r, 5);
  assert.equal(await s.signOut(), true);
});

test('시각 확인을 거친 계정 복구본에는 예전 수정 시각이 남지 않고 다음 백업에서도 자동 선택되지 않는다', async () => {
  const s = await setup({ books: { [A]: latest } });
  await s.auth();
  s.emit();
  const future = Date.now() + 86400000;
  const plan = s.read.previewImport(JSON.stringify({ books: { [A]: { ...old, at: future, updatedAt: future } } }));
  assert.equal(plan.review[0].restoreAt, latest.at);
  assert.equal(await s.apply(plan), 0);
  assert.equal(s.writes.length, 0);
  s.beforeAck = () => s.emit();
  assert.equal(await s.read.applyImport(plan, new Set([A])), 1);
  assert.equal(s.books[A].memo, old.memo);
  assert.equal(s.books[A].at, latest.at);
  assert.equal('updatedAt' in s.books[A], false);
  const other = await setup({ uid: null, local: { [A]: latest } });
  const next = other.read.previewImport(s.read.exportText());
  assert.equal(next.review.length, 0);
  assert.equal(next.conflicts[0].newer, false);
});

test('미래 독서일을 복구한 뒤 첫 로그인에서는 사용자가 확인한 날짜로 비교한다', async () => {
  const s = await setup({ uid: null, books: { [A]: latest } });
  await s.auth(null);
  const plan = s.read.previewImport(JSON.stringify({ books: { [A]: { ...old, at: Date.now() + 86400000 } } }));
  assert.equal(s.read.applyImport(plan, new Set([A]), new Map([[A, at - 86400000]])), 1);
  await s.auth('one');
  s.emit();
  assert.deepEqual(s.writes, []);
  assert.equal(s.read.get(A).memo, latest.memo);
});

test('시각 확인 복구본은 첫 로그인 전송 실패 뒤 새로고침해도 계정의 옛 수정 시각과 메모를 되살리지 않는다', async () => {
  const books = { [A]: { ...latest, updatedAt: at + 1000 } };
  const s = await setup({ uid: null, books });
  await s.auth(null);
  const plan = s.read.previewImport(JSON.stringify({ books: { [A]: { r: 2, at: at + 20, updatedAt: at - 1 } } }));
  assert.equal(s.read.applyImport(plan, new Set([A])), 1);
  s.onWrite = () => Promise.reject(new Error('offline'));
  await s.auth('one');
  s.emit();
  await new Promise(setImmediate);
  assert.equal(s.writes[0].body.books[A].memo, '');
  assert.equal(s.writes[0].body.books[A].updatedAt, null);

  const retry = await setup({ books, local: JSON.parse(s.data.get('ageshelf.read')).books });
  retry.data.set('ageshelf.sync.dirty', s.data.get('ageshelf.sync.dirty'));
  retry.onWrite = body => mergeBooks(books, body.books);
  await retry.auth();
  assert.equal(retry.writes.length, 1);
  assert.equal(books[A].memo, '');
  assert.equal('updatedAt' in books[A], false);
  retry.emit();
  const other = await setup({ uid: null, local: { [A]: latest } });
  assert.equal(other.read.previewImport(retry.read.exportText()).conflicts[0].newer, false);
});
