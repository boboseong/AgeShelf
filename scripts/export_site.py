"""books_metrics / age_ranks / book_tags / holdings → 사이트 데이터

  site/src/data/meta.json, ages/{a}.json(첫 화면 60권 + 필터 facet)
  상세 페이지는 정적 생성 없이 /b/?isbn= 이 조각(books/NNN.json)에서 그린다 (2026-09-10 완전 전환)
  site/public/data/index/{a}.json   나이별 얇은 색인: 후보 전체 + 인기순 상위 (필터·정렬·더 보기용)
  site/public/data/search/title.json  검색 제목 색인(전체 도서: 제목·저자·출판사·필터·순위용, ISBN 순 열 묶음)
  site/public/data/search/card/{k}.json 검색 결과 카드의 표지·막대 (제목 색인 행 순서로 SEARCH_CHUNK 행씩, 보이는 결과만 받는다)
  site/public/data/search/kw.json     검색 내용 색인(책소개 키워드, 제목 색인 행 번호로)
  site/public/data/books/NNN.json   전체 상세 조각,  libs.json / libs/{code}.json 소장 정보
  site/public/data/year/{연도}/{나이}.json 연도별 대출순,  perlib/{나이}.json 도서관당 대출 (둘 다 카드 정보는 나이 색인에서)

실행: python scripts/export_site.py            # data/processed 사용
      python scripts/export_site.py --sample   # data/sample (합성) 사용
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import shutil
import re
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_metrics import CENT_MIN, GAMMA, MIN_LOANS_AT_AGE, W_CENT, W_POP  # noqa: E402
from topics import TOPIC_NAMES  # noqa: E402
from tags import KDC1_NAME, KDC2_NAME  # noqa: E402
from groups import author_alias_map, build_groups, unify_authors  # noqa: E402
from build_years import MIN_YEAR_LOANS, hist_years  # noqa: E402
from build_perlib import LIBS_MIN, PERLIB_CENT_MIN, RARE_MIN, window_years  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parents[1]
SITE_DATA = ROOT / "site" / "src" / "data"
PUB = ROOT / "site" / "public" / "data"
SHOW_AGES = list(range(1, 8))     # 사이트 노출 1~7세 (0세 코호트는 기관 대출 오염으로 제외, 1세를 "0~1세"로 표기)
AGE_LABELS = {1: "0~1세"}
ALL_AGES = list(range(1, 14))     # 점수·상세 조각의 나이 (실제로는 books 컬럼에서 재계산)
BAR_AGES = list(range(1, 11))     # 화면 막대·상세 표에 보이는 나이 (2026-12-16 사용자 결정: 1~10세만. 점수 계산은 ALL_AGES 그대로)
TOP_N = 300                       # 나이별 fit/pop 각 300권 → 상세 대상(n_books_site) 집계
TEASER_N = 60                     # 나이 페이지 HTML 에 박는 첫 화면 카드 수 (나머지는 색인에서 클라이언트가 그림)
POP_EXTRA = 3000                  # 색인에 추가로 넣는 인기순 상위(자격 미달 포함)
SEARCH_MAX = None                 # 검색 색인 도서 수 (None = 전체)
SEARCH_CHUNK = 500                # 검색 카드 조각(표지·막대) 하나의 행 수 (작을수록 결과 60권에 받는 양이 준다, 약 8KB gzip)
SITE_MIN_TOTAL = 30               # 사이트 전체(검색·상세 조각·소장 파일·색인) 수록 하한: 총 대출 30건 (2026-09-13 사용자 결정)
POOL_PUBLISHERS = 60              # 나이별 출판사 facet 수 (그 나이 후보 도서 수 기준 상위)
FLAG_TAGS = ["요즘 인기", "베스트셀러", "여러 나이 스테디", "10년 스테디셀러", "먼저 보기 좋은", "커서도 보는"]
FLAG_CODE = {t: i for i, t in enumerate(FLAG_TAGS)}
FORMS = ["그림책", "전집", "단행본", "도감", "기타"]
SHAPE_CODE = {"대칭": 0, "더 큰 아이 쪽으로 넓음": 1, "더 어린 아이부터 봄": 2}
COVER_PREFIX = ["https://image.aladin.co.kr/product/", "http://image.aladin.co.kr/product/",
                "https://bookthumb-phinf.pstatic.net/cover/", "http://bookthumb-phinf.pstatic.net/cover/"]
Q36 = "0123456789abcdefghijklmnopqrstuvwxyz"
REGION_NAMES = {"11": "서울", "21": "부산", "22": "대구", "23": "인천", "24": "광주", "25": "대전", "26": "울산", "29": "세종",
                "31": "경기", "32": "강원", "33": "충북", "34": "충남", "35": "전북", "36": "전남", "37": "경북", "38": "경남", "39": "제주"}
HOLDINGS: dict[str, list[str]] = {}   # isbn13 → libCode 목록 (핵심 도서만)


def dedupe_editions(df: pd.DataFrame, wk: pd.Series, n: int) -> pd.DataFrame:
    """순위 순서를 유지하면서 같은 책의 다른 판(groups.build_groups 의 wk)은 맨 앞 한 권만 남기고 n 권을 채운다 (2026-10-07 사용자 결정)."""
    keep, seen = [], set()
    for i, isbn in enumerate(df.isbn13):
        k = wk.get(isbn, isbn)
        if k in seen:
            continue
        seen.add(k)
        keep.append(i)
        if len(keep) >= n:
            break
    return df.iloc[keep]


def flags_of(b: pd.Series) -> list[str]:
    return [t for t in FLAG_TAGS if bool(b.get(t, False))]


def flag_bits(b: pd.Series) -> int:
    bits = 0
    for t in FLAG_TAGS:
        if bool(b.get(t, False)):
            bits |= 1 << FLAG_CODE[t]
    return bits


def prof_q(b: pd.Series) -> str:
    """막대에 보이는 나이(BAR_AGES, 1~10세)의 비중을 그 안의 최고점 대비 0~35 로 양자화한 10글자 문자열 (막대 표시용)."""
    vals = [float(b.get(f"prof_{a}", 0.0)) for a in BAR_AGES]
    m = max(vals) or 1.0
    return "".join(Q36[min(35, int(round(35 * v / m)))] for v in vals)


def cover_pack(url) -> list:
    url = str(url or "")
    for i, pre in enumerate(COVER_PREFIX):
        if url.startswith(pre):
            return [i, url[len(pre):]]
    return [-1, url]


def cover_short(url) -> str:
    """검색 색인용 표지: 첫 글자가 COVER_PREFIX 번호(0~3), 나머지가 그 뒤 경로. 다른 주소는 '9'+전체 주소, 없으면 ''."""
    i, rest = cover_pack(url)
    return "" if not rest else (f"{i}{rest}" if i >= 0 else f"9{rest}")


def apply_book_overrides(books: pd.DataFrame) -> dict:
    """Keep reviewed covers and introduction credits when exporting fresh library data."""
    rules = json.loads((SITE_DATA / "book-overrides.json").read_text(encoding="utf-8"))
    intros = json.loads((SITE_DATA / "book-intros.json").read_text(encoding="utf-8"))
    titles = books.bookname.fillna("").str.strip().to_dict()
    covers = {}
    for isbn, (title, digest) in rules["covers"].items():
        if titles.get(isbn) != title:
            continue
        if digest and not re.fullmatch("[0-9a-f]{24}", digest):
            raise ValueError(f"Invalid cover hash for {isbn}")
        covers[isbn] = digest
    # An empty hash explicitly clears a cover belonging to a different book.
    urls = {i: f"/AgeShelf/covers/{h[:2]}/{h}.webp" if h else "" for i, h in covers.items()}
    if urls:
        books.loc[list(urls), "bookImageURL"] = list(urls.values())
    written = set()
    for isbn, expected in rules["written"].items():
        entry = intros.get(isbn)
        if entry and entry[0] == titles.get(isbn) and hashlib.sha256(entry[1].encode()).hexdigest()[:24] == expected:
            written.add(isbn)
    books["own_intro"] = books.index.isin(written)
    return covers


def book_card(b: pd.Series) -> dict:
    return {
        "libs": HOLDINGS.get(b.isbn13, []),
        "isbn13": b.isbn13, "title": b.bookname, "authors": b.authors,
        "publisher": b.publisher if (b.publisher or "").strip() else "(출판사 정보 없음)",
        "year": b.publication_year, "cover": b.bookImageURL or "", "detail": b.bookDtlUrl or "",
        "picture": bool(b.is_picture), "total": int(b.total_loans),
        "peak": int(b.peak_age), "band": b.band, "spread": float(b.spread),
        "median": float(b.get("median_age", b.peak_age)),
        "skew": float(b.get("skew", 0.0)), "shape": str(b.get("shape", "")),
        "kdc2": str(b.get("kdc2", "") or ""), "kdc2n": str(b.get("kdc2_name", "") or ""), "kdc1n": str(b.get("kdc1_name", "") or ""),
        "form": str(b.get("form", "") or ""), "pubn": str(b.get("publisher_norm", "") or ""),
        "flags": flags_of(b), "sk": str(b.get("sk", "") or ""),
        "topics": [TOPIC_NAMES[i] for i in (b.get("topics", None) if b.get("topics", None) is not None else [])],
        "kw": json.loads(b["kw"]) if isinstance(b.get("kw", ""), str) and b.get("kw", "") else [],
        "upper": [int(b.get(f"upper_{a}", b[f"loan_{a}"])) for a in ALL_AGES],
        "prof": [float(b[f"prof_{a}"]) for a in ALL_AGES],
        "loans": [int(b[f"loan_{a}"]) for a in ALL_AGES],
        "cents": [float(b.get(f"cent_{a}", 0.0)) for a in ALL_AGES],
        "fits": [round(float(b.get(f"fit_{a}", 0.0)), 1) for a in ALL_AGES],
        "pops": [round(float(b.get(f"pop_{a}", 0.0)), 1) for a in ALL_AGES],
        "obs": [bool(b[f"obs_{a}"]) for a in ALL_AGES],
    }


def write_shards(books: pd.DataFrame, out_dir: Path, nshards: int = 1000, elig: dict | None = None) -> None:
    """전체 도서 상세 데이터를 ISBN 끝 세 자리로 나눈 조각 JSON (public/data/books/NNN.json, 약 90KB).
    elig: ISBN → 비트(ALL_AGES 의 i번째 나이가 추천 후보(age_ranks.fit_rank 있음)면 1<<i). 상세 페이지는 추천도 칸을 이걸로 가린다
    (조각의 cents 는 소수 둘째 자리 반올림이라 0.299 → 0.30 처럼 문턱을 넘어 보이는 나이가 생기므로 다시 판정하지 않는다)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    shards: dict[str, dict] = {f"{i:03d}": {} for i in range(nshards)}
    shards["xxx"] = {}                                # ISBN 끝 세 자리가 숫자가 아닌 예외 (예: '…(2)')
    for b in books.itertuples():
        card = book_card(books.loc[b.isbn13])
        if "own_intro" in books and books.at[b.isbn13, "own_intro"]:
            card["introSource"] = {"kind": "own", "name": "아이의 서재", "url": ""}
        card.pop("upper", None)                       # 조각 용량 절감
        card["prof"] = [round(v, 3) for v in card["prof"]]
        card["cents"] = [round(v, 2) for v in card["cents"]]
        if elig is not None:
            card["elig"] = int(elig.get(b.isbn13, 0))
        tail = str(b.isbn13)[-3:]
        shards[tail if tail.isdigit() else "xxx"][b.isbn13] = card
    total = 0
    for k, v in shards.items():
        p = out_dir / f"{k}.json"
        p.write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        total += p.stat().st_size
    print(f"book shards: {len(books):,} books → {nshards} files, {total / 1024 / 1024:.1f} MB")


def load_year_ranks(src: Path, books: pd.DataFrame) -> pd.DataFrame | None:
    """연도별 대출순(build_years.py, PLAN 10절). 수집한 모든 연도(전년 자료가 없는 첫 해는 변동 없이 순위만) · 사이트 수록 도서·노출 나이만."""
    p = src / "year_ranks.parquet"
    if not p.exists():
        return None
    yr = pd.read_parquet(p)
    yr = yr[yr.isbn13.isin(books.index) & yr.age.isin(SHOW_AGES)]
    return yr if len(yr) else None


def write_years(yr: pd.DataFrame) -> list[int]:
    """public/data/year/{연도}/{나이}.json — 그 해 대출순.
    hy   순위 이력의 연도 (오름차순, 이 파일의 연도 포함)
    rows 순위가 있는 행 [isbn, 그 해 대출, hy 의 연도별 순위…(순위 밖이면 0)] — 같은 책 다른 판은 한 책으로 이어 붙인 순위.
         순위가 없는 행 [isbn, 그 해 대출] — 기본 화면에서 빠지는 '다른 나이 책', 같은 책의 뒤 순서 판.
    카드 정보는 나이 색인(index/{나이}.json)에서 가져오므로 write_age_index 가 이 책들을 색인에 넣어 둔다."""
    out = PUB / "year"
    if out.exists():
        shutil.rmtree(out)
    hy = hist_years(yr)
    hcols = [f"rank_{y}" for y in hy]
    total = 0
    for (y, a), g in yr.groupby(["year", "age"]):
        g = g.sort_values("order")
        rows = [[i, int(ln)] + ([int(v) if pd.notna(v) else 0 for v in h] if pd.notna(rk) else [])
                for i, ln, rk, h in zip(g.isbn13, g.loan, g["rank"], g[hcols].values)]
        d = out / str(int(y))
        d.mkdir(parents=True, exist_ok=True)
        p = d / f"{int(a)}.json"
        p.write_text(json.dumps({"year": int(y), "age": int(a), "n": int(g["rank"].notna().sum()), "hy": hy, "rows": rows},
                                separators=(",", ":")), encoding="utf-8")
        total += p.stat().st_size
    years = sorted((int(y) for y in yr.year.unique()), reverse=True)
    print(f"연도별 대출순: {years} × 나이 {yr.age.nunique()}개 → {total / 1024:.0f} KB")
    return years


def load_perlib(src: Path, books: pd.DataFrame) -> pd.DataFrame | None:
    """도서관당 대출(build_perlib.py, PLAN 11절). 사이트 수록 도서·노출 나이만."""
    p = src / "perlib_ranks.parquet"
    if not p.exists():
        return None
    pl = pd.read_parquet(p)
    pl = pl[pl.isbn13.isin(books.index) & pl.age.isin(SHOW_AGES)]
    return pl if len(pl) else None


def write_perlib(pl: pd.DataFrame) -> dict:
    """public/data/perlib/{나이}.json — 도서관당 대출 순위. 반환: meta 용 요약.
    years    대출을 합친 연도들(오름차순)
    min_libs 묶음별 소장 도서관 수 하한 {book, set} — 희귀 도서를 더한 목록은 RARE_MIN
    book·set 행 [isbn, 창의 대출 합, 연수, 소장 건수, 100곳당 연 대출, 대출순, 판 수, 희귀(1/0)] — 순위순(100곳당 연 대출 내림).
             소장 건수 = 판마다 가진 도서관 수의 합(판 수가 1이면 소장 도서관 수 그대로).
             book = 낱권, set = 전집(한 질당 한 권). 카드 정보는 나이 색인(index/{나이}.json)에서 가져온다."""
    out = PUB / "perlib"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    years = window_years(pl)
    total, counts = 0, {}
    for a, g in pl.groupby("age"):
        doc = {"age": int(a), "years": years, "min_libs": {}}
        for grp in ("book", "set"):
            z = g[g.grp == grp].sort_values("rank")
            rare = z.rare if "rare" in z.columns else pd.Series(False, index=z.index)
            doc["min_libs"][grp] = RARE_MIN if rare.any() else (int(z.floor.iloc[0]) if len(z) else LIBS_MIN)
            doc[grp] = [[i, int(round(ln)), int(y), int(lb), round(float(r), 1), int(k), int(nh), int(bool(rr))]
                        for i, ln, y, lb, r, k, nh, rr in zip(z.isbn13, z.loan3, z.years, z.libs, z.per100, z.loan_rank, z.n_hold, rare)]
        counts[int(a)] = [len(doc["book"]), len(doc["set"])]
        p = out / f"{int(a)}.json"
        p.write_text(json.dumps(doc, separators=(",", ":")), encoding="utf-8")
        total += p.stat().st_size
    print(f"도서관당 대출: {years[0]}~{years[-1]}년 × 나이 {len(counts)}개 → {total / 1024:.0f} KB · [낱권, 전집] "
          + ", ".join(f"{a}세 {c}" for a, c in counts.items()))
    return {"years": years, "min_libs": RARE_MIN if pl.get("rare", pd.Series(False)).any() else LIBS_MIN,
            "cent_min": PERLIB_CENT_MIN}


def write_age_index(a: int, ranks_a: pd.DataFrame, books: pd.DataFrame, extra: set[str] | None = None) -> tuple[dict, dict]:
    """나이 a 의 얇은 색인(후보 전체 + 인기순 상위)과 facet 요약.
    extra: 연도별 대출순·도서관당 대출에 나오는 책. 색인에 없으면 인기순위 0(전 기간 '많이 빌린 책'에는 안 나옴)으로 덧붙인다.
    행: [isbn, 제목, 저자, 출판사idx, 연도, 표지[prefix,rest], 밴드, 중앙나이, 형태코드, 그림책, kdc2, 형태idx,
         성격비트, 추천도, 인기순위, 위치, 대출, 시리즈idx, 비중10자(1~10세), 자격, 주제비트, 작가idx, 판idx]
    시리즈·작가 idx 는 이 색인의 series/authors(이름) 목록 위치, 판idx 가 같은 행은 같은 책의 다른 판.
    셋 다 이 색인 안에 2권 이상인 묶음에만 번호를 주고 나머지는 -1 (한 권짜리 이름까지 실으면 색인이 30% 커진다)."""
    el = ranks_a[ranks_a.fit_rank.notna()].sort_values("fit_rank")
    pop_extra = ranks_a[ranks_a.fit_rank.isna() & ranks_a.pop_rank.notna()].nsmallest(POP_EXTRA, "pop_rank")
    src = pd.concat([el, pop_extra], ignore_index=True)
    if extra:
        add = ranks_a[ranks_a.isbn13.isin(extra - set(src.isbn13))].assign(pop_rank=float("nan"))
        src = pd.concat([src, add], ignore_index=True)
    pubs: dict[str, int] = {}
    pub_names: list[list[str]] = []
    grp = books.loc[src.isbn13, ["ak", "an", "sk", "sn", "wk"]]
    multi = {c: set(grp[c].value_counts().loc[lambda v: v >= 2].index) - {""} for c in ("ak", "sk", "wk")}
    ids: dict[str, dict[str, int]] = {"ak": {}, "sk": {}, "wk": {}}
    names: dict[str, list[str]] = {"ak": [], "sk": []}

    def gid(col: str, key: str, name: str = "") -> int:
        if key not in multi[col]:
            return -1
        d = ids[col]
        if key not in d:
            d[key] = len(d)
            if col in names:
                names[col].append(name)
        return d[key]
    rows = []
    for x in src.itertuples():
        b = books.loc[x.isbn13]
        pn = str(b.get("publisher_norm", "") or "")
        disp = (b.publisher if (b.publisher or "").strip() else "(출판사 정보 없음)")[:20]
        if pn not in pubs:
            pubs[pn] = len(pub_names)
            pub_names.append([pn, disp])
        form = str(b.get("form", "") or "")
        rows.append([
            # 저자는 자르지 않는다: 카드가 책 상세와 같은 규칙(src/lib/biblio.js credits)으로 정리하므로 같은 원문이 필요
            x.isbn13, (b.bookname or "").strip(), (b.authors or "").strip(), pubs[pn], str(b.publication_year or ""),
            cover_pack(b.bookImageURL), b.band, round(float(b.get("median_age", b.peak_age)), 1),
            SHAPE_CODE.get(str(b.get("shape", "")), 0), 1 if bool(b.is_picture) else 0, str(b.get("kdc2", "") or ""),
            FORMS.index(form) if form in FORMS else 4, flag_bits(b),
            round(float(x.fit_score), 1) if pd.notna(x.fit_score) else 0,
            int(x.pop_rank) if pd.notna(x.pop_rank) else 0, round(float(x.cent), 2), int(x.loan_count), gid("sk", b.sk, b.sn), prof_q(b),
            1 if pd.notna(x.fit_rank) else 0, int(b.get("topic_bits", 0) or 0), gid("ak", b.ak, b.an), gid("wk", b.wk),
        ])
    el_works = el[~el.isbn13.map(books.wk).duplicated()]       # facet 개수·후보 수는 같은 책 다른 판을 한 권으로 센다
    elm = el_works.merge(books[["kdc2", "form", "publisher_norm", "topic_bits", *FLAG_TAGS]], left_on="isbn13", right_index=True)
    facets: dict[str, list] = {"kdc2": [], "form": [], "pub": [], "flag": [], "topic": []}
    tb = elm.topic_bits.fillna(0).astype(int).to_numpy()
    for ti, tn in enumerate(TOPIC_NAMES):
        c = int(((tb >> ti) & 1).sum())
        if c:
            facets["topic"].append([ti, tn, c])
    for k2, g in elm[elm.kdc2 != ""].groupby("kdc2"):
        facets["kdc2"].append([k2, KDC2_NAME.get(k2, k2), KDC1_NAME.get(k2[:1], ""), int(len(g))])
    for fm, g in elm.groupby("form"):
        facets["form"].append([fm, int(len(g))])
    for pn, cnt in elm[elm.publisher_norm != ""].publisher_norm.value_counts().head(POOL_PUBLISHERS).items():
        facets["pub"].append([pn, int(cnt)])
    for t in FLAG_TAGS:
        facets["flag"].append([FLAG_CODE[t], t, int(elm[t].astype(bool).sum())])
    # 시리즈 이름은 사이트에서 '이 시리즈만 보기' 필터·주소(ser=이름)로 쓰므로 색인 안에서 겹치지 않게: 겹치면 출판사, 그래도 겹치면 번호
    keys = list(ids["sk"])
    dup = pd.Series(names["sk"], dtype=object).duplicated(keep=False).tolist()
    sub = books.loc[books.sk.isin({k for k, d in zip(keys, dup) if d}), ["sk", "publisher"]]
    sub = sub[sub.publisher.fillna("").astype(str).str.strip() != ""]
    first_pub = sub.groupby("sk").publisher.first().astype(str).str.strip().to_dict()
    seen_names: set[str] = set()
    for i, k in enumerate(keys):
        nm = f"{names['sk'][i]} ({first_pub[k]})" if dup[i] and first_pub.get(k) else names["sk"][i]
        base, j = nm, 2
        while nm in seen_names:
            nm, j = f"{base} {j}", j + 1
        seen_names.add(nm)
        names["sk"][i] = nm
    facets["kdc2"].sort(key=lambda r: (r[0][:1], -r[3]))
    facets["form"].sort(key=lambda r: -r[1])
    index = {"age": a, "n_eligible": int(len(el_works)), "n": len(rows), "pubs": pub_names, "forms": FORMS,
             "cover_prefix": COVER_PREFIX, "ages": BAR_AGES,
             "series": names["sk"], "authors": names["ak"], "rows": rows}
    # 첫 화면 카드의 "같은 작가·시리즈 +N권" 버튼이 색인 카드와 같은 이름(필터 au=·ser= 값)을 쓰도록 키 → 이름
    index["_names"] = {"ak": {k: names["ak"][i] for k, i in ids["ak"].items()}, "sk": {k: names["sk"][i] for k, i in ids["sk"].items()}}
    return index, facets


POP_DEFAULT_CE = 80               # 인기순 첫 화면의 '딱 맞음' 필터(%). 해제했을 때 쓸 전체 색인은 그대로 둔다.


def popular_candidates(index: dict, ranks_a: pd.DataFrame) -> pd.DataFrame:
    """인기순 첫 화면 후보를 색인 행에서 뽑는다. 작가·시리즈를 묶기 전에 기본 적합도 필터를 적용한다.
    인기순위 오름차순(같으면 색인 순서 — 브라우저의 안정 정렬과 같게). 반환: ranks_a 의 행을 그 순서로."""
    cand = [(r[14], k, r[0]) for k, r in enumerate(index["rows"]) if r[14] > 0 and r[15] >= POP_DEFAULT_CE / 100]
    cand.sort()
    by = ranks_a.drop_duplicates("isbn13").set_index("isbn13", drop=False)
    return by.loc[[i for _, _, i in cand]]


def teaser_one_per(el: pd.DataFrame, books: pd.DataFrame, n: int) -> tuple[pd.DataFrame, dict]:
    """첫 화면 카드(나이 페이지는 '많이 빌린 책', 홈 표지 줄은 추천 도서): 사이트 기본값('작가당 1권'·'시리즈당 1권' 켬)을 적용한 앞 n 권과 대표 카드별 숨긴 책 수.
    card.js 의 AgeShelfOnePer 와 같은 규칙이어야 첫 화면과 색인을 불러온 뒤의 목록이 같다:
    후보(el, 목록 순서)에서 같은 책 다른 판(wk)은 앞 한 권 → 같은 작가(ak, 빈 값 제외)·같은 시리즈(sk)는 앞 한 권.
    숨긴 수는 판을 합친 후보 전체에서 그 작가·시리즈 책 수 - 1 (카드의 "같은 작가 책 +N권")."""
    seen_w, works = set(), []
    for i in el.isbn13:
        w = books.at[i, "wk"]
        if w in seen_w:
            continue
        seen_w.add(w)
        works.append(i)
    ak = {i: books.at[i, "ak"] for i in works}
    sk = {i: books.at[i, "sk"] for i in works}
    cnt_a = pd.Series([v for v in ak.values() if v]).value_counts().to_dict()
    cnt_s = pd.Series(list(sk.values())).value_counts().to_dict()
    seen_a, seen_s, keep, more = set(), set(), [], {}
    for i in works:
        a_, s_ = ak[i], sk[i]
        if (a_ and a_ in seen_a) or s_ in seen_s:
            continue
        if a_:
            seen_a.add(a_)
        seen_s.add(s_)
        keep.append(i)
        more[i] = {"a": int(cnt_a[a_]) - 1 if a_ else 0, "s": int(cnt_s[s_]) - 1}
        if len(keep) >= n:
            break
    return el.set_index("isbn13", drop=False).loc[keep], more


_AU_DROP = re.compile(r"(옮긴이|옮김|번역|역자|감수|해설|^역\s*:|\s역$|\(역\)|\[역\])")
_AU_ROLE = r"(?:글·그림|그림·글|글그림|지은이|지음|그린이|글쓴이|엮은이|엮음|원작|그림|글|저자|편저|편|기획|구성|사진|만화|저|작)"
_AU_ROLES = _AU_ROLE + r"(?:\s*[·/]\s*" + _AU_ROLE + r")*"


def author_short(authors) -> str:
    """검색 제목 색인용 저자: 옮긴이·감수는 빼고 '글:'·'그림'·'지음' 같은 역할 말을 지워 이름만 쉼표로 (색인 크기 절감).
    다 지워지면(옮긴이만 있는 책 등) 원문 앞 30자."""
    raw = str(authors or "")
    out = []
    for seg in re.split(r"\s*[;,]\s*", raw):
        seg = seg.strip()
        if not seg or _AU_DROP.search(seg):
            continue
        seg = re.sub(r"^" + _AU_ROLES + r"\s*:\s*", "", seg)
        seg = re.sub(r"\s*[\[(]" + _AU_ROLES + r"[\])]\s*$", "", seg)
        seg = re.sub(r"\s+" + _AU_ROLES + r"\s*$", "", seg)
        if seg:
            out.append(seg)
    return (", ".join(out) or raw)[:30]


def write_search(books: pd.DataFrame) -> int:
    """검색 색인을 셋으로 나눠 쓴다 (2026-12-16: 34MB 한 파일 → 제목 색인을 먼저 받아 바로 보이고, 내용 색인은 나중에 덧붙인다).
      search/title.json   행 = ISBN 순(인접 ISBN 은 같은 출판사·시리즈라 압축이 잘 된다). 열 묶음:
                          i ISBN(앞 행과의 차, 숫자가 아닌 ISBN 은 문자열 그대로), t 제목, a 저자(author_short), p 출판사 번호(pubs),
                          c 총 대출, k kdc2, f 형태 번호(forms), g 성격 비트, o 주제 비트, x 그림책 (+ bands: 카드 조각 b 의 이름표)
      search/card/{k}.json 행 k*SEARCH_CHUNK 부터 SEARCH_CHUNK 행: cv 표지(cover_short), pf 비중 10자(prof_q), y 출판년(0 = 없음),
                          b 추천 연령 번호(bands), au 저자 원문(카드가 biblio.js credits 로 정리해 보인다) — 표시에만 쓰는 값이라 화면에 보이는 결과의 조각만 받는다 (제목 색인 gzip 2MB 이하 유지)
      search/kw.json      r 키워드가 있는 행 번호(앞 값과의 차), kw 키워드 문자열(공백 구분, 가중치 순)
    반환: 수록 도서 수."""
    out = PUB / "search"
    if out.exists():
        shutil.rmtree(out)
    (out / "card").mkdir(parents=True)
    old = PUB / "search_index.json"
    if old.exists():
        old.unlink()
    rows = books if not SEARCH_MAX else books.sort_values("total_loans", ascending=False).head(SEARCH_MAX)
    rows = rows.sort_index()                       # 색인이 isbn13
    pubs: dict[str, int] = {}
    bands: dict[str, int] = {}
    cols: dict[str, list] = {k: [] for k in "itapckfgox"}
    kw_r, kw_w, cv, pf, ys, bs, au = [], [], [], [], [], [], []
    prev, prev_kw = 0, 0
    for n_, b in enumerate(rows.itertuples()):
        row = rows.loc[b.isbn13]
        isbn = str(b.isbn13)
        if isbn.isdigit() and len(isbn) <= 15 and not isbn.startswith("0"):   # 앞자리 0 은 숫자로 바꾸면 사라진다
            cols["i"].append(int(isbn) - prev)
            prev = int(isbn)
        else:
            cols["i"].append(isbn)
        pub = (b.publisher or "").strip()[:15]
        cols["t"].append((b.bookname or "").strip())
        cols["a"].append(author_short(b.authors))
        cols["p"].append(pubs.setdefault(pub, len(pubs)))
        cols["c"].append(int(b.total_loans))
        y = re.sub(r"\D", "", str(b.publication_year or ""))[:4]
        ys.append(int(y) if y else 0)
        bs.append(bands.setdefault(str(b.band or ""), len(bands)))
        cols["k"].append(str(row.get("kdc2", "") or ""))
        form = str(row.get("form", "") or "")
        cols["f"].append(FORMS.index(form) if form in FORMS else 4)
        cols["g"].append(flag_bits(row))
        cols["o"].append(int(row.get("topic_bits", 0) or 0))
        cols["x"].append(1 if bool(b.is_picture) else 0)
        cv.append(cover_short(b.bookImageURL))
        au.append(str(b.authors or "").strip())
        pf.append(prof_q(row))
        kw = " ".join(w for w, _ in (json.loads(row["kw"]) if row.get("kw", "") else []))
        if kw:
            kw_r.append(n_ - prev_kw)
            prev_kw = n_
            kw_w.append(kw)

    def dump(path: Path, obj) -> int:
        path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        return path.stat().st_size
    n = len(rows)
    t_size = dump(out / "title.json", {"n": n, "chunk": SEARCH_CHUNK, "cover_prefix": COVER_PREFIX, "forms": FORMS,
                                       "pubs": list(pubs), "bands": list(bands), **cols})
    c_size = sum(dump(out / "card" / f"{k}.json", {"cv": cv[s:s + SEARCH_CHUNK], "pf": pf[s:s + SEARCH_CHUNK],
                                                                 "y": ys[s:s + SEARCH_CHUNK], "b": bs[s:s + SEARCH_CHUNK],
                                                                 "au": au[s:s + SEARCH_CHUNK]})
                 for k, s in enumerate(range(0, n, SEARCH_CHUNK)))
    k_size = dump(out / "kw.json", {"r": kw_r, "kw": kw_w})
    print(f"검색 색인: {n:,}권 · 제목 {t_size / 1e6:.1f} MB · 카드 {(n + SEARCH_CHUNK - 1) // SEARCH_CHUNK}조각 {c_size / 1e6:.1f} MB · "
          f"내용(키워드 {len(kw_w):,}권) {k_size / 1e6:.1f} MB → site/public/data/search/")
    return n


def export_holdings(src: Path, keep: set[str] | None = None) -> dict:
    """도서관 디렉터리(libs.json)와 도서관별 소장 ISBN 파일(libs/{code}.json). 반환: meta 용 요약."""
    global HOLDINGS
    hp, lp = src / "holdings.parquet", src / "libs.parquet"
    if not hp.exists() or not lp.exists():
        return {"regions": [], "n_books": 0, "n_libs": 0}
    h = pd.read_parquet(hp)
    h = h[h.libCode.astype(str) != ""]
    if keep is not None:
        h = h[h.isbn13.isin(keep)]
    libs = pd.read_parquet(lp)
    regions = sorted(pd.read_parquet(hp).region.astype(str).unique())
    HOLDINGS = h.groupby("isbn13")["libCode"].apply(lambda s: sorted(set(s.astype(str)))).to_dict()
    by_lib = h.groupby("libCode")["isbn13"].apply(lambda s: sorted(set(s))).to_dict()
    d = PUB / "libs"
    d.mkdir(parents=True, exist_ok=True)
    for code, isbns in by_lib.items():
        (d / f"{code}.json").write_text(json.dumps({"n": len(isbns), "isbns": isbns}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    def s_(v):
        return "" if v is None or (isinstance(v, float) and pd.isna(v)) else str(v)
    # 홈페이지별 '이 책 검색' URL (scripts/lib_search.py / lib_search_browse.py 가 검증한 것).
    # {q}=ISBN13, {t}=제목 자리표시자가 있으면 검색 결과로 바로 가는 템플릿, 없으면 검색 페이지(제목을 복사해 붙여 넣게 안내).
    ls_p = ROOT / "data" / "lib_search.json"
    ls = json.load(open(ls_p, encoding="utf-8")) if ls_p.exists() else {}

    def search_of(home: str, code: str = "") -> str:
        # 도서관 코드 단위 지정("lib:<코드>")이 홈페이지 단위보다 우선(한 홈페이지를 여러 도서관이 공유하거나 옛 주소가 죽은 경우)
        r = ls.get(f"lib:{code}") or ls.get(home.strip()) or {}
        return r.get("url") or "" if r.get("ok") else (r.get("page") or "")
    rows = []
    for x in libs.itertuples():
        rows.append([str(x.libCode), s_(x.libName), s_(x.address), None if pd.isna(x.latitude) else round(float(x.latitude), 5),
                     None if pd.isna(x.longitude) else round(float(x.longitude), 5), str(x.region), s_(x.homepage),
                     s_(x.operatingTime), s_(x.closed), int(len(by_lib.get(str(x.libCode), []))), search_of(s_(x.homepage), str(x.libCode))])
    n_search = sum(1 for r in rows if r[10] and ("{q}" in r[10] or "{t}" in r[10]))   # POST 템플릿("POST enc action k={t}")도 포함
    n_page = sum(1 for r in rows if r[10]) - n_search
    print(f"검색 링크: 결과로 바로 {n_search:,}곳, 검색 페이지만 {n_page:,}곳, 없음 {len(rows)-n_search-n_page:,}곳")
    (PUB / "libs.json").write_text(json.dumps({"fields": ["code", "name", "addr", "lat", "lon", "region", "home", "hours", "closed", "n", "search"],
                                                "regions": regions, "libs": rows}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    by_region = {r: int(g.isbn13.nunique()) for r, g in h.groupby(h.region.astype(str))}
    print(f"holdings: 책 {len(HOLDINGS):,}권, 도서관 {len(by_lib):,}곳(소장 파일), 디렉터리 {len(rows):,}곳, "
          + "지역별 " + ", ".join(f"{REGION_NAMES.get(r, r)} {n:,}권" for r, n in sorted(by_region.items())))
    return {"regions": regions, "n_books": len(HOLDINGS), "n_libs": len(by_lib), "by_region": by_region}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample", action="store_true")
    ap.add_argument("--top", type=int, default=TOP_N)
    ap.add_argument("--years-only", "--perlib-only", dest="years_only", action="store_true",
                    help="연도별 대출순·도서관당 대출만 반영: 나이 색인(index)·연도 파일(year)·도서관당 파일(perlib)·"
                         "meta 의 years/perlib/build 만 다시 쓰고 상세 조각·소장 파일·검색 색인·첫 화면 카드는 건드리지 않는다")
    ap.add_argument("--search-only", action="store_true", help="검색 색인(search/)과 search_meta 만 다시 쓴다")
    args = ap.parse_args()
    src = ROOT / "data" / ("sample" if args.sample else "processed")
    books = pd.read_parquet(src / "books_metrics.parquet").set_index("isbn13", drop=False)
    n_all = len(books)
    books = books[books.total_loans >= SITE_MIN_TOTAL].copy()
    if not args.sample:
        shelf_covers = apply_book_overrides(books)
        if not args.search_only and not args.years_only:
            PUB.mkdir(parents=True, exist_ok=True)
            (PUB / "shelf-covers.json").write_text(json.dumps(shelf_covers, separators=(",", ":")), encoding="utf-8")
    ranks = pd.read_parquet(src / "age_ranks.parquet")
    ranks = ranks[ranks.isbn13.isin(books.index)]
    print(f"수록 하한 총 대출 {SITE_MIN_TOTAL}건: {n_all:,} → {len(books):,}권")
    # 같은 작가의 표기 변종(구도/쿠도 노리코 등)을 대표 표기로: 카드·상세·검색의 저자 문자열과 작가당 1권 키가 모두 이걸 쓴다
    amap = author_alias_map(books.authors)
    before = books.authors.fillna("").astype(str)
    books["authors"] = unify_authors(books.authors, amap)
    print(f"작가 표기 통일: 변종 {len(amap)}개 → 대표 {len(set(amap.values()))}개, 저자 칸이 바뀐 책 {(before != books.authors).sum():,}권")
    holdings_meta = {}
    if not args.years_only and not args.search_only:
        # 이전 빌드의 조각·소장 파일이 남지 않도록 비운다
        for d in (PUB / "books", PUB / "libs"):
            if d.exists():
                shutil.rmtree(d)
        holdings_meta = export_holdings(src, set(books.index))
    tags_p = src / "book_tags.parquet"
    if tags_p.exists():
        tags = pd.read_parquet(tags_p).set_index("isbn13")
        books = books.join(tags.drop(columns=[c for c in tags.columns if c in books.columns]))
    for c in ("kdc2", "kdc2_name", "kdc1_name", "form", "publisher_norm"):
        if c not in books.columns:
            books[c] = ""
        books[c] = books[c].fillna("")
    for t in FLAG_TAGS:
        if t not in books.columns:
            books[t] = False
        books[t] = books[t].fillna(False).astype(bool)
    tp_p = src / "book_topics.parquet"
    if tp_p.exists():
        tp = pd.read_parquet(tp_p).set_index("isbn13")[["topics", "topic_bits", "kw"]]
        books = books.join(tp)
        books["topics"] = books["topics"].apply(lambda v: list(v) if v is not None and not (isinstance(v, float)) else [])
    else:
        books["topics"] = [[] for _ in range(len(books))]
        books["topic_bits"] = 0
        books["kw"] = ""
    books["topic_bits"] = books["topic_bits"].fillna(0).astype(int)
    books["kw"] = books["kw"].fillna("")
    books = books.join(build_groups(books, amap={}))   # ak/an 대표 작가, wk 같은 책 다른 판, sk/sn 시리즈 (저자는 위에서 이미 통일)
    print(f"묶음: 작가 {books.ak[books.ak != ''].nunique():,}명 · 판 묶음 {books.wk.nunique():,}(도서 {len(books):,}) · 시리즈 {books.sk.nunique():,}")
    global ALL_AGES
    ALL_AGES = sorted(int(c[5:]) for c in books.columns if c.startswith("prof_"))
    if args.search_only:
        n_search = write_search(books)
        (SITE_DATA / "search_meta.json").write_text(json.dumps({"n": n_search}), encoding="utf-8")
        return
    show = [a for a in SHOW_AGES if a in ALL_AGES]

    (SITE_DATA / "ages").mkdir(parents=True, exist_ok=True)
    (PUB / "index").mkdir(parents=True, exist_ok=True)
    used: set[str] = set()
    yr = load_year_ranks(src, books)
    pl = load_perlib(src, books)

    def write_index(a: int, r: pd.DataFrame) -> tuple[dict, dict]:
        extra = (set(yr[yr.age == a].isbn13) if yr is not None else set()) | (set(pl[pl.age == a].isbn13) if pl is not None else set())
        index, facets = write_age_index(a, r, books, extra or None)
        pp = PUB / "index" / f"{a}.json"
        text = json.dumps({k: v for k, v in index.items() if k != "_names"}, ensure_ascii=False, separators=(",", ":"))
        for attempt in range(5):                   # Windows 에서 백신·색인기가 잠깐 파일을 잡으면 Errno 22 → 잠시 뒤 다시
            try:
                pp.write_text(text, encoding="utf-8")
                break
            except OSError:
                if attempt == 4:
                    raise
                import time
                time.sleep(2)
        print(f"  {a}세 색인 {index['n']:,}행 (후보 {index['n_eligible']:,}) {pp.stat().st_size / 1024 / 1024:.1f} MB, "
              f"facet kdc2 {len(facets['kdc2'])} / 출판사 {len(facets['pub'])}")
        return index, facets

    if args.years_only:
        for a in show:
            write_index(a, ranks[ranks.age == a])
        meta_p = SITE_DATA / "meta.json"
        meta = json.loads(meta_p.read_text(encoding="utf-8"))
        meta["years"] = write_years(yr) if yr is not None else []
        meta["year_min_loans"] = MIN_YEAR_LOANS
        meta["perlib"] = write_perlib(pl) if pl is not None else None
        meta["build"] = dt.datetime.now().strftime("%Y%m%d%H%M%S")      # 색인이 바뀌었으니 캐시 버전을 올린다
        meta_p.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"export(연도별·도서관당만) → 연도 {meta['years']}, 도서관당 {meta['perlib']}, build {meta['build']}")
        return
    for a in show:
        r = ranks[ranks.age == a]
        pop = dedupe_editions(r[r.observed].nsmallest(args.top * 3, "pop_rank"), books.wk, args.top)
        fit = dedupe_editions(r[r.fit_rank.notna()].nsmallest(args.top * 3, "fit_rank"), books.wk, args.top)

        def rows(df, more=None):
            out = []
            for _, x in df.iterrows():
                c = book_card(books.loc[x.isbn13]); c["loan_count"] = int(x.loan_count)
                c["cent"] = round(float(x.get("cent", 0.0)), 2)     # 색인 행과 같은 반올림 → 카드의 적합도 %가 색인 카드와 같다
                c["fit"] = float(x.fit_score); c["observed"] = bool(x.observed)
                if more is not None:
                    c["more"] = more[x.isbn13]
                    c["an"] = names["ak"].get(books.at[x.isbn13, "ak"], "")
                    c["sn"] = names["sk"].get(books.at[x.isbn13, "sk"], "")
                out.append(c)
            return out
        used.update(pop.isbn13); used.update(fit.isbn13)          # 상세 대상 집계(n_books_site)는 300권 기준으로 유지
        # fit: 홈 나이별 표지 줄(추천 도서 상위). pop: 나이 페이지 첫 화면(기본 탭 '많이 빌린 책', 전체 기간)
        teaser, more = teaser_one_per(r[r.fit_rank.notna()].sort_values("fit_rank"), books, TEASER_N)
        index, facets = write_index(a, r)
        names = index["_names"]
        pop_teaser, pop_more = teaser_one_per(popular_candidates(index, r), books, TEASER_N)
        payload = {"age": a, "fit": rows(teaser, more), "pop": rows(pop_teaser, pop_more), "pop_ce": POP_DEFAULT_CE, "facets": facets,
                   "n_eligible": index["n_eligible"], "n_index": index["n"]}
        (SITE_DATA / "ages" / f"{a}.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    old_books = SITE_DATA / "books.json"            # 개월 수 페이지(2026-12-16 삭제)만 쓰던 풀
    if old_books.exists():
        old_books.unlink()

    n_search = write_search(books)
    ai = {a: i for i, a in enumerate(ALL_AGES)}
    er = ranks[ranks.fit_rank.notna() & ranks.age.isin(ai)]
    elig = (er.age.map(lambda a: 1 << ai[a])).groupby(er.isbn13).sum().astype(int).to_dict()
    write_shards(books, PUB / "books", elig=elig)
    (SITE_DATA / "search_meta.json").write_text(json.dumps({"n": n_search}), encoding="utf-8")

    meta = {"generated": dt.date.today().isoformat(), "build": dt.datetime.now().strftime("%Y%m%d%H%M%S"), "sample": args.sample, "ages": show,
            "labels": {str(a): AGE_LABELS.get(a, f"{a}세") for a in show},
            "profile_ages": ALL_AGES, "bar_ages": [a for a in BAR_AGES if a in ALL_AGES], "n_books_total": int(len(books)), "n_books_site": len(used), "site_min_total": SITE_MIN_TOTAL,
            "cent_min": CENT_MIN, "min_loans": MIN_LOANS_AT_AGE, "gamma": GAMMA, "w_cent": W_CENT, "w_pop": W_POP,
            "kdc2_names": KDC2_NAME, "kdc1_names": KDC1_NAME, "flag_tags": FLAG_TAGS, "topics": TOPIC_NAMES,
            "n_keywords": int((books["kw"] != "").sum()),
            "forms": FORMS, "teaser_n": TEASER_N,
            "years": write_years(yr) if yr is not None else [], "year_min_loans": MIN_YEAR_LOANS,
            "perlib": write_perlib(pl) if pl is not None else None,
            "holdings": holdings_meta, "region_names": REGION_NAMES,
            "source": "도서관정보나루(data4library.kr) 공공도서관 대출 데이터, 전국, 2016~"}
    (SITE_DATA / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"export → {SITE_DATA}  ages={len(show)}  books={len(used)}  sample={args.sample}")


if __name__ == "__main__":
    main()
