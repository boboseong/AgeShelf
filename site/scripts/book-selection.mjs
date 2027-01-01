import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fitPercent } from '../src/lib/biblio.js';

const read = async path => JSON.parse(await readFile(path, 'utf8'));

// 공개 기본 목록만 사용한다. 개인 독서 기록, 지역, 연도 필터는 적용하지 않는다.
// card.js의 AgeShelfOnePer처럼 같은 판을 먼저 묶고, 실제 선택된 작가·시리즈만 제외한다.
function firstThousand(rows) {
  const works = new Set(), authors = new Set(), series = new Set(), result = [];
  for (const row of rows) {
    const [author, work] = row.slice(21, 23), group = row[17];
    if (work >= 0 && works.has(work)) continue;
    works.add(work);
    if ((author >= 0 && authors.has(author)) || (group >= 0 && series.has(group))) continue;
    authors.add(author);
    series.add(group);
    result.push(row[0]);
    if (result.length === 1000) break;
  }
  return result;
}

export async function bookRanks() {
  const ranks = new Map();
  const { ages } = await read('src/data/meta.json');
  for (const age of ages) {
    const { rows } = await read('public/data/index/' + age + '.json');
    const teaser = await read('src/data/ages/' + age + '.json');
    const lists = {
      fit: rows.filter(r => r[19]).sort((a,b) => b[13] - a[13]),
      pop: rows.filter(r => r[14] > 0 && r[15] >= .2 && fitPercent(r[15]) >= teaser.pop_ce)
        .sort((a,b) => a[14] - b[14]),
    };
    for (const [tab, entries] of Object.entries(lists)) {
      const ids = firstThousand(entries);
      if (teaser[tab].some((b,i) => b.isbn13 !== ids[i])) throw Error('첫 목록 순위 불일치 ' + age + tab);
      ids.forEach((id,i) => {
        if (!/^\d{13}$/.test(id)) throw Error('잘못된 상세 주소 ' + id);
        if (!ranks.has(id)) ranks.set(id, []);
        ranks.get(id).push({ age, tab, rank: i + 1 });
      });
    }
  }
  return ranks;
}

// 데이터 갱신 때 기존 주소를 남긴다. 새 ISBN이 추가되면 이 목록도 데이터와 같이 커밋한다.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const file = 'src/data/book-pages.json';
  const old = await read(file);
  const ranks = await bookRanks();
  // 선정된 표지, 표지 정정, 직접 쓴 소개 중 하나라도 있으면 순위와 관계없이 보존한다.
  const { covers, written } = await read('src/data/book-overrides.json');
  const curated = new Set([...Object.keys(covers), ...Object.keys(written)]);
  const ids = [...new Set([...old, ...ranks.keys(), ...curated])].sort();
  if (JSON.stringify(ids) !== JSON.stringify(old)) await writeFile(file, JSON.stringify(ids, null, 2) + '\n');
  console.log('도서 상세', ids.length, '권 (현재 순위 포함', ranks.size, '권, 표지·소개 선정', curated.size, '권)');
}
