'use strict';
const fs = require('node:fs');
const path = require('node:path');
const DAY = 86400000;
const requireThat = (condition, message) => { if (!condition) throw new Error(message); };
const dateISO = (v, label='data') => {
  requireThat(typeof v==='string' && /^\d{4}-\d{2}-\d{2}$/.test(v), label+' inválida: '+v);
  const d=new Date(v+'T00:00:00Z');
  requireThat(!Number.isNaN(d.valueOf()) && d.toISOString().slice(0,10)===v, label+' inválida: '+v);
  return v;
};
const offset=(date,days)=>new Date(new Date(date+'T00:00:00Z').getTime()+days*DAY).toISOString().slice(0,10);
function yesterdayBRT(now=new Date()){
  const vals=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
  return offset(vals.year+'-'+vals.month+'-'+vals.day,-1);
}
function number(v,label,allowNull=true){
  if(v===null||v===undefined||(typeof v==='string'&&['','-','—','N/A'].includes(v.trim()))){
    requireThat(allowNull,label+' ausente');return null;
  }
  if(typeof v==='string'){
    let s=v.trim().replace(/\/h$/,'');
    requireThat(/^[-+]?\d+$/.test(s)||/^[-+]?\d{1,3}(,\d{3})+$/.test(s)||/^[-+]?\d{1,3}(\.\d{3})+$/.test(s),label+' valor inválido: '+v);
    v=Number(s.replace(/[,.]/g,''));
  }
  requireThat(Number.isSafeInteger(v),label+' não é inteiro seguro: '+v); return v;
}
const textValue=v=>v==null||v===''||v==='—'||v==='-'?null:String(v).trim().replace(/\s+/g,' ');
function row(r,name){
  requireThat(Array.isArray(r)&&r.length===7,'Linha individual inválida: '+name);
  return [dateISO(r[0],name+' data'),number(r[1],name+' mudança de XP'),textValue(r[2]),textValue(r[3]),number(r[4],name+' XP total'),textValue(r[5]),number(r[6],name+' XP/h')];
}
function same(a,b){return require('node:util').isDeepStrictEqual(a,b)}
function sumWindow(history,date,days){
  const byDate=new Map(history.map(r=>[r[0],r[1]])); let sum=0;
  for(let i=0;i<days;i++){const value=byDate.get(offset(date,-i));if(value==null)return null;sum+=value;}
  requireThat(Number.isSafeInteger(sum),'Soma de XP fora do limite seguro');
  return sum;
}
function validateContinuity(name,history){
  for(let i=1;i<history.length;i++){
    const newer=history[i-1],older=history[i];
    if(offset(newer[0],-1)===older[0]&&newer[1]!==null&&newer[4]!==null&&older[4]!==null){
      requireThat(newer[4]-older[4]===newer[1],name+' XP total divergente em '+newer[0]);
    }
  }
}
function prepareReport(previous,snapshot,expectedDate){
  requireThat(previous&&snapshot&&typeof snapshot==='object','Snapshot inválido');
  const date=dateISO(snapshot.date,'Data alvo');
  dateISO(previous.date,'Data da base anterior');
  requireThat(date===dateISO(expectedDate,'Data esperada'),'Snapshot '+date+' não corresponde a '+expectedDate);
  requireThat(date>=previous.date,'Não publique uma data anterior à base atual');
  requireThat(typeof snapshot.updated==='string'&&/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2} BRT$/.test(snapshot.updated),'Carimbo de atualização da fonte (BRT) inválido');
  const sourceDate=dateISO(snapshot.updated.slice(0,10).split('/').reverse().join('-'),'Data do carimbo');
  requireThat(sourceDate===offset(date,1),'Carimbo da fonte não corresponde ao dia seguinte à data alvo');
  requireThat(Array.isArray(snapshot.members)&&snapshot.members.length>0,'Lista de membros ausente ou vazia');
  requireThat(Number.isSafeInteger(snapshot.expectedMemberCount)&&snapshot.expectedMemberCount===snapshot.members.length,'Contagem de membros não corresponde à fonte');
  requireThat(snapshot.history&&typeof snapshot.history==='object'&&!Array.isArray(snapshot.history),'Histórico novo ausente');
  const firstDate=offset(date,-29), names=new Set(), history={};
  const members=snapshot.members.map(member=>{
    requireThat(Array.isArray(member)&&member.length===5,'Linha de membro inválida');
    const [name,rawLevel,rawDay,rawWeek,rawMonth]=member;
    requireThat(typeof name==='string'&&name.trim()===name&&name.length>0&&!['__proto__','constructor','prototype'].includes(name),'Nome inválido');
    requireThat(!names.has(name),'Membro duplicado: '+name); names.add(name);
    const level=number(rawLevel,name+' level',false), day=number(rawDay,name+' XP de ontem');
    let week=number(rawWeek,name+' XP 7 dias'), month=number(rawMonth,name+' XP 30 dias');
    requireThat(level>0,'Level inválido: '+name);
    requireThat(Object.hasOwn(snapshot.history,name)&&Array.isArray(snapshot.history[name]),'Histórico de '+name+' não foi consultado (falha de coleta não é ausência na fonte)');
    const current=snapshot.history[name].map(r=>row(r,name));
    const old=Array.isArray(previous.history?.[name])?previous.history[name].map(r=>row(r,name)):[];
    const seenCurrent=new Set();
    for(const r of current){requireThat(!seenCurrent.has(r[0]),name+' data duplicada na coleta: '+r[0]);seenCurrent.add(r[0]);requireThat(r[0]<=date,name+' histórico futuro: '+r[0]);}
    const merged=new Map();
    for(const r of [...old,...current]){requireThat(r[0]<=date,name+' histórico futuro: '+r[0]);if(r[0]>=firstDate)merged.set(r[0],r)}
    const days=[...merged.values()].sort((a,b)=>b[0].localeCompare(a[0]));
    requireThat(days.length<=30,name+' excedeu 30 dias');
    const newDay=current.find(r=>r[0]===date);
    requireThat(day===null ? !newDay||newDay[1]===null : !!newDay&&newDay[1]===day, name+' XP do dia diverge da linha individual confirmada');
    if(day===null){requireThat(!days.some(r=>r[0]===date&&r[1]!==null),name+' XP nulo diverge de um registro diário válido');}
    validateContinuity(name,days);
    const verifiedWeek=sumWindow(days,date,7),verifiedMonth=sumWindow(days,date,30);
    if(verifiedWeek!==null){requireThat(week===null||week===verifiedWeek,name+' XP 7 dias divergente');week=verifiedWeek}
    if(verifiedMonth!==null){requireThat(month===null||month===verifiedMonth,name+' XP 30 dias divergente');month=verifiedMonth}
    history[name]=days;
    return [name,level,day,week,month];
  });
  for(const name of Object.keys(snapshot.history))requireThat(names.has(name),'Histórico coletado para membro fora da lista: '+name);
  const report={date,updated:snapshot.updated,members,history,historySource:previous.historySource||'GuildStats — aba Experiência dos personagens (até 30 registros diários por membro)'};
  // A atualização idempotente mantém o carimbo anterior quando não há mudança nos dados.
  if(same({...report,updated:previous.updated},previous))return {report:previous,changed:false,stats:stats(previous)};
  return {report,changed:true,stats:stats(report)};
}
function stats(report){
  const known=report.members.filter(m=>m[2]!==null),positive=known.filter(m=>m[2]>0),losses=known.filter(m=>m[2]<0);
  const total=known.reduce((sum,m)=>sum+m[2],0);
  return {date:report.date,members:report.members.length,positive:positive.length,losses:losses.length,zeros:known.length-positive.length-losses.length,missing:report.members.length-known.length,average:known.length?Math.round(total/known.length):null,total,historyRows:Object.values(report.history).reduce((s,v)=>s+v.length,0)};
}
const readJSON=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
function main(){
  const argv=process.argv.slice(2);
  const get=k=>{const i=argv.indexOf(k);return i<0?null:argv[i+1]};
  const previousPath=get('--previous')||path.join(__dirname,'data','report-data.json');
  const snapshotPath=get('--snapshot'),out=get('--output');
  if(!snapshotPath||!out)throw new Error('Uso: node prepare-report.cjs --previous data/report-data.json --snapshot snapshot.json --output data/candidate.json [--expected-date AAAA-MM-DD]');
  requireThat(path.resolve(out)!==path.resolve(previousPath),'Nunca sobrescreva a base oficial antes da publicação');
  const result=prepareReport(readJSON(previousPath),readJSON(snapshotPath),get('--expected-date')||yesterdayBRT());
  const tmp=out+'.tmp-'+process.pid;
  fs.mkdirSync(path.dirname(path.resolve(out)),{recursive:true});fs.writeFileSync(tmp,JSON.stringify(result.report)+'\n','utf8');fs.renameSync(tmp,out);
  console.log(JSON.stringify({changed:result.changed,output:path.resolve(out),...result.stats},null,2));
}
module.exports={prepareReport,stats,yesterdayBRT,number,offset};
if(require.main===module){try{main()}catch(e){console.error('VALIDAÇÃO BLOQUEOU A PUBLICAÇÃO: '+e.message);process.exitCode=1}}
