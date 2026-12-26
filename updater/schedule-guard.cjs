'use strict';
// A canceled readiness step is safe to retry; never repeat a started full collection.
const fs = require('node:fs');
const STEP = 'Coletar, validar e publicar commit atômico';
const WORKFLOW = 'update-xp.yml';
const assert = (ok, message) => { if (!ok) throw Error(message); };
const brtDate = date => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(date);

function collectionStarted(jobs) {
  assert(Array.isArray(jobs), 'Lista de jobs inválida');
  return jobs.some(job => job.name === 'daily' && (job.steps ?? []).some(step =>
    step.name === STEP && step.started_at && step.conclusion !== 'skipped'));
}

async function checkSchedule({repo, runId, token, now = new Date(), request = fetch}) {
  assert(repo?.toLowerCase() === 'miztuk/outriders' && /^\d+$/.test(runId) && token,
    'Contexto do GitHub Actions inválido');
  const base = 'https://api.github.com/repos/' + repo;
  async function get(path, key) {
    const res = await request(base + path, {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28' },
      signal: AbortSignal.timeout(15000)
    });
    assert(res.ok, 'GitHub Actions API HTTP ' + res.status + ': não repetir coleta sem verificar execuções anteriores');
    const body = await res.json();
    assert(Array.isArray(body[key]) && Number.isInteger(body.total_count) && body.total_count <= body[key].length,
      'Histórico de execuções incompleto; preservar base');
    return body[key];
  }
  const day = brtDate(now);
  // A janela de coleta é matinal BRT; a data UTC coincide nesse período.
  // Inclui execuções manuais e agendadas; ignora push de testes e o run corrente.
  const query = new URLSearchParams({branch:'main', created: day, per_page:'100'});
  const runs = await get('/actions/workflows/' + WORKFLOW + '/runs?' + query, 'workflow_runs');
  for (const run of runs) {
    if (!['schedule','workflow_dispatch'].includes(run.event) || String(run.id) === runId) continue;
    assert(/^\d+$/.test(String(run.id)), 'ID de execução inválido');
    const jobs = await get('/actions/runs/' + run.id + '/jobs?filter=all&per_page=100', 'jobs');
    // Migração única: auditoria do run 51928114752 de 26/12/2026 comprovou
    // cinco sondagens antigas; cancelamento às 06:54:15, dentro da espera
    // de cinco minutos após 06:50:22. Nenhuma coleta completa/publicação.
    // A exceção expira nesta data e só vale para esse run cancelado.
    const auditedReadiness = day==='2026-12-26' && String(run.id)==='51928114752' &&
      run.status==='completed' && run.conclusion==='cancelled' && run.run_attempt===1 &&
      jobs.filter(job=>job.name==='daily').length===1 &&
      jobs.some(job=>job.name==='daily' && String(job.id)==='160550697894' && job.conclusion==='cancelled' &&
        (job.steps??[]).some(step=>step.name===STEP && step.conclusion==='cancelled'));
    if (auditedReadiness) continue;
    if (collectionStarted(jobs)) return {proceed:false, reason:'A coleta completa já foi iniciada hoje no run ' + run.id + '; sem nova leitura'};
  }
  return {proceed:true, reason:'Nenhuma coleta completa iniciada hoje; execução autorizada'};
}
async function main() {
  const result = await checkSchedule({repo:process.env.GITHUB_REPOSITORY,runId:process.env.GITHUB_RUN_ID,token:process.env.GH_TOKEN});
  console.log(result.reason);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'proceed=' + result.proceed + '\n');
}
if (require.main === module) main().catch(error => { console.error('AGENDAMENTO INTERROMPIDO: ' + error.message); process.exitCode=1; });
module.exports = {checkSchedule,collectionStarted,brtDate,STEP};
