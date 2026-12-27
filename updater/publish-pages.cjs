'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const REPO='Miztuk/outriders',SITE='https://miztuk.github.io/outriders/';
const shaOK=x=>typeof x==='string'&&/^[0-9a-f]{40}$/.test(x);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function publish({token,head,report,request=fetch,pause=sleep,attempts=36}){
  if(!token||!shaOK(head))throw Error('Token do workflow ou SHA ausente');
  const api='https://api.github.com/repos/'+REPO;
  async function call(suffix,method='GET'){
    const r=await request(api+suffix,{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28'}});
    if(r.status!==(method==='POST'?201:200))throw Error('GitHub Pages API '+method+' '+suffix+' HTTP '+r.status);
    return r.json();
  }
  const ref=await call('/git/ref/heads/main');
  if(ref.object?.sha!==head)throw Error('main mudou antes do deploy; sem publicar um SHA errado');
  const result=await call('/pages/builds','POST');
  console.log('GitHub Pages aceitou build: '+result.status+' ('+head.slice(0,12)+')');
  let built=false,lastStatus=null;
  for(let i=0;i<attempts;i++){
    const b=await call('/pages/builds/latest');
    if(b.commit===head){
      if(b.status==='built'){built=true;break;}
      // Um build cancelado pode surgir como erro enquanto outro build do mesmo SHA está em andamento.
      if(b.status==='errored'&&lastStatus!=='errored')
        console.log('GitHub Pages reportou erro no build de '+head.slice(0,12)+'; aguardando eventual build substituto');
      lastStatus=b.status;
    }
    if(i+1<attempts)await pause(10000);
  }
  if(!built)throw Error('Build não confirmado para o commit '+head.slice(0,12)+' (último status do SHA: '+(lastStatus??'não encontrado')+')');
  for(let i=0;i<12;i++){
    try{
      const r=await request(SITE+'report-data.json?v='+head,{signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'},cache:'no-store'});
      if(r.ok){assert.deepEqual(await r.json(),report);console.log('Site público confirmado — '+report.date+' · '+report.archive.dates.length+' datas');return;}
    }catch{/* CDN pode atrasar; nenhuma nova tentativa de build. */}
    await pause(5000);
  }
  throw Error('Build concluído, mas a projeção pública ainda não foi confirmada');
}
if(require.main===module){
  const head=process.env.PUBLISH_SHA||process.env.GITHUB_SHA;
  const report=JSON.parse(fs.readFileSync('report-data.json','utf8'));
  publish({head,report,token:process.env.GH_TOKEN}).catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={publish};
