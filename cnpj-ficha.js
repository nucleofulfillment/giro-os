/* (416) Cliente empresa: preencher a ficha pelo cartão CNPJ (PDF da Receita, lido no próprio navegador) ou pela busca do CNPJ.
   Só preenche a tela: nada grava até o botão de salvar o cliente. Usa do painel: el, esc, clApi, carregarPdfJs. */
(function(){
  var E={d:null,vez:0};
  var ROT={'NOME EMPRESARIAL':'razao','LOGRADOURO':'log','NUMERO':'num','COMPLEMENTO':'comp','CEP':'cep','BAIRRO/DISTRITO':'bairro','MUNICIPIO':'cidade','UF':'uf','ENDERECO ELETRONICO':'email','TELEFONE':'fone','SITUACAO CADASTRAL':'situacao'};
  var OUTROS=/^(TITULO DO ESTAB|PORTE$|CODIGO E DESCRICAO|NUMERO DE INSCRICAO|DATA DE ABERTURA|DATA DA SITUACAO|MOTIVO DE SITUACAO|ENTE FEDERATIVO|SITUACAO ESPECIAL|DATA DA SITUACAO ESPECIAL|COMPROVANTE DE INSCRICAO|CADASTRO NACIONAL|REPUBLICA FEDERATIVA)/;
  function norm(s){ return String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase().replace(/\s+/g,' ').trim(); }
  function chave(t){ var n=norm(t); if(ROT[n]) return ROT[n]; if(n.indexOf('TITULO DO ESTAB')===0) return 'fantasia'; return OUTROS.test(n)?'-':''; }
  /* itens = [{s,x,y,w}] de todas as páginas. O cartão tem o rótulo em cima e o valor logo abaixo, na mesma coluna. */
  function lerItens(itens){
    var linhas=[];
    itens.filter(function(i){ return String(i.s).trim(); }).sort(function(a,b){ return b.y-a.y||a.x-b.x; }).forEach(function(i){
      var l=linhas[linhas.length-1]; if(!l||Math.abs(l.y-i.y)>3){ l={y:i.y,it:[]}; linhas.push(l); } l.it.push(i);
    });
    linhas.forEach(function(l){
      var c=[]; l.it.sort(function(a,b){ return a.x-b.x; }).forEach(function(i){
        var u=c[c.length-1], folga=u?i.x-(u.x+u.w):99;
        if(u&&folga<5){ u.s+=(folga>0.8&&!/\s$/.test(u.s)?' ':'')+i.s; u.w=i.x+i.w-u.x; } else c.push({s:i.s,x:i.x,w:i.w});
      });
      c.forEach(function(x){ x.s=x.s.replace(/\s+/g,' ').trim(); x.k=chave(x.s); }); l.c=c;
    });
    var r={};
    linhas.forEach(function(l,n){
      l.c.forEach(function(rot,j){
        if(!rot.k||rot.k==='-'||r[rot.k]!==undefined) return;
        var fim=l.c[j+1]?l.c[j+1].x:1e9, val=[], ult=0, m;
        for(m=n+1;m<linhas.length&&m<=n+3;m++){
          var x=linhas[m]; if(l.y-x.y>34) break;
          var dentro=x.c.filter(function(k){ return k.x>=rot.x-8&&k.x<fim-8; });
          if(dentro.some(function(k){ return k.k; })) break;
          if(!dentro.length) continue;
          if(val.length&&(ult-x.y>14||x.c.some(function(k){ return k.k; }))) break;   /* nome comprido continua na linha de baixo */
          val.push(dentro.map(function(k){ return k.s; }).join(' ')); ult=x.y; if(val.length>1) break;
        }
        var v=val.join(' ').trim(); r[rot.k]=/^[*\s]*$/.test(v)?'':v;
      });
    });
    var tudo=linhas.map(function(l){ return l.c.map(function(k){ return k.s; }).join(' '); }).join('\n');
    var m=tudo.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/); r.doc=m?m[0].replace(/\D/g,''):'';
    return r;
  }
  function aviso0(t){ var e=new Error(t); e.nosso=1; return e; }   /* erro com texto pronto para a tela */
  function lerPdf(arq){
    return Promise.all([carregarPdfJs(),arq.arrayBuffer()]).then(function(x){ return x[0].getDocument({data:new Uint8Array(x[1])}).promise; }).then(function(doc){
      var pg=[], n; for(n=1;n<=Math.min(doc.numPages,2);n++) pg.push((function(n){ return doc.getPage(n).then(function(p){ return p.getTextContent(); }).then(function(t){ return t.items.map(function(i){ return {s:i.str,x:i.transform[4],y:i.transform[5]-(n-1)*10000,w:i.width}; }); }); })(n));
      return Promise.all(pg);
    }).then(function(l){
      var itens=[].concat.apply([],l); if(!itens.some(function(i){ return String(i.s).trim(); })) throw aviso0('Esse PDF é uma imagem, sem texto. Baixe o cartão no site da Receita ou busque pelo CNPJ.');
      var r=lerItens(itens); if(!r.doc||!r.razao) throw aviso0('Não reconheci um cartão CNPJ nesse PDF.'); return r;
    });
  }
  function tipoRua(l){
    var m=String(l||'').match(/^(RUA|R|AVENIDA|AV|RODOVIA|ROD|ESTRADA|EST|TRAVESSA|TV|ALAMEDA|AL|PRACA|PRAÇA|PC|PÇA)\.?\s+(.+)$/i); if(!m) return ['Rua',String(l||'')];
    var t=norm(m[1]); return [/^R(UA)?$/.test(t)?'Rua':/^AV/.test(t)?'Avenida':/^ROD/.test(t)?'Rodovia':/^EST/.test(t)?'Estrada':/^(TV|TRAV)/.test(t)?'Travessa':/^AL/.test(t)?'Alameda':'Praça',m[2]];
  }
  function msg(t,bom){ var m=el('clc-m'); if(m){ m.style.color=bom?'#15803d':'#b91c1c'; m.textContent=t||''; } }
  function docFmt(d){ return String(d).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,'$1.$2.$3/$4-$5'); }
  function foneDe(t){ var d=String(t||'').split(/[\/;,]/)[0].replace(/\D/g,'').replace(/^0+/,''); return d.length===10||d.length===11?d:''; }
  /* põe na ficha só o que está vazio; o que já foi digitado fica */
  function poe(id,v,ficou,rot){ var c=el(id); if(!c||c.disabled||!v) return; v=String(v).slice(0,c.maxLength>0?c.maxLength:200); if(!c.value.trim()) c.value=v; else if(rot&&norm(c.value)!==norm(v)) ficou.push(rot); }
  function preenche(r){
    var ficou=[], doc=el('cl-d');
    if(doc&&!doc.disabled){ var at=doc.value.replace(/\D/g,''); if(at&&at!==r.doc&&!window.confirm('Este cliente está com o documento '+at+'.\n\nTrocar pelo CNPJ '+docFmt(r.doc)+'?')) return; doc.value=r.doc; }
    var email=String(r.email||'').toLowerCase().trim(); if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) email='';
    poe('cl-n',r.razao,ficou,'nome'); poe('cl-f',foneDe(r.fone),ficou,'celular'); poe('cl-e',email,ficou,'e-mail'); poe('cl-o',r.fantasia?'Fantasia: '+r.fantasia:'',ficou);
    var temEnd=['cl-rua','cl-num','cl-comp','cl-bai'].some(function(i){ return el(i)&&el(i).value.trim(); });
    if(!temEnd){ poe('cl-rua',r.log,ficou); poe('cl-num',r.num,ficou); poe('cl-comp',r.comp,ficou); poe('cl-bai',r.bairro,ficou); } else if(r.log) ficou.push('endereço de entrega');
    /* diz por que o contato ficou vazio: o cadastro na Receita pode vir sem e-mail ou com telefone antigo, faltando número */
    var falta=[]; if(!email) falta.push(r.email?'o e-mail do cadastro ('+r.email+') não é válido':'o cadastro não traz e-mail');
    if(!foneDe(r.fone)) falta.push(String(r.fone||'').replace(/\D/g,'')?'o telefone do cadastro ('+String(r.fone).trim()+') está incompleto':'o cadastro não traz telefone');
    var t=tipoRua(r.log);
    E.d={doc:r.doc,razao:String(r.razao||'').slice(0,60),email:email,fone:foneDe(r.fone),cep:String(r.cep||'').replace(/\D/g,''),tlog:t[0],log:t[1],num:r.num||'S/N',comp:r.comp||'',bairro:r.bairro||'',cidade:r.cidade||'',uf:String(r.uf||'').toUpperCase(),ibge:String(r.ibge||''),indIE:'',ie:''};
    pintaNf(r);
    msg('Ficha preenchida. Confira e salve o cliente.'+(ficou.length?' Mantive o que já estava em: '+ficou.join(', ')+'.':'')+(falta.length?' Atenção: '+falta.join(' e ')+'; peça ao cliente.':''),1);
    completa(E.d);
  }
  /* código da cidade pelo CEP e, se a empresa já recebeu NF-e, a inscrição estadual guardada */
  function completa(d){
    var vez=E.vez;
    if(d.cep.length===8&&!d.ibge) clApi('/painel/nfce/cep?cep='+d.cep).then(function(x){ if(vez!==E.vez||E.d!==d) return; if(x&&x.ok){ d.ibge=x.ibge; d.cidade=x.cidade||d.cidade; d.uf=x.uf||d.uf; } aviso2(); }).catch(function(){ if(E.d===d) aviso2(); });
    else aviso2();
    clApi('/painel/nfce/destinatario?doc='+d.doc).then(function(x){ if(vez!==E.vez||E.d!==d||!x||!x.ok||!x.salvo) return; var s=el('clc-ind'), i=el('clc-ie'); if(s&&!s.value){ s.value=String(x.dados.indIE); d.indIE=s.value; } if(i&&!i.value){ i.value=x.dados.ie||''; d.ie=i.value; } }).catch(function(){});
  }
  function aviso2(){ var a=el('clc-cid'); if(a&&E.d) a.textContent=E.d.ibge?'':'Não confirmei a cidade pelo CEP: esses dados serão pedidos de novo na hora da NF-e.'; }
  function pintaNf(r){
    var b=el('clc-nf'); if(!b) return; var d=E.d, lb='font-size:12px;color:var(--muted)', sit=norm(r.situacao);
    b.innerHTML='<div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--border);font-size:12.5px;line-height:1.45">'
      +(sit&&sit!=='ATIVA'?'<div style="color:#b91c1c;font-weight:800;margin-bottom:6px">Atenção: situação cadastral '+esc(r.situacao)+'.</div>':'')
      +'<b>Dados para a NF-e</b><br>'+esc(d.razao)+'<br>CNPJ '+esc(docFmt(d.doc))+'<br>'+esc([r.log,d.num,d.comp,d.bairro].filter(Boolean).join(', '))+'<br>'+esc([d.cidade,d.uf].filter(Boolean).join('/'))+(d.cep?' · CEP '+esc(d.cep):'')
      +'<div id="clc-cid" style="color:#b45309;font-weight:700"></div>'
      +'<label style="'+lb+';display:block;margin-top:8px">Inscrição estadual (o cartão CNPJ não traz: confirme com o cliente)</label>'
      +'<select class="inp" id="clc-ind" style="margin-bottom:8px"><option value="">Informar na hora da nota</option><option value="9">Não é contribuinte</option><option value="1">Contribuinte (tem inscrição)</option><option value="2">Isento de inscrição</option></select>'
      +'<input class="inp" id="clc-ie" inputmode="numeric" maxlength="14" placeholder="Número da inscrição estadual (se for contribuinte)" style="margin:0"></div>';
  }
  window.clCnpjHtml=function(s){
    E.d=null; E.vez++; var d=String(s.doc||'').replace(/\D/g,'');
    return '<div style="border:1px solid var(--border);border-radius:12px;padding:12px;margin-bottom:12px"><div style="font-weight:800;font-size:13.5px;margin-bottom:8px">🏢 Cliente empresa: preencher pelo CNPJ</div>'
      +'<label class="btn sec sm" style="display:inline-block;cursor:pointer;margin-bottom:8px">📄 Enviar cartão CNPJ (PDF)<input type="file" id="clc-arq" accept="application/pdf,.pdf" style="display:none" onchange="clCnpjArquivo(this)"></label>'
      +'<div style="display:flex;gap:8px"><input class="inp" id="clc-doc" inputmode="numeric" maxlength="20" placeholder="ou digite o CNPJ" value="'+(d.length===14?d:'')+'" style="margin:0;flex:1;min-width:0"><button class="btn sec sm" type="button" id="clc-bt" onclick="clCnpjBuscar()">Buscar</button></div>'
      +'<div id="clc-m" style="font-size:12.5px;font-weight:700;margin-top:6px;line-height:1.4"></div><div id="clc-nf"></div></div>';
  };
  window.clCnpjArquivo=function(inp){
    var a=inp.files&&inp.files[0]; inp.value=''; if(!a) return; if(a.size>5000000){ msg('Arquivo grande demais para um cartão CNPJ.'); return; }
    var vez=E.vez; msg('Lendo o PDF…',1);
    lerPdf(a).then(function(r){ if(vez!==E.vez||!el('clc-m')) return; var c=el('clc-doc'); if(c) c.value=r.doc; preenche(r); })
      .catch(function(e){ if(vez===E.vez) msg(e&&e.nosso?e.message:'Não consegui ler o PDF. Confira a internet e tente de novo.'); });
  };
  window.clCnpjBuscar=function(){
    var d=el('clc-doc').value.replace(/\D/g,''), b=el('clc-bt'), vez=E.vez; if(d.length!==14){ msg('O CNPJ tem 14 números.'); return; }
    b.disabled=true; msg('Consultando…',1);
    clApi('/painel/nfce/cnpj?cnpj='+d).then(function(x){ if(vez!==E.vez||!el('clc-m')) return; b.disabled=false; if(!x||!x.ok){ msg(x&&x.erro==='rota_desconhecida'?'Publique o Worker 416 para usar a busca. O envio do PDF já funciona.':(x&&x.mensagem)||'Não consegui consultar.'); return; } preenche(x.dados); })
      .catch(function(){ if(vez===E.vez){ b.disabled=false; msg('Não consegui consultar. Confira a internet.'); } });
  };
  /* na hora de salvar o cliente: null = nada a guardar para a NF-e; {erro} = falta algo; {dados} = guardar junto */
  window.clCnpjDados=function(doc){
    var d=E.d, s=el('clc-ind'); if(!d||!s||!s.value||!d.ibge||String(doc||'').replace(/\D/g,'')!==d.doc) return null;
    var ie=el('clc-ie').value.replace(/\D/g,''), ind=Number(s.value); if(ind===1&&!ie) return {erro:'Escreva o número da inscrição estadual, ou escolha outra opção.'};
    return {dados:Object.assign({},d,{indIE:ind,ie:ind===1?ie:'',produtor:0})};
  };
  window.clCnpjLerItens=lerItens;
  /* (480) digitou ou colou um CNPJ no campo CPF/CNPJ da ficha: busca sozinho, sem apertar Buscar */
  var ULT='';
  document.addEventListener('input',function(e){
    var c=e.target; if(!c||c.id!=='cl-d') return; var d=c.value.replace(/\D/g,'');
    if(d.length!==14){ ULT=''; return; } if(d===ULT) return; var b=el('clc-doc'); if(!b||!el('clc-bt')) return;
    ULT=d; b.value=d; window.clCnpjBuscar();
  });
})();
