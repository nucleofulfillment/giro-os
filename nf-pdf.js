/* Baixar o PDF da nota e enviar por WhatsApp. Usado pelo painel e pelo Caixa.
   nfPdfBaixar(o) e nfPdfWhats(o): o = { buscar(): promessa com o Blob do PDF, nome, texto, doc, chamar(rota), aviso(texto, bom) } */
(function(){
  function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  var CSS='#nfpdf{position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:12px}'
   +'#nfpdf .cx{background:#fff;color:#0f172a;border-radius:16px;width:100%;max-width:440px;max-height:100%;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.35);font-size:14px;line-height:1.45}'
   +'#nfpdf .tp{padding:14px 16px;border-bottom:1px solid #e2e8f0}#nfpdf .tp b{display:block;font-size:16px}#nfpdf .tp span{font-size:12.5px;color:#64748b;overflow-wrap:anywhere}'
   +'#nfpdf .bd{padding:12px 16px 16px;display:flex;flex-direction:column;gap:10px}'
   +'#nfpdf label{display:flex;flex-direction:column;gap:3px;font-size:11.5px;font-weight:700;color:#475569}'
   +'#nfpdf input{font:inherit;font-size:16px;color:#0f172a;background:#fff;border:1px solid #cbd5e1;border-radius:10px;padding:10px;margin:0;width:100%;box-sizing:border-box}'
   +'#nfpdf button{font:inherit;font-weight:800;border-radius:10px;padding:12px 16px;cursor:pointer;border:1px solid #cbd5e1;background:#f1f5f9;color:#0f172a;width:100%}'
   +'#nfpdf button.ok{background:#16a34a;border-color:#16a34a;color:#fff}#nfpdf button:disabled{opacity:.55;cursor:default}'
   +'#nfpdf p{margin:0;font-size:12.5px;color:#64748b}#nfpdf .er{font-size:12.5px;font-weight:700;color:#b91c1c}#nfpdf .er:empty{display:none}';
  function fecha(){ var o=document.getElementById('nfpdf'); if(o) o.remove(); }
  function salva(blob,nome){ var u=URL.createObjectURL(blob), a=document.createElement('a'); a.href=u; a.download=nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function(){ URL.revokeObjectURL(u); },60000); }
  /* número para o wa.me: com DDD ganha o 55; vazio abre o WhatsApp para escolher o contato; null = não confere */
  function fone(t){ var d=String(t||'').replace(/\D/g,'').replace(/^0+/,''); if(!d) return ''; if(d.length===10||d.length===11) return '55'+d; if((d.length===12||d.length===13)&&d.indexOf('55')===0) return d; return null; }
  window.nfPdfBaixar=function(o){
    o.aviso('Baixando o PDF…',1);
    return o.buscar().then(function(b){ salva(b,o.nome); o.aviso('PDF baixado: '+o.nome,1); }).catch(function(e){ o.aviso((e&&e.message)||'Não consegui baixar o PDF.'); });
  };
  window.nfPdfWhats=function(o){
    fecha();
    if(!document.getElementById('nfpdf-css')){ var s=document.createElement('style'); s.id='nfpdf-css'; s.textContent=CSS; document.head.appendChild(s); }
    /* aparelho que sabe compartilhar arquivo manda o PDF direto; os outros baixam e abrem a conversa */
    var direto=false; try{ direto=!!(navigator.canShare&&navigator.share&&navigator.canShare({files:[new File(['x'],'nota.pdf',{type:'application/pdf'})]})); }catch(e){}
    var d=document.createElement('div'); d.id='nfpdf';
    d.innerHTML='<div class="cx" role="dialog" aria-modal="true"><div class="tp"><b>Enviar a nota por WhatsApp</b><span>'+esc(o.nome)+'</span></div><div class="bd">'
      +(direto?'<button type="button" class="ok" id="nfp-env" disabled>Preparando o PDF…</button><p>Abre a lista de compartilhar do aparelho com o PDF junto: escolha o WhatsApp e o contato.</p>':'')
      +'<label>WhatsApp do cliente, com DDD<input id="nfp-fone" inputmode="tel" autocomplete="off" maxlength="18" placeholder="47 99999-9999"></label>'
      +'<button type="button" id="nfp-conv"'+(direto?'':' class="ok"')+' disabled>'+(direto?'Baixar e abrir a conversa':'Preparando o PDF…')+'</button>'
      +'<p>O PDF é baixado e a conversa abre com a mensagem pronta. Anexe o arquivo pelo clipe do WhatsApp.</p>'
      +'<div class="er" id="nfp-er"></div><button type="button" id="nfp-x">Fechar</button></div></div>';
    document.body.appendChild(d);
    var q=function(id){ return document.getElementById(id); }, er=function(t){ var e=q('nfp-er'); if(e) e.textContent=t||''; }, meu=function(){ return q('nfpdf')===d; };
    q('nfp-x').onclick=fecha;
    var doc=String(o.doc||'').replace(/\D/g,'');
    if(doc.length===14&&o.chamar) o.chamar('/painel/nfce/destinatario?doc='+doc).then(function(x){ var f=q('nfp-fone'); if(meu()&&f&&!f.value&&x&&x.ok&&x.dados&&x.dados.fone) f.value=x.dados.fone; }).catch(function(){});
    /* o PDF vem antes do toque: o aparelho só deixa compartilhar na hora do toque */
    o.buscar().then(function(b){
      if(!meu()) return;
      var c=q('nfp-conv'), env=q('nfp-env');
      c.disabled=false; if(!direto) c.textContent='Baixar e abrir a conversa';
      c.onclick=function(){
        var n=fone(q('nfp-fone').value); if(n===null){ er('Confira o número: DDD e telefone.'); return; } er('');
        salva(b,o.nome); window.open('https://wa.me/'+n+'?text='+encodeURIComponent(o.texto||''),'_blank');
      };
      if(env){ env.disabled=false; env.textContent='Enviar o PDF'; env.onclick=function(){
        er('');
        navigator.share({files:[new File([b],o.nome,{type:'application/pdf'})],title:o.nome,text:o.texto||''}).then(function(){ if(meu()) fecha(); }).catch(function(e){ if(e&&e.name==='AbortError') return; er('Não deu para compartilhar por aqui. Use o botão de baixo.'); });
      }; }
    }).catch(function(e){ if(!meu()) return; var c=q('nfp-conv'), env=q('nfp-env'); if(env) env.textContent='Sem o PDF'; c.textContent=direto?c.textContent:'Sem o PDF'; er((e&&e.message)||'Não consegui baixar o PDF.'); });
  };
})();
