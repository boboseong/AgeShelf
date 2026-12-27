// site/에서 node --test tests/age-restore.test.mjs. 목록 요청·재시도·복원은 실제 연령 화면의 스크립트를 쓴다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const page = await readFile(new URL('../src/pages/age/[age].astro', import.meta.url), 'utf8');
const script = page.match(/<script is:inline define:vars=.*?>([\s\S]*?)<\/script>/)[1];
const saved = { y: 14000, shown: 200, grp: '/age/3/?ce=0' };
const savedFor = (query = '', code = null) => ({ ...saved, restoreFilter: JSON.stringify(['/age/3/' + query, false, code]) });
const tick = () => new Promise(resolve => setImmediate(resolve));
const rows = Array.from({ length: 310 }, (_, i) => [String(i), '책', ...Array(13).fill(0), 0.9, 40]);
const rank = rows.map(([isbn]) => [isbn, 20, 3, 10, 5, 1]);

async function setup(file, search = '', initial = saved, filteredLibrary = null) {
  const location = new URL('/age/3/' + search, 'https://example.test');
  const history = { state: initial, pushState(state, title, url) {
    this.previous = { state: this.state, url: location.href };
    this.replaceState(state, title, url);
  }, replaceState(state, _, url) {
    this.state = structuredClone(state);
    if (url) location.href = new URL(url, location).href;
  } };
  const window = new EventTarget(), document = new EventTarget(), nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, Object.assign(new EventTarget(), {
      setAttribute() {}, removeAttribute() {}, querySelector: () => null, querySelectorAll: () => [],
      toggleAttribute() {}, hasAttribute: () => false, focus() { document.activeElement = this; },
      parentElement: {}, contains: () => false, scrollIntoView() {},
      insertAdjacentHTML(_, text) { this.innerHTML += text; },
    }));
    return nodes.get(id);
  };
  const fit = Object.assign(node('fit'), { dataset: { tab: 'fit' }, classList: { toggle() {} } });
  document.querySelector = s => /^#\w+$/.test(s) || s === '.tabs' ? node(s) : null;
  document.querySelectorAll = s => s === '.tabs button' ? [fit] : [];
  window.AgeShelfLib = { get: () => filteredLibrary, only: () => !!filteredLibrary,
    watch(fn) { window.addEventListener('storage', fn); }, directory: async () => ({}) };
  window.AgeShelfSyncActs = () => {};
  window.AgeShelfLoadHoldings = async () => null;
  window.AgeShelfRead = { all: () => ({}), count: () => 0 };
  window.AgeShelfBiblio = { fitPercent: n => Math.round(n * 100) };
  window.AgeShelfRow = ([i]) => ({ i, ce: 0.9, pr: Number(i) + 1, elig: true, fit: 1 });
  window.AgeShelfOnePer = rows => ({ rows, more: new Map() });
  window.AgeShelfCard = () => '#';
  const attempts = [], scrolls = [];
  const ctx = {
    window, document, location, history, URLSearchParams, Event, age: 3, label: '3세', base: '',
    years: [2025], yearMin: 30, perlib: { min_libs: 1 }, tabDesc: {}, topics: [], profAges: [], popularCe: 80,
    console: { error() {} }, scrollY: 0, scrollTo(_, y) { scrolls.push(y); ctx.scrollY = y; },
    async fetch(url, options) {
      const name = url.split('/')[2];
      if (name === file) {
        attempts.push(options.cache);
        if (attempts.length <= 2) return { ok: false, status: 503 };
      }
      const data = name === 'year' ? { age: 3, year: 2025, hy: [2025], n: rank.length, rows: rank.map(([isbn], i) => [isbn, rank.length - i, i + 1]) }
        : name === 'perlib' ? { years: [2025], book: rank, set: [] } : { rows };
      return { ok: true, json: async () => data };
    },
  };
  runInNewContext(script, ctx);
  await tick();
  const click = async id => { node(id).dispatchEvent(new Event('click')); await tick(); };
  return { ctx, history, window, node, attempts, scrolls, click };
}

test('기본 인기순 소개와 적합도 안내는 현재 목록에 맞게 바뀐다', async () => {
  const { ctx, window, node, click } = await setup(null, '', null);
  assert.equal(node('#popularIntro').hidden, false);
  await click('fit');
  assert.equal(node('#popularIntro').hidden, true);
  assert.equal(node('#fitTip').hidden, false);
  for (const query of ['?y=2025', '?tab=perlib', '?ce=0', '?topic=1', '']) {
    ctx.location.search = query;
    window.dispatchEvent(new Event('popstate'));
    await tick();
    assert.equal(node('#popularIntro').hidden, !!query, query);
    assert.equal(node('#fitTip').hidden, query === '?y=2025' || query === '?tab=perlib', query);
  }
});

for (const [file, query] of [['index', ''], ['year', '?y=2025'], ['perlib', '?tab=perlib']]) {
  test(file + ' 실패 화면에서 떠나도 저장한 자리가 남고 재시도 성공 시 한 번만 복원한다', async () => {
    const { history, window, node, attempts, scrolls, click } = await setup(file, query);
    assert.match(node('#listInfo').innerHTML, /listRetry/);
    window.dispatchEvent(new Event('pagehide'));
    assert.deepEqual(history.state, savedFor(query));
    await click('#listRetry');
    assert.equal(node('#list').hidden, true);
    assert.deepEqual(scrolls, []);
    await click('#listRetry');
    assert.deepEqual(attempts, ['default', 'reload', 'reload']);
    assert.equal(node('#list').innerHTML.length, 200);
    assert.deepEqual(scrolls, [14000]);
    assert.deepEqual(history.state, { grp: saved.grp });
    await click('#moreBtn');
    window.dispatchEvent(new Event('pagehide'));
    assert.deepEqual(history.state, { ...savedFor(query), shown: 300 });
  });
}

const library = { code: '111456', name: '우리 도서관' };
const holdings = new Set(rows.map(([isbn]) => isbn));
test('소장 조회 실패가 반복돼도 같은 도서관에서 성공한 뒤 한 번만 펼친 목록과 자리를 복원한다', async () => {
  const { history, window, node, click, scrolls } = await setup(null, '?ce=0', saved, library);
  assert.equal(node('#list').hidden, true);
  await click('#libRetry');
  window.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(history.state, savedFor('?ce=0', library.code));
  assert.deepEqual(scrolls, []);
  window.AgeShelfLoadHoldings = async () => holdings;
  await click('#libRetry');
  assert.equal(node('#list').innerHTML.length, 200);
  assert.deepEqual(scrolls, [14000]);
  assert.deepEqual(history.state, { grp: saved.grp });
  await click('fit');
  assert.equal(node('#list').innerHTML.length, 100);
  assert.deepEqual(scrolls, [14000]);
});

test('소장 조회 실패 화면을 떠났다가 새 문서로 돌아오면 같은 도서관의 위치만 복원한다', async () => {
  const origin = await setup(null, '?ce=0', null, library);
  origin.window.AgeShelfLoadHoldings = async () => holdings;
  await origin.click('#libRetry');
  await origin.click('#moreBtn');
  origin.ctx.scrollY = 14000;
  origin.window.dispatchEvent(new Event('pagehide'));
  assert.equal(origin.ctx.location.search, '?ce=0');
  const entry = origin.history.state;
  assert.equal(entry.shown, 200);
  assert.equal(entry.y, 14000);
  origin.ctx.document.closest = s => s.startsWith('.grp-more') ? { dataset: { g: 'au', v: '작가' } } : null;
  origin.ctx.document.dispatchEvent(new Event('click'));
  await tick();
  assert.deepEqual(origin.history.previous.state, entry);
  const failed = await setup(null, '?ce=0', entry, library);
  await failed.click('#libRetry');
  failed.window.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(failed.history.state, entry);
  for (const target of [library, { code: '711613', name: '다른 도서관' }]) {
    const { window, node, history, click, scrolls, ctx } = await setup(null, '?ce=0', failed.history.state, target);
    window.AgeShelfLoadHoldings = async () => holdings;
    await click('#libRetry');
    assert.equal(node('#list').innerHTML.length, target === library ? 200 : 100);
    assert.deepEqual(scrolls, target === library ? [14000] : []);
    assert.equal(ctx.location.search, '?ce=0');
    assert.equal(history.state, null);
  }
});

for (const change of ['도서관', '정렬']) {
  test('소장 재시도 중 ' + change + ' 변경 시 이전 응답과 복원 위치를 버린다', async () => {
    const { history, window, node, click, scrolls } = await setup(null, '', saved, library);
    const pending = Promise.withResolvers();
    window.AgeShelfLoadHoldings = () => pending.promise;
    await click('#libRetry');
    window.AgeShelfLoadHoldings = async () => null;
    if (change === '도서관') {
      window.AgeShelfLib.get = () => ({ code: '711613', name: '다른 도서관' });
      window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ageshelf.lib' }));
    } else await click('fit');
    pending.resolve(holdings);
    await tick();
    assert.equal(node('#list').hidden, true);
    assert.deepEqual(history.state, { grp: saved.grp });
    window.AgeShelfLoadHoldings = async () => holdings;
    await click('#libRetry');
    assert.equal(node('#list').innerHTML.length, 100);
    assert.deepEqual(scrolls, []);
  });
}

test('소장 필터를 끈 목록은 링크 조회가 다시 실패하거나 성공해도 펼친 카드와 위치를 유지한다', async () => {
  const { ctx, window, node, click, scrolls } = await setup(null, '?ce=0&one=none');
  const calls = [];
  window.AgeShelfLib.get = () => ({ code: '111456', name: '우리 도서관' });
  window.AgeShelfLoadHoldings = async (code, only) => {
    calls.push([code, only]);
    return calls.length < 3 ? null : new Set(['1']);
  };
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ageshelf.lib' }));
  await click('#moreBtn');
  const info = node('#listInfo').innerHTML;
  assert.equal(node('#list').innerHTML.length, 300);
  window.AgeShelfCard = () => '!';   // 같은 권수를 다시 그리는 경우도 구분한다.
  for (let i = 0; i < 2; i++) {
    await click('#libRetry');
    assert.equal(node('#list').innerHTML, '#'.repeat(300));
    assert.equal(node('#listInfo').innerHTML, info);
    assert.equal(ctx.scrollY, 14000);
    assert.deepEqual(scrolls, [14000]);
  }
  assert.deepEqual(calls, Array(3).fill(['111456', false]));
});

test('소장 필터가 켜졌거나 목록이 준비되지 않았으면 소장 재시도에서 결과도 불러온다', async () => {
  for (const only of [true, false]) {
    const { window, node, click } = await setup(only ? null : 'index', '', null);
    window.AgeShelfLib.get = () => ({ code: '111456', name: '우리 도서관' });
    window.AgeShelfLib.only = () => only;
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ageshelf.lib' }));
    await tick();
    assert.equal(node('#list').hidden, true);
    window.AgeShelfLoadHoldings = async () => new Set(['1']);
    await click('#libRetry');
    assert.equal(node('#list').hidden, false);
    assert.equal(node('#list').innerHTML.length, only ? 1 : 100);
  }
});

test('색인이 실패한 사이 다른 탭에서 도서관만 바꾸면 소장 필터를 끈 목록의 위치는 유지한다', async () => {
  const { history, window, node, click, scrolls } = await setup('index');
  window.AgeShelfLib.get = () => ({ code: '111456', name: '우리 도서관' });
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ageshelf.lib' }));
  await tick();
  assert.equal(node('#libName').textContent, '우리 도서관');
  assert.deepEqual(history.state, savedFor());
  await click('#listRetry');
  assert.equal(node('#list').innerHTML.length, 200);
  assert.deepEqual(scrolls, [14000]);
});

test('색인 실패 후 미리보기 카드에서 작가 목록을 거쳐 돌아와도 원래 위치가 남는다', async () => {
  const { ctx, history, window, node, scrolls } = await setup('index');
  assert.equal(node('#teaser').hidden, false);
  ctx.document.closest = s => s.startsWith('.grp-more') ? { dataset: { g: 'au', v: '작가' } } : null;
  ctx.document.dispatchEvent(new Event('click'));
  await tick();
  assert.deepEqual(history.previous.state, savedFor());
  history.replaceState(history.previous.state, '', history.previous.url);
  window.dispatchEvent(Object.assign(new Event('popstate'), { state: history.state }));
  await tick();
  assert.equal(node('#list').innerHTML.length, 200);
  assert.deepEqual(scrolls, [14000]);
});

test('뒤로 가기 중 다른 탭 조건을 고르면 대기 중인 재시도 응답이 새 결과와 자리를 덮지 않는다', async () => {
  const { ctx, history, window, node, click, scrolls } = await setup('year', '', null);
  ctx.location.search = '?y=2025';
  history.state = saved;
  window.dispatchEvent(Object.assign(new Event('popstate'), { state: saved }));
  await tick();
  assert.match(node('#listInfo').innerHTML, /listRetry/);
  await click('#listRetry');
  const pending = Promise.withResolvers(), fetch = ctx.fetch;
  ctx.fetch = async (...args) => { await pending.promise; return fetch(...args); };
  await click('#listRetry');
  window.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(history.state, savedFor('?y=2025'));
  await click('fit');
  assert.deepEqual(history.state, { grp: saved.grp });
  pending.resolve();
  await tick();
  assert.equal(node('#list').innerHTML.length, 100);
  assert.deepEqual(scrolls, []);
  assert.equal(ctx.location.search, '?tab=fit');
});
