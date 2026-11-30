"""数模论文五维自查体检与分级提示词策略（纯本地确定性计算，与 site/readiness.js 对齐）。"""
import re

LEVEL_TARGETS = [
    (0.02, 0.01), (0.04, 0.03), (0.06, 0.04), (0.08, 0.06), (0.10, 0.08),
    (0.13, 0.10), (0.16, 0.13), (0.20, 0.16), (0.25, 0.20), (0.30, 0.25),
]

PROMPT_MODES = {
    "comprehensive": ("综合提分改稿", "兼顾摘要冲刺、立论底气、去同质化与长难句精炼，输出逐句对照表与新版摘要。"),
    "abstract": ("摘要专项冲刺", "聚焦竞赛一页纸摘要，按“问题切入 → 模型机制 → 定量结果 → 稳健性边界”四段式重构。"),
    "deai": ("去套话与降重重写", "集中消除模板腔连接词、虚化动词与高相似句，强化本队建模选择理由与问题驱动叙事。"),
    "confidence": ("立论底气与消敏", "清理自我否定式免责，将散落模糊限定转化为集中假设说明与定量灵敏度区间。"),
}

TEMPLATE_PATTERNS = [
    r"\bit is worth (noting|mentioning)\b",
    r"\bplays? an? (crucial|pivotal|vital|key|important) role\b",
    r"\bdelv(e|es|ing)\b",
    r"\bin the realm of\b",
    r"\b(comprehensive|holistic|multifaceted|intricate)\b",
    r"\brobust framework\b",
    r"\bnovel (approach|framework|method)\b",
    r"\bsheds? light on\b",
    r"\bpaves? the way\b",
    r"\b(in conclusion|in summary|to summari[sz]e)\b",
    r"\b(furthermore|moreover|additionally)\b",
    r"\bleverag(e|es|ing)\b",
    r"\bunderscor(e|es|ing)\b",
    r"\blandscape\b",
    r"\bseamless(ly)?\b",
    r"\b(auditable|traceable|reproducible witness)\b",
    r"\breconstruction consistency\b",
    r"值得注意的是",
    r"综上所述",
    r"具有重要(的)?(理论|现实|指导|参考)?意义",
    r"起着?至关重要的作用",
    r"深入探讨",
    r"全面(地)?(分析|探讨|阐述)",
    r"随着.{1,16}的(快速|不断|飞速|深入)?发展",
    r"众所周知",
    r"不言而喻",
    r"提供了(新的|有益的)(思路|参考)",
]
_TEMPLATE_RE = [re.compile(p, re.I) for p in TEMPLATE_PATTERNS]

_BLOAT_RE = [
    re.compile(r"进行(了)?(分析|研究|探讨|建模|求解|验证|处理|计算|优化|评估|预测|讨论|比较|仿真|检验)"),
    re.compile(r"加以(分析|解决|研究|讨论|说明|验证)"),
    re.compile(r"对其进行了"),
    re.compile(r"\bin order to\b", re.I),
    re.compile(r"\bdue to the fact that\b", re.I),
    re.compile(r"\bit is (important|necessary) to note that\b", re.I),
    re.compile(r"\bmake use of\b", re.I),
]

_MODEL_TERMS_RE = re.compile("|".join([
    "规划", "优化", "回归", "网络", "最大流", "最小割", "马尔可夫", "蒙特卡洛", "微分方程", "动力学",
    "博弈", "评价", "熵权", "层次分析", "聚类", "分类", "时间序列", "仿真", "启发式", "遗传算法",
    "模拟退火", "粒子群", "图论", "最短路", "随机过程", "贝叶斯", "状态空间", "控制模型", "鲁棒",
    r"programming", r"optimization", r"optimisation", r"network", r"maximum-flow", r"max-flow", r"min-cut",
    r"regression", r"markov", r"monte\s+carlo", r"differential\s+equation", r"simulation", r"heuristic",
    r"equilibrium", r"game\s+theory", r"bayesian", r"clustering", r"time-series", r"arima", r"topsis", r"ahp",
    r"milp", r"ilp", r"lp", r"queuing", r"stochastic", r"graph", r"ensemble", r"forecasting",
]), re.I)

_QUANT_RE = re.compile(
    r"(?:[±<>≤≥≈~]\s*\d|\b\d+\.\d+\b|\b\d+\s*%|\b\d+(?:,\d{3})+\b"
    r"|\b\d+\s*(?:years?|days?|hours?|km|m|kg|tonnes?|tons?|mw|gw|kw|usd|yuan|亿元|万元|元|年|天|小时|公里|吨|倍|个百分点)\b"
    r"|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred)\s+(?:million|billion|trillion)\b)",
    re.I,
)
_TOK_RE = re.compile(r"[一-鿿]|[A-Za-z]+(?:['’][A-Za-z]+)?|\d+(?:\.\d+)?")


def _clamp(v, lo=0, hi=100):
    return max(lo, min(hi, round(v)))


def _tok_count(s: str) -> int:
    return len(_TOK_RE.findall(s or ""))


def find_template_hits(sentences, limit=15):
    hits = []
    for s in sentences or ():
        matched = []
        for rx in _TEMPLATE_RE:
            m = rx.search(s)
            if m and m.group(0) not in matched:
                matched.append(m.group(0))
        if matched:
            hits.append((matched, s))
    return hits[:limit], len(hits)


def find_bloat_and_long(sentences, is_chinese: bool):
    long_thr = 95 if is_chinese else 55
    long_sents, bloat_items = [], []
    for idx, s in enumerate(sentences or ()):
        ln = _tok_count(s)
        if ln > long_thr:
            long_sents.append((idx, ln, s))
        found = []
        for rx in _BLOAT_RE:
            for m in rx.finditer(s):
                if m.group(0) not in found:
                    found.append(m.group(0))
        if is_chinese:
            de_cnt = s.count("的")
            if de_cnt >= 6:
                found.append(f"连续 {de_cnt} 个“的”")
        if found:
            bloat_items.append((idx, found, s))
    long_sents.sort(key=lambda x: -x[1])
    return {
        "long_threshold": long_thr,
        "long_count": len(long_sents),
        "long_items": long_sents[:6],
        "bloat_count": len(bloat_items),
        "bloat_items": bloat_items[:8],
    }


def analyze_readiness(doc, dup=None, dfn=None, level=5, target_summary=None, target_body=None):
    idx = max(0, min(9, (level or 5) - 1))
    t_sum = LEVEL_TARGETS[idx][0] if target_summary is None else target_summary
    t_body = LEVEL_TARGETS[idx][1] if target_body is None else target_body
    sentences = list(doc.sentences or [])
    n_sents = max(1, len(sentences))
    n_words = getattr(doc, "n_words", None) or getattr(doc, "nWords", None) or _tok_count(doc.text)
    is_chinese = len(re.findall(r"[一-鿿]", doc.text or "")) >= 20
    short_sample = n_words < 450

    cut = getattr(doc, "summary_cutoff", None)
    if cut is None:
        cut = getattr(doc, "summaryCutoff", 0) or 0
    abs_sents = sentences[:cut] if cut > 0 else []
    abs_text = " ".join(abs_sents)
    abs_words = _tok_count(abs_text)
    abs_quant = sum(1 for s in abs_sents if _QUANT_RE.search(s))
    abs_model = bool(_MODEL_TERMS_RE.search(abs_text))

    dfn_summary = getattr(dfn, "summary_rate", None) if dfn else None
    if dfn_summary is None and dfn is not None and hasattr(dfn, "summary"):
        dfn_summary = dfn.summary
    dfn_body = getattr(dfn, "body_rate", None) if dfn else None
    if dfn_body is None and dfn is not None and hasattr(dfn, "body"):
        dfn_body = dfn.body

    abs_disclaimers = 0
    if dfn and getattr(dfn, "hits", None):
        abs_disclaimers = sum(1 for h in dfn.hits if h.index < (cut or len(abs_sents)) and "disclaimer" in h.categories)

    if abs_sents:
        abs_score = 22
        if short_sample:
            abs_score += 13
        elif (180 <= abs_words <= 650) if is_chinese else (110 <= abs_words <= 420):
            abs_score += 13
        elif (100 <= abs_words <= 820) if is_chinese else (70 <= abs_words <= 520):
            abs_score += 7
        else:
            abs_score += 2
        abs_score += 28 if abs_quant >= 2 else 19 if abs_quant == 1 else 4
        abs_score += 17 if abs_model else 4
        if dfn_summary is None:
            abs_score += 16
        else:
            over = max(0.0, dfn_summary - t_sum)
            abs_score += max(0.0, 20.0 - over * 75.0 - abs_disclaimers * 9.0)
    else:
        body_q = sum(1 for s in sentences[:5] if _QUANT_RE.search(s))
        abs_score = (48 + body_q * 8) if short_sample else 24
    abs_score = _clamp(abs_score)

    conf_score = 82
    disclaimer_cnt = 0
    if dfn:
        disclaimer_cnt = sum(1 for h in dfn.hits if "disclaimer" in h.categories)
        sum_over = max(0.0, dfn_summary - t_sum) if dfn_summary is not None else 0.0
        body_over = max(0.0, (dfn_body if dfn_body is not None else dfn.rate) - t_body)
        conf_score = _clamp(96 - sum_over * 115 - body_over * 145 - max(0.0, dfn.intensity - 8) * 1.1 - disclaimer_cnt * 4.5)

    tmpl_items, tmpl_total = find_template_hits(sentences, 15)
    tmpl_rate = tmpl_total / n_sents
    if dup:
        exact_r = getattr(dup, "exact_rate", getattr(dup, "exact", 0.0))
        para_r = getattr(dup, "paraphrase_rate", getattr(dup, "paraphrase", 0.0))
        dist_score = _clamp(96 - exact_r * 210 - para_r * 115 - tmpl_rate * 110)
    else:
        dist_score = _clamp(92 - tmpl_rate * 150 - min(18.0, tmpl_total * 2.5))

    raw = getattr(doc, "source_text", None) or doc.text or ""
    has_abs = cut > 0 or bool(re.search(r"(?:^|\n)\s*(摘要|Abstract|Summary(?:\s+Sheet)?)\b", raw, re.I))
    has_prob = bool(re.search(r"(?:问题重述|问题背景|问题分析|研究背景|引言|Problem\s+(?:Restatement|Background|Analysis|Statement)|Introduction|Our\s+Work)", raw, re.I))
    has_assump = bool(re.search(r"(?:模型假设|基本假设|假设条件|Assumptions?)", raw, re.I))
    has_nota = bool(re.search(r"(?:符号说明|名词解释|参数说明|Notations?|Symbols?|Nomenclature)", raw, re.I))
    has_model = bool(re.search(r"(?:模型建立|模型的建立|模型构建|模型设计|模型求解|算法设计|Model|Methodology|Formulation)", raw, re.I))
    figs = re.findall(r"(?:图|表|Figure|Fig\.|Table)\s*\d+", raw, re.I)
    eqs = re.findall(r"(?:式\s*[（(]?\s*\d+|Eq(?:uation)?\.?\s*\(?\d+|\$\$|\\begin\{(?:equation|align|gather)\})", raw, re.I)
    has_sens = bool(re.search(r"(?:灵敏度|敏感性|稳健性|稳定性|误差分析|模型检验|扰动|Sensitivity|Robustness|Stability|Error\s+Analysis|Validation)", raw, re.I))
    has_eval = bool(re.search(r"(?:优缺点|模型的评价|模型评价|局限性|模型的推广|Strengths?\s+and\s+Weaknesses|Limitations?|Model\s+Evaluation)", raw, re.I))

    pillar_pts = [
        1.0 if has_abs else 0.0,
        1.0 if has_prob else 0.0,
        1.0 if (has_assump and has_nota) else 0.55 if (has_assump or has_nota) else 0.0,
        1.0 if has_model else 0.0,
        1.0 if ((len(figs) >= 2 and len(eqs) >= 1) or len(figs) >= 3) else 0.55 if (figs or eqs) else 0.0,
        1.0 if has_sens else 0.0,
        1.0 if has_eval else 0.55,
    ]
    raw_struct = sum(pillar_pts) / len(pillar_pts) * 100
    struct_score = _clamp(raw_struct * 0.72 + 28) if short_sample else _clamp(raw_struct)

    quant_cnt = sum(1 for s in sentences if _QUANT_RE.search(s))
    quant_rate = quant_cnt / n_sents
    style = find_bloat_and_long(sentences, is_chinese)
    quant_pts = 44 if quant_rate >= 0.28 else 37 if quant_rate >= 0.18 else 27 if quant_rate >= 0.10 else 15
    concise_pts = max(8.0, 52.0 - (style["long_count"] / n_sents) * 140.0 - (style["bloat_count"] / n_sents) * 95.0)
    expr_score = _clamp(quant_pts + concise_pts)

    total = _clamp(abs_score * 0.25 + conf_score * 0.25 + dist_score * 0.20 + struct_score * 0.15 + expr_score * 0.15)
    grade = "A+" if total >= 90 else "A" if total >= 80 else "B" if total >= 70 else "C" if total >= 60 else "D"
    return {
        "total": total,
        "grade": grade,
        "scores": {
            "abstract": abs_score,
            "confidence": conf_score,
            "distinctiveness": dist_score,
            "structure": struct_score,
            "rigor_expr": expr_score,
        },
        "has_sensitivity": has_sens,
        "abs_quant": abs_quant,
        "abs_model": abs_model,
        "abs_sentences": len(abs_sents),
        "disclaimer_count": disclaimer_cnt,
        "template_items": tmpl_items,
        "template_count": tmpl_total,
        "style": style,
    }
