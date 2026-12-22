'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {migrate,advance,audit,makePartition,applyPartition}=require('../archive.cjs');
const {offset}=require('../prepare-report.cjs');
const d='2026-12-20',n='2026-12-21',n2='2026-12-22';
const r=(d,x,total)=>[d,x,'39','100',total,'1h',x>0?x:null];
const base={date:d,updated:'21/12/2026 06:53 BRT',members:[['A',100,10,null,null],['B',200,10,null,null],['C',300,0,null,null],['Gone',100,-2,null,null],['Null',100,null,null,null]],history:{A:[r(d,10,100)],B:[r(d,10,110)],C:[r(d,0,20)],Gone:[r(d,-2,18)],Null:[]},historySource:'GuildStats'};
const snap={date:n,updated:'22/12/2026 06:53 BRT',expectedMemberCount:4,members:[['A',100,7,null,null],['B',200,3,null,null],['C',300,0,null,null],['New',100,1,null,null]],history:{A:[r(n,7,107)],B:[r(n,3,113)],C:[r(n,0,20)],New:[r(n,1,10),r(d,100,9)]}};
test('migration preserves records and marks ties, zero, losses, missing distinctly',()=>{
  const a=migrate(base),p=a.partitions[0];
  assert.equal(p.rosterStatus,'confirmed');assert.deepEqual(p.members.map(m=>[m.name,m.daily_rank]),[['A',1],['B',1],['C',3],['Gone',4],['Null',null]]);
  assert.equal(a.report.achievements.A.top1,1);assert.equal(a.report.achievements.B.top1,1);
  assert.equal(a.report.achievements.C.top3,0);assert.equal(a.report.achievements.Null.daysWithXP,0);
  assert.equal(audit(a.report,a.partitions).rows,5);
});
test('incremental update preserves departed members, excludes pre-entry XP and can rerun idempotently',()=>{
  const a=migrate(base),b=advance(a.report,snap,n);
  assert.equal(b.partitions.length,1);assert.equal(b.partitions[0].date,n);
  assert.equal(b.report.achievements.Gone.totalXP,-2);
  assert.equal(b.report.achievements.New.totalXP,1);
  assert.equal(b.report.history.New.find(r=>r[0]===d)[7],null);
  assert.equal(b.report.achievements.A.top1,2);assert.equal(b.report.achievements.A.longestWinStreak,2);
  assert.equal(audit(b.report,[...a.partitions,...b.partitions]).days,2);
  const c=advance(b.report,snap,n);assert.equal(c.changed,false);assert.equal(c.partitions.length,0);assert.deepEqual(c.report,b.report);
});
test('skipped date is reconstructed using overlapping roster only, with immutable past',()=>{
  const a=migrate(base),c=advance(a.report,{date:n2,updated:'23/12/2026 06:53 BRT',expectedMemberCount:2,members:[['A',100,8,null,null],['New',100,10,null,null]],history:{A:[r(n2,8,115),r(n,7,107)],New:[r(n2,10,30),r(n,20,20)]}},n2);
  assert.equal(c.partitions.length,2);assert.equal(c.partitions[0].rosterStatus,'reconstructed');
  assert.deepEqual(c.partitions[0].members.map(r=>r.name),['A']);
  assert.equal(c.report.achievements.A.reconstructedWins,1);assert.equal(c.report.achievements.New.totalXP,10);
  audit(c.report,[...a.partitions,...c.partitions]);
});
test('does not silently accept previously published corrections or incomplete date collection',()=>{
  const a=migrate(base);const b=advance(a.report,snap,n);
  assert.throws(()=>advance(b.report,{...snap,history:{...snap.history,A:[r(n,8,108)]}},n),/Correction/);
  const gap={...snap,date:n2,updated:'23/12/2026 06:53 BRT',history:Object.fromEntries(Object.entries(snap.history).map(([x,rs])=>[x,[{...rs[0]}]]))};
  // Invalid collection must not publish, regardless of failure reason.
  assert.throws(()=>advance(a.report,gap,n2));
});
test('historical dates survive 30-day rolling projection',()=>{
  const dates=Array.from({length:30},(_,i)=>offset(d,-i));
  const a=migrate({date:d,updated:'21/12/2026 06:53 BRT',members:[['Z',100,1,7,30]],history:{Z:dates.map((x,i)=>r(x,1,1000-i))},historySource:'GuildStats'});
  const b=advance(a.report,{date:n,updated:'22/12/2026 06:53 BRT',expectedMemberCount:1,members:[['Z',100,1,7,30]],history:{Z:[r(n,1,1001)]}},n);
  assert.equal(b.report.history.Z.length,30);assert.equal(b.report.archive.dates.length,31);
  assert.equal(b.report.achievements.Z.top1,31);assert.equal(b.report.achievements.Z.reconstructedWins,29);
  audit(b.report,[...a.partitions,...b.partitions]);
});

test('vocations are validated and carried with the new daily report, without rewriting partitions',()=>{
  const a=migrate(base),voc={A:'knight',B:'paladin',C:'druid',New:'monk'};
  const b=advance(a.report,{...snap,vocations:voc,vocationsSource:'TibiaData'},n);
  assert.deepEqual(b.report.vocations,voc);
  assert.equal(b.report.vocationsSource,'TibiaData');
  assert.deepEqual(b.partitions,advance(a.report,snap,n).partitions);
  assert.deepEqual(b.report.achievements,advance(a.report,snap,n).report.achievements);
  assert.deepEqual(advance(b.report,{...snap,vocations:voc},n).report,b.report);
  assert.throws(()=>advance(a.report,{...snap,vocations:{...voc,New:'fake'}},n),/Invalid vocation metadata/);
  assert.throws(()=>advance(a.report,{...snap,vocations:{A:'knight'}},n),/count mismatch/);
});
