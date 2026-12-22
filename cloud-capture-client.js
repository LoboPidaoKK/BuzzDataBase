(() => {
'use strict';
const CFG='buzzlinks.cloudCapture.cfg', JOB='buzzlinks.cloudCapture.job';
const $=id=>document.getElementById(id);
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k)||'null')??d}catch{return d}};
const write=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}};
const cfg=read(CFG,{url:'',key:''});let timer=null,running=false,stop=false;
function styles(){
 if($('cc-style'))return;
 const s=document.createElement('style');s.id='cc-style';
 s.textContent='.cc-overlay{position:fixed;inset:0;z-index:99999;background:#08040de8;display:flex;align-items:center;justify-content:center;padding:12px}.cc-overlay[hidden]{display:none!important}.cc-panel{width:min(560px,100%);max-height:92dvh;overflow:auto;border:1px solid #674b82;border-radius:18px;padding:17px;background:#1b1128;color:#f7f0ff;box-shadow:0 18px 55px #000b;font:14px/1.45 system-ui}.cc-panel h2{font-size:18px;margin:0}.cc-panel p{font-size:12px;line-height:1.5;color:#c5b4d4}.cc-panel label{display:block;font-size:11px;font-weight:800;margin:12px 0 5px}.cc-panel input{width:100%;box-sizing:border-box;min-height:42px;padding:10px;border:1px solid #49305f;border-radius:10px;background:#100b17;color:white}.cc-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.cc-row button{flex:1;min-height:39px;padding:9px;border:1px solid #604775;border-radius:10px;background:#2b1c38;color:#eee2fa;font-weight:800;font-size:11px}.cc-row .primary{background:#752eae;border-color:#bd75f0}.cc-progress{height:9px;margin-top:13px;background:#382641;border-radius:9px;overflow:hidden}.cc-progress i{display:block;height:100%;width:0;background:#b14cff}.cc-status{white-space:pre-line;min-height:48px;margin-top:10px;padding:10px;border:1px solid #49305f;border-radius:10px;background:#100b17;font-size:12px}.cc-note{margin-top:12px;padding:10px;border:1px solid #57456b;border-radius:10px;color:#cfc0df;font-size:11px}';
 document.head.appendChild(s);
}
function status(v){if($('cc-status'))$('cc-status').textContent=v}
function progress(done,total){if($('cc-bar'))$('cc-bar').style.width=(total?Math.min(100,done/total*100):0)+'%'}
function saveCfg(){
 cfg.url=String($('cc-url')?.value||'').trim().replace(/\/+$/,'');cfg.key=String($('cc-key')?.value||'').trim();
 if(!/^https:\/\//i.test(cfg.url)||cfg.key.length<24){status('Informe a URL HTTPS do Worker e a chave privada dele.');return false}
 write(CFG,cfg);return true;
}
async function api(path,options={}){
 const r=await fetch(cfg.url+path,{...options,cache:'no-store',headers:{Authorization:'Bearer '+cfg.key,...(options.body?{'Content-Type':'application/json'}:{}),...(options.headers||{})}});
 const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||('HTTP '+r.status));return data;
}
function modal(){
 styles();if($('cc-overlay'))return $('cc-overlay');
 const box=document.createElement('div');box.id='cc-overlay';box.className='cc-overlay';
 box.innerHTML='<section class="cc-panel" role="dialog" aria-modal="true"><h2>☁ Capturas reais — Playwright</h2><p>Um navegador na nuvem abre cada favorito público e tira a captura. A fila continua mesmo quando você fecha o BuzzLinks.</p><label for="cc-url">Endereço do Cloudflare Worker</label><input id="cc-url" type="url" placeholder="https://seu-worker.workers.dev"><label for="cc-key">Chave privada</label><input id="cc-key" type="password" autocomplete="off"><div class="cc-row"><button id="cc-save">Salvar</button><button id="cc-test">Testar conexão</button><button id="cc-close">Fechar</button></div><div class="cc-note">Somente favoritos públicos elegíveis são enviados. Endereços privados, credenciais, parâmetros de sessão e categorias restritas são excluídos. O serviço não entra em contas nem contorna CAPTCHA ou bloqueios. As capturas ficam temporariamente em R2 privado e depois são importadas no IndexedDB deste aparelho.</div><div class="cc-progress"><i id="cc-bar"></i></div><div class="cc-status" id="cc-status">Configure o Worker para começar.</div><div class="cc-row"><button class="primary" id="cc-test10">Testar com 10 links</button><button class="primary" id="cc-all">Capturar todos os elegíveis</button></div><div class="cc-row"><button id="cc-resume">Retomar acompanhamento</button><button id="cc-retry">Repetir falhas</button><button id="cc-stop">Parar acompanhamento</button><button id="cc-delete">Apagar dados da nuvem</button></div></section>';
 document.body.appendChild(box);$('cc-url').value=cfg.url;$('cc-key').value=cfg.key;
 $('cc-close').onclick=()=>box.hidden=true;
 $('cc-save').onclick=()=>status(saveCfg()?'Configuração salva neste navegador.':'Confira os campos.');
 $('cc-test').onclick=async()=>{if(!saveCfg())return;try{const r=await api('/health');status(r.ok?'Conexão confirmada.':'Worker respondeu sem confirmação.')}catch(e){status('Falha: '+e.message)}};
 $('cc-test10').onclick=()=>start(10);$('cc-all').onclick=()=>start(0);$('cc-resume').onclick=monitor;$('cc-retry').onclick=retry;$('cc-stop').onclick=()=>stopMonitor(true);$('cc-delete').onclick=deleteRemoteJob;
 return box;
}
async function getCandidates(){
 const b=window.BuzzLinksBridge;if(!b?.getCloudCaptureCandidates)throw new Error('A integração ainda não carregou. Reabra o BuzzLinks.');
 await b.ready();return b.getCloudCaptureCandidates();
}
async function start(limit){
 if(!saveCfg())return;
 try{
  if(read(JOB,null)?.id){status('Já existe uma fila salva. Use Retomar acompanhamento antes de criar outra.');return}
  const all=await getCandidates(),items=limit?all.slice(0,limit):all;
  if(!items.length){status('Não há favoritos elegíveis sem capa.');return}
  if(!confirm('Enviar '+items.length+' links elegíveis para captura no Worker privado? A fila continua na nuvem com o app fechado.'))return;
  status('Enviando '+items.length+' links…');
  const result=await api('/jobs',{method:'POST',body:JSON.stringify({items})});
  write(JOB,{id:result.jobId,total:result.total});status('Fila criada: '+result.total+' aceitos; '+(result.rejected||0)+' ignorados pelas regras de segurança.');monitor();
 }catch(e){status('Não foi possível iniciar: '+e.message)}
}
async function importResults(jobId){
 const b=window.BuzzLinksBridge;if(!b?.applyCloudCapturedCover)throw new Error('Ponte local indisponível.');
 let imported=0,more=false;
 for(let n=0;n<8;n++){
  const p=await api('/jobs/'+encodeURIComponent(jobId)+'/results?limit=2'),rows=p.results||[];
  if(!rows.length){more=false;break}
  const seqs=[];
  for(const row of rows){const ok=await b.applyCloudCapturedCover(row.itemId,'data:image/jpeg;base64,'+row.imageBase64);if(ok){seqs.push(row.seq);imported++}}
  if(seqs.length)await api('/jobs/'+encodeURIComponent(jobId)+'/ack',{method:'POST',body:JSON.stringify({seqs})});
  if(rows.length<2||!seqs.length){more=false;break}more=true;
 }
 return {imported,more};
}
async function tick(){
 const job=read(JOB,null);if(!job?.id)throw new Error('Fila local não encontrada.');
 const data=await api('/jobs/'+encodeURIComponent(job.id));const transfer=await importResults(job.id);const latest=await api('/jobs/'+encodeURIComponent(job.id));
 progress(latest.done+latest.failed,latest.total);
 status('Capturas concluídas: '+latest.done+'/'+latest.total+'\nImportadas neste ciclo: '+transfer.imported+'\nNa fila: '+latest.pending+' · Falhas: '+latest.failed+'\n'+(transfer.more?'Ainda há imagens prontas para importar.':'A fila continua na nuvem mesmo se fechar o app.'));
 return {...latest,more:transfer.more};
}
function monitor(){
 if(running)return;if(!read(JOB,null)?.id){status('Nenhuma fila salva.');return}
 running=true;stop=false;if($('cc-resume'))$('cc-resume').disabled=true;
 const loop=async()=>{if(stop)return;try{const r=await tick();if(r.pending===0&&!r.more){stopMonitor(false);status('Fim do processamento: '+r.done+' capturas concluídas e '+r.failed+' falhas.');return}}catch(e){status('Acompanhamento pausado: '+e.message+'. A fila pode continuar na nuvem.')}if(!stop)timer=setTimeout(loop,15000)};
 loop();
}
function stopMonitor(show=true){stop=true;running=false;if(timer)clearTimeout(timer);timer=null;if($('cc-resume'))$('cc-resume').disabled=false;if(show)status('Acompanhamento pausado neste aparelho; a fila enviada continua na nuvem.')}
async function deleteRemoteJob(){
 const job=read(JOB,null);
 if(!job?.id){status('Nenhuma fila remota está registrada.');return}
 if(!confirm('Apagar URLs, registros e imagens temporárias desta fila na nuvem? As capas já salvas no BuzzLinks serão preservadas.'))return;
 try{
  stopMonitor(false);
  const result=await api('/jobs/'+encodeURIComponent(job.id),{method:'DELETE'});
  localStorage.removeItem(JOB);
  progress(0,0);
  status('Dados remotos apagados. '+(result.deletedObjects||0)+' imagens temporárias removidas; as capas locais foram mantidas.');
 }catch(e){status('Não foi possível apagar os dados remotos: '+e.message)}
}
async function retry(){
 if(!saveCfg())return;const job=read(JOB,null);if(!job?.id){status('Nenhuma fila salva.');return}
 try{const r=await api('/jobs/'+encodeURIComponent(job.id)+'/retry',{method:'POST',body:'{}'});if(!r.queued){status('Não há falhas para repetir.');return}status(r.queued+' itens reenfileirados.');stopMonitor(false);monitor()}catch(e){status('Não foi possível repetir: '+e.message)}
}
function addButton(){
 const refresh=$('refreshCoversBtn');if(!refresh||$('cc-cloud-btn'))return;
 const button=document.createElement('button');button.type='button';button.id='cc-cloud-btn';button.className='tool-btn';button.textContent='☁ Playwright';button.title='Capturas reais usando navegador na nuvem';
 refresh.insertAdjacentElement('afterend',button);
 button.onclick=()=>{const box=modal();box.hidden=false;const job=read(JOB,null);if(job?.id)status('Fila anterior encontrada ('+job.total+' links). Toque em Retomar acompanhamento.')};
}
function boot(){addButton();window.BuzzLinksBridge?.ready?.().then(addButton).catch(()=>{})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();