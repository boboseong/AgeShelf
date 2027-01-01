// site/에서 npm run build 후 node --test tests/book-tags.test.mjs
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { addBookTags, compileBookTags, tagFile } from '../scripts/book-tags.mjs';
import { expandIds, tagSearch } from '../public/js/catalog.js';

const built = new URL('../dist/data/search/', import.meta.url);
const json = async file => JSON.parse(await readFile(file, 'utf8'));

test('태그는 ISBN과 제목이 일치하는 경우에만 붙이고 중복과 잘못된 점수는 거부한다', () => {
  const index = { i: ['0123', 'abcd'], t: ['가', '나'] };
  const valid = ['0123', '가', 1, ['개미', 43.2, 3], ['개미집', 12, 0]];
  const tags = compileBookTags(index, [valid, ['abcd', '다', 1, ['도둑', 19, 0]]]);
  const shard = { a: { isbn13: '0123', title: '가 ' }, b: { isbn13: 'abcd', title: '나' } };
  assert.equal(addBookTags(shard, tags), 1);
  assert.deepEqual(shard.a.tags, ['개미']);
  assert.deepEqual(shard.a.extraTags, ['개미집']);
  assert.equal(shard.b.tags, undefined);
  assert.equal(addBookTags({ a: { isbn13: '0123', title: '새 책' } }, tags), 0);
  for (const bad of [['개미', 2, 5], ['개 미', 15, 0], ['다', -2, 1], ['라', 52, -1]]) {
    assert.throws(() => compileBookTags(index, [[...valid, bad]]));
  }
  assert.throws(() => compileBookTags(index, [valid, valid]));
});

test('책 상세의 태그 링크는 정확한 태그만 가리키며 추가 태그가 있을 때만 더보기를 제공한다', async () => {
  const source = await readFile(new URL('../public/js/book-detail.js', import.meta.url), 'utf8');
  const script = source.slice(source.indexOf('function bookTags(b)'), source.indexOf('function renderIntro(b)'));
  const render = runInNewContext(script + '\nbookTags', { base: '/AgeShelf', esc: String });
  assert.equal(render({}), '');
  const main = render({ tags: ['거미', '거미줄'] });
  assert.match(main, new RegExp('href="/AgeShelf/search/\\?tag=' + encodeURIComponent('거미') + '"'));
  assert.ok(!main.includes('moreTags'));
  const more = render({ tags: ['숫자'], extraTags: ['개미', '교통 규칙'] });
  assert.ok(more.includes('aria-controls="extraTags"'));
  assert.ok(more.includes('id="extraTags" hidden'));
  assert.ok(more.includes('?tag=' + encodeURIComponent('교통 규칙')));
});

test('색인 조각은 실패 후 재시도하고 같은 조각을 재사용한다. 태그끼리 섞이지 않는다', async () => {
  let loads = 0;
  const api = tagSearch({ tags: { '거미': 2, '거미줄': 2, '교통 규칙': 3 } }, async path => {
    assert.equal(path, 'tags/2.json');
    if (!loads++) throw new Error('offline');
    return { '거미': [[0, 4, 0, 1]], '거미줄': [[1, 20, 2, 0]] };
  });
  assert.equal(api.label(' 교통규칙 '), '교통 규칙');
  assert.deepEqual(api.suggest('거미'), ['거미', '거미줄']);
  assert.deepEqual(await api.find('__proto__'), []);
  await assert.rejects(api.find('거미'), /offline/);
  assert.equal((await api.find('거 미'))[0].r, 0);
  assert.equal((await api.find('거미줄'))[0].r, 1);
  assert.equal(loads, 2);
});

test('빌드한 모든 태그의 도서·가중치·대표 여부를 대조하고 정렬과 표본 순위를 확인한다', async t => {
  const title = await json(new URL('title.json', built));
  const ids = expandIds(title.i);
  const rows = new Map(ids.map((id, i) => [id, i]));
  const records = await json(tagFile);
  const expected = new Map();
  let count = 0;
  for (const [id, name, main, ...tags] of records) {
    const r = rows.get(id);
    if (r == null || title.t[r].trim() !== name) continue;
    for (const [i, [label, score, raw]] of tags.entries()) {
      if (!expected.has(label)) expected.set(label, []);
      expected.get(label).push({ r, score, raw, primary: Number(i < main) });
      count++;
    }
  }
  const paths = await readdir(new URL('tags/', built));
  const requests = new Set();
  const api = tagSearch(title, path => { requests.add(path); return json(new URL(path, built)); });
  assert.equal(Object.keys(title.tags).length, expected.size);
  for (const [label, entries] of expected) {
    const list = await api.find(label);
    assert.deepEqual(list, entries, label);
    assert.equal(new Set(list.map(b => b.r)).size, entries.length, label);
  }
  assert.equal(requests.size, paths.length);
  const spider = await api.find('거미');
  const rank = sort => api.ranked(spider, sort).map(x => ids[x.r]);
  assert.equal(rank()[0], '9788974784218');
  assert.equal(rank().indexOf('9788970949970'), 2);
  assert.equal(rank().indexOf('9788989863786'), 156);
  assert.equal(rank('raw')[0], '9788949103075');
  assert.equal(rank('loans')[0], '9788989863786');
  assert.equal(spider.find(e => ids[e.r] === '9788989863786').primary, 0);
  assert.ok(!(await api.find('개미')).some(e => ids[e.r] === '9788970949970'));
  assert.equal(ids[api.ranked(await api.find('신호등'))[0].r], '9788993702897');
  t.diagnostic(JSON.stringify({ tags: expected.size, links: count, chunks: paths.length }));
});
