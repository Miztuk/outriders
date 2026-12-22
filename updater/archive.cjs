'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {prepareReport,offset,yesterdayBRT}=require('./prepare-report.cjs');
const VERSION=2;
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const iso=d=>{check(typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&offset(d,0)===d,'Invalid date: '+d);return d};
const safeName=n=>typeof n==='string'&&n.trim()===n&&n.length>0&&!['__proto__','constructor','prototype'].includes(n);
const integerOrNull=x=>x===null||Number.isSafeInteger(x);
const partitionPath=d=>'history/'+iso(d).slice(0,4)+'/'+d.slice(5,7)+'/'+d+'.json';
const eq=(a,b)=>require('node:util').isDeepStrictEqual(a,b);
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const write=(p,value)=>{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(value)+'\n','utf8')};
function legacyReport(report){
  const {date,updated,members,history,historySource}=report;
  return {date,updated,members,history:Object.fromEntries(Object.entries(history).map(([n,rows])=>[n,rows.map(r=>r.slice(0,7))])),historySource};
}
function fact(name,row, fallbackXP=null, fallbackLevel=null){
  check(safeName(name),'Invalid name: '+name);
  return {name,xp:row?row[1]:fallbackXP,vocationRank:row?.[2]??null,level:row?.[3]??(fallbackLevel==null?null:String(fallbackLevel)),totalXP:row?.[4]??null,online:row?.[5]??null,xpPerHour:row?.[6]??null,daily_rank:null};
}
function makePartition(date,rosterStatus,facts){
  iso(date);check(['confirmed','reconstructed'].includes(rosterStatus),'Invalid roster status');
  const names=new Set();
  for(const r of facts){
    check(safeName(r.name)&&!names.has(r.name),'Duplicate or invalid name '+r.name+' on '+date);names.add(r.name);
    for(const k of ['xp','totalXP','xpPerHour'])check(integerOrNull(r[k]),'Invalid '+k+' on '+date+' '+r.name);
  }
  const sorted=facts.map(r=>({...r,daily_rank:null})).sort((a,b)=>(a.xp===null)-(b.xp===null)||(b.xp??0)-(a.xp??0)||a.name.localeCompare(b.name,'pt-BR'));
  let rank=0,previous;
  sorted.forEach((r,i)=>{if(r.xp!==null){if(i===0||r.xp!==previous)rank=i+1;r.daily_rank=rank;previous=r.xp}});
  return {schemaVersion:VERSION,date,rosterStatus,members:sorted};
}
function partitionFor(report,date,status,names=null){
  const rows=[];
  const roster=names??Object.keys(report.history);
  const lookup=new Map(report.members.map(m=>[m[0],m]));
  for(const name of roster){
    const r=report.history[name]?.find(r=>r[0]===date);const m=lookup.get(name);
    if(status==='confirmed'){check(m,'Missing roster member '+name);check((r?.[1]??null)===m[2],'Daily XP mismatch '+name);rows.push(fact(name,r,m[2],m[1]));}
    else if(r)rows.push(fact(name,r));
  }
  check(rows.length>0,'No historical rows for '+date);
  return makePartition(date,status,rows);
}
function summaryEntry(p){return {date:p.date,rosterStatus:p.rosterStatus,memberCount:p.members.length,knownXP:p.members.filter(r=>r.xp!==null).length}}
function applyPartition(achievements,p){
  for(const r of p.members){
    const a=achievements[r.name]??={firstDate:p.date,lastDate:p.date,daysWithXP:0,totalXP:0,top1:0,top3:0,reconstructedWins:0,reconstructedPodiums:0,bestDailyXP:null,bestRank:null,longestWinStreak:0,lastWinDate:null,lastWinStreak:0};
    check(p.date>=a.lastDate,'Achievement out of chronological order');
    a.lastDate=p.date;
    if(r.xp===null)continue;
    a.daysWithXP++;a.totalXP+=r.xp;check(Number.isSafeInteger(a.totalXP),'XP sum exceeds safe integer: '+r.name);
    a.bestDailyXP=a.bestDailyXP===null?r.xp:Math.max(a.bestDailyXP,r.xp);
    a.bestRank=a.bestRank===null?r.daily_rank:Math.min(a.bestRank,r.daily_rank);
    if(r.xp>0&&r.daily_rank<=3){
      a.top3++;if(p.rosterStatus==='reconstructed')a.reconstructedPodiums++;
      if(r.daily_rank===1){a.top1++;if(p.rosterStatus==='reconstructed')a.reconstructedWins++;
        a.lastWinStreak=a.lastWinDate===offset(p.date,-1)?a.lastWinStreak+1:1;
        a.lastWinDate=p.date;a.longestWinStreak=Math.max(a.longestWinStreak,a.lastWinStreak);
      }
    }
  }
}
function withRanks(report,previous,partitions,historySource=null){
  const ranks=new Map(partitions.map(p=>[p.date,new Map(p.members.map(r=>[r.name,r]))]));
  const history={};
  for(const [name,rows] of Object.entries(report.history)){
    const old=new Map((previous?.history?.[name]??[]).map(r=>[r[0],r]));
    history[name]=rows.map(r=>{
      const p=ranks.get(r[0])?.get(name),before=old.get(r[0]);
      return [...r.slice(0,7),p&&p.xp===r[1]?p.daily_rank:before&&before[1]===r[1]?(before[7]??null):null];
    });
  }
  return {...report,history,historySource:historySource??previous?.historySource??'GuildStats - aba Experiencia dos personagens; janela movel de 30 dias. Arquivo diario persistente separado.'};
}
function migrate(seed){
  check(!seed.archive,'Base already migrated');
  const report=legacyReport(seed);
  // Revalidate existing seed using the original validation contract.
  prepareReport(report,{...report,expectedMemberCount:report.members.length},report.date);
  const dates=[...new Set(Object.values(report.history).flatMap(rows=>rows.map(r=>r[0])).concat(report.date))].sort();
  const partitions=dates.map(d=>partitionFor(report,d,d===report.date?'confirmed':'reconstructed',d===report.date?report.members.map(m=>m[0]):null));
  const achievements={};for(const p of partitions)applyPartition(achievements,p);
  return {report:{...withRanks(report,null,partitions),schemaVersion:VERSION,archive:{dates:partitions.map(summaryEntry)},achievements},partitions,changed:true};
}
// Optional roster metadata for the WhatsApp export. Never infer a vocation from rank.
function validateVocations(vocations,members){
  check(vocations&&typeof vocations==='object'&&!Array.isArray(vocations),'Invalid vocation metadata');
  const names=new Set(members.map(m=>m[0]));
  check(Object.keys(vocations).length===names.size,'Vocation metadata count mismatch');
  for(const [name,vocation] of Object.entries(vocations)){
    check(names.has(name)&&[null,'knight','paladin','druid','sorcerer','monk'].includes(vocation),'Invalid vocation metadata: '+name);
  }
  return Object.fromEntries(members.map(m=>[m[0],vocations[m[0]]]));
}
function advance(previous,snapshot,expectedDate){
  check(previous.schemaVersion===VERSION&&Array.isArray(previous.archive?.dates)&&previous.achievements,'Migrate base first');
  const previousDates=previous.archive.dates;
  check(previousDates.length>0&&previousDates.at(-1).date===previous.date,'Archive watermark inconsistent');
  check(previousDates.every((d,i)=>i===0||previousDates[i-1].date<d.date),'Archive dates duplicate or unordered');
  const oldNames=new Set(previous.members.map(m=>m[0]));
  // Existing historical rows are immutable. Do not re-import confirmed dates.
  // The current date is validated even on retry; on a same-date correction stop.
  const filtered={...snapshot,history:Object.fromEntries(Object.entries(snapshot.history).map(([n,rows])=>[n,rows.filter(r=>r[0]>=previous.date||!oldNames.has(n))]))};
  for(const [n,rows] of Object.entries(filtered.history)){
    const old=previous.history[n]?.find(r=>r[0]===previous.date);
    const incoming=rows.find(r=>r[0]===previous.date);
    if(old&&incoming)check(eq(old.slice(0,7),incoming.slice(0,7)),'Correction to published history requires explicit review: '+n+' '+previous.date);
  }
  const base=legacyReport(previous);
  const result=prepareReport(base,filtered,expectedDate);
  const vocationMetadata=snapshot.vocations===undefined?{}:{vocations:validateVocations(snapshot.vocations,result.report.members)};
  if(snapshot.vocationsSource!==undefined){check(snapshot.vocations!==undefined&&typeof snapshot.vocationsSource==='string'&&snapshot.vocationsSource.trim().length>0,'Invalid vocation source');vocationMetadata.vocationsSource=snapshot.vocationsSource;}
  if(snapshot.date===previous.date){
    check(!result.changed,'Same-date change requires explicit correction review');
    return {report:previous,partitions:[],changed:false};
  }
  const partitions=[];
  // For missed days, roster membership is unverified; use only rows of members
  // present in both adjacent verified snapshots. Preserve real gaps, never add false zeros.
  const currentNames=new Set(result.report.members.map(m=>m[0]));
  const overlap=[...oldNames].filter(n=>currentNames.has(n));
  for(let d=offset(previous.date,1);d<snapshot.date;d=offset(d,1)){
    const observed=overlap.map(n=>{const r=filtered.history[n]?.find(x=>x[0]===d);return r?fact(n,r):null}).filter(Boolean);
    check(observed.length>0,'Missing collection for '+d+'; preserve previous archive and retry');
    partitions.push(makePartition(d,'reconstructed',observed));
  }
  partitions.push(partitionFor(result.report,snapshot.date,'confirmed',result.report.members.map(m=>m[0])));
  const achievements=structuredClone(previous.achievements);
  for(const p of partitions)applyPartition(achievements,p);
  return {report:{...withRanks(result.report,previous,partitions,snapshot.historySource),schemaVersion:VERSION,archive:{dates:[...previousDates,...partitions.map(summaryEntry)]},achievements,...vocationMetadata},partitions,changed:true};
}
// Audit persisted partitions independently, including their positions and aggregate counts.
function audit(report,partitions){
  check(partitions.length===report.archive.dates.length,'Archive partition count mismatch');
  const achievements={};let last=null;let rows=0;
  for(let i=0;i<partitions.length;i++){
    const p=partitions[i];check(!last||last<p.date,'Archive dates not unique/sorted');last=p.date;
    assert.deepEqual(makePartition(p.date,p.rosterStatus,p.members),p);
    assert.deepEqual(summaryEntry(p),report.archive.dates[i]);
    applyPartition(achievements,p);rows+=p.members.length;
  }
  assert.deepEqual(achievements,report.achievements);
  const byDate=new Map(partitions.map(p=>[p.date,new Map(p.members.map(r=>[r.name,r]))]));
  for(const [n,rs] of Object.entries(report.history))for(const r of rs){const p=byDate.get(r[0])?.get(n);if(r[7]!=null||r[0]===report.date)check((r[7]??null)===(p&&p.xp===r[1]?p.daily_rank:null),'Projection rank mismatch '+n+' '+r[0]);}
  return {days:partitions.length,rows,characters:Object.keys(achievements).length,firstDate:partitions[0]?.date,lastDate:last};
}
function main(){
  const args=process.argv.slice(2),mode=args[0],get=k=>{const i=args.indexOf(k);return i<0?null:args[i+1]};
  const previousPath=get('--previous'), out=get('--out');
  check(previousPath&&out,'Usage: node archive.cjs migrate|advance|audit --previous report-data.json --out path [--snapshot snapshot.json --expected-date YYYY-MM-DD]');
  const previous=read(previousPath);
  if(mode==='audit'){const ps=previous.archive.dates.map(d=>read(path.join(out,partitionPath(d.date))));console.log(JSON.stringify(audit(previous,ps)));return}
  check(path.resolve(path.join(out,'report-data.json'))!==path.resolve(previousPath),'Output cannot overwrite published input');
  const result=mode==='migrate'?migrate(previous):mode==='advance'?advance(previous,read(get('--snapshot')),get('--expected-date')||yesterdayBRT()):null;
  check(result,'Unknown operation '+mode);
  write(path.join(out,'report-data.json'),result.report);
  for(const p of result.partitions)write(path.join(out,partitionPath(p.date)),p);
  console.log(JSON.stringify({changed:result.changed,date:result.report.date,newPartitions:result.partitions.map(p=>partitionPath(p.date)),members:result.report.members.length}));
}
module.exports={migrate,advance,audit,makePartition,applyPartition,partitionPath,validateVocations};
if(require.main===module){try{main()}catch(err){console.error('VALIDATION FAILED: '+err.message);process.exitCode=1}}
