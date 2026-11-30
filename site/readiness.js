// 数模论文五维自查体检与分级提示词策略（纯本地确定性计算，不调用外部接口）

const LEVEL_TARGETS = [
  [0.02, 0.01], [0.04, 0.03], [0.06, 0.04], [0.08, 0.06], [0.10, 0.08],
  [0.13, 0.10], [0.16, 0.13], [0.20, 0.16], [0.25, 0.20], [0.30, 0.25],
];

export const PROMPT_MODES = [
  {
    id: "comprehensive",
    label: "综合提分改稿",
    badge: "默认推荐",
    desc: "兼顾摘要冲刺、立论底气、去同质化与长难句精炼，输出逐句对照表与新版摘要。",
  },
  {
    id: "abstract",
    label: "摘要专项冲刺",
    badge: "首轮盲审",
    desc: "聚焦竞赛一页纸摘要，按“问题切入 → 模型机制 → 定量结果 → 稳健性边界”四段式重构。",
  },
  {
    id: "deai",
    label: "去套话与降重重写",
    badge: "高区分度",
    desc: "集中消除模板腔连接词、虚化动词与高相似句，强化本队建模选择理由与问题驱动叙事。",
  },
  {
    id: "confidence",
    label: "立论底气与消敏",
    badge: "去免责化",
    desc: "清理自我否定式免责，将散落模糊限定转化为集中假设说明与定量灵敏度区间。",
  },
];

export const TEMPLATE_PATTERNS = [
  /\bit is worth (noting|mentioning)\b/i,
  /\bplays? an? (crucial|pivotal|vital|key|important) role\b/i,
  /\bdelv(e|es|ing)\b/i,
  /\bin the realm of\b/i,
  /\b(comprehensive|holistic|multifaceted|intricate)\b/i,
  /\brobust framework\b/i,
  /\bnovel (approach|framework|method)\b/i,
  /\bsheds? light on\b/i,
  /\bpaves? the way\b/i,
  /\b(in conclusion|in summary|to summari[sz]e)\b/i,
  /\b(furthermore|moreover|additionally)\b/i,
  /\bleverag(e|es|ing)\b/i,
  /\bunderscor(e|es|ing)\b/i,
  /\blandscape\b/i,
  /\bseamless(ly)?\b/i,
  /\b(auditable|traceable|reproducible witness)\b/i,
  /\breconstruction consistency\b/i,
  /值得注意的是/,
  /综上所述/,
  /具有重要(的)?(理论|现实|指导|参考)?意义/,
  /起着?至关重要的作用/,
  /深入探讨/,
  /全面(地)?(分析|探讨|阐述)/,
  /随着.{1,16}的(快速|不断|飞速|深入)?发展/,
  /众所周知/,
  /不言而喻/,
  /提供了(新的|有益的)(思路|参考)/,
];

const BLOAT_PATTERNS = [
  /进行(了)?(分析|研究|探讨|建模|求解|验证|处理|计算|优化|评估|预测|讨论|比较|仿真|检验)/g,
  /加以(分析|解决|研究|讨论|说明|验证)/g,
  /对其进行了/g,
  /\bin order to\b/gi,
  /\bdue to the fact that\b/gi,
  /\bit is (important|necessary) to note that\b/gi,
  /\bmake use of\b/gi,
];

const MODEL_TERMS_RE = new RegExp([
  "规划", "优化", "回归", "网络", "最大流", "最小割", "马尔可夫", "蒙特卡洛", "微分方程", "动力学",
  "博弈", "评价", "熵权", "层次分析", "聚类", "分类", "时间序列", "仿真", "启发式", "遗传算法",
  "模拟退火", "粒子群", "图论", "最短路", "随机过程", "贝叶斯", "状态空间", "控制模型", "鲁棒",
  "programming", "optimization", "optimisation", "network", "maximum-flow", "max-flow", "min-cut",
  "regression", "markov", "monte\\s+carlo", "differential\\s+equation", "simulation", "heuristic",
  "equilibrium", "game\\s+theory", "bayesian", "clustering", "time-series", "arima", "topsis", "ahp",
  "milp", "ilp", "lp", "queuing", "stochastic", "graph", "ensemble", "forecasting",
].join("|"), "i");

const QUANT_RE = /(?:[±<>≤≥≈~]\s*\d|\b\d+\.\d+\b|\b\d+\s*%|\b\d+(?:,\d{3})+\b|\b\d+\s*(?:years?|days?|hours?|km|m|kg|tonnes?|tons?|mw|gw|kw|usd|yuan|亿元|万元|元|年|天|小时|公里|吨|倍|个百分点)\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred)\s+(?:million|billion|trillion)\b)/i;

const TOKEN_COUNT_RE = /[一-鿿]|[A-Za-z]+(?:['’][A-Za-z]+)?|\d+(?:\.\d+)?/g;

function clamp(v, lo = 0, hi = 100) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function countTokens(s) {
  return (String(s || "").match(TOKEN_COUNT_RE) || []).length;
}

function detectChinese(text) {
  let cjk = 0;
  for (const ch of String(text || "")) if (ch >= "一" && ch <= "鿿") cjk++;
  return cjk >= 20;
}

function extractAbstractSentences(doc) {
  if (doc.summaryCutoff > 0) return doc.sentences.slice(0, doc.summaryCutoff);
  const raw = String(doc.sourceText || doc.text || "");
  const startMatch = /(?:^|\n)\s*(摘要|Abstract|Summary(?:\s+Sheet)?|Executive\s+Summary)\b/i.exec(raw);
  if (!startMatch) return [];
  const after = raw.slice(startMatch.index + startMatch[0].length);
  const endMatch = /\n\s*(?:Keywords?|关键词|1[\s.、]+(?:Introduction|Background|Problem|问题|引言|背景)|一、)/i.exec(after);
  const block = (endMatch ? after.slice(0, endMatch.index) : after.slice(0, 1800)).trim();
  if (!block) return [];
  return doc.sentences.filter(s => block.includes(s.slice(0, Math.min(24, s.length)))).slice(0, 14);
}

export function findTemplateHits(sentences, limit = 15) {
  const hits = [];
  for (const s of sentences || []) {
    const matched = [];
    for (const rx of TEMPLATE_PATTERNS) {
      const m = s.match(rx);
      if (m && m[0]) matched.push(m[0]);
    }
    if (matched.length) hits.push({ terms: [...new Set(matched)], sentence: s });
  }
  return { total: hits.length, items: hits.slice(0, limit) };
}

export function findBloatAndLongSentences(sentences, isChinese) {
  const longThreshold = isChinese ? 95 : 55;
  const longSentences = [];
  const bloatItems = [];
  for (let i = 0; i < (sentences || []).length; i++) {
    const s = sentences[i];
    const len = countTokens(s);
    if (len > longThreshold) longSentences.push({ index: i, length: len, text: s });
    const found = [];
    for (const rx of BLOAT_PATTERNS) {
      rx.lastIndex = 0;
      for (const m of s.matchAll(rx)) found.push(m[0]);
    }
    if (isChinese) {
      const deCount = (s.match(/的/g) || []).length;
      if (deCount >= 6) found.push(`连续 ${deCount} 个“的”`);
    }
    if (found.length) bloatItems.push({ index: i, terms: [...new Set(found)], text: s });
  }
  longSentences.sort((a, b) => b.length - a.length);
  return {
    longThreshold,
    longCount: longSentences.length,
    longItems: longSentences.slice(0, 6),
    bloatCount: bloatItems.length,
    bloatItems: bloatItems.slice(0, 8),
  };
}

function inspectStructure(doc) {
  const raw = String(doc.sourceText || doc.text || "");
  const hasCleanedOnly = !doc.sourceText;
  const hasAbstract = doc.summaryCutoff > 0 || /(?:^|\n)\s*(摘要|Abstract|Summary(?:\s+Sheet)?)\b/i.test(raw);
  const hasKeywords = /(?:Keywords?|关键词)\s*[:：]?/i.test(raw) || doc.summaryCutoff > 0;
  const hasProblem = /(?:问题重述|问题背景|问题分析|研究背景|引言|Problem\s+(?:Restatement|Background|Analysis|Statement)|Introduction|Our\s+Work)/i.test(raw);
  const hasAssumption = /(?:模型假设|基本假设|假设条件|Assumptions?)/i.test(raw);
  const hasNotation = /(?:符号说明|名词解释|参数说明|Notations?|Symbols?|Nomenclature)/i.test(raw);
  const hasModel = /(?:模型建立|模型的建立|模型构建|模型设计|模型求解|算法设计|Model\s*(?:Formulation|Development|Construction|Design|Establishment)?|Methodology|Formulation|2\s+Model)/i.test(raw);
  const figMatches = raw.match(/(?:图|表|Figure|Fig\.|Table)\s*\d+/gi) || [];
  const eqMatches = raw.match(/(?:式\s*[（(]?\s*\d+|Eq(?:uation)?\.?\s*\(?\d+|\$\$|\\begin\{(?:equation|align|gather)\})/gi) || [];
  const hasSensitivity = /(?:灵敏度|敏感性|稳健性|稳定性|误差分析|模型检验|扰动|Sensitivity|Robustness|Stability|Error\s+Analysis|Validation)/i.test(raw);
  const hasEval = /(?:优缺点|模型的评价|模型评价|局限性|模型的推广|Strengths?\s+and\s+Weaknesses|Limitations?|Model\s+Evaluation)/i.test(raw);
  const hasRef = /(?:参考文献|References|Bibliography)/i.test(raw);

  const pillars = [
    {
      id: "abstract",
      label: "摘要与关键词",
      status: hasAbstract && hasKeywords ? "ok" : hasAbstract ? "partial" : "missing",
      detail: hasAbstract && hasKeywords ? "已识别摘要与关键词边界" : hasAbstract ? "已见摘要，未识别明确关键词行" : "未识别独立摘要段落",
    },
    {
      id: "problem",
      label: "问题分析与拆解",
      status: hasProblem ? "ok" : "missing",
      detail: hasProblem ? "包含引言或问题背景/分析模块" : "未检出明显的问题分析或引言标题",
    },
    {
      id: "assumptions",
      label: "模型假设与符号说明",
      status: hasAssumption && hasNotation ? "ok" : (hasAssumption || hasNotation) ? "partial" : "missing",
      detail: hasAssumption && hasNotation ? "假设与符号说明齐全" : hasAssumption ? "有假设说明，建议补充集中符号表" : hasNotation ? "有符号说明，建议补充集中模型假设" : "未检出集中的模型假设与符号表",
    },
    {
      id: "modeling",
      label: "模型建立与求解结果",
      status: hasModel ? "ok" : "missing",
      detail: hasModel ? "包含建模或求解核心章节" : "未检出明确的建模与求解章节标题",
    },
    {
      id: "visuals",
      label: "图表与公式索引",
      status: (figMatches.length >= 2 && eqMatches.length >= 1) || figMatches.length >= 3 ? "ok" : (figMatches.length || eqMatches.length) ? "partial" : "missing",
      detail: figMatches.length || eqMatches.length ? `检出图表引用 ${figMatches.length} 处、公式标记 ${eqMatches.length} 处` : "正文未检出“图1/表1/Fig. 1”或公式编号引用",
    },
    {
      id: "sensitivity",
      label: "灵敏度与稳健性检验",
      status: hasSensitivity ? "ok" : "missing",
      detail: hasSensitivity ? "包含灵敏度、稳健性或误差检验内容" : "未检出灵敏度/稳健性检验（数模竞赛核心失分点）",
    },
    {
      id: "evaluation",
      label: "模型优缺点与文献",
      status: hasEval && (hasRef || hasCleanedOnly) ? "ok" : (hasEval || hasRef) ? "partial" : "missing",
      detail: hasEval ? (hasRef ? "包含模型评价与参考文献" : "包含模型评价（文献区已在清洗时剥离或待核对）") : "建议补充 Strengths & Weaknesses（优缺点与推广）章节",
    },
  ];

  const weights = { ok: 1, partial: 0.55, missing: 0 };
  const rawScore = pillars.reduce((acc, p) => acc + weights[p.status], 0) / pillars.length * 100;
  return {
    pillars,
    figCount: figMatches.length,
    eqCount: eqMatches.length,
    hasSensitivity,
    hasAssumption,
    hasNotation,
    score: clamp(rawScore),
  };
}

function gradeInfo(total) {
  if (total >= 90) return { grade: "A+", label: "结构完备 · 立论扎实", tone: "good" };
  if (total >= 80) return { grade: "A", label: "整体稳健 · 局部可精修", tone: "good" };
  if (total >= 70) return { grade: "B", label: "基础成型 · 建议重点打磨", tone: "warn" };
  if (total >= 60) return { grade: "C", label: "存在短板 · 建议专项返工", tone: "warn" };
  return { grade: "D", label: "核心要素缺失或风险较高", tone: "bad" };
}

export function analyzeReadiness(doc, dup = null, dfn = null, opts = {}) {
  const level = opts.level || 5;
  const [defTargetS, defTargetB] = LEVEL_TARGETS[Math.max(0, Math.min(9, level - 1))];
  const targetSummary = opts.targetSummary ?? defTargetS;
  const targetBody = opts.targetBody ?? defTargetB;
  const sentences = doc.sentences || [];
  const nSentences = Math.max(1, sentences.length);
  const nWords = doc.nWords || countTokens(doc.text || "");
  const isChinese = detectChinese(doc.text || "");
  const shortSample = nWords < 450;

  // 1. 摘要含金量 (25%)
  const absSentences = extractAbstractSentences(doc);
  const absText = absSentences.join(" ");
  const absWords = countTokens(absText);
  const absQuantCount = absSentences.filter(s => QUANT_RE.test(s)).length;
  const absHasModel = MODEL_TERMS_RE.test(absText);
  const absDefHits = dfn ? dfn.hits.filter(h => h.index < (doc.summaryCutoff || absSentences.length)) : [];
  const absDisclaimers = absDefHits.filter(h => h.categories.includes("disclaimer")).length;
  const absDefRate = dfn?.summary ?? (absSentences.length ? absDefHits.length / absSentences.length : null);

  let absScore = 0;
  if (absSentences.length > 0) {
    absScore += 22;
    if (shortSample) {
      absScore += 13;
    } else if (isChinese ? (absWords >= 180 && absWords <= 650) : (absWords >= 110 && absWords <= 420)) {
      absScore += 13;
    } else if (isChinese ? (absWords >= 100 && absWords <= 820) : (absWords >= 70 && absWords <= 520)) {
      absScore += 7;
    } else {
      absScore += 2;
    }
    absScore += absQuantCount >= 2 ? 28 : absQuantCount === 1 ? 19 : 4;
    absScore += absHasModel ? 17 : 4;
    if (absDefRate == null) {
      absScore += 16;
    } else {
      const over = Math.max(0, absDefRate - targetSummary);
      const defPts = Math.max(0, 20 - over * 75 - absDisclaimers * 9);
      absScore += defPts;
    }
  } else {
    const bodyQuant = sentences.slice(0, 5).filter(s => QUANT_RE.test(s)).length;
    absScore = shortSample ? 48 + bodyQuant * 8 : 24;
  }
  absScore = clamp(absScore);

  // 2. 立论底气与边界控制 (25%)
  let confScore = 82;
  let disclaimerCount = 0;
  if (dfn) {
    disclaimerCount = dfn.hits.filter(h => h.categories.includes("disclaimer")).length;
    const sumOver = dfn.summary != null ? Math.max(0, dfn.summary - targetSummary) : 0;
    const bodyOver = dfn.body != null ? Math.max(0, dfn.body - targetBody) : Math.max(0, dfn.rate - targetBody);
    const ratePenalty = sumOver * 115 + bodyOver * 145;
    const intensityPenalty = Math.max(0, dfn.intensity - 8) * 1.1;
    const discPenalty = disclaimerCount * 4.5;
    confScore = clamp(96 - ratePenalty - intensityPenalty - discPenalty);
  }

  // 3. 原创区分度与去套话 (20%)
  const tmpl = findTemplateHits(sentences, 15);
  const tmplRate = tmpl.total / nSentences;
  let distScore;
  if (dup) {
    const exactPenalty = dup.exact * 210;
    const paraPenalty = dup.paraphrase * 115;
    const tmplPenalty = tmplRate * 110;
    distScore = clamp(96 - exactPenalty - paraPenalty - tmplPenalty);
  } else {
    const tmplPenalty = tmplRate * 150 + Math.min(18, tmpl.total * 2.5);
    distScore = clamp(92 - tmplPenalty);
  }

  // 4. 数模结构完备度 (15%)
  const struct = inspectStructure(doc);
  const structScore = shortSample ? clamp(struct.score * 0.72 + 28) : struct.score;

  // 5. 定量支撑与表达精炼度 (15%)
  const quantSentences = sentences.filter(s => QUANT_RE.test(s)).length;
  const quantRate = quantSentences / nSentences;
  const styleDiag = findBloatAndLongSentences(sentences, isChinese);
  const longRate = styleDiag.longCount / nSentences;
  const bloatRate = styleDiag.bloatCount / nSentences;
  const quantPts = quantRate >= 0.28 ? 44 : quantRate >= 0.18 ? 37 : quantRate >= 0.10 ? 27 : 15;
  const concisePts = Math.max(8, 52 - longRate * 140 - bloatRate * 95);
  const exprScore = clamp(quantPts + concisePts);

  const dimensions = [
    {
      key: "abstract",
      label: "摘要含金量",
      weight: 0.25,
      score: absScore,
      tone: absScore >= 80 ? "good" : absScore >= 65 ? "warn" : "bad",
      summary: absSentences.length
        ? `识别摘要 ${absSentences.length} 句（约 ${absWords} 词），定量句 ${absQuantCount} 句，${absHasModel ? "已点明核心模型" : "未明确命名核心模型"}${absDefRate != null ? `，摘要防御率 ${Math.round(absDefRate * 100)}%` : ""}`
        : "未识别独立摘要段落（建议以“摘要 + 关键词”或 Summary Sheet 独立成节）",
    },
    {
      key: "confidence",
      label: "立论底气与边界",
      weight: 0.25,
      score: confScore,
      tone: confScore >= 80 ? "good" : confScore >= 65 ? "warn" : "bad",
      summary: dfn
        ? `全文防御率 ${(dfn.rate * 100).toFixed(1)}%（目标正文 ≤ ${Math.round(targetBody * 100)}%），否定式免责 ${disclaimerCount} 处`
        : "本次未勾选防御性语言检查（展示基准参考值）",
    },
    {
      key: "distinctiveness",
      label: "原创区分度与去套话",
      weight: 0.20,
      score: distScore,
      tone: distScore >= 80 ? "good" : distScore >= 65 ? "warn" : "bad",
      summary: dup
        ? `总重复率 ${(dup.total * 100).toFixed(1)}%（逐字 ${(dup.exact * 100).toFixed(1)}% / 改写 ${(dup.paraphrase * 100).toFixed(1)}%），常见模板套话 ${tmpl.total} 句`
        : `单篇去套话诊断：检出高频模板套话 ${tmpl.total} 句（占比 ${(tmplRate * 100).toFixed(1)}%，未提供比对库）`,
    },
    {
      key: "structure",
      label: "数模结构完备度",
      weight: 0.15,
      score: structScore,
      tone: structScore >= 80 ? "good" : structScore >= 65 ? "warn" : "bad",
      summary: `7 项数模核心模块已齐备 ${struct.pillars.filter(p => p.status === "ok").length} 项、部分具备 ${struct.pillars.filter(p => p.status === "partial").length} 项${struct.hasSensitivity ? "，含灵敏度/稳健性检验" : "，缺少灵敏度/稳健性检验"}`,
    },
    {
      key: "rigor_expr",
      label: "定量支撑与精炼度",
      weight: 0.15,
      score: exprScore,
      tone: exprScore >= 80 ? "good" : exprScore >= 65 ? "warn" : "bad",
      summary: `定量结果覆盖 ${(quantRate * 100).toFixed(0)}% 句子，超长句 ${styleDiag.longCount} 句，虚化冗余表达 ${styleDiag.bloatCount} 处`,
    },
  ];

  const total = clamp(dimensions.reduce((acc, d) => acc + d.score * d.weight, 0));
  const info = gradeInfo(total);

  // 按提分潜力生成优先行动建议
  const priorities = [];
  if (!absSentences.length) {
    priorities.push({
      severity: "high",
      title: "补充标准独立摘要与关键词",
      detail: "未识别到以 Keywords / 关键词 收尾的独立摘要。竞赛首轮评审高度依赖一页纸摘要，请单独列出问题切入、模型名称、核心数值结论与稳健性表现。",
    });
  } else {
    if (absQuantCount === 0) {
      priorities.push({
        severity: "high",
        title: "摘要缺少具体数值结论",
        detail: "摘要中未检出定量指标或求解数值。建议把正文最核心的最优值、误差率、提升比例或时间成本直接写进摘要后半段。",
      });
    }
    if (!absHasModel) {
      priorities.push({
        severity: "medium",
        title: "摘要未显式点明建模方法名称",
        detail: "摘要应直接亮出各问采用的具体模型或算法名称，避免只写“建立了数学模型进行分析”。",
      });
    }
    if (absDisclaimers > 0 || (absDefRate != null && absDefRate > targetSummary)) {
      priorities.push({
        severity: "high",
        title: `清理摘要中的自我设限语句（当前 ${Math.round((absDefRate || 0) * 100)}%，目标 ≤ ${Math.round(targetSummary * 100)}%）`,
        detail: "摘要出现“并非预测/仅为示意”等免责会直接削弱评委第一印象，建议改为正面陈述模型能力与验证表现，仅保留一句核心适用边界。",
      });
    }
  }
  if (dfn && disclaimerCount > 1) {
    priorities.push({
      severity: "high",
      title: `收拢全文 ${disclaimerCount} 处否定式免责`,
      detail: "多处重复声明“结果不代表/无法验证”会让论证显得心虚。请改为“结论（带数字）→ 验证依据 → 灵敏度边界”，并将局限统一收拢至模型评价章节。",
    });
  }
  if (dup && dup.total >= 0.15) {
    priorities.push({
      severity: dup.total >= 0.25 ? "high" : "medium",
      title: `降低与比对库的文本重合（总重复率 ${(dup.total * 100).toFixed(1)}%）`,
      detail: "优先重写逐字重复段与高相似方法铺垫段：改用问题驱动结构，写出本队选择该模型/参数的理由及具体实验对象。",
    });
  }
  if (!struct.hasSensitivity && !shortSample) {
    priorities.push({
      severity: "high",
      title: "补充灵敏度与稳健性检验模块",
      detail: "未检出关键参数扰动或稳健性分析章节。数模竞赛中缺少灵敏度检验极易失分，建议补充关键参数 ±5%~±10% 扰动下的指标变化。",
    });
  }
  if (tmpl.total >= 3 || styleDiag.bloatCount >= 4 || styleDiag.longCount >= 3) {
    priorities.push({
      severity: "medium",
      title: `精炼套话与冗长句（套话 ${tmpl.total} 句 · 虚化表达 ${styleDiag.bloatCount} 处 · 超长句 ${styleDiag.longCount} 句）`,
      detail: "删去“值得注意的是/综上所述/起着至关重要的作用”等空泛过渡，将“进行分析/进行建模”改为直接动词，并拆分超过 1 行的复合长句。",
    });
  }

  return {
    total,
    grade: info.grade,
    label: info.label,
    tone: info.tone,
    shortSample,
    isChinese,
    dimensions,
    pillars: struct.pillars,
    priorities: priorities.slice(0, 5),
    stats: {
      abstractSentences: absSentences.length,
      abstractWords: absWords,
      abstractQuantCount: absQuantCount,
      abstractHasModel: absHasModel,
      quantSentences,
      quantRate,
      figCount: struct.figCount,
      eqCount: struct.eqCount,
      templateCount: tmpl.total,
      templateItems: tmpl.items,
      longCount: styleDiag.longCount,
      longThreshold: styleDiag.longThreshold,
      longItems: styleDiag.longItems,
      bloatCount: styleDiag.bloatCount,
      bloatItems: styleDiag.bloatItems,
    },
    notice: "数模自查就绪度基于可读文本的结构、定量密度、立论口径与去套话程度做本地规则体检，不代表模型推导正确性或竞赛获奖预测。",
  };
}
