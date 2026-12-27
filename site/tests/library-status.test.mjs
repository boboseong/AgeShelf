// site/에서 node --test tests/library-status.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const component = await readFile(new URL('../src/components/LibraryStatus.astro', import.meta.url), 'utf8');
const script = component.match(/<script is:inline>([\s\S]*?)<\/script>/)[1];

async function failure() {
  const nodes = {}, document = { getElementById: id => nodes[id] };
  function node(id, parent) {
    const el = Object.assign(new EventTarget(), {
      parent, contains: target => target === el || !!target?.parent && el.contains(target.parent),
      focus(options) {
        if (this.hidden || parent?.hidden) return;
        document.activeElement = this;
        // 화면 위쪽의 상태 안내와 필터로 이동하면 브라우저가 해당 위치까지 스크롤한다.
        if (!options?.preventScroll) window.scrollY = 0;
      },
      click() { this.dispatchEvent(new Event('click')); },
    });
    // 숨기는 순간 자식 버튼의 초점까지 사라진다.
    let hidden = false;
    Object.defineProperty(el, 'hidden', {
      get: () => hidden,
      set(value) {
        hidden = value;
        if (hidden && el.contains(document.activeElement)) document.activeElement = null;
      },
    });
    return nodes[id] = el;
  }
  const status = node('libStatus'), failed = node('libFailed', status), filter = node('libOnly');
  const retry = node('libRetry', failed), off = node('libFilterOff', failed), other = node('other');
  const fallback = node('libOpen');
  document.querySelector = selector => selector.includes('#libOpen') ? fallback : null;
  node('libLoading', status);
  const window = { AgeShelfLib: { holdings: async () => { throw Error('offline'); } } };
  runInNewContext(script, { window, document });
  const load = window.AgeShelfLoadHoldings;
  other.focus();
  await load('111456', true);
  assert.equal(document.activeElement, other);
  assert.equal(failed.hidden, false);
  const pending = Promise.withResolvers();
  window.AgeShelfLib.holdings = () => pending.promise;
  retry.addEventListener('click', () => { pending.done = load('111456', true); });
  return { window, document, status, failed, retry, off, filter, other, pending, load, fallback };
}

test('키보드 재시도 중 상태에 머물고 실패하면 재시도, 성공하면 소장 체크박스에 초점을 둔다', async () => {
  assert.match(component, /<p id="libStatus"[^>]*tabindex="-1"/);
  for (const success of [false, true]) {
    const { document, status, retry, failed, filter, pending } = await failure();
    retry.focus();
    retry.click();
    assert.equal(failed.hidden, true);
    assert.equal(document.activeElement, status);
    if (success) pending.resolve(new Set());
    else pending.reject(Error('offline'));
    await pending.done;
    assert.equal(status.hidden, success);
    assert.equal(document.activeElement, success ? filter : retry);
  }
});

test('재시도와 늦은 성공·실패 응답은 복원한 위치와 대기 중 바뀐 스크롤을 유지한다', async () => {
  for (const success of [true, false]) {
    const { window, retry, pending } = await failure();
    window.scrollY = 14000;
    retry.focus({ preventScroll: true });
    retry.click();
    assert.equal(window.scrollY, 14000);
    window.scrollY = 15300;
    if (success) pending.resolve(new Set());
    else pending.reject(Error('offline'));
    await pending.done;
    assert.equal(window.scrollY, 15300);
  }
});

test('필터 끄기는 조회를 계속하는 연령별 화면과 중단하는 검색 화면 모두 체크박스로 돌아간다', async () => {
  for (const code of ['111456', null]) {
    const { window, document, off, filter, pending, load } = await failure();
    filter.addEventListener('click', () => { pending.done = load(code, false); });
    window.scrollY = 14000;
    off.focus({ preventScroll: true });
    off.click();
    assert.ok(pending.done);
    assert.equal(document.activeElement, filter);
    if (code) pending.reject(Error('offline'));
    await pending.done;
    assert.equal(document.activeElement, filter);
    assert.equal(window.scrollY, 14000);
  }
});

test('다른 탭에서 도서관을 해제해 체크박스도 숨기면 남은 조작 요소에 초점을 둔다', async () => {
  const { window, document, status, retry, filter, pending, load, fallback } = await failure();
  retry.focus();
  retry.click();
  window.scrollY = 14000;
  filter.hidden = true;
  await load(null, false);
  assert.equal(document.activeElement, fallback);
  pending.reject(Error('offline'));
  await pending.done;
  assert.equal(status.hidden, true);
  assert.equal(document.activeElement, fallback);
  assert.equal(window.scrollY, 14000);
});

test('초점 없이 버튼을 실행하면 사용자가 조작하던 요소에 초점이 남는다', async () => {
  const { document, retry, off, other, pending } = await failure();
  retry.click();
  assert.equal(document.activeElement, other);
  pending.reject(Error('offline'));
  await pending.done;
  off.click();
  assert.equal(document.activeElement, other);
});

test('기다리다 다른 곳으로 옮긴 초점은 늦은 성공·실패 응답이 가져가지 않는다', async () => {
  for (const success of [false, true]) {
    const { document, retry, other, pending } = await failure();
    retry.focus();
    retry.click();
    other.focus();
    if (success) pending.resolve(new Set());
    else pending.reject(Error('offline'));
    await pending.done;
    assert.equal(document.activeElement, other);
  }
});
