export function mountApiBalance(root=document) {
  const key=root.querySelector('label[for="key"]'),value=root.querySelector('#balV'),detail=root.querySelector('#balS'),refresh=root.querySelector('#balRf');
  if(!key||!value||!detail||!refresh)return;
  const badge=root.createElement('span');badge.className='api-balance';badge.setAttribute('role','status');
  const label=root.createElement('span'),amount=root.createElement('strong'),button=root.createElement('button');
  label.textContent='账户余额 ';amount.textContent='—';button.type='button';button.className='rf';button.textContent='刷新';button.setAttribute('aria-label','刷新API账户余额');button.onclick=()=>refresh.click();
  badge.append(label,amount,button);key.after(badge);
  const sync=()=>{
    const base=root.querySelector('#base')?.value||'',provider=root.querySelector('#prov')?.value;
    let points=provider==='tongji';try{points ||=new URL(base).hostname==='agi.tongji.edu.cn';}catch{}
    badge.hidden=points;amount.textContent=value.textContent;badge.title=detail.textContent;button.disabled=refresh.disabled;
  };
  new MutationObserver(sync).observe(value,{childList:true,subtree:true,characterData:true});
  new MutationObserver(sync).observe(detail,{childList:true,subtree:true,characterData:true});
  new MutationObserver(sync).observe(refresh,{attributes:true,attributeFilter:['disabled']});
  for(const selector of ['#base','#prov','#key'])for(const type of ['input','change'])root.querySelector(selector)?.addEventListener(type,()=>queueMicrotask(sync));
  sync();
}
if(typeof document!=='undefined')mountApiBalance();
