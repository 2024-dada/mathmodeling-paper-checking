export const WRITING_DIMENSIONS = [
  ['clarity','清晰准确',25],['academic','学术文体',20],['rigor','表达严谨',25],['coherence','连贯结构',20],['fluency','语言流畅',10]
];
export function readingCoverage(doc) {
  const pages=doc.extraction?.pages;
  if(doc.sourceFormat!=='pdf')return {limited:false,label:'仅评价所提供文本，未验证外部事实',missing:[]};
  if(!pages?.length||pages.some(p=>!Number.isFinite(p.characters)))return {limited:true,label:'PDF逐页文字覆盖未知，暂不提供全文总分',missing:[]};
  const missing=pages.filter(p=>p.characters<80).map(p=>p.page);
  return {limited:missing.length>0,label:missing.length?'PDF第 '+missing.join('、')+' 页文字不足，可能是扫描、空白或字体解码问题；仅评价可读片段':'已提取全部页文字；不代表公式、图表和阅读顺序完整',missing};
}
export function evaluateWritingScore(raw,doc,locate) {
  const coverage=readingCoverage(doc),source=doc.sourceText??doc.text??'';
  const dimensions=WRITING_DIMENSIONS.map(([id,label,weight])=>{
    const d=raw?.[id];
    if(!d||!Number.isFinite(d.score)||d.score<0||d.score>100||typeof d.reason!=='string'||!d.reason.trim()||typeof d.quote!=='string'||!d.quote.trim())return {id,label,weight,score:null,reason:'评分或原文依据不足'};
    const quote=locate(source,d.quote);
    return quote?{id,label,weight,score:Math.round(d.score),reason:d.reason,quote}:{id,label,weight,score:null,reason:'评分依据无法定位原文'};
  });
  const complete=dimensions.every(d=>d.score!==null);
  return {dimensions,coverage,total:complete&&!coverage.limited?Math.round(dimensions.reduce((n,d)=>n+d.score*d.weight/100,0)):null,notice:'语言质量模型估评；未做评分者校准，不评价研究正确性、创新性或获奖概率。建议数量不作为扣分依据。'};
}
export function reasoningReview(item) {
  return item.category==='reasoning'||/独立验证|外部验证|因果|必然归因|推断强度|证明.*假设|验证性断言/.test(item.problem);
}
