"""books_metrics / age_ranks / book_tags / holdings → 사이트 데이터

  site/src/data/meta.json, ages/{a}.json(첫 화면 60권 + 필터 facet), books.json(개월 수 페이지 풀: 나이별 상위 300권 합집합)
  상세 페이지는 정적 생성 없이 /b/?isbn= 이 조각(books/NNN.json)에서 그린다 (2026-09-10 완전 전환)
  site/public/data/index/{a}.json   나이별 얇은 색인: 후보 전체 + 인기순 상위 (필터·정렬·더 보기용)
  site/public/data/search_index.json 검색 색인(전체 도서, 압축 행)
  site/public/data/books/NNN.json   전체 상세 조각,  libs.json / libs/{code}.json 소장 정보
  site/public/data/year/{연도}/{나이}.json 연도별 대출순,  perlib/{나이}.json 도서관당 대출 (둘 다 카드 정보는 나이 색인에서)

실행: python scripts/export_site.py            # data/processed 사용
      python scripts/export_site.py --sample   # data/sample (합성) 사용
"""
from __future__ import annotations

import argparse
import datetime as dt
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
from groups import build_groups  # noqa: E402
from build_years import MIN_YEAR_LOANS, hist_years  # noqa: E402
from build_perlib import LIBS_MIN, RARE_MIN, window_years  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8")
ROOT = Path(__file__).resolve().parents[1]
SITE_DATA = ROOT / "site" / "src" / "data"
PUB = ROOT / "site" / "public" / "data"
SHOW_AGES = list(range(1, 8))     # 사이트 노출 1~7세 (0세 코호트는 기관 대출 오염으로 제외, 1세를 "0~1세"로 표기)
AGE_LABELS = {1: "0~1세"}
ALL_AGES = list(range(1, 14))     # 프로필 막대 (실제로는 books 컬럼에서 재계산)
TOP_N = 300                       # 나이별 fit/pop 각 300권 → books.json(개월 수 페이지 풀)에 포함
TEASER_N = 60                     # 나이 페이지 HTML 에 박는 첫 화면 카드 수 (나머지는 색인에서 클라이언트가 그림)
POP_EXTRA = 3000                  # 색인에 추가로 넣는 인기순 상위(자격 미달 포함)
SEARCH_MAX = None                 # 검색 색인 도서 수 (None = 전체)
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
    """나이별 비중(0~1)을 최고점 대비 0~35 로 양자화한 13글자 문자열 (막대 표시용)."""
    vals = [float(b[f"prof_{a}"]) for a in ALL_AGES]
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
        "lifts": [float(b[f"lift_{a}"]) for a in ALL_AGES],
        "cents": [float(b.get(f"cent_{a}", 0.0)) for a in ALL_AGES],
        "specs": [float(b.get(f"spec_{a}", 0.0)) for a in ALL_AGES],
        "fits": [round(float(b.get(f"fit_{a}", 0.0)), 1) for a in ALL_AGES],
        "pops": [round(float(b.get(f"pop_{a}", 0.0)), 1) for a in ALL_AGES],
        "obs": [bool(b[f"obs_{a}"]) for a in ALL_AGES],
    }


def write_shards(books: pd.DataFrame, out_dir: Path, nshards: int = 1000) -> None:
    """전체 도서 상세 데이터를 ISBN 끝 세 자리로 나눈 조각 JSON (public/data/books/NNN.json, 약 90KB)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    shards: dict[str, dict] = {f"{i:03d}": {} for i in range(nshards)}
    shards["xxx"] = {}                                # ISBN 끝 세 자리가 숫자가 아닌 예외 (예: '…(2)')
    for b in books.itertuples():
        card = book_card(books.loc[b.isbn13])
        card.pop("upper", None)                       # 조각 용량 절감
        card["prof"] = [round(v, 3) for v in card["prof"]]
        card["cents"] = [round(v, 2) for v in card["cents"]]
        card["specs"] = [round(v, 1) for v in card["specs"]]
        card["lifts"] = [round(v, 2) for v in card["lifts"]]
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
    return {"years": years, "min_libs": RARE_MIN if pl.get("rare", pd.Series(False)).any() else LIBS_MIN}


def write_age_index(a: int, ranks_a: pd.DataFrame, books: pd.DataFrame, extra: set[str] | None = None) -> tuple[dict, dict]:
    """나이 a 의 얇은 색인(후보 전체 + 인기순 상위)과 facet 요약.
    extra: 연도별 대출순·도서관당 대출에 나오는 책. 색인에 없으면 인기순위 0(전 기간 '많이 빌린 책'에는 안 나옴)으로 덧붙인다.
    행: [isbn, 제목, 저자, 출판사idx, 연도, 표지[prefix,rest], 밴드, 중앙나이, 형태코드, 그림책, kdc2, 형태idx,
         성격비트, 추천도, 인기순위, 위치, 대출, 시리즈idx, 비중13자, 자격, 주제비트, 작가idx, 판idx]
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
            x.isbn13, (b.bookname or "").strip(), (b.authors or "")[:30], pubs[pn], str(b.publication_year or ""),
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
             "cover_prefix": COVER_PREFIX, "ages": ALL_AGES,
             "series": names["sk"], "authors": names["ak"], "rows": rows}
    return index, facets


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
    args = ap.parse_args()
    src = ROOT / "data" / ("sample" if args.sample else "processed")
    books = pd.read_parquet(src / "books_metrics.parquet").set_index("isbn13", drop=False)
    n_all = len(books)
    books = books[books.total_loans >= SITE_MIN_TOTAL]
    ranks = pd.read_parquet(src / "age_ranks.parquet")
    ranks = ranks[ranks.isbn13.isin(books.index)]
    print(f"수록 하한 총 대출 {SITE_MIN_TOTAL}건: {n_all:,} → {len(books):,}권")
    holdings_meta = {}
    if not args.years_only:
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
    books = books.join(build_groups(books))         # ak/an 대표 작가, wk 같은 책 다른 판, sk/sn 시리즈
    print(f"묶음: 작가 {books.ak[books.ak != ''].nunique():,}명 · 판 묶음 {books.wk.nunique():,}(도서 {len(books):,}) · 시리즈 {books.sk.nunique():,}")
    global ALL_AGES
    ALL_AGES = sorted(int(c[5:]) for c in books.columns if c.startswith("prof_"))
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
        pp.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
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

        def rows(df):
            out = []
            for _, x in df.iterrows():
                c = book_card(books.loc[x.isbn13]); c["loan_count"] = int(x.loan_count); c["lift"] = float(x.lift)
                c["cent"] = float(x.get("cent", 0.0)); c["spec"] = float(x.get("spec", 0.0))
                c["fit"] = float(x.fit_score); c["observed"] = bool(x.observed); out.append(c); used.add(x.isbn13)
            return out
        fit_rows, pop_rows = rows(fit), rows(pop)          # used(상세 페이지 대상)은 300권 기준으로 유지
        index, facets = write_index(a, r)
        payload = {"age": a, "popular": pop_rows[:TEASER_N], "fit": fit_rows[:TEASER_N], "facets": facets,
                   "n_eligible": index["n_eligible"], "n_index": index["n"]}
        (SITE_DATA / "ages" / f"{a}.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")

    detail = {i: book_card(books.loc[i]) for i in sorted(used)}
    (SITE_DATA / "books.json").write_text(json.dumps(detail, ensure_ascii=False), encoding="utf-8")

    # 검색 색인(전체 도서, 압축 행): [isbn, 제목, 저자, 출판사, 연도, 밴드, peak, 총대출, 상세페이지, 그림책, kdc2, 형태idx, 성격비트, 비중13자, 주제비트, 키워드문자열, 표지]
    idx = []
    top_books = books.sort_values("total_loans", ascending=False)
    if SEARCH_MAX:
        top_books = top_books.head(SEARCH_MAX)
    for b in top_books.itertuples():
        row = books.loc[b.isbn13]
        form = str(row.get("form", "") or "")
        idx.append([b.isbn13, (b.bookname or "").strip(), (b.authors or "")[:30], (b.publisher or "")[:15],
                    str(b.publication_year or ""), b.band, int(b.peak_age), int(b.total_loans),
                    1 if b.isbn13 in used else 0, 1 if bool(b.is_picture) else 0,
                    str(row.get("kdc2", "") or ""), FORMS.index(form) if form in FORMS else 4, flag_bits(row), prof_q(row),
                    int(row.get("topic_bits", 0) or 0), " ".join(w for w, _ in (json.loads(row["kw"]) if row.get("kw", "") else [])),
                    cover_short(b.bookImageURL)])
    PUB.mkdir(parents=True, exist_ok=True)
    (PUB / "search_index.json").write_text(json.dumps(idx, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    write_shards(books, PUB / "books")
    (SITE_DATA / "search_meta.json").write_text(json.dumps({"n": len(idx)}), encoding="utf-8")
    print(f"search index: {len(idx):,} books, {(PUB / 'search_index.json').stat().st_size / 1024 / 1024:.1f} MB → site/public/data/")

    meta = {"generated": dt.date.today().isoformat(), "build": dt.datetime.now().strftime("%Y%m%d%H%M%S"), "sample": args.sample, "ages": show,
            "labels": {str(a): AGE_LABELS.get(a, f"{a}세") for a in show},
            "profile_ages": ALL_AGES, "n_books_total": int(len(books)), "n_books_site": len(used), "site_min_total": SITE_MIN_TOTAL,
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
