'use strict';
// One source of truth for the WhatsApp button and the Discord report.
(function(factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else globalThis.OutridersShare=factory();
})(function(){
  const SITE='https://miztuk.github.io/outriders/';
  function buildRanking(report){
    const icons={knight:'🛡️',paladin:'🏹',druid:'🍃',sorcerer:'🔥',monk:'🥋'};
    const previous=new Date(report.date+'T00:00:00Z');previous.setUTCDate(previous.getUTCDate()-1);
    const previousDate=previous.toISOString().slice(0,10);
    const levelAt=(name,date)=>{
      const row=report.history?.[name]?.find(r=>r[0]===date);
      const level=String(row?.[3]??'').match(/^([1-9]\d*)(?:\s|$)/);
      return level?level[1]:'?';
    };
    const xp=n=>(n>0?'+':'-')+(Math.abs(n)/1000000).toFixed(2)+'kk';
    const line=(p,i)=>{
      const icon=icons[report.vocations?.[p.name]]??'❔';
      return (i+1)+'. '+icon+' '+p.name+' (Lv '+levelAt(p.name,previousDate)+'→'+levelAt(p.name,report.date)+') '+xp(p.day);
    };
    const byName=(a,b)=>a.name.localeCompare(b.name,'pt-BR');
    const members=report.members.map(([name,level,day])=>({name,level,day}));
    const gains=members.filter(p=>p.day>0).sort((a,b)=>b.day-a.day||byName(a,b));
    const losses=members.filter(p=>p.day<0).sort((a,b)=>a.day-b.day||byName(a,b));
    return {
      title:'Ranking XP — Outriders ('+report.date.split('-').reverse().join('/')+')',
      sections:[
        {emoji:'📈',heading:'Ganhos de XP ('+gains.length+')',lines:gains.length?gains.map(line):['Nenhum ganho registrado.']},
        {emoji:'☠️',heading:'Perdas de XP ('+losses.length+')',lines:losses.length?losses.map(line):['Nenhuma perda registrada.']}
      ],
      site:SITE
    };
  }
  function whatsappText(report){
    const r=buildRanking(report);
    return ['*'+r.title+'*','',...r.sections.flatMap(s=>[s.emoji+' *'+s.heading+'*',...s.lines,'']),r.site].join('\n');
  }
  return {buildRanking,whatsappText};
});
