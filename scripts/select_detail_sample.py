"""Save displayed rankings per age/tab, including provenance for supplements."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TABS = ('popular', 'fit', 'cent', 'perlib')


def sample(page, base, age, limit=100):
    with page.expect_response(lambda r: f'/data/index/{age}.json' in r.url, timeout=120000) as pending:
        page.goto(f'{base}/age/{age}/', wait_until='domcontentloaded')
    page.wait_for_selector('#list > .card')
    index = pending.value.json()
    rows = {r[0]: r for r in index['rows']}
    version = page.evaluate('window.__dataVersion')
    assert [t.get_attribute('data-tab') for t in page.locator('button[data-tab]').all()] == list(TABS)
    for tab in TABS:
        if tab != 'popular':
            old = page.query_selector('#list > .card')
            page.locator(f'button[data-tab={tab}]').click()
            old.wait_for_element_state('hidden')
            page.wait_for_selector('#list > .card')
        assert page.locator('.agetabs .on').get_attribute('data-tab') == tab
        selected = []
        seen = [set() for _ in range(3)]
        picked = set()
        modes = [(None, False)]
        if tab == 'popular':
            modes.extend((v, False) for v in (50, 30, 0))
        modes.append((0 if tab == 'popular' else None, True))
        for threshold, ungroup in modes:
            if threshold is not None or ungroup:
                query = f'tab={tab}'
                if threshold is not None:
                    query += f'&ce={threshold}'
                if ungroup:
                    query += '&one=none'
                page.goto(f'{base}/age/{age}/?{query}', wait_until='domcontentloaded')
                page.wait_for_selector('#list > .card')
            # Include enough rows even when earlier selections overlap a wider filter.
            while (page.locator('#list > .card').count() < limit + len(selected) + 1
                   and page.locator('#moreBtn').is_visible()):
                page.locator('#moreBtn').evaluate('b=>b.click()')
            cards = page.eval_on_selector_all('#list > .card', '''els => els.map(e=>[
                e.dataset.isbn, e.querySelector('[data-act=lib]').dataset.title,
                e.querySelector('[data-act=naru]').href])''')
            for pos, (isbn, title, url) in enumerate(cards, 1):
                if isbn == '0000000000000':
                    continue  # 정보나루의 잘못된 공용 식별자. 다음 순위에서 보충한다.
                r = rows[isbn]
                assert r[1] == title
                keys = (r[21], r[17], r[22])  # author, series, edition group
                groups = (2,) if ungroup else (0, 1, 2)
                if any(keys[j] >= 0 and keys[j] in seen[j] for j in groups):
                    continue
                if isbn in picked:
                    continue
                picked.add(isbn)
                for k, group in zip(keys, seen):
                    group.add(k)
                selected.append(dict(age=age, tab=tab, slot=len(selected)+1, displayed_rank=pos,
                                     supplement_ce=threshold, ungroup=ungroup, isbn13=isbn, title=title, detail=url,
                                     form=index['forms'][r[11]], version=version))
                if len(selected) == limit:
                    break
            if len(selected) == limit:
                break
            assert page.locator('#moreBtn').is_hidden(), (age, tab, len(selected))
        assert len(selected) == limit, (age, tab, len(selected))
        print(age, tab, len(selected), 'additional:', sum(x['supplement_ce'] is not None or x['ungroup'] for x in selected), flush=True)
        yield from selected
        if threshold is not None or ungroup:
            page.goto(f'{base}/age/{age}/', wait_until='domcontentloaded')
            page.wait_for_selector('#list > .card')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--base', default='https://boboseong.github.io/AgeShelf')
    parser.add_argument('--limit', type=int, default=100)
    args = parser.parse_args()
    if args.limit < 1:
        parser.error('--limit must be positive')
    OUT = ROOT / f'data/processed/naru_top{args.limit}'
    OUT.mkdir(exist_ok=True, parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        page = browser.new_page()
        page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(args.base + '/')
                   and r.request.resource_type != 'image' else r.abort())
        result = [x for age in range(1, 8) for x in sample(page, args.base, age, args.limit)]
        browser.close()
    assert len({x['version'] for x in result}) == 1
    print('slots', len(result), 'unique ISBNs', len({x['isbn13'] for x in result}))
    (OUT / 'manifest.json').write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding='utf-8')
