// site/에서 node --test tests/search.test.mjs. 검색·필터·주소·복원은 실제 스크립트를, 카드 삽입과 프레임은 메모리에서 실행한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as catalog from '../public/js/catalog.js';

const page = await readFile(new URL('../src/pages/search.astro', import.meta.url), 'utf8');
const script = page.match(/<script is:inline define:vars=.*?>([\s\S]*?)<\/script>/)[1];
const ids = Array.from({ length: 1800 }, (_, i) => String(9788000000001 + i));
const title = {
  i: ids, t: ids.map((_, i) => i < 100 ? '엄마와 달' : '엄마'), c: ids.map((_, i) => ids.length - i),
  a: [], p: [], pubs: [], x: [], k: [], forms: [], f: [], g: [], o: [],
};
const keywords = { r: ids.map((_, i) => i ? 1 : 0), kw: ids.map(() => '달') };
const link = (rank, shown = 120, q = '엄마') => '/search/?q=' + encodeURIComponent(q) + '&shown=' + shown + '#isbn=' + ids[rank - 1];

async function search(url, held, saved, index = title) {
  const location = new URL(url, 'https://example.test');
  const history = { state: { search: saved }, replaceState(state, _, url) { this.state = state; location.href = new URL(url, location).href; } };
  const window = new EventTarget(), document = new EventTarget(), nodes = new Map(), frames = new Set();
  class Element extends EventTarget {
    focus() {}
    getBoundingClientRect() { return { bottom: 50 }; }
    set innerHTML(html) { this.children = []; }
  }
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id);
  };
  const cards = () => [...node('#out').children, ...node('#kwOut').children];
  node('#sharedBook').hidden = true;
  document.documentElement = { style: {}, scrollHeight: 5000 };
  document.querySelectorAll = () => [];
  document.querySelector = s => s.startsWith('a.card') ? cards().find(c => s.includes(c.dataset.isbn)) : node(s);
  window.AgeShelfLib = { get: () => ({ code: '111314', name: '서울도서관' }), only: () => !!held, watch() {}, catalog: async () => catalog };
  window.AgeShelfLoadHoldings = async () => held;
  let timer;
  const ctx = {
    window, document, history, location, URLSearchParams, CSS: { escape: String }, base: '', nBooks: index.i.length,
    console, performance, innerHeight: 800, scrollY: 0, scrollBy: (_, dy) => { ctx.scrollY += dy; },
    setTimeout: fn => timer = fn, clearTimeout() {},
    requestAnimationFrame(fn) { frames.add(fn); return fn; }, cancelAnimationFrame: fn => frames.delete(fn),
    fetch: async url => ({ ok: true, json: async () => url.includes('title.json') ? index : keywords }),
  };
  runInNewContext(script, ctx);
  ctx.append = (box, list, from, n) => {
    const batch = list.slice(from, from + n);
    for (const b of batch) {
      const y = (node('#out').children.length + node('#kwOut').children.length + 1) * 100;
      box.children.push({ isConnected: true, dataset: { isbn: b.isbn }, focus() { document.activeElement = this; },
        getBoundingClientRect: () => ({ top: y - ctx.scrollY }) });
    }
    return batch.length;
  };
  await new Promise(resolve => setImmediate(resolve));
  function draw() {
    while (frames.size) {
      const before = cards().length;
      for (const fn of [...frames]) { frames.delete(fn); fn(); }
      assert.ok(cards().length > before && cards().length <= before + 180);
    }
  }
  return { ctx, node, cards, draw, location, keywords: () => timer() };
}

test('소장 111번째 책이 전체 222번째로 밀려도 공유 주소로 프레임을 나눠 해당 책까지 복원한다', async () => {
  const held = new Set(ids.filter((_, i) => i % 2));
  const sender = await search(link(222), held);
  assert.equal(sender.ctx.scrollY, 11100 - 58);
  assert.equal(sender.node('#libOnly').checked, true);
  const receiver = await search(sender.location.href);
  assert.equal(receiver.node('#libOnly').checked, false);
  assert.ok(receiver.cards().length <= 180);
  assert.equal(receiver.ctx.scrollY, 0);
  receiver.draw();
  assert.equal(receiver.ctx.scrollY, 22200 - 58);
  assert.equal(receiver.location.href, 'https://example.test' + link(222, 240));
  assert.equal(receiver.node('#moreBtn').hidden, false);
  receiver.node('#moreBtn').dispatchEvent(new Event('click'));
  assert.equal(receiver.cards().length, 300);
  const other = await search(sender.location.href, new Set(ids.slice(62)));
  other.draw();
  assert.equal(other.ctx.scrollY, 16000 - 58);
  assert.equal(other.node('#libOnly').checked, true);
  assert.equal(other.location.href, 'https://example.test' + link(222, 180));
});

test('뒤늦은 내용 결과는 제목 결과 뒤의 순번으로 복원하고, 제외된 ISBN은 주소에서 지운다', async () => {
  const result = await search(link(472, 120, '달'));
  assert.equal(result.cards().length, 100);
  assert.equal(result.location.hash, '#isbn=' + ids[471]);
  await result.keywords();
  result.draw();
  assert.equal(result.node('#kwOut').children[371].dataset.isbn, ids[471]);
  assert.equal(result.ctx.scrollY, 47200 - 58);
  const excluded = await search(link(222), new Set(ids.slice(0, 200)));
  await excluded.keywords();
  assert.equal(excluded.location.hash, '');
  assert.equal(excluded.ctx.scrollY, 0);
  assert.equal(excluded.cards().length, 120);
  assert.equal(excluded.node('#libOnly').checked, true);
  assert.equal(excluded.node('#sharedBook').hidden, true);
});

test('손상된 주소와 사용자가 직접 스크롤한 뒤에 도착한 내용 결과는 자동으로 펼치지 않는다', async () => {
  const malformed = await search('/search/?q=엄마&shown=999999999&lib=111314&only=1#isbn=%22%3E');
  assert.equal(malformed.cards().length, 60);
  assert.equal(malformed.node('#libOnly').checked, false);
  assert.equal(decodeURIComponent(malformed.location.href), 'https://example.test/search/?q=엄마');
  const result = await search(link(472, 120, '달'));
  result.ctx.window.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: 20 }));
  await result.keywords();
  result.draw();
  assert.equal(result.location.hash, '');
  assert.equal(result.cards().length, 120);
  assert.equal(result.ctx.scrollY, 0);
});

test('명시한 범위 안에 있는 601·875번째 책과 자동 펼치기 경계인 600번째 책은 목록에서 복원한다', async () => {
  for (const [rank, shown] of [[601, 660], [875, 900], [600, 120]]) {
    const result = await search(link(rank, shown));
    result.draw();
    await result.keywords();
    assert.equal(result.cards().length, Math.max(shown, 600));
    assert.equal(result.location.hash, '#isbn=' + ids[rank - 1]);
    assert.equal(result.ctx.scrollY, rank * 100 - 58);
    assert.equal(result.node('#sharedBook').hidden, true);
  }
});

test('먼 ISBN은 상세 링크와 해시를 남기고 과도한 shown만 제한한다. 새 검색에서는 링크를 숨긴다', async () => {
  for (const [url, rank, count] of [[link(800).replace('&shown=120', ''), 800, 60], [link(1600, 1800, '달'), 1600, 1200]]) {
    const result = await search(url);
    await result.keywords();
    result.draw();
    const target = result.node('#sharedBook');
    assert.equal(target.hidden, false);
    assert.equal(target.href, '/b/?isbn=' + ids[rank - 1]);
    assert.match(target.textContent, /엄마/);
    assert.equal(result.cards().length, count);
    assert.equal(result.ctx.scrollY, 0);
    result.ctx.window.dispatchEvent(new Event('pagehide'));
    assert.equal(result.location.hash, '#isbn=' + ids[rank - 1]);
    result.node('#q').value = '다른 검색';
    result.node('#q').dispatchEvent(new Event('input'));
    assert.equal(target.hidden, true);
    assert.equal(result.location.hash, '');
  }
});

test('직접 더 펼친 뒤 돌아온 목록은 공유 주소 한도보다 커도 초점과 함께 복원한다', async () => {
  const url = link(1600, 1620);
  const local = await search(url, null, { url, place: { isbn: ids[1599], top: 102, focus: true } });
  local.draw();
  assert.equal(local.cards().length, 1620);
  assert.equal(local.ctx.scrollY, 160000 - 102);
  assert.equal(local.ctx.document.activeElement.dataset.isbn, ids[1599]);
});

test('공개 색인의 여러 단어 검색은 제목 안에서 이어진 문구만 승격하고 기존 대출순·권수·공유 위치를 보존한다', async () => {
  const index = JSON.parse(await readFile(new URL('../public/data/search/title.json', import.meta.url), 'utf8'));
  const { ctx, location, draw, cards } = await search('/search/?q=엄마', null, null, index);
  const rows = Array.from(runInNewContext('rows', ctx));
  const navigate = (q, isbn) => {
    location.search = new URLSearchParams({ q });
    location.hash = isbn ? 'isbn=' + isbn : '';
    ctx.window.dispatchEvent(new Event('popstate'));
    draw();
    return Array.from(runInNewContext('hits', ctx), b => b.isbn);
  };
  for (const q of ['나무 이야기', '곰 책', '공룡 책', ' 아기  \t곰 ', '백희나 알사탕', ' 나무이야기 ', '엄마']) {
    const matches = catalog.basicMatcher(q), phrase = catalog.norm(q);
    const old = rows.filter(b => matches(b.key)).sort((a, b) => (catalog.norm(b.title).startsWith(phrase)
      - catalog.norm(a.title).startsWith(phrase)) || b.total - a.total);
    const starts = old.filter(b => catalog.norm(b.title).startsWith(phrase));
    const rest = old.slice(starts.length);
    const middle = rest.filter(b => catalog.norm(b.title).includes(phrase));
    const scattered = rest.filter(b => !catalog.norm(b.title).includes(phrase));
    const expected = /\s/.test(q.trim()) ? [...starts, ...middle, ...scattered] : old;
    assert.deepEqual(navigate(q), expected.map(b => b.isbn), q);
    if (q === '나무 이야기') {
      const moved = old.slice(0, 60).find(b => expected.indexOf(b) >= 60);
      assert.ok(moved);
      navigate(q, moved.isbn);
      assert.equal(cards()[expected.indexOf(moved)].getBoundingClientRect().top, 58);
      assert.equal(location.hash, '#isbn=' + moved.isbn);
    }
  }
});
