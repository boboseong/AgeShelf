import type { APIRoute } from 'astro';
import { SITE_BASE } from '../config';


// 검색어·개인 서재·정렬 조건·ISBN 없는 상세 화면은 제외한다.
export const GET: APIRoute = ({ site }) => {
  const paths = ['sitemap-main.xml', 'sitemap-books.xml'];
  const entries = paths.map(path => `  <sitemap><loc>${new URL(`${SITE_BASE}/${path}`, site).href}</loc></sitemap>`);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</sitemapindex>
`, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
