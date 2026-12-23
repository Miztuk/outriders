'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {migrate,advance,partitionPath}=require('../archive.cjs');
const {verifyCandidate,publishCandidate}=require('../run-daily.cjs');
const {publish}=require('../publish-pages.cjs');
const date='2026-12-20',target='2026-12-21';
const previous=migrate({date,updated:'21/12/2026 07:20 BRT',members:[['Alice',100,1,null,null]],history:{Alice:[[date,1,'1','100',1000,null,null]]}}).report;
const result=advance(previous,{date:target,updated:'22/12/2026 07:20 BRT',expectedMemberCount:1,members:[['Alice',100,5,null,null]],history:{Alice:[[target,5,'1','100',1005,null,null]]},vocations:{Alice:'monk'}},target);
test('candidate increments once and rejects altered dates or counters',()=>{
 verifyCandidate(previous,result.report,result.partitions[0],target);
 const changed=structuredClone(result.report);changed.achievements.Alice.top1++;
 assert.throws(()=>verifyCandidate(previous,changed,result.partitions[0],target));
 const old=structuredClone(result.report);old.archive.dates[0].knownXP=0;
 assert.throws(()=>verifyCandidate(previous,old,result.partitions[0],target));
});
test('publishes only the report and new partition atomically, rejects stale head',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'out-riders-test-')),remote=path.join(dir,'remote.git'),root=path.join(dir,'work'),temp=path.join(dir,'candidate');
 const git=(where,args)=>execFileSync('git',args,{cwd:where,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
 try{
  git(dir,['init','--bare',remote]);git(dir,['clone',remote,root]);git(root,['checkout','-b','main']);
  fs.writeFileSync(path.join(root,'report-data.json'),JSON.stringify(previous)+'\n');fs.writeFileSync(path.join(root,'index.html'),'unchanged');
  git(root,['add','.']);git(root,['-c','user.name=Tester','-c','user.email=test@example.com','commit','-m','seed']);git(root,['push','-u','origin','main']);
  const head=git(root,['rev-parse','HEAD']);
  fs.mkdirSync(path.dirname(path.join(temp,partitionPath(target))),{recursive:true});fs.writeFileSync(path.join(temp,'report-data.json'),JSON.stringify(result.report)+'\n');fs.writeFileSync(path.join(temp,partitionPath(target)),JSON.stringify(result.partitions[0])+'\n');
  const out=publishCandidate(root,temp,previous,target,head);
  assert.equal(out.changed,true);assert.equal(out.before,head);assert.equal(out.gains,1);
  assert.deepEqual(git(root,['diff-tree','--no-commit-id','--name-only','-r','HEAD']).split('\n').sort(),[partitionPath(target),'report-data.json'].sort());
  assert.equal(fs.readFileSync(path.join(root,'index.html'),'utf8'),'unchanged');
  assert.throws(()=>publishCandidate(root,temp,previous,target,head),/HEAD local mudou/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('explicit Pages build validates committed SHA and public JSON without sending API token to site',async()=>{
 const head='a'.repeat(40),calls=[];
 const request=async(url,opts)=>{calls.push([url,opts]);let status=200,body;
   if(url.endsWith('/git/ref/heads/main'))body={object:{sha:head}};
   else if(url.endsWith('/pages/builds')){status=201;body={status:'queued'};}
   else if(url.endsWith('/pages/builds/latest'))body={status:'built',commit:head};
   else {assert.equal(opts.headers.Authorization,undefined);body=result.report;}
   return {status,ok:status===200||status===201,json:async()=>body};
 };
 await publish({token:'fixture',head,report:result.report,request,pause:async()=>{},attempts:1});
 assert.equal(calls.length,4);
 await assert.rejects(publish({token:'fixture',head,report:result.report,request:async()=>({status:200,json:async()=>({object:{sha:'b'.repeat(40)}})}),pause:async()=>{},attempts:1}),/main mudou/);
});
