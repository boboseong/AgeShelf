"""Collect srchDtlList for the selected sample. Empty descriptions are valid cache hits."""
import argparse
import csv
import html
import json
import re
import statistics
import sys
import threading
import time
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

import requests
import naru

OUT = naru.ROOT / 'data/processed/naru_top100'
CACHE = naru.RAW / 'srchDtlList/by_isbn'
stop = threading.Event()
local = threading.local()


def norm(text):
    return re.sub(r'\W', '', unicodedata.normalize('NFKC', text or '').lower())


def save(path, obj):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding='utf-8')
    temp.replace(path)


def fetch(isbn):
    if not re.fullmatch(r'97[89]\d{10}', isbn):
        return 'invalid_isbn'
    path = CACHE / (isbn + '.json')
    if path.exists():
        cached = json.loads(path.read_text(encoding='utf-8'))
        if cached['book']['isbn13'] == isbn:
            return cached['book']
    if not hasattr(local, 'session'):
        local.session = requests.Session()
    if (naru.RAW / 'bookV' / (isbn + '.json')).exists():
        return 'cached_web_fallback'
    for wait in (0, 3, 12):
        if stop.wait(wait):
            return 'pending'
        try:
            r = local.session.get(naru.BASE + 'srchDtlList',
                                  params={'authKey': naru.load_key(), 'format': 'json', 'isbn13': isbn},
                                  timeout=(10, 40))
            if r.status_code in (401, 403, 429):
                stop.set()
                return 'http_' + str(r.status_code)
            r.raise_for_status()
            response = r.json()['response']
            if response.get('error') or response.get('errCode'):
                message = str(response.get('error', '')) + str(response.get('errCode', ''))
                if any(s in message.lower() for s in ['limit', '한도', '인증', 'authkey', '초과']):
                    stop.set()
                    return 'quota_or_auth'
                reason = 'api_error'
                continue
            books = [v['book'] for v in response.get('detail', []) if str(v['book'].get('isbn13')) == isbn]
            if not books:
                reason = 'no_matching_isbn'
                continue
            book = max(books, key=lambda x: len((x.get('description') or '').strip()))
            book['isbn13'] = isbn
            save(path, {'retrieved': datetime.now(timezone.utc).isoformat(), 'book': book})
            time.sleep(.25)
            return book
        except (requests.RequestException, ValueError, KeyError, TypeError) as exc:
            reason = type(exc).__name__  # request URLs can contain the API key
    return reason


def page_fallback(isbn, url, reason):
    """Only for missing API responses. Keep the source distinct from API records."""
    if not re.fullmatch(r'https://data4library\.kr/bookV\?seq=\d+', url):
        return None
    folder = naru.RAW / 'bookV'
    folder.mkdir(exist_ok=True, parents=True)
    path = folder / (isbn + '.json')
    if path.exists():
        row = json.loads(path.read_text(encoding='utf-8'))
        if row['url'] == url and row['isbn13'] == isbn and row.get('bookname'):
            return row
    try:
        r = requests.get(url, timeout=(10, 30))
        r.raise_for_status()
        text = r.content.decode('utf-8')
    except (requests.RequestException, UnicodeError):
        return None
    if not re.search(r'<span>ISBN</span>\s*<p>\s*' + isbn + r'\s*</p>', text):
        return None
    match = re.search(r'<h4>책소개</h4>\s*<p>(.*?)</p>', text, re.S)
    title = re.search(r'<p class="view_book_tit">(.*?)</p>', text, re.S)
    if not match or not title:
        return None
    row = dict(isbn13=isbn, url=url, bookname=html.unescape(title[1]).strip(),
               api_error='empty_response' if reason == 'cached_web_fallback' else reason,
               description=re.sub(r'<[^>]*>', ' ', match[1]),
               retrieved=datetime.now(timezone.utc).isoformat())
    save(path, row)
    return row


def collect(rows, corrections):
    stop.clear()
    CACHE.mkdir(exist_ok=True, parents=True)
    urls = {x['isbn13']: x['detail'] for x in rows}
    titles = {x['isbn13']: x['title'] for x in rows}
    ids = list(urls)
    result = {}
    start = time.monotonic()
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {pool.submit(fetch, i): i for i in ids}
        for future in as_completed(jobs):
            i = jobs[future]
            book = future.result()
            source = 'srchDtlList'
            api_error = '' if isinstance(book, dict) else book
            if not stop.is_set() and api_error in ('cached_web_fallback', 'JSONDecodeError', 'no_matching_isbn', 'api_error'):
                alt = page_fallback(i, urls[i], api_error)
                if alt:
                    source, book = 'bookV', alt
                    api_error = alt.get('api_error', api_error)
            source_isbn, url = i, urls[i]
            if isinstance(book, dict) and norm(book['bookname']) != norm(titles[i]):
                if i in corrections and corrections[i][0] == titles[i]:
                    _, source_isbn, seq = corrections[i]
                    url = f'https://data4library.kr/bookV?seq={seq}'
                    book = fetch(source_isbn)
                if not isinstance(book, dict) or norm(book['bookname']) != norm(titles[i]):
                    book = 'title_mismatch'
            desc = html.unescape(book.get('description') or '').strip() if isinstance(book, dict) else ''
            desc = re.sub(r'<br\s*/?>', '\n', desc, flags=re.I).strip()
            if not any(ch.isalnum() for ch in desc):
                desc = ''  # 정보나루에 말줄임표만 들어간 경우도 원자료만 보존한다.
            status = ('available' if desc else 'empty') if isinstance(book, dict) else book
            result[i] = dict(status=status, chars=len(desc), description=desc, source=source,
                             source_isbn=source_isbn, detail=url, api_error=api_error)
            if len(result) % 50 == 0 or len(result) == len(ids) or len(result) == 5:
                print(len(result), '/', len(ids), round(time.monotonic()-start, 1), 's',
                      dict(Counter(v['status'] for v in result.values())), flush=True)
    return result


def write_csv(name, records):
    with (OUT / name).open('w', encoding='utf-8-sig', newline='') as file:
        writer = csv.DictWriter(file, fieldnames=records[0].keys())
        writer.writeheader()
        writer.writerows(records)


def report(rows, results):
    books = {x['isbn13']: x for x in rows}
    names = ['isbn13', 'title', 'form', 'detail']
    data = [{**{k: b[k] for k in names}, **results[i]} for i, b in books.items()]
    save(OUT / 'books.json', data)
    write_csv('books.csv', data)
    flat = [{**x, **results[x['isbn13']]} for x in rows]
    write_csv('rankings.csv', flat)
    summary = []
    for age, tab in dict.fromkeys((x['age'], x['tab']) for x in rows):
        group = [x for x in flat if x['age'] == age and x['tab'] == tab]
        present = sum(x['status'] == 'available' for x in group)
        empty = sum(x['status'] == 'empty' for x in group)
        summary.append(dict(age=age, tab=tab, total=len(group), available=present, empty=empty,
                            failed=len(group)-present-empty,
                            supplemented=sum(x['supplement_ce'] is not None or x.get('ungroup', False) for x in group)))
    write_csv('summary.csv', summary)
    lens = [x['chars'] for x in data if x['chars']]
    if lens:
        print('characters min/median/max:', min(lens), statistics.median(lens), max(lens))
    if any(g['failed'] for g in summary):
        sys.exit(1)
    return data


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--limit', type=int, default=100)
    parser.add_argument('--site', type=Path, default=naru.ROOT / 'site')
    parser.add_argument('--export', action='store_true', help='Write matched titles and plain text to the Astro source tree')
    args = parser.parse_args()
    OUT = naru.ROOT / f'data/processed/naru_top{args.limit}'
    manifest = json.loads((OUT / 'manifest.json').read_text(encoding='utf-8'))
    groups = Counter((x['age'], x['tab']) for x in manifest)
    unique = {(x['age'], x['tab'], x['isbn13']) for x in manifest}
    if len(groups) != 28 or set(groups.values()) != {args.limit} or len(unique) != len(manifest):
        raise ValueError('Incomplete ranking sample')
    data_dir = args.site / 'src/data'
    overrides = data_dir / 'naru-links.json'
    if not overrides.exists() and not args.export:
        overrides = naru.ROOT / 'data/processed/naru_top500/verified.json'
    corrections = json.loads(overrides.read_text(encoding='utf-8'))
    data = report(manifest, collect(manifest, corrections))
    if args.export:
        # A ranked sample must not erase the rest of the catalog or replace reviewed copy.
        target = data_dir / 'book-intros.json'
        rules = data_dir / 'book-overrides.json'
        protected = json.loads(rules.read_text(encoding='utf-8'))['written'] if rules.exists() else {}
        public = json.loads(target.read_text(encoding='utf-8')) if target.exists() else {}
        public.update({b['isbn13']: [b['title'], b['description']] for b in data
                       if b['status'] == 'available' and b['isbn13'] not in protected})
        save(target, dict(sorted(public.items())))
        print('Exported', len(public), 'book descriptions')
