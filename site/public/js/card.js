// 공용 카드 렌더러 + 색인 행 디코더 + 도서관 선택 저장
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const Q36 = '0123456789abcdefghijklmnopqrstuvwxyz';
  const DOT = '\u00a0· ';   // 구분점은 앞말에 붙인다 — 줄이 "·"로 시작하지 않게 (BookCard.astro 도 같다)
  const SHAPES = ['대칭', '더 큰 아이 쪽으로 넓음', '더 어린 아이부터 봄'];
  // 비중 10자(1~10세, 0~35) → 숫자 배열 (그 안의 최고점 대비 %)
  window.AgeShelfProf = function (q) {
    if (Array.isArray(q)) return q;
    return [...String(q || '')].map((ch) => Math.round((Q36.indexOf(ch) / 35) * 100));
  };
  // 나이별 색인 행 → 카드 객체. sk 시리즈·ai 작가·w 판 번호는 색인 안에 2권 이상인 묶음만 0 이상(나머지 -1)
  window.AgeShelfRow = function (r, idx, seq) {
    const pub = idx.pubs[r[3]] || ['', ''];
    const cv = r[5] && r[5][1] ? ((r[5][0] >= 0 ? idx.cover_prefix[r[5][0]] : '') + r[5][1]) : '';
    return { seq, i: r[0], t: r[1], au: r[2], pn: pub[0], pu: pub[1], yr: r[4], cv, band: r[6], med: r[7], sh: SHAPES[r[8]] || '',
      pic: r[9], k2: r[10], fm: idx.forms[r[11]] || '', flb: r[12], fit: r[13], pr: r[14], ce: r[15], ln: r[16], sk: r[17] ?? -1, prof: r[18], elig: r[19], tpb: r[20] || 0,
      ai: r[21] ?? -1, w: r[22] ?? -1, an: r[21] >= 0 ? (idx.authors?.[r[21]] ?? '') : '', sn: r[17] >= 0 ? (idx.series?.[r[17]] ?? '') : '' };
  };
  const OUT = '순위 밖 (그 해 대출 30건 미만 또는 1,000위 밖)';
  // 연도별 대출순의 전년 대비 순위 변동. b.yrk 그 해 순위(0 이면 순위 없는 행), b.yp 전년 순위(0 이면 전년 순위 밖)
  // 변동은 목록 위치(#)가 아니라 그 해 전체 순위 기준이고, 두 해의 순위는 아래 점 그래프(yearDots)에 있다. 여기에 또 적으면 줄이 넘쳐 카드가 길어진다
  // hy: 순위 이력이 있는 연도들. 전년이 그 안에 없으면(자료의 첫 해) 적지 않는다
  function yearChange(b, year, hy) {
    if (!b.yrk || !hy.includes(year - 1)) return '';
    if (!b.yp) return `${DOT}<span class="chg new" title="${year - 1}년에는 ${OUT}">새로 진입</span>`;
    const d = b.yp - b.yrk, tip = `${year - 1}년 ${b.yp}위 → ${year}년 ${b.yrk}위`;
    return `${DOT}<span class="chg ${d > 0 ? 'up' : d < 0 ? 'down' : 'same'}" title="${tip}">${d > 0 ? `▲${d}` : d < 0 ? `▼${-d}` : '–'}</span>`;
  }
  // 연도 보기의 점 그래프: 나이 막대와 같은 자리·같은 높이에 이 책(다른 판 포함)의 해마다 순위를 찍는다 — 연도를 골라도 카드 크기가 그대로이게(PLAN 17).
  // b.yh 는 hy 와 같은 순서의 순위 배열(0 = 그 해 순위 밖 → 숫자 없는 작은 점). 점 위 숫자가 순위, 주황이 보고 있는 해, 이어진 해끼리는 가는 선
  // 좁은 카드에서 세 자리 순위가 서로 붙지 않게 10개 연도까지만: 더 많으면 최근 10년, 보고 있는 해가 그보다 옛날이면 그 해부터 10년
  const YR_MAX = 10;
  // 순위 → 점 높이(1위 1, 1000위 0). 로그보다 덜 눌러서 앞 순위의 오르내림과 100위 밖의 차이가 함께 보인다
  const yrH = (r) => (1 - (r / 1000) ** 0.2) / (1 - 0.001 ** 0.2);
  function yearDots(b, year, hy, href) {
    const from = Math.max(0, Math.min(hy.length - YR_MAX, hy.indexOf(year)));
    const cols = hy.map((y, k) => ({ y, r: b.yh[k] || 0, on: y === year })).slice(from, from + YR_MAX);
    const label = cols.map(({ y, r }) => `${y}년 ${r ? `${r}위` : '순위 밖'}`).join(', ');
    const line = cols.map(({ r }, k) => (r ? `${k && cols[k - 1].r ? 'L' : 'M'}${k + 0.5} ${(1 - yrH(r)).toFixed(2)}` : '')).join('');
    return `<a class="prof yrs" href="${href}" tabindex="-1"><div class="dots" role="img" aria-label="연도별 순위: ${label}"><svg viewBox="0 0 ${cols.length} 1" preserveAspectRatio="none"><path d="${line}"/></svg>${cols.map(({ y, r, on }) =>
      `<i class="${on ? 'on' : ''}${r ? '' : ' out'}" style="--h:${r ? yrH(r).toFixed(2) : 0}" title="${y}년 ${r ? `${r}위` : OUT}">${r ? `<b${r >= 1000 ? ' class="w4"' : ''}>${r}</b>` : ''}</i>`).join('')
    }</div><div class="axis" aria-hidden="true">${cols.map(({ y, on }) => `<span${on ? ' class="on"' : ''}>${String(y).slice(2)}${on ? '년' : ''}</span>`).join('')}</div></a>`;
  }
  // 도서관당 대출 줄: b.plr 100곳당 연 대출, b.plb 소장 건수, b.pll 창의 대출 합, b.ply 연수(창 안에서 이 책이 있던 해 수),
  // b.plk 대출순(같은 창), b.plo 순위, b.pln 판 수(2 이상이면 소장 건수 = 판마다 가진 도서관 수의 합 → "(판 n개 합)"), b.plx 희귀 도서(소장 하한 아래, PLAN 11-10).
  // 필터·토글로 목록 위치(#)가 순위와 달라지면 "전체 N위"를 함께 적는다. 계산 근거·대출순은 툴팁으로
  function perlibLine(b, pos, ageLabel, plYears, pct) {
    const ys = plYears.slice(-Math.max(1, b.ply || plYears.length));
    const span = ys.length > 1 ? `${ys[0]}~${ys[ys.length - 1]}년` : `${ys[0] ?? ''}년`;
    const rate = Number(b.plr).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const eds = b.pln > 1 ? `(판 ${b.pln}개 합)` : '';
    const tip = `${span} ${ageLabel} 대출 ${Number(b.pll).toLocaleString()}건(대출순 ${Number(b.plk).toLocaleString()}위) ÷ (소장 도서관 ${Number(b.plb).toLocaleString()}곳${eds} × ${ys.length}년) × 100 · 연령 적합도 ${pct}%`;
    return `#${pos}${DOT}<span title="${esc(tip)}">100곳당 연 <b>${rate}회</b></span>${b.plo !== pos ? `${DOT}<span>전체 ${b.plo}위</span>` : ''}${DOT}<span>소장 ${Number(b.plb).toLocaleString()}곳${b.plx ? '\u00a0<span title="소장 150곳 미만 희귀 도서: 3년 모두 대출이 잡힌 책만 실었습니다">(희귀)</span>' : ''}</span>`;
  }
  // 연령 적합도순은 정렬 기준인 수치를 굵게 표시한다. 첫 화면(BookCard.astro)과 같은 설명을 연다.
  function fitWord(pct, ageLabel, numeric = false) {
    const text = numeric ? `연령 적합도 ${pct}%` : window.AgeShelfBiblio.fitLabel(ageLabel, pct);
    const aria = numeric ? `${text} 설명 보기` : `${text}, 연령 적합도 설명 보기`;
    return `<button type="button" class="fit-help" data-fit-pct="${pct}" aria-haspopup="dialog" aria-controls="fitDialog" aria-label="${esc(aria)}">${numeric ? `연령 적합도 <b>${pct}%</b>` : esc(text)}</button>`;
  }
  const loansWord = (n, ageLabel) => `<span title="${esc(ageLabel)} 대출 ${Number(n).toLocaleString()}건">${Number(n).toLocaleString()}번 빌림</span>`;
  // 카드 배지: 최대 3개 = 형태 1 + 주제 2 (고른 주제가 먼저). 나이 구간 배지는 2026-12-16 사용자 결정으로 없앰.
  // 태그는 누르면 필터가 걸리고, 걸린 태그를 다시 누르면 풀린다. tags=false 면 누를 수 없는 표시용(검색 페이지). 배지가 하나도 없으면 빈 문자열
  window.AgeShelfBadges = function (form, pic, topicIdx, topics, active = {}, tags = true) {
    const on = (f, v) => !!(active[f] && active[f].has(String(v)));
    const tag = (f, v, text, cls) => tags
      ? `<button type="button" class="badge tag${cls}${on(f, v) ? ' on' : ''}" data-f="${f}" data-v="${esc(v)}" aria-pressed="${on(f, v)}" title="${on(f, v) ? '필터 해제' : '이 조건으로 거르기'}">${esc(text)}</button>`
      : `<span class="badge tag${cls}">${esc(text)}</span>`;
    const out = [];
    if (form && form !== '기타') out.push(tag('form', form, form, ''));
    else if (pic) out.push('<span class="badge pic">그림책</span>');
    const tp = topicIdx.filter((c) => topics[c]);
    tp.sort((x, y) => on('topic', y) - on('topic', x));
    tp.slice(0, 2).forEach((c) => out.push(tag('topic', c, topics[c], ' topic')));
    return out.length ? `<div class="badges">${out.join('')}</div>` : '';
  };
  // 카드 제목·저자 줄: 책 상세와 같은 규칙(src/lib/biblio.js — 서버 카드 BookCard.astro 와 같은 마크업)
  // 제목은 앞 괄호 관제를 풀고 ':' 뒤 부제를 작은 한 줄로, 저자는 "이름 역할" 꼴로 정리, 출판사는 상세처럼 정리한 이름(pn), 연도는 온전한 네 자리만. 빈 칸은 · 없이 뺀다
  window.AgeShelfTitle = function (raw) {
    const { main, sub } = window.AgeShelfBiblio.splitTitle(raw);
    return `<div class="title">${esc(main)}</div>${sub ? `<div class="tsub">${esc(sub)}</div>` : ''}`;
  };
  window.AgeShelfByline = function (authors, pub, year) {
    const by = [/정보 없음/.test(pub) ? '' : pub, window.AgeShelfBiblio.pubYear(year)].filter(Boolean).join('\u00a0·\u00a0');   // "출판사 · 연도"는 한 덩어리로 — 연도만 다음 줄에 떨어지지 않게
    return [window.AgeShelfBiblio.credits(authors), by].filter(Boolean).map(esc).join(DOT);
  };
  // 위치만 바뀌면 적합도 버튼과 그 초점은 유지한다. 도서관당 대출은 위치에 따라 전체 순위 표시도 달라진다.
  window.AgeShelfUpdateRank = function (card, b, { rank, sortBy, ageLabel, plYears }) {
    const link = card.querySelector('.rank > a');
    if (sortBy === 'perlib' && b.plb) link.innerHTML = perlibLine(b, rank, ageLabel, plYears, window.AgeShelfBiblio.fitPercent(b.ce));
    else link.firstChild.data = link.firstChild.data.replace(/^#\d+/, '#' + rank);
  };
  window.AgeShelfCard = function (b, opts) {
    const { rank, age, ageLabel, profAges, base = '', topics = [], sortBy = 'fit', more = null, year = 0, histYears = [], plYears = [], active = {} } = opts;
    const prof = window.AgeShelfProf(b.prof);
    const max = Math.max(...prof, 1);
    const bars = profAges.map((a, k) => `<i class="${a === age ? 'on' : ''}" style="height:${Math.max(6, Math.round(100 * (prof[k] || 0) / max))}%" title="${a}세 ${prof[k] || 0}%"></i>`).join('');
    const axis = profAges.map((a) => `<span>${a}</span>`).join('');
    const pct = window.AgeShelfBiblio.fitPercent(b.ce);
    const tp = Array.isArray(b.tp) ? b.tp : topics.map((_, i) => i).filter((i) => ((b.tpb || 0) >> i) & 1);
    const href = window.AgeShelfBookUrl?.(b.i) ?? `${base}/b/?isbn=${esc(b.i)}`;
    const detail = text => `<a href="${href}" tabindex="-1">${text}</a>`;   // 적합도 버튼과 책 링크를 분리한다.
    const line = year   // 연도별 대출순: 그 해 대출 건수와 전년 대비 순위 변동 (어느 해인지는 위의 기간 칩과 목록 위 줄에 있어 줄마다 되풀이하지 않는다)
      ? detail(`#${rank}${DOT}<span title="${year}년 ${esc(ageLabel)} 대출 ${Number(b.yl).toLocaleString()}건"><b>${Number(b.yl).toLocaleString()}번</b> 빌림</span>${yearChange(b, year, histYears)}${Number(b.yr) === year ? `${DOT}<span class="newbook" title="${year}년에 나온 책이라 그 해 대출이 일부만 잡혔습니다">신간</span>` : ''}`)
      : sortBy === 'perlib' && b.plb   // 도서관당 대출: 소장 도서관 100곳당 연 대출
      ? detail(perlibLine(b, rank, ageLabel, plYears, pct))
      : sortBy === 'popular'   // 인기순(전체 기간): 대출 건수를 굵게
      ? detail(`#${rank}${DOT}<b>${loansWord(b.ln, ageLabel)}</b>`) + DOT + fitWord(pct, ageLabel)
      : detail(`#${rank}`) + DOT + fitWord(pct, ageLabel, sortBy === 'cent') + DOT + detail(loansWord(b.ln, ageLabel));
    return `<div class="card${b.rd ? ' isread' : ''}" data-isbn="${esc(b.i)}">
      <a class="cv" href="${href}" tabindex="-1" aria-hidden="true">${window.AgeShelfCovers.image(b.i, b.t, b.au, b.cv)}</a>${window.AgeShelfCvActs(b.i, b.t, b.au, b.cv, age, b.rd)}
      <div class="cbody"><a href="${href}">${window.AgeShelfTitle(b.t)}<div class="meta">${window.AgeShelfByline(b.au, b.pn || b.pu, b.yr)}</div></a><div class="rank">${line}</div>
      ${window.AgeShelfBadges(b.fm, b.pic, tp, topics, active)}
      ${year && b.yh ? yearDots(b, year, histYears, href)
        : `<a class="prof" href="${href}" tabindex="-1" aria-hidden="true"><div class="bars">${bars}</div><div class="axis">${axis}</div></a>`}</div>${groupLinks(b, more)}</div>`;
  };
  // 큰 썸네일과 원래 이미지가 모두 실패한 경우에만 대체 표지를 그린다.
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t?.tagName !== 'IMG' || !t.hasAttribute('data-book')) return;
    const { small, book, name, author } = t.dataset;
    if (small && t.getAttribute('src') !== small) t.src = small;
    else t.outerHTML = window.AgeShelfCovers.jacket(book, name, author);
  }, true);
  // 카드 맨 아래 줄: '작가당 1권'·'시리즈당 1권'으로 숨긴 책이 있으면 "같은 작가 책 +N권" (누르면 그 작가·시리즈만 보기),
  // 오른쪽 끝에 작은 링크 [도서관 ↗][알라딘 ↗] (예전 표지 아래 버튼)
  function groupLinks(b, more) {
    const out = [];
    if (more && more.a > 0 && b.an) out.push(`<button type="button" class="grp-more" data-g="au" data-v="${esc(b.an)}" title="${esc(b.an)}의 책만 보기">같은 작가 책 +${more.a}권</button>`);
    if (more && more.s > 0 && b.sn) out.push(`<button type="button" class="grp-more" data-g="ser" data-v="${esc(b.sn)}" title="“${esc(b.sn)}” 시리즈만 보기">같은 시리즈 +${more.s}권</button>`);
    const original = b.seq ? 'https://data4library.kr/bookV?seq=' + b.seq : '';
    const detail = window.AgeShelfBiblio.naruLink?.(b.i, b.t, original) ?? original;
    return `<div class="grp">${out.length ? `<span class="grps">${out.join('')}</span>` : ''}${window.AgeShelfActs(b.i, b.t, undefined, true, detail)}</div>`;
  }
  // 선택한 도서관 (localStorage). {code, name, region}
  const LIB_KEY = 'ageshelf.lib';
  const LIB_ONLY_KEY = 'ageshelf.libOnly';  // 저장한 곳이 있어도 직접 켜기 전에는 전체에서 찾는다.
  // 지역 코드와 주소의 첫 시도명이 다를 수 있다. 별칭은 검색어 전체가 일치할 때만 추가한다.
  const REGION_ALIASES = {
    11: ['서울특별시', '서울시'], 21: ['부산광역시', '부산시'], 22: ['대구광역시', '대구시'],
    23: ['인천광역시', '인천시'], 24: ['광주광역시', '광주시'], 25: ['대전광역시', '대전시'],
    26: ['울산광역시', '울산시'], 29: ['세종특별자치시', '세종시'], 31: ['경기도'],
    32: ['강원특별자치도', '강원도'], 33: ['충청북도', '충북도'], 34: ['충청남도', '충남도'],
    35: ['전북특별자치도', '전라북도', '전북도'], 36: ['전라남도', '전남도'],
    37: ['경상북도', '경북도'], 38: ['경상남도', '경남도'], 39: ['제주특별자치도', '제주도'],
  };
  const ADDRESS_ALIASES = new Map(Object.values(REGION_ALIASES).map(names => [names[0], names]));
  // 공개 목록에는 '-'나 프로토콜을 생략한 도메인이 섞여 있다. 상대 경로로는 열지 않는다.
  function libraryUrl(value) {
    const s = typeof value === 'string' ? value.trim() : '';
    if (!s || /[\s\\]/.test(s)) return '';
    const absolute = /^https?:\/\//i.test(s);
    const host = s.replace(/^https?:\/\//i, '').split(/[/?#]/, 1)[0].replace(/:\d+$/, '');
    const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
    if (!domain.test(host) && !(absolute && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host))) return '';
    const href = absolute ? s : 'http://' + s;
    try { new URL(href); return href; } catch { return ''; }
  }
  // 제목 속 $&나 {q}는 다시 해석하지 않고 템플릿에 있는 자리표시자만 한 번에 채운다.
  function libraryQuery(template, isbn, title) {
    return template.replace(/\{[qt]\}/g, key => key === '{q}' ? isbn : title);
  }
  const version = window.__dataVersion || '';
  const retryData = new Set();
  const jsonData = async (base, file) => {
    const r = await fetch(`${base}/data/${file}.json?v=${version}`, { cache: retryData.delete(file) ? 'reload' : 'default' });
    if (!r.ok) throw new Error(file + ': ' + r.status);
    return r.json();
  };
  let heldIds, holdings, catalogAttempt = 0;
  let copyRequest = 0, copyLibCode;
  function clearCopyNotice() {
    // 새 검색이나 다른 알림 뒤에 이전 클립보드 응답이 도착할 수 있다.
    ++copyRequest;
    const el = document.getElementById?.('copyToast');
    if (el) el.hidden = true;
  }
  window.AgeShelfLib = {
    get() {
      try {
        const lib = JSON.parse(localStorage.getItem(LIB_KEY) || 'null');
        return typeof lib?.code === 'string' && lib.code.trim() ? lib : null;
      } catch { return null; }
    },
    set(v) {
      clearCopyNotice();
      try { v ? localStorage.setItem(LIB_KEY, JSON.stringify(v)) : localStorage.removeItem(LIB_KEY); } catch (e) {}
      if (!v) this.setOnly(false);
      window.AgeShelfSyncActs?.();
      if (v) this.directory().then(() => window.AgeShelfSyncActs?.()).catch(() => {});
    },
    only() { try { return !!this.get() && localStorage.getItem(LIB_ONLY_KEY) === '1'; } catch { return false; } },
    setOnly(on) {
      try { on && this.get() ? localStorage.setItem(LIB_ONLY_KEY, '1') : localStorage.removeItem(LIB_ONLY_KEY); } catch {}
    },
    // 다른 탭에서 바뀌거나 페이지가 뒤로 가기 캐시에서 복원되면 저장값을 다시 읽는다.
    watch(sync) {
      window.addEventListener('storage', (e) => {
        if (e.key === LIB_KEY || e.key === LIB_ONLY_KEY || e.key === null) sync();
      });
      window.addEventListener('pageshow', (e) => { if (e.persisted) sync(); });
    },
    // 목록 카드의 도서관 링크와 소장 필터가 같은 요청을 쓴다. 도서관을 바꾸면 이전 응답은 쓰지 않는다.
    holdings(base, code) {
      if (!holdings || holdings.code !== code) {
        const entry = holdings = { code };
        entry.ready = this.isbns(base, code).then(isbns => {
          entry.isbns = isbns;
          if (holdings === entry) window.AgeShelfSyncActs();
          return isbns;
        }).catch(error => {
          if (holdings === entry) { holdings = null; retryData.add('libs/' + encodeURIComponent(code)); }
          throw error;
        });
      }
      return holdings.ready;
    },
    async catalog(base) {
      // 브라우저는 실패한 모듈도 같은 주소로 다시 요청하지 않는다.
      const attempt = catalogAttempt;
      try {
        const module = await import(`${base}/js/catalog.js?v=${version}${attempt ? '&retry=' + attempt : ''}`);
        if (!module.expandIds || !module.unpack) throw new Error('소장 색인 모듈 오류');
        return module;
      } catch (error) {
        if (catalogAttempt === attempt) catalogAttempt++;
        throw error;
      }
    },
    async isbns(base, code) {
      const j = await jsonData(base, 'libs/' + encodeURIComponent(code));
      if (Array.isArray(j.isbns)) return new Set(j.isbns);  // 개발 서버의 원본
      const { expandIds, unpack } = await this.catalog(base);
      const shared = heldIds ??= jsonData(base, 'holding-ids').then(expandIds);
      try {
        const ids = unpack(j.bits, await shared);
        if (ids.length !== j.n) throw new Error('소장 권수 불일치');
        return new Set(ids);
      } catch (error) {
        // JSON을 읽었어도 실제 소장 파일과 맞지 않으면 공용 색인까지 다시 받는다.
        if (heldIds === shared) { heldIds = null; retryData.add('holding-ids'); }
        throw error;
      }
    },
    async codes(base, value) {
      if (Array.isArray(value)) return value;
      const [{ unpack }, codes] = await Promise.all([this.catalog(base), jsonData(base, 'holding-codes')]);
      return unpack(value, codes);
    },
    async directory(base = window.__base || '') {
      if (window.__libsDir) return window.__libsDir;
      const r = await fetch(`${base}/data/libs.json?v=${window.__dataVersion || ''}`); const j = await r.json();
      const f = j.fields; window.__libsDir = { regions: j.regions, libs: j.libs.map((row) => Object.fromEntries(f.map((k, i) => [k, row[i]]))) };
      return window.__libsDir;
    },
    // 공개된 이름·주소·시도명에서만 찾는다. 상세 화면에서 가까운 순을 유지하려고 순서를 바꾸지 않는다.
    filterLibraries(libs, query, regionNames) {
      const words = query.trim().toLowerCase().split(/\s+/);
      if (!words[0]) return libs;
      return libs.filter(lib => {
        const key = [lib.name, lib.addr, regionNames[lib.region]].map(s => (s || '').toLowerCase().replace(/\s+/g, '')).join(' ');
        const aliases = REGION_ALIASES[lib.region];
        const address = ADDRESS_ALIASES.get((lib.addr || '').trim().split(/\s+/, 1)[0]);
        return words.every(word => key.includes(word) || aliases?.includes(word) || address?.includes(word));
      });
    },
    dist(lat1, lon1, lat2, lon2) {   // km
      const R = 6371, dLat = (lat2 - lat1) * Math.PI / 180, dLon = (lon2 - lon1) * Math.PI / 180;
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(a));
    },
    // 도서관 검색창에 넣을 제목: "(시리즈) 제목 :부제 =Parallel" → "제목"
    shortTitle(title) {
      const full = String(title || '').trim();
      const m = full.match(/^[(\[][^)\]]*[)\]]\s*(.+)$/);
      return (m ? m[1] : full).replace(/\s*[:=;(\[].*$/, '').trim() || full;
    },
    // 도서관별 링크: search 템플릿({q}=ISBN, {t}=제목) → 검색 결과, 자리표시자 없는 검색 페이지 → 제목 복사 후 열기, 없으면 홈페이지
    link(l, isbn, title) {
      const s = typeof l.search === 'string' ? l.search.trim() : '';
      if (s.startsWith('POST ')) {
        // "POST <인코딩> <action> <k=v&k={t}…>" — 검색어를 URL 로 받지 않는 도서관: 누르면 폼을 만들어 새 탭으로 제출
        const href = libraryUrl(s.split(' ')[2]);
        if (href) return { href, direct: true, post: s };
      } else {
        const href = libraryUrl(s);
        if (href && (s.includes('{q}') || s.includes('{t}'))) {
          return { href: libraryQuery(href, encodeURIComponent(isbn), encodeURIComponent(this.shortTitle(title))), direct: true };
        }
        if (href) return { href, direct: false };
      }
      return { href: libraryUrl(l.home), direct: false };
    },
    submitPost(tpl, isbn, title) {
      const [, enc, raw, qs] = tpl.split(' ');
      const action = libraryUrl(raw); if (!action) return;
      const t = this.shortTitle(title);
      const f = document.createElement('form');
      f.method = 'POST'; f.action = action; f.target = '_blank'; f.acceptCharset = enc || 'utf-8'; f.style.display = 'none';
      for (const [k, v] of new URLSearchParams(qs || '')) {
        const i = document.createElement('input'); i.type = 'hidden'; i.name = k;
        i.value = libraryQuery(v, isbn, t); f.appendChild(i);
      }
      document.body.appendChild(f); f.submit(); f.remove();
    },
    clearCopyNotice,
    async copyTitle(title, isbn) {
      clearCopyNotice();
      const request = copyRequest;
      copyLibCode = this.get()?.code;
      const t = this.shortTitle(title);
      let copied = false;
      try {
        const write = t && navigator.clipboard?.writeText?.(t);
        if (typeof write?.then === 'function') { await write; copied = true; }
      } catch { /* 미지원·권한 거부 시 직접 선택할 수 있게 한다. */ }
      if (request !== copyRequest || copyLibCode !== this.get()?.code) return;
      if (copied) window.AgeShelfToast(`“${t}”를 복사했습니다. 도서관 검색창에 붙여 넣으세요.`);
      else window.AgeShelfToast('자동 복사에 실패했습니다. 제목이나 ISBN을 직접 복사해 검색해 주세요.', { title: t, isbn });
    },
    // 선택한 도서관에서 이 책 검색 (클릭 핸들러 안에서 바로 불러야 팝업 차단에 안 걸린다 → 도서관 목록은 미리 받아 둔다)
    search(isbn, title) {
      const lib = this.get(); if (!lib) return;
      const l = window.__libsDir?.libs.find((x) => x.code === lib.code);
      if (!l) { this.directory().catch(() => {}); window.AgeShelfToast('도서관 정보를 불러오는 중입니다. 잠시 후 다시 눌러 주세요.'); return; }
      const k = this.link(l, isbn, title);
      if (k.direct) clearCopyNotice();
      if (k.post) { this.submitPost(k.post, isbn, title); return; }
      if (!k.href) {
        window.AgeShelfToast(`${lib.name}은(는) 온라인 검색 주소가 없습니다. 제목이나 ISBN으로 문의해 주세요.`, { title: this.shortTitle(title), isbn });
        return;
      }
      if (!k.direct) this.copyTitle(title, isbn);
      const w = window.open(k.href, '_blank'); if (w) w.opener = null;
    },
  };
  window.AgeShelfLib.watch(() => {
    if (copyLibCode !== window.AgeShelfLib.get()?.code) clearCopyNotice();
  });
  window.AgeShelfToast = function (msg, manual) {
    ++copyRequest;
    copyLibCode = window.AgeShelfLib.get()?.code;
    let el = document.getElementById('copyToast');
    if (!el) { el = document.createElement('div'); el.id = 'copyToast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    clearTimeout(el._t);
    el.hidden = false;
    if (manual) {
      // 새 탭에서 돌아온 뒤에도 수동 복사 정보는 닫을 때까지 남겨 둔다.
      el.innerHTML = `<span>${esc(msg)}<br>제목 <b>${esc(manual.title)}</b><br>ISBN <b>${esc(manual.isbn)}</b></span><button type="button">닫기</button>`;
      el.querySelector('button').onclick = clearCopyNotice;
    } else {
      el.textContent = msg;
      el._t = setTimeout(() => { el.hidden = true; }, 3500);
    }
  };

  // 도서관을 고르지 않았거나 선택한 곳의 소장 기록이 없으면 정보나루를 표시한다.
  // 상세는 책 데이터에서, 목록(첫 화면 포함)은 도서관 소장 목록에서 확인된 책만 링크한다.
  const LIB_OFF = '나이별 목록의 필터에서 도서관을 고르면 켜집니다';
  function libBtnState(held, isbn) {
    const lib = window.AgeShelfLib.get();
    if (!lib) return { on: false, tip: LIB_OFF };
    if (held === undefined && holdings?.code === lib.code) held = holdings.isbns?.has(isbn);
    if (!held) return { on: false, tip: `${lib.name} 소장 정보 없음 (도서관정보나루 기준)` };
    const l = window.__libsDir?.libs.find((x) => x.code === lib.code);
    const link = l && window.AgeShelfLib.link(l, isbn, '');
    if (!link?.href) return { on: false, tip: `${lib.name} 온라인 검색 주소 없음` };
    return { on: true, code: lib.code, tip: link.direct ? `${lib.name}에서 이 책 검색` : `${lib.name} 검색 페이지를 열고 제목을 복사합니다` };
  }
  function paintLibBtn(el, st) {
    const naru = el.parentElement.querySelector('[data-act="naru"]');
    if (naru) naru.hidden = st.on;
    el.hidden = !st.on && (!!naru || !window.AgeShelfLib.get());
    el.dataset.libCode = st.code || '';
    el.setAttribute('aria-disabled', st.on ? 'false' : 'true'); el.title = st.tip; el.textContent = st.on ? '도서관 ↗' : '도서관';
  }
  // inline: 목록 카드 맨 아래 줄 오른쪽에 붙는 작은 링크 꼴(<span class="acts links">). 상세 페이지는 표지 아래 버튼 꼴(<div class="acts">)
  window.AgeShelfActs = function (isbn, title, held, inline, detail) {
    const st = libBtnState(held, isbn);
    const tag = inline ? 'span' : 'div';
    return `<${tag} class="acts${inline ? ' links' : ''}"><button type="button" class="act" data-act="lib" data-lib-code="${esc(st.code)}" data-isbn="${esc(isbn)}" data-title="${esc(title)}"${held === undefined ? '' : ` data-held="${held ? 1 : 0}"`}${st.on || (!detail && window.AgeShelfLib.get()) ? '' : ' hidden'} aria-disabled="${st.on ? 'false' : 'true'}" title="${esc(st.tip)}">${st.on ? '도서관 ↗' : '도서관'}</button>`
      + (detail ? `<a class="act" data-act="naru" href="${esc(detail)}" target="_blank" rel="noopener" title="도서관 정보나루에서 책 정보 보기"${st.on ? ' hidden' : ''}>정보나루 ↗</a>` : '')
      + `<a class="act" href="https://www.aladin.co.kr/shop/wproduct.aspx?ISBN=${encodeURIComponent(isbn)}" target="_blank" rel="noopener" title="알라딘에서 책 정보 보기">알라딘 ↗</a></${tag}>`;
  };
  // 도서관 선택이 바뀌었거나 서버에서 그린 카드: 버튼 상태를 다시 칠한다
  window.AgeShelfSyncActs = function (root = document) {
    root.querySelectorAll('.act[data-act="lib"]').forEach((el) => {
      const held = el.dataset.held;
      paintLibBtn(el, libBtnState(held === undefined ? undefined : held === '1', el.dataset.isbn));
    });
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest?.('.act[data-act="lib"]'); if (!el) return;
    e.preventDefault();
    if (el.getAttribute('aria-disabled') !== 'true' && el.dataset.libCode === window.AgeShelfLib.get()?.code) {
      window.AgeShelfLib.search(el.dataset.isbn, el.dataset.title);
    }
  });
  document.addEventListener('DOMContentLoaded', () => {
    window.AgeShelfSyncActs();
    if (window.AgeShelfLib.get()) window.AgeShelfLib.directory().then(() => window.AgeShelfSyncActs()).catch(() => {});
  });
  // ── 읽은 책 (PLAN 12): 브라우저(localStorage)에만 남는 기록. 별점(1~5)을 줘야 읽은 책이 된다 — 별점 없는 읽은 책은 없다.
  // 저장 꼴 { v:1, books: { isbn: { r 별점, at 읽은 때(ms), updatedAt 마지막 수정(ms, 옛 기록은 없음), t 제목 원문, by 저자 표기, cv 표지 주소, age 담을 때 보던 나이, memo 한 줄 메모 } } }
  // 바뀌면 document 에 'ageshelf:read' 이벤트(머리글 권수·목록 위 한 줄·내 책이 듣는다). 다른 탭에서 바뀐 것도 storage 이벤트로 따라간다
  const READ_KEY = 'ageshelf.read';
  const READ_DIRTY = 'ageshelf.sync.dirty';
  const DAMAGED = '이 기기의 읽은 책 기록이 손상됐어요. 내 책에서 원본을 내려받고 백업 파일로 복구해 주세요.';
  const SAVE_ERROR = '읽은 책을 저장하지 못했어요. 브라우저 저장 공간과 권한을 확인하고 다시 시도해 주세요.';
  const CHANGED = '이 책의 기록이 바뀌어 작업을 취소했어요. 최신 기록을 확인해 주세요.';
  const STAR_WORDS = ['', '별로였어요', '그저 그랬어요', '괜찮았어요', '좋아했어요', '또 읽어 달래요'];
  const STAR_PATH = 'M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.2 6-5.5-3-5.5 3 1.2-6-4.5-4.2 6.1-.8z';
  let readCache = null, savedRaw;
  function storedRead() {
    let raw;
    try { raw = localStorage.getItem(READ_KEY); }
    catch { return { issue: 'blocked' }; }
    if (raw == null) {
      // 정상 삭제도 {books:{}}를 남긴다. 변경 목록만 남았다면 빈 서재로 추측하지 않는다.
      let pending;
      try { pending = localStorage.getItem(READ_DIRTY); }
      catch { return { issue: 'blocked' }; }
      if (!pending || pending === '{}') return { books: {} };
      return { issue: 'corrupt', raw: null };
    }
    if (readCache && raw === savedRaw) return { books: readCache };
    try {
      const books = JSON.parse(raw)?.books;
      if (books && typeof books === 'object' && !Array.isArray(books) &&
          Object.values(books).every(book => okStar(book?.r))) return { books };
    } catch {}
    return { issue: 'corrupt', raw };
  }
  function readBooks() {
    if (window.AgeShelfAuth?.state.ownerConflict) return {};
    readCache ??= storedRead().books;
    return readCache || {};
  }
  // changed: 이 기기에서 바뀐 책 ISBN 목록 → 이벤트 detail.changed 로 알려 로그인 동기화(src/lib/sync.ts, PLAN 13)가 계정에 올린다.
  // 계정에서 받아 덮어쓸 때(mirror)는 changed 없이 알려 다시 올리지 않는다
  function readSave(changed, next, recovery) {
    if (window.AgeShelfAuth?.state.ownerConflict) return false;
    const stored = storedRead();
    if (recovery ? stored.issue !== 'corrupt' || stored.raw !== recovery.raw : stored.issue) return false;
    try {
      // 손상된 사본에서 보류된 ISBN은 삭제의 증거가 아니다. 확인한 복구에서만 보류를 해제한다.
      if (recovery?.pending) localStorage.setItem(READ_DIRTY, '{}');
      if (next === null) localStorage.removeItem(READ_KEY); // 로그아웃은 저장 공간이 부족해도 사본을 지운다.
      else {
        const raw = JSON.stringify({ v: 1, books: next });
        localStorage.setItem(READ_KEY, raw);
        savedRaw = raw;
      }
    }
    catch {
      if (recovery?.pending) try { localStorage.setItem(READ_DIRTY, recovery.pending); } catch {}
      return false;
    }
    if (next === null) savedRaw = undefined;
    readCache = next ?? {};
    const toast = document.getElementById?.('readToast');
    if (toast && [SAVE_ERROR, CHANGED, DAMAGED].includes(toast.textContent)) toast.hidden = true;
    document.dispatchEvent(new CustomEvent('ageshelf:read', { detail: changed ? { changed } : {} }));
    return true;
  }
  const retryMirror = () => window.AgeShelfAuth?.retryMirror?.() !== false;
  // 사본 재시도 전 또는 되돌릴 작업 직후의 대상과 비교한다. 계정 응답의 필드 순서는 무관하다.
  const sameRead = (a, b) => a === b || (a && b && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => a[k] === b[k]));
  // true는 반영, false는 저장 실패, null은 다른 기록이 먼저 반영돼 취소.
  function changeRead(isbn, record, expected = readBooks()[isbn] || null) {
    if (storedRead().issue || !retryMirror()) return false;
    const current = readBooks()[isbn] || null;
    if (!sameRead(current, expected)) return null;
    if (record === expected) return true;
    const next = { ...readBooks() };
    if (record) next[isbn] = record; else delete next[isbn];
    return readSave([isbn], next);
  }
  window.addEventListener('storage', (e) => { if (e.key === READ_KEY || e.key === null) { readCache = null; savedRaw = undefined; document.dispatchEvent(new CustomEvent('ageshelf:read')); } });
  document.addEventListener('ageshelf:auth', (e) => {
    if (e.detail?.ownerConflict) { readCache = null; savedRaw = undefined; }
  });
  const okStar = (r) => Number.isInteger(r) && r >= 1 && r <= 5;
  // 날짜로 표시할 수 없는 값과, 형식은 맞지만 기기 시계가 달라 확인이 필요한 값을 구분한다.
  const timestamp = n => Number.isSafeInteger(n) && n > 0 && n <= 8640000000000000;
  const validTime = n => timestamp(n) && n <= Date.now();
  const checkTime = x => !validTime(x.at) || ('updatedAt' in x && (!validTime(x.updatedAt) || x.updatedAt < x.at));
  // 같은 밀리초의 연속 수정은 1ms씩 구분한다. 시계를 뒤로 맞춰 독서일이 미래라면 수정 순서를 추측하지 않는다.
  const editTime = cur => Math.max(Date.now(), timestamp(cur?.updatedAt) && cur.updatedAt < Date.now() + 1000 ? cur.updatedAt + 1 : 0);
  function edited(cur, changes) {
    const next = { ...cur, ...changes };
    if (validTime(cur.at)) next.updatedAt = editTime(cur);
    else delete next.updatedAt;
    return next;
  }
  // null은 이 기기 전용, false는 계정 확인 대기. 모듈이 아직 안 떠도 계정 표식을 무시하지 않는다.
  function importTarget(damaged = false) {
    const auth = window.AgeShelfAuth;
    if (auth?.state.ownerConflict) return false;
    if (!auth?.state.user && auth?.state.phase !== 'checking' &&
        !localStorage.getItem('ageshelf.uid') && !localStorage.getItem('ageshelf.sync.uid')) return null;
    return (damaged ? auth?.recovery?.saveBackup : auth?.saveBackup) || false;
  }
  // v1 파일에는 수정 시각이 없을 수 있다. 독서일이나 파일을 받은 때로 수정 순서를 추측하지 않는다.
  function previewImport(text) {
    const issue = storedRead().issue;
    if (issue === 'blocked' || !retryMirror()) return false;
    const stored = storedRead();
    const damaged = stored.issue === 'corrupt';
    const saveBackup = importTarget(damaged);
    if (saveBackup === false) return false;
    let j;
    try { j = JSON.parse(text); } catch { return null; }
    if (!j?.books || typeof j.books !== 'object' || Array.isArray(j.books) ||
        (j.app != null && j.app !== 'AgeShelf') || (j.kind != null && j.kind !== 'read') || (j.v != null && j.v !== 1)) return null;
    const recovery = damaged ? { raw: stored.raw, pending: localStorage.getItem(READ_DIRTY) } : null;
    const books = damaged ? (saveBackup ? window.AgeShelfAuth.recovery.books : {}) : stored.books;
    if (!books) return false;
    const added = [], conflicts = [], review = [];
    const before = JSON.stringify(books);
    if (!damaged && saveBackup && before !== JSON.stringify(readBooks())) return false;
    let same = 0, skipped = 0;
    for (const [isbn, x] of Object.entries(j.books)) {
      if (!/^[0-9Xx]{10,13}$/.test(isbn) || !x || !okStar(x.r) || !timestamp(x.at) ||
          ('memo' in x && (typeof x.memo !== 'string' || x.memo.length > 200)) ||
          ('updatedAt' in x && !timestamp(x.updatedAt))) { skipped++; continue; }
      const current = books[isbn];
      const file = { r: x.r, at: x.at, t: String(x.t || '').slice(0, 300), by: String(x.by || '').slice(0, 200), cv: /^(?:https?:\/\/|\/AgeShelf\/covers\/[a-f0-9]{2}\/[a-f0-9]{24}\.webp$)/.test(x.cv || '') ? String(x.cv).slice(0, 500) : '' };
      if (x.updatedAt) file.updatedAt = x.updatedAt;
      if (Number.isFinite(Number(x.age)) && Number(x.age) > 0) file.age = Number(x.age);
      if (x.memo) file.memo = x.memo;
      if (checkTime(file)) {
        // 미래 독서일을 가져온 날로 대체하면 첫 로그인에서 계정 기록보다 최신으로 간주될 수 있다.
        const restoreAt = validTime(file.at) ? file.at : validTime(current?.at) ? current.at : null;
        review.push({ isbn, current, file, newer: false, restoreAt });
        continue;
      }
      if (!current) { added.push({ isbn, file }); continue; }
      if (current.at === file.at && current.r === file.r && (current.memo || '') === (file.memo || '')) { same++; continue; }
      const newer = !!file.updatedAt && !!current.updatedAt && !checkTime(current) && file.updatedAt > current.updatedAt;
      conflicts.push({ isbn, current, file, newer });
    }
    if (damaged && !added.length && !conflicts.length && !review.length && !same) return null;
    return { added, conflicts, review, same, skipped, before, saveBackup, recovery, uid: localStorage.getItem('ageshelf.uid') };
  }
  // 미리보기 안내와 실제 저장에 같은 계정·기록 검사를 쓴다.
  function importCurrent(plan) {
    const stored = storedRead();
    if (stored.issue === 'blocked' || importTarget(!!plan.recovery) !== plan.saveBackup ||
        localStorage.getItem('ageshelf.uid') !== plan.uid) return false;
    if (plan.recovery) return stored.issue === 'corrupt' && stored.raw === plan.recovery.raw &&
      localStorage.getItem(READ_DIRTY) === plan.recovery.pending;
    return JSON.stringify(stored.books) === plan.before && JSON.stringify(readBooks()) === plan.before;
  }
  function downloadOriginal(plan) {
    if (!plan?.recovery || !importCurrent(plan)) return false;
    const a = document.createElement('a');
    const { raw, pending } = plan.recovery;
    a.href = URL.createObjectURL(new Blob([raw ?? pending], { type: 'text/plain;charset=utf-8' }));
    a.download = raw === null ? '아이의서재-미전송목록.txt' : '아이의서재-손상원본.txt';
    try { a.click(); }
    finally { setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
    plan.recovery.downloaded = true;
    return true;
  }
  function applyImport(plan, selected, dates = new Map(), confirmed = false) {
    const current = () => importCurrent(plan);
    try {
      if (!plan || !current()) return -1;
    } catch { return -2; }
    const recovery = plan.recovery;
    if (recovery && (!recovery.downloaded || !confirmed)) return -6;
    const next = JSON.parse(plan.before), changed = [];
    for (const { isbn, file } of plan.added) {
      if (checkTime(file)) return -1; // 미리보기 뒤 시계가 바뀌면 자동 추가도 다시 확인한다.
      next[isbn] = file;
      changed.push(isbn);
    }
    for (const { isbn, current, file, newer } of plan.conflicts) {
      if (!selected.has(isbn)) continue;
      if (checkTime(file)) return -1;
      // 별점·메모·독서일만 반영한다. 메모 삭제도 계정의 병합 저장에 전달되도록 빈 문자열을 쓴다.
      next[isbn] = { ...current, r: file.r, at: file.at, memo: file.memo || '', updatedAt: newer ? file.updatedAt : editTime(current) };
      changed.push(isbn);
    }
    for (const { isbn, current, file, restoreAt } of plan.review) {
      if (!selected.has(isbn)) continue;
      const at = restoreAt ?? dates.get(isbn);
      if (!validTime(at)) return -5;
      // 새 책도 나중에 계정과 합칠 수 있어 빈 메모를 명시한다.
      const restored = { ...(current || file), r: file.r, memo: file.memo || '', at };
      delete restored.updatedAt;
      next[isbn] = restored;
      changed.push(isbn);
    }
    if (!changed.length && !(recovery && plan.saveBackup && Object.keys(next).length)) return 0;
    if (plan.saveBackup) {
      const updates = Object.fromEntries(changed.map(k => [k, next[k]]));
      return plan.saveBackup(updates, current).then(saved => {
        if (!saved) return -1;
        // 서버에 이미 썼으므로 changed 없이 사본만 갱신한다. 먼저 도착한 최신 사본은 보존한다.
        try {
          if (current()) {
            if (!readSave(undefined, next, recovery)) return -4;
          } else {
            // 응답 전에 연결이 끊기거나 계정이 바뀌면 메모리와 저장소가 모두 옛 사본일 수도 있다.
            const fresh = recovery && window.AgeShelfAuth.recovery;
            const stored = fresh ? fresh.books : storedRead().books;
            if (!stored || localStorage.getItem('ageshelf.uid') !== plan.uid ||
                (!fresh && JSON.stringify(stored) !== JSON.stringify(readBooks()))) return -4;
            for (const k of changed) {
              const actual = stored[k], expected = next[k];
              if (!actual || actual.r !== expected.r || actual.at !== expected.at ||
                  actual.updatedAt !== expected.updatedAt || (actual.memo || '') !== (expected.memo || '')) return -4;
            }
            if (fresh && (!importCurrent({ ...plan, saveBackup: fresh.saveBackup }) || !readSave(undefined, stored, recovery))) return -4;
          }
          if (recovery) window.AgeShelfAuth.recovered();
        } catch { return -4; }
        return changed.length;
      }, () => -3);
    }
    if (!readSave(changed, next, recovery)) return -2;
    return changed.length;
  }
  window.AgeShelfRead = {
    words: STAR_WORDS,
    all: readBooks,
    stored: storedRead,
    get(isbn) { return readBooks()[isbn] || null; },
    rating(isbn) { return readBooks()[isbn]?.r || 0; },
    count() { return Object.keys(readBooks()).length; },
    saveError(result) { window.AgeShelfReadToast(storedRead().issue === 'corrupt' ? DAMAGED : result === null ? CHANGED : SAVE_ERROR); },
    // 별점 주기: 처음이면 읽은 책에 담고(읽은 때 = 지금), 이미 있으면 별점만 바꾼다
    set(isbn, r, snap = {}) {
      if (!isbn || !okStar(r)) return false;
      const cur = readBooks()[isbn];
      if (cur?.r === r) return changeRead(isbn, cur);
      const at = Date.now();
      return changeRead(isbn, cur ? edited(cur, { r }) : { r, at, updatedAt: at, t: snap.t || '', by: snap.by || '', cv: snap.cv || '', ...(snap.age ? { age: snap.age } : {}) });
    },
    memo(isbn, text) {
      const cur = readBooks()[isbn]; if (!cur) return false;
      const memo = String(text || '').trim().slice(0, 200);
      if ((cur.memo || '') === memo) return changeRead(isbn, cur);
      return changeRead(isbn, edited(cur, { memo }));
    },
    remove(isbn) { return !!readBooks()[isbn] && changeRead(isbn, null); },
    put(isbn, rec) { return !!rec && okStar(rec.r) && changeRead(isbn, rec); },
    undo(isbn, previous, after) {
      const expected = readBooks()[isbn] || null;
      return () => {
        const result = changeRead(isbn, previous, expected);
        if (result) after?.();
        return result;
      };
    },
    // 계정 기록으로 통째로 바꾸기(로그인 동기화 전용). 바뀐 게 없으면 다시 그리지 않는다
    mirror(books) {
      if (storedRead().issue) return false;
      const next = books && typeof books === 'object' ? books : {};
      return JSON.stringify(next) === JSON.stringify(readBooks()) || readSave(undefined, next);
    },
    clearAccount() { return readSave(undefined, null) || readSave(undefined, {}); },
    exportText() {
      if (window.AgeShelfAuth?.state.ownerConflict) return null;
      return JSON.stringify({ app: 'AgeShelf', kind: 'read', v: 1, exported: new Date().toISOString(), books: readBooks() }, null, 1);
    },
    canImport() {
      const issue = storedRead().issue;
      return issue !== 'blocked' && retryMirror() && importTarget(issue === 'corrupt') !== false;
    },
    downloadOriginal,
    importCurrent,
    previewImport, // false면 계정 기록 확인 필요, null이면 잘못된 파일
    applyImport,   // 계정은 비동기. -1 재확인, -2 기기 저장 실패, -3 계정 저장 결과 미확인, -4 계정에만 저장, -5 독서일 확인, -6 원본 저장 확인
  };
  // ── 빌릴 책 (PLAN 14): 도서관에서 빌리려고 담아 둔 책. 읽은 책과 따로 둔다. 별점을 주면(읽은 책이 되면) 빌릴 책에서 빠진다.
  // 저장 꼴 { v:1, books: { isbn: { at 담은 때(ms), t 제목 원문, by 저자 표기, cv 표지 주소, age 담을 때 보던 나이 } } }, 바뀌면 'ageshelf:want' 이벤트
  const WANT_KEY = 'ageshelf.want';
  let wantCache = null;
  function wantBooks() {
    if (wantCache) return wantCache;
    try { const j = JSON.parse(localStorage.getItem(WANT_KEY) || 'null'); wantCache = j && j.books && typeof j.books === 'object' ? j.books : {}; } catch (e) { wantCache = {}; }
    return wantCache;
  }
  function wantSave(changed) {
    try { localStorage.setItem(WANT_KEY, JSON.stringify({ v: 1, books: wantCache })); } catch (e) {}
    document.dispatchEvent(new CustomEvent('ageshelf:want', { detail: changed ? { changed } : {} }));
  }
  window.addEventListener('storage', (e) => { if (e.key === WANT_KEY) { wantCache = null; document.dispatchEvent(new CustomEvent('ageshelf:want')); } });
  window.AgeShelfWant = {
    all: wantBooks,
    has(isbn) { return !!wantBooks()[isbn]; },
    get(isbn) { return wantBooks()[isbn] || null; },
    count() { return Object.keys(wantBooks()).length; },
    add(isbn, snap = {}) { if (!isbn || wantBooks()[isbn]) return; wantCache[isbn] = { at: Date.now(), t: snap.t || '', by: snap.by || '', cv: snap.cv || '', ...(snap.age ? { age: snap.age } : {}) }; wantSave([isbn]); },
    remove(isbn) { if (wantBooks()[isbn]) { delete wantCache[isbn]; wantSave([isbn]); } },
    put(isbn, rec) { if (rec) { wantBooks()[isbn] = rec; wantSave([isbn]); } },   // 되돌리기
    // 계정 기록으로 통째로 바꾸기(로그인 동기화 전용)
    mirror(books) { const next = books && typeof books === 'object' ? books : {}; if (JSON.stringify(next) === JSON.stringify(wantBooks())) return; wantCache = next; wantSave(); },
  };
  // 표지 아래 두 번째 버튼 [담기] (서버 카드 BookCard.astro 와 같은 마크업). 담으면 주황 [담음]
  const wantInner = (on) => (on ? '담음' : '담기');
  const wantTip = (on) => (on ? '누르면 빌릴 책에서 뺍니다' : '빌릴 책에 담기');
  window.AgeShelfWantBtn = function (isbn, title, authors, cv, age) {
    const on = window.AgeShelfWant.has(isbn);
    return `<button type="button" class="rd wt${on ? ' on' : ''}" data-want="${esc(isbn)}" data-t="${esc(title)}" data-by="${esc(window.AgeShelfBiblio.credits(authors))}" data-cv="${esc(cv || '')}" data-age="${esc(age ?? '')}" aria-pressed="${on}" aria-label="빌릴 책에 담기" title="${wantTip(on)}">${wantInner(on)}</button>`;
  };
  // 표지 아래 한 줄: [별점][담기]
  window.AgeShelfCvActs = (isbn, title, authors, cv, age, rd) => `<div class="cvacts">${window.AgeShelfReadBtn(isbn, title, authors, cv, age, rd)}${window.AgeShelfWantBtn(isbn, title, authors, cv, age)}</div>`;
  window.AgeShelfSyncWant = function (root = document) {
    root.querySelectorAll('.wt[data-want]').forEach((el) => {
      const on = window.AgeShelfWant.has(el.dataset.want);
      el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on)); el.title = wantTip(on); el.innerHTML = wantInner(on);
    });
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest?.('.wt[data-want]'); if (!el) return;
    e.preventDefault();
    const W = window.AgeShelfWant, isbn = el.dataset.want, prev = W.get(isbn), name = `<b>${esc(shortT(el.dataset.t))}</b>`;
    if (prev) { W.remove(isbn); window.AgeShelfReadToast(`${name} 빌릴 책에서 뺐어요`, () => W.put(isbn, prev)); }
    else { W.add(isbn, { t: el.dataset.t, by: el.dataset.by, cv: el.dataset.cv, age: Number(el.dataset.age) || 0 }); window.AgeShelfReadToast(`${name} 빌릴 책에 담았어요`, () => W.remove(isbn)); }
  });
  document.addEventListener('ageshelf:want', () => window.AgeShelfSyncWant());
  document.addEventListener('DOMContentLoaded', () => window.AgeShelfSyncWant());
  // 별 5개 버튼 줄. cur 까지 채운다. cls: 줄에 붙일 클래스
  window.AgeShelfStars = function (cur, label = '') {
    return [1, 2, 3, 4, 5].map((k) => `<button type="button" class="star${k <= cur ? ' on' : ''}" data-star="${k}" aria-label="${esc(label)}별 ${k}개 · ${STAR_WORDS[k]}" title="${STAR_WORDS[k]}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${STAR_PATH}"/></svg></button>`).join('');
  };
  // 카드 표지 아래 [별점] 버튼 (서버 카드 BookCard.astro 와 같은 마크업). rd: 이미 읽은 책이면 별점(목록에서 '읽은 책 보기'를 켰을 때)
  function paintReadBtn(el, r) {
    el.classList.toggle('on', r > 0);
    el.textContent = r > 0 ? `★ ${r}` : '별점';
    el.title = r > 0 ? '별점을 바꾸거나 읽은 책에서 뺍니다' : '읽은 책으로 표시하고 별점 주기';
  }
  window.AgeShelfReadBtn = function (isbn, title, authors, cv, age, rd) {
    const r = rd || window.AgeShelfRead.rating(isbn);
    return `<button type="button" class="rd${r > 0 ? ' on' : ''}" data-read="${esc(isbn)}" data-t="${esc(title)}" data-by="${esc(window.AgeShelfBiblio.credits(authors))}" data-cv="${esc(cv || '')}" data-age="${esc(age ?? '')}" title="${r > 0 ? '별점을 바꾸거나 읽은 책에서 뺍니다' : '읽은 책으로 표시하고 별점 주기'}">${r > 0 ? `★ ${r}` : '별점'}</button>`;
  };
  // 서버에서 그린 카드·기록이 바뀐 뒤: 버튼과 카드 흐림을 기록에 맞춘다 (다른 판을 읽어 흐려진 카드는 목록을 다시 그릴 때 맞춰진다)
  window.AgeShelfSyncRead = function (root = document) {
    root.querySelectorAll('.rd[data-read]').forEach((el) => {
      const r = window.AgeShelfRead.rating(el.dataset.read);
      paintReadBtn(el, r); el.closest('.card')?.classList.toggle('isread', r > 0);
    });
  };
  // 별점 덮개: [읽었어요]를 누르면 카드를 어둡게 덮고 별 5개를 띄운다. 별을 눌러야 읽은 책에 담긴다(취소·바깥을 누르면 그대로)
  let rateCard = null;
  function closeRate() {
    if (!rateCard) return;
    rateCard.classList.remove('rating'); rateCard.querySelector(':scope > .rd-ov')?.remove(); rateCard = null;
  }
  function openRate(card, btn) {
    closeRate();
    const cur = window.AgeShelfRead.rating(btn.dataset.read);
    const ov = document.createElement('div');
    ov.className = 'rd-ov'; ov.dataset.isbn = btn.dataset.read;
    ov.innerHTML = `<button type="button" class="rd-x">취소</button>
      <div class="rd-q">아이가 얼마나 좋아했나요?</div>
      <div class="rd-stars" role="group" aria-label="별점">${window.AgeShelfStars(cur)}</div>
      <div class="rd-h">${cur ? '별을 눌러 별점을 바꿀 수 있어요 · <button type="button" class="rd-rm">읽은 책에서 빼기</button>' : '별을 누르면 읽은 책에 담겨요'}</div>`;
    card.appendChild(ov); card.classList.add('rating'); rateCard = card;
    ov.querySelector('.star')?.focus({ preventScroll: true });
  }
  // 아래쪽 알림 띠 + 되돌리기
  window.AgeShelfReadToast = function (html, undo) {
    clearCopyNotice();
    let el = document.getElementById('readToast');
    if (!el) { el = document.createElement('div'); el.id = 'readToast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.innerHTML = `<span>${html}</span>${undo ? '<button type="button">되돌리기</button>' : ''}`;
    el.hidden = false;
    const owner = () => { try { return localStorage.getItem('ageshelf.uid'); } catch { return undefined; } };
    const b = el.querySelector('button'), uid = b && owner();
    if (b) b.onclick = () => {
      const current = owner();
      if (current !== undefined && uid !== current) return window.AgeShelfReadToast('계정이 바뀌어 되돌릴 수 없어요.');
      const result = current !== undefined && undo();
      if (result === null) return window.AgeShelfReadToast(CHANGED);
      if (result === false) {
        clearTimeout(el._t);
        el.querySelector('span').textContent = '되돌리지 못했어요. 저장 공간과 권한을 확인한 뒤 다시 눌러 주세요.';
      } else el.hidden = true;
    };
    clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 6000);
  };
  const shortT = (t) => { const m = window.AgeShelfBiblio.splitTitle(t).main; return m.length > 16 ? m.slice(0, 15) + '…' : m; };
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('.rd[data-read]');
    if (btn) { e.preventDefault(); const card = btn.closest('.card'); if (card) (rateCard === card ? closeRate() : openRate(card, btn)); return; }
    const ov = e.target.closest?.('.rd-ov');
    if (!ov) { closeRate(); return; }
    e.preventDefault();
    const card = ov.closest('.card'), rb = card.querySelector('.rd[data-read]'), isbn = ov.dataset.isbn, R = window.AgeShelfRead;
    if (e.target.closest('.rd-x')) { closeRate(); return; }
    const prev = R.get(isbn) ? { ...R.get(isbn) } : null;
    const W = window.AgeShelfWant, wanted = W.get(isbn);   // 별점을 주면 빌릴 책에서 빠진다(되돌리면 다시 담긴다)
    const hide = !!card.closest('[data-hide-read]');   // 읽은 책을 숨기는 목록 안인가
    const afterUndo = () => {
      if (wanted) W.put(isbn, wanted);
      card.hidden = false; card.classList.remove('rd-out'); window.AgeShelfSyncRead(card);
    };
    const failed = result => {
      if (result === null) { closeRate(); window.AgeShelfSyncRead(card); }
      R.saveError(result);
    };
    if (e.target.closest('.rd-rm')) {
      const removed = R.remove(isbn);
      if (!removed) return failed(removed);
      closeRate(); window.AgeShelfSyncRead(card);
      window.AgeShelfReadToast(`<b>${esc(shortT(rb.dataset.t))}</b> 읽은 책에서 뺐어요`, R.undo(isbn, prev, afterUndo));
      return;
    }
    const st = e.target.closest('.star'); if (!st) return;
    const k = Number(st.dataset.star);
    const saved = R.set(isbn, k, { t: rb.dataset.t, by: rb.dataset.by, cv: rb.dataset.cv, age: Number(rb.dataset.age) || 0 });
    if (!saved) return failed(saved);
    W.remove(isbn);
    closeRate(); window.AgeShelfSyncRead(card);
    if (hide && !prev) {
      card.classList.add('rd-out');
      setTimeout(() => {
        if (!card.classList.contains('rd-out')) return;
        // 맨 아래 한 줄이 비면 브라우저가 먼저 위로 당기므로 숨기기 전 위치를 넘긴다.
        const y = scrollY;
        card.hidden = true;
        card.dispatchEvent(new CustomEvent('ageshelf:readhidden', { bubbles: true, detail: { y } }));
      }, 240);
    }
    window.AgeShelfReadToast(`<b>${esc(shortT(rb.dataset.t))}</b> <i>${'★'.repeat(k)}</i> ${prev ? '별점을 바꿨어요' : '읽은 책에 담았어요'}`, R.undo(isbn, prev, afterUndo));
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRate(); });
  document.addEventListener('DOMContentLoaded', () => window.AgeShelfSyncRead());
  // 순서를 유지하며 묶음당 한 권만: 같은 책 다른 판(w)은 항상, 작가(ai)·시리즈(sk)는 켰을 때만. 번호 -1 은 한 권짜리라 그대로 둔다.
  // 반환 { rows, more }: more 는 대표 카드 isbn → { a, s } (목록 안에서 같은 작가·시리즈인 다른 책 수)
  window.AgeShelfOnePer = function (rows, byAuthor, bySeries) {
    const seenW = new Set();
    rows = rows.filter((b) => b.w < 0 || (!seenW.has(b.w) && seenW.add(b.w)));
    const more = new Map();
    if (!byAuthor && !bySeries) return { rows, more };
    const cntA = new Map(), cntS = new Map();
    for (const b of rows) {
      if (byAuthor && b.ai >= 0) cntA.set(b.ai, (cntA.get(b.ai) || 0) + 1);
      if (bySeries && b.sk >= 0) cntS.set(b.sk, (cntS.get(b.sk) || 0) + 1);
    }
    const seenA = new Set(), seenS = new Set(), out = [];
    for (const b of rows) {
      const a = byAuthor && b.ai >= 0, s = bySeries && b.sk >= 0;
      if ((a && seenA.has(b.ai)) || (s && seenS.has(b.sk))) continue;
      if (a) seenA.add(b.ai);
      if (s) seenS.add(b.sk);
      out.push(b);
      more.set(b.i, { a: a ? cntA.get(b.ai) - 1 : 0, s: s ? cntS.get(b.sk) - 1 : 0 });
    }
    return { rows: out, more };
  };
})();
