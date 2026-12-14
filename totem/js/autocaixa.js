/* Autoatendimento das comandas de cartão (autocaixa.html).
   bipa -> "tem mais de uma?" -> conta -> forma de pagamento -> CPF/CNPJ -> maquininha ou Pix -> aprovado.
   Quem decide se pagou é o servidor (rotas /live/caixa-*, Worker 508): esta tela só pergunta.
   Teste com a maquininha em modo de simulação: ...&teste=1 */
(function () {
  'use strict';
  const API = 'https://giro-os-api.nucleofull.workers.dev';
  const Q = new URLSearchParams(location.search), TESTE = Q.get('teste') === '1';
  const CARTAO = /LFC0*(\d{1,4})(?!\d)/i;   // em qualquer parte: o QR do cartão é um link que leva o código
  const $ = (s) => document.querySelector(s);
  const real = (v) => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',');
  const r2 = (v) => Math.round(v * 100) / 100;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ler = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem armazenamento */ } };

  function doLink(txt) {
    try {
      const u = new URL(String(txt || '').trim(), location.href);
      const loja = String(u.searchParams.get('loja') || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40), k = String(u.searchParams.get('k') || '').replace(/[^a-f0-9]/g, '').slice(0, 64);
      return loja && k ? { loja, k } : null;
    } catch (e) { return null; }
  }
  let LIGA = doLink(location.href);
  if (LIGA) gravar('lf-autocaixa', LIGA); else LIGA = ler('lf-autocaixa');

  let INFO = null;
  // cobrança em andamento fica guardada: se a tela recarregar, volta a acompanhar em vez de cobrar de novo
  const E = { tela: 'carga', comandas: [], forma: '', doc: '', pg: null, lendo: false, mexeu: 0 };

  function tela(t) {
    E.tela = t; E.mexeu = Date.now();
    document.body.classList.toggle('ini', t === 'inicio');
    if (t !== 'fim') { const festa = document.querySelector('.lfc'); if (festa) festa.click(); }
    tocaFundo();
    document.querySelectorAll('.tela').forEach((s) => s.classList.toggle('on', s.id === 't-' + t));
    fecha();
  }
  function fecha() { document.querySelectorAll('.janela').forEach((j) => { j.hidden = true; }); }
  // vídeo de fundo da tela inicial (o mesmo armazenamento dos vídeos do totem); só roda quando ela está na frente
  function tocaFundo() {
    const v = $('#fundo'); if (!v.getAttribute('src')) return;
    if (E.tela === 'inicio') { const p = v.play(); if (p && p.catch) p.catch(() => {}); } else v.pause();
  }
  function fundo(cli, vid) {
    const v = $('#fundo'), url = vid ? API + '/food/video/' + encodeURIComponent(cli) + '/' + encodeURIComponent(vid) : '';
    if ((v.getAttribute('src') || '') === url) return;
    const sem = () => { v.hidden = true; $('#t-inicio').classList.remove('com-video'); };
    if (!url) { v.removeAttribute('src'); v.load(); sem(); return; }
    v.onerror = sem; v.muted = true; v.src = url; v.hidden = false; $('#t-inicio').classList.add('com-video'); tocaFundo();
  }
  // logo colorida do painel; sem logo, o nome da loja
  function logo(el, d) {
    if (el.querySelector('img')) return;
    el.textContent = d.nome || 'LiveFood';
    const im = new Image(); im.alt = d.nome || ''; im.onload = () => { el.textContent = ''; el.appendChild(im); };
    im.src = API + '/food/foto/' + encodeURIComponent(d.cli) + '/_logop';
  }
  const aberta = () => Array.from(document.querySelectorAll('.janela')).find((j) => !j.hidden);
  let toastT = 0;
  function aviso(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 5000); }
  let actx = null;
  function bip(f) { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.resume) actx.resume(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = f; g.gain.value = .08; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + .12); } catch (e) { /* sem som */ } }

  async function api(caminho, corpo, ms) {
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms || 15000);
    try {
      const url = corpo ? API + caminho : API + caminho + (caminho.indexOf('?') < 0 ? '?' : '&') + 'loja=' + encodeURIComponent(LIGA.loja) + '&k=' + encodeURIComponent(LIGA.k);
      const r = await fetch(url, corpo ? { method: 'POST', cache: 'no-store', signal: ctrl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ loja: LIGA.loja, k: LIGA.k }, corpo)) } : { cache: 'no-store', signal: ctrl.signal });
      return await r.json();
    } finally { clearTimeout(t); }
  }

  const total = () => r2(E.comandas.reduce((s, c) => s + c.total, 0));
  const nomes = (l) => (l.length > 1 ? l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1] : String(l[0] || ''));
  function zera() { E.comandas = []; E.forma = ''; E.doc = ''; }
  function inicio() { zera(); E.pg = null; try { localStorage.removeItem('lf-autocaixa-pg'); } catch (e) { /* ok */ } tela('inicio'); }

  // ----- comandas -----
  async function cartao(n) {
    if (!n || !INFO || E.lendo) return;
    if (['inicio', 'juntar', 'conta'].indexOf(E.tela) < 0) { if (E.tela !== 'fim') return; inicio(); }
    const j = aberta(); if (j && j.id === 'j-doc') return;
    if (E.comandas.some((c) => c.n === n)) { aviso('A comanda ' + n + ' já está aqui.'); return; }
    E.lendo = true; bip(880);
    try {
      const d = await api('/live/caixa-comanda?cartao=' + n);
      if (!d || !d.ok) throw new Error((d && d.mensagem) || 'Não consegui ler a comanda.');
      if (!(d.total > 0)) { bip(220); aviso('A comanda ' + n + ' está vazia ou já foi paga.'); return; }
      const primeira = !E.comandas.length;
      E.comandas.push({ n, total: d.total, linhas: d.linhas || [] });
      if (primeira) { $('#mais-m').textContent = 'Comanda ' + n + ' · ' + real(d.total); fecha(); $('#j-mais').hidden = false; E.mexeu = Date.now(); }
      else if (E.tela === 'conta') pintaConta(); else { tela('juntar'); pintaJuntar(); }
    } catch (e) { bip(220); aviso(e && e.name === 'Error' ? e.message : 'Sem internet. Passe o cartão de novo.'); } finally { E.lendo = false; }
  }
  const linhas = (c) => c.linhas.map((l) => '<div class="lin"><span>' + l.q + 'x</span><span>' + esc(String(l.n).replace(/ \(Obs: R\$ [^)]*quilo\)/, '')) + '</span><span>' + real(l.v) + '</span></div>').join('');
  const bloco = (c, comItens) => '<div class="com"><div class="topo">Comanda ' + c.n + '<b>' + real(c.total) + '</b>' + (E.comandas.length > 1 ? '<button type="button" class="x" data-tira="' + c.n + '" aria-label="Tirar a comanda ' + c.n + '">✕</button>' : '') + '</div>' + (comItens ? linhas(c) : '') + '</div>';
  function pintaJuntar() {
    $('#juntar-lista').innerHTML = E.comandas.map((c) => bloco(c, false)).join('');
    $('#juntar-total').textContent = real(total());
  }
  const ICO = {
    cartao: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 10h19M6 15h4"/></svg>',
    pix: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 2.5 21.5 12 12 21.5 2.5 12z"/><path d="M7 7c3 0 3 3 5 3s2-3 5-3M7 17c3 0 3-3 5-3s2 3 5 3"/></svg>',
  };
  function pintaConta() {
    $('#conta-t').textContent = E.comandas.length > 1 ? 'Sua conta (' + E.comandas.length + ' comandas)' : 'Sua conta';
    $('#conta-lista').innerHTML = E.comandas.map((c) => bloco(c, true)).join('');
    $('#conta-total').textContent = real(total());
    const f = [];
    if (INFO.cartao) f.push(['credito', 'Crédito', ICO.cartao], ['debito', 'Débito', ICO.cartao]);
    if (INFO.pix) f.push(['pix', 'Pix', ICO.pix]);
    $('#formas').innerHTML = f.map((x) => '<button type="button" data-forma="' + x[0] + '">' + x[2] + x[1] + '</button>').join('');
    $('#sem-forma').hidden = f.length > 0;
  }
  function conta() { if (!E.comandas.length) return inicio(); tela('conta'); pintaConta(); }
  function tira(n) {
    E.comandas = E.comandas.filter((c) => c.n !== n);
    if (!E.comandas.length) return inicio();
    if (E.tela === 'juntar') pintaJuntar(); else pintaConta();
  }

  // ----- CPF ou CNPJ na nota (o mesmo do totem) -----
  let dig = '';
  function docValido(d) {
    if (/^(\d)\1+$/.test(d)) return false;
    if (d.length === 11) { for (let t = 9; t < 11; t++) { let s = 0; for (let c = 0; c < t; c++) s += Number(d[c]) * (t + 1 - c); if (((s * 10) % 11) % 10 !== Number(d[t])) return false; } return true; }
    if (d.length === 14) { for (let n = 12; n < 14; n++) { let s = 0, p = n - 7; for (let i = 0; i < n; i++) { s += Number(d[i]) * p; p--; if (p < 2) p = 9; } const r = s % 11; if ((r < 2 ? 0 : 11 - r) !== Number(d[n])) return false; } return true; }
    return false;
  }
  const docFmt = (d) => (d.length > 11 ? d.replace(/^(\d{2})(\d{0,3})(\d{0,3})(\d{0,4})(\d{0,2}).*/, (m, a, b, c, e, f) => a + (b && '.' + b) + (c && '.' + c) + (e && '/' + e) + (f && '-' + f))
    : d.replace(/^(\d{0,3})(\d{0,3})(\d{0,3})(\d{0,2}).*/, (m, a, b, c, e) => a + (b && '.' + b) + (c && '.' + c) + (e && '-' + e)));
  function pintaDoc() { $('#doc-visor').textContent = docFmt(dig); $('#doc-ok').disabled = !docValido(dig); }
  const teclas = (ids, extra) => ['1', '2', '3', '4', '5', '6', '7', '8', '9'].concat(extra).map((t) => '<button type="button" data-' + ids + '="' + t + '"' + (/^\D{2,}/.test(t) ? ' class="menor"' : '') + '>' + t + '</button>').join('');
  $('#doc-teclas').innerHTML = teclas('doc', ['Limpar', '0', '⌫']);
  $('#num-teclas').innerHTML = teclas('num', ['Fechar', '0', 'OK']);

  // ----- cobrança -----
  async function cobra(doc) {
    if (E.lendo || !E.comandas.length) return;
    E.lendo = true; E.doc = doc; fecha(); tela('pagando');
    $('#pg-roda').hidden = false; $('#pix-qr').hidden = true; $('#pg-cancelar').hidden = true;
    $('#pg-t').textContent = 'Um instante…'; $('#pg-m').textContent = '';
    try {
      const d = await api('/live/caixa-cobrar', { cartoes: E.comandas.map((c) => c.n), forma: E.forma, cpf: doc, esperado: total(), teste: TESTE ? 1 : undefined }, 30000);
      if (!d || !d.ok) {
        if (d && d.erro === 'mudou') { await rele(); aviso(d.mensagem); return; }
        throw new Error((d && d.mensagem) || 'Não consegui cobrar.');
      }
      E.pg = { id: d.id, via: d.via, total: d.total, cartoes: E.comandas.map((c) => c.n), pix_copia: d.pix_copia || '', pix_qr: d.pix_qr || '', forma: E.forma, desde: Date.now() };
      gravar('lf-autocaixa-pg', E.pg); acompanha();
    } catch (e) { bip(220); conta(); aviso(e && e.name === 'Error' ? e.message : 'Sem internet. Tente de novo.'); } finally { E.lendo = false; }
  }
  async function rele() {
    const antes = E.comandas.map((c) => c.n), novas = [];
    for (const n of antes) { try { const d = await api('/live/caixa-comanda?cartao=' + n); if (d && d.ok && d.total > 0) novas.push({ n, total: d.total, linhas: d.linhas || [] }); } catch (e) { /* sai da lista */ } }
    E.comandas = novas; conta();
  }
  function mostraPagando() {
    const p = E.pg; tela('pagando');
    const pix = p.via === 'pix';
    $('#pg-roda').hidden = pix; $('#pix-qr').hidden = !pix; if (pix) $('#pix-qr').src = 'data:image/png;base64,' + p.pix_qr;
    $('#pg-t').textContent = pix ? 'Pague com Pix' : 'Pague na maquininha';
    $('#pg-m').textContent = real(p.total) + (pix ? ' · abra o app do seu banco e leia o QR Code' : p.forma === 'pix' ? ' · leia o QR Code na maquininha' : ' · ' + (p.forma === 'credito' ? 'crédito' : 'débito') + ': aproxime, insira ou passe o cartão');
    $('#pg-cancelar').hidden = false; $('#pg-cancelar').disabled = false; $('#pg-cancelar').textContent = 'Cancelar pagamento'; delete $('#pg-cancelar').dataset.forca;
  }
  let ciclo = 0;
  function acompanha() {
    mostraPagando(); clearTimeout(ciclo);
    const vez = async () => {
      if (!E.pg) return;
      try { const d = await api('/live/caixa-status', { id: E.pg.id }); if (d && d.ok && d.status !== 'cobrando') return termina(d.status); } catch (e) { /* sem internet: segue tentando */ }
      if (E.pg) ciclo = setTimeout(vez, 2500);
    };
    ciclo = setTimeout(vez, 2000);
  }
  function termina(status) {
    clearTimeout(ciclo); if (!E.pg) return;
    const p = E.pg; E.pg = null; try { localStorage.removeItem('lf-autocaixa-pg'); } catch (e) { /* ok */ }
    if (status === 'recusado' || status === 'cancelado') {
      bip(220);
      if (!E.comandas.length) return inicio();
      conta(); aviso(status === 'recusado' ? 'Pagamento não aprovado. Tente de novo.' : 'Pagamento cancelado.'); return;
    }
    const ok = status === 'pago';
    bip(ok ? 1175 : 220);
    $('#fim-selo').textContent = ok ? '✓' : '!'; $('#fim-selo').classList.toggle('alerta', !ok);
    $('#fim-t').textContent = ok ? 'Pagamento aprovado' : 'Chame um atendente';
    const quais = (p.cartoes.length > 1 ? 'Comandas ' : 'Comanda ') + nomes(p.cartoes);
    $('#fim-m').textContent = ok ? quais + (p.cartoes.length > 1 ? ' pagas' : ' paga') + ' · ' + real(p.total) + '. Entregue o cartão na saída e bom apetite!'
      : quais + ' · ' + real(p.total) + '. Precisamos conferir o pagamento. Não pague de novo antes de falar com o atendente.';
    zera(); tela('fim');
    // o aviso para chamar o atendente não some sozinho
    if (!ok) return;
    // aprovado: o Live comemora com confete (a mesma do totem) e a tela volta sozinha
    if (window.LiveApp && window.LiveMascote) {
      window.LiveApp.comemorar({ titulo: 'Pagamento aprovado!', valor: real(p.total), sub: quais + (p.cartoes.length > 1 ? ' pagas' : ' paga') + '. Entregue o cartão na saída e bom apetite!', ms: 9000 })
        .then(() => { if (E.tela === 'fim') inicio(); });
    } else setTimeout(() => { if (E.tela === 'fim' && !E.comandas.length && Date.now() - E.mexeu > 7500) inicio(); }, 8000);
  }
  async function cancelaPg() {
    if (!E.pg) return;
    const b = $('#pg-cancelar'), forca = b.dataset.forca === '1'; b.disabled = true; b.textContent = 'Cancelando…';
    try {
      const d = await api('/live/caixa-cancelar', { id: E.pg.id, forca: forca ? 1 : undefined }, 30000);
      if (d && d.ok && d.status !== 'cobrando') return termina(d.status);
      // a maquininha diz que está processando e pode ter travado: o segundo toque cancela mesmo assim
      b.dataset.forca = '1'; b.disabled = false; b.textContent = 'Cancelar mesmo assim';
      aviso('Olhe a maquininha: se ela não estiver cobrando, toque em Cancelar mesmo assim.'); return;
    } catch (e) { aviso('Sem internet. Tente cancelar de novo.'); }
    b.disabled = false; b.textContent = forca ? 'Cancelar mesmo assim' : 'Cancelar pagamento';
  }

  // ----- toques e leitor -----
  /* há leitor que manda cada letra pelo número dela (Alt + teclado numérico): "LFC0001" chega como 76706748484849 */
  function traduz(cod) {
    const d = String(cod || '');
    if (!/^\d{14,}$/.test(d)) return d;
    let i = 0, txt = '';
    while (i < d.length) {
      const n = d[i] === '1' ? 3 : d[i] === '0' ? (d[i + 1] === '0' ? 4 : 3) : 2, c = Number(d.slice(i, i + n));
      i += n;
      if (c >= 32 && c <= 126) txt += String.fromCharCode(c);   // o Enter (13) e o Tab (9) no fim ficam de fora
    }
    return /LFC\d{4}|autocaixa\.html/i.test(txt) ? txt : d;   // número comum continua número
  }
  function bipou(cod) {
    const txt = traduz(String(cod || '').trim()), m = CARTAO.exec(txt);
    if (m) { cartao(parseInt(m[1], 10)); return; }
    const lk = /autocaixa\.html/i.test(txt) && doLink(txt);
    if (lk) { liga(lk); return; }
    if (INFO) { bip(220); aviso('Li um código que não é de comanda: ' + txt.slice(-32)); }
  }
  function liga(lk) { gravar('lf-autocaixa', lk); location.replace(location.pathname + (TESTE ? '?teste=1' : '')); }
  function ligaDe(v) { const lk = doLink(v); if (lk) liga(lk); else aviso('Esse link não serve. Copie de novo no painel.'); }
  let num = '';
  const abreNum = () => { num = ''; $('#num-visor').textContent = ''; fecha(); $('#j-num').hidden = false; };
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); E.mexeu = Date.now(); if (!b) return;
    const d = b.dataset, id = b.id;
    if (d.forma) { E.forma = d.forma; dig = ''; pintaDoc(); $('#j-doc').hidden = false; }
    else if (d.tira) tira(Number(d.tira));
    else if (d.doc) { dig = d.doc === 'Limpar' ? '' : d.doc === '⌫' ? dig.slice(0, -1) : (dig + d.doc).slice(0, 14); pintaDoc(); }
    else if (d.num) { if (d.num === 'Fechar') fecha(); else if (d.num === 'OK') { const n = parseInt(num, 10) || 0; if (n) { fecha(); cartao(n); } } else { num = (num + d.num).slice(-4); $('#num-visor').textContent = num; } }
    else if (id === 'digitar' || id === 'juntar-digitar') abreNum();
    else if (id === 'mais-nao') conta();
    else if (id === 'mais-sim') { tela('juntar'); pintaJuntar(); }
    else if (id === 'juntar-ok') conta();
    else if (id === 'conta-mais') { tela('juntar'); pintaJuntar(); }
    else if (id === 'juntar-sair' || id === 'conta-sair' || id === 'fim-ok') inicio();
    else if (id === 'doc-x') fecha();
    else if (id === 'doc-ok') cobra(dig);
    else if (id === 'doc-sem') cobra('');
    else if (id === 'pg-cancelar') cancelaPg();
    else if (id === 'ligar-ok') ligaDe($('#ligar-link').value);
    if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();   // o Enter do leitor não pode "apertar" o último botão
  });
  // leitor de mão = teclado rápido. Há leitor que não manda Enter no fim: com o código já completo, a pausa basta.
  let buf = '', ultima = 0, pausa = 0;
  const leu = () => { clearTimeout(pausa); const c = buf; buf = ''; bipou(c); };
  document.addEventListener('keydown', (ev) => {
    if (ev.target.tagName === 'INPUT') { if (ev.key === 'Enter') { ev.preventDefault(); ligaDe(ev.target.value); } return; }
    if (ev.ctrlKey && ev.key.toLowerCase() === 'j') { ev.preventDefault(); return; }   // fim de linha de alguns leitores abriria os downloads
    const t = Date.now();
    if (ev.key === 'Alt') { ev.preventDefault(); return; }   // senão o Alt do leitor abriria o menu do navegador
    if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); if (buf.length >= 5 && t - ultima < 600) leu(); else buf = ''; return; }
    if (ev.key.length === 1) {
      if (t - ultima > 500) buf = '';
      buf += ev.key; ultima = t;
      clearTimeout(pausa); pausa = setTimeout(() => { if (/LFC\d{4}/i.test(traduz(buf))) leu(); }, 400);
    }
  }, true);
  // 5 toques no nome da loja: ligar a outra loja
  let toques = [];
  ['#marca', '#ini-logo'].forEach((q) => $(q).addEventListener('click', () => {
    const t = Date.now(); toques = toques.filter((x) => t - x < 3000).concat(t);
    if (toques.length >= 5 && E.tela === 'inicio') { toques = []; $('#ligar-link').value = ''; tela('ligar'); }
  }));
  // cliente foi embora no meio: a tela volta para o início
  setInterval(() => { if ((E.tela === 'conta' || E.tela === 'juntar' || (E.tela === 'inicio' && E.comandas.length)) && Date.now() - E.mexeu > 90000) inicio(); }, 5000);

  async function carrega() {
    const d = await api('/live/caixa-info');
    if (!d || !d.ok) { const er = new Error((d && d.mensagem) || 'Não consegui carregar a loja.'); er.link = d && d.erro === 'chave'; throw er; }
    INFO = d;
    logo($('#marca'), d); logo($('#ini-logo'), d); fundo(d.cli, d.video);
    $('#teste').hidden = !(TESTE || d.simulado);
  }
  // o Live espiando no canto (o movimento de entrar e sair é do CSS); pisca quando aparece
  if (window.LiveMascote) {
    try {
      const live = window.LiveMascote.criar($('#espia'), { sombra: false });
      setTimeout(function pisca() { if (E.tela === 'inicio') { try { live.gesto('piscadinha'); } catch (e) { /* segue */ } } setTimeout(pisca, 9000); }, 2500);
    } catch (e) { /* sem personagem, a tela funciona igual */ }
  }
  (async function comeca() {
    if (!LIGA) { tela('ligar'); return; }
    try { await carrega(); } catch (e) {
      if (e && e.link) { tela('ligar'); aviso(e.message); return; }
      $('#carga-m').textContent = (e && e.name === 'Error' && e.message) || 'Sem internet. Vou tentar de novo.'; setTimeout(comeca, 8000); return;
    }
    // havia um pagamento em andamento quando a tela fechou: acompanha até o fim
    const p = ler('lf-autocaixa-pg');
    if (p && p.id && Date.now() - p.desde < 40 * 60000) { E.pg = p; acompanha(); } else inicio();
    setInterval(async () => { if (E.tela !== 'inicio') return; try { await carrega(); } catch (e) { /* tenta depois */ } }, 120000);
  })();
})();
