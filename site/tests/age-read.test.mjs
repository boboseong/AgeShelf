// site/에서 node --test tests/age-read.test.mjs. 실제 목록 스크립트와 카드 저장·묶음 코드를 메모리에서 실행한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as AgeShelfBiblio from '../src/lib/biblio.js';

const source = await readFile(new URL('../src/pages/age/[age].astro', import.meta.url), 'utf8');
const script = source.match(/<script is:inline define:vars=.*?>([\s\S]*?)<\/script>/)[1];
const cards = await readFile(new URL('../public/js/card.js', import.meta.url), 'utf8');
const A = '9788953581166', B = '9788953581180';
const row = (isbn, rank, group = -1, edition = -1) =>
  [isbn, isbn, '', 0, '', null, '', 3, 0, 0, '', 0, 0, 100, rank, 0.87, 973, group, '', 1, 0, group, edition];
const next = () => new Promise(resolve => setImmediate(resolve));

async function page({ rows = [row(A, 1, 0), row(B, 2, 0)], query = '?ce=0&au=GIMC%7CDPS', held } = {}) {
  const window = new EventTarget(), document = new EventTarget(), storage = new Map();
  if (held) {
    storage.set('ageshelf.lib', JSON.stringify({ code: '123' }));
    storage.set('ageshelf.libOnly', '1');
  }
  const localStorage = { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) };
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, Object.assign(new EventTarget(), {
      setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, hasAttribute: () => false,
      querySelector: () => null, querySelectorAll: () => [],
    }));
    return nodes.get(id);
  };
  const list = node('#list'), chip = Object.assign(new EventTarget(), { dataset: { ce: '80' }, classList: { toggle() {} } });
  const total = { parentElement: chip };
  document.querySelectorAll = s => s === '.chip[data-ce]' ? [chip] : s === '.chip[data-ce] small' ? [total] : [];
  document.querySelector = s => s === '#list .rd-out:not([hidden])' ? list.fading
    : /^#\w+$/.test(s) && s !== '#libOn' ? node(s) : null;
  // 카드 삽입·삭제와 순위 줄만 흉내 낸다.
  const insert = (at, html) => {
    for (const line of html.trim().split('\n').filter(Boolean)) {
      const data = JSON.parse(line), link = { firstChild: { data: '#' + data.position } };
      const card = { ...data, link, dataset: { isbn: data.i }, querySelector: s => s === '.rank > a' ? link : null,
        remove: () => list.children.splice(list.children.indexOf(card), 1),
        insertAdjacentHTML: (_, text) => insert(list.children.indexOf(card), text) };
      list.children.splice(at++, 0, card);
    }
  };
  Object.defineProperty(list, 'innerHTML', { set(html) { list.children = []; insert(0, html); } });
  list.insertAdjacentHTML = (_, html) => insert(list.children.length, html);
  const ctx = { window, document, localStorage, URLSearchParams, CustomEvent, queueMicrotask, age: 3, label: '3세',
    base: '', topics: [], profAges: [], tabDesc: {}, years: [], popularCe: 80, perlib: null, history: { replaceState() {} },
    location: { pathname: '/age/3/', search: query }, scrollY: 4381, scrollTo: (_, y) => { ctx.y = y; },
    fetch: async () => ({ ok: true, json: async () => ({ rows, pubs: [], forms: [], authors: ['GIMC|DPS'], series: ['구름빵'] }) }) };
  runInNewContext(cards, ctx);
  window.AgeShelfBiblio = AgeShelfBiblio;
  window.AgeShelfLoadHoldings = async () => held;
  window.AgeShelfCard = (b, opts) => JSON.stringify({ i: b.i, rd: b.rd, more: opts.more, position: opts.rank }) + '\n';
  runInNewContext(script, ctx);
  await next();
  const otherTab = async books => {
    localStorage.setItem('ageshelf.read', JSON.stringify({ v: 1, books }));
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ageshelf.read' }));
    await next();
  };
  return { ctx, node, list, total, otherTab, read: window.AgeShelfRead, ids: () => list.children.map(c => c.i) };
}

test('3세 구름빵 대표에 별점을 주면 사라진 뒤 다음 권이 올라오고 되돌리면 펼치기도 복원된다', async () => {
  const { ctx, list, node, ids, read, total, otherTab } = await page();
  assert.deepEqual(ids(), [A]);
  assert.equal(node('#expandAll').hidden, false);
  assert.equal(read.set(A, 4), true);
  const undo = read.undo(A, null);
  list.fading = true;
  await next();
  assert.deepEqual(ids(), [A]);
  list.fading = false;
  list.children[0].hidden = true;
  list.dispatchEvent(new CustomEvent('ageshelf:readhidden', { detail: { y: 4700 } }));
  assert.equal(ctx.y, 4700);
  assert.deepEqual(ids(), [B]);
  assert.equal(node('#listInfo').innerHTML, '1권');
  assert.equal(total.textContent, '1');
  assert.equal(node('#expandAll').hidden, true);
  assert.equal(list.children[0].more.s, 0);
  assert.equal(undo(), true);
  await next();
  assert.deepEqual(ids(), [A]);
  assert.equal(node('#expandAll').hidden, false);
  node('#expandAll').dispatchEvent(new Event('click'));
  await next();
  assert.deepEqual(ids(), [A, B]);
  await otherTab({ [B]: { r: 3 }, outside: { r: 5 } });
  assert.deepEqual(ids(), [A]);
  assert.equal(node('#listInfo').innerHTML, '1권');
  assert.equal(node('#oneBar').hidden, true);
  assert.match(node('#readBar').innerHTML, />1권</);
  await otherTab({});
  assert.deepEqual(ids(), [A, B]);
  assert.equal(node('#readBar').hidden, true);
  assert.equal(total.textContent, '2');
});

test('읽은 책 보기에서는 묶음 대표로 표시되는 별점만 세고 0권에도 다시 숨길 수 있다', async () => {
  const { ctx, ids, node, otherTab } = await page();
  await otherTab({ [A]: { r: 3 }, [B]: { r: 4 } });
  assert.match(node('#readBar').innerHTML, />2권</);
  await runInNewContext('showRead = true; render()', ctx);
  assert.deepEqual(ids(), [A]);
  assert.match(node('#readBar').innerHTML, />1권</);
  await otherTab({ [B]: { r: 4 } });
  assert.deepEqual(ids(), [A]);
  assert.match(node('#readBar').innerHTML, />0권<.*다시 숨기기/);
  assert.equal(node('#readBar').hidden, false);
});

test('같은 책의 다른 판과 소장 필터를 적용한 0권 결과와 읽은 책 보기의 별점을 동기화한다', async () => {
  const rows = [row(A, 1, 0, 1), row(B, 2, 0), row('other', 3, 0, 1)];
  const { ctx, ids, node, list, otherTab } = await page({ rows, held: new Set([A]) });
  await otherTab({ other: { r: 4 } });
  assert.deepEqual(ids(), []);
  assert.equal(node('#oneBar').hidden, true);
  assert.match(node('#listInfo').innerHTML, /0권/);
  runInNewContext('showRead = true; render()', ctx);
  await next();
  assert.deepEqual(ids(), [A]);
  assert.equal(list.children[0].rd, 4);
  await otherTab({});
  assert.equal(list.children[0].rd, undefined);
  const pending = Promise.withResolvers();
  ctx.window.AgeShelfLoadHoldings = () => pending.promise;
  const rendering = ctx.render();
  await otherTab({ [A]: { r: 2 } });
  assert.equal(list.hidden, true);
  pending.resolve(new Set([B]));
  await rendering;
  assert.deepEqual(ids(), [B]);
});

test('300권까지 펼친 목록은 읽음 변경·다른 탭 복원 뒤에도 펼친 권수와 스크롤, 순위가 맞는다', async () => {
  const rows = Array.from({ length: 302 }, (_, i) => row(String(i + 1), i + 1));
  const { list, read, node, ctx, otherTab } = await page({ rows, query: '?one=none' });
  for (let i = 0; i < 2; i++) node('#moreBtn').dispatchEvent(new Event('click'));
  const keep = list.children[126];
  assert.equal(read.set('126', 4), true);
  await next();
  assert.equal(list.children.length, 300);
  assert.equal(list.children[125], keep);
  assert.equal(keep.link.firstChild.data, '#126');
  assert.match(node('#moreBtn').textContent, /남은 1권/);
  assert.equal(ctx.y, ctx.scrollY);
  await otherTab({});
  assert.equal(list.children[126], keep);
  assert.equal(keep.link.firstChild.data, '#127');
  assert.match(node('#moreBtn').textContent, /남은 2권/);
});
