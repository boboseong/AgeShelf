import ids from '../data/book-pages.json';
const pages = new Set(ids);
export const bookPath = (base, isbn) => pages.has(isbn)
  ? base + '/b/' + isbn + '/' : base + '/b/?isbn=' + encodeURIComponent(isbn);

// 체크섬을 통과하는 전부 0인 임시 식별자도 ISBN으로 노출하지 않는다.
export function isBookIsbn(id) {
  return /^97[89]\d{10}$/.test(id) &&
    [...id].reduce((sum, n, i) => sum + Number(n) * (i % 2 ? 3 : 1), 0) % 10 === 0;
}
