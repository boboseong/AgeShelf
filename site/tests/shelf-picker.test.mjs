// site/에서 node --test tests/shelf-picker.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const page = await readFile(new URL('../src/pages/shelf.astro', import.meta.url), 'utf8');
const script = page.slice(page.indexOf('let pickerRequest = 0;'), page.indexOf('function showKind('));
const settle = () => new Promise(resolve => setImmediate(resolve));
const directory = (code, region = '11') => ({ libs: [{ code, region, name: '도서관' + code, n: 1 }] });

// 저장된 도서관이 없는 내 책 화면에서 실제 선택창 코드를 실행하고 목록 응답 순서를 제어한다.
function picker() {
  const requests = [], saved = [], nodes = new Map();
  const L = {
    get: () => saved.at(-1), set: lib => saved.push(lib),
    directory() {
      const request = Promise.withResolvers();
      requests.push(request);
      return request.promise;
    },
  };
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, Object.assign(new EventTarget(), {
      value: '', setAttribute() {}, focus() {},
      replaceChildren(option) { this.value = ''; this.innerHTML = option.textContent; },
    }));
    return nodes.get(id);
  };
  const pick = $('#wtPick'), region = $('#wtRegion'), select = $('#wtSelect'), apply = $('#wtApply');
  pick.hidden = true;
  runInNewContext(script, {
    $, L, base: '', Event, esc: String, renderWant() {},
    Option: class { constructor(text) { this.textContent = text; } },
  });
  const click = id => $('#wt' + id).dispatchEvent(new Event('click'));
  const change = (el, value) => { el.value = value; el.dispatchEvent(new Event('change')); };
  return { requests, saved, pick, region, select, apply, click, change };
}

test('미선택 상태에서 창을 닫은 동안 목록이 도착해도 다시 열면 같은 지역을 고르고 저장할 수 있다', async () => {
  for (const close of ['Open', 'Close']) {
    const { requests, saved, pick, region, select, apply, click, change } = picker();
    click('Open');
    change(region, '11');
    assert.match(select.innerHTML, /불러오는 중/);
    click(close);
    assert.equal(pick.hidden, true);
    requests[0].resolve(directory('이전'));
    await settle();
    click('Open');
    assert.equal(pick.hidden, false);
    assert.equal(region.value, '');
    assert.equal(select.innerHTML, '도서관 선택');
    assert.ok(select.disabled && apply.disabled);
    change(region, '11');
    requests[1].resolve(directory('현재'));
    await settle();
    assert.match(select.innerHTML, /도서관현재/);
    assert.equal(select.disabled, false);
    select.selectedOptions = [{ textContent: '도서관현재' }];
    change(select, '현재');
    assert.equal(apply.disabled, false);
    assert.equal(saved.length, 0);
    click('Apply');
    assert.deepEqual(saved.map(lib => lib.code), ['현재']);
    assert.equal(pick.hidden, true);
  }
});

test('창을 닫거나 지역 선택을 취소한 뒤 이전 성공·실패 응답이 새 목록을 덮지 않는다', async () => {
  const { requests, saved, region, select, apply, click, change } = picker();
  click('Open');
  change(region, '11');
  click('Close');
  click('Open');
  change(region, '26');
  change(region, '');
  assert.equal(requests.length, 2);
  assert.equal(select.innerHTML, '도서관 선택');
  assert.ok(select.disabled && apply.disabled);
  change(region, '11');
  requests[2].resolve(directory('현재'));
  await settle();
  change(select, '현재');
  requests[0].resolve(directory('이전'));
  requests[1].reject(new Error('취소한 요청'));
  await settle();
  assert.match(select.innerHTML, /도서관현재/);
  assert.doesNotMatch(select.innerHTML, /이전|불러오지 못/);
  assert.equal(select.value, '현재');
  assert.equal(select.disabled, false);
  assert.equal(apply.disabled, false);
  click('Close');
  assert.equal(saved.length, 0);
});
