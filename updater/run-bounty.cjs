'use strict';
// Only the independent, non-Pages bounty-data branch is written. No checkout
// changes, no force-push, and no changes to the XP report or its partitions.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {brt}=require('./collect-tibiadata.cjs');
const {offset}=require('./prepare-report.cjs');
const {collect,FIRST_DAY,WINDOW,validName,VOCATIONS}=require('./collect-bounty.cjs');
const BRANCH='bounty-data',REF='refs/heads/'+BRANCH,REPORT='bounty-data.json';
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const int=Number.isSafeInteger;
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const partPath=date=>{check(validDate(date),'Data Bounty inválida');return 'bounty-history/'+date.slice(0,4)+'/'+date.slice(5,7)+'/'+date+'.json';};
const key=s=>s.toLocaleLowerCase('en-US');
const json=v=>JSON.stringify(v)+'\n';
function validateSnapshot(s){
  check(validDate(s.date)&&s.ranking?.world==='Inabra'&&s.ranking.category==='bountypoints'&&s.ranking.vocation==='all','Snapshot Bounty inválido');
  const time=new Date(s.observedAt),local=brt(time);
  check(local.date===offset(s.date,1)&&local.date>=FIRST_DAY&&local.minute>=WINDOW.start&&local.minute<=WINDOW.end&&s.updated===local.stamp,'Horário do snapshot Bounty inválido');
  const r=s.ranking;
  check(int(r.totalRecords)&&r.totalRecords>=0&&r.totalRecords<=1000&&int(r.totalPages)&&r.totalPages===Math.max(1,Math.ceil(r.totalRecords/50))&&Array.isArray(r.pages)&&r.pages.length===r.totalPages,'Metadados do ranking Bounty inválidos');
  const timestamps=r.pages.map((p,i)=>{
    const t=Date.parse(p.rankingTimestamp),api=Date.parse(p.apiTimestamp);
    check(p.page===i+1&&int(p.highscoreAge)&&p.highscoreAge>=0&&p.highscoreAge<=120&&Number.isFinite(t)&&Number.isFinite(api)&&api-p.highscoreAge*60000===t&&Math.abs(api-time.getTime())<=30*60000,'Página Bounty sem evidência temporal válida');
    return t;
  });
  const {afterServerSave}=require('./collect-tibiadata.cjs');
  check(timestamps.every(t=>afterServerSave(t,local.date))&&Math.max(...timestamps)-Math.min(...timestamps)<=15*60000,'Ranking Bounty sem fechamento matinal consistente');
  check(Array.isArray(s.members)&&s.members.length>0,'Roster Bounty vazio/inválido');
  const names=new Set();
  for(const m of s.members){
    check(validName(m.name)&&!names.has(key(m.name))&&VOCATIONS.has(m.vocation)&&int(m.level)&&m.level>0&&validDate(m.joined)&&m.joined<=local.date,'Membro Bounty inválido/duplicado');
    names.add(key(m.name));
    check(m.totalPoints===null?m.worldRank===null:int(m.totalPoints)&&m.totalPoints>=0&&int(m.worldRank)&&m.worldRank>0&&m.worldRank<=r.totalRecords,'Total/rank Bounty inválido: '+m.name);
  }
}
function entry(part){
  return {date:part.date,rosterStatus:'confirmed',memberCount:part.members.length,knownPoints:part.members.filter(m=>m.totalPoints!==null).length,knownGains:part.members.filter(m=>m.pointsGained!==null).length};
}
function validatePrevious(prev,last){
  check(prev.schemaVersion===1&&prev.metric==='bountyPoints'&&last.schemaVersion===1&&last.metric==='bountyPoints'&&last.date===prev.date&&last.rosterStatus==='confirmed','Base Bounty inconsistente');
  validateSnapshot(last);
  const dates=prev.archive?.dates;
  check(Array.isArray(dates)&&dates.length>0&&dates.every((d,i)=>validDate(d.date)&&(!i||d.date>dates[i-1].date))&&dates.at(-1).date===prev.date,'Índice Bounty inconsistente');
  assert.deepEqual(dates.at(-1),entry(last));
  assert.deepEqual(prev.members.map(({points7d,points30d,...m})=>m),last.members);
  check(prev.history&&prev.achievements,'Projeção ou conquistas Bounty ausentes');
  for(const m of last.members)assert.deepEqual(prev.history[m.name]?.at(-1),[last.date,m.totalPoints,m.worldRank,m.pointsGained,m.daily_rank]);
}
function derive(prev,snapshot){
  validateSnapshot(snapshot);
  if(prev)check(prev.date<snapshot.date,'Data Bounty não inédita');
  const {date,updated,observedAt,ranking}=snapshot;
  const prior=new Map((prev?.members??[]).map(m=>[m.name,m]));
  const consecutive=prev&&offset(prev.date,1)===date;
  const members=snapshot.members.map(m=>{
    const old=prior.get(m.name);
    let pointsGained=null,deltaStatus;
    if(m.totalPoints===null)deltaStatus='notRanked';
    else if(!prev)deltaStatus='baseline';
    else if(!consecutive)deltaStatus='gap';
    else if(!old||m.joined>prev.date)deltaStatus='newMember';
    else if(old.totalPoints===null)deltaStatus='noPreviousTotal';
    else if(m.totalPoints<old.totalPoints)deltaStatus='totalDecreased';
    else{pointsGained=m.totalPoints-old.totalPoints;deltaStatus='observed';}
    return {...m,pointsGained,deltaStatus,daily_rank:null};
  });
  const ordered=members.filter(m=>m.pointsGained!==null).sort((a,b)=>b.pointsGained-a.pointsGained||a.name.localeCompare(b.name));
  for(let i=0;i<ordered.length;i++)ordered[i].daily_rank=i>0&&ordered[i-1].pointsGained===ordered[i].pointsGained?ordered[i-1].daily_rank:i+1;
  const partition={schemaVersion:1,metric:'bountyPoints',date,updated,observedAt,ranking,rosterStatus:'confirmed',members};
  const floor=offset(date,-29),history=Object.create(null);
  for(const [name,rows] of Object.entries(prev?.history??{})){
    const retained=rows.filter(row=>row[0]>=floor);
    if(retained.length)history[name]=structuredClone(retained);
  }
  const achievements=Object.assign(Object.create(null),structuredClone(prev?.achievements??{}));
  for(const m of members){
    (history[m.name]??=[]).push([date,m.totalPoints,m.worldRank,m.pointsGained,m.daily_rank]);
    const a=achievements[m.name]??={top1:0,top3:0,daysWithGain:0,pointsSinceTracking:0};
    if(m.pointsGained>0){
      a.daysWithGain++;a.pointsSinceTracking+=m.pointsGained;
      if(m.daily_rank===1)a.top1++;
      if(m.daily_rank<=3)a.top3++;
      check(Object.values(a).every(int),'Contador Bounty excedeu inteiro seguro');
    }
  }
  function rolling(name,n){
    const rows=history[name],byDate=new Map(rows.map(r=>[r[0],r[3]]));
    let sum=0;
    for(let i=0;i<n;i++){
      const v=byDate.get(offset(date,-i));
      if(!int(v))return null;
      sum+=v;check(int(sum),'Soma Bounty inválida');
    }
    return sum;
  }
  const report={schemaVersion:1,metric:'bountyPoints',date,updated,observedAt,
    source:'TibiaData v5 — Inabra, Bounty Points, top 1000 geral; diferenças entre snapshots matinais consecutivos.',
    archive:{dates:[...(prev?.archive.dates??[]),entry(partition)]},achievements,history,
    members:members.map(m=>({...m,points7d:rolling(m.name,7),points30d:rolling(m.name,30)}))};
  return {report,partition};
}
function git(root,args,{input,env={}}={}){
  return execFileSync('git',args,{cwd:root,encoding:'utf8',input,env:{...process.env,...env},stdio:['pipe','pipe','pipe'],maxBuffer:16*1024*1024}).trim();
}
function remoteHead(root){
  const lines=git(root,['ls-remote','--heads','origin',REF]).split('\n').filter(Boolean);
  check(lines.length<=1,'Ref Bounty ambígua');
  if(!lines.length)return null;
  const [sha,ref]=lines[0].split(/\s+/);
  check(/^[0-9a-f]{40}$/.test(sha)&&ref===REF,'Ref Bounty inválida');return sha;
}
function readState(root){
  const head=remoteHead(root);
  if(!head)return {head:null,previous:null};
  git(root,['fetch','--no-tags','origin',REF]);
  check(git(root,['rev-parse','FETCH_HEAD'])===head,'Branch Bounty mudou durante leitura');
  const previous=JSON.parse(git(root,['show',head+':'+REPORT]));
  const last=JSON.parse(git(root,['show',head+':'+partPath(previous.date)]));
  validatePrevious(previous,last);
  const paths=git(root,['ls-tree','-r','--name-only',head]).split('\n').sort();
  assert.deepEqual(paths,[REPORT,...previous.archive.dates.map(d=>partPath(d.date))].sort());
  return {head,previous};
}
function publish(root,state,snapshot){
  const {head,previous}=state;
  const {report,partition}=derive(previous,snapshot),part=partPath(report.date);
  check(remoteHead(root)===head,'Branch Bounty mudou; não publicar sobre base antiga');
  if(head)check(!git(root,['ls-tree','-r',head,'--',part]),'Partição Bounty já existente; não sobrescrever');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'outriders-bounty-'));
  const env={GIT_INDEX_FILE:path.join(tmp,'index')};
  try{
    git(root,head?['read-tree',head]:['read-tree','--empty'],{env});
    for(const [file,content] of [[REPORT,report],[part,partition]]){
      const blob=git(root,['hash-object','-w','--stdin'],{input:json(content)});
      git(root,['update-index','--add','--cacheinfo','100644',blob,file],{env});
    }
    const tree=git(root,['write-tree'],{env});
    const commit=git(root,['-c','user.name=github-actions[bot]','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com','commit-tree',tree,...(head?['-p',head]:[]),'-m','Registra Bounty Points Outriders — '+report.date.split('-').reverse().join('/')]);
    const diff=git(root,['diff-tree','--root','--no-commit-id','--name-status','-r',commit]).split('\n').sort();
    assert.deepEqual(diff,[(head?'M':'A')+'\t'+REPORT,'A\t'+part].sort());
    check(remoteHead(root)===head,'Branch Bounty mudou antes do push');
    git(root,['push','origin',commit+':'+REF]);
    check(remoteHead(root)===commit,'Commit Bounty não confirmado');
    return {changed:true,branch:BRANCH,commit,date:report.date,members:report.members.length,knownPoints:entry(partition).knownPoints,knownGains:entry(partition).knownGains,partition:part,baseline:!previous};
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
async function run(root,{now=()=>new Date(),collector=collect}={}){
  const local=brt(now()),date=offset(local.date,-1);
  if(local.date<FIRST_DAY)return {changed:false,reason:'Coleta Bounty começa em '+FIRST_DAY};
  const state=readState(root);
  if(state.previous?.date===date)return {changed:false,date,reason:'Data Bounty já arquivada; sem coleta'};
  check(!state.previous||state.previous.date<date,'Data Bounty anterior ao arquivo');
  check(local.minute>=WINDOW.start&&local.minute<=WINDOW.readyUntil,'Fora da janela de início Bounty 07h00–07h50 BRT; sem coleta');
  const snapshot=await collector({now});
  check(snapshot.date===date,'Data da coleta Bounty diverge da data alvo');
  return {...publish(root,state,snapshot),requests:snapshot.requests,rankingRequests:snapshot.rankingRequests};
}
async function main(){
  check(process.env.GITHUB_REPOSITORY?.toLowerCase()==='miztuk/outriders'&&process.env.GITHUB_REF==='refs/heads/main','Contexto Bounty não autorizado');
  check(process.env.GITHUB_EVENT_NAME==='workflow_dispatch'&&process.env.GITHUB_RUN_ATTEMPT==='1','Execução Bounty não autorizada');
  console.log(JSON.stringify(await run(path.resolve(__dirname,'..'))));
}
if(require.main===module)main().catch(e=>{console.error('COLETA BOUNTY INTERROMPIDA: '+e.message);process.exitCode=1;});
module.exports={derive,validateSnapshot,validatePrevious,readState,publish,run,partPath,BRANCH};
