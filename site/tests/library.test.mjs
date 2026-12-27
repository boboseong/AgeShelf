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

function setup(fetch, globals = {}) {
  const storage = new Map([['ageshelf.lib', JSON.stringify(saved)]]);
  const window = new EventTarget();
  const document = new EventTarget();
  document.querySelectorAll = () => [];
  const localStorage = { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) };
  runInNewContext(source, { window, document, localStorage, fetch, URL, URLSearchParams, ...globals });
  const lib = window.AgeShelfLib;
  lib.directory = async () => ({ libs: [] });
  return { lib, storage, window, document };
}

function copyPage(clipboard) {
  const timers = new Set(), opened = [], close = {};
  const { lib, window, document, storage } = setup(undefined, {
    navigator: { clipboard }, setTimeout: fn => { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn),
  });
  const toast = { hidden: true, querySelector: () => close };
  document.getElementById = id => id === 'copyToast' ? toast : { querySelector: () => null };
  const branch = { ...saved, search: 'https://example.test/search' };
  window.__libsDir = { libs: [branch] };
  window.open = (...args) => { opened.push(args); };
  return { lib, window, toast, close, opened, timers, branch, storage };
}

const settled = () => new Promise(resolve => setImmediate(resolve));

// 두 화면의 실제 선택 이벤트를 실행하고, 브라우저가 닫힌 select에서 발생시키는 change를 재현한다.
async function picker(prefix, { only = true, ready = true } = {}) {
  const age = prefix === 'lib';
  const page = await readFile(new URL('../src/pages/' + (age ? 'age/[age]' : 'shelf') + '.astro', import.meta.url), 'utf8');
  const start = page.indexOf('let pickerRequest = 0;');
  const end = page.indexOf(age ? "document.querySelectorAll('.chip[data-f]')" : 'function showKind(', start);
  const { window, lib, document, storage } = setup(), nodes = new Map();
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, Object.assign(new EventTarget(), {
      value: '', parentElement: {}, setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k]; },
      focus(opts) { document.activeElement = this; this.preventScroll = opts?.preventScroll; },
      contains: () => false, replaceChildren() { this.value = ''; }, add() {},
    }));
    return nodes.get(id);
  };
  const el = name => $('#' + prefix + name);
  el('Pick').hidden = true;
  el('Query').addEventListener('ageshelf:reset', () => { el('Query').value = ''; });
  const candidate = { ...saved, n: 1, lat: 37, lon: 127 };
  lib.directory = async () => ({ libs: [candidate] });
  lib.setOnly(only);
  const updates = { renders: 0, bars: [], loads: [], links: [] };
  const state = { lib: saved, libOnly: only };
  window.AgeShelfLoadHoldings = (code, filter) => updates.loads.push([code, filter]);
  window.AgeShelfSyncActs = () => updates.links.push(lib.get()?.code);
  const navigator = { geolocation: { getCurrentPosition: cb => cb({ coords: { latitude: 37, longitude: 127 } }) } };
  runInNewContext(page.slice(start, end), {
    window, document, $, L: lib, state, current: ready ? [] : null, base: '', esc: String, Event, navigator,
    Option: class { dataset = {}; }, render() { updates.renders++; }, renderWant() {},
    syncLibBar() { updates.bars.push(state.lib?.name); },
  });
  const click = name => { if (!el(name).disabled) el(name).dispatchEvent(new Event('click')); };
  const change = code => {
    const sel = el('Select');
    sel.focus(); sel.value = code;
    sel.selectedOptions = [{ textContent: '새 도서관', dataset: { name: '새 도서관', region: '11' } }];
    sel.dispatchEvent(new Event('change'));
  };
  return { lib, document, el, click, change, updates, window, storage };
}

test('소장 필터를 끈 목록에서는 도서관 저장·해제·다른 탭 변경·뒤로 가기가 표시와 소장 링크만 갱신한다', async () => {
  const { el, click, change, updates, window, storage } = await picker('lib', { only: false });
  click('Change'); await settled();
  change('111431'); click('Apply');
  assert.equal(el('Change').preventScroll, true);
  assert.equal(updates.links.at(-1), '111431');
  click('Clear');
  assert.equal(el('Open').preventScroll, true);
  assert.equal(updates.links.at(-1), undefined);
  storage.set('ageshelf.lib', JSON.stringify(saved));
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ageshelf.lib' }));
  assert.equal(updates.links.at(-1), saved.code);
  storage.set('ageshelf.lib', JSON.stringify({ ...saved, name: '다른 도서관', code: '111108' }));
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  assert.equal(updates.links.at(-1), '111108');
  assert.deepEqual(updates.bars, ['새 도서관', undefined, saved.name, '다른 도서관']);
  assert.deepEqual(updates.loads, [['111431', false], [undefined, false], [saved.code, false], ['111108', false]]);
  assert.equal(updates.renders, 0);
});

test('준비 전 목록과 소장 필터가 켜지거나 풀리는 목록에서는 기존처럼 결과를 다시 구한다', async () => {
  const pending = await picker('lib', { only: false, ready: false });
  pending.click('Clear');
  assert.equal(pending.updates.renders, 1);
  const { click, updates, lib, window } = await picker('lib', { only: false });
  lib.setOnly(true);
  window.dispatchEvent(Object.assign(new Event('storage'), { key: 'ageshelf.libOnly' }));
  assert.equal(updates.renders, 1);
  click('Clear');
  assert.equal(updates.renders, 2);
  assert.deepEqual(updates.loads, []);
});

for (const [prefix, mode] of [['lib', 'Near'], ['lib', 'Change'], ['wt', 'Change']]) {
  test(`${prefix} ${mode}에서 탐색·닫기는 저장하지 않고 직접 확정할 때만 저장하고 초점을 돌린다`, async () => {
    const { lib, document, el, click, change } = await picker(prefix);
    click(mode); await settled();
    change('111108'); change('111431');
    assert.equal(lib.get().code, saved.code);
    assert.equal(el('Pick').hidden, false);
    assert.equal(document.activeElement, el('Select'));
    click('Close');
    assert.equal(lib.get().code, saved.code);
    assert.equal(document.activeElement, el(mode));
    click(mode); await settled();
    assert.equal(el('Apply').disabled, true);
    change('111431'); click('Apply');
    assert.equal(lib.get().code, '111431');
    assert.equal(lib.get().region, '11');
    assert.equal(lib.only(), true);
    assert.equal(el('Pick').hidden, true);
    assert.equal(document.activeElement, el('Change'));
  });
}

test('검색을 시작하면 이전 지역의 후보와 늦은 조회를 버리고 검색 결과의 명시적 선택은 바로 저장한다', async () => {
  for (const prefix of ['lib', 'wt']) {
    const { lib, el, click, change } = await picker(prefix);
    click('Change'); await settled();
    change('111108');
    const pending = Promise.withResolvers();
    lib.directory = () => pending.promise;
    el('Region').dispatchEvent(new Event('change'));
    assert.equal(el('Apply').disabled, true);
    el('Query').value = '어린이';
    el('Query').dispatchEvent(new Event('input'));
    pending.resolve({ libs: [{ ...saved, n: 1 }] });
    await settled();
    assert.equal(el('Select').disabled, true);
    assert.equal(lib.get().code, saved.code);
    el('Query').dispatchEvent(new CustomEvent('ageshelf:pick', { detail: { ...saved, code: '111431' } }));
    assert.equal(lib.get().code, '111431');
    assert.equal(el('Pick').hidden, true);
  }
});

test('공개 도서관 목록 전체에서 직접 검색·POST·제목 복사형을 유지하고 주소가 없으면 열지 않는다', async () => {
  const { lib } = setup();
  const { fields, libs } = JSON.parse(await readFile(new URL('../public/data/libs.json', import.meta.url), 'utf8'));
  for (const row of libs) {
    const l = Object.fromEntries(fields.map((key, i) => [key, row[i]]));
    const k = lib.link(l, '9780000000001', '구름빵');
    const post = l.search.startsWith('POST ');
    const raw = (post ? l.search.split(' ')[2] : l.search || l.home).trim();
    if (!raw || raw === '-') {
      assert.equal(k.href, '', l.code);
      assert.equal(k.direct, false, l.code);
      continue;
    }
    assert.match(k.href, /^https?:\/\//i, l.code);
    if (!post && k.direct) {
      const expected = raw.split('{t}').join(encodeURIComponent('구름빵')).split('{q}').join('9780000000001');
      assert.equal(k.href, expected, l.code);
    }
    assert.equal(new URL(k.href).hostname, new URL(/^https?:\/\//i.test(raw) ? raw : 'http://' + raw).hostname, l.code);
    assert.equal(k.direct, post || /\{[tq]\}/.test(l.search), l.code);
    assert.equal(k.post, post ? l.search : undefined, l.code);
  }
});

test('GET·POST의 반복 자리표시자를 모두 채우고 제목의 특수문자는 원문으로 전달한다', () => {
  const { lib, document } = setup();
  const isbn = '9780000000001', title = '구름빵 $& {q} & + / % #';
  const qs = 't={t}&pair={q}-{t}-{q}-{t}&id={q}';
  const get = lib.link({ search: 'lib.example.test/search?' + qs }, isbn, '(시리즈) ' + title + ' : 부제');
  const expected = [['t', title], ['pair', [isbn, title, isbn, title].join('-')], ['id', isbn]];
  assert.deepEqual([...new URL(get.href).searchParams], expected);

  const fields = [];
  const form = { style: {}, appendChild: i => fields.push([i.name, i.value]), submit() {}, remove() {} };
  document.createElement = tag => tag === 'form' ? form : {};
  document.body = { appendChild() {} };
  lib.submitPost('POST utf-8 lib.example.test/search ' + qs, isbn, title);
  assert.equal(form.action, 'http://lib.example.test/search');
  assert.deepEqual(fields, expected);
});

test('복사형 주소를 보정하고 잘못된 GET과 POST는 유효한 홈페이지 또는 수동 안내로 돌아간다', () => {
  const { lib, window, branch, opened, toast } = copyPage();
  const home = '  lib.yongin.go.kr/dongcheon  ';
  for (const invalid of ['-', '검색', '/search', '../a', '//example.test', 'ftp://example.test', 'javascript:foo', 'https://-', 'https://lib.test:99999']) {
    const fallback = lib.link({ search: invalid + '?q={q}', home }, '1', '구름빵');
    assert.equal(fallback.href, 'http://lib.yongin.go.kr/dongcheon');
    assert.equal(fallback.direct, false);
    const post = 'POST utf-8 ' + invalid + ' q={q}';
    const k = lib.link({ search: post, home: invalid }, '1', '구름빵');
    assert.equal(k.href, '');
    assert.equal(k.post, undefined);
    lib.submitPost(post, '1', '구름빵');
  }
  branch.search = ''; branch.home = '-';
  const card = window.AgeShelfActs('1', '구름빵', true, true, 'https://example.test/book');
  assert.doesNotMatch(card, /도서관 ↗/);
  assert.match(card, /data-act="naru"[^>]*보기">정보나루 ↗/);
  lib.search('1', '구름빵');
  assert.equal(opened.length, 0);
  assert.match(toast.innerHTML, /<b>구름빵<\/b>.*ISBN <b>1<\/b>/);
  branch.home = home;
  lib.search('1', '구름빵');
  assert.deepEqual(opened, [['http://lib.yongin.go.kr/dongcheon', '_blank']]);
});

async function wantPage() {
  const shelf = await readFile(new URL('../src/pages/shelf.astro', import.meta.url), 'utf8');
  const render = shelf.slice(shelf.indexOf('const W = window.AgeShelfWant'), shelf.indexOf("$('#wtList').addEventListener('click'"));
  const { lib, window } = setup(), list = {};
  lib.holdings = async () => new Set(['123']);
  window.AgeShelfWant = { all: () => ({ 123: { t: '구름빵' } }) };
  window.AgeShelfBiblio = { splitTitle: main => ({ main }) };
  window.AgeShelfCovers = { image: () => '' };
  window.AgeShelfCvActs = () => '';
  const $ = id => id === '#wtList' ? list : {};
  const renderWant = runInNewContext(render + '\nrenderWant', { window, $, base: '', esc: String });
  return { lib, window, list, renderWant };
}

test('내 책은 소장 분류를 먼저 보여 주고 유효한 주소가 확인된 경우에만 검색 버튼을 켠다', async () => {
  for (const home of ['-', 'lib.yongin.go.kr/bojeong']) {
    const { lib, list, renderWant } = await wantPage();
    const directory = Promise.withResolvers();
    lib.directory = () => directory.promise;
    await renderWant();
    assert.match(list.innerHTML, /이 도서관에 있는 책.*isbn=123#holdings/s);
    directory.resolve({ libs: [{ ...saved, home }] });
    await settled();
    assert.equal(list.innerHTML.includes('data-find'), home !== '-');
    assert.equal(list.innerHTML.includes('isbn=123#holdings'), home === '-');
  }
});

test('내 책에서 주소만 실패하면 같은 도서관의 소장 결과를 유지하고 공용 목록이나 재시도 결과를 사용한다', async () => {
  for (const cached of [true, false]) {
    const { lib, window, list, renderWant } = await wantPage();
    const dir = { libs: [{ ...saved, home: 'https://example.test/' }] };
    let holdings = 0, requests = 0;
    lib.holdings = async () => { holdings++; return new Set(['123']); };
    lib.directory = async () => {
      if (window.__libsDir) return window.__libsDir;
      if (++requests === 1) throw Error('목록 조회 실패');
      return dir;
    };
    await renderWant();
    await settled();
    assert.match(list.innerHTML, /이 도서관에 있는 책.*isbn=123#holdings/s);
    if (cached) { window.__libsDir = dir; lib.set(saved); }
    await renderWant();
    await settled();
    assert.match(list.innerHTML, /data-find/);
    assert.equal(holdings, 1);
    assert.equal(requests, cached ? 1 : 2);
  }
});

test('제목 복사형은 새 탭을 즉시 열고 복사가 완료돼야 성공을 알린다', async () => {
  const pending = Promise.withResolvers();
  const written = [];
  const { lib, toast, opened, timers } = copyPage({ writeText: t => { written.push(t); return pending.promise; } });
  lib.search('123', '(시리즈) 구름빵 : 부제');
  assert.deepEqual(written, ['구름빵']);
  assert.deepEqual(opened, [['https://example.test/search', '_blank']]);
  assert.equal(toast.hidden, true);
  pending.resolve();
  await settled();
  assert.match(toast.textContent, /구름빵.*복사했습니다/);
  assert.equal(toast.hidden, false);
  assert.equal(timers.size, 1);
});

test('클립보드 미지원·동기 예외·권한 거부 시 직접 복사할 제목과 ISBN은 닫을 때까지 남는다', async () => {
  for (const clipboard of [undefined, {}, { writeText() {} }, { writeText() { throw Error(); } }, { writeText: async () => { throw Error(); } }]) {
    const { lib, toast, opened, timers, close } = copyPage(clipboard);
    lib.search('9780000000001', '(시리즈) <구름빵> : 부제');
    assert.equal(opened.length, 1);
    await settled();
    assert.equal(toast.hidden, false);
    assert.doesNotMatch(toast.textContent || '', /복사했습니다/);
    assert.match(toast.innerHTML, /실패.*<b>&lt;구름빵&gt;<\/b>.*ISBN <b>9780000000001<\/b>/);
    assert.equal(timers.size, 0);
    close.onclick();
    assert.equal(toast.hidden, true);
  }
});

test('늦은 복사 응답은 다음 검색이나 다른 알림을 덮지 않는다', async () => {
  const pending = Promise.withResolvers();
  const { lib, window, toast, branch } = copyPage({ writeText: () => pending.promise });
  const first = lib.copyTitle('첫 책', '1');
  branch.search = '';
  lib.search('2', '다음 책');
  pending.resolve();
  await first;
  assert.match(toast.innerHTML, /온라인 검색 주소가 없습니다.*<b>다음 책<\/b>.*ISBN <b>2<\/b>/);
  const next = lib.copyTitle('이전 책', '3');
  window.AgeShelfReadToast('빌릴 책에 담았어요');
  await next;
  assert.equal(toast.hidden, true);
});

test('다른 탭에서 도서관을 바꾸면 이전 복사의 늦은 성공·실패 알림을 모두 무시한다', async () => {
  for (const type of ['storage', 'pageshow']) for (const result of ['resolve', 'reject']) {
    const pending = Promise.withResolvers();
    const { lib, window, toast, storage } = copyPage({ writeText: () => pending.promise });
    lib.search('1', '첫 책');
    storage.set('ageshelf.lib', JSON.stringify({ ...saved, code: '111108' }));
    window.dispatchEvent(Object.assign(new Event(type), { key: 'ageshelf.lib', persisted: true }));
    pending[result]();
    await settled();
    assert.equal(toast.hidden, true, type + ' ' + result);
  }
});

test('뒤로 가기나 탭 동기화 시 같은 도서관의 수동 안내는 유지하고 바뀐 도서관의 안내만 닫는다', async () => {
  for (const type of ['pageshow', 'storage']) {
    const { lib, window, toast, storage } = copyPage();
    const sync = () => window.dispatchEvent(Object.assign(new Event(type), { key: 'ageshelf.lib', persisted: true }));
    await lib.copyTitle('첫 책', '1');
    sync();
    assert.equal(toast.hidden, false, type);
    storage.set('ageshelf.lib', JSON.stringify({ ...saved, code: '111108' }));
    sync();
    assert.equal(toast.hidden, true, type);
  }
});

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
  window.__libsDir = { libs: [{ code: '111108', search: 'https://example.test/search?q={q}' }] };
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

test('17개 시도의 관용명·정식 명칭과 실제 이름·주소를 함께 검색하고 입력 순서를 보존한다', async () => {
  const { lib } = setup();
  const { fields, libs: rows } = JSON.parse(await readFile(new URL('../public/data/libs.json', import.meta.url), 'utf8'));
  const libs = rows.map(row => Object.fromEntries(fields.map((key, i) => [key, row[i]]))).filter(l => l.n > 0);
  const { region_names: names } = JSON.parse(await readFile(new URL('../src/data/meta.json', import.meta.url), 'utf8'));
  const find = q => lib.filterLibraries(libs, q, names);
  for (const [code, name] of Object.entries(names)) {
    const common = name + (Number(code) < 30 ? '시' : '도');
    const matches = find(common);
    for (const l of libs.filter(l => l.region === code)) assert.ok(matches.includes(l), common + ' ' + l.name);
  }
  assert.deepEqual(find('광주시'), libs.filter(l => l.region === '24' || l.addr?.includes('경기도 광주시')));
  assert.deepEqual(find('경기도 광주시'), libs.filter(l => l.addr?.includes('경기도 광주시')));
  assert.deepEqual(find('광주광역시'), libs.filter(l => l.region === '24'));
  assert.deepEqual(find('부산시 남구'), find('부산광역시 남구'));
  assert.deepEqual(find('강원도'), find('강원특별자치도'));
  assert.deepEqual(find('전라북도'), find('전북특별자치도'));
  assert.deepEqual(find('제주도'), find('제주특별자치도'));
  const original = [{ name: '부산시민도서관', region: '11' }, { name: '시민도서관', region: '21' }];
  assert.deepEqual(lib.filterLibraries(original, '부산시', names), original);
  assert.deepEqual(lib.filterLibraries(original, '부산시민', names), [original[0]]);
});

test('전국 선택기만 주소의 구 이름을 우선해 첫 15곳을 고르고 부분 일치와 이름 검색도 유지한다', async () => {
  const { lib, window, document } = setup();
  const lookup = await readFile(new URL('../src/components/LibraryLookup.astro', import.meta.url), 'utf8');
  const { fields, libs: rows } = JSON.parse(await readFile(new URL('../public/data/libs.json', import.meta.url), 'utf8'));
  const libs = rows.map(row => Object.fromEntries(fields.map((key, i) => [key, row[i]])));
  const { region_names: regionNames } = JSON.parse(await readFile(new URL('../src/data/meta.json', import.meta.url), 'utf8'));
  lib.directory = async () => ({ libs });
  const message = {}, names = [];
  const field = Object.assign(new EventTarget(), { parentElement: { querySelector: () => message }, setAttribute() {}, removeAttribute() {} });
  const box = Object.assign(new EventTarget(), { replaceChildren() { names.length = 0; }, appendChild(option) { names.push(option.name); } });
  document.getElementById = id => id === 'libQuery' ? field : box;
  document.createElement = () => ({ dataset: {}, setAttribute() {}, append(name) { this.name = name.textContent; } });
  runInNewContext(lookup.match(/<script is:inline [^>]+>([\s\S]*?)<\/script>/)[1], { window, document, id: 'libQuery', regionNames });
  for (const q of ['남구', '동구', '북구', '북구 어린이', '부산광역시 서구', '어린이도서관', '서울 종로구']) {
    const matches = lib.filterLibraries(libs, q, regionNames).filter(l => l.n > 0);
    const district = q.split(' ').find(w => w.endsWith('구'));
    const exact = l => (l.addr || '').split(/\s+/).includes(district);
    const expected = [...matches.filter(exact), ...matches.filter(l => !exact(l))];
    field.value = q;
    field.dispatchEvent(new Event('input'));
    await settled();
    assert.deepEqual(names, expected.slice(0, 15).map(l => l.name), q);
    assert.ok(message.textContent.includes(`${matches.length}곳`), q);
    // 상세에서는 거리가 가까운 부분 일치 도서관이 더 앞에 있어야 한다.
    const near = [...matches.filter(l => !exact(l)), ...matches.filter(exact)];
    assert.deepEqual(lib.filterLibraries([...near], q, regionNames), near, q);
  }
});
