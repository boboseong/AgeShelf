import type { APIRoute } from 'astro';
import { SITE_BASE } from '../config';
import ids from '../data/book-pages.json';
import { isBookIsbn } from '../lib/book-links.js';

// 검색어·개인 서재·정렬 조건·ISBN 없는 상세 화면은 제외한다.
export const GET: APIRoute = ({ site }) => {
  const paths = ids.filter(isBookIsbn).map(id => 'b/' + id + '/');
  const entries = paths.map(path => `  <url><loc>${new URL(`${SITE_BASE}/${path}`, site).href}</loc></url>`);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</urlset>
`, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
