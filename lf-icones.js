/* (ICO-01) Ícones de contorno no mesmo traço do menu principal, no lugar dos desenhos coloridos (emojis)
   dos botões, títulos e cards do painel e do admin. Só mexe em partes da tela (botão, título, card);
   textos de clientes, mensagens, nomes de produtos e listas de escolha continuam como estão. */
(function(){
  var P={
    '🏪':'<path d="M4 10v10h16V10M3 10l2-6h14l2 6M3 10c0 3 4.5 3 4.5 0 0 3 4.5 3 4.5 0 0 3 4.5 3 4.5 0 0 3 4.5 3 4.5 0M10 20v-5h4v5"/>',
    '📍':'<path d="M12 21s7-6.2 7-11.2A7 7 0 105 9.8C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.6"/>',
    '🔁':'<path d="M17 3l3 3-3 3M4 11V9a3 3 0 013-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 01-3 3H4"/>',
    '🔄':'<path d="M20 11a8 8 0 00-14.5-4M5 3v4h4M4 13a8 8 0 0014.5 4M19 21v-4h-4"/>',
    '🗺':'<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14"/>',
    '💬':'<path d="M21 11.5a8.4 8.4 0 01-8.9 8.4 8.6 8.6 0 01-3.7-.9L3 20l1.2-4.9a8.4 8.4 0 1116.8-3.6z"/>',
    '🎨':'<path d="M12 3a9 9 0 100 18c1.2 0 1.8-.8 1.8-1.7 0-1.4-1.3-1.6-1.3-2.8 0-.9.8-1.500 1.800-1.500H17a4 4 0 004-4c0-4.4-4-8-9-8z"/><circle cx="7.500" cy="11" r="1"/><circle cx="10" cy="7.500" r="1"/><circle cx="14.500" cy="7.500" r="1"/>',
    '💳':'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
    '👥':'<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.2a3.2 3.2 0 010 5.6M18 14.8c2 .6 3.5 2.4 3.5 5.2"/>',
    '👤':'<circle cx="12" cy="8" r="3.6"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>',
    '🧑':'<circle cx="12" cy="8" r="3.6"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>',
    '🧾':'<path d="M6 3h12v18l-2-1.500-2 1.500-2-1.500-2 1.500-2-1.500-2 1.500zM9 8h6M9 12h6M9 16h3"/>',
    '📺':'<rect x="3" y="7" width="18" height="13" rx="2.500"/><path d="M8 3l4 4 4-4M9 12v2M15 12v2"/>',
    '👆':'<path d="M9 11V5a1.500 1.500 0 013 0v5M12 10a1.500 1.500 0 013 0v1M15 11a1.500 1.500 0 013 0v4a6 6 0 01-6 6h-1a5 5 0 01-4-2l-3-4.500a1.500 1.500 0 012.400-1.800L9 14v-3"/>',
    '💻':'<rect x="4" y="5" width="16" height="11" rx="1.500"/><path d="M2 20h20"/>',
    '🖥':'<rect x="3" y="4" width="18" height="12" rx="1.500"/><path d="M12 16v4M8 20h8"/>',
    '🖨':'<path d="M7 9V3h10v6M7 17H5a2 2 0 01-2-2v-4a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2h-2"/><rect x="7" y="14" width="10" height="7" rx="1"/>',
    '🪑':'<path d="M7 3v10M17 3v10M7 7h10M5 13h14M7 13v8M17 13v8"/>',
    '🙂':'<path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2"/><path d="M9 10v1M15 10v1M9 15.500c1.800 1.400 4.200 1.400 6 0"/>',
    '📋':'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>',
    '🏢':'<path d="M5 21V4h10v17M15 9h4v12M3 21h18M8 8h1M11 8h1M8 12h1M11 12h1M8 16h1M11 16h1"/>',
    '🏷':'<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.500" cy="8.500" r="1.300"/>',
    '📦':'<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/>',
    '💰':'<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500v9M9.300 14.300c0 1.200 1.100 1.900 2.700 1.900s2.700-.7 2.700-2c0-2.600-5.400-1.600-5.400-4.200 0-1.300 1.100-2 2.700-2s2.700.7 2.700 1.900"/>',
    '📣':'<path d="M3 10v4h4l8 5V5l-8 5H3zM18 9a4 4 0 010 6M7 14l1.500 6h2.500"/>',
    '🤝':'<path d="M8 12l3-3a2 2 0 012.800 0L19 14l-3 3-2-2M8 12l-3 2-2-6 4-3 4 2M19 14l2-6-4-3-4 2M8 12l5 5-2 2-4-4"/>',
    '🛵':'<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M9 17h6l-3-7H9M15 7h3l2 5"/>',
    '🏍':'<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M9 17h6l-3-7H9M15 7h3l2 5"/>',
    '🎟':'<path d="M3 9V7a2 2 0 012-2h14a2 2 0 012 2v2a2 2 0 000 4v2a2 2 0 01-2 2H5a2 2 0 01-2-2v-2a2 2 0 000-4z"/><path d="M13 5v2M13 11v2M13 17v2"/>',
    '📲':'<rect x="7" y="2" width="11" height="20" rx="2"/><path d="M12.500 7v7M9.500 11l3 3 3-3M11 18h3"/>',
    '📱':'<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
    '🏦':'<path d="M3 9l9-5 9 5zM5 10v7M10 10v7M14 10v7M19 10v7M3 20h18"/>',
    '🔑':'<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/>',
    '🔎':'<circle cx="11" cy="11" r="6.500"/><path d="M16 16l5 5"/>',
    '📷':'<path d="M4 8h3l2-3h6l2 3h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z"/><circle cx="12" cy="13.500" r="3.500"/>',
    '🗑':'<path d="M4 7h16M10 4h4M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    '🔒':'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    '📎':'<path d="M20 11l-8.500 8.500a5 5 0 01-7-7L13 4a3.300 3.300 0 014.700 4.700l-8.500 8.500a1.700 1.700 0 01-2.400-2.400L14 7.500"/>',
    '📄':'<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>',
    '🚫':'<circle cx="12" cy="12" r="8.500"/><path d="M6 6l12 12"/>',
    '🖼':'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.500" cy="9.500" r="1.500"/><path d="M21 16l-5-5-8 9"/>',
    '💸':'<rect x="3" y="7" width="18" height="11" rx="2"/><circle cx="12" cy="12.500" r="2.500"/><path d="M6 10v5M18 10v5"/>',
    '💵':'<rect x="3" y="7" width="18" height="11" rx="2"/><circle cx="12" cy="12.500" r="2.500"/><path d="M6 10v5M18 10v5"/>',
    '💾':'<path d="M5 3h12l4 4v13a1 1 0 01-1 1H4a1 1 0 01-1-1V4a1 1 0 011-1zM8 3v5h7V3M7 21v-7h10v7"/>',
    '🎁':'<path d="M4 11v10h16V11M3 7h18v4H3zM12 7v14M12 7c-2-5-8-3-4 0M12 7c2-5 8-3 4 0"/>',
    '🙋':'<circle cx="11" cy="7" r="3"/><path d="M5 21v-3c0-3 2.700-5 6-5s6 2 6 5v3M17 11l3-6"/>',
    '🔗':'<path d="M10 14a4 4 0 005.700 0l3-3A4 4 0 0013 5.300l-1.500 1.500M14 10a4 4 0 00-5.700 0l-3 3A4 4 0 0011 18.700l1.500-1.500"/>',
    '🏖':'<path d="M12 4a8 8 0 00-8 7h16a8 8 0 00-8-7zM12 11l2 9M3 20h18"/>',
    '🤖':'<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13v1M15 13v1M9 17h6"/>',
    '🚚':'<rect x="1" y="7" width="15" height="10" rx="1.500"/><path d="M16 10h3l3 3v4h-6z"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="19" r="2"/>',
    '🚗':'<path d="M5 17h14M3 17v-4l2-6h14l2 6v4M3 13h18M6 17v3M18 17v3M7 15h1M16 15h1"/>',
    '🚐':'<path d="M3 17V6h11l5 5h2v6H3zM3 11h16M9 6v5"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
    '🛎':'<path d="M4 18h16M5 18a7 7 0 0114 0M12 8V6M10 6h4"/>',
    '🔔':'<path d="M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4"/>',
    '🧹':'<path d="M19 3l-7 8M9 10l5 5-3 6-8-8zM6 16l2-2M8 18l2-2"/>',
    '🕒':'<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3.500 2"/>',
    '📅':'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/>',
    '🎤':'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/>',
    '🎥':'<rect x="3" y="7" width="12" height="11" rx="2"/><path d="M15 11l6-3v9l-6-3"/>',
    '🎬':'<rect x="3" y="9" width="18" height="12" rx="2"/><path d="M3 9l2-5 16 2v3M9 4.500L8 9M15 5.500L14 9"/>',
    '📞':'<path d="M5 4h4l2 5-3 2a11 11 0 005 5l2-3 5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2z"/>',
    '✉':'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    '👁':'<path d="M2 12s3.500-7 10-7 10 7 10 7-3.500 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    '📒':'<path d="M6 3h13v18H6a2 2 0 01-2-2V5a2 2 0 012-2zM8 3v18M12 8h4"/>',
    '📤':'<path d="M12 15V4M8 8l4-4 4 4M4 14v5a1 1 0 001 1h14a1 1 0 001-1v-5"/>',
    '📵':'<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M4 4l16 16"/>',
    '⚙':'<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M18.400 5.600l-2.100 2.100M7.700 16.300l-2.100 2.100"/>',
    '💎':'<path d="M6 4h12l3 5-9 11L3 9zM3 9h18M9 9l3 11 3-11M9 4l-1 5M15 4l1 5"/>',
    '⚡':'<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
    '⚠':'<path d="M12 4l9 16H3zM12 10v4M12 17v.500"/>',
    '🍳':'<path d="M3 12a7 7 0 1014 0 7 7 0 10-14 0zM17 12h5"/><circle cx="10" cy="12" r="2.500"/>',
    '🍽':'<path d="M6 3v8a2 2 0 002 2v8M10 3v8M8 3v8M16 21V3c-2 1-3 4-3 8h3"/>',
    '🥖':'<path d="M4 17L17 4a2.800 2.800 0 014 4L8 21a2.800 2.800 0 01-4-4zM9 12l3 3M13 8l3 3"/>',
    '💊':'<path d="M4.500 12.500l8-8a4.950 4.950 0 017 7l-8 8a4.950 4.950 0 01-7-7zM8.500 8.500l7 7"/>',
    '🛒':'<path d="M3 4h2l2.500 11h11L21 7H6"/><circle cx="9" cy="19" r="1.600"/><circle cx="17" cy="19" r="1.600"/>',
    '⚖':'<path d="M12 4v16M8 20h8M5 7h14M5 7l-3 7a3 3 0 006 0zM19 7l-3 7a3 3 0 006 0z"/>',
    '🐾':'<circle cx="6" cy="10" r="2"/><circle cx="10" cy="6" r="2"/><circle cx="15" cy="6" r="2"/><circle cx="19" cy="10" r="2"/><path d="M12.500 12c-3 0-5 4-5 6s2 2.500 5 1.500c3 1 5 .5 5-1.500s-2-6-5-6z"/>'
  };
  var RE=/^(\s*)([\uD800-\uDBFF][\uDC00-\uDFFF]|[☀-➿])️?(‍[\uD800-\uDBFF][\uDC00-\uDFFF]️?)?/;
  var TEM=/[\uD800-\uDBFF⚙⚖⚠⚡✉]/;
  var DONO='button,h1,h2,h3,h4,a.btn,.ic,.em,.sh-hd,.tab';
  var FORA='textarea,input,select,option,script,style,[contenteditable],.lfe,.lf-sem-icone';
  function desenho(d){ return '<svg viewBox="0 0 24 24">'+d+'</svg>'; }
  function troca(t){
    var m=RE.exec(t.nodeValue); if(!m||!P[m[2]]) return;
    var pai=t.parentElement; if(!pai||pai.closest(FORA)) return;
    /* só o primeiro desenho do botão, título ou card; ou a caixinha que só tem o desenho, no começo de um card de escolha */
    var primeiro=!t.previousSibling||(t.previousSibling.nodeType===3&&!t.previousSibling.nodeValue.trim());
    var resto=t.nodeValue.slice(m[0].length);
    var caixa=(pai.tagName==='SPAN'||pai.tagName==='DIV')&&!resto.trim()&&pai.childNodes.length===1&&pai.parentElement&&pai.parentElement.tagName==='BUTTON'&&pai.parentElement.firstElementChild===pai&&parseFloat(pai.style.fontSize)>=20;
    if(!(primeiro&&(caixa||pai.matches(DONO)))) return;
    var i=document.createElement('span'); i.className='lfi'; i.setAttribute('aria-hidden','true'); i.innerHTML=desenho(P[m[2]]);
    /* o desenho antigo fica escondido: código que lê e devolve o texto do botão continua funcionando */
    var e=document.createElement('span'); e.className='lfe'; e.textContent=m[0].slice(m[1].length);
    if(caixa){ pai.classList.add('lfi-caixa'); pai.style.fontSize=''; pai.style.width=''; pai.style.lineHeight=''; }
    else if(!resto.trim()&&pai.childNodes.length===1) i.className='lfi so';
    t.nodeValue=resto; pai.insertBefore(i,t); pai.insertBefore(e,t);
  }
  function varre(n){
    if(n.nodeType===3){ if(TEM.test(n.nodeValue)) troca(n); return; }
    if(n.nodeType!==1||n.closest(FORA)||!TEM.test(n.textContent)) return;
    var w=document.createTreeWalker(n,NodeFilter.SHOW_TEXT), l=[], t; while((t=w.nextNode())) if(TEM.test(t.nodeValue)) l.push(t);
    l.forEach(troca);
  }
  var css=document.createElement('style');
  css.textContent='.lfi{display:inline-flex;width:1.2em;height:1.2em;vertical-align:-.24em;flex:none}.lfi svg{width:100%;height:100%;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.lfe{display:none!important}.lfi+.lfe{margin:0}.lfi.so{width:1.35em;height:1.35em}'
   +'.ic>.lfi,.ic>.lfi.so{width:26px;height:26px;vertical-align:0}.em>.lfi,.em>.lfi.so{width:44px;height:44px}'
   +'.lfi-caixa{width:46px!important;height:46px;border-radius:14px;background:#1C1C1E;color:#fff;display:flex!important;align-items:center;justify-content:center;transition:background .2s}.lfi-caixa>.lfi{width:24px;height:24px}'
   +'button:hover>.lfi-caixa,button:focus-visible>.lfi-caixa{background:#FF5A00}';
  (document.head||document.documentElement).appendChild(css);
  function liga(){ varre(document.body); new MutationObserver(function(l){ l.forEach(function(m){ if(m.type==='characterData') varre(m.target); else m.addedNodes.forEach(varre); }); }).observe(document.body,{childList:true,subtree:true,characterData:true}); }
  if(document.body) liga(); else document.addEventListener('DOMContentLoaded',liga);
  window.lfIcones={tem:function(e){ return !!P[e]; }};
})();
