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

## 책별 태그와 검색

상세 화면은 대표 태그를 최대 5개까지 보여 주고 추가 소재는 접어 둡니다. `/search/?tag=거미`는 둘 다 포함하며, `extra=0`으로 대표 태그만 찾을 수 있습니다. 기본은 태그 가중치순이고 `sort=raw`는 원본 가중치 합순, `sort=loans`는 대출순입니다.

빌드 입력인 `site/src/data/book-tags.json`에는 ID, 제목, 대표 태그 수, 태그별 이름과 두 점수만 있습니다. 개발 서버와 빌드는 제목 색인에서 ID와 제목이 모두 맞는 책에만 태그를 연결합니다. 제목 색인의 태그별 조각 번호로 필요한 가중치 파일만 읽습니다. 기존 서지·주제·원문 키워드와 소장 데이터는 그대로 둡니다.

일반 빌드에는 로컬 분석 파일이 필요 없습니다. 새로 정제한 결과를 반영할 때만 `site/`에서 `node scripts/import-book-tags.mjs ../data/processed/tag_search_trial/search.bin`을 실행합니다. 가져오기는 ID·제목·대출 수를 대조하고 소개 원문과 분석 중간값을 제외합니다. `npm run build` 후 `node --test tests/book-tags.test.mjs tests/search.test.mjs tests/catalog.test.mjs`로 상세와 검색 결과를 검증합니다. 정제본이 달라지면 표본 순위도 함께 확인합니다.

## 연령별 검색 노출

[사이트맵](https://boboseong.github.io/AgeShelf/sitemap.xml)은 기본 페이지와 도서 페이지의 사이트맵을 연결합니다. 연령별 인기순과 인기·적합도순의 기본 목록에서 각각 최대 1,000권을 뽑고, 순위와 관계없이 `src/data/book-overrides.json`에서 표지 또는 소개를 추가·교정한 모든 도서를 합쳐 ISBN별로 `/AgeShelf/b/{ISBN}/`을 생성합니다. 기존 `/b/?isbn=…`도 사용할 수 있습니다. 임시 번호 0000000000000은 검색 색인에서 제외합니다.

`site/`에서 `npm run build`를 실행하면 기존 도서 주소를 유지하면서 새 ISBN을 추가합니다. 데이터 갱신 시 `src/data/book-pages.json`의 변경도 함께 커밋하세요.

홈·소개·연령별 7개 목록은 기본 사이트맵에 포함됩니다. 첫 목록은 `/age/1/`이며 표기는 0~1세, 데이터는 1세 카드 기준입니다. 각 목록의 도입문과 검색 설명은 같은 인기순 자료에서 생성됩니다. 다른 정렬이나 필터를 적용하면 기본 순위 안내를 숨깁니다.

배포 과정에서 `site/`의 `npm run build` 직후 `node --test tests/seo.test.mjs`가 사이트맵과 실제 HTML을 검사합니다. 검색 도구 등록은 아래 순서로 진행합니다.

1. [Google Search Console](https://search.google.com/search-console/)에서 URL 접두어 `https://boboseong.github.io/AgeShelf/`를 추가합니다. [HTML 태그 인증](https://support.google.com/webmasters/answer/9008080?hl=ko)이 필요하면 태그의 공개 `content` 값만 저장소의 Actions 변수 `GOOGLE_SITE_VERIFICATION`에 넣고 배포합니다. 홈 원본에 태그가 보이면 소유권을 확인합니다. 인증 유지를 위해 변수는 남겨 둡니다.
2. [네이버 서치어드바이저](https://searchadvisor.naver.com/guide/seo-basic-intro)는 호스트 단위로 등록합니다. GitHub Pages 사용자 사이트 `boboseong.github.io`의 루트에 네이버가 준 원본 HTML 파일을 배포하거나 루트 홈페이지에 확인 태그를 넣습니다. 사용자 사이트가 없다면 같은 이름의 별도 저장소에서 Pages를 활성화하고 루트 홈에서 [아이의 서재](https://boboseong.github.io/AgeShelf/)로 링크합니다. 이 프로젝트의 `site/public/`에 넣으면 `/AgeShelf/` 아래에 배포되어 호스트 인증에 쓸 수 없습니다.
3. 배포 후 양쪽 도구에 사이트맵을 제출하고 연령별 기본 주소 7개에 대해 수집·색인을 요청합니다. 구글 URL 검사에서 선택한 표준 URL과 네이버 수집 결과를 확인합니다. 변경 전 4주와 변경 후 4주의 페이지별·검색어별 노출수, 클릭수와 색인 상태를 비교합니다. 이전 기록이 없으면 첫 4주를 기준으로 삼습니다.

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

## 보충 표지와 자체 소개

보완한 표지는 `site/public/covers`에 WebP로 보관합니다. `site/src/data/book-overrides.json`의 `covers`는 ISBN별로 제목과 파일 해시 앞 24자리를 기록합니다. 빈 해시는 다른 책의 표지를 숨기고 대체 표지를 표시한다는 뜻입니다. `written`은 자체 작성하거나 교정한 소개의 본문 해시 앞 24자리입니다. 본문은 기존 소개와 함께 `book-intros.json`에 둡니다.

`scripts/export_site.py`는 같은 ISBN과 제목에만 표지를 적용하고 본문 해시가 일치할 때만 자체 소개로 표시합니다. 전체 내보내기에서 `site/public/data/shelf-covers.json`도 갱신합니다. 이전에 저장한 책의 표지는 이 색인으로 표시하며 기기나 계정의 독서 기록은 바꾸지 않습니다. 표본 소개를 다시 수집해도 기존 목록과 자체 작성 원고가 유지됩니다.

일반 배포에는 수집용 캐시가 필요 없습니다. `site`에서 `npm run build` 후 `node --test tests/curated-books.test.mjs tests/covers.test.mjs tests/catalog.test.mjs`로 서지 연결과 이미지 파일을 검증합니다.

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
