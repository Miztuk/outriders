'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'../..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const code=html.slice(html.indexOf('function rankingText(){'),html.indexOf('function historyText('));
function render(report){
  const ranking=report.members.map(([name,level,day])=>({name,level,day})).sort((a,b)=>(a.day==null)-(b.day==null)||(b.day??0)-(a.day??0)||a.name.localeCompare(b.name,'pt-BR'));
  return vm.runInNewContext(code+'\nrankingText()', {report,ranking,dateFmt:d=>d.split('-').reverse().join('/')});
}
test('copy exports every member on one line in daily XP order, using exact dates',()=>{
  const report={date:'2026-01-01',members:[['Missing',20,null],['Zero',30,0],['Loss',100,-1234567],['Gain',999,123456789],['New',20,500000]],vocations:{Missing:null,Zero:'druid',Loss:'sorcerer',Gain:'paladin',New:'monk'},history:{
    Gain:[['2026-01-01',123456789,null,'102 (+2)'],['2025-12-31',null,null,'100']],
    Loss:[['2026-01-01',-1234567,null,'99 (-1)'],['2025-12-31',null,null,'100']],
    Zero:[['2026-01-01',0,null,'30'],['2025-12-31',null,null,'30']],
    New:[['2026-01-01',500000,null,'20'],['2025-12-30',null,null,'19']]
  }};
  const rows=render(report).split('\n').filter(l=>/^\d+\. /.test(l));
  assert.deepEqual(rows,['1. 🏹 Gain (Lv 100→102) +123.46kk','2. 🥋 New (Lv ?→20) +0.50kk','3. 🍃 Zero (Lv 30→30) 0.00kk','4. 🔥 Loss (Lv 100→99) -1.23kk','5. ❔ Missing (Lv ?→?) sem dados']);
});
test('published report exports all current members, even when history is missing',()=>{
  const report=JSON.parse(fs.readFileSync(path.join(root,'report-data.json'),'utf8'));
  const lines=render(report).split('\n').filter(l=>/^\d+\. /.test(l));
  assert.equal(lines.length,report.members.length);
  for(const [name] of report.members) assert.equal(lines.filter(l=>l.includes(' '+name+' (Lv ')).length,1);
  assert.ok(lines.every(l=>!l.includes(') — ')));
});
