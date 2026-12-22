/* (ATEND-171) AVISO DE IMPRESSÃO PARADA NO CAIXA
   Uma faixa grande no alto do Atendimento do caixa (dono, gerente e atendente) quando a impressão da loja parou, dizendo o motivo
   e o que fazer. O garçom não vê a faixa.
   De onde vem a informação:
   • do servidor (Worker 545): /painel/atend-comandas devolve imp {v: última consulta do programa de impressão, a: hora do servidor};
   • do programa deste computador, quando o Atendimento foi instalado nele (atend-semnet.js guarda a resposta de 127.0.0.1 em
     window.lfImpProg): sem internet, impressora que não responde, papéis esperando. O programa 21 diz também há quanto tempo.
   Sem o Worker 545 e fora do computador do balcão, nada aparece. */
(function(){
'use strict';
var S={imp:null,em:0,caso:'',desde:0,calado:0,mostrou:''};
var NOMES={cozinha:'da Cozinha',bar:'do Bar',caixa:'do Caixa',caixa2:'do Caixa 2',caixa3:'do Caixa 3',caixa4:'do Caixa 4',caixa5:'do Caixa 5',caixa6:'do Caixa 6',fiscal:'da Nota fiscal'};

window.impAvisoInicio=function(){
  if(S.feito) return; S.feito=true;
  /* ouve a resposta das comandas, que a tela já busca sozinha a cada 5 a 20 segundos */
  var a0=api;
  api=function(rota){ return a0.apply(this,arguments).then(function(r){ try{ if(r&&r.ok&&r.imp&&/^\/painel\/atend-comandas/.test(String(rota))){ S.imp=r.imp; S.em=Date.now(); pinta(); } }catch(e){} return r; }); };
  setInterval(pinta,3000);
};
window.impAvisoAtivo=function(){ return !!S.mostrou; };

function pc(){ try{ return localStorage.getItem('at_balcao_pc')==='1'&&!window.LiveFoodPOS; }catch(e){ return false; } }
function caixa(){ return !!(typeof D!=='undefined'&&D&&((typeof GEST!=='undefined'&&GEST)||D.perfil==='atendente')); }
function jaViu(){ try{ return localStorage.getItem('at_imp_viu')==='1'; }catch(e){ return false; } }
function ha(ms){ var m=Math.round(ms/60000); if(m<1) return 'agora há pouco'; if(m<90) return 'há '+m+' min'; var h=Math.floor(m/60); return 'há '+h+' h'+(m%60&&h<6?' '+(m%60)+' min':''); }

/* qual é a situação agora: '' (tudo certo ou não sei) ou o caso */
function situacao(){
  var ag=Date.now(), L=pc()?window.lfImpProg:undefined, meu=!!(L&&L.ok&&L.loja===CLI);
  if(meu){ try{ localStorage.setItem('at_imp_viu','1'); }catch(e){} }
  /* há quanto tempo o programa de impressão da loja não fala com o sistema (só vale com resposta recente do servidor) */
  var srv=null; if(S.imp&&ag-S.em<50000&&Number(S.imp.v)>0) srv=(Number(S.imp.a)-Number(S.imp.v))+(ag-S.em);
  var srvFora=srv!==null&&srv>75000&&srv<12*3600000;
  if(meu&&L.pronto){
    /* o programa 21 diz qual setor tem impressora própria: os que usam a impressora de outro setor não entram no nome */
    var conta=function(s){ return s.tem&&(s.propria===undefined?s.id!=='fiscal':s.propria); };
    var ruins=(L.setores||[]).filter(function(s){ return conta(s)&&s.falha; }), todos=(L.setores||[]).filter(conta);
    if(ruins.length) return {caso:'impressora',ruins:ruins,todas:ruins.length===todos.length,pend:L.pendentes||0,L:L};
    if(Number(L.souCaixa)>1) return srvFora?{caso:'outro',ms:srv,principal:1}:null;
    if(L.semNet){
      /* uma consulta que falhou sozinha não é queda: só avisa depois de 45 s (o programa 20 não diz há quanto tempo: conto daqui) */
      if(!S.snDesde) S.snDesde=ag;
      var foraMs=Number(L.foraMs)||(ag-S.snDesde);
      if(foraMs<45000) return null;
      if(srvFora) return {caso:'perdeu',ms:srv,L:L};                                  /* esta tela alcança o sistema, o programa não */
      if(navigator.onLine===false||srv===null) return {caso:'semnet',ms:foraMs,L:L};   /* esta tela também não alcança */
      return null;
    }
    S.snDesde=0;
    if(srvFora&&L.recusa) return {caso:'recusa',ms:srv,L:L};
    return null;
  }
  if(!srvFora) return null;
  if(pc()&&L===false&&jaViu()) return {caso:'desligado',ms:srv};
  return {caso:'outro',ms:srv};
}

function texto(s){
  var t='', sub='';
  if(s.caso==='impressora'){
    t='A IMPRESSORA '+(s.todas?'':s.ruins.map(function(x){ return (NOMES[x.id]||x.id).toUpperCase(); }).join(', ').replace(/, ([^,]+)$/,' E $1')+' ')+'NÃO ESTÁ RESPONDENDO';
    sub=(s.pend?s.pend+(s.pend===1?' papel esperando. ':' papéis esperando. '):'')+'Os pedidos saem sozinhos quando ela voltar.';
  } else if(s.caso==='semnet'){
    t='SEM INTERNET NESTE COMPUTADOR'+(s.ms>60000?' '+ha(s.ms).toUpperCase():'');
    sub='Os pedidos do celular, do cardápio e do totem não chegam à impressora até a internet voltar.';
  } else if(s.caso==='perdeu'){
    t='IMPRESSÃO PARADA '+ha(s.ms).toUpperCase();
    sub='O programa de impressão deste computador perdeu a conexão com o sistema.';
  } else if(s.caso==='recusa'){
    t='IMPRESSÃO PARADA '+ha(s.ms).toUpperCase();
    sub='O sistema não aceitou o programa de impressão deste computador.';
  } else if(s.caso==='desligado'){
    t='IMPRESSÃO DESLIGADA NESTE COMPUTADOR '+ha(s.ms).toUpperCase();
    sub='O programa de impressão não está ligado. Os pedidos não estão saindo no papel.';
  } else {
    t='IMPRESSÃO PARADA '+ha(s.ms).toUpperCase();
    sub='O computador '+(s.principal?'principal ':'')+'da impressora está desligado, sem internet ou com o programa de impressão fechado.';
  }
  return {t:t,sub:sub};
}

function pinta(){
  var app=$('app'), topo=$('top'); if(!app||!topo||typeof CLI==='undefined'||!CLI) return;
  var s=(caixa()||pc())?situacao():null, b=$('impAv'), ag=Date.now();
  if(s&&S.calado>ag) s=null;
  if(!s){
    if(b) b.remove();
    if(S.mostrou&&S.calado<=ag){ toast('🖨️ Impressão voltou'); try{ if($('impAvFolha')) fecha(); }catch(e){} }
    S.mostrou=''; S.atual=null; return;
  }
  S.atual=s; S.mostrou=s.caso;
  var x=texto(s);
  if(!b){
    var st=document.createElement('style'); st.textContent='#impAv{display:flex;align-items:center;gap:14px;width:100%;border:0;background:#B91C1C;color:#fff;font:inherit;text-align:left;padding:14px 16px;cursor:pointer;animation:impAvP 2.4s ease-in-out infinite}#impAv .ic{font-size:34px;line-height:1;flex:none}#impAv b{display:block;font-size:19px;font-weight:900;letter-spacing:.2px;line-height:1.2}#impAv span.sb{display:block;font-size:14.5px;font-weight:600;margin-top:3px;opacity:.95;line-height:1.3}#impAv .bt2{flex:none;background:#fff;color:#B91C1C;font-weight:900;font-size:15px;border-radius:10px;padding:10px 14px;white-space:nowrap}@keyframes impAvP{0%,100%{background:#B91C1C}50%{background:#DC2626}}@media (max-width:640px){#impAv{padding:11px 12px;gap:10px}#impAv .ic{font-size:26px}#impAv b{font-size:15.5px}#impAv span.sb{font-size:13px}#impAv .bt2{font-size:13px;padding:8px 10px}}@media (prefers-reduced-motion:reduce){#impAv{animation:none}}';
    document.head.appendChild(st);
    b=document.createElement('button'); b.id='impAv'; b.type='button'; b.setAttribute('role','alert'); b.onclick=oQueFazer;
    b.innerHTML='<span class="ic">🖨️</span><span style="flex:1;min-width:0"><b id="impAvT"></b><span class="sb" id="impAvS"></span></span><span class="bt2">O que fazer ›</span>';
    topo.parentNode.insertBefore(b,topo.nextSibling);
  }
  if($('impAvT').textContent!==x.t) $('impAvT').textContent=x.t;
  if($('impAvS').textContent!==x.sub) $('impAvS').textContent=x.sub;
}

/* ── orientação: o que fazer em cada caso ── */
function passos(l){ return '<ol id="impAvFolha" style="margin:0;padding-left:22px;font-size:16px;line-height:1.5">'+l.map(function(p){ return '<li style="margin-bottom:10px">'+p+'</li>'; }).join('')+'</ol>'; }
function nota(t){ return '<p style="font-size:14px;line-height:1.45;color:var(--mu2);margin:12px 0 0">'+t+'</p>'; }
var PERDIDOS='Os pedidos lançados enquanto a impressão estava parada podem não ter saído. Quando voltar, confira com a cozinha e reimprima pela comanda (botão <b>Imprimir</b>).';
function oQueFazer(){
  var s=S.atual; if(!s) return;
  var L=s.L, podeReiniciar=!!(L&&Number(L.versao)>=21&&L.vigiado), h='', bt='';
  var reinicia=podeReiniciar?'<button class="bt" style="margin:0 0 8px" onclick="impAvisoReiniciar(this)">Reiniciar a impressão agora</button>':'';
  var abre=pc()&&window.semNetImpressoras?'<button class="bt s" style="margin:0 0 8px" onclick="fecha();semNetImpressoras()">Abrir a tela das impressoras</button>':'';
  if(s.caso==='impressora'){
    var usb=s.ruins.some(function(x){ return x.tipo==='usb'||x.tipo==='com'; }), rede=s.ruins.some(function(x){ return x.tipo==='rede'; });
    h=passos(['Veja se a impressora está <b>ligada</b> (luz acesa), <b>com papel</b> e com a <b>tampa fechada</b>.',
      rede&&!usb?'Confira o <b>cabo de rede</b> ou o Wi-Fi da impressora.':usb&&!rede?'Confira se o <b>cabo USB</b> está firme na impressora e neste computador. Não mude o cabo para outra entrada USB do computador.':'Confira o <b>cabo</b> da impressora (USB ou rede).',
      'Desligue a impressora, espere 10 segundos e ligue de novo. O papel que estava esperando sai sozinho.',
      'Não voltou? Abra a tela das impressoras e toque em <b>Trocar</b> no setor que parou para escolher a impressora de novo.',
      'Por último, <b>reinicie o computador</b>.'])+nota('Os papéis ficam guardados e saem sozinhos quando a impressora voltar.');
    bt=abre+reinicia;
  } else if(s.caso==='semnet'){
    h=passos(['<b>Espere 1 minuto.</b> Na maioria das vezes a internet volta sozinha e a impressão continua.',
      'Veja se este computador abre outro site. Se não abre, o problema é a internet do local.',
      'Desligue o <b>roteador</b> da tomada, espere 30 segundos e ligue de novo.',
      'A internet funciona e o aviso continua? <b>Reinicie o computador.</b>'])
      +nota((typeof D!=='undefined'&&D&&D.cfg&&D.cfg.semnet?'Os pedidos lançados <b>neste computador</b> continuam saindo na impressora. ':'')+'Os pedidos do celular, do cardápio e do totem ficam guardados e saem quando a internet voltar (os de mais de 30 minutos precisam ser reimpressos pela comanda).');
    bt=reinicia;
  } else if(s.caso==='perdeu'||s.caso==='recusa'){
    h=passos(['<b>Espere 1 minuto.</b> O programa tenta de novo sozinho a cada poucos segundos.',
      podeReiniciar?'Toque em <b>Reiniciar a impressão agora</b>, aqui embaixo.':'Feche esta janela e abra de novo pelo ícone <b>LiveFood Caixa</b> na área de trabalho.',
      s.caso==='recusa'?'Continua? Chame o suporte: o sistema não aceitou este computador'+(L&&L.recusa?' ('+esc(String(L.recusa))+')':'')+'.':'Continua? <b>Reinicie o computador.</b>'])+nota(PERDIDOS);
    bt=reinicia;
  } else if(s.caso==='desligado'){
    h=passos(['<b>Feche esta janela</b> e abra de novo pelo ícone <b>LiveFood Caixa</b> na área de trabalho. Isso liga o programa de impressão de novo.',
      'Espere 1 minuto: este aviso some sozinho quando a impressão volta.',
      'Não voltou? <b>Reinicie o computador.</b>'])+nota(PERDIDOS);
    bt='';   /* o programa está desligado: a tela das impressoras não abriria */
  } else {
    h=passos(['Vá até o <b>computador '+(s.principal?'principal ':'')+'da impressora</b> e veja se ele está <b>ligado</b>.',
      'Veja se ele tem <b>internet</b> (abre outro site?). Sem internet: desligue o roteador por 30 segundos e ligue de novo.',
      'Nele, abra o ícone <b>LiveFood Caixa</b> (ou <b>LiveFood Impressora</b>) na área de trabalho. Isso liga o programa de impressão.',
      'Não voltou em 1 minuto? <b>Reinicie aquele computador.</b>'])+nota(PERDIDOS);
  }
  folha('🖨️ '+texto(s).t.charAt(0)+texto(s).t.slice(1).toLowerCase(),h,bt+'<button class="bt s" style="margin:0 0 8px" onclick="impAvisoCalar()">Esconder o aviso por 30 minutos</button><button class="bt s" style="margin:0" onclick="fecha()">Fechar</button>');
}
window.impAvisoCalar=function(){ S.calado=Date.now()+30*60000; S.mostrou=''; fecha(); pinta(); toast('Aviso escondido por 30 minutos'); };
window.impAvisoReiniciar=function(b){
  if(b){ if(b.disabled) return; b.disabled=true; b.textContent='Reiniciando…'; }
  var local=window.lfImpLocal||'http://127.0.0.1:17865/balcao/';
  fetch(local+'reiniciar',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(function(r){ return r.json(); }).then(function(d){
    if(!d||!d.ok) throw new Error((d&&d.mensagem)||'erro');
    fecha(); toast('Impressão reiniciando: aguarde 1 minuto');
  }).catch(function(e){ if(b){ b.disabled=false; b.textContent='Reiniciar a impressão agora'; } toast(e&&e.message&&!/fetch/i.test(e.message)?e.message:'Não consegui falar com o programa de impressão.'); });
};
})();
