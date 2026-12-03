/* (PAINEL) RELATÓRIO EM PDF DA CONTA DO CLIENTE, na ficha em Clientes: o que foi marcado na conta, por período, com os pedidos que a pessoa escolher.
   Usa os pedidos que a ficha já carrega (/painel/atend-cliente). Nada é gravado no sistema. */
(function(){
  var R={d:null,sit:'devendo',de:'',ate:'',fora:{}};
  var SIT={aberto:'Em aberto',pendurado:'Pendurado',cobranca:'Em cobrança',pago:'Pago'};
  function dois(n){ return ('0'+n).slice(-2); }
  function dia(ms){ var d=new Date(ms); return d.getFullYear()+'-'+dois(d.getMonth()+1)+'-'+dois(d.getDate()); }
  function br(s){ return s?s.split('-').reverse().join('/'):''; }
  function chave(p){ return p.num+'-'+(p.sub||0)+'-'+p.criado; }
  function lab(p){ return '#'+p.num+(p.sub?'-'+p.sub:''); }
  function cent(v){ return Math.round((Number(v)||0)*100); }
  function item(l){ var x=[]; if(l.tam) x.push(l.tam); if(l.sab&&l.sab.length) x.push(l.sab.join(' / ')); if(l.borda) x.push(l.borda); if(l.adds&&l.adds.length) x.push('+ '+l.adds.join(', ')); return l.nome+(x.length?' ('+x.join(' · ')+')':''); }
  function doFiltro(){
    return ((R.d&&R.d.pedidos)||[]).filter(function(p){
      if(R.sit==='devendo'&&p.situacao==='pago') return false;
      if(R.sit==='pago'&&p.situacao!=='pago') return false;
      var d=dia(p.criado); return (!R.de||d>=R.de)&&(!R.ate||d<=R.ate);
    }).sort(function(a,b){ return a.criado-b.criado; });
  }
  function escolhidos(){ return doFiltro().filter(function(p){ return !R.fora[chave(p)]; }); }
  function soma(ps){
    var t=0,s=0,m={},ordem=[];
    ps.forEach(function(p){ t+=cent(p.total); s+=cent(p.servico);
      (p.l||[]).forEach(function(l){ var q=Number(l.qty)||1, k=item(l)+'|'+cent(l.unit); if(!m[k]){ m[k]={nome:item(l),unit:cent(l.unit),qty:0}; ordem.push(m[k]); } m[k].qty+=q; });
    });
    ordem.sort(function(a,b){ return a.nome.localeCompare(b.nome,'pt-BR'); });
    return {total:t/100,servico:s/100,itens:ordem};
  }
  function periodo(ps){
    if(R.de||R.ate) return (R.de?br(R.de):'o começo')+' a '+(R.ate?br(R.ate):'hoje');
    if(!ps.length) return ''; var a=br(dia(ps[0].criado)), b=br(dia(ps[ps.length-1].criado)); return a===b?a:a+' a '+b;
  }
  function titulo(){ return R.sit==='pago'?'Pedidos pagos':R.sit==='tudo'?'Extrato de pedidos':'Conta em aberto'; }

  function montar(){
    var cx=el('cl-pdf'); if(!cx) return;
    if(!R.d||!(R.d.pedidos||[]).length){ cx.innerHTML=''; return; }
    cx.innerHTML='<button type="button" class="btn sec wide" id="cp-abre" style="margin-bottom:10px">📄 Relatório em PDF</button><div id="cp-cx" style="display:none;border:1.5px solid var(--border);border-radius:12px;padding:12px;margin-bottom:12px;color:var(--text,inherit)">'
      +'<label style="font-size:12px;color:var(--muted)">O que entra no relatório</label><select class="inp" id="cp-sit" style="margin-bottom:8px"><option value="devendo">O que o cliente está devendo</option><option value="pago">Só o que já foi pago</option><option value="tudo">Tudo (devendo e pago)</option></select>'
      +'<div style="display:flex;gap:8px;margin-bottom:8px"><div style="flex:1"><label style="font-size:12px;color:var(--muted)">De (opcional)</label><input type="date" class="inp" id="cp-de"></div><div style="flex:1"><label style="font-size:12px;color:var(--muted)">Até (opcional)</label><input type="date" class="inp" id="cp-ate"></div></div>'
      +'<div id="cp-lista"></div><div id="cp-res" style="font-weight:800;font-size:15px;margin:10px 0 8px"></div><button type="button" class="btn pri wide" id="cp-bt">Baixar PDF</button></div>';
    el('cp-abre').onclick=function(){ var c=el('cp-cx'), ab=c.style.display==='none'; c.style.display=ab?'block':'none'; };
    var muda=function(){ R.sit=el('cp-sit').value; R.de=el('cp-de').value; R.ate=el('cp-ate').value; lista(); };
    el('cp-sit').onchange=muda; el('cp-de').onchange=muda; el('cp-ate').onchange=muda;
    el('cp-bt').onclick=baixar; lista();
  }
  function lista(){
    var b=el('cp-lista'); if(!b) return; var ps=doFiltro();
    var h=ps.length?'<div style="font-size:12px;color:var(--muted);margin-bottom:4px">Desmarque o que não deve sair no PDF</div><div style="max-height:190px;overflow:auto;border:1px solid var(--border);border-radius:10px">':'<div style="font-size:13px;color:var(--muted)">Nenhum pedido nesse filtro.</div>';
    ps.forEach(function(p){
      h+='<label style="display:flex;gap:9px;align-items:center;padding:8px 10px;border-bottom:1px solid var(--border);font-size:13px;cursor:pointer"><input type="checkbox" data-k="'+esc(chave(p))+'"'+(R.fora[chave(p)]?'':' checked')+'><b>'+lab(p)+'</b><span style="color:var(--muted)">'+br(dia(p.criado))+'</span><span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc((p.l||[]).map(function(l){ return l.qty+'x '+l.nome; }).join(', '))+'</span><b>'+moeda(p.total)+'</b></label>';
    });
    if(ps.length) h+='</div>';
    if((R.d.pedidos||[]).length>=300) h+='<div style="font-size:12px;color:#b45309;margin-top:6px">A ficha traz os 300 pedidos mais recentes. Pedidos mais antigos não entram.</div>';
    b.innerHTML=h;
    [].forEach.call(b.querySelectorAll('input[data-k]'),function(i){ i.onchange=function(){ if(i.checked) delete R.fora[i.getAttribute('data-k')]; else R.fora[i.getAttribute('data-k')]=1; resumo(); }; });
    resumo();
  }
  function resumo(){
    var ps=escolhidos(), s=soma(ps);
    el('cp-res').textContent=ps.length+(ps.length===1?' pedido':' pedidos')+' · '+moeda(s.total);
    el('cp-bt').disabled=!ps.length;
  }

  function script(src){ return new Promise(function(ok,ruim){ var s=document.createElement('script'); s.src=src; s.onload=ok; s.onerror=function(){ s.remove(); ruim(new Error('sem internet')); }; document.head.appendChild(s); }); }
  function jspdf(){ if(window.jspdf&&window.jspdf.jsPDF&&window.jspdf.jsPDF.API&&window.jspdf.jsPDF.API.autoTable) return Promise.resolve(); return script('https://unpkg.com/jspdf@2.5.1/dist/jspdf.umd.min.js').then(function(){ return script('https://unpkg.com/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js'); }); }
  function tx(t){ return String(t==null?'':t).replace(/[^\x20-\x7E -ÿ]/g,'').replace(/\s+/g,' ').trim(); }   /* a fonte do PDF não tem emoji */
  function rs(v){ return tx(moeda(v)); }

  function gerar(){
    var ps=escolhidos(), s=soma(ps), c=R.d.cliente||{}, doc=new window.jspdf.jsPDF({unit:'mm',format:'a4'});
    var loja=(window.DD_USER&&DD_USER.cliente_nome)||'', cor=[225,100,45];
    var y=18, linha=function(t,tam,neg,cinza,passo){ doc.setFont('helvetica',neg?'bold':'normal'); doc.setFontSize(tam); doc.setTextColor(cinza?90:0); var l=doc.splitTextToSize(tx(t),182); doc.text(l,14,y); y+=passo+(l.length-1)*(tam*0.42); };
    if(loja) linha(loja,17,true,false,8);
    linha(titulo(),12,true,false,8);
    linha('Cliente '+c.joia+' · '+(c.nome||''),11,true,false,6);
    if(c.fone) linha('Celular: '+(typeof clFone==='function'?clFone(c.fone):c.fone),9.5,false,true,5);
    if(c.obs) linha(c.obs,9.5,false,true,5);
    linha('Período: '+periodo(ps)+'     Gerado em '+new Date().toLocaleString('pt-BR'),9.5,false,true,6);
    linha((R.sit==='pago'?'Total pago: ':R.sit==='tudo'?'Total dos pedidos: ':'Total a pagar: ')+moeda(s.total),14,true,false,4);
    var base={theme:'striped',headStyles:{fillColor:cor},footStyles:{fillColor:[241,241,244],textColor:20,fontStyle:'bold'},styles:{fontSize:9,cellPadding:1.8,valign:'top'},margin:{left:14,right:14,bottom:16},showFoot:'lastPage'};
    var tab=function(o){ var k,t={}; for(k in base) t[k]=base[k]; for(k in o) t[k]=o[k]; if(t.startY==null) t.startY=doc.lastAutoTable.finalY+7; doc.autoTable(t); };
    var corpo=s.itens.map(function(i){ return [tx(i.nome),String(i.qty),rs(i.unit/100),rs(i.unit*i.qty/100)]; });
    if(s.servico>0) corpo.push(['Taxa de serviço','','',rs(s.servico)]);
    var dif=Math.round(s.total*100-s.itens.reduce(function(a,i){ return a+i.unit*i.qty; },0)-s.servico*100)/100;
    if(dif) corpo.push([dif<0?'Descontos':'Entrega e outros valores','','',rs(dif)]);
    tab({startY:y+1,head:[['Resumo por produto','Quantidade','Valor unitário','Valor']],body:corpo,foot:[['Total',String(s.itens.reduce(function(a,i){ return a+i.qty; },0)),'',rs(s.total)]],columnStyles:{1:{halign:'center',cellWidth:25},2:{halign:'right',cellWidth:30},3:{halign:'right',cellWidth:30}}});
    tab({head:[['Data','Pedido','Itens','Situação','Valor']],body:ps.map(function(p){ var d=new Date(p.criado);
        return [br(dia(p.criado))+'\n'+dois(d.getHours())+':'+dois(d.getMinutes()),lab(p)+(p.mesa?'\nMesa '+tx(p.mesa):''),(p.l||[]).map(function(l){ return tx(l.qty+'x '+item(l)+(l.unit?' · '+moeda(l.unit):'')+(l.obs?' · Obs.: '+l.obs:'')); }).join('\n')+(p.servico>0?'\n'+tx('Taxa de serviço: '+moeda(p.servico)):'')+(p.obs?'\n'+tx('Obs.: '+p.obs):''),SIT[p.situacao]||'',rs(p.total)]; }),
      foot:[['','','Total','',rs(s.total)]],columnStyles:{0:{cellWidth:22},1:{cellWidth:18,fontStyle:'bold'},3:{cellWidth:24},4:{cellWidth:26,halign:'right'}}});
    var fim=doc.lastAutoTable.finalY+22; if(fim>275){ doc.addPage(); fim=35; }
    doc.setDrawColor(120); doc.line(14,fim,110,fim); doc.line(130,fim,196,fim); doc.setFont('helvetica','normal'); doc.setFontSize(9); doc.setTextColor(90);
    doc.text('Assinatura do cliente',14,fim+5); doc.text('Data',130,fim+5);
    var n=doc.getNumberOfPages(); for(var i=1;i<=n;i++){ doc.setPage(i); doc.setFontSize(8); doc.setTextColor(130); doc.text(tx('Cliente '+c.joia+' · Página '+i+' de '+n),196,290,{align:'right'}); }
    var nome='cliente-'+String(c.joia).replace(/[^A-Za-z0-9]/g,'')+'-'+dia(Date.now())+'.pdf';
    return {doc:doc,nome:nome};
  }
  function baixar(){
    if(!escolhidos().length) return; var b=el('cp-bt'); b.disabled=true; b.textContent='Gerando PDF…';
    var volta=function(){ var x=el('cp-bt'); if(x){ x.disabled=false; x.textContent='Baixar PDF'; } };
    jspdf().then(function(){
      var g=gerar(), f=null; volta(); try{ f=new File([g.doc.output('blob')],g.nome,{type:'application/pdf'}); }catch(e){}
      var toque=window.matchMedia&&window.matchMedia('(pointer:coarse)').matches;   /* no celular abre o compartilhar (salvar ou mandar no WhatsApp); no computador baixa direto */
      if(toque&&f&&navigator.canShare&&navigator.canShare({files:[f]})){ navigator.share({files:[f],title:titulo()}).catch(function(){}); return; }
      g.doc.save(g.nome); aviso('PDF baixado: '+g.nome);
    }).catch(function(){ volta(); aviso('Não consegui gerar o PDF. Confira a internet e tente de novo.'); });
  }
  window.cliPdfPronto=function(d){ R={d:d,sit:'devendo',de:'',ate:'',fora:{}}; montar(); };
})();
