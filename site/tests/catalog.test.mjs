// site/에서 npm run build 후 node --test tests/catalog.test.mjs
import { naruLink } from '../src/lib/biblio.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { expandIds, keywordSearch, norm, positions, unpack } from '../public/js/catalog.js';

const raw = new URL('../public/data/', import.meta.url);
const built = new URL('../dist/data/', import.meta.url);
const json = async (root, name) => JSON.parse(await readFile(new URL(name, root), 'utf8'));
const files = async folder => (await readdir(new URL(folder + '/', raw))).filter(f => f.endsWith('.json'));

test('정보나루의 ISBN 충돌 세 건은 책 제목까지 일치할 때만 연결을 교정한다', async () => {
  for (const [isbn, seq] of [['9788949180533', 6408982], ['9788997366132', 6498474], ['9788993242300', 7268593]]) {
    const book = (await json(raw, 'books/' + isbn.slice(-3) + '.json'))[isbn];
    assert.equal(naruLink(isbn, book.title, book.detail), 'https://data4library.kr/bookV?seq=' + seq);
    assert.equal(naruLink(isbn, '다른 제목', book.detail), book.detail);
  }
});

test('ISBN 문자열, 비트 순서, 잘린 파일', () => {
  assert.deepEqual(expandIds(['0123', 100, '100(2)', 1, -5]), ['0123', '100', '100(2)', '101', '96']);
  assert.deepEqual(unpack('gQE=', [...'012345678']), ['0', '7', '8']);
  assert.throws(() => unpack('AQ==', [...'012345678']));
  assert.throws(() => positions('gA=='));
});

test('모든 도서관 소장 목록과 책 상세 정보가 원본과 같다', async t => {
  const codes = await json(built, 'holding-codes.json');
  const ids = expandIds(await json(built, 'holding-ids.json'));
  const libs = await files('libs');
  assert.deepEqual(codes, libs.sort().map(f => f.slice(0, -5)));
  const details = new Map();
  let pairs = 0, reverse = 0, books = 0;
  for (const folder of ['books', 'libs']) {
    for (const name of await files(folder)) {
      const path = folder + '/' + name;
      const [before, after] = await Promise.all([json(raw, path), json(built, path)]);
      if (folder === 'libs') {
        assert.deepEqual({ n: after.n, isbns: unpack(after.bits, ids) }, before, path);
        pairs += after.n;
      } else {
        assert.deepEqual(Object.keys(after), Object.keys(before), path);
        for (const [isbn, book] of Object.entries(after)) {
          if (typeof book.libs === 'string') book.libs = unpack(book.libs, codes);
          assert.deepEqual(book, before[isbn], path + ' ' + isbn);
          details.set(isbn, book.detail);
          reverse += book.libs.length;
          books++;
        }
      }
    }
  }
  assert.equal(pairs, reverse);
  let links = 0;
  for (const name of await files('index')) {
    const path = 'index/' + name;
    const { naru, ...index } = await json(built, path);
    assert.deepEqual(index, await json(raw, path));
    assert.equal(naru.length, index.rows.length);
    index.rows.forEach(([isbn], i) => {
      assert.equal(naru[i] ? 'https://data4library.kr/bookV?seq=' + naru[i] : '', details.get(isbn), isbn);
      if (naru[i]) links++;
    });
  }
  t.diagnostic('정보나루 링크 대조 ' + links + '건');
  t.diagnostic(JSON.stringify({ books, libraries: libs.length, pairs }));
});

test('제목·필터·카드, 키워드 원문과 모든 검색 위치를 대조한다', async t => {
  const src = await json(raw, 'search/title.json');
  const dst = await json(built, 'search/title.json');
  const { kwStride, kwParts, chunk, ...cols } = dst;
  assert.deepEqual({ ...cols, chunk: src.chunk }, src);
  const { r, kw } = await json(raw, 'search/kw.json');
  const original = Array(src.n).fill('');
  let row = 0;
  r.forEach((d, i) => { row += d; original[row] = kw[i]; });
  const text = original.map(norm);
  const labels = [];
  for (const [root, size] of [[raw, src.chunk], [built, chunk]]) {
    const data = {};
    for (let i = 0; i < Math.ceil(src.n / size); i++) {
      const card = await json(root, 'search/card/' + i + '.json');
      for (const [key, col] of Object.entries(card)) (data[key] ??= []).push(...col);
    }
    labels.push(data);
  }
  assert.deepEqual(labels[1], { ...labels[0], kw: original });
  let count = 0;
  for (let i = 0; i < kwParts; i++) {
    const part = await json(built, 'search/text/' + i + '.json');
    for (const [unit, values] of Object.entries(part)) {
      assert.equal(Number(unit) % kwParts, i);
      let previous = -1;
      for (const p of positions(values)) {
        assert.ok(p > previous);
        assert.equal(text[Math.floor(p / kwStride)].charCodeAt(p % kwStride), Number(unit));
        previous = p; count++;
      }
    }
  }
  assert.equal(count, text.reduce((s, line) => s + line.length, 0));
  t.diagnostic(JSON.stringify({ rows: src.n, keywords: kw.length, positions: count }));
});

test('한 글자, 중복 글자, 공백, 단어 경계 및 긴 문구가 기존 부분 문자열 검색과 일치한다', async () => {
  const data = await json(raw, 'search/kw.json');
  const title = await json(built, 'search/title.json');
  let row = 0;
  const lines = data.r.map((d, i) => [row += d, norm(data.kw[i])]);
  const find = keywordSearch(title, path => json(built, 'search/' + path));
  for (const q of ['수박', '수 박', '엄마', '하하', '이', '고양이', '무늬', '달님 안녕', '백희나', '123', 'ABC', '🐻', '세상에서가장', 'ㅋ'.repeat(title.kwStride),
    ...data.kw.filter((_, i) => i % 800 === 0).map(s => s.slice(0, 13))]) {
    const query = norm(q);
    const hits = lines.filter(([, line]) => line.includes(query)).map(([i]) => i);
    assert.deepEqual([...(await find(q))], hits, q);
  }
});

test('검색 조각 로드 실패는 빈 결과로 캐시하지 않는다', async () => {
  let calls = 0;
  const find = keywordSearch({ kwStride: 20, kwParts: 256 }, async () => {
    if (++calls === 1) throw new Error('offline');
    return { 97: 'AAEV' };
  });
  assert.equal((await find('')).size, 0);
  assert.equal(calls, 0);
  await assert.rejects(find('aa'), /offline/);
  assert.deepEqual([...await find('aa')], [0]);
  assert.deepEqual([...await find('a')], [0, 1]);
  assert.equal(calls, 2);
});
