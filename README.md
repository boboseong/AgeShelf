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
