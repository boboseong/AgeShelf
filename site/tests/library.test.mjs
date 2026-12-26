// site/에서 node --test tests/library.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../public/js/card.js', import.meta.url), 'utf8');
const saved = { code: '111456', name: '우리 도서관', region: '11' };
function setup() {
  const storage = new Map([['ageshelf.lib', JSON.stringify(saved)]]);
  const window = new EventTarget();
  const document = new EventTarget();
  document.querySelectorAll = () => [];
  const localStorage = { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) };
  runInNewContext(source, { window, document, localStorage });
  const lib = window.AgeShelfLib;
  lib.directory = async () => ({ libs: [] });
  return { lib, storage, window };
}

test('기존 저장만으로는 소장 필터가 켜지지 않고 필터를 꺼도 저장은 남는다', () => {
  const { lib, storage } = setup();
  assert.equal(lib.only(), false);
  lib.setOnly(true);
  assert.equal(lib.only(), true);
  lib.setOnly(false);
  assert.equal(storage.get('ageshelf.lib'), JSON.stringify(saved));
  lib.setOnly(true);
  lib.set(null);
  lib.set(saved);
  assert.equal(lib.only(), false);
  storage.set('ageshelf.lib', '{}');
  assert.equal(lib.get(), null);
});

test('목록 링크는 선택한 곳에서 소장이 확인된 책에만 표시하고 이전 도서관의 늦은 응답은 무시한다', async () => {
  const { lib, window } = setup();
  const pending = new Map();
  lib.isbns = (_, code) => new Promise(resolve => pending.set(code, resolve));
  const link = isbn => window.AgeShelfActs(isbn, '책', undefined, true, 'https://example.test/');
  const first = lib.holdings('', saved.code);
  assert.equal(first, lib.holdings('', saved.code));
  assert.doesNotMatch(link('1'), /도서관 ↗/);
  lib.set({ ...saved, code: '111108' });
  const second = lib.holdings('', '111108');
  pending.get('111108')(new Set(['2']));
  await second;
  pending.get(saved.code)(new Set(['1']));
  await first;
  assert.doesNotMatch(link('1'), /도서관 ↗/);
  assert.match(link('2'), /도서관 ↗/);
});
