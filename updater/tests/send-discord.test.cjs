'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {plan,validate,payloads,webhookURL,send,partitionPath}=require('../send-discord.cjs');
const {whatsappText}=require('../../ranking-share.js');
const root=path.resolve(__dirname,'../..');
const report=JSON.parse(fs.readFileSync(path.join(root,'report-data.json'),'utf8'));
const partition=JSON.parse(fs.readFileSync(path.join(root,partitionPath(report.date)),'utf8'));
const input={event:'push',attempt:1,report};
test('daily push only sends for a new latest partition, installation sends a test, reruns skip',()=>{
  assert.equal(plan({...input,addedPaths:[partitionPath(report.date)]}).mode,'daily');
  assert.equal(plan({...input,addedPaths:['history/2026/01/2026-01-01.json']}).mode,'skip');
  assert.equal(plan({...input,addedPaths:['.github/workflows/discord-ranking.yml']}).mode,'test');
  assert.equal(plan({...input,attempt:2,addedPaths:[partitionPath(report.date)]}).mode,'skip');
  assert.equal(plan({...input,event:'workflow_dispatch',manualTest:true}).mode,'test');
  assert.equal(plan({...input,event:'workflow_dispatch',manualTest:false}).mode,'skip');
});
test('Discord uses exactly the same member lines as WhatsApp and checks published data',()=>{
  validate(report,partition);
  assert.throws(()=>validate(report,{...partition,date:'2026-01-01'}),/fechamento/);
  assert.throws(()=>validate(report,{...partition,members:partition.members.slice(1)}),/Cobertura/);
  const ps=payloads(report),discord=ps.flatMap(p=>p.embeds.flatMap(e=>e.description.split('\n'))).filter(l=>/^\d+\. /.test(l));
  const copy=whatsappText(report).split('\n').filter(l=>/^\d+\. /.test(l));
  assert.deepEqual(discord,copy);
  assert.ok(ps.every(p=>p.embeds[0].description.length<=4096));
  assert.ok(ps.every(p=>p.allowed_mentions.parse.length===0));
  assert.ok(payloads(report,{test:true})[0].embeds[0].title.startsWith('[TESTE]'));
});
test('large reports are split without dropping or splitting a character line',()=>{
  const r={date:'2026-01-01',members:Array.from({length:260},(_,i)=>['Character '+i,100,1e6+i]),history:{}};
  const ps=payloads(r),lines=ps.flatMap(p=>p.embeds[0].description.split('\n')).filter(l=>/^\d+\. /.test(l));
  assert.ok(ps.length>1);
  assert.equal(lines.length,r.members.length);
  assert.deepEqual(lines,whatsappText(r).split('\n').filter(l=>/^\d+\. /.test(l)));
  assert.ok(ps.every(p=>p.embeds[0].description.length<=4096));
});
test('webhook confirmation: successful ID, no retries on failures, blocks non-Discord destinations',async()=>{
  const u=webhookURL('https://discord.com/api/webhooks/123/fake-token');
  assert.equal(u.searchParams.get('wait'),'true');
  assert.throws(()=>webhookURL('https://example.com/api/webhooks/123/fake-token'),/inválido/);
  let calls=0;
  const id=await send(u,payloads(report)[0],async(url,opts)=>{calls++;assert.equal(opts.method,'POST');assert.equal(opts.redirect,'error');return {ok:true,json:async()=>({id:'123456'})}});
  assert.equal(id,'123456');assert.equal(calls,1);
  await assert.rejects(send(u,{},async()=>{calls++;return {ok:false,status:429}}),/HTTP 429/);
  assert.equal(calls,2);
  await assert.rejects(send(u,{},async()=>{throw Error('private url')}),/não confirmou/);
});
