import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { readdir } from 'node:fs/promises';
// npm run build 후 실행. 스크립트가 돌기 전의 실제 배포 HTML을 검사한다.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parse } from 'parse5';
import { splitTitle } from '../src/lib/biblio.js';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const meta = JSON.parse(await read('src/data/meta.json'));
const base = 'https://boboseong.github.io/AgeShelf/';
const paths = ['', 'about/', ...meta.ages.map(age => `age/${age}/`)];
const page = async path => parse(await read(`dist/${path}index.html`));
const attr = (node, key) => node.attrs?.find(a => a.name === key)?.value;
const text = node => node.value ?? node.childNodes.map(text).join('').trim();

function elements(node, tag) {
  const found = [];
  function visit(n) {
    if (n.tagName === tag) found.push(n);
    n.childNodes?.forEach(visit);
  }
  visit(node);
  return found;
}

function one(nodes, label) {
  assert.equal(nodes.length, 1, label);
  return nodes[0];
}

test('기본 사이트맵에는 홈·소개·연령별 기본 주소만 있고 홈에서 두 정렬로 바로 갈 수 있다', async () => {
  const xml = await read('dist/sitemap-main.xml');
  assert.match(xml, /<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
  assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).sort(), paths.map(p => base + p).sort());
  const home = await page('');
  const verification = process.env.PUBLIC_GOOGLE_SITE_VERIFICATION?.trim();
  const tags = elements(home, 'meta').filter(n => attr(n, 'name') === 'google-site-verification');
  assert.deepEqual(tags.map(n => attr(n, 'content')), verification ? [verification] : []);
  const links = elements(one(elements(home, 'main'), '홈 본문'), 'a').map(a => attr(a, 'href'));
  for (const age of meta.ages) {
    const href = new URL(`age/${age}/`, base).pathname;
    assert.ok(links.includes(href), href);
    assert.ok(links.includes(href + '?tab=fit'), href);
  }
  // 서로 다른 ISBN의 책을 한 주소로 통합하지 않는다.
  assert.ok(!elements(await page('b/'), 'link').some(n => attr(n, 'rel') === 'canonical'));
});

test('대표 페이지의 고유한 제목·설명·H1, 대표 주소와 공유 정보가 원본 HTML에 있다', async () => {
  const titles = new Set(), summaries = new Set(), headings = new Set();
  for (const path of paths) {
    const doc = await page(path);
    const head = one(elements(doc, 'head'), path);
    const tags = elements(head, 'meta');
    if (path) assert.ok(!tags.some(t => attr(t, 'name') === 'google-site-verification'), path);
    const content = key => attr(one(tags.filter(t => (attr(t, 'name') ?? attr(t, 'property')) === key), path + key), 'content');
    const title = text(one(elements(head, 'title'), path));
    const h1 = text(one(elements(doc, 'h1'), path));
    const description = content('description');
    assert.ok(h1 && description && title.endsWith(' | 아이의 서재'), path);
    assert.equal(attr(one(elements(head, 'link').filter(t => attr(t, 'rel') === 'canonical'), path), 'href'), base + path);
    assert.ok(!tags.some(t => /^(robots|googlebot|yeti)$/i.test(attr(t, 'name')) && /noindex|none/i.test(attr(t, 'content'))));
    assert.equal(content('og:site_name'), '아이의 서재');
    assert.equal(content('og:title'), title);
    assert.equal(content('og:description'), description);
    assert.equal(content('og:url'), base + path);
    assert.equal(content('og:image'), base + 'art/share.png');
    const links = elements(doc, 'a').map(a => attr(a, 'href'));
    for (const age of meta.ages) assert.ok(links.includes(`/AgeShelf/age/${age}/`), path);
    assert.ok(!links.some(href => /\/age\/\d+(?:[?#]|$)/.test(href)), path);
    titles.add(title);
    summaries.add(description);
    headings.add(h1);
  }
  for (const values of [titles, summaries, headings]) assert.equal(values.size, paths.length);
  const png = await readFile(new URL('../dist/art/share.png', import.meta.url));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
});

test('연령 설명과 도입문의 두 책이 기본 인기순 카드와 일치하고 0~1세의 집계 기준이 드러난다', async () => {
  for (const age of meta.ages) {
    const doc = await page(`age/${age}/`);
    const data = JSON.parse(await read(`src/data/ages/${age}.json`));
    const label = meta.labels[age];
    const intro = text(elements(doc, 'p').find(n => n.childNodes.some(child => attr(child, 'id') === 'popularIntro')));
    const description = attr(elements(doc, 'meta').find(n => attr(n, 'name') === 'description'), 'content');
    const teaser = elements(doc, 'section').find(n => attr(n, 'id') === 'teaser');
    const titles = elements(teaser, 'div').filter(n => attr(n, 'class') === 'title').map(text);
    assert.deepEqual(titles, data.pop.map(b => splitTitle(b.title).main));
    assert.ok(text(elements(doc, 'title')[0]).startsWith(label));
    assert.ok(text(elements(doc, 'h1')[0]).startsWith(label));
    for (const copy of [description, intro]) {
      if (age === 1) assert.ok(copy.includes('1세(12~23개월) 카드 대출'));
      const first = copy.indexOf(`《${titles[0]}》`);
      assert.ok(first >= 0 && copy.indexOf(`《${titles[1]}》`, first + 1) > first, copy);
    }
  }
});

test('도서 사이트맵, 개별 HTML, 대표 주소와 ISBN이 모두 일치한다', async () => {
  const ids = JSON.parse(await read('src/data/book-pages.json'));
  const locs = async name => [...(await read('dist/' + name)).matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.deepEqual(await locs('sitemap.xml'), ['sitemap-main.xml','sitemap-books.xml'].map(p => base + p));
  const dir = await readdir(new URL('../dist/b/', import.meta.url));
  assert.deepEqual(dir.filter(p => p !== 'index.html').sort(), ids);
  const urls = await locs('sitemap-books.xml');
  const known = new Set(ids);
  const { covers, written } = JSON.parse(await read('src/data/book-overrides.json'));
  for (const id of [...Object.keys(covers), ...Object.keys(written)]) {
    assert.ok(known.has(id), '선정 도서 페이지 누락 ' + id);
  }
  const valid = ids.filter(id => id !== '0000000000000');
  assert.deepEqual(urls, valid.map(id => base + 'b/' + id + '/'));
  for (let i = 0; i < ids.length; i += 24) {
    await Promise.all(ids.slice(i,i+24).map(async id => {
      const html = await read('dist/b/' + id + '/index.html');
      assert.ok(html.includes('data-isbn="' + id + '"') && /<h1[^>]*>[^<]+<\/h1>/.test(html), id);
      if (id === '0000000000000') {
        assert.ok(html.includes('noindex') && !html.includes('rel="canonical"') && !html.includes('application/ld+json'), id);
        return;
      }
      const url = base + 'b/' + id + '/';
      assert.ok(html.includes('rel="canonical" href="' + url + '"'), id);
      const schema = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)?.[1] || 'null');
      assert.ok(schema?.['@type'] === 'Book' && schema.isbn === id && schema.url === url && schema.name && schema.description, id);
      if (written[id]) {
        assert.equal(createHash('sha256').update(schema.description).digest('hex').slice(0,24), written[id], id);
        assert.ok(html.includes('책 소개</h2>'), id);
      }
      if (covers[id]) {
        const [title, hash] = covers[id];
        assert.equal(schema.name, title, id);
        if (hash) {
          const path = 'covers/' + hash.slice(0,2) + '/' + hash + '.webp';
          assert.equal(schema.image, base + path, id);
          assert.ok(html.includes('src="/AgeShelf/' + path + '"'), id);
        } else {
          assert.ok(!schema.image && html.includes('class="cover jacket '), id);
        }
      }
      for (const [,other] of html.matchAll(/href="\/AgeShelf\/b\/(\d+)\/"/g)) {
        assert.ok(known.has(other) && other !== id && other !== '0000000000000', id);
      }
    }));
  }
});

test('예전 상세 주소는 등록된 책만 이동하고 도서관 위치와 추가 조건을 유지한다', async () => {
  const window = { __base: '/AgeShelf', AgeShelfBookOptions: { base: '/AgeShelf' } };
  const id = JSON.parse(await read('src/data/book-pages.json')).find(x => x.startsWith('978'));
  runInNewContext(await read('dist/js/book-core.js'), { window });
  assert.equal(window.AgeShelfBookUrl('other'), '/AgeShelf/b/?isbn=other');
  let target;
  runInNewContext(await read('dist/js/book-detail.js'), {
    window, URLSearchParams, document: { addEventListener() {}, getElementById: () => ({ dataset: {}, addEventListener() {} }) },
    location: { search: '?isbn=' + id + '&age=3', hash: '#holdings', replace(url) { target = url; } },
  });
  assert.equal(target, '/AgeShelf/b/' + id + '/?age=3#holdings');
});
