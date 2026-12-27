// site/에서 node --test tests/read-import.test.mjs. 브라우저·계정 대신 메모리의 가짜 기록만 쓴다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../public/js/card.js', import.meta.url), 'utf8');
const A = '9780000000001', B = '9780000000002', C = '9780000000003';
const at = 1700000000000;
const old = { r: 3, at, memo: '첫 메모', t: '첫 책', by: '작가', age: 4 };
const backup = books => JSON.stringify({ app: 'AgeShelf', kind: 'read', v: 1, books });

function setup(books = {}, clock = Date) {
  const records = new Map([['ageshelf.read', JSON.stringify({ v: 1, books })]]);
  const localStorage = { getItem: k => records.get(k), setItem: (k, v) => records.set(k, v) };
  const window = new EventTarget(), document = new EventTarget(), events = [];
  document.querySelectorAll = () => [];
  document.addEventListener('ageshelf:read', e => events.push(Array.from(e.detail?.changed || [])));
  runInNewContext(source, { window, document, localStorage, CustomEvent, Date: clock });
  return { read: window.AgeShelfRead, events, localStorage, records, window };
}

test('별점·메모 수정과 메모 삭제는 독서일을 보존하고 수정 시각만 바꾼다', () => {
  const { read } = setup({ [A]: old });
  read.set(A, 5);
  const rating = read.get(A).updatedAt;
  assert.ok(rating > at);
  read.memo(A, ' 두 번째 메모 ');
  const edited = read.get(A).updatedAt;
  assert.ok(edited > rating);
  read.memo(A, '두 번째 메모');
  read.set(A, 5);
  assert.equal(read.get(A).updatedAt, edited);
  read.memo(A, '');
  const result = JSON.parse(read.exportText());
  assert.equal(result.v, 1);
  assert.equal(result.books[A].at, at);
  assert.ok(result.books[A].updatedAt > edited);
  assert.equal(result.books[A].memo, '');
});

test('같은 독서일의 최신 변경만 추천하고 미리보기는 기록과 동기화 대기열을 건드리지 않는다', () => {
  const here = { ...old, updatedAt: at + 30 };
  const { read, events } = setup({ [A]: here, [B]: here });
  const file = backup({
    [A]: { r: 5, at, updatedAt: at + 31, memo: '' },
    [B]: { ...old, r: 1, updatedAt: at + 20 },
    [C]: { t: '새 책', r: 4, at },
  });
  const plan = read.previewImport(file);
  assert.equal(plan.added.length, 1);
  assert.equal(plan.conflicts.find(x => x.isbn === A).newer, true);
  assert.equal(plan.conflicts.find(x => x.isbn === B).newer, false);
  assert.equal(read.count(), 2);
  assert.equal(read.get(A).memo, old.memo);
  assert.deepEqual(events, []);
  assert.equal(read.applyImport(plan, new Set([A])), 2);
  assert.deepEqual(events, [[C, A]]);
  assert.deepEqual(JSON.parse(read.exportText()).books[A], { ...here, r: 5, memo: '', updatedAt: at + 31 });
  assert.deepEqual(JSON.parse(read.exportText()).books[B], here);
  assert.equal(read.previewImport(file).same, 2);
});

test('수정 시각이 없거나 같아도 다른 내용은 비교할 수 있고 선택해야만 바뀐다', () => {
  const { read, events } = setup({ [A]: old, [B]: { ...old, updatedAt: at } });
  const plan = read.previewImport(JSON.stringify({ books: {
    [A]: { ...old, memo: '옛 파일의 수정' },
    [B]: { ...old, r: 1, updatedAt: at },
  } }));
  assert.equal(plan.conflicts.length, 2);
  assert.ok(plan.conflicts.every(item => !item.newer));
  assert.equal(read.applyImport(plan, new Set()), 0);
  assert.deepEqual(events, []);
  assert.equal(read.applyImport(plan, new Set([A])), 1);
  assert.equal(read.get(A).memo, '옛 파일의 수정');
  assert.equal(read.get(B).r, old.r);
});

test('미리보기 이후 바뀐 기록 또는 저장 실패가 있으면 파일 전체를 적용하지 않는다', () => {
  const { read, events, localStorage } = setup({ [A]: old });
  const file = backup({ [A]: { ...old, r: 4 }, [B]: old });
  const stale = read.previewImport(file);
  read.memo(A, '다른 수정');
  assert.equal(read.applyImport(stale, new Set([A])), -1);
  const plan = read.previewImport(file);
  localStorage.setItem = () => { throw new Error('가상 저장 실패'); };
  assert.equal(read.applyImport(plan, new Set([A])), -2);
  assert.equal(read.get(A).memo, '다른 수정');
  assert.equal(read.get(B), null);
  assert.deepEqual(events, [[A]]);
});

test('일반 저장 실패는 기존 사본과 이벤트를 보존하며 같은 입력과 백업을 새로고침 없이 다시 저장한다', () => {
  for (const [method, key, value] of [
    ['set', A, 5], ['set', B, 3], ['memo', A, '새 메모'], ['memo', A, ''],
    ['remove', A], ['put', B, old],
  ]) {
    const { read, events, localStorage, records } = setup({ [A]: old });
    const saved = records.get('ageshelf.read'), write = localStorage.setItem;
    const cache = read.all();
    localStorage.setItem = () => { throw new Error('quota'); };
    assert.equal(read[method](key, value), false);
    assert.equal(read.all(), cache);
    assert.deepEqual(JSON.parse(read.exportText()).books, { [A]: old });
    assert.equal(records.get('ageshelf.read'), saved);
    assert.deepEqual(events, []);
    localStorage.setItem = write;
    const plan = read.previewImport(backup({ [C]: old }));
    assert.equal(read.applyImport(plan, new Set()), 1);
    assert.equal(read[method](key, value), true);
    assert.deepEqual(events, [[C], [key]]);
    assert.deepEqual(JSON.parse(records.get('ageshelf.read')).books, JSON.parse(read.exportText()).books);
    assert.deepEqual(JSON.parse(read.exportText()).books[C], { ...old, cv: '' });
  }
});

test('일시적으로 저장 기록을 읽지 못해도 빈 캐시가 남지 않는다', () => {
  const { read, localStorage } = setup({ [A]: old });
  const get = localStorage.getItem;
  localStorage.getItem = () => { throw new Error('denied'); };
  assert.equal(read.count(), 0);
  localStorage.getItem = get;
  assert.equal(read.get(A).memo, old.memo);
  assert.equal(read.applyImport(read.previewImport(backup({ [B]: old })), new Set()), 1);
});

test('잘못된 파일은 거절하고 유효하지 않은 개별 항목은 제외한다', () => {
  const { read } = setup();
  for (const text of ['{', '{}', '{"books":[]}', '{"kind":"want","books":{}}']) assert.equal(read.previewImport(text), null);
  const plan = read.previewImport(backup({ bad: old, [A]: { ...old, r: 6 }, [B]: old }));
  assert.equal(plan.skipped, 2);
  assert.equal(plan.added.length, 1);
});

test('storage 알림 전에 다른 탭이 바꾼 기록이나 계정은 덮어쓰지 않는다', () => {
  const { read, records, events, window } = setup({ [A]: old });
  const text = backup({ [B]: old });
  assert.equal(read.count(), 1);  // 변경 전 캐시
  const plan = read.previewImport(text);
  const other = backup({ [C]: old });
  records.set('ageshelf.read', other);
  assert.equal(read.applyImport(plan, new Set()), -1);
  assert.equal(records.get('ageshelf.read'), other);
  assert.equal(read.previewImport(other).same, 1);
  const next = read.previewImport(text);
  records.clear();
  assert.equal(read.applyImport(next, new Set()), -1);
  assert.equal(records.has('ageshelf.read'), false);
  assert.deepEqual(events, []);
  window.dispatchEvent(Object.assign(new Event('storage'), { key: null }));
  assert.equal(read.count(), 0);
  const empty = read.previewImport(text);
  records.set('ageshelf.uid', 'test-user');
  assert.equal(read.applyImport(empty, new Set()), -1);
  assert.equal(read.count(), 0);
});

test('표시할 수 없는 날짜와 형식이 잘못된 날짜·메모는 건너뛰고 현재 메모를 유지한다', () => {
  const { read } = setup({ [A]: { ...old, updatedAt: at + 1 } });
  for (const change of [
    { at: 0 }, { at: '잘못된 값' }, { at: null }, { at: undefined },
    { memo: null }, { memo: false }, { memo: {} }, { memo: '가'.repeat(201) },
    { at: Number.MAX_SAFE_INTEGER }, { updatedAt: Number.MAX_SAFE_INTEGER }, { updatedAt: '123' },
    { updatedAt: 0 }, { updatedAt: null }, { updatedAt: -1 }, { updatedAt: at + 0.5 },
  ]) {
    const plan = read.previewImport(backup({ [A]: { at, r: 4, updatedAt: at + 2, ...change } }));
    assert.equal(plan.skipped, 1);
    assert.equal(plan.conflicts.length, 0);
    assert.equal(read.applyImport(plan, new Set([A])), 0);
    assert.equal(read.get(A).memo, old.memo);
  }
  read.mirror({ [A]: { ...old, updatedAt: Number.MAX_SAFE_INTEGER } });
  read.set(A, 4);
  assert.ok(read.get(A).updatedAt <= Date.now());
});

test('기기 시계가 뒤로 조정돼도 자체 v1 백업의 별점·메모를 잃지 않고 직접 확인한 독서일로 복구한다', () => {
  const day = 86400000;
  let now = at + day;
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const src = setup({}, Clock).read;
  src.set(A, 4);
  src.memo(A, '보존할 메모');
  const ahead = src.exportText();
  now = at;
  src.set(A, 5);
  assert.equal(src.get(A).updatedAt, undefined);
  for (const [text, rating] of [[ahead, 4], [src.exportText(), 5]]) {
    const { read, events } = setup({}, Clock);
    const plan = read.previewImport(text);
    assert.equal(plan.added.length, 0);
    assert.equal(plan.skipped, 0);
    assert.equal(plan.review.length, 1);
    assert.equal(plan.review[0].restoreAt, null);
    assert.equal(read.applyImport(plan, new Set()), 0);
    assert.equal(read.applyImport(plan, new Set([A])), -5);
    assert.equal(read.applyImport(plan, new Set([A]), new Map([[A, now + day]])), -5);
    assert.deepEqual(events, []);
    assert.equal(read.applyImport(plan, new Set([A]), new Map([[A, now - day]])), 1);
    const record = JSON.parse(read.exportText()).books[A];
    assert.equal(record.r, rating);
    assert.equal(record.memo, '보존할 메모');
    assert.equal(record.at, now - day);
    assert.equal('updatedAt' in record, false);
    assert.equal(read.previewImport(read.exportText()).same, 1);
  }
});

test('독서일보다 빠른 수정·미래 수정은 자동 선택하지 않고 체크한 책의 유효한 날짜만 남긴다', () => {
  const future = Date.now() + 86400000;
  for (const bad of [{ updatedAt: at - 1 }, { updatedAt: future }, { at: future, updatedAt: at }]) {
    const { read, events } = setup({ [A]: { ...old, updatedAt: at + 1 } });
    const file = { ...old, r: 5, memo: '검토할 메모', ...bad };
    const plan = read.previewImport(backup({ [A]: file, [B]: file }));
    assert.equal(plan.skipped, 0);
    assert.equal(plan.review.length, 2);
    assert.ok(plan.review.every(item => item.newer === false));
    assert.equal(read.applyImport(plan, new Set()), 0);
    assert.equal(read.get(A).memo, old.memo);
    assert.equal(read.get(B), null);
    assert.equal(read.applyImport(plan, new Set([A])), 1);
    assert.deepEqual(events, [[A]]);
    assert.equal(read.get(A).memo, file.memo);
    assert.equal(read.get(A).at, old.at);
    assert.equal(read.get(A).updatedAt, undefined);
    assert.equal(read.get(B), null);
  }
});

test('시각 확인 중인 책은 일반 추가와 분리하고 ISBN·별점·메모 오류는 복구하지 않는다', () => {
  const { read } = setup();
  const future = Date.now() + 86400000;
  const uncertain = { ...old, updatedAt: future };
  const plan = read.previewImport(backup({
    [A]: uncertain, [B]: old, [C]: { ...uncertain, r: 6 },
    '1234': uncertain, '9781234567Z12': uncertain, '9781234567890': { ...uncertain, memo: {} },
  }));
  assert.equal(plan.review.length, 1);
  assert.equal(plan.skipped, 4);
  assert.equal(read.applyImport(plan, new Set()), 1);
  assert.equal(read.get(A), null);
  assert.equal(read.get(B).memo, old.memo);
  assert.equal(read.applyImport(read.previewImport(backup({ [A]: uncertain })), new Set([A])), 1);
  assert.equal(read.get(A).at, at);
  assert.equal(read.get(A).updatedAt, undefined);
});

test('목록의 X로 끝나는 13자리 키도 v1 백업으로 복구한다', () => {
  const isbn = '978891604197X';
  const { read } = setup();
  const plan = read.previewImport(backup({ [isbn]: { ...old, t: '재우와 요술 고양이' } }));
  assert.equal(plan.skipped, 0);
  assert.equal(read.applyImport(plan, new Set()), 1);
  assert.equal(read.get(isbn).t, '재우와 요술 고양이');
});

test('미리보기 뒤 시계가 뒤로 가면 미래가 된 책을 자동 추가하지 않는다', () => {
  let now = at;
  const { read, events } = setup({}, class extends Date { static now() { return now; } });
  const plan = read.previewImport(backup({ [A]: old }));
  now -= 86400000;
  assert.equal(read.applyImport(plan, new Set()), -1);
  assert.equal(read.count(), 0);
  assert.deepEqual(events, []);
});
