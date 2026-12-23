// 배포 경로 접두사. GitHub Pages 의 프로젝트 사이트(https://user.github.io/AgeShelf)라면 '/AgeShelf' 로 바꾸고
// astro.config.mjs 의 base 도 같게 맞춘다. 루트 배포면 '' 유지.
export const SITE_BASE = '/AgeShelf';

// 실제 사이트 주소. 방문 통계(PLAN 13-7)와 방문자 수(PLAN 18)는 여기서 열렸을 때만 센다.
export const LIVE_HOST = 'boboseong.github.io';

// 화면에 보이는 사이트 이름 (PLAN 15). 주소·저장 키(ageshelf.*)·코드 이름은 AgeShelf 그대로다.
export const SITE_NAME = '아이의 서재';
