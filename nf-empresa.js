/* (415) Dados de quem recebe a NF-e (cliente com CNPJ). Usado pelo painel e pelo Caixa.
   nfEmpresaAbrir(chamar, doc, depois): chamar(rota, corpo) devolve uma promessa com o JSON; depois(dados) roda depois de salvar. Nada grava sozinho. */
(function(){
  var TLOG=['Rua','Avenida','Rodovia','Estrada','Travessa','Alameda','Praça','Condomínio','Chácara','Colônia','Estância','Fazenda','Prolongamento','Sítio','Vicinal'];
  function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function fmt(d){ return d.length===14?d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,'$1.$2.$3/$4-$5'):d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/,'$1.$2.$3-$4'); }
  var CSS='#nfemp{position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:12px}'
   +'#nfemp .cx{background:#fff;color:#0f172a;border-radius:16px;width:100%;max-width:560px;max-height:100%;display:flex;flex-direction:column;box-shadow:0 20px 60px rgba(0,0,0,.35);font-size:14px;line-height:1.4}'
   +'#nfemp .tp{padding:14px 16px;border-bottom:1px solid #e2e8f0}#nfemp .tp b{display:block;font-size:16px}#nfemp .tp span{font-size:12.5px;color:#64748b}'
   +'#nfemp .bd{padding:4px 16px 14px;overflow:auto;display:flex;flex-wrap:wrap;gap:0 10px}'
   +'#nfemp label{display:flex;flex-direction:column;gap:3px;margin-top:10px;font-size:11.5px;font-weight:700;color:#475569;flex:1 1 100%;min-width:0}'
   +'#nfemp input,#nfemp select{font:inherit;font-size:16px;color:#0f172a;background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:9px 10px;margin:0;width:100%;box-sizing:border-box}'
   +'#nfemp .m{flex:1 1 calc(50% - 10px)}#nfemp .p{flex:0 1 110px}#nfemp .g{flex:1 1 200px}'
   +'#nfemp .rd{padding:12px 16px;border-top:1px solid #e2e8f0;display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}#nfemp .er{flex:1 1 100%;color:#b91c1c;font-size:12.5px;font-weight:700}'
   +'#nfemp .av{flex:1 1 100%;margin-top:6px;font-size:12.5px;font-weight:700;color:#15803d}#nfemp .av:empty{display:none}#nfemp .av.ru{color:#b91c1c}'
   +'#nfemp button{font:inherit;font-weight:800;border-radius:10px;padding:10px 16px;cursor:pointer;border:1px solid #cbd5e1;background:#f1f5f9;color:#0f172a}#nfemp button.ok{background:#ea580c;border-color:#ea580c;color:#fff}#nfemp button:disabled{opacity:.6}';
  function fecha(){ var o=document.getElementById('nfemp'); if(o) o.remove(); }
  function monta(chamar,d,depois,salvo){
    var campo=function(id,rot,v,cls,extra){ return '<label class="'+(cls||'')+'">'+rot+'<input id="nfe-'+id+'" value="'+esc(v)+'" autocomplete="off" '+(extra||'')+'></label>'; };
    var cpf=d.doc.length===11, ind=cpf?1:d.indIE;
    var h='<div class="cx" role="dialog" aria-modal="true"><div class="tp"><b>'+(cpf?'Produtor rural':'Empresa')+' que recebe a NF-e</b><span>'+(cpf?'CPF ':'CNPJ ')+esc(fmt(d.doc))+' · fica guardado para as próximas notas</span></div><div class="bd">'
     +(cpf?'':'<label><button type="button" id="nfe-bcnpj">Buscar dados pelo CNPJ</button></label><div class="av" id="nfe-av" role="status"></div>')
     +campo('razao',cpf?'Nome do produtor':'Razão social',d.razao,'','maxlength="60"')
     +(cpf?'':'<label class="m">Inscrição estadual<select id="nfe-indIE"><option value="9"'+(ind===9?' selected':'')+'>Não é contribuinte</option><option value="1"'+(ind===1?' selected':'')+'>Contribuinte (tem inscrição)</option><option value="2"'+(ind===2?' selected':'')+'>Isento de inscrição</option></select></label>')
     +campo('ie','Número da inscrição estadual',d.ie,'m','inputmode="numeric" maxlength="14"')
     +campo('email','E-mail (recebe a nota)',d.email,'m','type="email" maxlength="60"')
     +campo('fone','Telefone com DDD',d.fone,'m','inputmode="tel" maxlength="15"')
     +campo('cep','CEP',d.cep,'m','inputmode="numeric" maxlength="9"')
     +'<label class="m">&nbsp;<button type="button" id="nfe-bcep">Buscar pelo CEP</button></label>'
     +'<label class="p">Tipo<select id="nfe-tlog">'+TLOG.map(function(t){ return '<option'+(t===d.tlog?' selected':'')+'>'+t+'</option>'; }).join('')+'</select></label>'
     +campo('log','Nome da rua',d.log,'g','maxlength="60"')
     +campo('num','Número',d.num,'p','maxlength="10"')
     +campo('comp','Complemento',d.comp,'g','maxlength="60"')
     +campo('bairro','Bairro',d.bairro,'m','maxlength="60"')
     +campo('cidade','Cidade',d.cidade,'g','maxlength="60"')
     +campo('uf','UF',d.uf,'p','maxlength="2"')
     +campo('ibge','Código IBGE da cidade (vem pelo CEP)',d.ibge,'','inputmode="numeric" maxlength="7"')
     +'</div><div class="rd"><div class="er" id="nfe-er"></div><button type="button" id="nfe-x">Cancelar</button><button type="button" class="ok" id="nfe-ok">Salvar</button></div></div>';
    var o=document.getElementById('nfemp'); o.innerHTML=h;
    var v=function(id){ var e=document.getElementById('nfe-'+id); return e?e.value.trim():''; }, set=function(id,x){ var e=document.getElementById('nfe-'+id); if(e&&x) e.value=x; }, er=function(t){ document.getElementById('nfe-er').textContent=t||''; };
    var busca=function(){
      var c=v('cep').replace(/\D/g,''); if(c.length!==8){ er('O CEP tem 8 números.'); return; } er('');
      var b=document.getElementById('nfe-bcep'); b.disabled=true;
      chamar('/painel/nfce/cep?cep='+c).then(function(x){ b.disabled=false; if(!x||!x.ok){ er((x&&x.mensagem)||'Não achei o CEP.'); return; }
        if(x.log){ var l=x.log, t=TLOG.filter(function(t){ return l.toLowerCase().indexOf(t.toLowerCase()+' ')===0; })[0]; if(t){ set('tlog',t); l=l.slice(t.length+1); } set('log',l); }
        set('bairro',x.bairro); set('cidade',x.cidade); set('uf',x.uf); set('ibge',x.ibge);
      }).catch(function(){ b.disabled=false; er('Não consegui buscar o CEP.'); });
    };
    /* (ATEND-112) inscrição estadual pela consulta pública do CNPJ.ws, feita direto do navegador (3 por minuto por internet).
       Número já escrito nunca é apagado nem trocado. */
    var buscaIE=function(antes,base,ruim){
      var b=document.getElementById('nfe-bcnpj'), av=document.getElementById('nfe-av');
      var diz=function(t,r){ av.className=r?'av ru':'av'; av.textContent=(base+' '+t).trim(); };
      var acabou=false, fim=function(t,r){ if(acabou) return; acabou=true; clearTimeout(rel); if(!document.contains(b)) return; b.disabled=false; diz(t,ruim||r); };
      var falhou=function(){ fim('Não consegui consultar a inscrição estadual: escolha à mão.',1); };
      var rel=setTimeout(falhou,10000);
      diz('Consultando a inscrição estadual…',ruim);
      fetch('https://publica.cnpj.ws/cnpj/'+d.doc).then(function(r){ if(!r.ok) throw 0; return r.json(); }).then(function(j){
        if(acabou||!document.contains(b)) return;
        var est=(j&&j.estabelecimento)||{}, lista=est.inscricoes_estaduais, uf=(v('uf')||(est.estado&&est.estado.sigla)||'').toUpperCase();
        if(!Array.isArray(lista)||!uf){ falhou(); return; }
        if(v('indIE')!==antes.indIE||v('ie')!==antes.ie){ fim('Mantive a inscrição estadual que você escolheu.'); return; }
        var nums=lista.filter(function(i){ return i&&i.ativo&&i.estado&&i.estado.sigla===uf; }).map(function(i){ return String(i.inscricao_estadual||'').replace(/\D/g,''); }).filter(Boolean);
        var tem=antes.ie.replace(/\D/g,''), sel=document.getElementById('nfe-indIE'), campo=document.getElementById('nfe-ie');
        if(tem&&nums.length&&nums.indexOf(tem)<0){ fim('A consulta mostra outra inscrição estadual em '+uf+': '+nums.join(' ou ')+'. Mantive a sua, confira.',1); return; }
        if(nums.length>1&&!tem){ sel.value='1'; fim('Há mais de uma inscrição ativa em '+uf+': '+nums.join(' ou ')+'. Escreva a certa.',1); return; }
        if(nums.length){ sel.value='1'; campo.value=tem||nums[0]; fim('Inscrição estadual ativa em '+uf+': preenchida.'); return; }
        if(tem){ fim('A consulta não mostra inscrição ativa em '+uf+'. Mantive a sua, confira.',1); return; }
        if(sel.value!=='2') sel.value='9';
        fim('Não achei inscrição estadual ativa em '+uf+'.');
      }).catch(falhou);
    };
    /* (454) razão social e endereço vêm do cadastro da Receita; e-mail e telefone só entram se estiverem vazios. */
    var buscaCnpj=function(){
      var b=document.getElementById('nfe-bcnpj'), av=document.getElementById('nfe-av');
      var diz=function(t,ruim){ av.className=ruim?'av ru':'av'; av.textContent=t; };
      var antes={}; ['razao','email','fone','cep','tlog','log','num','comp','bairro','cidade','uf','ibge','indIE','ie'].forEach(function(i){ antes[i]=v(i); });
      /* o que a pessoa digitar enquanto a consulta roda não é trocado */
      var poe=function(i,x){ var e=document.getElementById('nfe-'+i); if(e&&v(i)===antes[i]) e.value=String(x||'').slice(0,e.maxLength>0?e.maxLength:200); };
      b.disabled=true; er(''); diz('Buscando o CNPJ…');
      chamar('/painel/nfce/cnpj?cnpj='+d.doc).then(function(x){
        if(!document.contains(b)) return;
        if(!x||!x.ok){ buscaIE(antes,x&&x.erro==='sem_permissao'?'Este acesso ainda não pode buscar o CNPJ. Preencha à mão.':'Não consegui buscar esse CNPJ agora. Preencha à mão.',1); return; }
        var r=x.dados, email=String(r.email||'').toLowerCase().trim(), fone=String(r.fone||'').split(/[\/;,]/)[0].replace(/\D/g,'').replace(/^0+/,'');
        if(r.razao) poe('razao',r.razao);
        if(!antes.email&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) poe('email',email);
        if(!antes.fone&&(fone.length===10||fone.length===11)) poe('fone',fone);
        /* endereço troca inteiro, para não misturar a rua de um lugar com o CEP de outro */
        var mexeu=['cep','log','num','comp','bairro','cidade','uf'].some(function(i){ return v(i)!==antes[i]; });
        if(!mexeu&&r.log&&r.cep){
          var l=String(r.log), t=TLOG.filter(function(t){ return l.toLowerCase().indexOf(t.toLowerCase()+' ')===0; })[0];
          if(t) l=l.slice(t.length+1);
          poe('tlog',t||'Rua'); poe('log',l); poe('num',r.num||'S/N'); poe('comp',r.comp); poe('bairro',r.bairro);
          poe('cep',r.cep); poe('cidade',r.cidade); poe('uf',String(r.uf||'').toUpperCase()); poe('ibge',r.ibge);
          if(!r.ibge) busca();
        }
        var sit=String(r.situacao||'').trim();
        if(sit&&sit.toUpperCase()!=='ATIVA') buscaIE(antes,'Atenção: situação cadastral '+sit+'. Confira antes de emitir.',1);
        else buscaIE(antes,'Dados preenchidos. Confira e salve.');
      }).catch(function(){ if(!document.contains(b)) return; b.disabled=false; diz('Não consegui buscar o CNPJ. Confira a internet.',1); });
    };
    if(!cpf){ document.getElementById('nfe-bcnpj').onclick=buscaCnpj; if(!salvo) buscaCnpj(); }
    document.getElementById('nfe-bcep').onclick=busca;
    document.getElementById('nfe-cep').onchange=function(){ if(v('cep').replace(/\D/g,'').length===8) busca(); };
    document.getElementById('nfe-x').onclick=fecha;
    document.getElementById('nfe-ok').onclick=function(){
      var b=this, dados={doc:d.doc,razao:v('razao'),indIE:cpf?1:Number(v('indIE')),ie:v('ie'),produtor:cpf?1:0,email:v('email'),fone:v('fone'),cep:v('cep'),tlog:v('tlog'),log:v('log'),num:v('num'),comp:v('comp'),bairro:v('bairro'),cidade:v('cidade'),uf:v('uf'),ibge:v('ibge')};
      b.disabled=true; er('');
      chamar('/painel/nfce/destinatario',{dados:dados}).then(function(x){ b.disabled=false; if(!x||!x.ok){ er((x&&x.mensagem)||'Não salvou.'); return; } fecha(); if(depois) depois(x.dados); }).catch(function(){ b.disabled=false; er('Não salvou. Confira a internet.'); });
    };
  }
  window.nfEmpresaAbrir=function(chamar,doc,depois){
    doc=String(doc||'').replace(/\D/g,''); fecha();
    if(!document.getElementById('nfemp-css')){ var s=document.createElement('style'); s.id='nfemp-css'; s.textContent=CSS; document.head.appendChild(s); }
    var o=document.createElement('div'); o.id='nfemp'; o.innerHTML='<div class="cx"><div class="tp"><b>Carregando…</b></div></div>'; document.body.appendChild(o);
    var falha=function(t){ var e=document.getElementById('nfemp'); if(!e) return; e.innerHTML='<div class="cx"><div class="tp"><b>'+esc(t)+'</b></div><div class="rd"><button type="button" id="nfe-x">Fechar</button></div></div>'; document.getElementById('nfe-x').onclick=fecha; };
    chamar('/painel/nfce/destinatario?doc='+doc).then(function(x){ if(!document.getElementById('nfemp')) return; if(!x||!x.ok){ falha((x&&x.mensagem)||'Não consegui abrir.'); return; } monta(chamar,x.dados,depois,x.salvo); }).catch(function(){ falha('Não consegui abrir. Confira a internet.'); });
  };
})();
