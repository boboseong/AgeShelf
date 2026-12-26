// 빌드와 브라우저가 공유하는 색인 규칙. 원본 ISBN의 선행 0, 숫자가 아닌 값도 보존한다.
export function expandIds(values) {
  let prev = 0;
  return values.map(d => typeof d === 'string' ? d : String(prev += d));
}

export function unpack(bits, ids) {
  const bytes = atob(bits);
  if (bytes.length !== Math.ceil(ids.length / 8)) throw new Error('소장 색인 길이 오류');
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    if (bytes.charCodeAt(i >> 3) & (1 << (i & 7))) out.push(ids[i]);
  }
  return out;
}

export const norm = s => (s || '').toLowerCase().replace(/\s+/g, '');

// 제목·저자·출판사를 붙여 정규화한 키에서 모든 단어를 찾는다. 긴 단어부터 검사해 후보를 빨리 줄인다.
export function basicMatcher(query) {
  const words = query.trim().toLowerCase().split(/\s+/);
  if (words.length === 1) return key => key.includes(words[0]);
  words.sort((a, b) => b.length - a.length);
  return key => {
    for (const word of words) if (!key.includes(word)) return false;
    return true;
  };
}

// 글자별 출현 위치의 차를 7비트씩 읽는다. 검색어를 입력했을 때 필요한 조각만 푼다.
export function positions(encoded) {
  const data = atob(encoded);
  const out = [];
  let prev = 0, shift = 0;
  for (let i = 0; i < data.length; i++) {
    const b = data.charCodeAt(i);
    prev += (b & 127) * 2 ** shift;
    if (b & 128) shift += 7;
    else { out.push(prev); shift = 0; }
  }
  if (shift) throw new Error('키워드 색인 형식 오류');
  return out;
}

// 같은 책에서 검색어의 각 글자가 연속한 위치에 있어야 한다.
// 행 사이에 빈 한 칸을 두므로 서로 다른 책에 걸친 일치는 생기지 않는다.
export function keywordSearch(index, getJSON) {
  const cache = new Map();
  function part(name) {
    if (!cache.has(name)) {
      const request = getJSON(name).catch(e => { cache.delete(name); throw e; });
      cache.set(name, request);
    }
    return cache.get(name);
  }
  return async function find(query) {
    const q = norm(query);
    if (!q) return new Set();
    if (!index.kwStride) {  // astro dev에서는 내보낸 원본 JSON을 그대로 읽는다.
      const {r, kw} = await part('kw.json');
      const matches = new Set();
      let row = 0;
      r.forEach((delta, i) => {
        row += delta;
        if (norm(kw[i]).includes(q)) matches.add(row);
      });
      return matches;
    }
    if (q.length >= index.kwStride) return new Set();
    let starts;
    // 긴 문구를 붙여 넣어도 모든 조각을 한꺼번에 요청하지 않는다.
    const lists = new Map();
    for (let offset = 0; offset < q.length; offset += 4) {
      const end = Math.min(offset + 4, q.length);
      const codes = [];
      for (let k = offset; k < end; k++) codes.push(q.charCodeAt(k));
      await Promise.all([...new Set(codes)].map(async code => {
        if (lists.has(code)) return;
        const block = await part('text/' + (code % index.kwParts) + '.json');
        lists.set(code, positions(block[code] || ''));
      }));
      for (let k = offset; k < end; k++) {
        const list = lists.get(q.charCodeAt(k));
        if (k === 0) starts = list;
        else {
          let i = 0;
          starts = starts.filter(pos => {
            while (i < list.length && list[i] < pos + k) i++;
            return list[i] === pos + k;
          });
        }
        if (!starts.length) return new Set();
      }
    }
    return new Set(starts.map(p => Math.floor(p / index.kwStride)));
  };
}
