export const WRITING_DIMENSIONS = [
  ['clarity','清晰准确',25],['academic','学术文体',20],['rigor','表达严谨',25],['coherence','连贯结构',20],['fluency','语言流畅',10]
];
export function readingCoverage(doc) {
  const pages=doc.extraction?.pages;
  if(doc.sourceFormat!=='pdf')return {limited:false,label:'仅评价所提供文本，未验证外部事实',missing:[]};
  if(!pages?.length||pages.some(p=>!Number.isFinite(p.characters)))return {limited:true,label:'PDF逐页文字覆盖未知，评分仅依据可提取文字',missing:[]};
  const missing=pages.filter(p=>p.characters<80).map(p=>p.page);
  return {limited:missing.length>0,label:missing.length?'PDF第 '+missing.join('、')+' 页未提取到足够文字，可能是图片、空白或解码问题；这些页不参与语言评价':'已提取全部页文字；不代表公式、图表和阅读顺序完整',missing};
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
  const readableLength=source.replace(/\b(?:MATHmodels|m+)\b/gi,'').replace(/\s/g,'').length;
  const sufficientText=!coverage.limited||readableLength>=1000;
  const unavailableReason=!complete?'模型评分依据不完整或无法定位，未生成综合分。':!sufficientText?'可读正文不足，尚不足以稳定评价语言。':null;
  return {dimensions,coverage,unavailableReason,scope:coverage.limited?'readable-text':'provided-text',total:complete&&sufficientText?Math.round(dimensions.reduce((n,d)=>n+d.score*d.weight/100,0)):null,notice:'语言质量模型估评；未做评分者校准，不评价研究正确性、创新性或获奖概率。建议数量不作为扣分依据。'};
}
export function reasoningReview(item) {
  return item.category==='reasoning'||/独立验证|外部验证|因果|必然归因|推断强度|证明.*假设|验证性断言/.test(item.problem);
}
