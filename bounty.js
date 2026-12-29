'use strict';
(() => {
const BASE='https://raw.githubusercontent.com/Miztuk/outriders/bounty-data/';
const byId=id=>document.getElementById(id);
const fmt=new Intl.NumberFormat('pt-BR');
const numeric=v=>typeof v==='number'&&Number.isFinite(v);
const amount=v=>numeric(v)?fmt.format(v):'—';
const gain=v=>numeric(v)?(v>0?'+':'')+fmt.format(v):'—';
const rank=v=>numeric(v)?fmt.format(v)+'º':'—';
const dateText=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('/'): '—';
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const link=name=>'<button class="char-link" type="button" data-player="'+escape(name)+'">'+escape(name)+'</button>';
const noteFor={baseline:'Primeiro registro, sem comparação anterior',notRanked:'Fora do Top 1.000 de Inabra',gap:'Coletas não consecutivas',newMember:'Novo membro, sem comparação anterior',noPreviousTotal:'Sem total válido na coleta anterior',totalDecreased:'Total diminuiu; ganho não calculado',observed:'Comparação válida'};
const text=(id,value)=>{byId(id).textContent=value};
const html=(id,value)=>{byId(id).innerHTML=value};
const isDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v);
const cell=(v,type='amount',extra='')=>'<td class="num '+(!numeric(v)?'bounty-null':type==='gain'&&v>0?'bounty-positive':'')+' '+extra+'">'+(type==='gain'?gain(v):type==='rank'?rank(v):amount(v))+'</td>';
let report,currentSort='pointsGained',descending=true,archiveRequest=0,historyRequest=0,player=null,playerRows=[],olderDates=[],copyTimer;
const archiveCache=new Map();
const names=(a,b)=>a.name.localeCompare(b.name,'pt-BR');
function sorted(rows,key,desc=true){
  return [...rows].sort((a,b)=>{
    const av=a[key],bv=b[key],an=numeric(av),bn=numeric(bv);
    if(an!==bn)return an?-1:1;
    if(an&&av!==bv)return desc?bv-av:av-bv;
    return names(a,b);
  });
}
function withPosition(rows,key,desc){
  let last=null,pos=null;
  return sorted(rows,key,desc).map((m,i)=>{
    if(!numeric(m[key]))return {...m,position:null};
    if(m[key]!==last)pos=i+1;
    last=m[key];return {...m,position:pos};
  });
}
const positive=rows=>sorted(rows.filter(m=>numeric(m.pointsGained)&&m.pointsGained>0),'pointsGained');
async function getJSON(path,latest=false){
  const url=BASE+path+(latest?'?v='+Date.now():'');
  const response=await fetch(url,{cache:latest?'no-store':'default',signal:AbortSignal.timeout(18000)});
  if(!response.ok)throw new Error('HTTP '+response.status);
  return response.json();
}
function validateProjection(d){
  if(d?.schemaVersion!==1||d.metric!=='bountyPoints'||!isDate(d.date)||!Array.isArray(d.members)||!Array.isArray(d.archive?.dates)||!d.archive.dates.some(x=>x.date===d.date)||!d.history||!d.achievements)throw new Error('Projeção Bounty inválida.');
  return d;
}
async function partition(date){
  if(!isDate(date)||!report.archive.dates.some(x=>x.date===date))throw new Error('Data não registrada.');
  if(!archiveCache.has(date)){
    const path='bounty-history/'+date.slice(0,4)+'/'+date.slice(5,7)+'/'+date+'.json';
    const promise=getJSON(path).then(d=>{
      if(d?.schemaVersion!==1||d.metric!=='bountyPoints'||d.date!==date||!Array.isArray(d.members))throw new Error('Arquivo Bounty inválido.');
      return d;
    }).catch(e=>{archiveCache.delete(date);throw e});
    archiveCache.set(date,promise);
  }
  return archiveCache.get(date);
}
function renderHighlights(){
  const rows=report.members,leaders=positive(rows).slice(0,3);
  html('podium',leaders.length?leaders.map((m,i)=>'<div class="award '+['first','second','third'][i]+'"><div class="medal">'+amount(m.daily_rank)+'</div><div class="award-label">'+link(m.name)+'<span class="award-xp">'+gain(m.pointsGained)+' pts</span></div></div>').join(''):'<div class="bounty-podium-empty">Nenhum ganho positivo registrado.</div>');
  html('periods',[['7','points7d'],['30','points30d']].map(([days,key])=>{
    const leader=sorted(rows.filter(m=>numeric(m[key])&&m[key]>0),key)[0];
    const available=rows.some(m=>numeric(m[key]));
    return '<div class="leader-card"><div class="period-label"><strong>'+days+'</strong> Dias</div>'+
      (leader?'<div class="leader-name">'+link(leader.name)+'</div><div class="leader-amount">'+gain(leader[key])+' pts</div><div class="leader-exact">Maior ganho no período</div>':'<div class="leader-name">'+(available?'Sem ganhos':'Em formação')+'</div><div class="leader-amount">—</div><div class="leader-exact">'+(available?'Nenhum ganho positivo no período.':'Aguardando janela completa de '+days+' dias.')+'</div>')+'</div>';
  }).join(''));
  const known=rows.filter(m=>numeric(m.pointsGained)),ranked=rows.filter(m=>numeric(m.totalPoints));
  const count=known.filter(m=>m.pointsGained>0).length;
  text('gain-total',known.length?fmt.format(known.reduce((n,m)=>n+m.pointsGained,0)):'—');
  text('gain-total-note',known.length?'Soma de '+known.length+' comparações válidas':'Ainda sem comparação válida');
  text('gain-count',known.length?amount(count)+' / '+amount(known.length):'—');
  text('gain-count-note',known.length?'Ganhos positivos entre membros comparáveis':'Ganhos não calculados');
  text('coverage-count',amount(ranked.length)+' / '+amount(rows.length));
  text('coverage-note',amount(rows.length-ranked.length)+' fora do ranking geral');
}
function renderRanking(){
  const query=byId('search').value.trim().toLocaleLowerCase('pt-BR');
  const all=withPosition(report.members,currentSort,descending);
  const shown=all.filter(m=>m.name.toLocaleLowerCase('pt-BR').includes(query));
  html('rank-body',shown.length?shown.map(m=>{
    const cls=numeric(m.position)&&m.position<=3&&m[currentSort]>0?' class="top-'+m.position+'"':'';
    return '<tr'+cls+'><td class="position">'+rank(m.position)+'</td><td class="nick">'+link(m.name)+'</td><td class="level">'+amount(m.level)+'</td>'+
      ['pointsGained','points7d','points30d','totalPoints','worldRank'].map(key=>{
        const title=key==='pointsGained'?' title="'+escape(noteFor[m.deltaStatus]??'')+'"':'';
        return cell(m[key],key==='worldRank'?'rank':key==='totalPoints'?'amount':'gain',key===currentSort?'xp-cell active-cell':'').replace('<td ','<td'+title+' ');
      }).join('')+'</tr>';
  }).join(''):'<tr><td colspan="8" class="empty">Nenhum personagem encontrado.</td></tr>');
  text('row-count',shown.length+' de '+all.length+' membros');
  document.querySelectorAll('[data-sort]').forEach(th=>{
    const active=th.dataset.sort===currentSort;th.classList.toggle('active-sort',active);
    th.setAttribute('aria-sort',active?(descending?'descending':'ascending'):'none');
    th.querySelector('.sort-arrow').textContent=active?(descending?'↓':'↑'):'↕';
  });
}
function renderHall(){
  const active=new Set(report.members.map(m=>m.name));
  const scope=byId('hall-filter').value;
  const data=Object.entries(report.achievements).map(([name,a])=>({name,...a,current:active.has(name)}));
  const rows=data.filter(m=>scope==='all'||(scope==='current'?m.current:!m.current)).sort((a,b)=>b.top1-a.top1||b.top3-a.top3||b.daysWithGain-a.daysWithGain||names(a,b));
  let last='',pos=0;
  html('hall-body',rows.length?rows.map((m,i)=>{
    const signature=[m.top1,m.top3,m.daysWithGain].join('/');
    if(last!==signature)pos=i+1;last=signature;
    return '<tr><td class="position">'+rank(pos)+'</td><td class="nick">'+link(m.name)+(m.current?'':'<span class="former">Ex-membro</span>')+'</td><td class="num win-count">'+amount(m.top1)+'</td>'+cell(m.top3)+cell(m.daysWithGain)+'</tr>';
  }).join(''):'<tr><td class="empty" colspan="5">Nenhum membro neste filtro.</td></tr>');
  text('hall-coverage',rows.length+' personagens · '+report.archive.dates.length+' datas registradas');
}
async function renderArchive(){
  const date=byId('archive-date').value,request=++archiveRequest;
  byId('archive-retry').hidden=true;
  text('archive-status','Carregando '+dateText(date)+'…');
  html('archive-body','<tr><td colspan="6" class="empty">Carregando…</td></tr>');
  try{
    const d=await partition(date);
    if(request!==archiveRequest)return;
    const valid=d.members.filter(m=>numeric(m.pointsGained)).length;
    const rows=valid?sorted(d.members,'pointsGained'):sorted(d.members,'totalPoints');
    html('archive-body',rows.length?rows.map(m=>'<tr><td class="position">'+rank(m.daily_rank)+'</td><td class="nick">'+link(m.name)+'</td><td class="level">'+amount(m.level)+'</td>'+cell(m.pointsGained,'gain')+cell(m.totalPoints)+cell(m.worldRank,'rank')+'</tr>').join(''):'<tr><td colspan="6" class="empty">Sem membros registrados.</td></tr>');
    text('archive-status',dateText(date)+' · '+rows.length+' membros · '+(valid?valid+' comparações válidas':'Registro sem comparação anterior; ordenado pelo total'));
  }catch(e){
    if(request!==archiveRequest)return;
    text('archive-status','Não foi possível consultar esta data.');
    byId('archive-retry').hidden=false;
    html('archive-body','<tr><td colspan="6" class="empty">Arquivo temporariamente indisponível.</td></tr>');
  }
}
function metric(label,value,detail){return '<div class="metric"><label>'+escape(label)+'</label><b>'+escape(value)+'</b><small>'+escape(detail)+'</small></div>'}
function renderHistory(){
  const rows=[...playerRows].sort((a,b)=>b[0].localeCompare(a[0]));
  html('history-body',rows.length?rows.map(r=>'<tr><td data-label="Data">'+dateText(r[0])+'</td><td class="num '+(r[3]>0?'gain':numeric(r[3])?'zero':'bounty-null')+'" data-label="Ganho diário">'+gain(r[3])+'</td><td class="num" data-label="Posição na guilda">'+rank(r[4])+'</td><td class="num" data-label="Pontos totais">'+amount(r[1])+'</td><td class="num" data-label="Rank Inabra">'+rank(r[2])+'</td></tr>').join(''):'<tr><td colspan="5" class="missing">Não há registros nos últimos 30 dias para este personagem.</td></tr>');
  text('history-period',rows.length?'Registros de '+dateText(rows.at(-1)[0])+' a '+dateText(rows[0][0]):'Janela recente');
  byId('history-older').hidden=!olderDates.length;
}
function openHistory(name){
  player=name;historyRequest++;
  const current=report.members.find(m=>m.name===name),a=report.achievements[name]??{};
  playerRows=[...(report.history[name]??[])];
  // Janela móvel de 30 dias; as partições mais antigas ficam disponíveis sob demanda.
  const floor=new Date(report.date+'T00:00:00Z');floor.setUTCDate(floor.getUTCDate()-29);
  const cutoff=floor.toISOString().slice(0,10);
  olderDates=report.archive.dates.map(d=>d.date).filter(d=>d<cutoff).sort().reverse();
  text('history-name',name);text('history-label',current?current.vocation+' · Level '+amount(current.level):'Ex-membro · histórico arquivado');
  html('history-metrics',metric('Pontos totais atuais',amount(current?.totalPoints),current?'Última coleta':'Sem registro atual')+metric('Rank geral de Inabra',rank(current?.worldRank),'Top 1.000 geral')+metric('Vitórias · Top 3',amount(a.top1??0)+' · '+amount(a.top3??0),amount(a.daysWithGain??0)+' dias com ganho positivo'));
  text('history-status','');byId('history-older').disabled=false;byId('history-source').href='https://www.tibia.com/community/?subtopic=characters&name='+encodeURIComponent(name);
  renderHistory();const dialog=byId('player-history');if(!dialog.open)dialog.showModal();
}
async function showOlder(){
  const request=++historyRequest,name=player,batch=olderDates.slice(0,15),button=byId('history-older');
  button.disabled=true;text('history-status','Consultando datas anteriores…');
  try{
    const snapshots=await Promise.all(batch.map(partition));
    if(request!==historyRequest)return;
    for(const d of snapshots){
      const m=d.members.find(x=>x.name===name);
      if(m)playerRows.push([d.date,m.totalPoints,m.worldRank,m.pointsGained,m.daily_rank]);
    }
    olderDates=olderDates.slice(batch.length);
    renderHistory();text('history-status',batch.length+' datas consultadas.');
  }catch(e){if(request===historyRequest)text('history-status','Não foi possível carregar o arquivo. Tente novamente.')}
  finally{if(request===historyRequest)button.disabled=false}
}
async function copy(value){
  if(navigator.clipboard&&window.isSecureContext){try{await navigator.clipboard.writeText(value);return}catch{}}
  const input=document.createElement('textarea');input.value=value;input.style.cssText='position:fixed;left:-9999px;top:0';const host=byId('player-history').open?byId('player-history'):document.body;host.append(input);input.select();
  try{if(!document.execCommand('copy'))throw new Error('Cópia não autorizada')}finally{input.remove()}
}
function toast(message){clearTimeout(copyTimer);text('copy-status',message);copyTimer=setTimeout(()=>text('copy-status',''),3500)}
async function copyRanking(){
  const rows=positive(report.members);
  const lines=['🏆 Bounty Points — Outriders ('+dateText(report.date)+')','',...rows.map(m=>rank(m.daily_rank)+' '+m.name+' — '+gain(m.pointsGained)+' pts')];
  if(!rows.length)lines.push('Nenhum ganho positivo registrado.');
  try{await copy(lines.join('\n'));toast('Ranking copiado!')}catch{toast('Não foi possível copiar o ranking.')}
}
async function copyHistory(){
  const lines=['Bounty Points — '+player,...[...playerRows].sort((a,b)=>b[0].localeCompare(a[0])).map(r=>dateText(r[0])+' | ganho: '+gain(r[3])+' | total: '+amount(r[1])+' | Inabra: '+rank(r[2])+' | guilda: '+rank(r[4]))];
  try{await copy(lines.join('\n'));text('history-status','Histórico copiado!')}catch{text('history-status','Não foi possível copiar o histórico.')}
}
async function init(){
  byId('load-state').hidden=false;byId('retry').hidden=true;byId('bounty-content').hidden=true;text('load-message','Carregando ranking de Bounty Points…');
  try{
    report=validateProjection(await getJSON('bounty-data.json',true));
    archiveCache.clear();text('report-date',dateText(report.date));text('updated','Atualizado: '+report.updated);
    renderHighlights();renderRanking();renderHall();
    const dates=report.archive.dates.map(d=>d.date).filter(isDate).sort().reverse();
    html('archive-date',dates.map(d=>'<option value="'+escape(d)+'">'+dateText(d)+'</option>').join(''));
    byId('archive-date').value=report.date;
    byId('bounty-content').hidden=false;byId('load-state').hidden=true;renderArchive();
  }catch(e){text('load-message','Não foi possível carregar os dados de Bounty Points.');byId('retry').hidden=false;console.error('Bounty:',e.message)}
}
byId('search').addEventListener('input',()=>report&&renderRanking());
document.querySelectorAll('.sort-toggle[data-key]').forEach(b=>b.addEventListener('click',()=>{
  const key=b.dataset.key;descending=key===currentSort?!descending:key!=='worldRank';currentSort=key;renderRanking();
}));
byId('hall-filter').addEventListener('change',renderHall);
byId('archive-date').addEventListener('change',renderArchive);
byId('archive-retry').addEventListener('click',renderArchive);
byId('copy-ranking').addEventListener('click',copyRanking);
byId('copy-history').addEventListener('click',copyHistory);
byId('history-older').addEventListener('click',showOlder);
byId('retry').addEventListener('click',init);
byId('history-close').addEventListener('click',()=>byId('player-history').close());
byId('player-history').addEventListener('close',()=>{historyRequest++;player=null});
byId('player-history').addEventListener('click',e=>{if(e.target===byId('player-history'))byId('player-history').close()});
document.addEventListener('click',e=>{const b=e.target.closest('[data-player]');if(b&&report)openHistory(b.dataset.player)});
init();
})();
