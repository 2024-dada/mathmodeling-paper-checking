import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client, net, detect, makeDocument, run, compileLexicon, reviewText, reviewPaper, llmReview } from "../site/engine.js";
import { reviewGeneralPaper, buildGeneralReviewMessages, buildGeneralPrompt } from "../site/general-review.js";

const lex = compileLexicon(JSON.parse(readFileSync(new URL("../site/lexicon.json", import.meta.url))));
const doc = makeDocument("首段说明本研究的样本及来源。研究结果仅供参考。", "甲");

test("ambiguous keys stay local until an endpoint is chosen", async () => {
  const original = net.fetch;
  let calls = 0;
  try {
    net.fetch = async () => { calls++; throw Error("unexpected request"); };
    assert.equal((await detect("sk-ambiguous-test-only")).needsProvider, true);
    assert.equal(calls, 0);
  } finally { net.fetch = original; }
});

test("semantic comparison embeds each distinct sentence once per batch", async () => {
  const docs = [doc, makeDocument(doc.text + "另外补充一项稳健性检验。", "乙")];
  const batches = [];
  const client = { embedModel: "fixture", async embed(texts) {
    batches.push(texts);
    return texts.map(() => [1, 0]);
  }};
  const r = await run({ docs, lex, opt: { only: "dup", llmEmbed: true }, client });
  assert.equal(r.dup.length, 2);
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0], [...new Set(docs.flatMap(d => d.sentences))]);
  client.embed = async () => [];
  await assert.rejects(run({ docs, lex, opt: { only: "dup", llmEmbed: true }, client }), /向量结果/);
});

test("partial sentence batches cannot turn into an invented defensive rate", async () => {
  const res = { llmHits: [], llmRate: null };
  await assert.rejects(llmReview(doc, res, { chatJSON: async () => ({items:[{i:0, defensive:true}]}) }, 1), /编号/);
  assert.deepEqual(res, { llmHits: [], llmRate: null });
  const r = await run({ docs: [doc], lex, opt: { only: "def", llmReview: true }, client: { chatJSON: async () => ({}) } });
  assert.equal(r.dfn[0].llmRate, null);
  assert.match(r.prompts[0], /复核未完成/);
});

test("missing audit fields and rejected quotes remain distinct from empty findings", async () => {
  const client = { chatJSON: async () => ({logic: [], hallucination: [{quote:"虚构的未出现原句"}]}) };
  const a = await reviewPaper(doc, client, {logic:true, hallucination:true});
  assert.deepEqual(a.logic, []);
  assert.equal(a.hallucination, null);
  assert.ok(a.error);
  const b = await reviewPaper(doc, { chatJSON: async () => ({}) }, {logic:true});
  assert.equal(b.logic, null);
  assert.ok(b.error);
});

test("review preserves equations and skips disabled dimensions and duplicate source storage", async () => {
  const material = reviewText("正文\nE = m c^2\n参考文献\n[1] 文献", false);
  assert.match(material, /E = m/);
  assert.doesNotMatch(material, /参考文献/);
  const opt = { knowledge: false, structure: false, maxChars: 80 };
  const input = { ...doc, sourceText: material.repeat(20) };
  const request = buildGeneralReviewMessages(input, opt).messages[1].content;
  assert.doesNotMatch(request, /knowledge_issues|structure_issues/);
  const r = await reviewGeneralPaper(input, { chatMessagesJSON:async () => ({
    overall_assessment:"论证符合文中假设", scores:{logic:91}, logic_issues:[]
  }) }, opt);
  assert.equal(r.excerpt.text, undefined);
  assert.equal(r.campusSaving.text, undefined);
  assert.match(buildGeneralPrompt(input, r, opt), /仅抽查首中尾/);
});

test("empty or truncated streams do not automatically resend the paper", async () => {
  const original = net.fetch;
  const proxied = net.proxied;
  try {
    net.proxied = false;
    for (const reason of ["length","stop"]) {
      let calls = 0;
      net.fetch = async () => {
        calls++;
        const data = JSON.stringify({choices:[{delta:{},finish_reason:reason}]});
        return new Response("data: " + data + "\n\ndata: [DONE]\n\n", {headers:{"content-type":"text/event-stream"}});
      };
      const client = new Client({key:"fixture",base:"https://test.invalid",model:"demo"});
      await assert.rejects(client.chatJSON("材料", {stream:true}), /未自动/);
      assert.equal(calls, 1);
      assert.equal(client.usage.unreported, 1);
    }
  } finally { net.fetch = original; net.proxied = proxied; }
});

test("unselected checks receive neither placeholder scores nor a zero rate", async () => {
  const input = makeDocument("摘要\n使用回归模型，误差降低 10%。\n关键词：回归\n本文比较两种方案。", "示例");
  const { readiness: [r] } = await run({ docs: [input], lex, opt: { only: "none" } });
  assert.equal(r.dimensions.some(d => d.key === "confidence"), false);
  assert.doesNotMatch(r.dimensions[0].summary, /防御率/);
  assert.ok(Math.abs(r.dimensions.reduce((acc, d) => acc + d.weight, 0) - 1) < 1e-9);
});

test("a JSON repair sends only the damaged output and never repeats the paper", async () => {
  const client = new Client({ key:"fixture", base:"https://test.invalid", model:"demo" });
  const requests = [];
  client.post = async (_, body) => {
    requests.push(body);
    const content = requests.length === 1 ? '{"logic":[],}' : '{"logic":[]}';
    return { choices:[{message:{content}}] };
  };
  assert.deepEqual(await client.chatJSON("原稿唯一标记"), { logic: [] });
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests[1]), /原稿唯一标记/);
});
