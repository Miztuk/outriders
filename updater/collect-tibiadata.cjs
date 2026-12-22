'use strict';
// Collect public TibiaData v5 data at most once per daily run. No credentials,
// browser or external dependencies. The official archive validator publishes separately.
const fs=require('node:fs');
const {offset,yesterdayBRT}=require('./prepare-report.cjs');
const assert=require('node:assert/strict');
const PROD='https://api.tibiadata.com/v5';
const DEV='https://dev.tibiadata.com/v5';
const WORLD='Inabra', GUILD='Outriders';
const VOCATIONS={knight:['Knight','Elite Knight'],paladin:['Paladin','Royal Paladin'],druid:['Druid','Elder Druid'],sorcerer:['Sorcerer','Master Sorcerer'],monk:['Monk','Exalted Monk']};
const SOURCE='GuildStats (histórico original); TibiaData v5 (XP líquida entre snapshots matinais; tempo online e XP/h indisponíveis). Janela móvel de 30 dias e arquivo diário persistente.';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const safeInt=n=>Number.isSafeInteger(n);
const check=(condition,message)=>{if(!condition)throw Error(message)};
const key=s=>s.toLocaleLowerCase('en-US');
const nameOK=n=>typeof n==='string'&&n.length>0&&n.trim()===n&&!['__proto__','constructor','prototype'].includes(n);
function brt(now){const f=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});const p=Object.fromEntries(f.formatToParts(now).map(x=>[x.type,x.value]));return {date:`${p.year}-${p.month}-${p.day}`,minute:Number(p.hour)*60+Number(p.minute),stamp:`${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute} BRT`};}
function parseRoster(payload){
  const g=payload.guild;
  check(g?.name===GUILD&&g.world===WORLD&&g.active===true,'Guilda incorreta ou inativa');
  check(Array.isArray(g.members)&&g.members.length>0&&g.members_total===g.members.length,'Lista da guilda incompleta');
  const seen=new Set();return g.members.map(m=>{
    check(nameOK(m.name)&&!seen.has(key(m.name)),'Nome duplicado/inválido no roster');seen.add(key(m.name));
    check(safeInt(m.level)&&m.level>0,'Level inválido: '+m.name);
    check(typeof m.joined==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(m.joined),'Data de entrada inválida: '+m.name);
    const vocation=Object.keys(VOCATIONS).find(v=>VOCATIONS[v].includes(m.vocation));
    check(vocation||m.vocation==='None','Vocação desconhecida: '+m.vocation);
    return {...m,vocationKey:vocation??null};
  });
}
function timestamp(payload){const s=payload.information?.timestamp; const t=Date.parse(s);check(typeof s==='string'&&Number.isFinite(t),'Timestamp TibiaData indisponível');return t;}
function validatePage(payload,vocation,page,previousPage){
  const h=payload.highscores,p=h?.highscore_page;
  check(h?.world===WORLD&&h.category==='experience'&&[vocation,vocation+'s'].includes(h.vocation),`Ranking incorreto (${vocation}/${page})`);
  check(p?.current_page===page&&safeInt(p.total_pages)&&p.total_pages>=1&&p.total_pages<=20&&safeInt(p.total_records)&&p.total_records>=0&&p.total_records<=1000,`Paginação inválida (${vocation}/${page})`);
  check(p.total_pages===Math.max(1,Math.ceil(p.total_records/50)),`Contagem de páginas inconsistente (${vocation}/${page})`);
  if(previousPage)check(p.total_pages===previousPage.total_pages&&p.total_records===previousPage.total_records,`Paginação mudou durante coleta (${vocation}/${page})`);
  const expected=Math.min(50,Math.max(0,p.total_records-(page-1)*50));
  check(Array.isArray(h.highscore_list)&&h.highscore_list.length===expected,`Página incompleta (${vocation}/${page})`);
  check(safeInt(h.highscore_age)&&h.highscore_age>=0&&h.highscore_age<=120,`Ranking desatualizado ou sem idade (${vocation}/${page})`);
  const apiTime=timestamp(payload);
  for(const r of h.highscore_list){check(nameOK(r.name)&&r.world===WORLD&&VOCATIONS[vocation].includes(r.vocation)&&safeInt(r.rank)&&r.rank>0&&safeInt(r.level)&&r.level>0&&safeInt(r.value)&&r.value>=0,'Registro de highscore inválido: '+r.name);}
  return {pagination:p,rows:h.highscore_list,apiTime,age:h.highscore_age};
}
async function collect({request=fetch,spacing=1250,now=()=>new Date(),log=console.error}={}){
  let lastStart=0,queries=0; const pages=[],matches=new Map();
  async function get(url,restricted=false){
    if(restricted){const wait=spacing-(Date.now()-lastStart);if(wait>0)await sleep(wait);lastStart=Date.now();queries++;check(queries<=100,'Limite local de 100 consultas de ranking excedido');}
    const response=await request(url,{signal:AbortSignal.timeout(30000),headers:{Accept:'application/json'}});
    check(response.ok,`TibiaData HTTP ${response.status}: ${url}; interrompido sem retry`);
    if(restricted){const remaining=response.headers.get('x-ratelimit-remaining-hour');if(remaining!==null)check(/^\d+$/.test(remaining),'Cabeçalho de quota inválido');log(`TibiaData ${queries}/100; quota/h restante: ${remaining??'não informada'}`);if(remaining==='0')throw Error('Quota horária esgotada; interrompido');}
    const data=await response.json();check(data.information?.status?.http_code===200,'Resposta interna de erro TibiaData');return data;
  }
  const started=now();const rosterData=await get(`${PROD}/guild/${GUILD}`);const roster=parseRoster(rosterData);
  check(Math.abs(started.getTime()-timestamp(rosterData))<=30*60000,'Roster desatualizado');
  for(const voc of Object.keys(VOCATIONS)){
    const wanted=new Set(roster.filter(m=>m.vocationKey===voc).map(m=>key(m.name)));
    if(!wanted.size)continue;
    const seen=new Set();let pagination=null,last=null;
    for(let n=1;n<=20;n++){
      const payload=await get(`${DEV}/highscores/${WORLD}/experience/${voc}/${n}`,true);
      const p=validatePage(payload,voc,n,pagination);pagination=p.pagination;
      check(Math.abs(now().getTime()-p.apiTime)<=30*60000,'Resposta TibiaData desatualizada');
      pages.push({vocation:voc,page:n,timestamp:new Date(p.apiTime).toISOString(),highscore_age:p.age});
      for(const r of p.rows){const k=key(r.name);check(!seen.has(k),'Personagem duplicado no ranking: '+r.name);seen.add(k);if(last)check(r.rank>=last.rank&&r.value<=last.value,'Ranking mudou/desordenado durante coleta');last=r;
        if(wanted.has(k)){matches.set(k,{...r,vocationKey:voc});wanted.delete(k);}}
      if(!wanted.size||n===pagination.total_pages)break;
    }
    if(wanted.size) log(`Fora do top 1000 (${voc}): ${[...wanted].join(', ')}`);
  }
  const finished=now();return {roster,highscores:Object.fromEntries(matches),pages,queries,started:started.toISOString(),finished:finished.toISOString()};
}
function suffix(current,prior,inverse=false){if(prior===null||prior===undefined)return String(current);const n=Number(String(prior).match(/^\d+/)?.[0]);if(!safeInt(n))return String(current);const diff=inverse?n-current:current-n;return diff?`${current} (${diff>0?'+':''}${diff})`:String(current);}
function makeSnapshot(previous,collected,expectedDate){
  check(previous.schemaVersion===2&&previous.archive?.dates?.at(-1)?.date===previous.date,'Watermark inconsistente');
  check(expectedDate===yesterdayBRT(new Date(collected.finished)),'Data alvo não é ontem (BRT)');
  check(offset(previous.date,1)===expectedDate,'Dia(s) pendente(s) sem snapshot exato; preservar a base e recuperar as datas antes de publicar');
  const start=brt(new Date(collected.started)),end=brt(new Date(collected.finished));
  check(start.date===end.date&&end.date===offset(expectedDate,1)&&start.minute>=7*60+25&&end.minute<=8*60,'Coleta fora da janela matinal 07h25–08h00 BRT; não atribuir a ontem');
  // The first matching update time for all pages is estimated from documented age in minutes.
  // It is evidence of freshness, not proof of server-save closure.
  const sampledTimes=collected.pages.map(p=>Date.parse(p.timestamp)-p.highscore_age*60000);
  check(sampledTimes.length>0&&sampledTimes.every(Number.isFinite),'Sem carimbos de ranking');
  check(Math.max(...sampledTimes)-Math.min(...sampledTimes)<=15*60000,'As páginas misturam atualizações distintas do ranking');
  for(const t of sampledTimes){const sampled=brt(new Date(t));check(sampled.date===end.date&&sampled.minute>=5*60,'Ranking anterior à manhã da coleta');}
  const members=[],history={};const previousNames=new Set(previous.members.map(m=>m[0]));
  for(const m of collected.roster){const r=collected.highscores[key(m.name)];const prior=previous.history[m.name]?.find(x=>x[0]===previous.date);
    const continuous=previousNames.has(m.name)&&m.joined<=previous.date&&prior&&safeInt(prior[4]);
    const total=r?.value??null, xp=r&&continuous?total-prior[4]:null;
    check(xp===null||safeInt(xp),'Delta inválido: '+m.name);
    const lvl=r?.level??m.level;
    members.push([m.name,lvl,xp,null,null]);
    history[m.name]=[[expectedDate,xp,r?suffix(r.rank,continuous?prior[2]:null,true):null,r?suffix(r.level,continuous?prior[3]:null):String(lvl),total,null,null]];
  }
  return {date:expectedDate,updated:end.stamp,expectedMemberCount:members.length,members,history,historySource:SOURCE};
}
async function main(){
  const args=process.argv.slice(2),mode=args[0],get=k=>{const i=args.indexOf(k);return i<0?null:args[i+1]};
  check(['probe','snapshot'].includes(mode),'Uso: node collect-tibiadata.cjs probe|snapshot --previous report-data.json --out snapshot.json [--expected-date AAAA-MM-DD]');
  const previousPath=get('--previous'),out=get('--out');check(previousPath,'Informe --previous');
  const previous=JSON.parse(fs.readFileSync(previousPath,'utf8'));const expectedDate=get('--expected-date')??yesterdayBRT();
  if(mode==='snapshot'){
    check(out&&require('node:path').resolve(out)!==require('node:path').resolve(previousPath),'Saída inválida');
    if(previous.date===expectedDate){console.log(JSON.stringify({changed:false,date:expectedDate}));return;}
    check(expectedDate===yesterdayBRT(),'Data alvo inválida');check(offset(previous.date,1)===expectedDate,'Lacuna de datas sem snapshots históricos; preservar a base');
    const t=brt(new Date());check(t.minute>=7*60+25&&t.minute<=8*60,'Fora da janela matinal; nenhuma coleta');
  }
  const c=await collect();
  if(mode==='probe'){
    if(out)fs.writeFileSync(out,JSON.stringify(c)+'\n',{encoding:'utf8',flag:'wx'});
    console.log(JSON.stringify({mode,roster:c.roster.length,covered:Object.keys(c.highscores).length,missing:c.roster.filter(m=>!c.highscores[key(m.name)]).map(m=>m.name),requests:c.queries,mistuke:c.highscores.mistuke,started:c.started,finished:c.finished,pages:c.pages.length}));return;
  }
  const snapshot=makeSnapshot(previous,c,expectedDate);fs.writeFileSync(out,JSON.stringify(snapshot)+'\n',{encoding:'utf8',flag:'wx'});
  console.log(JSON.stringify({changed:true,date:expectedDate,members:snapshot.members.length,knownXP:snapshot.members.filter(m=>m[2]!==null).length,covered:Object.keys(c.highscores).length,requests:c.queries}));
}
module.exports={collect,parseRoster,validatePage,makeSnapshot,brt,suffix,SOURCE};
if(require.main===module)main().catch(e=>{console.error('COLETA INTERROMPIDA: '+e.message);process.exitCode=1;});
