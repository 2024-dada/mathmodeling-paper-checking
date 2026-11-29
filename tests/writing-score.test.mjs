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
