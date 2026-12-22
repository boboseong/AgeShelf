# 아이의 서재 (AgeShelf) — 한 살 단위로 보는 우리 아이 도서관 인기 책

도서관정보나루(data4library.kr) 공공도서관 대출 데이터를 0~13세 **한 살 단위**로 나누어,
각 나이의 독자가 상대적으로 더 많이 고른 어린이책을 찾아 주는 정적 사이트입니다.

- 사이트: https://boboseong.github.io/AgeShelf/
- 설계·결정 이력: [PLAN.md](PLAN.md)

## 구성
- `scripts/` 수집(정보나루 Open API) → 지표 → 태그 → 사이트 데이터 내보내기
- `site/` Astro 정적 사이트 (`npm run build` → `site/dist`)
- `data/lists/` 나이별 추천 목록 CSV

## 실행
```powershell
# .env 에 DATA4LIBRARY_KEY=<정보나루 인증키>
pwsh ./run_pipeline.ps1          # 수집(캐시) → 지표 → 태그 → 소장 → 내보내기 → 빌드
```
배포는 `main` 브랜치 푸시 시 GitHub Actions 가 `site/` 를 빌드해 GitHub Pages 로 올립니다.

## 책 소개 갱신

연령별 4개 탭에서 도서관을 설정하지 않은 사용자가 보는 순서대로 책을 고릅니다.
기본 목록이 짧으면 인기순은 적합도 하한을 순차적으로 낮추고, 그래도 부족한 목록은 작가·시리즈당 한 권 제한을 풉니다.
순위와 보충 조건은 `data/processed/naru_top500/rankings.csv`에 남습니다. Python의 requests와 playwright, Chrome을 사용합니다.

```powershell
python scripts/select_detail_sample.py --limit 500
python scripts/collect_book_details.py --limit 500 --export
```

인증키는 로컬에서만 사용합니다. 조회한 원문은 ISBN별로 캐시하며 빈 소개와 조회 오류를 구분합니다.
제목이 맞지 않으면 원본 ISBN의 소개를 제외하고 오류를 보고합니다. 제목·저자·출판사·출판연도와
정보나루 상세 페이지를 확인한 경우에만 `site/src/data/naru-links.json`에
`"목록 ISBN": ["목록 제목", "출처 ISBN", 정보나루 번호]`를 기록하고 다시 실행합니다.
완료되면 `site/src/data/book-intros.json`에 제목과 소개가 저장됩니다. 빌드할 때 제목이 여전히 일치하는 상세 파일에만 소개를 추가합니다.

## 배포 데이터와 검증

Node.js 22 이상을 사용합니다. `site/public/data`는 내보낸 원본입니다. `npm run build`가 끝날 때
[`compact.mjs`](site/scripts/compact.mjs)가 `site/dist`의 복사본만 바꿉니다.
도서관별 ISBN과 책별 도서관은 각각 정렬된 식별자 목록과 비트맵으로 보관합니다.
검색은 입력한 글자의 위치를 대조하며, 카드에 표시할 키워드는 표지·저자와 함께 받습니다.
배포 형식이 바뀌면 `Base.astro`의 데이터 버전 접미사도 갱신합니다.

```powershell
Set-Location site
npm ci
npm run build
node --test
npm run preview
```

검사는 배포본을 다시 읽어 소장 관계 양쪽, 책 상세, 검색 카드와 키워드 위치를 원본과 대조합니다.

## 대체 표지

표지 주소가 없거나 큰 이미지와 원래 이미지가 모두 실패하면 [표지 렌더러](site/src/lib/covers.js)가 제목과 저자로 대체 표지를 그립니다.
ISBN별로 [여섯 그림](site/public/art/jackets.svg) 중 하나를 사용합니다. 서재·백업에는 대체 그림을 저장하지 않습니다.
[안내 그림 목록](site/src/data/cover-placeholders.json)에는 2026-12-23 검사에서 안내문이나 로고로 확인한 원본 URL만 넣었습니다.
같은 URL에 실제 표지가 새로 등록되면 이 목록에서 해당 URL을 빼 주세요. 다른 URL로 바뀐 책에는 새 이미지가 자동 적용됩니다.
