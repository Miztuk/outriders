'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {publish}=require('../publish-pages.cjs');

const head='a'.repeat(40),other='b'.repeat(40);
const report={date:'2026-12-26',archive:{dates:[{date:'2026-12-26'}]}};
const build=(status,commit=head)=>({status,commit});
function fixture(builds,publicReports=[report]){
  const calls=[],pauses=[];
  let buildIndex=0,publicIndex=0;
  const request=async(url,opts)=>{
    calls.push({url,method:opts.method});
    let status=200,body;
    if(url.endsWith('/git/ref/heads/main'))body={object:{sha:head}};
    else if(url.endsWith('/pages/builds')){
      assert.equal(opts.method,'POST');
      status=201;body=build('queued');
    }else if(url.endsWith('/pages/builds/latest')){
      assert.equal(opts.method,'GET');
      body=builds[Math.min(buildIndex++,builds.length-1)];
    }else{
      assert.equal(url,'https://miztuk.github.io/outriders/report-data.json?v='+head);
      assert.equal(opts.headers.Authorization,undefined);
      body=publicReports[Math.min(publicIndex++,publicReports.length-1)];
    }
    return {status,ok:status===200||status===201,json:async()=>body};
  };
  const run=(attempts=4)=>publish({token:'fixture',head,report,request,pause:async ms=>{pauses.push(ms)},attempts});
  const count=suffix=>calls.filter(c=>c.url.endsWith(suffix)).length;
  return {run,calls,pauses,count};
}

test('Pages aguarda build substituto do mesmo SHA após erro, sem solicitar outro build',async()=>{
  const f=fixture([build('errored'),build('queued'),build('building'),build('built')]);
  await f.run();
  assert.equal(f.count('/pages/builds'),1);
  assert.equal(f.count('/pages/builds/latest'),4);
  assert.equal(f.count('report-data.json?v='+head),1);
  assert.deepEqual(f.pauses,[10000,10000,10000]);
});

test('Pages falha ao esgotar o prazo se erro persistir',async()=>{
  const f=fixture([build('errored')]);
  await assert.rejects(f.run(3),/Build não confirmado.*errored/);
  assert.equal(f.count('/pages/builds'),1);
  assert.equal(f.count('/pages/builds/latest'),3);
  assert.equal(f.count('report-data.json?v='+head),0);
});

test('Pages nunca confirma build de outro SHA',async()=>{
  const f=fixture([build('errored'),build('built',other)]);
  await assert.rejects(f.run(3),/Build não confirmado/);
  assert.equal(f.count('report-data.json?v='+head),0);
});

test('Pages ainda exige JSON público idêntico após build substituto',async()=>{
  const stale={...report,date:'2026-12-25'};
  const f=fixture([build('errored'),build('built')],[stale,report]);
  await f.run();
  assert.equal(f.count('report-data.json?v='+head),2);
  const notPublished=fixture([build('errored'),build('built')],[stale]);
  await assert.rejects(notPublished.run(),/projeção pública ainda não foi confirmada/);
  assert.equal(notPublished.count('/pages/builds'),1);
});
