// site/에서 node --test tests/age-year.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const page = await read('src/pages/age/[age].astro');
const source = page.slice(page.indexOf('function listFile('), page.indexOf('function loadPerlib('));

function loader(age, y, years, ...responses) {
  const attempts = [];
  const load = runInNewContext(source + '\nloadYear', {
    age, years, state: { tab: 'popular', y }, listFiles: new Map(), base: '', window: {},
    async fetch(url, { cache }) {
      assert.equal(url, '/data/year/' + y + '/' + age + '.json?v=');
      attempts.push(cache);
      return { ok: true, json: async () => responses.shift() };
    },
  });
  return { load, attempts };
}

test('공개 연도별 대출순은 순위 이력 없는 두 칸짜리 행까지 모두 불러온다', async () => {
  const { years, ages } = JSON.parse(await read('src/data/meta.json'));
  for (const y of years) for (const age of ages) {
    const file = JSON.parse(await read('public/data/year/' + y + '/' + age + '.json'));
    const { load } = loader(age, y, years, file);
    const { m } = await load();
    assert.equal(m.size, file.rows.length);
    assert.equal([...m.values()].filter(r => r[2] !== null).length, file.n);
  }
});

test('순위 수·이력 길이·연도 구성이 틀리면 실패한 자료만 다시 요청하고 정상 응답을 재사용한다', async () => {
  const valid = { age: 3, year: 2025, hy: [2024, 2025], n: 1, rows: [['a', 64, 0, 1], ['b', 42]] };
  for (const broken of [
    { n: 1000, rows: [] }, { n: 2 }, { n: '1' }, { n: undefined },
    { rows: [['a', 64, 1]] }, { rows: [['a', 64, 0, 0, 1]] },
    { hy: [2025, 2024] }, { hy: [2025, 2025] }, { hy: [2023, 2024] },
    { hy: [2025], rows: [['a', 64, 1]] },
  ]) {
    const { load, attempts } = loader(3, 2025, [2025, 2024], { ...valid, ...broken }, valid);
    await assert.rejects(load(), /연도|순위/);
    const result = await load();
    assert.equal(result.m.get('b')[2], null);
    assert.deepEqual(Array.from(result.m.get('a')[2]), [0, 1]);
    assert.equal(await load(), result);
    assert.deepEqual(attempts, ['default', 'reload']);
  }
});
