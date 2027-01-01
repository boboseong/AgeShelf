import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { expandIds } from '../public/js/catalog.js';

const read = name => readFile(new URL('../' + name, import.meta.url));
const json = async name => JSON.parse(await read(name));
const digest = data => createHash('sha256').update(data).digest('hex').slice(0, 24);

test('선정 표지와 소개는 해당 판본의 상세, 검색, 서재에서 일치한다', async t => {
  const { covers, written } = await json('src/data/book-overrides.json');
  const shelf = await json('dist/data/shelf-covers.json');
  const search = await json('dist/data/search/title.json');
  const ids = expandIds(search.i);
  const files = new Set(), updated = new Set(), authored = new Set();
  for (let start = 0; start < ids.length; start += search.chunk) {
    const card = await json('dist/data/search/card/' + start / search.chunk + '.json');
    for (const [j, value] of card.cv.entries()) {
      const isbn = ids[start + j], edit = covers[isbn];
      if (!edit || edit[0] !== search.t[start + j].trim()) continue;
      const hash = edit[1];
      assert.equal(shelf[isbn], hash, isbn);
      assert.equal(value, hash ? '9/AgeShelf/covers/' + hash.slice(0, 2) + '/' + hash + '.webp' : '', isbn);
      updated.add(isbn);
    }
  }
  assert.deepEqual(new Set(Object.keys(shelf)), updated);
  const shards = new Set(ids.map(id => /^\d{3}$/.test(id.slice(-3)) ? id.slice(-3) : 'xxx'));
  for (const name of shards) {
    const shard = await json('dist/data/books/' + name + '.json');
    for (const [isbn, book] of Object.entries(shard)) {
      if (updated.has(isbn)) {
        const hash = shelf[isbn];
        assert.equal(book.title.trim(), covers[isbn][0]);
        assert.equal(book.cover, hash ? '/AgeShelf/covers/' + hash.slice(0, 2) + '/' + hash + '.webp' : '');
        if (hash) files.add(hash);
      }
      if (book.introSource?.kind === 'own') {
        assert.equal(book.introSource.name, '아이의 서재');
        assert.equal(digest(book.description), written[isbn], isbn);
        authored.add(isbn);
      }
    }
  }
  assert.deepEqual(authored, new Set(Object.keys(written)));
  const images = [...files];
  for (let k = 0; k < images.length; k += 24) {
    await Promise.all(images.slice(k, k + 24).map(async hash => {
      assert.match(hash, /^[0-9a-f]{24}$/);
      const data = await read('dist/covers/' + hash.slice(0, 2) + '/' + hash + '.webp');
      assert.equal(digest(data), hash);
      assert.equal(data.toString('ascii', 8, 12), 'WEBP');
      assert.ok(data.length <= 28 * 1024);
    }));
  }
  t.diagnostic(JSON.stringify({ covers: files.size, replacements: updated.size, own: authored.size }));
});

test('보관한 책은 현재 표지를 표시하고 별점과 담을 때의 기록은 변경하지 않는다', async () => {
  const page = (await read('src/pages/shelf.astro')).toString();
  const code = page.slice(page.indexOf('let coverUpdates'), page.indexOf('let heldCode'));
  const hash = '0123456789abcdef01234567', saved = { r: 4, cv: 'https://example.org/old' };
  let requested = 0, painted = 0, count = 0;
  const api = runInNewContext(code + '\n;({shelfCover,refreshCovers})', {
    R: {count: () => count}, W: {all: () => ({})}, base: '/AgeShelf', window: {},
    render() {painted++;}, renderWant() {painted++;},
    async fetch(url) {
      requested++;
      assert.match(url, /^\/AgeShelf\/data\/shelf-covers\.json\?v=/);
      if (requested === 1) throw Error('offline');
      return {ok: true, json: async () => ({ a: hash, b: '', c: '../untrusted' })};
    },
  });
  await api.refreshCovers();
  assert.equal(requested, 0);
  count++;
  await api.refreshCovers();
  assert.equal(api.shelfCover('a', saved.cv), saved.cv);
  await Promise.all([api.refreshCovers(), api.refreshCovers()]);
  assert.equal(api.shelfCover('a', saved.cv), '/AgeShelf/covers/01/' + hash + '.webp');
  assert.equal(api.shelfCover('b', saved.cv), '');
  for (const key of ['c', 'd']) assert.equal(api.shelfCover(key, saved.cv), saved.cv);
  assert.equal(requested, 2);
  assert.equal(painted, 2);
  assert.deepEqual(saved, { r: 4, cv: 'https://example.org/old' });
});
