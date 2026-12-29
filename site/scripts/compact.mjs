import { readFile, readdir, writeFile, mkdir, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandIds, norm } from '../public/js/catalog.js';
import { addBookTags, readBookTags, tagFile } from './book-tags.mjs';

const read = async file => JSON.parse(await readFile(file, 'utf8'));
const write = (file, obj) => writeFile(file, JSON.stringify(obj));
const jsonFiles = async dir => (await readdir(dir)).filter(f => f.endsWith('.json')).sort();
const introFile = new URL('../src/data/book-intros.json', import.meta.url);

// 소개는 해당 ISBN의 제목도 일치해야 한다. 기존 상세 파일에만 추가해 목록의 전송량은 유지한다.
export function addDescriptions(shard, intros) {
  let added = 0;
  for (const book of Object.values(shard)) {
    const entry = intros[book.isbn13];
    if (!entry) continue;
    const [title, description] = entry;
    if (title !== book.title.trim() || !description?.trim()) continue;
    book.description = description;
    added++;
  }
  return added;
}

function recordNaru(map, book) {
  const seq = /^https:\/\/data4library\.kr\/bookV\?seq=(\d+)$/.exec(book.detail)?.[1];
  if (seq) map.set(book.isbn13, Number(seq));
}

async function ageIndex(path, naru) {
  const index = await read(path);
  index.naru = index.rows.map(([isbn]) => naru.get(isbn) ?? null);
  return index;
}

// 개발 서버는 배포용 압축을 건너뛰므로 요청한 연령의 색인에만 같은 링크를 붙인다.
export function devIndex({ server }) {
  const root = join(server.config.publicDir, 'data');
  async function links() {
    const map = new Map(), books = join(root, 'books');
    for (const name of await jsonFiles(books)) {
      for (const book of Object.values(await read(join(books, name)))) recordNaru(map, book);
    }
    return map;
  }
  const titlePath = join(root, 'search', 'title.json');
  let pending, descriptions, tagData;
  async function loadTags() {
    const title = await read(titlePath);
    const index = await readBookTags(title);
    title.tags = index.directory;
    return { title, index };
  }
  server.watcher.on('change', path => {
    if (resolve(path) === fileURLToPath(introFile)) descriptions = null;
    if (resolve(path) === fileURLToPath(tagFile) || resolve(path) === resolve(titlePath)) tagData = null;
  });
  server.middlewares.use(async (req, res, next) => {
    const file = req.url?.match(/\/data\/index\/(\d+\.json)(?:\?|$)/)?.[1];
    const bookFile = req.url?.match(/\/data\/books\/((?:\d{3}|xxx)\.json)(?:\?|$)/)?.[1];
    const searchFile = req.url?.match(/\/data\/search\/(title|tags\/\d+)\.json(?:\?|$)/)?.[1];
    if (!file && !bookFile && !searchFile) return next();
    try {
      if (searchFile) {
        const { title, index } = await (tagData ??= loadTags());
        const data = searchFile === 'title' ? title : index.parts[Number(searchFile.slice(5))];
        if (!data) return next();
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(data));
        return;
      }
      if (bookFile) {
        const shard = await read(join(root, 'books', bookFile));
        addDescriptions(shard, await (descriptions ??= read(introFile)));
        addBookTags(shard, (await (tagData ??= loadTags())).index);
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(shard));
        return;
      }
      const index = await ageIndex(join(root, 'index', file), await (pending ??= links()));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(index));
    } catch (err) { pending = descriptions = tagData = null; next(err); }
  });
}

function deltas(ids) {
  let prev = 0;
  return ids.map(id => {
    if (!/^[1-9]\d{0,14}$/.test(id)) return id;
    const d = Number(id) - prev;
    prev = Number(id);
    return d;
  });
}

function bitmap(values, positions) {
  const bytes = Buffer.alloc(Math.ceil(positions.size / 8));
  for (const value of values) {
    const i = positions.get(value);
    if (i === undefined || (bytes[i >> 3] & (1 << (i & 7)))) throw new Error('잘못된 소장 코드 또는 중복 ' + value);
    bytes[i >> 3] |= 1 << (i & 7);
  }
  return bytes;
}

// 한 방향으로만 저장하면 반대 방향의 조회 때 전체 자료가 필요하다. 양방향으로 1비트씩 둔다.
async function holdings(root, tags) {
  const libs = join(root, 'libs'), books = join(root, 'books');
  const files = await jsonFiles(libs);
  const codes = files.map(f => f.slice(0, -5));
  const col = new Map(codes.map((id, i) => [id, i]));
  // 도서관 디렉터리에서 빠진 코드도 있으므로 실제 소장 파일명 기준으로 정렬한다.
  const masks = new Map(), naru = new Map();
  const intros = await read(introFile);
  let added = 0, tagged = 0;
  let pairs = 0;
  for (const name of await jsonFiles(books)) {
    const path = join(books, name), shard = await read(path);
    added += addDescriptions(shard, intros);
    tagged += addBookTags(shard, tags);
    for (const book of Object.values(shard)) {
      recordNaru(naru, book);
      if (!book.libs.length) continue;
      const mask = bitmap(book.libs, col);
      pairs += book.libs.length;
      masks.set(book.isbn13, mask);
      book.libs = mask.toString('base64');
    }
    // Python이 내보낸 -0.0(대출 분포 등)을 JSON.stringify의 0 변환 없이 보존한다.
    await writeFile(path, JSON.stringify(shard, (_, value) =>
      Object.is(value, -0) ? JSON.rawJSON('-0') : value));
  }
  // 목록 카드는 상세 파일을 추가로 받지 않고도 정보나루를 바로 연다.
  const indexDir = join(root, 'index');
  for (const file of await jsonFiles(indexDir)) {
    const path = join(indexDir, file);
    await write(path, await ageIndex(path, naru));
  }
  const ids = [...masks.keys()].sort();
  const row = new Map(ids.map((id, i) => [id, i]));
  const encoded = deltas(ids);
  if (expandIds(encoded).some((v, i) => v !== ids[i])) throw new Error('ISBN 변환 오류');
  await write(join(root, 'holding-ids.json'), encoded);
  await write(join(root, 'holding-codes.json'), codes);
  let count = 0;
  for (const [i, file] of files.entries()) {
    const path = join(libs, file), { n, isbns } = await read(path);
    const bits = bitmap(isbns, row);
    if (isbns.length !== n || !isbns.every(id => masks.get(id)[i >> 3] & (1 << (i & 7)))) {
      throw new Error('소장 정보 불일치 ' + file);
    }
    count += n;
    await write(path, { n, bits: bits.toString('base64') });
  }
  if (pairs !== count) throw new Error('소장 건수 불일치');
  if (tagged !== tags.books.size) throw new Error('검색·상세 태그 권수 불일치');
  return { pairs, libraries: codes.length, heldBooks: ids.length, added, tagged };
}

function encodePositions(list) {
  const bytes = [];
  let last = 0;
  for (const n of list) {
    let d = n - last;
    last = n;
    while (d >= 128) {
      bytes.push((d & 127) | 128);
      d = Math.floor(d / 128);
    }
    bytes.push(d);
  }
  return Buffer.from(bytes).toString('base64');
}

// 공백을 제거한 키워드의 글자 위치를 색인한다. 브라우저 String.includes와 똑같이 UTF-16 단위다.
async function search(root, title, tags) {
  const dir = join(root, 'search'), cards = join(dir, 'card'), text = join(dir, 'text');
  title.tags = tags.directory;
  await mkdir(join(dir, 'tags'), { recursive: true });
  for (const [i, part] of tags.parts.entries()) await write(join(dir, 'tags', i + '.json'), part);
  const { r, kw } = await read(join(dir, 'kw.json'));
  const lines = Array(title.n).fill('');
  let row = 0, stride = 1;
  for (const [i, delta] of r.entries()) {
    row += delta;
    if (row >= title.n || lines[row] || !kw[i]) throw new Error('키워드 행 오류 ' + row);
    lines[row] = kw[i];
    stride = Math.max(stride, norm(kw[i]).length + 1);
  }
  title.kwStride = stride;
  title.kwParts = 256;
  const byChar = new Map();
  for (const [i, line] of lines.entries()) {
    const key = norm(line);
    for (let j = 0; j < key.length; j++) {
      const code = key.charCodeAt(j);
      if (!byChar.has(code)) byChar.set(code, []);
      byChar.get(code).push(i * stride + j);
    }
  }
  const parts = Array.from({ length: title.kwParts }, () => ({}));
  for (const [code, hits] of byChar) parts[code % parts.length][code] = encodePositions(hits);
  await mkdir(text, { recursive: true });
  for (const [i, part] of parts.entries()) await write(join(text, i + '.json'), part);

  // 키워드 일치 문구는 표시하는 카드에서만 읽는다. 카드 조각도 작게 나눠 과도한 전송을 막는다.
  const chunk = 50;
  const columns = {};
  const oldCount = Math.ceil(title.n / title.chunk);
  for (let i = 0; i < oldCount; i++) {
    const block = await read(join(cards, i + '.json'));
    for (const [key, values] of Object.entries(block)) (columns[key] ??= []).push(...values);
  }
  if (Object.values(columns).some(arr => arr.length !== title.n)) throw new Error('검색 카드 행 수 불일치');
  columns.kw = lines;
  title.chunk = chunk;
  for (let start = 0; start < title.n; start += chunk) {
    const part = {};
    for (const [key, values] of Object.entries(columns)) part[key] = values.slice(start, start + chunk);
    await write(join(cards, (start / chunk) + '.json'), part);
  }
  await write(join(dir, 'title.json'), title);
  await unlink(join(dir, 'kw.json'));
}

// Astro가 public/을 복사한 뒤에만 실행한다. 내보낸 원본과 개발 서버는 건드리지 않는다.
export async function compact({ dir, logger }) {
  const dist = resolve(fileURLToPath(dir));
  if (dist !== resolve('dist')) throw new Error('예상하지 못한 배포 경로 ' + dist);
  const root = join(dist, 'data');
  const title = await read(join(root, 'search', 'title.json'));
  const tags = await readBookTags(title);
  const info = await holdings(root, tags);
  logger.info('책 소개 ' + info.added + '권 반영');
  await search(root, title, tags);
  logger.info('태그 ' + info.tagged + '권, ' + tags.links + '건 반영');
  logger.info('소장 쌍 ' + info.pairs + ', 도서관 ' + info.libraries + ', 소장 도서 ' + info.heldBooks + '권 압축 완료');
}
