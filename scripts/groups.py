"""작가·시리즈·판 묶음 키 (사이트의 '작가당 1권'·'시리즈당 1권'·같은 책 다른 판 합치기용)

  author_key  저자 칸("글: 고대영 ;그림: 김영진", "트롤 글·그림 ;김정화 옮김")에서 대표 작가 한 명.
              옮긴이·감수는 버리고, 글 작가(또는 역할 표기 없는 첫 이름)를 우선, 없으면 그림 작가.
  work id     같은 책 다른 판: 정규화 제목 + 권차 + 대표 작가 (작가가 없으면 출판사). 사이트에서는 항상 한 권만 보인다.
  series id   책마다 하나, 위에서부터 먼저 해당하는 것:
              0) SERIES_ALIAS (손으로 묶은 시리즈·캐릭터 세계관·Why?)
              1) 제목 표지  "(시리즈명) …", "시리즈명 :부제", "시리즈명 3 - 부제" → 시리즈명 + 출판사(없으면 작가)
              2) 전집(부가기호 2번째 자리 4) → ISBN 앞 9자리 + 출판년 + 부가기호 (권마다 작가가 다른 세트)
                 단, 작가가 제각각인 출판사 컬렉션으로 판정되면 같은 작가 책끼리만 (c:ISBN 앞 9자리|작가)
              3) 끝 권 번호를 뗀 제목 + 대표 작가(없으면 출판사)  — 1권·2권…, 같은 책 다른 판
              그림책·단행본은 출판사·연도만 같다고 묶지 않는다 (예: 책읽는곰 그림책 '알사탕'·'왜냐면…' 은 별개)
  작가 표기 통일  unify_authors: 구도/쿠도 노리코처럼 갈라진 외국 작가 표기와 AUTHOR_ALIAS 의 변종을 대표 표기로.

실행(점검): python scripts/groups.py [--sample]
"""
from __future__ import annotations

import re

import pandas as pd

# 역할 표기 → 등급 (작은 값이 대표 작가 우선)
AUTHOR, NONE, ILLUS, DROP = 0, 0, 1, 9
ROLE_DROP = ("옮", "번역", "역자", "감수", "해설", "추천", "교정")
ROLE_ILLUS = ("그림", "그린", "일러스트", "사진", "채색", "꾸밈")
ROLE_AUTHOR = ("글", "지음", "지은", "저", "원작", "만화", "엮", "편", "구성", "기획", "각색", "스토리", "작")
ROLE_WORDS = sorted({"글", "그림", "글·그림", "그림·글", "글그림", "지음", "지은이", "저", "저자", "글쓴이", "원작", "원저", "만화", "엮음", "엮은이",
                     "편", "편저", "편집", "구성", "기획", "각색", "옮김", "옮긴이", "번역", "역", "역자", "감수", "해설", "그린이", "일러스트",
                     "사진", "채색", "꾸밈", "스토리", "작", "공저", "공편", "외", "씀", "시", "동시", "동화"}, key=len, reverse=True)
_ROLE_ALT = "|".join(re.escape(w) for w in ROLE_WORDS)
# "존 버닝햄 글 그림", "박연철 글. 그림"처럼 역할 말이 띄어쓰기·마침표로 이어져도 이름에서 뗀다 (2026-12-16: '존 버닝햄 글'이 따로 작가가 되던 문제)
_ROLE_TAIL = re.compile(r"\s+(?:" + _ROLE_ALT + r")(?:(?:\s*[·・ㆍ/.]\s*|\s+)(?:" + _ROLE_ALT + r"))*\.?$")
_GENERIC = {"", "편집부", "편집팀", "편집실", "기획", "글", "그림", "외", "작자미상", "미상", "저자미상"}


def _role_rank(role: str) -> int:
    if not role:
        return NONE
    if any(w in role for w in ROLE_DROP) or role in ("역",):
        return DROP
    if any(w in role for w in ROLE_AUTHOR) and not role.startswith(("그림", "그린")):
        return AUTHOR
    if any(w in role for w in ROLE_ILLUS):
        return ILLUS
    return AUTHOR


def _clean_name(s: str) -> str:
    s = re.sub(r"\[[^\]]*\]|\([^)]*\)|<[^>]*>", " ", s)
    s = re.sub(r"\s+(외|등)\s*\d*\s*(명|인)?$", "", s.strip())
    s = re.sub(r"\s*편집부$|\s*편집팀$|\s*편집실$", "", s.strip())
    return re.sub(r"\s+", " ", s).strip(" .·,")


def parse_author(authors) -> tuple[str, str]:
    """저자 칸 → (키, 표시 이름). 키는 공백·기호를 지운 소문자, 대표 작가를 못 찾으면 ('', '')."""
    best = None
    for gi, grp in enumerate(str(authors or "").split(";")):
        carry = ""
        for si, seg in enumerate(grp.split(",")):
            seg = seg.strip()
            if not seg:
                continue
            role = ""
            m = re.match(r"^([가-힣·・ㆍ/\s]{1,8})\s*:\s*(.*)$", seg)
            if m:
                role, seg = re.sub(r"\s+", "", m.group(1)), m.group(2)
            br = re.findall(r"[\[(]([가-힣·・ㆍ/]{1,6})[\])]", seg)
            if not role and br:
                role = br[-1]
            m = _ROLE_TAIL.search(seg)
            if m:
                role = role or re.sub(r"\s+", "", m.group(0))
                seg = seg[:m.start()]
            role = role or carry
            carry = role
            name = _clean_name(seg)
            key = re.sub(r"[^0-9a-z가-힣ぁ-んァ-ン一-龥]", "", name.lower())
            if key in _GENERIC:
                continue
            rank = _role_rank(role)
            if rank == DROP:
                continue
            cand = (rank, gi, si, key, name)
            if best is None or cand < best:
                best = cand
    return (best[3], best[4]) if best else ("", "")


def _norm(t: str) -> str:
    return re.sub(r"[^0-9a-z가-힣ぁ-んァ-ン一-龥]", "", str(t or "").lower())


def _strip_vol(t: str) -> str:
    return re.sub(r"[\s.\-]*(제?\s*\d+\s*(권|편|부|호)?|[ivx]+)$", "", t.strip(), flags=re.I).strip()


def title_heads(title) -> tuple[str, str]:
    """제목 → (시리즈 표지, 표지 없는 제목) 원문(권 번호만 뗌). 해당 없으면 ''.
    "(추리 천재) 엉덩이 탐정" → ("추리 천재", ""), "마법천자문 3 - 비춰라" → ("마법천자문", ""), "설민석의 한국사 대모험" → ("", 같은 제목)."""
    t = str(title or "").strip()
    m = re.match(r"^[(\[]([^)\]]{2,})[)\]]\s*(.*)$", t)
    if m:
        return _strip_vol(m.group(1)), ""
    parts = re.split(r"\s*[:=]\s*|\s+-\s+", t, maxsplit=1)
    if len(parts) == 2 and len(_norm(parts[0])) >= 2:
        return _strip_vol(parts[0]), ""
    return "", _strip_vol(t)


# ── 작가 표기 통일 ────────────────────────────────────────────────────────────────
# 같은 사람이 책마다 다르게 적힌 경우(구도/쿠도 노리코, 요시타게/요시타케 신스케)를 한 표기로 모은다. 작가당 1권의 작가 키와
# 화면(카드·상세·검색)의 저자 문자열 모두에 쓴다 (export_site 가 authors 를 unify_authors 결과로 바꾼다). 2026-12-16 사용자 결정.
#   1) 띄어 쓴 외국 이름(4음절 이상)은 탁음·격음(가/카, 다/타, 지/치…), 쓰/츠, 된소리, ㅐ/ㅔ 차이를 무시하고 같은 이름으로 본다.
#      한국 이름은 비슷해도 다른 사람이 많아(허은미/허은실, 김세실/김예실, 안미란/안미연…) 이 규칙을 쓰지 않는다.
#   2) 그 밖의 확실한 변종은 AUTHOR_ALIAS 로 손으로 잇는다.
#   대표 표기는 된소리(띠나·뻬뜨르…)가 없는 표기 가운데 대표 작가로 가장 많이 쓰인 표기 (같으면 먼저 오는 표기).
AUTHOR_ALIAS: dict[str, str] = {
    "이사카와 고우지": "이시카와 고우지",        # 오타 (石川浩二)
    "윌리엄 스테이그": "윌리엄 스타이그",
    "줄리아 도널슨": "줄리아 도널드슨",
    "토머스 볼핀치": "토머스 불핀치",
    "토마스 불핀치": "토머스 불핀치",
    "에이미 크루즈 로렌탈": "에이미 크루즈 로젠탈",   # 오타
    "미카엘 엔데": "미하엘 엔데",
    "생택쥐페리": "생텍쥐페리",
    "브리타 테큰트럽": "브리타 테켄트럽",
    "베르너 홀츠바르프": "베르너 홀츠바르트",     # 오타
    "엘란 델랑어": "엘런 델랑어",
    "감남중": "김남중",                       # 오타 (『이븐바투타의 길고 긴 여행』)
}
_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
_JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
_CHO_MAP = {"ㅋ": "ㄱ", "ㅌ": "ㄷ", "ㅍ": "ㅂ", "ㅊ": "ㅈ", "ㅆ": "ㅅ", "ㄲ": "ㄱ", "ㄸ": "ㄷ", "ㅃ": "ㅂ", "ㅉ": "ㅈ"}
_JUNG_MAP = {"ㅐ": "ㅔ", "ㅒ": "ㅖ"}


def _phon_key(name: str) -> str:
    """외국 이름 표기 변종을 하나로 모으는 키: 쓰→츠, 초성 격음·된소리→평음, ㅐ→ㅔ, 공백 무시."""
    out = []
    for ch in name.replace("쓰", "츠"):
        o = ord(ch) - 0xAC00
        if 0 <= o < 11172:
            c, j, t = o // 588, (o % 588) // 28, o % 28
            out.append(_CHO_MAP.get(_CHO[c], _CHO[c]) + _JUNG_MAP.get(_JUNG[j], _JUNG[j]) + (str(t) if t else ""))
        elif not ch.isspace():
            out.append(ch)
    return "".join(out)


def _tense(name: str) -> bool:
    """된소리(ㄲㄸㅃㅉ, '쓰' 밖의 ㅆ) 초성이 있는 표기 — 외래어 표기법에 없는 꼴이라 대표 표기에서 뒤로 미룬다."""
    for ch in name:
        o = ord(ch) - 0xAC00
        if 0 <= o < 11172 and _CHO[o // 588] in "ㄲㄸㅃㅉㅆ" and ch != "쓰":
            return True
    return False


def author_alias_map(authors: pd.Series) -> dict[str, str]:
    """저자 칸들 → {바꿀 표기: 대표 표기}. 대표 작가로 뽑힌 이름만 본다(옮긴이·감수 등은 대상 아님)."""
    from collections import Counter, defaultdict
    names = Counter(n for _, n in authors.map(parse_author) if n)
    alias = {a: b for a, b in AUTHOR_ALIAS.items()}
    merged: Counter = Counter()
    for n, c in names.items():
        merged[alias.get(n, n)] += c
    groups: dict[str, list[str]] = defaultdict(list)
    for n in merged:
        if " " in n and len(_norm(n)) >= 4 and re.fullmatch(r"[가-힣 .·]+", n):
            groups[_phon_key(n)].append(n)
    for members in groups.values():
        if len(members) < 2:
            continue
        rep = sorted(members, key=lambda m: (_tense(m), -merged[m], m))[0]
        for m in members:
            if m != rep:
                alias[m] = rep
    for a, b in list(alias.items()):            # 손으로 이은 표기의 대상이 다시 바뀌었으면 끝까지 따라간다
        seen = {a}
        while b in alias and b not in seen:
            seen.add(b)
            b = alias[b]
        alias[a] = b
    return {a: b for a, b in alias.items() if a != b and (a in names)}


def unify_authors(authors: pd.Series, amap: dict[str, str] | None = None) -> pd.Series:
    """저자 칸의 변종 표기를 대표 표기로 바꾼 새 Series. 이름 앞뒤가 한글이면 바꾸지 않는다(다른 이름의 일부)."""
    amap = author_alias_map(authors) if amap is None else amap
    if not amap:
        return authors.copy()
    pats = sorted(amap, key=len, reverse=True)
    rx = re.compile(r"(?<![가-힣])(" + "|".join(r"\s*".join(map(re.escape, p.split())) for p in pats) + r")(?![가-힣])")
    key = {re.sub(r"\s+", "", p): amap[p] for p in pats}
    return authors.fillna("").astype(str).map(lambda s: rx.sub(lambda m: key[re.sub(r"\s+", "", m.group(1))], s) if s else s)


# ── 시리즈 별칭(세계관 묶음) ────────────────────────────────────────────────────────────
# 일반 규칙으로는 갈라지는 시리즈를 손으로 묶는다. 위 우선순위보다 먼저 보고, 위에서부터 먼저 맞는 하나만 쓴다(키끼리 잇지 않음).
# (정규화 제목 정규식, 정규화 저자+출판사 정규식 또는 None, 저자+출판사 제외 정규식 또는 None, 시리즈 키, 표시 이름)
#   100층짜리 집: 북뱅크가 부가기호 4(전집)로 내 전집 규칙(ISBN 앞 9자리·출판년별)에 걸려 권·판마다 키가 달랐다 (2026-12-16)
#   캐릭터·IP: 세계관 단위로 묶되, 형식·나이가 크게 다른 계열은 나눈다 (2026-12-16 사용자 결정)
#     - 엉덩이탐정: 그림책(본편·코믹북·활동책, 중앙 나이 6세) / 읽기책(추리 천재·엉덩이 댄디, 9세 안팎)
#     - 마법천자문: 본편(한자 만화·Special·애니·드라마) / 원정대(과학·수학·사회·직업·경제) / 활동·학습책(퀴즈·고사성어·사전·게임북)
#     - 띠띠뽀는 타요와 다른 세계관. 구름빵은 GIMC 애니 그림책만(백희나 원작은 따로). 캐릭터의 학습·활동책도 같은 묶음.
#     - 출판사 이름이 '아이코닉스'·'아이코닉스 엔터테인먼트'·'키즈아이콘'으로 갈라진 뽀로로·타요도 여기서 하나가 된다.
#   Why?: 예림당 Why? 계열 전체가 한 시리즈 (681권, 사이트 최대 묶음 — 의도한 것)
SERIES_ALIAS: list[tuple[str, str | None, str | None, str, str]] = [
    (r"100층짜리집", r"이와이도시오", None, "x:100층짜리집|이와이도시오", "100층짜리 집"),
    (r"추리천재엉덩이탐정|엉덩이댄디", None, None, "x:엉덩이탐정읽기책", "엉덩이 탐정 읽기책"),
    (r"엉덩이탐정", None, None, "x:엉덩이탐정", "엉덩이 탐정"),
    (r"마법천자문.*원정대", None, None, "x:마법천자문원정대", "마법천자문 원정대"),
    (r"퀴즈천자문|마법천자문.*(?:고사성어|퀴즈|게임북|사전|중국어|과학용어|설정집|별책부록)|마법천자문을찾아라", None, None,
     "x:마법천자문활동", "마법천자문 활동·학습책"),
    (r"마법천자문", None, None, "x:마법천자문", "마법천자문"),
    (r"꼬마버스타요", None, None, "x:타요", "꼬마버스 타요"),
    (r"타요", r"아이코닉스|키즈아이콘|iconix", None, "x:타요", "꼬마버스 타요"),
    (r"띠띠뽀", None, None, "x:띠띠뽀", "띠띠뽀 띠띠뽀"),
    (r"뽀로로|뽀롱뽀롱", None, None, "x:뽀로로", "뽀롱뽀롱 뽀로로"),
    (r"친구야안녕", r"키즈아이콘|아이코닉스|iconix", None, "x:뽀로로", "뽀롱뽀롱 뽀로로"),   # 뽀로로 인성동화(제목에 캐릭터 이름 없음, 2026-12-16 사용자 지정)
    (r"크롱|루피|포비|패티|에디", r"아이코닉스|키즈아이콘|오콘|iconix", None, "x:뽀로로", "뽀롱뽀롱 뽀로로"),
    (r"구름빵", r"gimc", r"백희나", "x:구름빵", "구름빵 (애니메이션)"),
    (r"옥토넛", None, None, "x:옥토넛", "바다탐험대 옥토넛"),
    (r"로보카폴리", None, None, "x:로보카폴리", "로보카 폴리"),
    (r"티니핑", None, None, "x:티니핑", "티니핑"),
    (r"핑크퐁", None, None, "x:핑크퐁", "핑크퐁"),
    (r"콩순이", None, None, "x:콩순이", "콩순이"),
    (r"코코몽", None, None, "x:코코몽", "코코몽"),
    (r"신비아파트", None, None, "x:신비아파트", "신비아파트"),
    (r"브레드이발소", None, None, "x:브레드이발소", "브레드이발소"),
    (r"에그박사", None, None, "x:에그박사", "에그박사"),
    (r"추피", r"쿠르텡|무지개", None, "x:추피", "추피"),
    (r"마녀위니", None, None, "x:마녀위니", "마녀 위니"),
    (r"신기한스쿨버스", None, None, "x:신기한스쿨버스", "신기한 스쿨버스"),
    (r"^why", r"예림당", None, "x:why|예림당", "Why?"),
]
_ALIAS_RX = [(re.compile(t), re.compile(c) if c else None, re.compile(x) if x else None, k, nm) for t, c, x, k, nm in SERIES_ALIAS]


def series_alias(title: str, credit: str) -> tuple[str, str] | None:
    """제목과 저자+출판사 문자열 → (시리즈 키, 이름) 또는 None."""
    t, c = _norm(title), _norm(credit)
    for tr, cr, xr, key, name in _ALIAS_RX:
        if tr.search(t) and (cr is None or cr.search(c)) and (xr is None or not xr.search(c)):
            return key, name
    return None


# ── 출판사 컬렉션 판별 ─────────────────────────────────────────────────────────────────
# 전집 규칙(ISBN 앞 9자리·출판년·부가기호)은 작가도 내용도 제각각인 출판사 컬렉션(비룡소·웅진·그레이트북스 전집…)까지 한 시리즈로 묶어
# 한 권만 남기고 나머지를 숨겼다. 한 전집 키 안에서 (가장 많은 작가 비율 ≤ COLL_TOP_SHARE)이고 (가장 흔한 제목 낱말이 붙은 책 비율 < COLL_WORD_SHARE)
# 이면 컬렉션으로 보고 풀되, 그 안의 같은 작가 책끼리는 계속 묶는다 (c:ISBN 앞 9자리|작가). 2026-12-16 사용자 결정.
# 비율은 판(wk)을 합친 권 수 기준, 2권 이상인 키만. 예: 그레이트키즈 전집(2016) 125권·작가 42명 → 컬렉션, 추피(작가 1명)·Why?(제목 낱말 공통) → 시리즈.
COLL_TOP_SHARE = 0.5
COLL_WORD_SHARE = 0.7
_WORD = re.compile(r"[가-힣A-Za-z]{2,}")


def _collection_keys(sk: list[str], wk: list[str], ak: list[str], titles: list[str]) -> set[str]:
    from collections import Counter, defaultdict
    members: dict[str, dict[str, int]] = defaultdict(dict)       # 전집 키 → {판 키: 행 번호}
    for i, k in enumerate(sk):
        if k.startswith("s:"):
            members[k].setdefault(wk[i], i)
    out = set()
    for k, works in members.items():
        n = len(works)
        if n < 2:
            continue
        a = Counter(ak[i] for i in works.values() if ak[i])
        if a and a.most_common(1)[0][1] / n > COLL_TOP_SHARE:
            continue
        words = Counter()
        for i in works.values():
            words.update(set(_WORD.findall(titles[i])))
        if words and words.most_common(1)[0][1] / n >= COLL_WORD_SHARE:
            continue
        out.add(k)
    return out


def build_groups(books: pd.DataFrame, amap: dict[str, str] | None = None) -> pd.DataFrame:
    """books(isbn13 색인, bookname·authors·vol·publication_year·addition_symbol·form·publisher_norm) →
    DataFrame[ak, an, wk, sk, sn] (isbn13 색인). ak/an 대표 작가 키·이름(표기 통일 후), wk 판 묶음 키, sk/sn 시리즈 키·이름.
    시리즈 키는 책마다 하나를 우선순위로 정한다(키끼리 잇지 않음 — 이으면 같은 제목이 여러 전집에 실린 탓에 수천 권이 한 덩어리가 된다)."""
    authors = unify_authors(books.authors, amap)
    pa = authors.map(parse_author)
    ak = [k for k, _ in pa]
    an = [v for _, v in pa]
    n = len(ak)
    isbns = [str(i) for i in books.index]
    pub = books.get("publisher_norm", pd.Series("", index=books.index)).fillna("").astype(str).map(_norm).tolist()
    form = books.get("form", pd.Series("", index=books.index)).fillna("").astype(str).tolist()
    vol = books.vol.fillna("").astype(str).str.strip().tolist() if "vol" in books.columns else [""] * n
    year = books.publication_year.fillna("").astype(str).tolist()
    add = books.addition_symbol.fillna("").astype(str).tolist()
    titles = books.bookname.fillna("").astype(str).tolist()
    pub_disp = books.publisher.fillna("").astype(str).str.strip().tolist() if "publisher" in books.columns else [""] * n
    credit = [f"{a} {p}" for a, p in zip(authors.tolist(), pub_disp)]
    wk, sk, sn = [], [], []
    for i in range(n):
        who = ak[i] or (("p:" + pub[i]) if pub[i] else "")
        t = _norm(titles[i])
        wk.append(f"{t}|{vol[i]}|{who}" if who and t else f"i:{isbns[i]}")
        marked, plain = title_heads(titles[i])
        mk, pk = _norm(marked), _norm(plain)
        alias = series_alias(titles[i], credit[i])
        if alias:
            sk.append(alias[0])                                       # 0) 손으로 묶은 시리즈·세계관 (SERIES_ALIAS)
            sn.append(alias[1])
        elif mk and (pub[i] or ak[i]):
            sk.append(f"m:{mk}|{pub[i] or ak[i]}")                  # (시리즈명) / 시리즈명 :부제 → 출판사(없으면 작가)별
            sn.append(marked)
        elif form[i] == "전집" and len(isbns[i]) == 13 and year[i] and add[i]:
            sk.append(f"s:{isbns[i][:9]}|{year[i]}|{add[i]}")       # 권마다 작가가 다른 전집 세트
            y = re.sub(r"\D", "", year[i])[:4]
            sn.append(f"{pub_disp[i] or '출판사 미상'} 전집" + (f" ({y})" if y else ""))
        elif pk and who:
            sk.append(f"t:{pk}|{who}")                                # 같은 제목의 1권·2권…, 같은 책 다른 판
            sn.append(plain)
        else:
            sk.append(f"i:{isbns[i]}")
            sn.append(titles[i])
    coll = _collection_keys(sk, wk, ak, titles)                      # 출판사 컬렉션 → 같은 작가끼리만, 작가가 없으면 제목 규칙으로
    for i in range(n):
        if sk[i] not in coll:
            continue
        if ak[i]:
            sk[i], sn[i] = f"c:{isbns[i][:9]}|{ak[i]}", f"{an[i]} ({pub_disp[i] or '출판사 미상'} 전집)"
        else:
            _, plain = title_heads(titles[i])
            pk = _norm(plain)
            who = ("p:" + pub[i]) if pub[i] else ""
            sk[i], sn[i] = (f"t:{pk}|{who}", plain) if pk and who else (f"i:{isbns[i]}", titles[i])
    return pd.DataFrame({"ak": ak, "an": an, "wk": wk, "sk": sk, "sn": sn}, index=books.index)


def main():
    import argparse
    import sys
    from pathlib import Path
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample", action="store_true")
    args = ap.parse_args()
    root = Path(__file__).resolve().parents[1]
    src = root / "data" / ("sample" if args.sample else "processed")
    books = pd.read_parquet(src / "books_metrics.parquet").set_index("isbn13", drop=False)
    books = books[books.total_loans >= 30]
    tp = src / "book_tags.parquet"
    if tp.exists():
        tags = pd.read_parquet(tp).set_index("isbn13")
        books = books.join(tags[[c for c in ("form", "publisher_norm") if c in tags.columns]])
    g = build_groups(books)
    print(f"도서 {len(g):,}권 · 대표 작가 없음 {(g.ak == '').sum():,} · 작가 {g.ak[g.ak != ''].nunique():,}명 · "
          f"판 묶음 {g.wk.nunique():,} · 시리즈 {g.sk.nunique():,}")
    x = books.join(g)
    for col, label in (("wk", "판 묶음"), ("sk", "시리즈")):
        sz = x.groupby(col).size().sort_values(ascending=False)
        print(f"\n{label} 크기 상위:")
        for k, c in sz.head(15).items():
            ex = x[x[col] == k].sort_values("total_loans", ascending=False)
            print(f"  {c:4d}권  {ex.bookname.iloc[0][:30]} | {ex.authors.iloc[0][:25]} | 작가 {ex.ak.nunique()}명")


if __name__ == "__main__":
    main()
