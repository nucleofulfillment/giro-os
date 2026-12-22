/* (ATEND-72) BALCÃO SEM INTERNET
   Vale só no computador do balcão, onde o Atendimento foi instalado (o ícone abre com ?pc=1).
   Celular e maquininha continuam exatamente como antes.
   • A tela abre mesmo sem internet (atend-sw.js guarda as páginas; o cardápio e as mesas já ficam guardados).
   • Pedido lançado sem internet: fica guardado neste computador com um número provisório (L1, L2...), sai na hora na impressora
     pelo LiveFood Impressora (127.0.0.1) e é enviado sozinho quando a internet voltar. O número do envio (env) é o mesmo, então
     o servidor não duplica; e o Worker 395 não manda imprimir de novo.
   Sem o Worker 395 (D.cfg.semnet) nada é guardado: o servidor antigo imprimiria o pedido duas vezes. */
(function(){
'use strict';
var MARCA='at_balcao_pc';
try{ if(/[?&]pc=1\b/.test(location.search)) localStorage.setItem(MARCA,'1'); }catch(e){}
function ligado(){ try{ return localStorage.getItem(MARCA)==='1'&&!window.LiveFoodPOS; }catch(e){ return false; } }

var PORTA=17865;
try{ if(/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) PORTA=Number(localStorage.getItem('at_sn_porta'))||PORTA; }catch(e){}   /* só nos testes */
var LOCAL='http://127.0.0.1:'+PORTA+'/balcao/'; window.lfImpLocal=LOCAL;   /* (ATEND-171) o aviso de impressão parada usa o mesmo endereço */
var SN={falhas:0,indo:0,prog:null,acabou:null,feito:false}, api0=null;

window.semNetInicio=function(){
  if(!ligado()||SN.feito) return; SN.feito=true;
  botao(); envolve(); apoio(); progVe(); setInterval(progVe,20000); setInterval(sinc,8000); setInterval(pinta,2000);
  window.addEventListener('online',function(){ SN.falhas=0; pinta(); setTimeout(sinc,800); });
  window.addEventListener('offline',function(){ SN.falhas=2; pinta(); });
};

/* ── impressoras: a tela de configuração é a do próprio programa deste computador, aberta numa janelinha por cima ── */
function botao(){
  if($('btImp')) return;
  var ref=$('btPos'); if(!ref) return;
  var b=document.createElement('button'); b.id='btImp'; b.type='button'; b.title='Configurar as impressoras'; b.setAttribute('aria-label','Configurar as impressoras');
  b.style.cssText='flex:none;position:relative;font-size:14px;font-weight:800;padding:6px 10px;white-space:nowrap';
  b.innerHTML='🖨️<span class="sn-rot"> Impressoras</span><i id="btImpP" style="display:none;position:absolute;top:-3px;right:-3px;width:11px;height:11px;border-radius:50%;background:#F59E0B;border:2px solid #fff"></i>';
  b.onclick=impressoras;
  var s=document.createElement('style'); s.textContent='@media (max-width:760px){#btImp .sn-rot{display:none}}'; document.head.appendChild(s);
  ref.parentNode.insertBefore(b,ref);
}
function abreTela(){
  var w=window.open('http://127.0.0.1:'+PORTA+'/','lfImpressoras','width=640,height=900');
  if(w){ try{ w.focus(); }catch(e){} } else toast('O navegador bloqueou a janela das impressoras. Permita pop-ups deste site.');
  setTimeout(progVe,4000);
}
function impressoras(){
  if(SN.prog!==false){ abreTela(); return; }
  folha('Impressão desligada','<p style="font-size:15px;line-height:1.5">Não achei o programa de impressão ligado neste computador. <b>Feche o Atendimento e abra de novo pelo ícone do LiveFood Caixa</b> na área de trabalho. Se não resolver, reinicie o computador.</p><p style="font-size:14px;line-height:1.5;color:var(--mu2)">Se os pedidos e o fechamento <b>já saem na impressora normalmente</b>, o programa está funcionando: só este navegador não consegue vê-lo. Nesse caso pode esconder o aviso.</p>','<button class="bt" style="margin:0 0 8px" onclick="fecha();semNetImpressoras()">Tentar abrir mesmo assim</button><button class="bt s" style="margin:0 0 8px" onclick="semNetCalar()">Esconder este aviso neste computador</button><button class="bt s" style="margin:0" onclick="fecha()">Fechar</button>');
  progVe();
}
window.semNetImpressoras=abreTela;

/* ── fila guardada neste computador ── */
function chave(){ return 'at_sn_fila_'+CLI; }
function fila(){ try{ return JSON.parse(localStorage.getItem(chave())||'[]')||[]; }catch(e){ return []; } }
function grava(l){ try{ localStorage.setItem(chave(),JSON.stringify(l)); return true; }catch(e){ return false; } }
function muda(env,fn){ var l=fila(); for(var i=0;i<l.length;i++) if(l[i].env===env){ if(fn(l[i])===false) l.splice(i,1); break; } grava(l); pinta(); }
function numero(){ var d=new Date().toLocaleDateString('pt-BR'), x={}; try{ x=JSON.parse(localStorage.getItem('at_sn_num')||'{}')||{}; }catch(e){} if(x.d!==d) x={d:d,n:0}; x.n++; try{ localStorage.setItem('at_sn_num',JSON.stringify(x)); }catch(e){} return 'L'+x.n; }
function semRede(){ return navigator.onLine===false||SN.falhas>=2; }
/* (524) "Esconder este aviso": neste computador o pedido já sai pela fila do servidor (a impressora funciona), só o navegador não enxerga o programa daqui. Vale só neste aparelho. */
function calado(){ try{ return localStorage.getItem('at_sn_calar')==='1'; }catch(e){ return false; } }
window.semNetCalar=function(){ try{ localStorage.setItem('at_sn_calar','1'); }catch(e){} fecha(); toast('Aviso escondido neste computador'); pinta(); };

/* chamada com prazo: com o roteador ligado e a internet fora, o navegador pode esperar minutos */
function comPrazo(rota,corpo,ms){
  var c=window.AbortController?new AbortController():null, t=c&&setTimeout(function(){ c.abort(); },ms);
  return fetch(API+rota,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+TK},body:JSON.stringify(corpo),signal:c?c.signal:undefined})
    .then(function(r){ clearTimeout(t); return r.json().catch(function(){ return {ok:false,mensagem:'Erro de conexão.'}; }).then(function(d){ d._h=r.status; return d; }); })
    .catch(function(){ clearTimeout(t); return {ok:false,_h:0,mensagem:'Sem conexão. Tente de novo.'}; });
}
function caiu(r){ return r._h===0||r._h===502||r._h===503||r._h===504; }
function podeGuardar(corpo){
  return !!(D&&D.cfg&&D.cfg.semnet&&corpo&&corpo.env&&!corpo.nfc&&!corpo.tef&&corpo.pagar!=='cartao_cliente'&&!(typeof BFC!=='undefined'&&BFC));
}
function guarda(corpo){
  var total=0; try{ total=Math.round((cartTot()+srvVal(cartTot()))*100)/100; }catch(e){}
  var l=fila(), ja=l.filter(function(x){ return x.env===corpo.env; })[0];
  if(!ja){
    var quem=corpo.mesa?(/^SM/.test(corpo.mesa)?'Sem mesa':/^BAL/.test(corpo.mesa)?'Comanda '+corpo.mesa.slice(3):'Mesa '+corpo.mesa):(corpo.modo==='balcao'?'Balcão':'Sem mesa');
    if(corpo.joia) quem+=' · '+(COM.nome||('Cliente '+corpo.joia));
    ja={env:corpo.env,lab:numero(),t:Date.now(),corpo:corpo,quem:quem,total:total,itens:CART.map(function(i){ return i.qty+'x '+i.nome; }).join(', '),erro:''};
    l.push(ja); if(!grava(l)) return null;
  }
  return ja;
}
function resposta(item){
  SN.acabou=item.lab; SN.sem=!!item.corpo.semImp; setTimeout(function(){ SN.acabou=null; },700); setTimeout(pinta,50);
  return {ok:true,_h:200,semnet:1,num:item.lab,sub:0,total:item.total,servico:0,mesa:'',pago:item.corpo.pagar?1:0,semImp:item.corpo.semImp?1:undefined};
}

function envolve(){
  api0=api;
  api=function(rota,corpo){
    if(rota==='/painel/atend-pedido'&&podeGuardar(corpo)){
      var vai=navigator.onLine===false?Promise.resolve({ok:false,_h:0}):comPrazo(rota,corpo,12000);
      return vai.then(function(r){ ouve(r); if(!caiu(r)) return r; SN.falhas=Math.max(SN.falhas,2); var it=guarda(corpo); return it?resposta(it):r; });
    }
    return api0(rota,corpo).then(function(r){
      ouve(r);
      /* cliente que está na lista guardada: dá para lançar sem conferir a conta dele (o pedido entra quando a internet voltar) */
      var m=/^\/painel\/atend-socio\?joia=(.+)$/.exec(rota);
      if(m&&r._h===0&&CLIS){ var j=decodeURIComponent(m[1]), c=CLIS.filter(function(x){ return String(x[0])===j; })[0]; if(c) return {ok:true,_h:0,socio:{joia:j,nome:c[1],devendo:0,bloqueado:false}}; }
      return r;
    });
  };
  /* sem internet o cardápio guardado vale por 7 dias (o normal é 20 horas) */
  var dg0=dadosGuardados;
  dadosGuardados=function(){ var d=dg0(); if(d) return d; try{ var x=JSON.parse(localStorage.getItem(dadosChave())||'null'); if(x&&x.d&&x.d.ok&&Date.now()-x.t<7*86400000) return x.d; }catch(e){} return null; };
  var ia0=imprimeAuto;
  imprimeAuto=function(p){ if(!/^L\d+$/.test(String(p&&p.num))) return ia0(p); imprimeAqui(p); };
  var lp0=lpBaixa;
  lpBaixa=function(n){
    if(!/^L\d+$/.test(String(n))) return lp0(n);
    var its=[]; try{ CART.forEach(function(i){ var p=(D.prods||[]).filter(function(x){ return x.id===i.p; })[0]; if(p&&(p.barras||/^lp_/.test(p.id))) its.push({barras:p.barras||'',lp:/^lp_/.test(p.id)?p.id.slice(3):'',qtd:i.qty,nome:p.nome}); }); }catch(e){}
    if(its.length){ var l=fila(); l.forEach(function(x){ if(x.lab===n) x.lp=its; }); grava(l); }
  };
  /* venda do balcão sem cliente: sem internet não dá para fechar a conta agora */
  var ff0=fechaForm;
  fechaForm=function(i){ if(SN.acabou){ folha('Pedido '+SN.acabou+' guardado','<p style="font-size:15px;line-height:1.5">'+(SN.sem?'':'O pedido está saindo na impressora. ')+'Sem internet não dá para fechar a conta aqui: <b>receba do cliente</b> e feche em Comandas quando a internet voltar.</p>','<button class="bt" style="margin:0" onclick="fecha()">Entendi</button>'); return; } return ff0.apply(this,arguments); };
  if(window.LiveApp&&LiveApp.comemorar){
    var cm0=LiveApp.comemorar;
    LiveApp.comemorar=function(o){ if(SN.acabou&&o){ o={titulo:'Pedido '+SN.acabou+' guardado!',valor:o.valor,forma:o.forma,sub:SN.sem?'Sem internet: guardado, sem impressão':'Sem internet: saindo na impressora deste computador',ms:2600}; } return cm0.call(this,o); };
  }
}
function ouve(r){ if(!r) return; if(r._h===0) SN.falhas++; else if(r._h>0) SN.falhas=0; }

/* ── impressão pelo programa deste computador ── */
function progVe(){
  return fetch(LOCAL+'estado').then(function(r){ return r.json(); }).then(function(d){ SN.prog=d&&d.ok?d:false; window.lfImpProg=SN.prog; if(d&&d.ok){ window.lfCaixaPC=d.loja===CLI?Number(d.souCaixa)||0:0; try{ cxPinta(); }catch(e){} } pinta(); }).catch(function(){ SN.prog=false; window.lfImpProg=false; pinta(); });
}
function imprimeAqui(p,via){
  var l=fila(), it=l.filter(function(x){ return x.lab===p.num; })[0]; if(!it) return;
  if(!via) muda(it.env,function(x){ x.ped=p; });
  var q=Object.assign({},p); if(q.chamar&&!q.nomeNaObs){ q.obs=['NOME: '+q.chamar.toUpperCase(),q.obs].filter(Boolean).join(' | '); }
  if(window.destAplica) q=destAplica(q);   /* (ATEND-78) entrega ou retirada sai no papel mesmo sem internet */
  var f=filaSetor(q), sm=ehSMM(q.mesa)||(!q.mesa&&!q.joia);
  var corpo={cli:CLI,env:it.env+(via?'-v'+via:''),lab:q.num,fila:f.map(function(x){ return {setor:x[0],l:x[1],grupo:x[2]||undefined,copos:x[3]||undefined}; }),
    pedido:{mesa:ehSMM(q.mesa)?'':q.mesa,modo:sm?'balcao':q.modo,joia:q.joia,nome:q.nome,atend:q.atend,criado:q.criado,obs:['SEM INTERNET',via?'2a VIA':'',q.obs].filter(Boolean).join(' | '),empresa:D.empresa||'',total:it.total}};
  fetch(LOCAL+'imprimir',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(corpo)}).then(function(r){ return r.json(); }).then(function(d){
    if(!d||!d.ok) throw new Error((d&&d.mensagem)||'erro');
    if(!d.impresso) toast('A impressora não respondeu. O papel do pedido '+q.num+' sai quando ela voltar.');
    progVe();
  }).catch(function(e){
    toast(e&&e.message&&!/fetch/i.test(e.message)?e.message:'O programa de impressão está desligado: abrindo a impressão do navegador.');
    setTimeout(function(){ imprimeFila(q,f); },900);
  });
}

/* ── envio quando a internet volta ── */
function sinc(){
  if(SN.indo||!TK||!CLI||!D||!D.cfg||!D.cfg.semnet||navigator.onLine===false) return;
  var it=fila().filter(function(x){ return !x.erro; })[0]; if(!it) return;
  SN.indo=1; pinta();
  comPrazo('/painel/atend-pedido',Object.assign({},it.corpo,{off:{t:it.t,lab:it.lab}}),25000).then(function(r){
    SN.indo=0; ouve(r);
    if(r.ok){
      muda(it.env,function(){ return false; });
      if(it.lp) api0('/painel/atend-livepro-baixa',{itens:it.lp,ref:'pedido #'+r.num});
      toast('Pedido '+it.lab+' enviado: ficou #'+plab(r));
      try{ COMSIG=''; if(ABA==='com') carregaCom(); else comBusca(); }catch(e){}
      setTimeout(sinc,400); return;
    }
    if(r._h===401||r._h>=500||r._h===0||r._h===402||r._h===429){ pinta(); return; }   /* tenta de novo mais tarde */
    muda(it.env,function(x){ x.erro=r.mensagem||'O sistema recusou este pedido.'; });
    setTimeout(sinc,400);
  });
}

/* ── faixa no topo e lista dos guardados ── */
function pinta(){
  var app=$('app'); if(!app||!CLI) return;
  var b=$('snBar'), l=fila(), ruim=l.filter(function(x){ return x.erro; }).length, fora=semRede(), semProg=SN.prog===false?!calado():!!(SN.prog&&(SN.prog.loja!==CLI||!SN.prog.pronto));
  var t='', cor='';
  if(ruim){ t='⚠️ '+ruim+(ruim===1?' pedido guardado precisa':' pedidos guardados precisam')+' de atenção. Toque aqui.'; cor='#B91C1C'; }
  else if(fora){ t='📴 Sem internet · '+(l.length?l.length+(l.length===1?' pedido guardado':' pedidos guardados'):(D&&D.cfg&&D.cfg.semnet?'pode lançar pedidos: eles saem na impressora daqui':'aguardando a conexão')); cor='#9A3412'; }
  else if(l.length){ t='⬆️ Enviando '+l.length+(l.length===1?' pedido guardado':' pedidos guardados')+'…'; cor='#1D4ED8'; }
  else if(semProg&&!(window.impAvisoAtivo&&impAvisoAtivo())){ t='🖨️ '+(SN.prog&&SN.prog.loja!==CLI?'A impressão deste computador é de outra loja. Toque aqui.':SN.prog?'Falta escolher a impressora. Toque aqui.':'A impressão deste computador está desligada. Toque aqui.'); cor='#854D0E'; }
  var p=$('btImpP'); if(p) p.style.display=semProg?'block':'none';
  if(!t){ if(b) b.remove(); return; }
  if(!b){ b=document.createElement('button'); b.id='snBar'; b.type='button'; b.onclick=function(){ if(b.getAttribute('data-vai')==='imp') impressoras(); else lista(); }; b.style.cssText='display:block;width:100%;border:0;color:#fff;font:inherit;font-weight:800;font-size:14.5px;padding:11px 14px;text-align:center;cursor:pointer'; var topo=$('top'); topo.parentNode.insertBefore(b,topo.nextSibling); }
  if(b.textContent!==t) b.textContent=t; b.style.background=cor; b.setAttribute('data-vai',!ruim&&!fora&&!l.length?'imp':'lista');
}
function lista(){
  var l=fila(), h='';
  if(!l.length) h='<p style="font-size:15px;line-height:1.5">Nenhum pedido guardado. '+(semRede()?'Os pedidos lançados agora saem na impressora deste computador e são enviados quando a internet voltar.':'Tudo já foi enviado.')+'</p>';
  l.forEach(function(x){
    h+='<div style="border:1.5px solid '+(x.erro?'#B91C1C':'var(--b2)')+';border-radius:12px;padding:12px;margin-bottom:10px"><div style="display:flex;gap:8px;align-items:baseline"><b style="font-size:17px">'+esc(x.lab)+'</b><span style="flex:1;font-weight:700">'+esc(x.quem)+'</span><b>'+brl(x.total)+'</b></div>'
     +'<div style="font-size:13px;color:var(--mu2);margin-top:4px">'+hrBR(x.t)+' · '+esc(x.itens)+'</div>'
     +(x.erro?'<div style="font-size:13.5px;font-weight:800;color:#B91C1C;margin-top:6px">'+esc(x.erro)+'</div>':'')
     +'<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">'+(x.corpo&&x.corpo.semImp?'':'<button class="bt mini s" data-sn="imp" data-env="'+esc(x.env)+'">Imprimir de novo</button>')
     +(x.erro?'<button class="bt mini" data-sn="tenta" data-env="'+esc(x.env)+'">Tentar enviar</button><button class="bt mini r" data-sn="apaga" data-env="'+esc(x.env)+'">Apagar</button>':'')+'</div></div>';
  });
  folha('Pedidos guardados neste computador',h,'<button class="bt s" style="margin:0" onclick="fecha()">Fechar</button>');
}
document.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('[data-sn]'); if(!b) return;
  var env=b.getAttribute('data-env'), it=fila().filter(function(x){ return x.env===env; })[0]; if(!it){ lista(); return; }
  var o=b.getAttribute('data-sn');
  if(o==='imp'){ if(it.ped){ var v=(it.vias||0)+1; muda(env,function(x){ x.vias=v; }); imprimeAqui(it.ped,v); toast('Mandado para a impressora'); } }
  else if(o==='tenta'){ muda(env,function(x){ x.erro=''; }); lista(); sinc(); }
  else if(o==='apaga'){ if(confirm('Apagar o pedido '+it.lab+'? Ele NÃO vai para o sistema.')){ muda(env,function(){ return false; }); lista(); } }
});

/* ── deixa as páginas guardadas para a tela abrir sem internet ── */
function apoio(){
  if(!('serviceWorker' in navigator)||!window.caches) return;
  navigator.serviceWorker.register('/atend-sw.js',{scope:'/atendimento'}).then(function(){
    var u=[location.pathname,'/livefood-logo.png'];
    [].forEach.call(document.querySelectorAll('script[src],link[rel=stylesheet],link[rel=icon]'),function(e){ u.push(e.src||e.href); });
    return caches.open('lf-atend-1').then(function(c){ return Promise.all(u.map(function(x){ return fetch(x).then(function(r){ if(r.ok) return c.put(x,r); }).catch(function(){}); })); });
  }).catch(function(){});
}
})();
