// site/에서 node --test tests/library.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { holdingCoverage } from '../src/lib/holdings.js';
import { expandIds, unpack } from '../public/js/catalog.js';

const source = await readFile(new URL('../public/js/card.js', import.meta.url), 'utf8');
const saved = { code: '111456', name: '우리 도서관', region: '11' };
test('소장 범위는 사이트 전체 권수와 소장 기록이 있는 권수만 비교한다', () => {
  const summary = holdingCoverage({ n_books_total: 12345, n_books_site: 88, holdings: { n_books: 6789 } });
  assert.match(summary, /전체 12,345권 중 6,789권/);
  assert.match(summary, /미수집.*미소장/);
  assert.doesNotMatch(holdingCoverage({ n_books_total: 100 }), /권|undefined|NaN/);
});

function setup(fetch) {
  const storage = new Map([['ageshelf.lib', JSON.stringify(saved)]]);
  const window = new EventTarget();
  const document = new EventTarget();
  document.querySelectorAll = () => [];
  const localStorage = { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) };
  runInNewContext(source, { window, document, localStorage, fetch });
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

test('소장 조회 실패는 캐시하지 않고 재시도에 성공한 0권 결과는 재사용한다', async () => {
  const { lib } = setup();
  let attempts = 0;
  lib.isbns = async () => {
    if (++attempts === 1) throw new Error('조회 실패');
    return new Set();
  };
  lib.setOnly(true);
  await assert.rejects(lib.holdings('', saved.code), /조회 실패/);
  const retry = lib.holdings('', saved.code);
  assert.equal((await retry).size, 0);
  assert.equal(lib.holdings('', saved.code), retry);
  assert.equal(attempts, 2);
  assert.equal(lib.only(), true);
  assert.equal(lib.get().code, saved.code);
});

test('공용 ISBN 색인이 손상되면 재시도에서 다시 받고 성공한 뒤에는 공유한다', async () => {
  const attempts = [];
  const { lib } = setup(async (url, options) => {
    if (url.includes('holding-ids')) {
      attempts.push(options.cache);
      return { ok: true, json: async () => attempts.length === 1 ? [] : ['123'] };
    }
    return { ok: true, json: async () => ({ bits: 'AQ==', n: 1 }) };
  });
  lib.catalog = async () => ({ expandIds, unpack });
  await assert.rejects(lib.holdings('', saved.code), /색인 길이/);
  assert.deepEqual([...await lib.holdings('', saved.code)], ['123']);
  assert.deepEqual([...await lib.holdings('', '111108')], ['123']);
  assert.deepEqual(attempts, ['default', 'reload']);
});

test('도서관 이름·주소·시도 약칭의 모든 검색어를 찾고 소장 목록과 거리순을 유지한다', () => {
  const { lib } = setup();
  const regions = { 11: '서울', 37: '경북' };
  const near = [
    { name: '어린이 도서관', addr: '서울특별시 종로구 사직로', region: '11' },
    { name: '도서관', addr: '경상북도 울진군 온정면', region: '37' },
    { name: '삼청동 작은도서관', addr: '서울특별시 종로구', region: '11' },
    { name: 'ABC 자료실', region: '11' },
  ];
  const find = q => lib.filterLibraries(near, q, regions);
  assert.deepEqual(find('  어린이도서관 '), [near[0]]);
  assert.deepEqual(find('종로구 서울'), [near[0], near[2]]);
  assert.deepEqual(find('삼청동'), [near[2]]);
  assert.deepEqual(find('경북 온정면'), [near[1]]);
  assert.deepEqual(find('서울 abc'), [near[3]]);
  assert.deepEqual(find('서울 울진군'), []);
  assert.equal(find('   '), near);
});
