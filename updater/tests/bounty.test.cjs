'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {brt}=require('../collect-tibiadata.cjs');
const {offset}=require('../prepare-report.cjs');
const {collect,validatePage}=require('../collect-bounty.cjs');
const {derive,validatePrevious,readState,publish,run,partPath}=require('../run-bounty.cjs');
const day='2026-12-28',target='2026-12-27';
const now=()=>new Date(day+'T10:05:00Z');
const info=()=>({timestamp:now().toISOString(),status:{http_code:200}});
const member=(name,totalPoints,worldRank=totalPoints===null?null:1,joined='2026-12-01')=>({name,totalPoints,worldRank,joined,vocation:'Exalted Monk',level:500});
function snapshot(date=target,members=[member('Alice',100,1),member('Bob',70,2),member('Carol',null)]){
  const time=new Date(offset(date,1)+'T10:05:00Z');
  return {date,updated:brt(time).stamp,observedAt:time.toISOString(),
    ranking:{world:'Inabra',category:'bountypoints',vocation:'all',totalRecords:50,totalPages:1,pages:[{page:1,apiTimestamp:time.toISOString(),highscoreAge:5,rankingTimestamp:new Date(time-300000).toISOString()}]},members};
}
const row=(name,rank,value)=>({name,rank,value,level:500,world:'Inabra',vocation:'Exalted Monk'});
const page=(n,rows,totalRecords=51)=>({information:info(),highscores:{world:'Inabra',category:'bountypoints',vocation:'all',highscore_age:5,highscore_page:{current_page:n,total_pages:Math.max(1,Math.ceil(totalRecords/50)),total_records:totalRecords},highscore_list:rows}});
const first=page(1,[row('Alice',1,1000),...Array.from({length:49},(_,i)=>row('Other '+i,i+2,999-i))]);
const second=page(2,[row('Bob',51,100)]);
const roster={information:info(),guild:{name:'Outriders',world:'Inabra',active:true,members_total:3,members:['Alice','Bob','Carol'].map(name=>({name,level:500,vocation:'Exalted Monk',joined:'2026-12-01'}))}};
const online={information:info(),world:{name:'Inabra',status:'online'}};
function api({pages=[first,second],world=online}={}){
  const calls=[];
  const request=async url=>{
    calls.push(url);
    const body=url.endsWith('/world/Inabra')?world:url.endsWith('/guild/Outriders')?roster:pages[Number(url.split('/').at(-1))-1];
    assert.ok(body,'unexpected request '+url);
    return {ok:true,headers:{get:()=>null},json:async()=>body};
  };
  return {request,calls};
}
test('Bounty collects overall top 1000 pages only, validates roster and marks unranked null',async()=>{
  const a=api(),s=await collect({request:a.request,now,spacing:0,log:()=>{}});
  assert.equal(s.date,target);assert.equal(s.rankingRequests,2);assert.equal(s.requests,4);
  assert.deepEqual(s.members.map(m=>[m.name,m.totalPoints,m.worldRank]),[['Alice',1000,1],['Bob',100,51],['Carol',null,null]]);
  assert.deepEqual(a.calls.filter(x=>x.includes('/highscores/')),['https://api.tibiadata.com/v5/highscores/Inabra/bountypoints/all/1','https://api.tibiadata.com/v5/highscores/Inabra/bountypoints/all/2']);
});
test('Bounty rejects incomplete, duplicate, wrong category and stale ranking pages',async()=>{
  assert.throws(()=>validatePage(page(1,[],51),1),/incompleta/);
  const wrong=structuredClone(first);wrong.highscores.category='experience';
  assert.throws(()=>validatePage(wrong,1),/incorreto/);
  const repeated=page(2,[row('Alice',51,100)]);
  await assert.rejects(collect({request:api({pages:[first,repeated]}).request,now,spacing:0,log:()=>{}}),/duplicado/);
  const stale=structuredClone(second);stale.highscores.highscore_age=120;
  await assert.rejects(collect({request:api({pages:[first,stale]}).request,now,spacing:0,log:()=>{}}),/server save/);
});
test('exactly 20 pages for a complete 1000-character ranking, no vocation filter or page 21',async()=>{
  const pages=Array.from({length:20},(_,i)=>page(i+1,Array.from({length:50},(_,j)=>{
    const rank=i*50+j+1;
    return row(rank===1000?'Alice':'Ranked '+rank,rank,1001-rank);
  }),1000));
  const a=api({pages}),s=await collect({request:a.request,now,spacing:0,log:()=>{}});
  assert.equal(s.rankingRequests,20);assert.equal(s.ranking.totalRecords,1000);
  assert.equal(s.members[0].worldRank,1000);
  assert.ok(a.calls.filter(x=>x.includes('/highscores/')).every(x=>x.includes('/bountypoints/all/')));
});
test('Bounty waits for a post-save first page and reuses the eligible page',async()=>{
  const stale=structuredClone(first);stale.highscores.highscore_age=120;
  const a=api();let count=0,ms=now().getTime();
  const request=async url=>{
    if(url.endsWith('/bountypoints/all/1')&&count++===0)return {ok:true,headers:{get:()=>null},json:async()=>stale};
    return a.request(url);
  };
  const s=await collect({request,now:()=>new Date(ms),delay:async duration=>{ms+=duration},spacing:0,log:()=>{}});
  assert.equal(s.rankingRequests,3);assert.equal(s.members[0].totalPoints,1000);
  assert.equal(a.calls.filter(x=>x.endsWith('/bountypoints/all/1')).length,1);
});
test('Bounty HTTP failures are not treated as missing members or retried',async()=>{
  let calls=0;
  await assert.rejects(collect({request:async()=>{calls++;return {ok:false,status:429}},now,spacing:0}),/HTTP 429/);
  assert.equal(calls,1);
});
test('first snapshot is baseline: no daily gains/ranks or achievements; zeros are real totals',()=>{
  const s=snapshot(target,[member('Alice',100),member('Bob',0,2),member('Carol',null)]);
  const {report,partition}=derive(null,s);
  assert.equal(report.archive.dates[0].knownPoints,2);
  assert.equal(report.archive.dates[0].knownGains,0);
  assert.ok(partition.members.every(m=>m.pointsGained===null&&m.daily_rank===null));
  assert.ok(Object.values(report.achievements).every(x=>x.top1===0&&x.pointsSinceTracking===0));
  assert.equal(report.members[1].totalPoints,0);
  validatePrevious(JSON.parse(JSON.stringify(report)),partition);
});
test('consecutive Bounty snapshots rank ties and preserve unavailable/rejoining/decreased totals',()=>{
  const initial=derive(null,snapshot(target,[member('Alice',100),member('Bob',80,2),member('Carol',null),member('Dee',50,3),member('Departed',10,4),member('Zero',20,5)]));
  const date=offset(target,1),{report,partition}=derive(initial.report,snapshot(date,[member('Alice',127),member('Bob',107,2),member('Carol',90,3),member('Dee',40,4),member('New',500,1,date),member('Zero',20,5)]));
  const rows=Object.fromEntries(partition.members.map(m=>[m.name,m]));
  assert.deepEqual([rows.Alice.pointsGained,rows.Bob.pointsGained,rows.Alice.daily_rank,rows.Bob.daily_rank],[27,27,1,1]);
  assert.equal(rows.Zero.pointsGained,0);assert.equal(rows.Zero.daily_rank,3);
  assert.equal(rows.Carol.deltaStatus,'noPreviousTotal');assert.equal(rows.Dee.deltaStatus,'totalDecreased');assert.equal(rows.New.deltaStatus,'newMember');
  assert.equal(report.achievements.Alice.top1,1);assert.equal(report.achievements.Bob.top1,1);assert.equal(report.achievements.Zero.top3,0);
  assert.ok(report.achievements.Departed);assert.deepEqual(report.archive.dates.slice(0,-1),initial.report.archive.dates);
  validatePrevious(JSON.parse(JSON.stringify(report)),partition);
  const gap=derive(report,snapshot(offset(date,2),[member('Alice',200)]));
  assert.equal(gap.partition.members[0].pointsGained,null);assert.equal(gap.partition.members[0].deltaStatus,'gap');
  assert.equal(gap.report.archive.dates.length,3);
});
test('rolling window does not delete archived dates and requires all daily gains',()=>{
  let r=null;
  for(let i=0;i<35;i++)r=derive(r?.report,snapshot(offset(target,i),[member('Alice',100+i)]));
  assert.equal(r.report.archive.dates.length,35);
  assert.equal(r.report.history.Alice.length,30);
  assert.equal(r.report.members[0].points7d,7);assert.equal(r.report.members[0].points30d,30);
  assert.equal(r.report.achievements.Alice.daysWithGain,34);
});
test('Bounty branch creates independent root, preserves partitions, no duplicate or stale push',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'bounty-branch-test-')),root=path.join(tmp,'work'),remote=path.join(tmp,'remote.git');
  const git=(cwd,args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  try{
    git(tmp,['init','--bare',remote]);git(tmp,['clone',remote,root]);git(root,['checkout','-b','main']);
    fs.writeFileSync(path.join(root,'report-data.json'),'unchanged');fs.writeFileSync(path.join(root,'index.html'),'unchanged');
    git(root,['add','.']);git(root,['-c','user.name=Tester','-c','user.email=t@example.com','commit','-m','main seed']);git(root,['push','-u','origin','main']);
    const main=git(root,['rev-parse','HEAD']);
    const state=readState(root);assert.equal(state.head,null);
    const a=publish(root,state,snapshot());
    assert.equal(a.baseline,true);
    assert.equal(git(root,['rev-list','--parents','-n','1',a.commit]),a.commit);
    assert.equal(git(root,['ls-tree','-r','--name-only',a.commit]),[ 'bounty-data.json',partPath(target)].sort().join('\n'));
    assert.equal(git(root,['rev-parse','HEAD']),main);assert.equal(git(root,['status','--porcelain']),'');
    assert.equal(git(root,['ls-remote','origin','refs/heads/main']).split(/\s+/)[0],main);
    const next=readState(root);
    const b=publish(root,next,snapshot(offset(target,1),[member('Alice',110)]));
    assert.equal(b.baseline,false);
    assert.equal(git(root,['show',a.commit+':'+partPath(target)]),git(root,['show',b.commit+':'+partPath(target)]));
    assert.throws(()=>publish(root,next,snapshot(offset(target,2))),/mudou/);
    const same=await run(root,{now:()=>new Date('2026-12-29T10:05:00Z'),collector:()=>{throw Error('must not collect')}});
    assert.equal(same.changed,false);
    assert.equal(git(root,['rev-parse','HEAD']),main);assert.equal(git(root,['status','--porcelain']),'');
    assert.equal(fs.readFileSync(path.join(root,'report-data.json'),'utf8'),'unchanged');
  }finally{fs.rmSync(tmp,{force:true,recursive:true});}
});
test('Bounty starts only on December 28; refuses out-of-window without collection',async()=>{
  const r=await run('.', {now:()=>new Date('2026-12-27T10:05:00Z'),collector:()=>{throw Error('must not collect')}});
  assert.equal(r.changed,false);
  await assert.rejects(collect({now:()=>new Date('2026-12-28T14:00:00Z'),request:()=>{throw Error('must not query')}}),/Fora da janela/);
});
