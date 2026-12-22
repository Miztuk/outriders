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
  const snap=makeSnapshot(previous,collected,target);assert.deepEqual(snap.members.map(m=>m[2]),[100,0,-100,null,null]);assert.deepEqual(snap.history.Alice[0],[target,100,'38 (+1)','501 (+1)',1100,null,null]);assert.equal(snap.history.Dave[0][4],90);assert.equal(snap.history.Eve[0][4],null);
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
