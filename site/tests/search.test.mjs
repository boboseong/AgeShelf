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

async function search(url, held, saved, index = title, setup) {
  const location = new URL(url, 'https://example.test');
  const history = { state: { search: saved }, replaceState(state, _, url) { this.state = state; location.href = new URL(url, location).href; } };
  const window = new EventTarget(), document = new EventTarget(), nodes = new Map(), frames = new Set();
  class Element extends EventTarget {
    focus(options) { document.activeElement = this; this.preventScroll = options?.preventScroll; }
    set textContent(value) { this.text = value; this.button = null; }
    get textContent() { return this.text; }
    append(_, button) { this.button = button; }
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
  document.createElement = () => new Element();
  document.querySelectorAll = () => [];
  document.querySelector = s => s.startsWith('a.card') ? cards().find(c => s.includes(c.dataset.isbn)) : node(s);
  window.AgeShelfLib = { get: () => ({ code: '111314', name: '서울도서관' }), only: () => !!held, watch() {}, catalog: async () => catalog };
  window.AgeShelfLoadHoldings = async () => held;
  let timer;
  const ctx = {
    window, document, history, location, URLSearchParams, AbortController, CSS: { escape: String }, base: '', nBooks: index.i.length,
    console, performance, innerHeight: 800, scrollY: 0, scrollBy: (_, dy) => { ctx.scrollY += dy; },
    setTimeout: fn => timer = fn, clearTimeout() {},
    requestAnimationFrame(fn) { frames.add(fn); return fn; }, cancelAnimationFrame: fn => frames.delete(fn),
    fetch: async url => ({ ok: true, json: async () => url.includes('title.json') ? index : keywords }),
  };
  setup?.(ctx);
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

const tagged = { ...title, tags: { '거미': 0, '거미줄': 0 }, x: [1, 1] };
const part = { '거미': [[0, 30, 4, 0], [1, 60, 19, 1], [2, 80, 10, 1]], '거미줄': [[3, 88, 5, 1]] };
function withTags(ctx) {
  const fetch = ctx.fetch;
  ctx.fetch = async (url, opts) => url.includes('tags/0.json')
    ? { ok: true, json: async () => part } : fetch(url, opts);
}

test('태그 검색은 가중치순으로 열리고 추가 태그·정렬·그림책·해제·공유 주소가 연동된다', async () => {
  const { node, cards, location } = await search('/search/?tag=거미', null, null, tagged, withTags);
  const order = () => cards().map(b => b.dataset.isbn);
  assert.deepEqual(order(), [ids[2], ids[1], ids[0]]);
  assert.equal(node('#tagBar').hidden, false);
  assert.equal(node('#tagName').textContent, '#거미');
  assert.match(node('#count').textContent, /대표 2권 · 추가 1권/);
  node('#tagSort').value = 'raw';
  node('#tagSort').dispatchEvent(new Event('change'));
  assert.deepEqual(order(), [ids[1], ids[2], ids[0]]);
  node('#tagSort').value = 'loans';
  node('#tagSort').dispatchEvent(new Event('change'));
  assert.deepEqual(order(), ids.slice(0, 3));
  node('#includeExtra').checked = false;
  node('#includeExtra').dispatchEvent(new Event('change'));
  assert.deepEqual(order(), [ids[1], ids[2]]);
  node('#picOnly').checked = true;
  node('#picOnly').dispatchEvent(new Event('change'));
  assert.deepEqual(order(), [ids[1]]);
  assert.equal(decodeURIComponent(location.search), '?tag=거미&extra=0&sort=loans&pic=1');
  const shared = await search(location.href, null, null, tagged, withTags);
  assert.deepEqual(shared.cards().map(b => b.dataset.isbn), order());
  node('#q').value = '다른 책';
  node('#q').dispatchEvent(new Event('input'));
  assert.equal(order().length, 0);
  node('#tagOff').dispatchEvent(new Event('click'));
  assert.equal(node('#tagBar').hidden, true);
  assert.equal(location.searchParams.get('q'), '다른 책');
  assert.equal(location.searchParams.has('tag'), false);
});

test('제목 검색과 원문 검색에서 이미 찾은 책은 중복하지 않고 정확한 태그를 먼저 보여 준다', async () => {
  const index = { ...tagged, t: ['거미', ...title.t.slice(1)] };
  const result = await search('/search/?q=거미', null, null, index, ctx => {
    withTags(ctx);
    const fetch = ctx.fetch;
    ctx.fetch = async (url, opts) => url.includes('kw.json')
      ? { ok: true, json: async () => ({ r: [0, 1, 2], kw: ['거미', '거미', '거미'] }) } : fetch(url, opts);
  });
  await result.keywords();
  assert.deepEqual(result.cards().map(b => b.dataset.isbn), [ids[0], ids[2], ids[1], ids[3]]);
  assert.equal(result.node('#tagSuggestions').hidden, false);
});

test('태그의 소장 조건과 공유 ISBN을 유지하고 늦게 도착한 다른 조회를 무시한다', async () => {
  const held = new Set([ids[0], ids[2]]);
  const target = await search('/search/?tag=거미#isbn=' + ids[0], held, null, tagged, withTags);
  assert.deepEqual(target.cards().map(b => b.dataset.isbn), [ids[2], ids[0]]);
  assert.equal(target.ctx.scrollY, 200 - 58);
  const pending = Promise.withResolvers();
  const view = await search('/search/?tag=거미', null, null, tagged, ctx => {
    const fetch = ctx.fetch;
    ctx.fetch = (url, opts) => url.includes('tags/') ? pending.promise : fetch(url, opts);
  });
  view.node('#tagOff').dispatchEvent(new Event('click'));
  pending.resolve({ ok: true, json: async () => part });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.cards().length, 0);
  assert.equal(view.node('#count').textContent, '');
});

test('태그 조각이 실패하면 다른 책을 보여 주지 않고 같은 조건으로 재시도한다', async () => {
  let attempt = 0;
  const view = await search('/search/?tag=거미&extra=0', null, null, tagged, ctx => {
    ctx.console = { error() {} };
    withTags(ctx);
    const fetch = ctx.fetch;
    ctx.fetch = async (url, options) => url.includes('tags/') && attempt++ === 0 ? { ok: false, status: 502 } : fetch(url, options);
  });
  assert.equal(view.cards().length, 0);
  assert.match(view.node('#count').textContent, /불러오지 못했습니다/);
  view.node('#count').button.dispatchEvent(new Event('click'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(view.cards().map(b => b.dataset.isbn), [ids[2], ids[1]]);
});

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

test('제목 색인 실패를 다시 시도할 때 중복 요청 없이 검색어·그림책·소장 필터와 공유 ISBN을 복원한다', async () => {
  const index = { ...title, x: ids.map(() => 1) }, held = new Set(ids.filter((_, i) => i % 2));
  const url = link(444).replace('&shown', '&pic=1&shown');
  const pending = Promise.withResolvers(), requests = [], errors = [];
  const { node, ctx, draw, location, keywords } = await search(url, held, null, index, ctx => {
    ctx.console = { error: e => errors.push(e.message) };
    ctx.fetch = async (url, options) => {
      if (url.includes('kw.json')) return { ok: false, status: 502 };
      requests.push(options?.cache);
      if (requests.length === 1) return { ok: false, status: 503 };
      if (requests.length === 2) return pending.promise;
      return { ok: true, json: async () => index };
    };
  });
  const info = node('#count'), first = info.button;
  assert.equal(first?.id, 'titleRetry');
  first.dispatchEvent(new Event('click'));
  first.dispatchEvent(new Event('click'));
  assert.equal(requests.length, 2);
  assert.equal(info.button, null);
  assert.equal(ctx.document.activeElement, info);
  assert.equal(info.preventScroll, true);
  pending.resolve({ ok: false, status: 504 });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(info.button.id, 'titleRetry');
  assert.equal(ctx.document.activeElement, info.button);
  info.button.dispatchEvent(new Event('click'));
  await new Promise(resolve => setImmediate(resolve));
  draw();
  assert.deepEqual(requests.slice(1), ['reload', 'reload']);
  assert.equal(info.button, null);
  assert.equal(ctx.document.activeElement, info);
  assert.equal(location.pathname + location.search + location.hash, url.replace('shown=120', 'shown=240'));
  assert.equal(node('#libOnly').checked, true);
  assert.equal(node('#picOnly').checked, true);
  assert.equal(ctx.scrollY, 22200 - 58);
  await keywords();
  assert.equal(info.button.id, 'kwRetry');
  info.button.dispatchEvent(new Event('click'));
  assert.equal(requests.length, 3);
  assert.deepEqual(errors, ['search: 503', 'search: 504', 'search: 502']);
});

test('검색 모듈도 다시 요청하고 사용자가 옮긴 초점은 반복 실패 뒤에도 유지한다', async () => {
  let attempts = 0;
  const { node, ctx, cards } = await search('/search/?pic=1', null, null, { ...title, x: [1] }, ctx => {
    ctx.console = { error() {} };
    ctx.window.AgeShelfLib.catalog = async () => {
      if (++attempts < 3) throw new Error('offline');
      return catalog;
    };
  });
  const info = node('#count');
  assert.equal(info.button?.id, 'titleRetry');
  assert.equal(ctx.document.activeElement, node('#q'));
  info.button.dispatchEvent(new Event('click'));
  node('#q').focus();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.document.activeElement, node('#q'));
  info.button.dispatchEvent(new Event('click'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 3);
  assert.equal(info.button, null);
  assert.equal(cards().length, 1);
});

test('모듈이 먼저 실패하면 전송 중인 제목 색인을 중단한 뒤에만 재시도한다', async () => {
  const events = [];
  let attempts = 0;
  const { node, cards } = await search('/search/?q=엄마', null, null, title, ctx => {
    ctx.console = { error() {} };
    ctx.window.AgeShelfLib.catalog = async () => {
      if (++attempts === 1) throw new Error('offline');
      return catalog;
    };
    ctx.fetch = async (url, options) => {
      events.push('fetch');
      if (events.length === 1) return new Promise((_, reject) => {
        options?.signal?.addEventListener('abort', () => {
          events.push('abort');
          reject(options.signal.reason);
        });
      });
      return { ok: true, json: async () => title };
    };
  });
  node('#count').button.dispatchEvent(new Event('click'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['fetch', 'abort', 'fetch']);
  assert.equal(cards().length, 60);
});

test('필터 지우기는 스크롤 없이 요약으로 초점을 돌리고 검색어와 소장 필터를 유지한다', async () => {
  const held = new Set(ids.slice(0, 3));
  const { ctx, node, cards, location } = await search('/search/?q=엄마&pic=1', held, null, { ...title, x: [1] });
  node('#filters').open = true;
  assert.equal(node('#filterFoot').hidden, false);
  assert.equal(cards().length, 1);
  node('#clearFilters').focus();
  node('#clearFilters').dispatchEvent(new Event('click'));
  assert.equal(node('#filterFoot').hidden, true);
  assert.equal(ctx.document.activeElement, node('#filters summary'));
  assert.equal(node('#filters summary').preventScroll, true);
  assert.equal(node('#filters').open, true);
  assert.equal(node('#q').value, '엄마');
  assert.equal(node('#libOnly').checked, true);
  assert.equal(decodeURIComponent(location.search), '?q=엄마');
  assert.deepEqual(cards().map(c => c.dataset.isbn), [...held]);
});

test('필터 요약이 고정 머리글 뒤나 화면 밖에 있을 때만 초점 테두리까지 보이도록 이동한다', async () => {
  for (const top of [-367, -129, 8.6, 261, 790]) {
    const { ctx, node } = await search('/search/?pic=1');
    const summary = node('#filters summary');
    node('#filters').open = true;
    ctx.scrollY = 600;
    summary.getBoundingClientRect = () => ({ top: top + 600 - ctx.scrollY, bottom: top + 633 - ctx.scrollY });
    node('#clearFilters').dispatchEvent(new Event('click'));
    const rect = summary.getBoundingClientRect(), edge = node('header').getBoundingClientRect().bottom;
    assert.equal(ctx.document.activeElement, summary);
    if (top < edge) assert.ok(rect.top >= edge + 4 && rect.top < edge + 5);
    else if (top + 33 > ctx.innerHeight) assert.equal(rect.bottom, ctx.innerHeight - 4);
    else assert.equal(ctx.scrollY, 600);
  }
});

test('조건을 모두 지운 뒤 도착한 제목 색인 실패는 숨기고 다음 검색부터 재시도를 제공한다', async () => {
  const pending = Promise.withResolvers();
  let requests = 0;
  const { ctx, node, cards } = await search('/search/?q=엄마&pic=1', new Set([ids[0]]), null, title, ctx => {
    ctx.console = { error() {} };
    const fetch = ctx.fetch;
    ctx.fetch = async (...args) => {
      if (++requests === 1) return pending.promise;
      if (requests === 2) return { ok: false, status: 503 };
      return fetch(...args);
    };
  });
  const q = node('#q'), info = node('#count');
  q.value = '   ';
  q.dispatchEvent(new Event('input'));
  node('#filters').open = true;
  node('#clearFilters').dispatchEvent(new Event('click'));
  pending.reject(new Error('offline'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(info.textContent, '');
  assert.equal(info.button, null);
  assert.equal(ctx.document.activeElement, node('#filters summary'));
  q.value = '달';
  q.dispatchEvent(new Event('input'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(info.button.id, 'titleRetry');
  info.button.dispatchEvent(new Event('click'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 3);
  assert.equal(cards().length, 1);
});

test('제목 색인을 기다리다 검색어만 지우면 남은 필터의 오류와 재시도를 유지한다', async () => {
  const pending = Promise.withResolvers();
  const { node, cards } = await search('/search/?q=엄마&pic=1', null, null, { ...title, x: [1] }, ctx => {
    ctx.console = { error() {} };
    const fetch = ctx.fetch;
    ctx.fetch = () => { ctx.fetch = fetch; return pending.promise; };
  });
  node('#q').value = '';
  node('#q').dispatchEvent(new Event('input'));
  pending.reject(new Error('offline'));
  await new Promise(resolve => setImmediate(resolve));
  const info = node('#count');
  assert.equal(info.button.id, 'titleRetry');
  info.button.dispatchEvent(new Event('click'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cards().length, 1);
  assert.equal(node('#picOnly').checked, true);
});
