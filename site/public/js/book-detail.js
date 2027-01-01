(() => {
    const { profAges, barAges, labels, base, centMin, minLoans, flagTags, showAges, regionNames, topics, coverage } = window.AgeShelfBookOptions;
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const root = document.getElementById('root');
    const isbn = root.dataset.isbn || new URLSearchParams(location.search).get('isbn') || '';

    if (root.dataset.isbn === '0000000000000') return;

    // ── 서지 정리(제목·부제, 저자 표기, 주 연령 구간 첫 나이)는 목록 카드와 같은 규칙: src/lib/biblio.js (Base.astro 가 window.AgeShelfBiblio 로 연다)
    const { splitTitle, credits, pubYear, fitPercent } = window.AgeShelfBiblio;
    // 표지: 작은 썸네일 주소를 큰 표지 주소로 (실패하면 원래 주소로 돌아간다)
    function bigCover(u) {
      u = String(u || '');
      if (/bookthumb-phinf\.pstatic\.net/.test(u)) return u.replace(/([?&])type=[^&]*&?/, '$1').replace(/[?&]$/, '');
      if (/image\.aladin\.co\.kr\/product\//.test(u)) return u.replace(/\/(cover|coversum|cover200)\//, '/cover500/').replace(/^http:/, 'https:');
      if (/shopping-phinf\.pstatic\.net/.test(u) && !/[?&]type=/.test(u)) return u + '?type=w300';
      return u;
    }
    // 나이 표기: 첫 칸(1)은 목록처럼 "0~1세"
    const ageLabel = (a) => labels[String(a)] ?? `${a}세`;
    const spanLabel = (lo, hi) => lo === hi ? ageLabel(lo) : `${lo === 1 && labels['1'] === '0~1세' ? 0 : lo}~${hi}세`;
    const bandLabel = (band) => window.AgeShelfBiblio.bandLabel(band, labels);

    // 태그 최대 5개: 형태 1, 주제 2, 성격 2 (분류는 빼고 출판사는 머리 줄 링크로)
    function tagAgeOf(b) { return Math.min(Math.max(Math.round(Number(b.median ?? b.peak)), showAges[0]), showAges[showAges.length - 1]); }
    function tagChips(b) {
      const tagAge = tagAgeOf(b), out = [];
      if (b.form && b.form !== '기타') out.push(`<a class="badge tag" href="${base}/age/${tagAge}/?form=${encodeURIComponent(b.form)}">${esc(b.form)}</a>`);
      (b.topics || []).filter((t) => topics.includes(t)).slice(0, 2).forEach((t) => out.push(`<a class="badge tag topic" href="${base}/age/${tagAge}/?topic=${topics.indexOf(t)}">${esc(t)}</a>`));
      (b.flags || []).filter((t) => flagTags.includes(t)).slice(0, 2).forEach((t) => out.push(`<a class="badge tag flag" href="${base}/age/${tagAge}/?flag=${flagTags.indexOf(t)}">${esc(t)}</a>`));
      return out.slice(0, 5).join('');
    }

    function bookTags(b) {
      if (!b.tags?.length) return '';
      const link = (t) => `<a href="${base}/search/?tag=${encodeURIComponent(t)}">#${esc(t)}</a>`;
      const more = b.extraTags || [];
      return `<nav class="bd-tags" aria-label="이 책의 태그">
        ${b.tags.map(link).join('')}
        ${more.length ? `<button type="button" id="moreTags" aria-expanded="false" aria-controls="extraTags">태그 ${more.length}개 더 보기</button>
          <div class="extra-tags" id="extraTags" hidden>${more.map(link).join('')}</div>` : ''}
      </nav>`;
    }

    function renderIntro(b) {
      const host = document.getElementById('intro');
      if (!host) return;
      const text = host.querySelector('p');
      const chars = Array.from(b.description);
      if (chars.length <= 200) {
        text.textContent = b.description;
        return;
      }
      const preview = chars.slice(0, 200).join('') + '…';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.setAttribute('aria-controls', text.id);
      function show(expanded) {
        text.textContent = expanded ? b.description : preview;
        toggle.textContent = expanded ? '접기' : '더보기';
        toggle.setAttribute('aria-expanded', String(expanded));
      }
      toggle.addEventListener('click', () => {
        const collapse = toggle.getAttribute('aria-expanded') === 'true';
        show(!collapse);
        if (collapse && toggle.getBoundingClientRect().top < document.querySelector('header').getBoundingClientRect().bottom) {
          toggle.scrollIntoView({ block: 'center' });
        }
      });
      show(false);
      host.append(toggle);
    }

    function render(b) {
      const { main, sub } = splitTitle(b.title);
      if (!root.dataset.isbn) document.title = `${main} | ${window.__siteName}`;
      const cents = b.cents || [], fits = b.fits || [], obs = b.obs || [], prof = b.prof || [], loans = b.loans || [];
      // 그 나이 인기·적합도순 후보인가: export 의 elig 비트(실제 순위가 있는 나이). 예전 조각이면 문턱으로 다시 판정
      const elig = (i) => b.elig != null ? ((b.elig >> i) & 1) === 1 : (obs[i] && (cents[i] ?? 0) >= centMin && loans[i] >= minLoans);
      // 가장 잘 맞는 나이: 비중(막대)이 가장 큰 나이 ~ 적합도가 가장 큰 나이 (같으면 한 칸). 1~13세 전체에서 찾는다
      const argmax = (arr) => arr.reduce((bi, v, i) => (obs[i] && (bi < 0 || v > arr[bi]) ? i : bi), -1);
      window.__bookTitled = true; document.dispatchEvent(new CustomEvent('ageshelf:booktitle'));   // 방문 통계(src/lib/analytics.ts)가 책 이름으로 남게
      const iBar = argmax(prof), iFit = argmax(cents);
      const has = iBar >= 0 && iFit >= 0;
      const lo = has ? Math.min(iBar, iFit) : -1, hi = has ? Math.max(iBar, iFit) : -1;
      const inBest = (i) => has && i >= lo && i <= hi;
      const best = has ? spanLabel(profAges[lo], profAges[hi]) : '';
      const BI = barAges.map((a) => profAges.indexOf(a)).filter((i) => i >= 0);
      const max = Math.max(...BI.map((i) => prof[i] || 0), 1e-9);
      const bars = BI.map((i) => `<i class="${inBest(i) ? 'on' : ''}${obs[i] ? '' : ' miss'}" style="height:${Math.max(3, Math.round(100 * (prof[i] || 0) / max))}%" title="${ageLabel(profAges[i])} · ${obs[i] ? `대출 ${loans[i].toLocaleString()}건 · 적합도 ${fitPercent(cents[i])}%` : '자료 없음'}"></i>`).join('');
      const axis = BI.map((i) => `<span class="${inBest(i) ? 'on' : ''}">${ageLabel(profAges[i])}</span>`).join('');
      const legend = !has ? '' : iBar === iFit
        ? `<span class="sw"></span><span>가장 잘 맞는 나이: 막대도 적합도도 가장 높은 ${ageLabel(profAges[iBar])}</span>`
        : `<span class="sw"></span><span>가장 잘 맞는 나이: ${iBar < iFit ? `막대가 가장 높은 ${ageLabel(profAges[iBar])}부터 적합도가 가장 높은 ${ageLabel(profAges[iFit])}까지` : `적합도가 가장 높은 ${ageLabel(profAges[iFit])}부터 막대가 가장 높은 ${ageLabel(profAges[iBar])}까지`}</span>`;
      const summary = [b.band ? `<span><b>${esc(bandLabel(b.band))}</b> 아이들이 많이 빌립니다.</span>` : '', has ? `<span><b class="fit">${esc(best)}</b> 무렵에 가장 잘 맞습니다.</span>` : ''].filter(Boolean).join(' ');
      // 저자 · 출판사(출판사 필터 링크) · 연도
      const pubName = b.pubn || (b.publisher && !/정보 없음/.test(b.publisher) ? b.publisher : '');
      const by = [esc(credits(b.authors)), [pubName ? (b.pubn ? `<a href="${base}/age/${tagAgeOf(b)}/?pub=${encodeURIComponent(b.pubn)}" title="이 출판사 책 보기">${esc(pubName)}</a>` : esc(pubName)) : '', pubYear(b.year)].filter(Boolean).join('\u00a0·\u00a0')]
        .filter(Boolean).join('\u00a0· ');
      const rows = BI.map((i) => `<tr class="${inBest(i) ? 'on' : ''}"><td>${ageLabel(profAges[i])}</td>`
        + (obs[i] ? `<td>${loans[i].toLocaleString()}</td><td>${fitPercent(cents[i])}%</td>` : '<td class="na">–</td><td class="na">–</td>')
        + (obs[i] && elig(i) ? `<td class="rec">${Number(fits[i]).toFixed(1)}</td>` : '<td class="na">–</td>') + '</tr>').join('');
      const cover = window.AgeShelfCovers.image(b.isbn13, b.title, b.authors, b.cover, { large: bigCover });
      root.innerHTML = `
      <section class="bd-card bd-head">
        <div class="bd-cover">${cover}<small class="jacket-note">대체 표지</small>${window.AgeShelfActs(b.isbn13, b.title, undefined, false, b.detail)}</div>
        <div class="bd-info">
          <h1>${esc(main)}</h1>${sub ? `<div class="st">${esc(sub)}</div>` : ''}
          <div class="by">${by}</div>
        </div>
        <div class="bd-sum">
          ${summary ? `<p>${summary}</p>` : ''}
          <div class="badges">${tagChips(b)}</div>
          <p id="myLibStatus" role="status" hidden></p>
          <button type="button" class="linkbtn" id="myLibSearch" hidden></button>
        </div>
        ${b.description || b.tags?.length ? `<div class="bd-notes">
          ${b.description ? `<section class="bd-intro" id="intro" aria-labelledby="introTitle">
            <div class="bd-intro-title"><h3 id="introTitle">${b.introSource?.kind === 'draft' ? '함께 읽기' : '책 소개'}</h3>
              ${b.introSource ? (b.introSource.url ? `<a href="${esc(b.introSource.url)}" target="_blank" rel="noopener noreferrer">${esc(b.introSource.name)} ↗</a>` : `<span>${esc(b.introSource.name)}</span>`) : b.detail ? `<a href="${esc(b.detail)}" target="_blank" rel="noopener" aria-label="도서관 정보나루에서 책 상세 보기 (새 창)">도서관 정보나루 ↗</a>` : ''}
            </div>
            <p id="introText"></p>
          </section>` : ''}
          ${bookTags(b)}
        </div>` : ''}
      </section>
      <section class="bd-card bd-read" id="readBox"></section>
      <section class="bd-card bd-prof">
        <h3>나이별 대출 비중</h3>
        <div class="bd-bars">${bars}</div><div class="bd-axis">${axis}</div>
        ${legend ? `<p class="bd-legend">${legend}</p>` : ''}
      </section>
      <section id="holdings" class="bd-card bd-hold">
        <div class="bd-hhead"><h3>소장 도서관 <span id="holdCount" class="sub"></span></h3><button class="chip" id="holdNear" type="button" title="내 위치에서 가까운 도서관부터" hidden>가까운 순</button></div>
        <p class="hold-guide" id="holdCoverage">${esc(coverage)}</p>
        <p class="hold-guide" id="holdManual">도서관 홈페이지에서 제목 <b>${esc(window.AgeShelfLib.shortTitle(b.title))}</b> 또는 ISBN <b>${esc(b.isbn13)}</b>로 검색해 현재 소장·대출 가능 여부를 확인해 주세요.</p>
        <input type="search" id="holdQuery" aria-label="소장 도서관명·시군구·도로명 주소" aria-controls="holdList" autocomplete="off" placeholder="소장 도서관명·시군구·도로명 주소" hidden />
        <div id="holdList"><p class="bd-note" style="margin:0">불러오는 중…</p></div>
        <p class="bd-note" id="holdNote" hidden>↗는 이 책의 검색 결과를 엽니다. 그 밖의 링크는 제목을 복사하고 도서관 페이지를 엽니다.</p>
      </section>
      <section class="bd-card bd-nums">
        <details class="bd-num"><summary>나이별 숫자 보기</summary>
          <table><thead><tr><th>나이</th><th>대출</th><th>적합도</th><th>종합 점수</th></tr></thead><tbody>${rows}</tbody></table>
          <p class="bd-note">대출은 실제 건수이고, 막대는 나이마다 회원 수가 다른 것을 보정한 비중이라 가장 높은 나이가 다를 수 있습니다. 종합 점수 –\u2060는 그 나이 인기·적합도순 목록의 후보가 아니라는 뜻입니다.</p>
        </details>
      </section>
      <p class="bd-foot">${b.isbn13 === '0000000000000' ? '서지 확인 중' : 'ISBN ' + esc(b.isbn13)}${b.detail && (!b.description || b.introSource) ? ` · <a href="${esc(b.detail)}" target="_blank" rel="noopener">정보나루 도서 상세 ↗</a>` : ''} · <a href="${base}/about#terms">계산 방식 →</a></p>`;
      renderIntro(b);
      document.getElementById('moreTags')?.addEventListener('click', (event) => {
        const button = event.currentTarget, extra = document.getElementById('extraTags');
        extra.hidden = !extra.hidden;
        button.setAttribute('aria-expanded', String(!extra.hidden));
        button.textContent = extra.hidden ? `태그 ${b.extraTags.length}개 더 보기` : '추가 태그 접기';
      });
      paintRead(b);
      loadHoldings(b).catch(() => {
        document.getElementById('holdList').textContent = '소장 정보를 불러오지 못했습니다. 새로고침해 주세요.';
      });
    }
    // ── 읽은 책 (PLAN 12): [읽었어요] → 별 5개 → 별을 눌러야 읽은 책에 담긴다. 담긴 뒤에는 별점 고치기·한 줄 메모·빼기
    let readPending = false, readBook = null, memoDraft = null;
    const memoOwner = () => { try { return localStorage.getItem('ageshelf.uid'); } catch { return null; } };
    function warnMemo(e) { e.preventDefault(); e.returnValue = true; }
    function clearDraft() {
      memoDraft = null;
      window.removeEventListener('beforeunload', warnMemo);
    }
    function saveMemo(retry = false) {
      const input = document.getElementById('readMemo');
      if (!input || !readBook) return;
      const text = input.value;
      clearDraft();
      const saved = window.AgeShelfRead.memo(readBook.isbn13, text);
      if (!saved) {
        memoDraft = { text, uid: memoOwner(), changed: saved === null };
        window.addEventListener('beforeunload', warnMemo);
        if (saved === null || input !== document.getElementById('readMemo')) paintRead();
      }
      const error = document.getElementById('memoError');
      if (error) error.hidden = !memoDraft;
      if (retry && !memoDraft) document.getElementById('readMemo')?.focus({ preventScroll: true });
    }
    function readDate(at) {
      const d = new Date(at), now = new Date();
      if (d.toDateString() === now.toDateString()) return '오늘';
      return `${d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}년 ` : ''}${d.getMonth() + 1}월 ${d.getDate()}일에`;
    }
    function paintRead(b) {
      if (b) readBook = b; else b = readBook;
      const box = document.getElementById('readBox'); if (!box || !b) return;
      const R = window.AgeShelfRead, rec = R.get(b.isbn13), on = !!rec || readPending;
      box.classList.toggle('on', on);
      const wanted = window.AgeShelfWant.has(b.isbn13);
      box.innerHTML = `<div class="rdpair"><button type="button" class="rdbtn want${wanted ? ' on' : ''}" id="wantBtn" aria-pressed="${wanted}">${wanted
        ? '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.6L5 21V4a1 1 0 0 1 1-1z"/></svg>빌릴 책에 담음'
        : '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>빌릴 책 담기'}</button>` + `<button type="button" class="rdbtn${rec ? ' on' : readPending ? ' pend' : ''}" id="readBtn" aria-pressed="${on}"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>${rec ? '읽은 책이에요' : '읽었어요'}</button></div>`
        + (on ? `<div class="rdrow"><span class="stars" role="group" aria-label="별점">${window.AgeShelfStars(rec ? rec.r : 0)}</span><span class="rdword">${rec ? R.words[rec.r] : '별을 눌러 주세요'}</span></div>` : '')
        + (rec || memoDraft ? `<label class="rdmemo"><span>한 줄 메모 (안 써도 돼요)</span><input id="readMemo" type="text" maxlength="200" placeholder="예: 물고기 나오는 장면을 제일 좋아함" value="${esc(memoDraft?.text ?? rec?.memo ?? '')}"></label>
            <div id="memoError" role="alert" ${memoDraft ? '' : 'hidden'}>메모를 저장하지 못했어요. ${!rec ? '별점을 먼저 남겨 주세요.' : memoDraft?.changed
              ? `계정 기록이 바뀌었어요. 다시 저장하면 현재 메모(${esc(rec.memo || '없음')})를 바꿔요.` : '브라우저 저장 공간과 권한을 확인해 주세요.'}
              <button type="button" class="rdbtn" id="retryMemo">메모 다시 저장</button></div>` : '')
        + (rec ? `<p class="bd-note" style="margin:0">${readDate(rec.at)} 읽은 책으로 담았어요 · 나이별 목록에서는 이제 보이지 않아요 · <a href="${base}/shelf">내 책 보기</a></p>`
          : `<p class="bd-note" style="margin:0">${readPending ? '별을 눌러야 읽은 책에 담겨요.' : '읽었어요를 누르고 별점을 주면 나이별 목록에서 빠지고 내 책에 모여요.'}</p>`);
    }
    root.addEventListener('click', (e) => {
      const b = readBook, R = window.AgeShelfRead; if (!b || !e.target.closest('#readBox')) return;
      if (e.target.closest('#retryMemo')) return saveMemo(true);
      if (e.target.closest('#wantBtn')) {
        const W = window.AgeShelfWant, had = W.get(b.isbn13);
        if (had) { W.remove(b.isbn13); window.AgeShelfReadToast('빌릴 책에서 뺐어요', () => W.put(b.isbn13, had)); }
        else { W.add(b.isbn13, { t: b.title, by: credits(b.authors), cv: b.cover || '', age: tagAgeOf(b) }); window.AgeShelfReadToast('빌릴 책에 담았어요', () => W.remove(b.isbn13)); }
        return;
      }
      if (e.target.closest('#readBtn')) {
        const prev = R.get(b.isbn13);
        if (prev) {   // 읽은 책에서 빼기 (되돌릴 수 있게)
          if (memoDraft) return window.AgeShelfReadToast('저장하지 못한 메모를 먼저 확인해 주세요.');
          const keep = { ...prev };
          const removed = R.remove(b.isbn13);
          if (!removed) return R.saveError(removed);
          readPending = false;
          window.AgeShelfReadToast('읽은 책에서 뺐어요', R.undo(b.isbn13, keep));
        } else { readPending = !readPending; paintRead(); }
        return;
      }
      const st = e.target.closest('.star'); if (!st) return;
      const saved = R.set(b.isbn13, Number(st.dataset.star), { t: b.title, by: credits(b.authors), cv: b.cover || '', age: tagAgeOf(b) });
      if (!saved) return R.saveError(saved);
      readPending = false;
      window.AgeShelfWant.remove(b.isbn13);
    });
    root.addEventListener('change', (e) => { if (e.target.id === 'readMemo') saveMemo(); });
    document.addEventListener('ageshelf:auth', () => {
      if (memoDraft && memoDraft.uid !== memoOwner()) { clearDraft(); paintRead(); }
    });
    document.addEventListener('ageshelf:read', () => { if (document.activeElement?.id !== 'readMemo') paintRead(); });
    document.addEventListener('ageshelf:want', () => { if (document.activeElement?.id !== 'readMemo') paintRead(); });
    // 소장 코드만 늦거나 실패해도 책 정보와 내 책 기능은 먼저 보여 준다.
    async function loadHoldings(b) {
      const L = window.AgeShelfLib;
      const status = document.getElementById('myLibStatus');
      const cover = root.querySelector('.bd-cover');
      const button = cover.querySelector('[data-act="lib"]');
      const search = document.getElementById('myLibSearch');
      let codes;  // undefined는 확인 중, null은 조회 실패, 빈 배열은 소장 정보 없음
      let dir, directory;
      function loadDirectory() {
        // 소장 목록이 비었거나 조회에 실패해도 저장한 도서관의 검색 주소는 따로 확인한다.
        directory ??= L.directory(base).catch(() => null).then(result => { dir = result; sync(); });
        return directory;
      }
      function sync() {
        const lib = L.get();
        const name = esc(lib?.name || '선택한 도서관');
        const held = lib && codes?.includes(lib.code);
        status.hidden = !lib;
        const message = !lib ? ''
          : codes === undefined ? `${name}의 소장 정보를 확인하고 있습니다.`
          : codes === null ? `${name}의 소장 정보를 확인하지 못했습니다.`
          : held ? `<b>${name}에 이 책의 소장 정보가 있습니다.</b><small>현재 대출 가능 여부는 도서관에서 확인해 주세요.</small>`
          : `${name}에 이 책의 소장 정보가 없습니다.`;
        if (status.innerHTML !== message) status.innerHTML = message;
        // 소장 기록이 있어도 해당 도서관의 검색 주소가 확인될 때까지 정보나루 링크를 유지한다.
        if (lib && codes !== undefined && !directory) loadDirectory();
        const match = lib && dir?.libs.find(l => l.code === lib.code);
        const link = match && L.link(match, b.isbn13, b.title);
        if (held && link?.href) button.dataset.held = '1';
        else if (held === false) button.dataset.held = '0';
        else delete button.dataset.held;
        window.AgeShelfSyncActs(cover);
        // 직접 검색은 소장 확인을 뜻하는 표지 버튼과 분리한다.
        search.hidden = !!held || !link?.href;
        search.dataset.libCode = search.hidden ? '' : match.code;
        search.textContent = search.hidden ? '' : link.direct
          ? `${match.name}에서 직접 검색 ↗`
          : `제목 복사 후 ${match.name} 열기 ↗`;
        document.getElementById('holdManual').hidden = !!link?.href && link.direct;
      }
      search.addEventListener('click', () => {
        if (search.hidden || search.dataset.libCode !== L.get()?.code) { sync(); return; }
        L.search(b.isbn13, b.title);
      });
      L.watch(sync);
      sync();
      codes = await L.codes(base, b.libs).catch(() => null);
      sync();
      if (codes?.length) await loadDirectory();
      renderHoldings(codes, b, dir);
    }
    function renderHoldings(codes, b, dir) {
      const listEl = document.getElementById('holdList');
      if (!codes) throw new Error('도서관 코드 목록 오류');
      const count = document.getElementById('holdCount');
      if (!codes.length || !window.AgeShelfLib) {
        count.textContent = '';
        listEl.textContent = '이 책의 소장 도서관 정보가 없습니다.';
        return;
      }
      const set = new Set(codes);
      count.setAttribute('role', 'status');
      if (!dir) {
        count.textContent = `${set.size.toLocaleString()}곳`;
        listEl.textContent = '도서관 이름과 주소 목록을 불러오지 못했습니다. 새로고침해 주세요.';
        return;
      }
      // 기본 순서: 시도 코드순(서울·부산·대구…), 그 안은 이름순
      let libs = dir.libs.filter((l) => set.has(l.code)).sort((a, b) => String(a.region).localeCompare(String(b.region)) || a.name.localeCompare(b.name, 'ko'));
      const query = document.getElementById('holdQuery'); query.hidden = false;
      document.getElementById('holdNote').hidden = false;
      const near = document.getElementById('holdNear'); near.hidden = false;
      let mine = window.AgeShelfLib.get();
      const draw = (sorted, withDist) => {
        const term = query.value.trim();
        const matches = window.AgeShelfLib.filterLibraries(sorted, term, regionNames);
        count.textContent = (term ? `${matches.length.toLocaleString()}곳 / ` : '') + `${sorted.length.toLocaleString()}곳`;
        if (!matches.length) { listEl.textContent = '이름이나 주소가 일치하는 소장 도서관이 없어요.'; return; }
        // 시도 코드('11','21'…)는 숫자 모양이라 일반 객체는 키를 숫자순으로 다시 늘어놓는다 → Map 으로 넣은 순서(가까운 순)를 지킨다
        const byRegion = new Map(); matches.forEach((l) => { if (!byRegion.has(l.region)) byRegion.set(l.region, []); byRegion.get(l.region).push(l); });
        // 시도별로 접어 두고, 고른 도서관이 있는 시도(가까운 순이면 가장 가까운 시도, 시도가 하나면 그 시도)만 펼친다
        const regs = [...byRegion.keys()];
        const openR = withDist ? regs[0] : regs.length === 1 ? regs[0] : (mine ? (libs.find((l) => l.code === mine.code)?.region ?? '') : '');
        listEl.innerHTML = [...byRegion.entries()].map(([r, ls]) => `
          <details class="hreg"${term || r === openR ? ' open' : ''}><summary><b>${esc(regionNames[r] || r)}</b> <span class="sub">${ls.length}곳</span></summary>
          <div class="badges">${ls.map((l) => {
            const k = window.AgeShelfLib.link(l, b.isbn13, b.title);
            const cls = mine?.code === l.code ? 'badge mine' : 'badge';
            const title = esc(l.addr) + (l.hours ? ' · ' + esc(l.hours) : '');
            const dist = withDist && l.d != null ? ` · ${l.d.toFixed(1)}km` : '';
            if (!k.href) return `<span class="${cls}" data-code="${esc(l.code)}" title="${title}">${esc(l.name)}${dist} (검색 주소 없음)</span>`;
            return `<a class="${cls}" data-code="${esc(l.code)}" href="${esc(k.href)}" target="_blank" rel="noopener" data-copy="${k.direct ? '' : '1'}" ${k.post ? `data-post="${esc(k.post)}"` : ''} title="${title}${k.direct ? ' · 이 책 검색 결과로 이동' : ' · 제목을 복사하고 도서관 페이지를 엽니다'}">${esc(l.name)}${k.direct ? ' <span style="opacity:.6">↗</span>' : ''}${dist}</a>`;
          }).join('')}</div></details>`).join('');
      };
      listEl.addEventListener('click', (e) => {
        const a = e.target.closest('a[data-copy]'); if (!a) return;
        if (a.dataset.copy === '1') {
          document.getElementById('holdManual').hidden = false;
          window.AgeShelfLib.copyTitle(b.title, b.isbn13);
        } else {
          window.AgeShelfLib.clearCopyNotice();
          if (a.dataset.post) { e.preventDefault(); window.AgeShelfLib.submitPost(a.dataset.post, b.isbn13, b.title); }
        }
      });
      draw(libs, false);
      window.AgeShelfLib.watch(() => {
        const current = window.AgeShelfLib.get();
        if (mine?.code === current?.code) return;
        mine = current;
        // 지역을 다시 그리면 사용자가 펼친 상태와 링크 초점이 사라진다.
        listEl.querySelectorAll('[data-code]').forEach(badge => badge.classList.toggle('mine', badge.dataset.code === mine?.code));
      });
      query.addEventListener('input', () => draw(libs, near.classList.contains('on')));
      query.addEventListener('keydown', e => {
        if (!e.isComposing && e.key === 'ArrowDown' && query.value.trim()) {
          e.preventDefault();
          listEl.querySelector('details[open] a')?.focus();
        }
      });
      if (location.hash === '#holdings') document.getElementById('holdings').scrollIntoView({ block: 'center' });   // 빌릴 책에서 '다른 도서관 보기'로 왔을 때
      near.addEventListener('click', () => {
        if (!navigator.geolocation) return alert('이 브라우저는 위치를 지원하지 않습니다.');
        navigator.geolocation.getCurrentPosition((pos) => {
          const { latitude: la, longitude: lo } = pos.coords;
          libs = libs.map((l) => ({ ...l, d: (l.lat && l.lon) ? window.AgeShelfLib.dist(la, lo, l.lat, l.lon) : null })).sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
          draw(libs, true);
          near.classList.add('on');
        }, () => alert('위치를 가져오지 못했습니다.'));
      });
    }
    if (!root.dataset.isbn && window.AgeShelfBookUrl?.(isbn) === base + '/b/' + isbn + '/') {
      const params = new URLSearchParams(location.search);
      params.delete('isbn');
      location.replace(window.AgeShelfBookUrl(isbn) + (params.size ? '?' + params : '') + location.hash);
    } else if (!isbn || isbn.length > 20) {
      root.innerHTML = '<p class="sub">ISBN 이 없습니다. <a href="' + base + '/search">검색으로 돌아가기</a></p>';
    } else {
      const tail = isbn.slice(-3); const shard = /^\d{3}$/.test(tail) ? tail : 'xxx';
      fetch(`${base}/data/books/${shard}.json?v=${window.__dataVersion || ''}`).then((r) => r.json()).then((shard) => {
        const b = shard[isbn];
        if (!b) { if (root.dataset.isbn) return; root.innerHTML = '<p class="sub">이 책의 데이터가 없습니다.</p>'; return; }
        b.detail = window.AgeShelfBiblio.naruLink(b.isbn13, b.title, b.detail);
        render(b);
      }).catch(() => { if (root.dataset.isbn) return; root.innerHTML = '<p class="sub">데이터를 불러오지 못했습니다.</p>'; });
    }
})();
