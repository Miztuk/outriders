'use strict';
// Independent Bounty Points snapshot: public overall Inabra ranking only.
const {brt,afterServerSave,worldReady,parseRoster}=require('./collect-tibiadata.cjs');
const {offset}=require('./prepare-report.cjs');
const API='https://api.tibiadata.com/v5',WORLD='Inabra',GUILD='Outriders';
const CATEGORY='bountypoints',FIRST_DAY='2026-12-28';
const WINDOW={start:7*60,readyUntil:7*60+50,end:8*60};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const int=Number.isSafeInteger;
const key=name=>name.toLocaleLowerCase('en-US');
const validName=name=>typeof name==='string'&&name.trim()===name&&name.length>0&&!['__proto__','constructor','prototype'].includes(key(name));
const VOCATIONS=new Set(['Knight','Elite Knight','Paladin','Royal Paladin','Druid','Elder Druid','Sorcerer','Master Sorcerer','Monk','Exalted Monk','None']);
function timestamp(payload){
  const s=payload.information?.timestamp,t=Date.parse(s);
  check(typeof s==='string'&&Number.isFinite(t),'Timestamp TibiaData indisponível');
  return t;
}
function validatePage(payload,page,previous=null){
  const h=payload.highscores,p=h?.highscore_page;
  check(h?.world===WORLD&&h.category===CATEGORY&&h.vocation==='all','Ranking Bounty incorreto: esperado Inabra/bountypoints/all');
  check(p?.current_page===page&&int(p.total_pages)&&p.total_pages>=1&&p.total_pages<=20&&int(p.total_records)&&p.total_records>=0&&p.total_records<=1000,'Paginação Bounty inválida');
  check(p.total_pages===Math.max(1,Math.ceil(p.total_records/50)),'Contagem de páginas Bounty inconsistente');
  if(previous)check(p.total_pages===previous.total_pages&&p.total_records===previous.total_records,'Paginação Bounty mudou durante coleta');
  check(Array.isArray(h.highscore_list)&&h.highscore_list.length===Math.min(50,Math.max(0,p.total_records-(page-1)*50)),'Página Bounty incompleta');
  check(int(h.highscore_age)&&h.highscore_age>=0,'Idade do ranking Bounty indisponível');
  for(const r of h.highscore_list){
    check(validName(r.name)&&r.world===WORLD&&VOCATIONS.has(r.vocation)&&int(r.rank)&&r.rank>0&&r.rank<=1000&&int(r.level)&&r.level>0&&int(r.value)&&r.value>=0,'Registro Bounty inválido: '+r.name);
  }
  const t=timestamp(payload);
  return {pagination:p,rows:h.highscore_list,apiTime:t,age:h.highscore_age,rankingTime:t-h.highscore_age*60000};
}
function fresh(page,now,day){
  check(Math.abs(now.getTime()-page.apiTime)<=30*60000,'Resposta Bounty TibiaData desatualizada');
  return page.age<=120&&afterServerSave(page.rankingTime,day);
}
async function collect({request=fetch,now=()=>new Date(),delay=sleep,spacing=1250,log=console.log}={}){
  const started=now(),day=brt(started).date;
  const within=(end)=>{const t=brt(now());check(t.date===day&&day>=FIRST_DAY&&t.minute>=WINDOW.start&&t.minute<=end,'Fora da janela matinal Bounty; preservar base');};
  within(WINDOW.readyUntil);
  let lastStart=0,requests=0,rankingRequests=0;
  async function get(suffix,rank=false){
    within(WINDOW.end);
    const wait=spacing-(Date.now()-lastStart);
    if(wait>0)await delay(wait);
    within(WINDOW.end);lastStart=Date.now();requests++;
    if(rank)rankingRequests++;
    // 20 ranking pages plus at most 11 readiness probes; no retries of HTTP errors.
    check(rankingRequests<=31&&requests<=50,'Limite local de consultas Bounty atingido');
    const url=API+suffix,r=await request(url,{signal:AbortSignal.timeout(30000),headers:{Accept:'application/json'}});
    check(r.ok,'TibiaData Bounty HTTP '+r.status+'; sem retry');
    const remaining=r.headers?.get('x-ratelimit-remaining-hour');
    if(remaining!==null&&remaining!==undefined){
      check(/^\d+$/.test(remaining),'Quota TibiaData inválida');
      check(remaining!=='0','Quota TibiaData esgotada');
    }
    const data=await r.json();
    check(data.information?.status?.http_code===200,'Resposta interna de erro TibiaData Bounty');
    return data;
  }
  const url=n=>'/highscores/'+WORLD+'/'+CATEGORY+'/all/'+n;
  let first;
  while(true){
    within(WINDOW.readyUntil);
    const gate=worldReady(await get('/world/'+WORLD),now(),day);
    if(gate.ready){
      const p=validatePage(await get(url(1),true),1);
      if(fresh(p,now(),day)){first=p;break;}
      log('Bounty: ranking anterior ao server save; aguardando');
    }else log('Bounty: '+gate.reason+'; aguardando');
    check(brt(now()).minute+5<=WINDOW.readyUntil,'Ranking Bounty pós-server save não confirmado no prazo');
    await delay(5*60000);
  }
  const rosterPayload=await get('/guild/'+GUILD),roster=parseRoster(rosterPayload);
  check(Math.abs(now().getTime()-timestamp(rosterPayload))<=30*60000,'Roster Bounty desatualizado');
  const seen=new Set(),matches=new Map(),wanted=new Set(roster.map(m=>key(m.name))),pages=[];
  let last=null;
  for(let n=1;n<=first.pagination.total_pages;n++){
    const page=n===1?first:validatePage(await get(url(n),true),n,first.pagination);
    check(fresh(page,now(),day),'Página Bounty anterior ao server save: '+n);
    pages.push({page:n,apiTimestamp:new Date(page.apiTime).toISOString(),highscoreAge:page.age,rankingTimestamp:new Date(page.rankingTime).toISOString()});
    for(const r of page.rows){
      const k=key(r.name);
      check(!seen.has(k),'Personagem duplicado no ranking Bounty: '+r.name);seen.add(k);
      if(last)check(r.rank>=last.rank&&r.value<=last.value,'Ranking Bounty mudou/desordenou durante coleta');
      last=r;
      if(wanted.has(k))matches.set(k,r);
    }
  }
  const times=pages.map(p=>Date.parse(p.rankingTimestamp));
  check(seen.size===first.pagination.total_records&&Math.max(...times)-Math.min(...times)<=15*60000,'Cobertura ou atualização das páginas Bounty inconsistente');
  within(WINDOW.end);
  const finished=now(),end=brt(finished);
  const members=roster.map(m=>{
    const r=matches.get(key(m.name));
    return {name:m.name,vocation:r?.vocation??m.vocation,level:r?.level??m.level,joined:m.joined,totalPoints:r?.value??null,worldRank:r?.rank??null};
  });
  return {date:offset(day,-1),updated:end.stamp,observedAt:finished.toISOString(),
    ranking:{world:WORLD,category:CATEGORY,vocation:'all',totalRecords:first.pagination.total_records,totalPages:first.pagination.total_pages,pages},
    members,requests,rankingRequests};
}
module.exports={collect,validatePage,fresh,FIRST_DAY,WINDOW,validName,VOCATIONS};
