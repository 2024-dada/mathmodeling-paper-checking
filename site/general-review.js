// 一般学术论文逻辑审阅、学科知识库诊断与专项修改提示词生成
import { locateQuote } from "./engine.js?v=tongji3";
import { compactPaperForCampus, TONGJI_ACADEMIC_ADDON } from "./tongji.js";

export const PAPER_TYPES = {
  general: {
    label: "通用学术论文（期刊 / 会议）",
    norm: "按同行评审期刊与学术会议论文标准审阅：关注研究问题与创新点清晰度、相关工作对比、方法或实证设计可复现性、证据链闭环及结论适用边界。",
  },
  tongji_thesis: {
    label: "同济大学学位 / 毕设论文（专享规范）",
    norm: "按同济大学本硕博学位论文与盲审评价体系审阅：重点核查摘要与结论的工程/理论量化闭环、国内外文献综述批判性评述深度、实验/仿真/实证基准对照完整性、图表公式与 SI 国际单位制规范以及章节逻辑递进。",
  },
  thesis: {
    label: "学位 / 毕业论文（本硕博通用）",
    norm: "按学位论文标准审阅：关注绪论文献脉络、章节递进关系、理论推导或系统实验工作量闭环、全篇核心概念与符号一致性，以及总结展望与正文的呼应。",
  },
  course: {
    label: "课程论文 / 研究调研报告",
    norm: "按课程论文与研究报告标准审阅：关注核心议题聚焦度、专业概念使用准确性、论据支撑充分性、分析深度与结构层次。",
  },
  review: {
    label: "文献综述 / 理论述评",
    norm: "按学术综述标准审阅：关注分类框架与演进脉络、批判性对比评述（而非简单罗列摘要）、各流派方法适用前提把握以及研究空白提炼。",
  },
};

export const GENERAL_PROMPT_MODES = [
  {
    id: "comprehensive",
    label: "全面深度修稿",
    desc: "统筹修复逻辑漏洞、纠偏学科专业问题，并优化章节衔接与论证表达。",
  },
  {
    id: "logic_first",
    label: "主攻逻辑闭环",
    desc: "集中解决前提与结论脱节、因果跳跃、推导缺步、前后矛盾与证据不足。",
  },
  {
    id: "domain_rigor",
    label: "强化专业深度",
    desc: "重点修正概念定义、定理与方法适用条件、实验基线/控制变量及专业表述。",
  },
  {
    id: "rebuttal_ready",
    label: "审稿人视角防卫",
    desc: "模拟同行评审与答辩评委最可能追问的质疑点，逐条补强证据与边界说明。",
  },
];

const SEV_ORDER = { high: 0, medium: 1, low: 2 };
const SEV_LABEL = { high: "优先修正", medium: "建议修正", low: "细节完善" };
const CERTAINTY_ALLOW = ["知识库确定误用", "学科规范缺失", "高风险待核实"];

function clampScore(v, fallback = null) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

// 超长论文分段保留首部（摘要/引言/前段方法）、中部核心章节与尾部（实验结果/讨论/结论/参考文献），避免超出模型上下文窗口
export function preparePaperExcerpt(text, maxChars = 28000) {
  const src = String(text ?? "").trim();
  if (src.length <= maxChars) {
    return { text: src, truncated: false, totalChars: src.length, keptChars: src.length };
  }
  const headLen = Math.floor(maxChars * 0.44);
  const midLen = Math.floor(maxChars * 0.28);
  const tailLen = maxChars - headLen - midLen;
  const midStart = Math.floor((src.length - midLen) / 2);
  const head = src.slice(0, headLen);
  const mid = src.slice(midStart, midStart + midLen);
  const tail = src.slice(src.length - tailLen);
  const omitted1 = Math.max(0, midStart - headLen);
  const omitted2 = Math.max(0, src.length - tailLen - (midStart + midLen));
  const combined = `${head}\n\n[……此处因篇幅限制省略前中段过渡文本 ${omitted1} 字……]\n\n${mid}\n\n[……此处因篇幅限制省略中后段过渡文本 ${omitted2} 字……]\n\n${tail}`;
  return { text: combined, truncated: true, totalChars: src.length, keptChars: head.length + mid.length + tail.length };
}

export function buildGeneralReviewMessages(doc, opt = {}) {
  const paperType = PAPER_TYPES[opt.paperType] || PAPER_TYPES.general;
  const disciplineHint = (opt.discipline || "").trim();
  const checkLogic = opt.logic !== false;
  const checkKnowledge = opt.knowledge !== false;
  const checkStructure = opt.structure !== false;

  const activeDims = [
    checkLogic && "logic_issues（论证与推导逻辑问题）",
    checkKnowledge && "knowledge_issues（基于你自身学科知识库的专业问题）",
    checkStructure && "structure_issues（学术结构与表达规范问题）",
  ].filter(Boolean);

  const rawSource = doc.sourceText || doc.text || "";
  const camp = opt.campusCompact ? compactPaperForCampus(rawSource) : { text: rawSource, savedChars: 0, savedTokensEst: 0, savedPct: 0 };
  const excerpt = preparePaperExcerpt(camp.text, opt.maxChars || 28000);

  const system = [
    "你是一名严谨的跨学科学术论文同行评审专家。请深入阅读用户提交的论文文本，结合严密的逻辑分析与你自身储备的对应学科专业知识库，进行系统审阅并只输出合法 JSON。",
    "硬性准则：",
    "1. quote 字段必须从所给论文原文中逐字连续摘录（12～140 字），不得改写。若某问题是跨段落或全文性缺失（如缺少对照实验、缺少某定理前提验证），也尽量摘录最相关处的一句原文；确实无对应原句时 quote 填为空字符串 \"\"。",
    "2. 在调用自身学科知识库诊断时，必须写清 knowledge_basis（你所依据的学科理论、公式/定理成立前提、统计与实验方法论规范、领域公认基准或学术共识），明确区分「知识库确定误用」「学科规范缺失」与「高风险待核实」。",
    "3. 你没有实时联网检索外部数据库的能力：对于具体年份统计数值或某篇特定引文细节，若与你知识库中熟知的经典结论或常识冲突，标为「高风险待核实」并说明冲突依据；绝不编造不存在的文献标题、作者或 DOI。",
    "4. 不要猜测论文是否为 AI 生成，专注学术逻辑、学科专业性与可执行的修改方案。",
  ].join("\n");

  const user = [
    `【论文标题/文件名】${doc.name}`,
    `【论文类型】${paperType.label}（审阅标准：${paperType.norm}）`,
    `【学科领域提示】${disciplineHint || "未指定，请先根据全文准确识别所属一级/二级学科与具体研究方向"}`,
    `【本次启用检查模块】${activeDims.join("、")}`,
    opt.tongjiNormBoost ? TONGJI_ACADEMIC_ADDON : "",
    excerpt.truncated ? `【篇幅说明】原文字数 ${excerpt.totalChars}，已按首-中-尾结构抽取核心文本 ${excerpt.keptChars} 字供审阅；对省略区段可能已包含的内容请保持审慎说明。` : "",
    "",
    "请严格按以下 JSON 结构返回（未启用的数组返回 []，对应未启用维度分数填 null）：",
    `{
  "detected_field": "识别出的学科领域与具体研究主题，如：计算机科学 · 时间序列预测 / 应用经济学 · 面板因果推断",
  "overall_assessment": "80～160字总体审阅结论，直接点明核心逻辑症结与专业短板",
  "scores": {
    "logic": ${checkLogic ? "0-100整数，评估论点-论据闭环与推导严密性" : "null"},
    "knowledge": ${checkKnowledge ? "0-100整数，评估学科理论、方法前提、实验/实证与领域规范契合度" : "null"},
    "structure": ${checkStructure ? "0-100整数，评估摘要、引言研究缺口、章节衔接与学术表述规范度" : "null"}
  },
  "logic_issues": [
    {
      "severity": "high|medium|low",
      "category": "因果跳跃|前提脱节|前后矛盾|推导缺步|证据不足|概念偷换",
      "section": "所在章节或位置（如：摘要 / 第3节方法 / 实验分析）",
      "quote": "从原文逐字摘录的连续片段",
      "issue": "指出具体逻辑断裂点、隐含未证前提或前后不一致之处",
      "fix": "具体可执行的补证、重排推导或限定结论边界方案"
    }
  ],
  "knowledge_issues": [
    {
      "severity": "high|medium|low",
      "category": "理论/概念误用|公式/定理前提遗漏|方法与实验缺陷|领域脉络缺失|事实与引文存疑",
      "certainty": "知识库确定误用|学科规范缺失|高风险待核实",
      "section": "所在章节或位置",
      "quote": "从原文逐字摘录的连续片段（全文性缺失可摘最相关句或留空）",
      "knowledge_basis": "调用你自身知识库说明对应的学科原理、定理/统计检验适用条件、标准基线规范或公认常识",
      "issue": "对照该学科知识库，指出论文存在的具体专业偏差、误用或关键遗漏",
      "fix": "如何修正理论表述、补充检验/基线、增加条件验证或核查引文的具体步骤"
    }
  ],
  "structure_issues": [
    {
      "severity": "high|medium|low",
      "category": "摘要要素|引言立意|章节衔接|术语符号|学术表达",
      "section": "所在章节或位置",
      "quote": "从原文逐字摘录的连续片段",
      "issue": "结构组织或学术表达上的具体不足",
      "fix": "可落地的结构调整或表达改写建议"
    }
  ],
  "strengths": [
    "论文已具备的合理设计、有效论据或结构亮点（2～4条，供后续改稿时重点保留，防止误删）"
  ]
}`,
    "",
    "【被审阅论文全文】",
    excerpt.text,
  ].filter(Boolean).join("\n");

  return {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    excerpt,
    campusSaving: camp,
  };
}

function cleanStr(v, fallback = "") {
  return typeof v === "string" ? v.trim() : fallback;
}

function normalizeIssueList(arr, fullText, locateFn, kind) {
  if (!Array.isArray(arr)) return { items: [], unlocatedCount: 0, droppedCount: 0 };
  const items = [];
  let unlocatedCount = 0, droppedCount = 0;
  for (const raw of arr) {
    if (!raw || typeof raw !== "object") { droppedCount++; continue; }
    const issue = cleanStr(raw.issue);
    const fix = cleanStr(raw.fix || raw.suggestion);
    if (!issue || !fix) { droppedCount++; continue; }
    const rawQuote = cleanStr(raw.quote);
    const matched = rawQuote ? locateFn(fullText, rawQuote) : null;
    if (rawQuote && !matched) unlocatedCount++;
    const severity = ["high", "medium", "low"].includes(raw.severity) ? raw.severity : "medium";
    const entry = {
      severity,
      severityLabel: SEV_LABEL[severity],
      category: cleanStr(raw.category, kind === "logic" ? "逻辑审阅" : kind === "knowledge" ? "学科规范" : "结构表达"),
      section: cleanStr(raw.section, "全文层面"),
      quote: matched || "",
      located: Boolean(matched),
      issue,
      fix,
    };
    if (kind === "knowledge") {
      entry.certainty = CERTAINTY_ALLOW.includes(cleanStr(raw.certainty)) ? cleanStr(raw.certainty) : "学科规范缺失";
      entry.knowledgeBasis = cleanStr(raw.knowledge_basis || raw.knowledgeBasis, "依据本学科通用理论与方法论规范");
    }
    items.push(entry);
  }
  items.sort((a, b) => (SEV_ORDER[a.severity] ?? 1) - (SEV_ORDER[b.severity] ?? 1));
  return { items, unlocatedCount, droppedCount };
}

export function normalizeReviewResult(raw, doc, opt = {}, locateFn = locateQuote) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("模型返回的审阅结果格式无效，请重试或更换模型");
  }
  const fullText = (doc.sourceText || doc.text || "");
  const checkLogic = opt.logic !== false;
  const checkKnowledge = opt.knowledge !== false;
  const checkStructure = opt.structure !== false;

  const logicRes = checkLogic ? normalizeIssueList(raw.logic_issues, fullText, locateFn, "logic") : { items: null, unlocatedCount: 0, droppedCount: 0 };
  const knowRes = checkKnowledge ? normalizeIssueList(raw.knowledge_issues, fullText, locateFn, "knowledge") : { items: null, unlocatedCount: 0, droppedCount: 0 };
  const structRes = checkStructure ? normalizeIssueList(raw.structure_issues, fullText, locateFn, "structure") : { items: null, unlocatedCount: 0, droppedCount: 0 };

  const sc = raw.scores && typeof raw.scores === "object" ? raw.scores : {};
  const sLogic = checkLogic ? clampScore(sc.logic, 75) : null;
  const sKnow = checkKnowledge ? clampScore(sc.knowledge, 75) : null;
  const sStruct = checkStructure ? clampScore(sc.structure, 78) : null;

  const weighted = [
    sLogic != null ? [sLogic, 0.42] : null,
    sKnow != null ? [sKnow, 0.40] : null,
    sStruct != null ? [sStruct, 0.18] : null,
  ].filter(Boolean);
  const weightSum = weighted.reduce((acc, [, w]) => acc + w, 0) || 1;
  const overall = Math.round(weighted.reduce((acc, [v, w]) => acc + v * w, 0) / weightSum);

  const strengths = Array.isArray(raw.strengths)
    ? raw.strengths.map(x => cleanStr(x)).filter(Boolean).slice(0, 5)
    : [];

  return {
    detectedField: cleanStr(raw.detected_field, cleanStr(opt.discipline) || "通用学术领域"),
    overallAssessment: cleanStr(raw.overall_assessment, "已完成逻辑链条与学科知识库对照审阅，请结合下方清单逐项复核修改。"),
    scores: {
      overall,
      logic: sLogic,
      knowledge: sKnow,
      structure: sStruct,
    },
    logicIssues: logicRes.items,
    knowledgeIssues: knowRes.items,
    structureIssues: structRes.items,
    strengths,
    unlocatedQuotes: logicRes.unlocatedCount + knowRes.unlocatedCount + structRes.unlocatedCount,
    droppedItems: logicRes.droppedCount + knowRes.droppedCount + structRes.droppedCount,
  };
}

export async function reviewGeneralPaper(doc, client, opt = {}, locateFn = locateQuote) {
  if (!client) throw new Error("一般论文检查需要填写 API Key 并选择对话模型");
  const { messages, excerpt, campusSaving } = buildGeneralReviewMessages(doc, opt);
  if (opt.onCampusSaving && campusSaving) opt.onCampusSaving(campusSaving);
  const raw = await client.chatMessagesJSON(messages, {
    stream: opt.stream !== false,
    signal: opt.signal || null,
    onProgress: opt.onProgress || null,
  });
  const normalized = normalizeReviewResult(raw, doc, opt, locateFn);
  return { ...normalized, excerpt, campusSaving };
}

function formatIssueMarkdown(items, kind) {
  if (!items || !items.length) return "（本维度未检出明显问题）";
  return items.map((it, idx) => {
    const loc = it.located ? `原文定位：「${it.quote}」` : `定位范围：${it.section}（章节/全文级问题）`;
    const head = `${idx + 1}. **[${it.severityLabel} · ${it.category}]**（${it.section}）`;
    const basis = kind === "knowledge" ? `\n   - **学科知识库依据（${it.certainty}）**：${it.knowledgeBasis}` : "";
    return `${head}\n   - **${loc}**${basis}\n   - **问题诊断**：${it.issue}\n   - **修改要求**：${it.fix}`;
  }).join("\n\n");
}

export function buildGeneralPrompt(doc, review, opt = {}) {
  const modeId = GENERAL_PROMPT_MODES.some(m => m.id === opt.promptMode) ? opt.promptMode : "comprehensive";
  const modeMeta = GENERAL_PROMPT_MODES.find(m => m.id === modeId);
  const paperType = PAPER_TYPES[opt.paperType] || PAPER_TYPES.general;

  const modeDirectives = {
    comprehensive: [
      "按「高优先级逻辑硬伤 → 学科理论与方法前提纠偏 → 章节结构与学术表达打磨」的顺序系统修改。",
      "既要消除推导断裂与概念误用，也要保证摘要、引言、方法/论证、结论四部分前后呼应。",
    ],
    logic_first: [
      "将精力集中在论证链条闭环：重点消除因果跳跃、隐含假设未交待、推导缺步、论据支撑不足及前后数字/术语矛盾。",
      "凡是原文证据不足以支撑强因果或普适结论的地方，必须补充推理桥梁或将结论精确收敛到证据可支撑的边界内。",
    ],
    domain_rigor: [
      "严格对照本学科专业规范修订：核准核心概念界定、公式/定理/统计检验的适用前提、实验基线或实证识别策略。",
      "对知识库指出的专业偏差逐一纠偏；需要补充实测数据、对照组或原始文献核对之处，绝不凭空编造，必须给出规范的补充方案与占位标记。",
    ],
    rebuttal_ready: [
      "以顶刊/学位答辩严苛审稿人的视角加固全文：针对每条高/中风险质疑，在正文中预先补齐理论依据、适用条件讨论、方法选型理由与局限性应对。",
      "额外输出一份简明的「审稿人潜在尖锐提问与正文防御对照清单」，方便作者核查是否已彻底堵住漏洞。",
    ],
  }[modeId];

  const scoreBits = [
    `综合就绪度 ${review.scores.overall}/100`,
    review.scores.logic != null ? `逻辑严密性 ${review.scores.logic}/100` : null,
    review.scores.knowledge != null ? `学科知识契合度 ${review.scores.knowledge}/100` : null,
    review.scores.structure != null ? `结构与表达 ${review.scores.structure}/100` : null,
  ].filter(Boolean).join(" · ");

  const sections = [
    `# 学术论文专项修改指导提示词（${modeMeta.label}）`,
    "",
    "你将作为本学科资深学术审稿人与改稿顾问，协助我系统修订下面这篇论文。请严格遵循本提示词列出的诊断依据与改稿红线执行。",
    "",
    "## 一、论文画像与总体诊断",
    `- **论文名称**：${doc.name}`,
    `- **论文类型**：${paperType.label}`,
    `- **所属学科与方向**：${review.detectedField}`,
    `- **诊断评分参考**：${scoreBits}`,
    `- **总体症结摘要**：${review.overallAssessment}`,
    "",
    "## 二、本次改稿策略与硬性红线",
    ...modeDirectives.map(d => `- ${d}`),
    "- **严禁捏造事实与数据**：不得虚构任何实验数值、统计显著性结果、样本量或未核实的参考文献/DOI。凡需作者补做实验、查证原始数据或核对文献之处，请用 `【待作者补证/核实：具体所需数据或核查项】` 明确标出。",
    "- **保护核心贡献与原有亮点**：保持作者原有的核心论点与有效设计，不要把专业具体的内容改成空洞套话。",
  ];

  if (review.strengths && review.strengths.length) {
    sections.push("", "### 需重点保留的原有亮点", ...review.strengths.map(s => `- ${s}`));
  }

  if (review.logicIssues !== null) {
    sections.push(
      "",
      `## 三、论证与推导逻辑问题清单（共 ${review.logicIssues.length} 项）`,
      "请逐条核对以下逻辑断裂、前提缺失或前后不一致之处，在改写时补齐推理链条或校准结论强度：",
      "",
      formatIssueMarkdown(review.logicIssues, "logic"),
    );
  }

  if (review.knowledgeIssues !== null) {
    sections.push(
      "",
      `## 四、基于学科知识库的专业问题与纠偏清单（共 ${review.knowledgeIssues.length} 项）`,
      "以下问题结合本学科理论前提、方法论规范与领域常识诊断得出。请对照每项「学科知识库依据」进行专业修正（标记为「高风险待核实」的条目请提醒我核对原始出处或数据）：",
      "",
      formatIssueMarkdown(review.knowledgeIssues, "knowledge"),
    );
  }

  if (review.structureIssues !== null && (modeId !== "logic_first" || review.structureIssues.some(x => x.severity === "high"))) {
    sections.push(
      "",
      `## 五、学术结构与表达规范修正（共 ${review.structureIssues.length} 项）`,
      "",
      formatIssueMarkdown(review.structureIssues, "structure"),
    );
  }

  sections.push(
    "",
    "## 六、请按以下交付格式输出修改方案",
    "当我把论文正文（或具体章节）发送给你后，请按以下顺序输出：",
    "1. **修订总览与优先级路线图**：列出最关键的 3～5 项实质性改动及其对论文说服力的提升作用。",
    "2. **逐条修改对照表**：使用 Markdown 表格列出 `| 位置/原句摘录 | 问题类型（逻辑/学科知识/结构） | 修改后文本 | 修改理由与知识依据 |`。",
    "3. **重点章节/段落完整修订稿**：针对高优先级问题集中的摘要、核心方法/理论推导段与结论段，给出可直接替换的高质量修订稿，保留所有数学公式符号与引用标记一致。",
    "4. **待作者亲自补证与核实清单**：汇总所有标记为 `【待作者补证/核实】` 的实验、数据或文献核对事项。",
    modeId === "rebuttal_ready" ? "5. **审稿人潜在质疑与防卫应答表**：列出 3～5 个最尖锐的同行评审追问，以及修订稿中对应的防御段落位置。" : "",
  );

  return sections.filter(s => s !== undefined).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

