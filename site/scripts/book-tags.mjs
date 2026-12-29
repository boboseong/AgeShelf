import { readFile } from 'node:fs/promises';
import { expandIds, norm } from '../public/js/catalog.js';

export const tagFile = new URL('../src/data/book-tags.json', import.meta.url);

// 한 행은 [ISBN, 제목, 대표 개수, [태그, 가중치, 직접 일치한 원본 점수 합], ...].
// 상세에는 이름만 싣고 검색에는 현재 제목 색인의 행 번호를 쓴다.
export function compileBookTags(title, records) {
  const ids = expandIds(title.i);
  const rows = new Map(ids.map((id, r) => [id, r]));
  const books = new Map(), lists = new Map(), spellings = new Map();
  let links = 0;
  for (const [id, name, main, ...tags] of records) {
    const row = rows.get(id);
    // 새 목록에서 빠졌거나 같은 ID에 다른 책이 들어온 경우에는 연결하지 않는다.
    if (row == null || title.t[row].trim() !== name) continue;
    if (books.has(id) || !Number.isInteger(main) || main < 1 || main > 5 || main > tags.length) {
      throw new Error('대표 태그 오류 ' + id);
    }
    const labels = [];
    for (const [label, weight, raw] of tags) {
      const key = norm(label);
      if (!key || labels.includes(label) || (spellings.has(key) && spellings.get(key) !== label)
          || !Number.isFinite(weight) || weight < 0 || weight > 100 || !Number.isSafeInteger(raw) || raw < 0) {
        throw new Error('태그 오류 ' + id + ' ' + label);
      }
      spellings.set(key, label);
      if (!lists.has(label)) lists.set(label, []);
      lists.get(label).push([row, weight, raw, Number(labels.length < main)]);
      labels.push(label);
      links++;
    }
    books.set(id, { name, primary: labels.slice(0, main), extra: labels.slice(main) });
  }

  // 자주 쓰는 태그가 한 조각에 몰리지 않도록 큰 목록부터 차례로 나눈다.
  const parts = Array.from({ length: 128 }, () => Object.create(null));
  const directory = Object.create(null);
  const ordered = [...lists].sort((a, b) => b[1].length - a[1].length);
  ordered.forEach(([name, list], i) => {
    const part = i % parts.length;
    directory[name] = part;
    parts[part][name] = list;
  });
  return { books, directory, parts, links };
}

export async function readBookTags(title) {
  return compileBookTags(title, JSON.parse(await readFile(tagFile, 'utf8')));
}

export function addBookTags(shard, index) {
  let count = 0;
  for (const book of Object.values(shard)) {
    const entry = index.books.get(book.isbn13);
    if (!entry || entry.name !== book.title.trim()) continue;
    book.tags = entry.primary;
    if (entry.extra.length) book.extraTags = entry.extra;
    count++;
  }
  return count;
}
