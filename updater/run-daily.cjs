'use strict';
// All publication changes are staged after the official archive CLI succeeds.
// A normal fast-forward push is the only branch mutation. No force, no rebase.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {offset,yesterdayBRT}=require('./prepare-report.cjs');
const {partitionPath,applyPartition}=require('./archive.cjs');
const {validate}=require('./send-discord.cjs');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const safeSha=s=>/^[0-9a-f]{40}$/.test(s);
function git(root,args){return execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();}
function assertHead(root,expected){
  check(safeSha(expected)&&git(root,['rev-parse','HEAD'])===expected,'HEAD local mudou');
  const remote=git(root,['ls-remote','origin','refs/heads/main']).split(/\s+/)[0];
  check(remote===expected,'main remota mudou; preservar base, não rebasear ou forçar');
}
function verifyCandidate(previous,candidate,partition,target){
  check(previous.schemaVersion===2&&previous.archive?.dates?.at(-1)?.date===previous.date,'Watermark anterior inconsistente');
  check(offset(previous.date,1)===target&&candidate.date===target,'Data não consecutiva');
  validate(candidate,partition);
  assert.deepEqual(candidate.archive.dates.slice(0,-1),previous.archive.dates);
  assert.equal(candidate.archive.dates.length,previous.archive.dates.length+1);
  assert.deepEqual(candidate.archive.dates.at(-1),{date:target,rosterStatus:'confirmed',memberCount:partition.members.length,knownXP:partition.members.filter(r=>r.xp!==null).length});
  // Independently apply the new partition exactly once to existing counters.
  const expected=structuredClone(previous.achievements);applyPartition(expected,partition);assert.deepEqual(candidate.achievements,expected);
  for(const [name,rows] of Object.entries(candidate.history)){
    const old=new Map((previous.history[name]??[]).map(r=>[r[0],r]));
    for(const row of rows)if(row[0]<=previous.date&&old.has(row[0]))assert.deepEqual(row,old.get(row[0]));
  }
}
function listFiles(dir,prefix=''){
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?listFiles(path.join(dir,e.name),prefix+e.name+'/'):[prefix+e.name]).sort();
}
function publishCandidate(root,temp,previous,target,head){
  const part=partitionPath(target),files=['report-data.json',part];
  assert.deepEqual(listFiles(temp),[...files].sort());
  const next=read(path.join(temp,files[0])),record=read(path.join(temp,part));
  verifyCandidate(previous,next,record,target);
  assertHead(root,head);
  check(!git(root,['ls-tree','-r',head,'--',part])&&!fs.existsSync(path.join(root,part)),'Partição já existente; não sobrescrever');
  check(!git(root,['status','--porcelain']),'Árvore de trabalho não está limpa antes da publicação');
  for(const file of files){
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.copyFileSync(path.join(temp,file),path.join(root,file),file===part?fs.constants.COPYFILE_EXCL:0);
  }
  git(root,['add','--',...files]);
  const staged=git(root,['diff','--cached','--name-status']).split('\n').sort();
  assert.deepEqual(staged,['A\t'+part,'M\treport-data.json'].sort());
  git(root,['-c','user.name=github-actions[bot]','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com','commit','-m','Atualiza XP Outriders — '+target.split('-').reverse().join('/')]);
  const after=git(root,['rev-parse','HEAD']);
  check(git(root,['rev-parse','HEAD^'])===head,'Parent do commit diário diverge do HEAD lido');
  const remote=git(root,['ls-remote','origin','refs/heads/main']).split(/\s+/)[0];
  check(remote===head,'main remota mudou antes do push; preservar base');
  git(root,['push','origin','HEAD:refs/heads/main']);
  check(git(root,['ls-remote','origin','refs/heads/main']).split(/\s+/)[0]===after,'Publicação remota não confirmada');
  const xp=next.members.map(m=>m[2]);
  return {changed:true,before:head,after,date:target,members:next.members.length,gains:xp.filter(n=>n>0).length,losses:xp.filter(n=>n<0).length,zeros:xp.filter(n=>n===0).length,missing:xp.filter(n=>n===null).length,partition:part};
}
function run(root){
  const target=yesterdayBRT(),head=git(root,['rev-parse','HEAD']);
  check(!git(root,['status','--porcelain']),'Árvore de trabalho não está limpa');
  assertHead(root,head);
  const prev=read(path.join(root,'report-data.json'));
  check(prev.schemaVersion===2&&prev.archive?.dates?.at(-1)?.date===prev.date,'Watermark anterior inconsistente');
  if(prev.date===target)return {changed:false,date:target,reason:'Data já publicada; sem coleta.'};
  check(offset(prev.date,1)===target,'Lacuna de datas: exige recuperação explícita; nenhuma coleta');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'outriders-'));
  try{
    const snapshot=path.join(tmp,'snapshot.json'),candidate=path.join(tmp,'candidate'),previousPath=path.join(root,'report-data.json');
    const node=(script,args)=>execFileSync(process.execPath,[path.join(root,'updater',script),...args],{cwd:root,stdio:'inherit'});
    const readyFile=process.env.OUTRIDERS_READY_FILE;
    node('collect-tibiadata.cjs',['snapshot','--previous',previousPath,'--out',snapshot,'--expected-date',target,...(readyFile?['--ready-file',readyFile]:[])]);
    check(fs.existsSync(snapshot),'Coleta não gerou snapshot validável');
    node('archive.cjs',['advance','--previous',previousPath,'--snapshot',snapshot,'--out',candidate,'--expected-date',target]);
    return publishCandidate(root,candidate,prev,target,head);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
function main(){
  check(process.env.GITHUB_REPOSITORY?.toLowerCase()==='miztuk/outriders'&&process.env.GITHUB_REF==='refs/heads/main','Execução fora do repositório/branch autorizados');
  if(process.env.GITHUB_RUN_ATTEMPT!=='1'){console.log('Reexecução: sem coleta nem envio. Use um novo workflow manual após verificar o estado.');if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'changed=false\n');return;}
  const result=run(path.resolve(__dirname,'..'));
  console.log(JSON.stringify(result));
  const {changed,before,after,date}=result;
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'changed='+changed+'\ndate='+date+'\n'+(changed?'before='+before+'\nafter='+after+'\n':''));
}
if(require.main===module){try{main()}catch(e){console.error('ATUALIZAÇÃO INTERROMPIDA: '+e.message);process.exitCode=1;}}
module.exports={verifyCandidate,publishCandidate,run};
