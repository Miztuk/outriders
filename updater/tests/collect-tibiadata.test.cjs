'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {makeSnapshot,parseRoster,validatePage,SOURCE}=require('../collect-tibiadata.cjs');
const {advance,migrate}=require('../archive.cjs');
const date='2026-12-20',target='2026-12-21';
const seed={date,updated:'21/12/2026 07:30 BRT',members:[['Alice',500,10,null,null],['Bob',500,0,null,null],['Carol',500,-5,null,null]],history:{Alice:[[date,10,'39','500',1000,'1h',10]],Bob:[[date,0,'40','500',2000,'1h',0]],Carol:[[date,-5,'41','500',3000,'1h',-5]]}};
const previous=migrate(seed).report;
const roster=[{name:'Alice',level:501,joined:'2026-01-01',vocation:'Exalted Monk'},{name:'Bob',level:500,joined:'2026-01-01',vocation:'Exalted Monk'},{name:'Carol',level:499,joined:'2026-01-01',vocation:'Exalted Monk'},{name:'Dave',level:300,joined:target,vocation:'Exalted Monk'},{name:'Eve',level:100,joined:target,vocation:'Elite Knight'}];
const collected={roster,highscores:{alice:{rank:38,level:501,value:1100},bob:{rank:40,level:500,value:2000},carol:{rank:42,level:499,value:2900},dave:{rank:70,level:300,value:90}},pages:[{timestamp:'2026-12-22T10:30:00Z',highscore_age:30}],started:'2026-12-22T10:30:00Z',finished:'2026-12-22T10:32:00Z'};
test('delta, loss, zero, absent rank and new baseline; archive updated once',()=>{
  const snap=makeSnapshot(previous,collected,target);assert.deepEqual(snap.members.map(m=>m[2]),[100,0,-100,null,null]);assert.deepEqual(snap.history.Alice[0],[target,100,'38 (+1)','501 (+1)',1100,null,null]);assert.equal(snap.history.Dave[0][4],90);assert.equal(snap.history.Eve[0][4],null);assert.deepEqual(snap.vocations,{Alice:'monk',Bob:'monk',Carol:'monk',Dave:'monk',Eve:'knight'});
  const result=advance(previous,snap,target);assert.equal(result.partitions.length,1);assert.deepEqual(result.report.archive.dates.slice(0,-1),previous.archive.dates);assert.equal(result.report.historySource,SOURCE);assert.equal(result.partitions[0].members.find(x=>x.name==='Dave').daily_rank,null);assert.equal(result.report.achievements.Alice.top1,2);assert.equal(result.report.achievements.Carol.top1,0);assert.equal(result.report.achievements.Dave.daysWithXP,0);assert.equal(previous.archive.dates.length,1);
});
test('rejects stale or afternoon snapshot and unobserved intermediate days',()=>{
  assert.throws(()=>makeSnapshot(previous,{...collected,started:'2026-12-22T19:00:00Z',finished:'2026-12-22T19:01:00Z'},target),/fora da janela/);
  assert.throws(()=>makeSnapshot(previous,{...collected,finished:'2026-12-23T10:32:00Z'},'2026-12-22'),/pendente/);
  assert.throws(()=>makeSnapshot(previous,{...collected,pages:[{timestamp:'2026-12-22T07:00:00Z',highscore_age:30}]},target),/anterior/);
});
test('validates guild roster count and vocabulary',()=>{
  const payload={guild:{name:'Outriders',world:'Inabra',active:true,members:roster,members_total:roster.length}};assert.equal(parseRoster(payload)[0].vocationKey,'monk');assert.throws(()=>parseRoster({guild:{...payload.guild,members_total:99}}),/incompleta/);
});
test('validates actual highscore page metadata',()=>{
  const payload={information:{timestamp:'2026-12-22T10:30:00Z'},highscores:{world:'Inabra',category:'experience',vocation:'monks',highscore_age:30,highscore_page:{current_page:1,total_pages:1,total_records:1},highscore_list:[{rank:1,name:'Alice',world:'Inabra',vocation:'Exalted Monk',level:501,value:1100}]}};
  assert.equal(validatePage(payload,'monk',1).rows[0].value,1100);assert.throws(()=>validatePage({...payload,highscores:{...payload.highscores,highscore_list:[]}},'monk',1),/incompleta/);
});
const {collect,worldReady,afterServerSave}=require('../collect-tibiadata.cjs');
const response=(status,url,body)=>({status,url,ok:status===200,headers:{get:()=>null},text:async()=>typeof body==='string'?body:JSON.stringify(body),json:async()=>body});
test('world must be online with timestamp after server save, accounting for CET and CEST',()=>{
  const day='2026-12-22',now=new Date('2026-12-22T09:30:00Z');
  const world=(status,timestamp)=>({world:{name:'Inabra',status},information:{timestamp}});
  assert.equal(worldReady(world('offline','2026-12-22T09:25:00Z'),now,day).ready,false);
  assert.equal(worldReady(world('online','2026-12-22T08:55:00Z'),now,day).ready,false);
  assert.equal(worldReady(world('online','2026-12-22T09:25:00Z'),now,day).ready,true);
  assert.equal(afterServerSave(Date.parse('2026-12-22T08:59:00Z'),day),false);
  assert.equal(afterServerSave(Date.parse('2026-12-22T09:00:00Z'),day),true);
  assert.equal(afterServerSave(Date.parse('2026-07-22T07:59:00Z'),'2026-07-22'),false);
  assert.equal(afterServerSave(Date.parse('2026-07-22T08:00:00Z'),'2026-07-22'),true);
});
test('daily readiness waits for offline world and stale ranking; reuses first eligible ranking page without official-site request',async()=>{
  let t=Date.parse('2026-12-22T09:30:00Z'),rankCalls=0,guildCalls=0,worldCalls=0;
  const now=()=>new Date(t),info=()=>({timestamp:now().toISOString(),status:{http_code:200}}),delay=async ms=>{t+=ms};
  const request=async url=>{
    if(url.endsWith('/world/Inabra')){worldCalls++;return response(200,url,{information:info(),world:{name:'Inabra',status:worldCalls===1?'offline':'online'}});}
    if(url.endsWith('/guild/Outriders')){guildCalls++;return response(200,url,{information:info(),guild:{name:'Outriders',world:'Inabra',active:true,members_total:1,members:[{name:'Eve',level:300,vocation:'Elite Knight',joined:'2026-01-01'}]}});}
    if(url.endsWith('/experience/knight/1')){rankCalls++;return response(200,url,{information:info(),highscores:{world:'Inabra',category:'experience',vocation:'knights',highscore_age:rankCalls===1?40:0,highscore_page:{current_page:1,total_pages:1,total_records:1},highscore_list:[{rank:1,name:'Eve',world:'Inabra',vocation:'Elite Knight',level:300,value:100000000}]}});}
    throw Error('Unexpected request '+url);
  };
  const c=await collect({daily:true,request,now,delay,spacing:0,log:()=>{}});
  assert.equal(worldCalls,3);assert.equal(guildCalls,1);assert.equal(rankCalls,2);assert.equal(c.queries,2);assert.equal(c.started,'2026-12-22T09:40:00.000Z');assert.equal(c.highscores.eve.value,100000000);
});
test('offline world at deadline does not query guild or ranking',async()=>{
 const now=()=>new Date('2026-12-22T10:50:00Z');let urls=[];
 await assert.rejects(collect({daily:true,now,spacing:0,delay:async()=>{},log:()=>{},request:async url=>{urls.push(url);return response(200,url,{information:{timestamp:now().toISOString(),status:{http_code:200}},world:{name:'Inabra',status:'offline'}});}}),/Janela de readiness encerrada/);
 assert.deepEqual(urls,['https://api.tibiadata.com/v5/world/Inabra']);
});
test('HTTP access denial stops without retrying',async()=>{
 const now=()=>new Date('2026-12-22T09:30:00Z');let urls=[];
 await assert.rejects(collect({daily:true,now,spacing:0,delay:async()=>{},log:()=>{},request:async url=>{urls.push(url);return response(403,url,'denied');}}),/HTTP 403.*sem retry/);
 assert.equal(urls.length,1);
});
test('morning 06h30 window accepts fresh post-save ranking but rejects pre-save highscore',()=>{
 const c={...collected,started:'2026-12-22T09:30:00Z',finished:'2026-12-22T09:32:00Z',pages:[{timestamp:'2026-12-22T09:30:00Z',highscore_age:15}]};
 assert.equal(makeSnapshot(previous,c,target).date,target);
 assert.throws(()=>makeSnapshot(previous,{...c,pages:[{timestamp:'2026-12-22T09:30:00Z',highscore_age:31}]},target),/anterior ao server save/);
});

test('readiness separada não consulta guilda e aproveita página validada na coleta sem reler',async()=>{
 let t=Date.parse('2026-12-22T09:30:00Z'),rankCalls=0,guildCalls=0,worldCalls=0;
 const now=()=>new Date(t),info=()=>({timestamp:now().toISOString(),status:{http_code:200}}),delay=async ms=>{t+=ms};
 const request=async url=>{
   if(url.endsWith('/world/Inabra')){worldCalls++;return response(200,url,{information:info(),world:{name:'Inabra',status:'online'}});}
   if(url.endsWith('/guild/Outriders')){guildCalls++;return response(200,url,{information:info(),guild:{name:'Outriders',world:'Inabra',active:true,members_total:1,members:[{name:'Eve',level:300,vocation:'Elite Knight',joined:'2026-01-01'}]}});}
   if(url.endsWith('/experience/knight/1')){rankCalls++;return response(200,url,{information:info(),highscores:{world:'Inabra',category:'experience',vocation:'knights',highscore_age:rankCalls===1?40:0,highscore_page:{current_page:1,total_pages:1,total_records:1},highscore_list:[{rank:1,name:'Eve',world:'Inabra',vocation:'Elite Knight',level:300,value:100000000}]}});}
   throw Error('Unexpected request '+url);
 };
 const opts={daily:true,request,now,delay,spacing:0,log:()=>{}};
 const ready=await collect({...opts,readinessOnly:true});
 assert.equal(worldCalls,2);assert.equal(rankCalls,2);assert.equal(guildCalls,0);
 const c=await collect({...opts,preflight:JSON.parse(JSON.stringify(ready))});
 assert.equal(rankCalls,2);assert.equal(worldCalls,2);assert.equal(guildCalls,1);assert.equal(c.queries,2);assert.equal(c.highscores.eve.value,100000000);
 await assert.rejects(collect({...opts,preflight:{...ready,day:'2026-12-21'}}),/fora da janela/);
 assert.equal(guildCalls,1);
 t=Date.parse('2026-12-22T10:51:00Z');
 await assert.rejects(collect({...opts,preflight:ready}),/fora da janela/);
 assert.equal(guildCalls,1);
});
