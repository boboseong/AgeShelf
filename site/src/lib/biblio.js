// 서지 정리 규칙 (한 곳): 원자료("수박 수영장 :안녕달 그림책", "지은이: 안녕달", "글·그림 ;윤수정 옮김")를 사람이 읽는 꼴로.
// 책 상세(b.astro)·목록 카드(서버 BookCard.astro, 브라우저 card.js)·검색 결과·홈 표지 줄이 모두 이 파일을 쓴다.
//   서버(Astro): import { splitTitle, credits, pubYear, bandLabel } from '../lib/biblio.js'
//   브라우저: Base.astro 가 이 파일 원문을 head 에 넣어 window.AgeShelfBiblio 로 연다 (card.js 보다 먼저)
// 그래서 이 파일은 export function 만 두고 다른 모듈을 가져오지 않는다.

// 백분율 내림. 0.57 × 100이 56.999…가 되므로 가장 가까운 정수의 경계와 원값을 직접 비교한다.
export function fitPercent(cent) {
  const nearest = Math.round((cent ?? 0) * 100);
  return cent < nearest / 100 ? nearest - 1 : nearest;
}

// 첫 화면과 색인 카드에 같은 문구를 쓴다. 백분율은 필터·정렬과 같이 내림한 값이다.
export function fitLabel(age, pct) {
  if (pct < 50) return `${age} 적합도 ${pct}%`;
  return `${age} 대출 기준 ${pct >= 80 ? '딱 맞음' : '잘 맞음'}`;
}

// 정보나루에서 다른 책이 열렸을 때 서지를 확인한 링크만 교정한다. 소장 조회용 ISBN은 유지한다.
// links[목록 ISBN] = [목록 제목, 확인된 출처 ISBN, 정보나루 seq]
export function naruLink(isbn, title, original, links) {
  const entry = links[isbn];
  return entry && entry[0] === String(title || '').trim()
    ? 'https://data4library.kr/bookV?seq=' + entry[2] : original;
}

// 제목: 앞 괄호 관제는 풀어 쓰고("(코믹) 메이플스토리" → "코믹 메이플스토리"), ':' 뒤는 부제, '=' 뒤 대등 표제(영문 등)는 버린다
export function splitTitle(raw) {
  let t = String(raw || '').trim().replace(/^\(([^)]*)\)\s*/, '$1 ');
  const k = t.indexOf(':');
  let main = k > 0 ? t.slice(0, k) : t, sub = k > 0 ? t.slice(k + 1) : '';
  const dropEq = (s) => { const j = s.indexOf('='); return (j > 0 ? s.slice(0, j) : s).trim(); };
  main = dropEq(main) || String(raw || '').trim(); sub = dropEq(sub);
  return { main, sub };
}

// 저자: 칸마다 "이름 역할"로 맞추고(글: 양대승 → 양대승 글), 역할 말은 몇 가지로 통일, 감수·해설·기획은 다른 이름이 있으면 뺀다
const ROLE = { '지은이': '지음', '지음': '지음', '저': '지음', '저자': '지음', '작': '지음', '글쓴이': '글', '글': '글', '그린이': '그림', '그림': '그림',
  '옮긴이': '옮김', '옮김': '옮김', '번역': '옮김', '역자': '옮김', '역': '옮김', '엮은이': '엮음', '엮음': '엮음', '편저': '엮음', '편': '엮음',
  '원작': '원작', '만화': '만화', '쓰고': '글', '사진': '사진', '동시': '동시', '감수': '감수', '해설': '해설', '기획': '기획', '구성': '구성' };
const RW = Object.keys(ROLE).sort((a, b) => b.length - a.length).join('|');
const ROLES_RE = `(?:${RW})(?:\\s*[·/ ]\\s*(?:${RW}))*`;
const MINOR = new Set(['감수', '해설', '기획', '구성']);
const ORDER = ['지음', '글', '그림', '만화', '사진', '동시', '원작', '엮음', '옮김', '감수', '해설', '기획', '구성'];
function normRole(r) {
  const rs = [...new Set(String(r).split(/\s*[·/ ]\s*/).map((x) => ROLE[x]).filter(Boolean))];
  rs.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return rs;
}
export function credits(raw) {
  const out = [];
  String(raw || '').split(/\s*[;|,]\s*/).forEach((seg) => {
    seg = seg.trim(); if (!seg) return;
    let name = seg, roles = [];
    let m = seg.match(new RegExp(`^(${ROLES_RE})\\s*:\\s*(.+)$`));
    if (m) { roles = normRole(m[1]); name = m[2]; }
    else if ((m = seg.match(/^([^:]{1,12}):\s*(.+)$/))) { name = m[2]; roles = [m[1].trim()]; }   // "캐릭터 원작: 이빈" 같은 그 밖의 역할 말은 그대로 뒤에
    else if ((m = seg.match(new RegExp(`^(.+?)\\s+(${ROLES_RE})$`)))) { name = m[1]; roles = normRole(m[2]); }
    else if ((m = seg.match(new RegExp(`^(${ROLES_RE})$`)))) return;   // 이름 없이 역할만
    name = name.replace(new RegExp(`\\s*[\\[(](?:${RW})[\\])]\\s*$`), '').trim();
    if (name) out.push({ name, roles });
  });
  // 감수·해설·기획은 글·그림 쪽 이름(옮긴이 말고)이 따로 있을 때만 뺀다
  const creator = out.some((c) => !c.roles.length || c.roles.some((r) => !MINOR.has(r) && r !== '옮김'));
  let list = creator ? out.filter((c) => !c.roles.length || c.roles.some((r) => !MINOR.has(r))) : out;
  // 이름만 하나(지음·글·그림 역할)면 역할 말 없이 이름만
  if (list.length === 1 && list[0].roles.every((r) => r === '지음' || r === '글' || r === '그림')) return list[0].name;
  const more = list.length > 3; list = list.slice(0, 3);
  return list.map((c) => c.roles.length ? `${c.name} ${c.roles.join('·')}` : c.name).join(', ') + (more ? ' 외' : '');
}

// 출판 연도: 원자료가 "[2012]"·"c2020"을 네 글자에서 잘라 "[201"·"c202"로 준 책이 많다. 네 자리 연도가 온전할 때만 쓰고 아니면 빈 칸(화면에 적지 않는다)
export function pubYear(raw) {
  const m = String(raw ?? '').match(/(?:19|20)\d{2}/);
  return m ? m[0] : '';
}

// 주 연령 구간(상세 첫 문장 "3~8세 아이들이 많이 빌립니다"): 첫 칸(1세)이 "0~1세"로 표기되는 사이트면 밴드의 첫 나이도 0 으로 ("1~4세" → "0~4세", "1세" → "0~1세")
// labels 는 meta.labels (나이 → 표기)
export function bandLabel(band, labels) {
  const s = String(band || '');
  return labels && labels['1'] === '0~1세' ? s.replace(/^1세$/, '0~1세').replace(/^1~/, '0~') : s;
}

// 목록 카드 표지 주소: 카드 표지 칸(약 110px 폭, 2배 화면이면 220px)에 맞는 크기로. 책 상세(b.astro bigCover)보다 작게 — 한 화면에 여러 장이라 용량을 줄인다
//   네이버 책 썸네일 type=m1(82px) → m200(200px, 장당 약 15KB) · 네이버 쇼핑 원본(최대 1200px) → type=w300 · 알라딘 cover(200px)는 그대로
// 큰 주소가 안 열리면 카드의 data-small(원래 주소)로 되돌린다 (card.js 의 error 리스너)
export function listCover(u) {
  u = String(u || '');
  if (/bookthumb-phinf\.pstatic\.net/.test(u)) {
    u = u.replace(/^http:/, 'https:');
    return /[?&]type=/.test(u) ? u.replace(/([?&])type=[^&]*/, '$1type=m200') : u + (u.includes('?') ? '&' : '?') + 'type=m200';
  }
  if (/shopping-phinf\.pstatic\.net/.test(u) && !/[?&]type=/.test(u)) return u + (u.includes('?') ? '&' : '?') + 'type=w300';
  if (/image\.aladin\.co\.kr\/product\//.test(u)) return u.replace(/\/coversum\//, '/cover/').replace(/^http:/, 'https:');
  return u;
}
