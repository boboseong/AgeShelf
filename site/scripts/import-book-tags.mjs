// 정제 실험의 압축 결과에서 공개할 태그와 정렬 정보만 추출한다.
// site/에서 node scripts/import-book-tags.mjs <search.bin>
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { expandIds } from '../public/js/catalog.js';
import { compileBookTags } from './book-tags.mjs';

const source = process.argv[2];
if (!source) throw new Error('정제 결과 search.bin 경로를 지정하세요.');
const title = JSON.parse(await readFile(new URL('../public/data/search/title.json', import.meta.url)));
const ids = new Map(expandIds(title.i).map((id, row) => [id, row]));
const books = JSON.parse(gunzipSync(await readFile(source)));
const records = books.map(([id, name, , total, , , , , main, tags]) => {
  const row = ids.get(id);
  if (title.t[row]?.trim() !== name || title.c[row] !== total) throw new Error('검색 목록 불일치 ' + id);
  return [id, name, main, ...tags.map(([tag, score, raw]) => [tag, score, raw])];
});
records.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
const index = compileBookTags(title, records);
console.log('책', index.books.size, '태그', Object.keys(index.directory).length, '연결', index.links);
await writeFile(new URL('../src/data/book-tags.json', import.meta.url),
  '[\n' + records.map(r => JSON.stringify(r)).join(',\n') + '\n]\n');
