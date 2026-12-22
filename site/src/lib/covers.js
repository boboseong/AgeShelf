// 서버 카드와 브라우저에서 같은 표지를 만든다. 카드/서재에는 실제 이미지 URL만 남긴다.
export function createCovers({ splitTitle, credits, listCover }, base, placeholders) {
  const missing = new Set(placeholders);
  const escape = value => String(value ?? '').replace(/[&<>"]/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // 작은 표지에는 창작자 이름 위주로, 역할과 전체 크레딧은 원래 서지 줄에 표시한다.
  function shortByline(raw) {
    const people = String(raw || '').trim().split(/,\s*/).filter(Boolean);
    const main = people.filter(p => !/ (옮김|감수|해설|기획)$/.test(p));
    const names = (main.length ? main : people).map(p =>
      p.replace(/ (?:글|그림|지음|동시|만화|원작|사진|옮김|엮음)(?:·(?:글|그림|만화|사진))*$/, ''));
    const line = names.join(' · ');
    return names.length > 1 && (names.length > 2 || line.length > 14) ? names[0] + ' 외' : line;
  }
  function jacket(isbn, title, by) {
    const name = splitTitle(title).main || '제목 미상';
    const author = shortByline(by);
    const size = [...name].length;
    // ISBN만으로 색과 그림을 골라 화면이나 방문 시점이 달라도 바뀌지 않게 한다.
    let seed = 0;
    for (const ch of String(isbn || name)) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) >>> 0;
    // 검증 숫자가 붙은 연속 ISBN도 그림이 고르게 섞이도록 곱한 값의 상위 비트를 쓴다.
    const scene = (Math.imul(seed, 0x9e3779b1) >>> 16) % 6;
    const length = size > 18 ? 'long' : size > 10 ? 'medium' : size > 5 ? 'short' : 'brief';
    return `<div class="cover jacket scene-${scene} ${length}" aria-hidden="true" title="아이의 서재에서 만든 대체 표지">
      <div class="jacket-copy"><strong>${escape(name)}</strong>${author ? `<small>${escape(author)}</small>` : ''}</div>
      <svg class="jacket-art" viewBox="0 0 120 64" aria-hidden="true" focusable="false"><use href="${base}/art/jackets.svg#scene-${scene}"></use></svg>
    </div>`;
  }

  function image(isbn, title, authors, url, { large, eager = false } = {}) {
    const by = credits(authors);
    if (!url || missing.has(url)) return jacket(isbn, title, by);
    const src = large ? large(url) : listCover(url);
    return `<img class="cover" data-small="${escape(url)}" data-book="${escape(isbn)}" data-name="${escape(title)}" data-author="${escape(by)}" src="${escape(src)}" alt="" loading="${eager || large ? 'eager' : 'lazy'}" width="120" height="165">`;
  }
  return { jacket, image };
}
