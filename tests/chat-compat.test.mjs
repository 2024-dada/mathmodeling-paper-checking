import test from 'node:test';import assert from 'node:assert/strict';
import {chatRequestBody,fetchChatCompatible} from '../site/chat-compat.js';
import {Client,net} from '../site/engine.js';
const ok=()=>new Response(JSON.stringify({choices:[{message:{content:'{"ok":true}'}}]}),{headers:{'content-type':'application/json'}});
test('Kimi k3.1 requests use the allowed temperature without mutating caller input',()=>{const body={model:'kimi-k3.1-pro',temperature:0,messages:[]};assert.equal(chatRequestBody('https://gateway.invalid/chat',body).temperature,1);assert.equal(body.temperature,0);});
test('an explicit temperature rejection retries once and remembers only a successful policy',async()=>{
 const sent=[];const fetcher=async(_url,init)=>{sent.push(JSON.parse(init.body));return sent.length===1?new Response('invalid temperature: only 1 is allowed for this model',{status:400}):ok();};
 const body={model:'custom-model',temperature:0,messages:[],stream:true};const signal=new AbortController().signal;
 await fetchChatCompatible(fetcher,'https://temperature.invalid/chat',{signal},body);await fetchChatCompatible(fetcher,'https://temperature.invalid/chat',{signal},body);
 assert.deepEqual(sent.map(x=>x.temperature),[0,1,1]);assert.ok(sent.every(x=>x.stream));assert.equal(body.temperature,0);
});
test('auth failures and unrelated validation errors do not trigger temperature retries',async()=>{
 for(const status of [400,401]){let calls=0;await fetchChatCompatible(async()=>{calls++;return new Response('invalid API key',{status});},'https://errors.invalid/chat',{}, {model:'ordinary',temperature:0});assert.equal(calls,1);}
});
test('unsupported temperature can be omitted and bounded retry never loops',async()=>{
 const sent=[];await fetchChatCompatible(async(_u,init)=>{sent.push(JSON.parse(init.body));return new Response('temperature unsupported parameter',{status:400});},'https://unsupported.invalid/chat',{}, {model:'special',temperature:0});assert.equal(sent.length,2);assert.ok(!('temperature'in sent[1]));
});
test('connection test and streamed review share the temperature policy',async()=>{
 const original=net.fetch,sent=[];net.fetch=async(_url,init)=>{sent.push(JSON.parse(init.body));return ok();};
 try{const c=new Client({key:'fixture-only',base:'https://example.invalid/v1',model:'kimi-k3.1-pro'});await c.chatText('test',0);await c.chatMessagesJSON([{role:'user',content:'review'}],{stream:true});assert.equal(sent.length,2);assert.ok(sent.every(x=>x.temperature===1));assert.equal(c.usage.calls,2);}finally{net.fetch=original;}
});
