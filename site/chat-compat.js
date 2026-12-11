const policies=new Map();
export function chatRequestBody(url,body) {
  const copy={...body},id=url+'|'+body.model;
  const policy=policies.has(id)?policies.get(id):/(?:^|[-_/])(?:kimi[-_/])?k3[._-]1(?:[-_/]|$)/i.test(body.model||'')?1:undefined;
  if(policy===null)delete copy.temperature;else if(policy!==undefined)copy.temperature=policy;
  return copy;
}
export async function fetchChatCompatible(fetcher,url,init,body) {
  const send=value=>fetcher(url,{...init,body:JSON.stringify(value)});
  const first=chatRequestBody(url,body),response=await send(first);
  if(![400,422].includes(response.status)||init.signal?.aborted)return response;
  const error=await (response.clone ? response.clone() : response).text();
  if(!/temperature/i.test(error))return response;
  const required=error.match(/only\s+(\d+(?:\.\d+)?)\s+(?:is\s+)?(?:allowed|supported)/i)||error.match(/only the default \((\d+(?:\.\d+)?)\) value is supported/i);
  const value=required?Number(required[1]):/(?:unsupported|not supported|does not support|not allowed)/i.test(error)?null:undefined;
  if(value===undefined||(value!==null&&(!Number.isFinite(value)||value<0||value>2)))return response;
  const retry={...first};if(value===null)delete retry.temperature;else retry.temperature=value;
  if(JSON.stringify(retry)===JSON.stringify(first))return response;
  const result=await send(retry);
  if(result.ok)policies.set(url+'|'+body.model,value);
  return result;
}
