'use strict';
// Connectivity probe only. No XP snapshots, commits or Discord messages.
// The daily collector maintains the stricter server-save/time-window validation.
const {checkOfficial,parseRoster,validatePage}=require('./collect-tibiadata.cjs');
async function json(url){
  const r=await fetch(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(30000),redirect:'follow'});
  console.log('HTTP '+r.status+' '+new URL(url).hostname);
  if(!r.ok)throw Error('HTTP '+r.status);
  const data=await r.json();
  if(data.information?.status?.http_code!==200)throw Error('Resposta interna de erro');
  const t=Date.parse(data.information?.timestamp);
  if(!Number.isFinite(t)||Math.abs(Date.now()-t)>30*60000)throw Error('Timestamp inválido ou desatualizado');
  return {data,remaining:r.headers.get('x-ratelimit-remaining-hour')};
}
async function probe(){
  const checks=[
    ['Tibia.com',async()=>{const result=await checkOfficial();if(!result.ready)throw Error(result.reason);return result.reason}],
    ['TibiaData guilda',async()=>{const {data}=await json('https://api.tibiadata.com/v5/guild/Outriders');return 'Lista validada: '+parseRoster(data).length+' membros'}],
    ['TibiaData mundo',async()=>{const {data}=await json('https://api.tibiadata.com/v5/world/Inabra');if(data.world?.name!=='Inabra'||typeof data.world?.status!=='string')throw Error('Resposta inválida');return 'Inabra: '+data.world.status}],
    ['TibiaData dev highscore',async()=>{const {data,remaining}=await json('https://dev.tibiadata.com/v5/highscores/Inabra/experience/knight/1');const p=validatePage(data,'knight',1,null);return p.rows.length+' registros na página 1; quota/h: '+(remaining??'não informada')}]
  ];
  let passed=0;
  for(const [name,check] of checks){
    try{const message=await check();console.log('PASS '+name+': '+message);passed++;}
    catch(e){console.error('FAIL '+name+': '+e.message);}
  }
  console.log('Resultado da conectividade: '+passed+'/'+checks.length);
  if(passed!==checks.length)process.exitCode=1;
}
probe().catch(e=>{console.error(e.message);process.exitCode=1;});
