'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {checkSchedule,STEP,brtDate} = require('../schedule-guard.cjs');
const now = new Date('2026-12-23T09:43:00Z');
const old = {id:41,event:'schedule',status:'completed'};
const current = {id:42,event:'schedule',status:'in_progress'};
function fixture(runs,jobs = [],status=200) {
  const calls=[];
  const request=async (url,options)=>{
    calls.push(url);
    assert.equal(options.headers.Authorization, 'Bearer fixture');
    const body = url.includes('/jobs?') ? {total_count:jobs.length,jobs} : {total_count:runs.length,workflow_runs:runs};
    return {ok:status===200,status,json:async()=>body};
  };
  return {calls,check:()=>checkSchedule({repo:'Miztuk/outriders',runId:'42',token:'fixture',now,request})};
}
test('reserva assume se o cron anterior não disparou; ignora push e execução atual',async()=>{
 const f=fixture([current,{id:40,event:'push',status:'completed'}]);
 assert.equal((await f.check()).proceed,true);
 assert.equal(f.calls.length,1);
 assert.match(f.calls[0],/created=2026-12-23/);
});
test('não repete coleta iniciada, mesmo em falha ou cancelamento',async()=>{
 for (const conclusion of ['success','failure','cancelled']) {
   const f=fixture([old,current],[{name:'daily',steps:[{name:STEP,started_at:'2026-12-23T09:30:00Z',conclusion}]}]);
   assert.equal((await f.check()).proceed,false);
   assert.match(f.calls[1],/\/runs\/41\/jobs\?filter=all/);
 }
});
test('permite reserva se anterior falhou antes da coleta ou ficou na fila',async()=>{
 const f=fixture([old,current,{id:43,event:'schedule',status:'queued'}],[{name:'daily',steps:[{name:STEP,started_at:'2026-12-23T09:30:00Z',conclusion:'skipped'}]}]);
 assert.equal((await f.check()).proceed,true);
});
test('considera coleta manual anterior; ignora modo check/site', async()=>{
 const manual={...old,event:'workflow_dispatch'};
 assert.equal((await fixture([manual,current],[{name:'site',steps:[]}]).check()).proceed,true);
 assert.equal((await fixture([manual,current],[{name:'daily',steps:[{name:STEP,started_at:'2026-12-23T09:30:00Z',conclusion:'success'}]}]).check()).proceed,false);
});
test('falha fechada em erro da API e resposta incompleta',async()=>{
 await assert.rejects(fixture([],[],403).check(),/403/);
 await assert.rejects(checkSchedule({repo:'Miztuk/outriders',runId:'42',token:'fixture',now,request:async()=>({ok:true,json:async()=>({total_count:101,workflow_runs:[]})})}),/incompleto/);
 assert.equal(brtDate(new Date('2026-12-23T02:00:00Z')),'2026-12-22');
});
