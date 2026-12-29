// site/에서 npm run build 후 node --test tests/catalog.test.mjs
import { fitLabel, fitPercent, naruLink } from '../src/lib/biblio.js';
import { addDescriptions } from '../scripts/compact.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { basicMatcher, expandIds, keywordSearch, norm, positions, unpack } from '../public/js/catalog.js';

const raw = new URL('../public/data/', import.meta.url);
const built = new URL('../dist/data/', import.meta.url);
const json = async (root, name) => JSON.parse(await readFile(new URL(name, root), 'utf8'));
const files = async folder => (await readdir(new URL(folder + '/', raw))).filter(f => f.endsWith('.json'));

test('연령 적합도는 0.29·0.57·0.58의 곱셈 오차를 바로잡고 실제 소수점 아래는 내린다', () => {
  assert.deepEqual([0.29, 0.57, 0.58].map(fitPercent), [29, 57, 58]);
  for (let pct = 1; pct <= 100; pct++) {
    assert.equal(fitPercent(pct / 100), pct);
    assert.equal(fitPercent(pct / 100 - Number.EPSILON), pct - 1);
  }
  assert.equal(fitPercent(0.57999), 57);
  assert.equal(fitPercent(0), 0);
  assert.equal(fitPercent(null), 0);
  assert.equal(fitLabel('3세', fitPercent(0.49999)), '3세 적합도 49%');
  assert.equal(fitLabel('3세', fitPercent(0.50)), '3세 대출 기준 잘 맞음');
  assert.equal(fitLabel('3세', fitPercent(0.80)), '3세 대출 기준 딱 맞음');
});

test('소개는 제목과 ISBN이 모두 일치하고 내용이 있을 때만 추가한다', () => {
  const shard = {
    a: { isbn13: 'a', title: '하나 ' }, b: { isbn13: 'b', title: '둘' },
    c: { isbn13: 'c', title: '셋' }, d: { isbn13: 'd', title: '넷' },
  };
  assert.equal(addDescriptions(shard, { a: ['하나', '책 내용'], b: ['다른 책', '잘못된 내용'], c: ['셋', ' '] }), 1);
  assert.equal(shard.a.description, '책 내용');
  for (const k of ['b', 'c', 'd']) assert.equal('description' in shard[k], false);
});

test('정보나루의 ISBN 충돌은 책 제목까지 일치할 때만 연결을 교정한다', async () => {
  const links = await json(new URL('../src/data/', import.meta.url), 'naru-links.json');
  for (const [isbn, [title, source, seq]] of Object.entries(links)) {
    const book = (await json(raw, 'books/' + isbn.slice(-3) + '.json'))[isbn];
    assert.equal(book.title.trim(), title);
    assert.match(source, /^97[89]\d{10}$/);
    assert.notEqual(source, isbn);
    assert.ok(Number.isSafeInteger(seq) && seq > 0);
    assert.equal(naruLink(isbn, book.title, book.detail, links), 'https://data4library.kr/bookV?seq=' + seq);
    assert.equal(naruLink(isbn, '다른 제목', book.detail, links), book.detail);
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
  const intros = await json(new URL('../src/data/', import.meta.url), 'book-intros.json');
  const tags = new Map((await json(new URL('../src/data/', import.meta.url), 'book-tags.json'))
    .map(([id, title, count, ...labels]) => [id, { title, count, labels: labels.map(t => t[0]) }]));
  let tagged = 0;
  let introCount = 0;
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
          const entry = intros[isbn];
          if (entry && entry[0] === book.title.trim()) {
            assert.ok(entry[1].trim().length > 0);
            assert.equal(book.description, entry[1], isbn);
            delete book.description;
            introCount++;
          }
          const topics = tags.get(isbn);
          if (topics && topics.title === book.title.trim()) {
            assert.deepEqual(book.tags, topics.labels.slice(0, topics.count), isbn);
            assert.deepEqual(book.extraTags ?? [], topics.labels.slice(topics.count), isbn);
            delete book.tags;
            delete book.extraTags;
            tagged++;
          }
          assert.deepEqual(book, before[isbn], path + ' ' + isbn);
          details.set(isbn, book.detail);
          reverse += book.libs.length;
          books++;
        }
      }
    }
  }
  assert.equal(pairs, reverse);
  assert.equal(introCount, Object.keys(intros).length);
  t.diagnostic('상세 태그 원문 대조 ' + tagged + '건');
  t.diagnostic('책 소개 원문 대조 ' + introCount + '건');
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
  const { kwStride, kwParts, chunk, tags, ...cols } = dst;
  assert.ok(Object.keys(tags).length > 0);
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

test('기본 검색은 제목·저자·출판사 단어를 순서와 무관하게 모두 찾는다', async () => {
  const j = await json(raw, 'search/title.json');
  const keys = j.t.map((title, i) => norm([title, j.a[i], j.pubs[j.p[i]]].join(' ')));
  const find = query => {
    const matches = basicMatcher(query);
    return j.t.filter((_, i) => matches(keys[i]));
  };
  const titles = find('백희나 알사탕');
  assert.ok(titles.includes('알사탕'));
  assert.deepEqual(find('알사탕 백희나'), titles);
  assert.deepEqual(find('  알사탕\t  백희나  '), titles);
  assert.ok(find('책읽는곰 백희나 알사탕').includes('알사탕'));
  assert.ok(!find('백희나 알사탕 미등록낱말').length);
  assert.ok(basicMatcher('알 사탕 SPECIAL')(norm('알사탕 :special edition')));
  assert.ok(basicMatcher('달님안녕')(norm('달님 안녕')));
  assert.deepEqual(find('알사탕'), j.t.filter((_, i) => keys[i].includes('알사탕')));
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
