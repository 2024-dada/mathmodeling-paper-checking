import test from 'node:test';import assert from 'node:assert/strict';
import {evaluateWritingScore,readingCoverage,reasoningReview} from '../site/writing-score.js';
import {normalizeLanguageIssue} from '../site/writing-quality.js';
const source='This sentence is clear.';
const locate=(s,q)=>s.includes(q)?q:null;
const raw=Object.fromEntries(['clarity','academic','rigor','coherence','fluency'].map((k,i)=>[k,{score:[90,80,70,80,100][i],reason:'具体表达依据',quote:source}]));
test('weighted score is calculated locally from five dimensions',()=>{assert.equal(evaluateWritingScore(raw,{text:source},locate).total,82);});
test('insufficient readable text with missing pages cannot produce a reliable score',()=>{const s=evaluateWritingScore(raw,{text:source,sourceFormat:'pdf',extraction:{pages:[{page:1,characters:0},{page:2,characters:800}]}},locate);assert.equal(s.total,null);assert.equal(s.dimensions[0].score,90);assert.deepEqual(s.coverage.missing,[1]);});
test('missing or fabricated scoring evidence cannot become a score',()=>{assert.equal(evaluateWritingScore({...raw,clarity:{...raw.clarity,quote:'invented'}},{text:source},locate).total,null);assert.equal(evaluateWritingScore(undefined,{text:source},locate).total,null);});
test('unknown PDF coverage cannot be called a full reading',()=>assert.equal(readingCoverage({sourceFormat:'pdf'}).limited,true));
test('actual grammar errors are not downgraded by parallel-form rule',()=>{const a={necessity:'required',problem:'并列结构不一致，缺少主语和谓语，存在语法错误。'};assert.equal(normalizeLanguageIssue(a).necessity,'required');});
test('model validation critique is separated from mandatory language editing',()=>{assert.equal(reasoningReview({problem:'缺少独立验证，不能单独确认模型。'}),true);assert.equal(reasoningReview({problem:'单词拼写错误。'}),false);});

test('image pages do not block scoring sufficient readable prose or lower its score',()=>{
 const s=evaluateWritingScore(raw,{sourceText:source.repeat(100),sourceFormat:'pdf',extraction:{pages:[{page:1,characters:0},{page:2,characters:2000}]}},locate);
 assert.equal(s.total,82);assert.equal(s.scope,'readable-text');assert.deepEqual(s.coverage.missing,[1]);assert.equal(s.unavailableReason,null);
});
test('unavailable scoring evidence is reported separately from reading coverage',()=>{
 const s=evaluateWritingScore(undefined,{text:source.repeat(100),sourceFormat:'pdf'},locate);
 assert.equal(s.total,null);assert.match(s.unavailableReason,/评分依据/);
});

import {independentWritingScore,scoringSamples} from '../site/writing-score.js';
const strongSentence='The model describes observed changes while preserving the stated scope and limitations.';
const richDoc={text:Array.from({length:120},(_,i)=>strongSentence+' Section '+i+' discusses the methods and their interpretation.').join('\n')};
function scoringReply(score=85){return {quality:Object.fromEntries(['clarity','academic','rigor','coherence','fluency'].map(k=>[k,{score,reason:'主语与研究动作明确且保留适用条件。',quote:strongSentence}])),observations:['clarity','academic','rigor','coherence','fluency'].map(k=>({sampleId:1,dimension:k,kind:'strength',severity:'minor',quote:strongSentence,effect:'研究动作和适用条件能够直接对应。'}))};}
test('independent scoring receives deterministic prose samples without lint diagnoses',async()=>{
 let calls=0;const score=await independentWritingScore(richDoc,{chatMessagesJSON:async messages=>{calls++;const input=JSON.parse(messages[1].content);assert.ok(input.samples.length>1);assert.equal(input.issues,undefined);assert.equal(input.diagnostics,undefined);return scoringReply();}},locate);
 assert.equal(calls,1);assert.equal(score.version,3);assert.equal(score.total,85);assert.deepEqual(scoringSamples(richDoc.text),scoringSamples(richDoc.text));
});
test('unsupported low language scores are withheld rather than automatically raised',async()=>{
 const s=await independentWritingScore(richDoc,{chatMessagesJSON:async()=>scoringReply(65)},locate);assert.equal(s.total,null);assert.match(s.unavailableReason,/低于70/);
});
test('formula criticism is excluded from language score evidence',async()=>{
 const r=scoringReply();r.observations=r.observations.map(o=>({...o,effect:'公式参数顺序错误，需要改为另一种模型。'}));
 const s=await independentWritingScore(richDoc,{chatMessagesJSON:async()=>r},locate);assert.equal(s.total,null);
});
test('scoring request failures do not throw away completed polishing guidance',async()=>{
 const s=await independentWritingScore(richDoc,{chatMessagesJSON:async()=>{throw Error('HTTP 429');}},locate);assert.equal(s.total,null);assert.match(s.unavailableReason,/HTTP 429/);
});
test('agreement errors survive even when the model explanation mentions parallel form',()=>{
 const a={necessity:'required',problem:'两个并列分句形式不一致。',instruction:'分别修正两处主谓一致。'};assert.equal(normalizeLanguageIssue(a).necessity,'required');
});
test('formula bounds and assumption support are review matters',()=>{
 assert.equal(reasoningReview({problem:'求和符号没有显示上限n。'}),true);assert.equal(reasoningReview({problem:'将等频率归因于假设会造成假设与推论不匹配。'}),true);
});

test('single-line manuscripts are sampled beyond their opening rather than cut mid-sentence',()=>{
 const text=Array.from({length:100},(_,i)=>'Region '+i+' describes observations and preserves the conditions supporting the interpretation.').join(' ');
 const samples=scoringSamples(text);assert.ok(samples.length>=3);assert.match(samples.at(-1).text,/Region 8[0-9]|Region 9[0-9]/);assert.ok(samples.every(s=>/[.!?]$/.test(s.text)));
});
test('watermarks and numbered equations are not scoring prose',()=>{
 const samples=scoringSamples('mmmm mmm mm\nE = mc2\n'+richDoc.text+'\nReferences\nA fabricated bibliography line is not prose for scoring.');
 assert.ok(samples.every(s=>!s.text.includes('E =')&&!s.text.includes('fabricated bibliography')));
});
test('a genuinely supported low score remains low without an award-based floor',async()=>{
 const samples=scoringSamples(richDoc.text),r=scoringReply(65);r.observations=[];
 for(const dimension of ['clarity','academic','rigor','coherence','fluency'])for(const sample of samples.slice(0,2))r.observations.push({sampleId:sample.id,dimension,kind:'weakness',severity:'major',quote:sample.text.split('\n')[0],effect:'句中动作的施事和所指均无法确定，需要多次重读才能理解。'});
 const result=await independentWritingScore(richDoc,{chatMessagesJSON:async()=>r},locate);assert.equal(result.total,65);
});

test('catalog evidence IDs avoid requiring duplicate copied quotes and observation fields',async()=>{
 const result=await independentWritingScore(richDoc,{chatMessagesJSON:async messages=>{
  const request=JSON.parse(messages[1].content);assert.equal(request.rubricVersion,3);assert.ok(request.evidenceCatalog.length);
  return {quality:Object.fromEntries(['clarity','academic','rigor','coherence','fluency'].map(k=>[k,{score:'85 / 100',reason:'句中对象和动作明确且适用范围表达清楚。',evidenceIds:[request.evidenceCatalog[0].id]}]))};
 }},locate);assert.equal(result.total,85);assert.deepEqual(result.validationErrors,[]);
});
test('invented evidence IDs are rejected with an actionable specific reason',async()=>{
 const result=await independentWritingScore(richDoc,{chatMessagesJSON:async()=>({quality:Object.fromEntries(['clarity','academic','rigor','coherence','fluency'].map(k=>[k,{score:85,reason:'表达清楚且具有明确的主体。',evidenceIds:['S999E999']}]))})},locate);
 assert.equal(result.total,null);assert.ok(result.validationErrors.every(e=>e.code==='unlocated-evidence'));assert.match(result.unavailableReason,/ID/);
});
test('technical interval interpretation and assumption references require author review',()=>{
 assert.equal(reasoningReview({problem:'Assumption 4 的引用指向错误，应核对假设编号。'}),true);assert.equal(reasoningReview({problem:'Bayesian context requires credible intervals instead of confidence intervals.'}),true);
});

import {isNonLanguageScoreReason} from '../site/writing-score.js';
test('praising scientific wording does not become a technical deduction',()=>{
 for(const reason of ['没有把相关性写成因果，限定语使用准确。','模型描述中的主体和动作清楚。','公式前后的说明语句衔接自然。','未将提取错误计入语言分。','未发现因果混淆，措辞与条件对应明确。'])assert.equal(isNonLanguageScoreReason(reason),false,reason);
});
test('affirmative technical deductions remain excluded',()=>{
 for(const reason of ['公式推导错误，影响清晰度。','参数顺序错误，需要改为另一种模型。','模型假设不合理，应当扣分。','因果推断不成立。','水印导致句子不清。'])assert.equal(isNonLanguageScoreReason(reason),true,reason);
});
test('a negative technical deduction preserves its original reason for audit',async()=>{
 const r=scoringReply();r.quality.clarity.reason='公式推导错误，导致论述结果不正确。';
 const result=await independentWritingScore(richDoc,{chatMessagesJSON:async()=>r},locate);assert.equal(result.total,null);assert.ok(result.validationErrors.some(e=>e.code==='non-language'&&e.detail===r.quality.clarity.reason));
});
test('positive causal-expression assessment can receive a language score',async()=>{
 const r=scoringReply();r.quality.clarity.reason='没有把相关性写成因果，句子主语与研究动作明确。';
 const result=await independentWritingScore(richDoc,{chatMessagesJSON:async()=>r},locate);assert.equal(result.total,85);
});
