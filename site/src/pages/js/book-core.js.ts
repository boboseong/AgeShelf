import type { APIRoute } from 'astro';
import meta from '../../data/meta.json';
import ids from '../../data/book-pages.json';
import biblioSrc from '../../lib/biblio.js?raw';
import coversSrc from '../../lib/covers.js?raw';
import placeholders from '../../data/cover-placeholders.json';
import naruLinks from '../../data/naru-links.json';
const biblioInline = `(function () {\n${biblioSrc.replace(/^export\s+/gm, '')}\nconst LABELS = ${JSON.stringify((meta as any).labels ?? {})};\n`
  + `const LINKS = ${JSON.stringify(naruLinks).replace(/</g, '\\u003c')};\n`
  + `window.AgeShelfBiblio = { naruLink: (i,t,u) => naruLink(i,t,u,LINKS), splitTitle, credits, listCover, pubYear, fitLabel, fitPercent, bandLabel: (band, labels) => bandLabel(band, labels || LABELS) };\n`
  + coversSrc.replace(/^export\s+/gm, '') + '\n'
  + `window.AgeShelfCovers = createCovers(window.AgeShelfBiblio, window.__base, ${JSON.stringify(placeholders)});\n})();`;

// 첫 카드가 그려지기 전에 공통 함수와 정적 주소 목록을 한 번에 로드한다.
export const GET: APIRoute = () => new Response(biblioInline + `
(() => {
  const pages = new Set(${JSON.stringify(ids)});
  window.AgeShelfBookUrl = isbn => window.__base + (pages.has(isbn)
    ? '/b/' + isbn + '/' : '/b/?isbn=' + encodeURIComponent(isbn));
})();`, { headers: { 'Content-Type': 'text/javascript; charset=utf-8' } });
