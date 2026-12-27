// site/에서 node --test tests/age-teaser-focus.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const page = await readFile(new URL('../src/pages/age/[age].astro', import.meta.url), 'utf8');
const script = page.match(/<script is:inline define:vars=.*?>([\s\S]*?)<\/script>/)[1];
// 설명창과 목록 교체는 그대로 실행하고 색인 도착 시점만 직접 결정한다.
const code = script.slice(0, script.indexOf('    const esc =')) +
  script.slice(script.indexOf('    async function render('), script.indexOf('    function refreshCards('));

function setup({ missing = false, rating = false } = {}) {
  const document = { querySelectorAll: () => [], addEventListener: (_, fn) => { document.click = fn; } };
  const teaser = {}, list = { hidden: true, toggleAttribute() {} }, dialog = new EventTarget();
  const oldCard = { dataset: { isbn: '123' }, querySelector: () => ({ textContent: '책' }) };
  const card = { querySelectorAll: kind => choices.filter(el => el.matches(kind)) };
  function control(kind, data = {}, parent = list) {
    return {
      parent, dataset: data, matches: s => s === kind,
      closest(s) { if (s === '.card') return oldCard; if (s === '.card .fit-help') return this; },
      getClientRects() { return parent.hidden || this.hidden ? [] : [{}]; },
      focus(opts) { if (this.getClientRects().length) { document.activeElement = this; this.opts = opts; } },
    };
  }
  const tab = control('tab', {}, {}), other = control('other', {}, {});
  const fit = control('.fit-help', { fitPct: 87 }, teaser);
  const choices = [control('.fit-help'), control('[data-read]'), control('[data-want]'),
    control('.badge[data-f]', { f: 'topic', v: '1' }), control('.badge[data-f]', { f: 'topic', v: '2' })];
  const target = '#list > .card[data-isbn="123"]';
  dialog.showModal = () => { document.activeElement = dialog; };
  const nodes = { '#fitDialog': dialog, '#fitValue': {}, '#fitBook': {}, '#listInfo': {}, '#list': list,
    '#teaser': teaser, '#more': {}, '.agetabs .on': tab, '.card.rating': rating ? oldCard : null,
    '#teaser .card.rating': rating ? oldCard : null, [target]: missing ? null : card,
    '#list .card[data-isbn="123"] .fit-help': missing ? null : choices[0],
    [target + ' .rd[data-read]']: { click() {
      choices.push(control('.star', { star: '1' }), control('.star', { star: '4' }));
      choices.at(-2).focus();
    } },
  };
  let active;
  Object.defineProperty(document, 'activeElement', {
    get: () => active?.getClientRects?.().length || active === dialog ? active : null,
    set: value => { active = value; },
  });
  document.querySelector = s => s === '#teaser :focus'
    ? (document.activeElement?.parent === teaser ? document.activeElement : null) : nodes[s];
  const original = (kind, data) => control(kind, data, teaser);
  const ctx = { document, CSS: { escape: String }, state: {}, more: new Map(), current: null, currentLib: null,
    compute: () => [], renderMore() {}, infoLine() {}, showRead: false, paintOneBar() {}, paintReadBar() {} };
  runInNewContext(code, ctx);
  return { document, fit, choices, tab, other, original, paint: ctx.paintResults,
    open() { fit.focus(); document.click({ target: fit }); },
    close() { dialog.dispatchEvent(new Event('close')); } };
}

test('적합도 안내를 색인 도착 전후에 닫아도 같은 ISBN의 설명 버튼으로 돌아온다', () => {
  for (const closeFirst of [true, false]) {
    const p = setup();
    p.open();
    if (closeFirst) { p.close(); assert.equal(p.document.activeElement, p.fit); }
    p.paint();
    if (!closeFirst) p.close();
    assert.equal(p.document.activeElement, p.choices[0]);
    assert.equal(p.choices[0].opts.preventScroll, true);
  }
});

test('적합도 안내를 닫은 뒤 초점을 옮기면 현재 조작 중인 버튼과 태그 값만 따라간다', () => {
  for (const index of [2, 4, null]) {
    const p = setup();
    p.open(); p.close();
    if (index === 2) p.original('[data-want]').focus();
    else if (index === 4) p.original('.badge[data-f]', { f: 'topic', v: '2' }).focus();
    else p.other.focus();
    p.paint();
    assert.equal(p.document.activeElement, p.choices[index] ?? p.other);
  }
});

test('같은 책 또는 대응 버튼이 없거나 숨겨지면 활성 연령 탭으로 돌아온다', () => {
  for (const reason of ['missing', 'removed', 'hidden']) {
    const p = setup({ missing: reason === 'missing' });
    p.open(); p.close();
    if (reason === 'removed') p.choices.shift();
    if (reason === 'hidden') p.choices[0].hidden = true;
    p.paint();
    assert.equal(p.document.activeElement, p.tab);
  }
});

test('별점 선택창은 같은 책에서 다시 열고, 이미 다른 곳으로 옮긴 초점은 유지한다', () => {
  for (const moved of [false, true]) {
    const p = setup({ rating: true });
    if (moved) p.other.focus();
    else p.original('.star', { star: '4' }).focus();
    p.paint();
    assert.equal(p.choices.at(-1).dataset.star, '4');
    assert.equal(p.document.activeElement, moved ? p.other : p.choices.at(-1));
  }
});
