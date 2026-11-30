import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeDocument, checkAll, analyzeDef, compileLexicon, buildPrompt, analyzeReadiness, PROMPT_MODES } from '../site/engine.js';

const lex = compileLexicon(JSON.parse(fs.readFileSync(new URL('../site/lexicon.json', import.meta.url), 'utf8')));
const originalRaw = fs.readFileSync(new URL('../examples/original.txt', import.meta.url), 'utf8');
const suspectRaw = fs.readFileSync(new URL('../examples/suspect.txt', import.meta.url), 'utf8');

test('readiness scorecard distinguishes solid modeling summary from defensive duplicate draft', async () => {
  const docs = [makeDocument(originalRaw, 'original'), makeDocument(suspectRaw, 'suspect')];
  const dups = await checkAll(docs);
  const defs = docs.map(d => analyzeDef(d, lex));
  const rOrig = analyzeReadiness(docs[0], dups[0], defs[0], { level: 5 });
  const rSusp = analyzeReadiness(docs[1], dups[1], defs[1], { level: 5 });

  assert.equal(rOrig.dimensions.length, 5);
  assert.ok(rOrig.total > rSusp.total + 15, `expected original (${rOrig.total}) > suspect (${rSusp.total}) + 15`);
  assert.equal(rOrig.stats.abstractHasModel, true);
  assert.equal(rSusp.stats.abstractHasModel, false);
  assert.ok(rSusp.priorities.some(p => /摘要/.test(p.title)));
});

test('Chinese modeling structure, sensitivity module and bloat detection work deterministically', () => {
  const zhPaper = [
    '摘要',
    '针对多源应急物资调度问题，本文构建混合整数规划模型与最大流网络求解最优配送方案。结果显示总耗时缩短 24.6%，运输成本降低 18.2 万元。参数在 ±10% 扰动下方案保持稳定。',
    '关键词：应急调度；混合整数规划；最大流',
    '一、问题重述与分析',
    '本文对问题进行了分析，并对其进行了研究，值得注意的是该问题具有重要的现实意义。',
    '二、模型假设与符号说明',
    '假设各节点容量在调度周期内恒定，符号说明见表 1。',
    '三、模型建立与求解',
    '结合图 1 与式(1)，混合整数规划在 3.2 秒内收敛至全局最优解。',
    '四、灵敏度与稳健性检验',
    '当需求峰值波动 8% 时，目标函数偏差小于 1.9%。',
    '五、模型优缺点评价',
    '模型兼顾求解效率与可解释性，极端天气耦合留待后续扩展。',
    '参考文献',
    '[1] 组合优化导论, 2023.'
  ].join('\n');
  const doc = makeDocument(zhPaper, '中文测试论文', false, true);
  doc.sourceText = zhPaper;
  const dfn = analyzeDef(doc, lex);
  const rd = analyzeReadiness(doc, null, dfn, { level: 5 });

  assert.equal(rd.isChinese, true);
  assert.ok(rd.pillars.find(p => p.id === 'sensitivity')?.status === 'ok');
  assert.ok(rd.pillars.find(p => p.id === 'assumptions')?.status === 'ok');
  assert.ok(rd.stats.bloatCount >= 1);
  assert.ok(rd.stats.templateCount >= 1);
});

test('all four prompt modes emit specialized blueprints while preserving hard constraints', () => {
  const doc = makeDocument(suspectRaw, 'suspect');
  const dfn = analyzeDef(doc, lex);
  assert.equal(PROMPT_MODES.length, 4);

  const pComp = buildPrompt(doc, null, dfn, lex, { level: 5, mode: 'comprehensive' });
  const pAbs = buildPrompt(doc, null, dfn, lex, { level: 5, mode: 'abstract' });
  const pDeai = buildPrompt(doc, null, dfn, lex, { level: 5, mode: 'deai' });
  const pConf = buildPrompt(doc, null, dfn, lex, { level: 5, mode: 'confidence' });

  for (const p of [pComp, pAbs, pDeai, pConf]) {
    assert.match(p, /不改动任何数字/);
    assert.match(p, /锁定符号与引用编号/);
    assert.match(p, /数模自查体检快照/);
  }
  assert.match(pAbs, /摘要专项冲刺蓝图/);
  assert.match(pDeai, /去套话与高区分度重写规范/);
  assert.match(pConf, /立论底气增强与边界收拢规范/);
});
