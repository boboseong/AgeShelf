// site/에서 node --test tests/book-holdings.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const card = await readFile(new URL('../public/js/card.js', import.meta.url), 'utf8');
const page = await readFile(new URL('../public/js/book-detail.js', import.meta.url), 'utf8');
const holdings = page.slice(page.indexOf('async function loadHoldings('), page.indexOf('if (!root.dataset.isbn && window.AgeShelfBookUrl'));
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
      libs: [
        [saved.code, saved.name, '11', 'https://example.test/search?q={q}'],
        ['211001', '바다 도서관', '21', 'https://example.test/sea'],
        ['221001', '산 도서관', '22', '-'],
      ],
    }) };
  };
  runInNewContext(card, { window, document, localStorage, fetch, URL, URLSearchParams });
  if (codes === null) window.AgeShelfLib.codes = async () => { throw Error('소장 코드 조회 실패'); };
  const b = { isbn13: '9780000000001', title: '구름빵', libs: codes };
  await runInNewContext(holdings + request, { window, document, root, b, base: '', esc: String, regionNames: {}, location: {} });
  await new Promise(resolve => setImmediate(resolve)); // 빈 목록·코드 실패 때 별도로 조회하는 검색 주소
  const changeLibrary = (next, type = 'storage') => {
    selected = next;
    window.dispatchEvent(Object.assign(new Event(type), { key: 'ageshelf.lib', persisted: true }));
  };
  return { ...nodes, document, changeLibrary };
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

test('다른 탭에서 도서관을 바꾸거나 해제해도 지역과 초점은 유지하고 링크·일반 배지의 강조만 바꾼다', async () => {
  const { holdList, holdQuery, holdNear, document, changeLibrary } = await showBook([saved.code, '211001', '221001']);
  holdNear.classList = { contains: () => false };
  let groups;
  // innerHTML을 교체할 때마다 기존 details와 링크가 사라지고 초점을 잃는다.
  function replace(html) {
    document.activeElement = null;
    groups = Array.from(html.matchAll(/<details([^>]*)>([\s\S]*?)<\/details>/g), ([, attrs, body]) => {
      const [, tag, classes, code] = body.match(/<(a|span) class="(badge(?: mine)?)"(?: data-code="([^"]+)")?/);
      const badge = { tag, dataset: { code }, mine: classes.includes('mine') };
      badge.classList = { toggle(name, on) { badge[name] = on; } };
      return { open: attrs.includes(' open'), badge };
    });
  }
  replace(holdList.innerHTML);
  Object.defineProperty(holdList, 'innerHTML', { set: replace });
  holdList.querySelectorAll = selector => selector === '[data-code]' ? groups.map(g => g.badge) : [];
  const opened = () => groups.map(g => g.open);
  const marked = () => groups.filter(g => g.badge.mine).map(g => g.badge.dataset.code);
  assert.deepEqual(opened(), [true, false, false]);
  assert.deepEqual(marked(), [saved.code]);
  groups[0].open = false; // 자동으로 열린 내 지역은 접고 다른 지역을 직접 펼친다.
  groups[1].open = true;
  const link = document.activeElement = groups[1].badge;
  assert.equal(link.tag, 'a');
  assert.equal(groups[2].badge.tag, 'span');
  for (const next of [{ code: '221001' }, { code: '211001' }, null]) {
    changeLibrary(next, next ? 'storage' : 'pageshow');
    assert.deepEqual(opened(), [false, true, false]);
    assert.equal(document.activeElement, link);
    assert.deepEqual(marked(), next ? [next.code] : []);
  }
  // 검색 밖에 있는 도서관을 선택해도 결과는 바뀌지 않고 다음 검색에는 새 선택이 반영된다.
  holdQuery.value = '바다';
  holdQuery.dispatchEvent(new Event('input'));
  const filtered = document.activeElement = groups[0].badge;
  changeLibrary({ code: '221001' });
  assert.deepEqual(opened(), [true]);
  assert.deepEqual(marked(), []);
  assert.equal(document.activeElement, filtered);
  holdQuery.value = '도서관';
  holdQuery.dispatchEvent(new Event('input'));
  assert.deepEqual(opened(), [true, true, true]);
  assert.deepEqual(marked(), ['221001']);
});
