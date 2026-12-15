// 数模论文五维自查体检与分级提示词策略（纯本地确定性计算，不调用外部接口）

const LEVEL_TARGETS = [
  [0.02, 0.01], [0.04, 0.03], [0.06, 0.04], [0.08, 0.06], [0.10, 0.08],
  [0.13, 0.10], [0.16, 0.13], [0.20, 0.16], [0.25, 0.20], [0.30, 0.25],
];

export const PROMPT_MODES = [
  {
    id: "comprehensive",
    label: "全面优化",
    badge: "默认推荐",
    desc: "摘要、免责句、套话和长难句一起改，输出逐句对照表与新版摘要。",
  },
  {
    id: "abstract",
    label: "重点改摘要",
    badge: "重中之重",
    desc: "集中重写摘要：亮出模型名字、关键数字结论和稳定性表现。",
  },
  {
    id: "deai",
    label: "去套话与降重",
    badge: "拒绝撞车",
    desc: "删掉 AI 味套话和啰嗦搭配，改写与比对库撞车的相似句。",
  },
  {
    id: "confidence",
    label: "少写免责、更有底气",
    badge: "正面表达",
    desc: "去掉满篇“可能/仅为示意”，把假设和局限集中写清。",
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
  if (total >= 90) return { grade: "A+", label: "结构齐全 · 表达扎实", tone: "good" };
  if (total >= 80) return { grade: "A", label: "整体不错 · 小修即可", tone: "good" };
  if (total >= 70) return { grade: "B", label: "底子有了 · 建议重点改几处", tone: "warn" };
  if (total >= 60) return { grade: "C", label: "短板明显 · 建议逐条修改", tone: "warn" };
  return { grade: "D", label: "缺关键部分或免责太多", tone: "bad" };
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
  const absDefRate = dfn?.summary ?? (dfn && absSentences.length ? absDefHits.length / absSentences.length : null);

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
      absScore /= 0.8;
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
  let confScore = null;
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
      label: "摘要质量",
      weight: 0.25,
      score: absScore,
      tone: absScore >= 80 ? "good" : absScore >= 65 ? "warn" : "bad",
      summary: absSentences.length
        ? `共 ${absSentences.length} 句（约 ${absWords} 词），带数字 ${absQuantCount} 句，${absHasModel ? "已写出模型名" : "没写具体模型名"}${absDefRate != null ? `，摘要防御率 ${Math.round(absDefRate * 100)}%` : ""}`
        : "没找到独立摘要（建议单独写出“摘要 + 关键词”）",
    },
    {
      key: "confidence",
      label: "结论底气",
      weight: 0.25,
      score: confScore,
      tone: confScore >= 80 ? "good" : confScore >= 65 ? "warn" : "bad",
      summary: dfn
        ? `全文防御率 ${(dfn.rate * 100).toFixed(1)}%（目标正文 ≤ ${Math.round(targetBody * 100)}%），免责句 ${disclaimerCount} 处`
        : "本次未勾选防御性语言检查",
    },
    {
      key: "distinctiveness",
      label: dup ? "套话与文本相似度" : "常见套话",
      weight: 0.20,
      score: distScore,
      tone: distScore >= 80 ? "good" : distScore >= 65 ? "warn" : "bad",
      summary: dup
        ? `总重复率 ${(dup.total * 100).toFixed(1)}%（逐字 ${(dup.exact * 100).toFixed(1)}% / 改写 ${(dup.paraphrase * 100).toFixed(1)}%），常见套话 ${tmpl.total} 句`
        : `检出常见套话 ${tmpl.total} 句（占比 ${(tmplRate * 100).toFixed(1)}%，未检查重复率）`,
    },
    {
      key: "structure",
      label: "章节完整度",
      weight: 0.15,
      score: structScore,
      tone: structScore >= 80 ? "good" : structScore >= 65 ? "warn" : "bad",
      summary: `7 个常用部分已有 ${struct.pillars.filter(p => p.status === "ok").length} 个、半全 ${struct.pillars.filter(p => p.status === "partial").length} 个${struct.hasSensitivity ? "，含灵敏度检验" : "，缺灵敏度检验"}`,
    },
    {
      key: "rigor_expr",
      label: "数据与句子长短",
      weight: 0.15,
      score: exprScore,
      tone: exprScore >= 80 ? "good" : exprScore >= 65 ? "warn" : "bad",
      summary: `${(quantRate * 100).toFixed(0)}% 的句子有具体数字，超长句 ${styleDiag.longCount} 句，啰嗦搭配 ${styleDiag.bloatCount} 处`,
    },
  ];

  // 缺少防御性语言检查时，按实际可评维度重新分配权重。
  if (confScore == null) {
    dimensions.splice(dimensions.findIndex(d => d.key === "confidence"), 1);
    const sum = dimensions.reduce((acc, d) => acc + d.weight, 0);
    for (const d of dimensions) d.weight /= sum;
  }
  const total = clamp(dimensions.reduce((acc, d) => acc + d.score * d.weight, 0));
  const info = gradeInfo(total);

  // 按提分潜力生成优先行动建议
  const priorities = [];
  if (!absSentences.length) {
    priorities.push({
      severity: "high",
      title: "补上独立的摘要和关键词",
      detail: "没识别到以“关键词 / Keywords”结尾的摘要。评委第一眼先看摘要，建议单独把问题、模型名字、算出的数据和检验结果写清楚。",
    });
  } else {
    if (absQuantCount === 0) {
      priorities.push({
        severity: "high",
        title: "摘要里没写具体数字",
        detail: "摘要里没有具体结果数值。建议把算出来的最优值、误差、节省比例或耗时直接写进摘要。",
      });
    }
    if (!absHasModel) {
      priorities.push({
        severity: "medium",
        title: "摘要没写出具体模型名字",
        detail: "别只写“建立了数学模型进行分析”，直接写出每一问用了什么模型或算法。",
      });
    }
    if (absDisclaimers > 0 || (absDefRate != null && absDefRate > targetSummary)) {
      priorities.push({
        severity: "high",
        title: `去掉摘要里拆自己台的免责句（当前 ${Math.round((absDefRate || 0) * 100)}%，目标 ≤ ${Math.round(targetSummary * 100)}%）`,
        detail: "摘要里写“并非预测/仅为示意”很影响第一印象，改成直接写模型算出了什么，最多留一句适用前提。",
      });
    }
  }
  if (dfn && disclaimerCount > 1) {
    priorities.push({
      severity: "high",
      title: `收一收全文 ${disclaimerCount} 处免责声明`,
      detail: "到处写“结果不代表/无法验证”会显得没底气。改成“结论（带数字）→ 证据 → 扰动后稳不稳”，局限统一放到模型优缺点一节。",
    });
  }
  if (dup && dup.total >= 0.15) {
    priorities.push({
      severity: dup.total >= 0.25 ? "high" : "medium",
      title: `改写和比对库撞车的段落（总重复率 ${(dup.total * 100).toFixed(1)}%）`,
      detail: "重点改逐字重复和高相似的方法铺垫段：多写为什么选这个模型和参数，少抄通用背景。",
    });
  }
  if (!struct.hasSensitivity && !shortSample) {
    priorities.push({
      severity: "high",
      title: "补上灵敏度或稳健性检验",
      detail: "没看到参数改动后的结果变化分析。数模论文缺这一块很容易丢分，建议测一下关键参数浮动 ±5%~±10% 时结果变不变。",
    });
  }
  if (tmpl.total >= 3 || styleDiag.bloatCount >= 4 || styleDiag.longCount >= 3) {
    priorities.push({
      severity: "medium",
      title: `删套话、拆长句（套话 ${tmpl.total} 句 · 啰嗦写法 ${styleDiag.bloatCount} 处 · 超长句 ${styleDiag.longCount} 句）`,
      detail: "删掉“值得注意的是/综上所述/起着至关重要的作用”，把“进行分析/进行建模”直接改成具体动作，太长的句子拆成两句。",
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
    notice: (dfn ? "" : "未检查防御性语言，该项不计分，其余权重按比例调整。") +
      "自查分只反映文本线索，不能判断数学对错或能否获奖。比较分数时请使用相同检查项、挡位和比对库。",
  };
}
