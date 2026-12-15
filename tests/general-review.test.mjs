import test from "node:test";
import assert from "node:assert/strict";
import { makeDocument, PROVIDERS, candidatesForKey, providerForBase, Client, net } from "../site/engine.js";
import {
  PAPER_TYPES,
  GENERAL_PROMPT_MODES,
  preparePaperExcerpt,
  buildGeneralReviewMessages,
  normalizeReviewResult,
  reviewGeneralPaper,
  buildGeneralPrompt,
} from "../site/general-review.js";
import {
  isTongjiEndpoint,
  compactPaperForCampus,
  groupTongjiModels,
} from "../site/tongji.js";

const SAMPLE_PAPER = `
摘要
本文研究城市共享单车调度的因果效应，采用普通最小二乘回归（OLS）直接分析调度频次对骑行增长率的因果影响，得出调度频次每提升10%必然导致全市客流提升35%的普适结论。
关键词：共享单车；因果推断；OLS

1 引言
既有研究多关注路径规划，较少讨论需求反馈。

2 实证设计与结果
我们收集了某市三个行政区一周的面板数据，直接将当期骑行量对当期调度频次做截面 OLS 回归，未控制天气、节假日与站点固定效应。回归系数显著为正，因此证明调度是骑行量增长的唯一原因。

参考文献
[1] Angrist J D, Pischke J S. Mostly harmless econometrics[M]. Princeton university press, 2009.
`.trim();

test("preparePaperExcerpt keeps short text intact and segments oversized text", () => {
  const shortRes = preparePaperExcerpt(SAMPLE_PAPER, 5000);
  assert.equal(shortRes.truncated, false);
  assert.equal(shortRes.text, SAMPLE_PAPER);

  const huge = "A".repeat(2000) + "MIDDLE_MARKER" + "B".repeat(2000) + "TAIL_MARKER";
  const seg = preparePaperExcerpt(huge, 1200);
  assert.equal(seg.truncated, true);
  assert.ok(seg.text.includes("省略前中段过渡文本"));
  assert.ok(seg.text.endsWith("TAIL_MARKER"));
});

test("reviewGeneralPaper validates quotes, preserves domain knowledge basis, and builds mode-specific prompts", async () => {
  const doc = { ...makeDocument(SAMPLE_PAPER, "bike_causality", false, false), sourceText: SAMPLE_PAPER };
  let capturedMessages = null;
  const fakeClient = {
    async chatMessagesJSON(messages) {
      capturedMessages = messages;
      return {
        detected_field: "应用经济学 · 城市交通计量与因果推断",
        overall_assessment: "论文将截面相关性直接等同于因果效应，且忽略了双向因果内生性与固定效应控制。",
        scores: { logic: 58, knowledge: 52, structure: 74 },
        logic_issues: [
          {
            severity: "low",
            category: "表述绝对",
            section: "摘要",
            quote: "得出调度频次每提升10%必然导致全市客流提升35%的普适结论",
            issue: "仅凭三个区一周样本无法外推为全市普适必然结论",
            fix: "将结论收敛到样本观测窗口与区域范围内",
          },
          {
            severity: "high",
            category: "因果跳跃",
            section: "2 实证设计与结果",
            quote: "回归系数显著为正，因此证明调度是骑行量增长的唯一原因",
            issue: "显著正相关不能证明唯一因果关系，排除了其他混杂因素",
            fix: "区分相关与因果，补充识别假设与排他性检验",
          },
        ],
        knowledge_issues: [
          {
            severity: "high",
            category: "方法与实验缺陷",
            certainty: "知识库确定误用",
            section: "2 实证设计与结果",
            quote: "直接将当期骑行量对当期调度频次做截面 OLS 回归，未控制天气、节假日与站点固定效应",
            knowledge_basis: "计量经济学中，运营方往往向高需求站点增加调度，当期调度频次与骑行量存在典型联立反向因果（Simultaneity Bias），违反 OLS 外生性假设 E(u|X)=0，导致估计量有偏且不一致。",
            issue: "直接用当期 OLS 估计双向因果变量会产生严重内生性偏误，且面板数据未控制个体与时间固定效应",
            fix: "改用双向固定效应面板模型（TWFE），并引入工具变量（IV）、断点回归或外生冲击构造准自然实验",
          },
          {
            severity: "medium",
            category: "方法与实验缺陷",
            certainty: "学科规范缺失",
            section: "全文实证部分",
            quote: "原稿中并不存在的概括性伪造引文",
            knowledge_basis: "实证因果推断论文通常需报告稳健标准误（按站点聚类）与平行趋势/安慰剂检验。",
            issue: "全文未说明标准误聚类层级，也缺少稳健性检验",
            fix: "补充站点层面聚类稳健标准误及安慰剂检验表",
          },
        ],
        structure_issues: [
          {
            severity: "medium",
            category: "引言立意",
            section: "1 引言",
            quote: "既有研究多关注路径规划，较少讨论需求反馈",
            issue: "文献评述过于简略，未提炼出明确的边际贡献",
            fix: "按研究脉络梳理代表性文献并明确本文识别策略贡献",
          },
        ],
        strengths: ["研究问题具有现实城市交通管理价值", "已明确列出核心被解释变量与解释变量"],
      };
    },
  };

  const review = await reviewGeneralPaper(doc, fakeClient, {
    paperType: "general",
    discipline: "应用经济学",
    logic: true,
    knowledge: true,
    structure: true,
  });

  assert.ok(capturedMessages[0].content.includes("knowledge_basis"));
  assert.ok(capturedMessages[1].content.includes("应用经济学"));
  assert.equal(review.detectedField, "应用经济学 · 城市交通计量与因果推断");
  // 按严重程度排序：high 在前，low 在后
  assert.equal(review.logicIssues[0].severity, "high");
  assert.equal(review.logicIssues[0].located, true);
  assert.equal(review.logicIssues[1].severity, "low");

  // 第一条知识库问题能精准定位原文，第二条不存在的引文会被安全清空而不丢弃有效诊断
  assert.equal(review.knowledgeIssues[0].located, true);
  assert.ok(review.knowledgeIssues[0].knowledgeBasis.includes("E(u|X)=0"));
  assert.equal(review.knowledgeIssues[1].located, false);
  assert.equal(review.knowledgeIssues[1].quote, "");
  assert.equal(review.unlocatedQuotes, 1);

  for (const mode of GENERAL_PROMPT_MODES) {
    const prompt = buildGeneralPrompt(doc, review, { paperType: "general", promptMode: mode.id });
    assert.ok(prompt.includes(mode.label));
    assert.ok(prompt.includes("学科知识库依据（知识库确定误用）"));
    assert.ok(prompt.includes("严禁捏造事实与数据"));
    assert.ok(prompt.includes("研究问题具有现实城市交通管理价值"));
    if (mode.id === "rebuttal_ready") {
      assert.ok(prompt.includes("审稿人潜在质疑与防卫应答表"));
    }
  }
});

test("disabled dimension returns null issues and recalculates weighted overall score", () => {
  const doc = { text: SAMPLE_PAPER, sourceText: SAMPLE_PAPER, name: "demo" };
  const res = normalizeReviewResult({
    detected_field: "交通工程",
    overall_assessment: "仅测逻辑与知识库。",
    scores: { logic: 80, knowledge: 60, structure: 10 },
    logic_issues: [],
    knowledge_issues: [],
    structure_issues: [],
  }, doc, { logic: true, knowledge: true, structure: false });

  assert.equal(res.structureIssues, null);
  assert.equal(res.scores.structure, null);
  assert.ok(res.scores.overall >= 69 && res.scores.overall <= 71);

  const msg = buildGeneralReviewMessages(doc, { logic: true, knowledge: true, structure: false });
  assert.ok(!msg.messages[1].content.includes("启用检查模块】logic_issues（论证与推导逻辑问题）、knowledge_issues（基于你自身学科知识库的专业问题）、structure_issues"));
});

test("Tongji AGI provider recognition and SSE streaming progress work without json_object lockup", async () => {
  assert.equal(PROVIDERS.tongji.base, "https://agi.tongji.edu.cn/v1");
  assert.equal(PROVIDERS.tongji.name, "同济大学 AGI");
  assert.equal(providerForBase("https://agi.tongji.edu.cn/v1"), "tongji");
  assert.ok(candidatesForKey("sk-tongji-1234567890").includes("tongji"));

  const origFetch = net.fetch;
  let sentBody = null;
  const phases = [];
  try {
    net.fetch = async (url, init) => {
      assert.equal(url, "https://agi.tongji.edu.cn/v1/chat/completions");
      sentBody = JSON.parse(init.body);
      const sse = [
        'data: {"choices":[{"delta":{"reasoning_content":"先核查回归内生性…"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"{\\"detected_field\\":\\"经济学\\",\\"overall_assessment\\":\\"已完成\\",\\"scores\\":{\\"logic\\":81,\\"knowledge\\":79,\\"structure\\":84},"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"\\"logic_issues\\":[],\\"knowledge_issues\\":[],\\"structure_issues\\":[],\\"strengths\\":[]}"}}],"usage":{"prompt_tokens":120,"completion_tokens":45}}\n\n',
        "data: [DONE]\n\n",
      ];
      const enc = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          for (const part of sse) controller.enqueue(enc.encode(part));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    };

    const cli = new Client({ key: "sk-tongji-demo", base: PROVIDERS.tongji.base, model: "deepseek-r1" });
    const doc = { ...makeDocument(SAMPLE_PAPER, "tongji_test", false, false), sourceText: SAMPLE_PAPER };
    const rev = await reviewGeneralPaper(doc, cli, {
      onProgress: p => phases.push(p.phase),
    });

    assert.equal(sentBody.stream, true);
    assert.equal(sentBody.response_format, undefined);
    assert.ok(phases.includes("thinking") && phases.includes("content"));
    assert.equal(rev.detectedField, "经济学");
    assert.equal(cli.usage.input, 120);
    assert.equal(cli.usage.output, 45);
  } finally {
    net.fetch = origFetch;
  }
});

test("Tongji exclusive token compaction, model tiering, and academic norm boost preserve text integrity", () => {
  assert.equal(isTongjiEndpoint("tongji", ""), true);
  assert.equal(isTongjiEndpoint("custom", "https://agi.tongji.edu.cn/v1"), true);
  assert.equal(isTongjiEndpoint("openai", "https://api.openai.com/v1"), false);
  assert.ok(PAPER_TYPES.tongji_thesis);

  const bloated = "摘要   \n\n\n\n本文提出   E = mc^2   模型。\n---------\n\n\n实验误差降低  18.5% 。  \n";
  const c = compactPaperForCampus(bloated);
  assert.ok(c.savedChars > 10);
  assert.ok(c.text.includes("本文提出 E = mc^2 模型。"));
  assert.ok(c.text.includes("实验误差降低 18.5% 。"));

  const tiered = groupTongjiModels(["deepseek-r1", "deepseek-v3", "custom-campus-7b", "qwq-32b"]);
  assert.equal(tiered.preferredDefault, "deepseek-v3");
  assert.equal(tiered.groups.length, 3);
  assert.ok(tiered.groups[0].items.includes("deepseek-v3"));
  assert.ok(tiered.groups[2].items.includes("deepseek-r1"));

  const built = buildGeneralReviewMessages(
    { name: "tj_thesis", sourceText: bloated, text: bloated },
    { paperType: "tongji_thesis", campusCompact: true, tongjiNormBoost: true },
  );
  assert.ok(built.campusSaving.savedChars > 10);
  assert.ok(built.messages[1].content.includes("同济大学学术与工程论文专享强化审阅要点"));
});

test("reject incomplete reviews without treating genuine empty lists as failures", () => {
  const valid = { overall_assessment: "已核对引文及上下文。", scores: { knowledge: 90 }, knowledge_issues: [] };
  const review = raw => normalizeReviewResult(raw, {}, { logic: false, structure: false });
  assert.deepEqual(review(valid).knowledgeIssues, []);
  const entry = { issue: "引文存在异文", fix: "核对版本", certainty: "知识库确定误用" };
  const result = review({ ...valid, knowledge_issues: [entry] });
  assert.equal(result.knowledgeIssues[0].certainty, "高风险待核实");
  assert.match(result.knowledgeIssues[0].knowledgeBasis, /未提供/);
  assert.throws(() => normalizeReviewResult({}, {}), /总体诊断/);
  assert.throws(() => review({ ...valid, knowledge_issues: null }), /knowledge_issues/);
  assert.throws(() => review({ ...valid, knowledge_issues: [{ issue: "缺少出处" }] }), /条目/);
  for (const knowledge of [undefined, null, "", false, 101]) {
    assert.throws(() => review({ ...valid, scores: { knowledge } }), /scores.knowledge/);
  }
});
