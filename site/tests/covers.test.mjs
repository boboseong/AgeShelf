import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as biblio from '../src/lib/biblio.js';
import { createCovers } from '../src/lib/covers.js';
import { expandIds } from '../public/js/catalog.js';

const json = async name => JSON.parse(await readFile(new URL(name, import.meta.url), 'utf8'));
const placeholders = await json('../src/data/cover-placeholders.json');
const { image, jacket } = createCovers(biblio, '/AgeShelf', placeholders);

test('대체 표지는 동일 ISBN에 같은 그림을 쓰고 제목·저자를 안전하게 표시한다', () => {
  const cover = image('001', '바다 :부제', '윌리엄 스타이그 글·그림 ;김경미 옮김', '');
  assert.match(cover, /<strong>바다<\/strong><small>윌리엄 스타이그<\/small>/);
  assert.match(cover, /href="\/AgeShelf\/art\/jackets.svg#scene-\d"/);
  assert.equal(cover, jacket('001', '바다', '윌리엄 스타이그'));
  assert.doesNotMatch(image('002', '무제', '', null), /<small>|<img/);
  assert.doesNotMatch(jacket('0', '책 <script>', '<img src=x>'), /<script>|<img/);
  assert.doesNotMatch(image('0', '"<x>', '저자 "가"', 'https://example.com/a.jpg'), /<x>|"가"/);
});

test('안내 그림은 대체하고 같은 책의 새 표지는 우선 표시한다', () => {
  assert.match(image('1', '안녕', '홍길동', placeholders[0]), /class="cover jacket/);
  const url = 'https://image.aladin.co.kr/product/1/2/coversum/new.jpg';
  const photo = image('1', '안녕', '홍길동', url);
  assert.match(photo, /<img class="cover"/);
  assert.match(photo, /src="https:\/\/image.aladin.co.kr\/product\/1\/2\/cover\/new.jpg"/);
  assert.ok(photo.includes('data-small="' + url + '"'));
});

test('배포된 전체 검색 카드에서 표지 유무에 맞는 그림을 만든다', async t => {
  const title = await json('../dist/data/search/title.json');
  const ids = expandIds(title.i);
  const missing = new Set(placeholders);
  const designs = Array(6).fill(0);
  let absent = 0, blocked = 0, photos = 0;
  for (let start = 0; start < title.n; start += title.chunk) {
    const part = await json('../dist/data/search/card/' + (start / title.chunk) + '.json');
    for (const [i, cv] of part.cv.entries()) {
      const url = !cv ? '' : (cv[0] === '9' ? '' : title.cover_prefix[Number(cv[0])]) + cv.slice(1);
      const r = start + i;
      const html = image(ids[r], title.t[r], part.au[i], url);
      if (url && !missing.has(url)) {
        assert.ok(html.startsWith('<img ')); photos++;
      } else {
        if (url) blocked++; else absent++;
        assert.match(html, /<strong>[^<]+<\/strong>/);
        const scene = html.match(/jacket scene-(\d)/)[1];
        designs[scene]++;
      }
    }
  }
  assert.equal(absent + blocked + photos, title.n);
  if (absent > 1000) assert.ok(designs.every(n => n > 0));
  t.diagnostic(JSON.stringify({ absent, blocked, photos, designs }));
});
