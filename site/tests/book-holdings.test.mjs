// site/에서 node --test tests/book-holdings.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const card = await readFile(new URL('../public/js/card.js', import.meta.url), 'utf8');
const page = await readFile(new URL('../src/pages/b.astro', import.meta.url), 'utf8');
const holdings = page.slice(page.indexOf('async function loadHoldings('), page.indexOf('if (!isbn ||'));
const request = page.match(/loadHoldings\(b\)\.catch\([\s\S]*?\n\s*}\);/)[0];
const saved = { code: '111456', name: '우리 도서관' };

async function showBook(codes, { selected = saved, directoryFails = false } = {}) {
  const window = new EventTarget(), document = new EventTarget();
  const nodes = {};
  document.getElementById = id => nodes[id] ??= Object.assign(new EventTarget(), {
    hidden: true, value: '', dataset: {}, setAttribute(k, v) { this[k] = v; },
  });
  const button = document.getElementById('button'), naru = document.getElementById('naru');
  button.parentElement = { querySelector: () => naru };
  const cover = { querySelector: () => button, querySelectorAll: () => [button] };
  const root = { querySelector: () => cover };
  const localStorage = { getItem: key => key === 'ageshelf.lib' ? JSON.stringify(selected) : null };
  const fetch = async () => {
    if (directoryFails) throw Error('목록 조회 실패');
    return { ok: true, json: async () => ({
      fields: ['code', 'name', 'region', 'search'],
      libs: [[saved.code, saved.name, '11', 'https://example.test/search?q={q}']],
    }) };
  };
  runInNewContext(card, { window, document, localStorage, fetch, URL, URLSearchParams });
  if (codes === null) window.AgeShelfLib.codes = async () => { throw Error('소장 코드 조회 실패'); };
  const b = { isbn13: '9780000000001', title: '구름빵', libs: codes };
  await runInNewContext(holdings + request, { window, document, root, b, base: '', esc: String, regionNames: {}, location: {} });
  await new Promise(resolve => setImmediate(resolve)); // 빈 목록·코드 실패 때 별도로 조회하는 검색 주소
  return nodes;
}

test('도서관 목록만 실패하면 소장 판정과 도서관 수, 정보나루·수동 검색 안내를 유지한다', async () => {
  for (const selected of [saved, { code: '111108', name: '다른 도서관' }, null]) {
    const view = await showBook([saved.code, '111431'], { selected, directoryFails: true });
    assert.equal(view.myLibStatus.hidden, !selected);
    if (selected) assert.match(view.myLibStatus.innerHTML, selected === saved ? /소장 정보가 있습니다/ : /소장 정보가 없습니다/);
    assert.match(view.holdList.textContent, /도서관.*목록을 불러오지 못했습니다.*새로고침/);
    assert.doesNotMatch(view.holdList.textContent, /소장 정보를 불러오지 못했습니다/);
    assert.equal(view.holdCount.textContent, '2곳');
    assert.equal(view.naru.hidden, false);
    assert.equal(view.holdManual.hidden, false);
    assert.equal(view.myLibSearch.hidden, true);
  }
});

test('소장 코드 조회 실패와 빈 결과는 구분하고 주소를 확인한 도서관의 직접 검색은 열어 둔다', async () => {
  const failed = await showBook(null), empty = await showBook([]);
  assert.match(failed.myLibStatus.innerHTML, /확인하지 못했습니다/);
  assert.match(failed.holdList.textContent, /소장 정보를 불러오지 못했습니다/);
  assert.match(empty.myLibStatus.innerHTML, /소장 정보가 없습니다/);
  assert.match(empty.holdList.textContent, /소장 도서관 정보가 없습니다/);
  for (const view of [failed, empty]) {
    assert.equal(view.myLibSearch.hidden, false);
    assert.equal(view.naru.hidden, false);
  }
});

test('두 조회가 모두 성공하면 소장 목록과 표지의 도서관 검색을 표시한다', async () => {
  const view = await showBook([saved.code]);
  assert.equal(view.holdCount.textContent, '1곳');
  assert.match(view.holdList.innerHTML, /우리 도서관/);
  assert.equal(view.button.hidden, false);
  assert.equal(view.naru.hidden, true);
});
