/* (PAINEL) FATURAMENTO DO CLIENTE, na ficha em Clientes: período, Pendurado > Faturado > Pago, faturas e cobrança no Asaas da loja (Worker 403).
   Nada grava ao mexer nas datas: só nos botões de confirmar. */
(function(){
  var F={j:'',de:'',ate:'',sit:'',d:null,tok:0,abre:'',msg:''};
  var SIT={aberto:['Em aberto','#f59e0b'],pendurado:['Pendurado','#8b5cf6'],cobranca:['Faturado','#2563eb'],pago:['Pago','#16a34a']};
  function dois(n){ return ('0'+n).slice(-2); }
  function iso(d){ return d.getFullYear()+'-'+dois(d.getMonth()+1)+'-'+dois(d.getDate()); }
  function dia(ms){ return iso(new Date(ms)); }
  function br(s){ return s?s.split('-').reverse().join('/'):''; }
  function curto(ms){ return br(dia(ms)); }
  function maisDias(n){ var d=new Date(); d.setDate(d.getDate()+n); return iso(d); }
  function aqui(){ var c=el('cl-fat'); return c&&c.getAttribute('data-j')===F.j&&el('sh-cli').classList.contains('on')?c:null; }
  function atalhos(){ var h=new Date(), y=h.getFullYear(), m=h.getMonth(); return [['Tudo','',''],['Este mês',iso(new Date(y,m,1)),iso(h)],['Mês passado',iso(new Date(y,m-1,1)),iso(new Date(y,m,0))],['15 dias',maisDias(-14),iso(h)]]; }
  function periodoTxt(){ return F.de?(F.de===F.ate?br(F.de):br(F.de)+' a '+br(F.ate)):'tudo'; }

  window.cliFatPeriodo=function(j){ return String(j)===F.j&&F.de?[F.de,F.ate]:null; };

  window.cliFatPronto=function(d,j){
    j=String(j); var c=el('cl-fat'); if(!c) return false;
    campos(d);
    if(!d.resumo){ c.innerHTML='<div style="font-size:12.5px;color:#92400e;margin-bottom:8px">Publique o Worker 403 para faturar e cobrar por aqui.</div>'; return false; }
    if(F.j!==j){ F.j=j; F.de=F.ate=F.sit=F.abre=F.msg=''; }
    else if(F.de&&!d._per){ F.d=d; carrega(); return true; }   /* voltou para o mesmo cliente com período escolhido */
    F.d=d; pinta();
    if(!d._conf&&(d.faturas||[]).some(function(f){ return f.status==='aberto'&&f.tem; })) confere();
    return true;
  };
  function campos(d){
    var c=d.cliente||{}, a=el('cl-d'), b=el('cl-e');
    [[a,c.doc],[b,c.email]].forEach(function(x){ if(!x[0]) return; if(x[1]===undefined){ x[0].placeholder='Publique o Worker 403'; return; } if(x[0].disabled){ x[0].disabled=false; x[0].placeholder=''; x[0].value=x[1]||''; } });
  }
  function carrega(conf){
    var tk=++F.tok, j=F.j, l=el('cl-hist'); if(l) l.textContent='Carregando…';
    clApi('/painel/atend-cliente?joia='+encodeURIComponent(j)+(F.de?'&ini='+F.de+'&fim='+F.ate:'')).then(function(d){
      if(tk!==F.tok||j!==F.j||!aqui()) return;
      if(!d||!d.ok) throw new Error((d&&d.mensagem)||'erro');
      d._per=1; if(conf) d._conf=1; F.d=d; if(window.cliPdfPronto) cliPdfPronto(d); pinta();
    }).catch(function(e){ var x=el('cl-hist'); if(x&&tk===F.tok) x.textContent=e.message||'Não consegui carregar.'; });
  }
  /* pergunta ao Asaas se alguma fatura aberta já foi paga */
  function confere(){
    var j=F.j; clApi('/painel/atend-fatura-conferir',{joia:j}).then(function(r){ if(r&&r.ok&&r.mudou&&j===F.j&&aqui()){ if(r.pagas) F.msg=r.pagas===1?'Uma fatura foi paga pelo Asaas.':r.pagas+' faturas foram pagas pelo Asaas.'; carrega(1); if(window.clCarregar) clCarregar(); } }).catch(function(){});
  }
  function periodo(de,ate){
    if(de&&!ate) ate=iso(new Date()); if(ate&&!de) de='2020-01-01';
    if(de&&(de<'2020-01-01'||ate<'2020-01-01')) return;   /* ano ainda sendo digitado */
    if(ate<de){ var t=de; de=ate; ate=t; }
    if(de===F.de&&ate===F.ate) return; F.de=de; F.ate=ate; F.abre=F.msg=''; pinta(true); carrega();
  }

  function selo(t,cor){ return '<span style="font-size:11.5px;font-weight:800;color:#fff;background:'+cor+';border-radius:10px;padding:2px 9px;white-space:nowrap">'+t+'</span>'; }
  function bt(id,t,cls,extra){ return '<button type="button" class="btn '+(cls||'sec')+' sm" data-a="'+id+'"'+(extra||'')+'>'+t+'</button>'; }
  function pinta(so){
    var c=aqui()||el('cl-fat'), d=F.d; if(!c||!d) return;
    var r=d.resumo, h='';
    h+='<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">'+atalhos().map(function(a,i){ return bt('at',a[0],a[1]===F.de&&a[2]===F.ate?'pri':'sec',' data-i="'+i+'"'); }).join('')+'</div>';
    h+='<div style="display:flex;gap:8px;margin-bottom:10px"><div style="flex:1;min-width:0"><label style="font-size:12px;color:var(--muted)">De</label><input type="date" class="inp" id="cf-de" value="'+F.de+'" style="margin:0"></div><div style="flex:1;min-width:0"><label style="font-size:12px;color:var(--muted)">Até</label><input type="date" class="inp" id="cf-ate" value="'+F.ate+'" style="margin:0"></div></div>';
    h+='<div style="display:flex;gap:8px;margin-bottom:10px">'+[['pendurado','Pendurado',r.pendurado,'#8b5cf6'],['cobranca','Faturado',r.faturado,'#2563eb'],['pago','Pago',r.pago,'#16a34a']].map(function(x){
      var on=F.sit===x[0]; return '<button type="button" data-a="sit" data-s="'+x[0]+'" style="flex:1;min-width:0;text-align:left;cursor:pointer;font:inherit;color:inherit;background:'+(on?x[3]+'18':'transparent')+';border:'+(on?'2px':'1px')+' solid '+(on?x[3]:'var(--border)')+';border-radius:12px;padding:9px 8px;overflow:hidden"><div style="font-size:11.5px;font-weight:800;color:'+x[3]+'">'+x[1].toUpperCase()+'</div><div style="font-size:13px;font-size:min(16px,3.5vw);font-weight:900;white-space:nowrap">'+moeda(x[2].total)+'</div><div style="font-size:11.5px;color:var(--muted)">'+x[2].n+(x[2].n===1?' pedido':' pedidos')+'</div></button>'; }).join('')+'</div>';
    if(F.msg) h+='<div style="background:#e8f7ee;color:#15803d;border-radius:10px;padding:9px 12px;font-size:13px;font-weight:700;margin-bottom:10px">'+esc(F.msg)+'</div>';
    if(r.pendurado.n) h+=F.abre==='criar'?caixaCobrar(r.pendurado.total,r.pendurado.n+(r.pendurado.n===1?' pedido':' pedidos')+' ('+periodoTxt()+')',true):bt('criar','Faturar o pendurado · '+moeda(r.pendurado.total),'pri',' style="width:100%;margin:0 0 10px"');
    h+=faturas(d);
    c.innerHTML=h;
    var n=el('cl-nf-bt'); if(n) n.textContent=F.de?'🧾 Nota fiscal do período':'🧾 Nota fiscal';
    el('cf-de').onchange=function(){ periodo(this.value,el('cf-ate').value); }; el('cf-ate').onchange=function(){ periodo(el('cf-de').value,this.value); };
    [].forEach.call(c.querySelectorAll('[data-a]'),function(b){ b.onclick=function(){ acao(b); }; });
    var tp=el('cf-tipo'); if(tp) tp.onchange=function(){ el('cf-vcx').style.display=this.value?'block':'none'; };
    if(!so) lista();
  }
  function caixaCobrar(total,sub,criar){
    var d=F.d, cli=d.cliente, pode=d.asaas&&d.cobra, porque=!d.asaas?'Para cobrar por boleto ou Pix, ligue o Asaas da loja em Configurações › Formas de pagamento.':!d.cobra?'Só o dono ou o gerente geram cobrança.':!cli.doc?'Para cobrar pelo Asaas, preencha o CPF ou CNPJ na ficha (acima) e salve.':'';
    if(!cli.doc) pode=false;
    var h='<div style="border:2px solid #2563eb;border-radius:12px;padding:12px;margin-bottom:10px"><div style="font-weight:800">'+(criar?'Faturar ':'Cobrar ')+moeda(total)+'</div><div style="font-size:12.5px;color:var(--muted);margin-bottom:8px">'+sub+'</div>';
    if(pode){
      h+='<label style="font-size:12px;color:var(--muted)">Cobrança no Asaas</label><select class="inp" id="cf-tipo" style="margin-bottom:8px"><option value="BOLETO">Boleto (o cliente também pode pagar por Pix)</option><option value="PIX">Só Pix</option>'+(criar?'<option value="">Não cobrar agora, só faturar</option>':'')+'</select>'
        +'<div id="cf-vcx"><label style="font-size:12px;color:var(--muted)">Vencimento</label><input type="date" class="inp" id="cf-venc" min="'+iso(new Date())+'" value="'+maisDias(7)+'" style="margin-bottom:8px"><div style="font-size:12.5px;color:'+(cli.email?'var(--muted)':'#92400e')+';margin-bottom:8px">'+(cli.email?'O Asaas manda a cobrança por e-mail para <b>'+esc(cli.email)+'</b>.':'Cliente sem e-mail na ficha: a cobrança é criada, mas nada é enviado por e-mail.')+'</div></div>';
    } else h+='<div style="font-size:12.5px;color:#92400e;margin-bottom:8px">'+porque+(criar?' Dá para só faturar agora e cobrar depois.':'')+'</div>';
    h+='<div id="cf-erro" style="color:var(--red);font-size:12.5px;margin-bottom:6px"></div><div style="display:flex;gap:8px">'+bt('fecha','Voltar','sec',' style="flex:none"')+(pode||criar?bt(criar?'ok-criar':'ok-cobrar','Confirmar','pri',' id="cf-ok" style="flex:1"'):'')+'</div></div>';
    return h;
  }
  function faturas(d){
    var fs=(d.faturas||[]).filter(function(f){ if(!F.de) return true; return dia(f.fim)>=F.de&&dia(f.ini)<=F.ate; });
    if(!fs.length) return '';
    var h='<div style="font-weight:800;font-size:13px;margin:6px 0">Faturas</div>';
    fs.forEach(function(f){
      var pago=f.status==='pago', per=curto(f.ini)===curto(f.fim)?curto(f.ini):curto(f.ini)+' a '+curto(f.fim);
      h+='<div style="border:1px solid var(--border);border-radius:12px;padding:10px;margin-bottom:8px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b>'+moeda(f.total)+'</b>'+(pago?selo('Pago','#16a34a'):f.vencida?selo('Vencida','#ef4444'):selo('Faturado','#2563eb'))+'</div>'
        +'<div style="font-size:12.5px;color:var(--muted);margin:3px 0 7px">Consumo de '+per+' · '+f.n+(f.n===1?' pedido':' pedidos')+' · faturado em '+curto(f.criado)+(pago?' · pago em '+curto(f.pago_em):f.venc?' · '+(f.tipo==='PIX'?'Pix':'boleto')+' vence '+br(f.venc):' · sem cobrança no Asaas')+'</div>';
      var i=' data-id="'+esc(f.id)+'"', b='';
      if(!pago){
        if(f.tem&&f.link) b+=bt('abrir','Abrir cobrança','sec',i)+bt('copiar','Copiar link','sec',i)+bt('zap','WhatsApp','sec',i)+(d.cliente.email?bt('mail','E-mail','sec',i):'');
        else b+=bt('cobrar','Gerar boleto ou Pix','pri',i);
        b+=bt('pago','Marcar como pago','sec',i); if(d.cobra) b+=bt('cancelar','Cancelar fatura','sec',i);
      } else if(f.link) b+=bt('abrir','Ver cobrança','sec',i);
      h+='<div style="display:flex;gap:6px;flex-wrap:wrap">'+b+'</div>';
      if(F.abre==='cobrar:'+f.id) h+='<div style="margin-top:8px">'+caixaCobrar(f.total,'Fatura de '+per,false)+'</div>';
      if(F.abre==='pago:'+f.id) h+='<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center"><span style="font-size:12.5px">Recebido como:</span>'+bt('ok-pago','Pix','pri',i+' data-f="pix"')+bt('ok-pago','Cartão','pri',i+' data-f="cartao"')+bt('ok-pago','Dinheiro','pri',i+' data-f="dinheiro"')+bt('fecha','Voltar')+(f.tem?'<span style="font-size:12px;color:#92400e;width:100%">A cobrança do Asaas será apagada, para o cliente não pagar duas vezes.</span>':'')+'</div>';
      if(F.abre==='cancelar:'+f.id) h+='<div style="margin-top:8px;font-size:12.5px">Cancelar esta fatura? Os pedidos voltam para Pendurado'+(f.tem?' e a cobrança é apagada no Asaas':'')+'.<div style="display:flex;gap:8px;margin-top:6px">'+bt('ok-cancelar','Sim, cancelar','pri',i)+bt('fecha','Voltar')+'</div></div>';
      h+='</div>';
    });
    return h;
  }
  function lista(){
    var b=el('cl-hist'), d=F.d; if(!b||!d) return;
    var ps=(d.pedidos||[]).filter(function(p){ return !F.sit||p.situacao===F.sit; });
    if(!ps.length){ b.textContent=(F.sit||F.de)?'Nenhum pedido nesse filtro.':'Nenhum pedido ainda.'; return; }
    b.innerHTML=ps.map(function(p){ var s=SIT[p.situacao]||['—','#999'];
      var it=(p.l||[]).map(function(l){ return '<div>'+l.qty+'x '+esc(l.nome)+(l.tam?' ('+esc(l.tam)+')':'')+'</div>'; }).join('')+(p.servico>0?'<div style="color:var(--muted)">Serviço do garçom: '+moeda(p.servico)+'</div>':'');
      return '<div style="border:1px solid var(--border);border-radius:12px;padding:10px;margin-bottom:8px;color:var(--text,inherit)"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>#'+p.num+(p.sub?'-'+p.sub:'')+'</b><span style="font-size:12px;color:var(--muted)">'+new Date(p.criado).toLocaleDateString('pt-BR')+' '+msHora(p.criado)+(p.mesa?' · Mesa '+esc(p.mesa):'')+'</span>'+selo(s[0],s[1])+'</div><div style="font-size:13px;margin:6px 0">'+it+'</div><div style="font-weight:800">'+moeda(p.total)+'</div></div>'; }).join('')
      +((d.pedidos||[]).length>=300?'<div style="font-size:12px;color:#b45309">A lista traz os 300 pedidos mais recentes. Os totais acima contam todos do período.</div>':'');
  }
  function fatura(id){ return ((F.d&&F.d.faturas)||[]).filter(function(f){ return f.id===id; })[0]; }
  function mensagem(f){ return 'Olá! Segue a cobrança de '+moeda(f.total)+', referente ao consumo de '+(curto(f.ini)===curto(f.fim)?curto(f.ini):curto(f.ini)+' a '+curto(f.fim))+(f.venc?', com vencimento em '+br(f.venc):'')+': '+f.link; }
  function copia(t){ var velho=function(){ var a=document.createElement('textarea'); a.value=t; document.body.appendChild(a); a.select(); try{ document.execCommand('copy'); aviso('Link copiado'); }catch(e){ window.prompt('Copie o link:',t); } a.remove(); }; if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function(){ aviso('Link copiado'); },velho); else velho(); }
  function erro(t){ var e=el('cf-erro'); if(e) e.textContent=t; else aviso(esc(t)); }
  /* envia uma ação ao servidor, travando o botão; depois recarrega a ficha */
  function manda(b,rota,corpo,depois){
    var txt=b.textContent; b.disabled=true; b.textContent='Aguarde…'; var j=F.j;
    return clApi(rota,corpo).then(function(r){ if(!r||!r.ok) throw new Error((r&&r.mensagem)||'Não deu certo. Tente de novo.'); if(j===F.j) depois(r); })
      .catch(function(e){ b.disabled=false; b.textContent=txt; if(j===F.j) erro(e.message||'Sem resposta. Confira a internet.'); });
  }
  function fim(msg){ F.abre=''; F.msg=msg; carrega(); if(window.clCarregar) clCarregar(); }
  function cobra(id,tipo,venc,prefixo,b){
    clApi('/painel/atend-fatura-cobrar',{id:id,tipo:tipo,venc:venc}).then(function(r){
      if(!r||!r.ok) throw new Error((r&&r.mensagem)||'não gerou');
      fim(prefixo+'Cobrança criada no Asaas'+(r.email?' e enviada por e-mail para '+r.email:'')+'.');
    }).catch(function(e){ if(prefixo){ fim(''); aviso('Faturado, mas a cobrança não saiu: '+esc(e.message||'sem resposta')); } else { b.disabled=false; b.textContent='Confirmar'; erro(e.message||'Sem resposta do servidor. Confira no Asaas antes de tentar de novo.'); } });
  }
  function acao(b){
    var a=b.getAttribute('data-a'), id=b.getAttribute('data-id'), f=id&&fatura(id);
    if(a==='at'){ var x=atalhos()[Number(b.getAttribute('data-i'))]; periodo(x[1],x[2]); return; }
    if(a==='sit'){ var s=b.getAttribute('data-s'); F.sit=F.sit===s?'':s; pinta(); return; }
    if(a==='criar'){ F.abre='criar'; F.msg=''; pinta(); return; }
    if(a==='fecha'){ F.abre=''; pinta(); return; }
    if(a==='cobrar'||a==='pago'||a==='cancelar'){ F.abre=a+':'+id; F.msg=''; pinta(); return; }
    if(a==='abrir'&&f){ window.open(f.link,'_blank','noopener'); return; }
    if(a==='copiar'&&f){ copia(f.link); return; }
    if(a==='zap'&&f){ var fn=String((CL.lista.filter(function(x){ return String(x.joia)===F.j; })[0]||{}).fone||F.d.cliente.fone||'').replace(/\D/g,''); if(fn&&fn.length<=11) fn='55'+fn; window.open('https://wa.me/'+fn+'?text='+encodeURIComponent(mensagem(f)),'_blank','noopener'); return; }
    if(a==='mail'&&f){ location.href='mailto:'+encodeURIComponent(F.d.cliente.email)+'?subject='+encodeURIComponent('Cobrança '+moeda(f.total))+'&body='+encodeURIComponent(mensagem(f)); return; }
    var tipo=el('cf-tipo')?el('cf-tipo').value:'', venc=el('cf-venc')?el('cf-venc').value:'';
    if(a==='ok-criar'){
      manda(b,'/painel/atend-fatura-criar',{joia:F.j,ini:F.de,fim:F.ate},function(r){ b.disabled=true; b.textContent='Aguarde…'; if(tipo) cobra(r.id,tipo,venc,'Fatura de '+moeda(r.total)+' criada. ',b); else fim('Fatura de '+moeda(r.total)+' criada.'); });
      return;
    }
    if(a==='ok-cobrar'){ var i=F.abre.split(':')[1]; b.disabled=true; b.textContent='Aguarde…'; cobra(i,tipo,venc,'',b); return; }
    if(a==='ok-pago'){ manda(b,'/painel/atend-fech-pago',{id:id,forma:b.getAttribute('data-f')},function(r){ fim(r.mensagem||'Fatura marcada como paga.'); }); return; }
    if(a==='ok-cancelar'){ manda(b,'/painel/atend-fatura-cancelar',{id:id},function(){ fim('Fatura cancelada. Os pedidos voltaram para Pendurado.'); }); return; }
  }
})();
