'use strict';
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {buildRanking}=require('../ranking-share.js');
const WORKFLOW='.github/workflows/discord-ranking.yml';
const shaOK=s=>typeof s==='string'&&/^[0-9a-f]{40}$/.test(s);
function partitionPath(date){
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)throw Error('Data de relatório inválida');
  return 'history/'+date.slice(0,4)+'/'+date.slice(5,7)+'/'+date+'.json';
}
// The archive is append-only; only a new latest partition can trigger a daily post.
// A rerun never posts again, even after a timeout of uncertain outcome.
function plan({event,attempt,addedPaths=[],report,manualTest=false}){
  if(String(attempt)!=='1')return {mode:'skip',reason:'Reexecução: envio automático já tentado; sem duplicar.'};
  if(event==='workflow_dispatch')return manualTest?{mode:'test'}:{mode:'skip',reason:'Teste não confirmado.'};
  if(event!=='push')return {mode:'skip',reason:'Evento não suportado.'};
  if(addedPaths.includes(partitionPath(report.date)))return {mode:'daily'};
  if(addedPaths.includes(WORKFLOW))return {mode:'test'};
  return {mode:'skip',reason:'Nenhuma nova partição do último dia publicado.'};
}
function validate(report,partition){
  if(report.schemaVersion!==2||report.archive?.dates?.at(-1)?.date!==report.date||partition.schemaVersion!==2||partition.date!==report.date||partition.rosterStatus!=='confirmed')throw Error('Relatório/partição sem fechamento confirmado');
  if(!Array.isArray(report.members)||!Array.isArray(partition.members)||partition.members.length!==report.members.length)throw Error('Cobertura do ranking divergente');
  const seen=new Map();
  for(const p of partition.members){
    if(seen.has(p.name)||!(p.xp===null||Number.isSafeInteger(p.xp)))throw Error('Registro de arquivo inválido');
    seen.set(p.name,p.xp);
  }
  if(new Set(report.members.map(m=>m[0])).size!==report.members.length||report.members.some(m=>!seen.has(m[0])||seen.get(m[0])!==m[2]))throw Error('XP ou roster da projeção diverge do arquivo');
}
function payloads(report,{test=false}={}){
  const r=buildRanking(report);
  const lines=r.sections.flatMap(s=>[s.emoji+' **'+s.heading+'**',...s.lines,'']);
  const chunks=[];let chunk='';
  // Preserve a whole character line. Discord descriptions allow 4096 characters.
  for(const line of lines){
    if(line.length>3900)throw Error('Linha individual excede o limite Discord');
    const next=chunk?chunk+'\n'+line:line;
    if(next.length>3900){chunks.push(chunk.trimEnd());chunk=line;}else chunk=next;
  }
  if(chunk.trim())chunks.push(chunk.trimEnd());
  return chunks.map((description,i)=>({
    allowed_mentions:{parse:[]},
    embeds:[{
      title:(test?'[TESTE] ':'')+r.title+(chunks.length>1?' ('+(i+1)+'/'+chunks.length+')':''),
      url:r.site,
      description,
      color:0xB99051,
      footer:{text:test?'Teste de integração · Outriders':'Outriders · Inabra'}
    }]
  }));
}
function webhookURL(raw){
  let url;try{url=new URL(raw);}catch{throw Error('Secret DISCORD_WEBHOOK_URL ausente ou inválido');}
  if(url.protocol!=='https:'||!['discord.com','discordapp.com'].includes(url.hostname)||url.username||url.password||url.port||!/^\/api\/(?:v\d+\/)?webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(url.pathname))throw Error('Secret DISCORD_WEBHOOK_URL inválido');
  url.searchParams.set('wait','true');return url;
}
async function send(url,payload,request=fetch){
  let response;try{response=await request(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000),redirect:'error'});}
  catch{throw Error('Discord não confirmou a entrega (erro de rede/timeout). Não repetir automaticamente.');}
  if(!response.ok)throw Error('Discord recusou o envio (HTTP '+response.status+'). Confira o secret e as permissões; sem retry automático.');
  let body;try{body=await response.json();}catch{throw Error('Discord não retornou confirmação de mensagem. Não repetir automaticamente.');}
  if(typeof body.id!=='string'||!/^\d+$/.test(body.id))throw Error('Discord não retornou ID confirmado. Não repetir automaticamente.');
  return body.id;
}
async function main(){
  const root=path.resolve(__dirname,'..'),read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
  const report=read('report-data.json');
  const originalEvent=process.env.GITHUB_EVENT_NAME,attempt=process.env.GITHUB_RUN_ATTEMPT;
  // A standard GITHUB_TOKEN push does not wake this workflow. The daily pipeline
  // invokes this same script explicitly after its successful atomic push.
  const dailyPipeline=process.env.OUTRIDERS_DAILY_PUBLISH==='true';
  if(dailyPipeline&&!['schedule','workflow_dispatch'].includes(originalEvent))throw Error('Origem incorreta do pipeline diário');
  const event=dailyPipeline?'push':originalEvent;
  let addedPaths=[];
  if(event==='push'&&attempt==='1'){
    const before=process.env.BEFORE_SHA,after=process.env.AFTER_SHA;
    if(!shaOK(before)||!shaOK(after)||/^0+$/.test(before))throw Error('Intervalo de commits inválido; não enviar');
    const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
    if(git(['rev-parse','HEAD'])!==after)throw Error('Checkout não corresponde ao commit publicado');
    addedPaths=git(['diff','--name-only','--diff-filter=A',before,after,'--','history/',WORKFLOW]).split('\n').filter(Boolean);
  }
  const decision=plan({event,attempt,addedPaths,report,manualTest:process.env.MANUAL_TEST==='true'});
  if(decision.mode==='skip'){console.log(decision.reason);return;}
  validate(report,read(partitionPath(report.date)));
  const url=webhookURL(process.env.DISCORD_WEBHOOK_URL);
  const ps=payloads(report,{test:decision.mode==='test'});
  for(let i=0;i<ps.length;i++){
    const id=await send(url,ps[i]);
    console.log('Discord confirmou '+decision.mode+' '+report.date+' — parte '+(i+1)+'/'+ps.length+' — mensagem '+id);
  }
}
module.exports={plan,validate,payloads,webhookURL,send,partitionPath};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
