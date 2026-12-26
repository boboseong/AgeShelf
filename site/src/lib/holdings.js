// export_site.py의 n_books는 소장 도서관 코드가 한 곳 이상 있는 ISBN 수다.
export function holdingCoverage(meta) {
  const total = meta.n_books_total, recorded = meta.holdings?.n_books;
  const counts = Number.isSafeInteger(total) && total > 0 && Number.isSafeInteger(recorded) && recorded >= 0 && recorded <= total;
  const scope = counts
    ? `전체 ${total.toLocaleString('ko-KR')}권 중 ${recorded.toLocaleString('ko-KR')}권에 도서관정보나루 수집 시점의 소장 기록이 있습니다.`
    : '소장 정보는 도서관정보나루에서 수집한 시점의 기록입니다.';
  return scope + ' 기록이 없을 때는 미수집과 실제 미소장을 구분할 수 없습니다.';
}
