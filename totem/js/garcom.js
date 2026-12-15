/* Tela do garçom da balança (garcom.html): bipa o cartão da comanda, pesa o prato na tela grande, responde "Quer bebida?"
   (sim abre as bebidas; não lança na hora) e volta para o início.
   - Peso: programa do LiveFood neste computador (Windows), GET http://127.0.0.1:17865/balanca/peso. No app do Android não há
     balança: a tela lança só as bebidas.
   - Loja e preços: GET /live/balanca e /food/cardapio. Lançamento: POST /live/balanca-pedido com garcom:1 (Worker 507).
   Demonstração sem balança: ...&teste=1 (tecla P põe um prato de mentira, R retira). */
(function () {
  'use strict';
  const API = 'https://giro-os-api.nucleofull.workers.dev', BAL = 'http://127.0.0.1:17865';
  const Q = new URLSearchParams(location.search), TESTE = Q.get('teste') === '1';
  const NO_ANDROID_APP = /LiveFoodGarcom/.test(navigator.userAgent);
  const CARTAO = /LFC0*(\d{1,4})$/i;
  const NA_BALANCA = 0.03;
  const $ = (s) => document.querySelector(s);
  const real = (v) => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',');
  const kgTxt = (v) => (Number(v) || 0).toFixed(3).replace('.', ',');
  const r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ler = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem armazenamento */ } };

  // ----- ligação com a loja: o link do painel vale mais que o guardado neste aparelho -----
  function doLink(txt) {
    try {
      const u = new URL(String(txt || '').trim(), location.href);
      const loja = String(u.searchParams.get('loja') || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40), k = String(u.searchParams.get('k') || '').replace(/[^a-f0-9]/g, '').slice(0, 64);
      return loja && k ? { loja, k } : null;
    } catch (e) { return null; }
  }
  let LIGA = doLink(location.href);
  if (LIGA) gravar('lf-garcom', LIGA); else LIGA = ler('lf-garcom');

  let BALCFG = null, AGORA = { preco: 0 }, MODOS = [], CLI = '', NOME = '', BEBIDAS = [], BARRAS = {};
  const E = { tela: 'carga', card: 0, beb: {}, ja: null, env: '', modo: '', enviando: false, mexeu: 0,
    kg: 0, semPeso: 0, qtd: 1, online: false, falhas: 0, msgBal: '', kgAnt: 0, fixo: 0, travado: false, simKg: null };

  function tela(t) {
    E.tela = t; E.mexeu = Date.now();
    document.querySelectorAll('.tela').forEach((s) => s.classList.toggle('on', s.id === 't-' + t));
    $('#teclado').hidden = true;
  }
  let toastT = 0;
  function aviso(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 4500); }
  let actx = null;
  function bip(f) { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.resume) actx.resume(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = f; g.gain.value = .08; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + .12); } catch (e) { /* sem som */ } }

  async function buscar(url, opc, ms) {
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms || 12000);
    try { const r = await fetch(url, Object.assign({ cache: 'no-store', signal: ctrl.signal }, opc || {})); return await r.json(); }
    finally { clearTimeout(t); }
  }
  const comPromo = (v, pm) => (pm && pm.valor && v > 0 ? Math.max(0, r2(pm.tipo === 'pct' ? v * (1 - pm.valor / 100) : v - pm.valor)) : v);

  // ----- loja, preços e bebidas -----
  async function carrega() {
    const q = 'loja=' + encodeURIComponent(LIGA.loja) + '&k=' + encodeURIComponent(LIGA.k);
    const d = await buscar(API + '/live/balanca?' + q);
    if (!d || !d.ok) { const er = new Error((d && d.mensagem) || 'Não consegui carregar a loja.'); er.link = d && d.erro === 'chave'; throw er; }
    BALCFG = d.bal; AGORA = d.agora || { preco: d.bal.precoKg }; MODOS = d.modos || []; BARRAS = d.barras || {}; CLI = d.cli || LIGA.loja; NOME = d.nome || '';
    const m = await buscar(API + '/food/cardapio/' + encodeURIComponent(CLI));
    if (!m || !m.ok) throw new Error('Não consegui carregar as bebidas.');
    const cats = BALCFG.bebCats || [], ordemCat = (m.cats || []).map((c) => c.id);
    BEBIDAS = Object.values(m.produtos || {}).map((p, i) => Object.assign({ _i: i }, p))
      .filter((p) => cats.indexOf(p.cat) >= 0 && p.preco > 0 && !(p.tamanhos && p.tamanhos.length) && !(p.sabores && p.sabores.length))
      .sort((a, b) => (ordemCat.indexOf(a.cat) - ordemCat.indexOf(b.cat)) || ((a.ordem == null ? a._i : a.ordem) - (b.ordem == null ? b._i : b.ordem)))
      .map((p) => ({ id: p.id, nome: p.nome, preco: comPromo(Number(p.preco), p.promo), foto: p.foto ? API + '/food/foto/' + encodeURIComponent(CLI) + '/' + encodeURIComponent(p.id) + '?v=' + (Number(p.v) || 0) : '' }));
    pintaGrade();
    const logo = m.cfg && m.cfg.logo, marca = $('#marca');
    marca.textContent = NOME || 'LiveFood Garçom';
    if (logo) { const im = new Image(); im.alt = NOME; im.onload = () => { marca.textContent = ''; marca.appendChild(im); }; im.src = API + '/food/foto/' + encodeURIComponent(CLI) + '/_logo?v=' + (m.cfg.v || 0); }
  }
  function pintaGrade() {
    $('#grade').innerHTML = BEBIDAS.map((p) => '<button type="button" class="beb" data-add="' + esc(p.id) + '">' + (p.foto ? '<img alt="" loading="lazy" src="' + esc(p.foto) + '">' : '<div class="sem">🥤</div>') + '<b>' + esc(p.nome) + '</b><span>' + real(p.preco) + '</span><i>+ Adicionar</i><em hidden></em></button>').join('');
    const v = $('#vazio'); v.hidden = BEBIDAS.length > 0;
    v.textContent = 'Nenhuma bebida para mostrar. No painel, menu Balança, marque as categorias de bebida.';
  }

  // ----- preço do prato (a mesma conta do servidor) -----
  const prato = () => ((BALCFG && BALCFG.pratos) || []).find((p) => p.n === BALCFG.prato) || { g: 0, nome: '' };
  const livre = () => (AGORA.livre > 0 ? AGORA.livre : (BALCFG && BALCFG.max > 0 ? BALCFG.max : 0));
  const modos = () => (MODOS.length ? MODOS : [{ id: '', nome: 'Buffet por quilo', tipo: livre() > 0 ? 'teto' : 'kg', preco: AGORA.preco, valor: livre(), acimaG: 0, g: prato().g, principal: 1 }]);
  const modo = () => { const l = modos(); return l.find((m) => m.id === E.modo) || l.find((m) => m.principal) || l[0]; };
  // texto do preço de cada botão (modalidade)
const regraTxt = (m) => m.tipo === 'fixo' ? real(m.valor) + ' fixo' : m.tipo === 'teto' && m.valor > 0 ? real(m.preco) + '/kg, até ' + real(m.valor) : m.tipo === 'acima' && m.acimaG > 0 ? real(m.preco) + '/kg, acima de ' + m.acimaG + ' g ' + real(m.valor) : real(m.preco) + ' o quilo';
const botoesModo = () => modos().map((m) => '<button type="button" data-modo="' + esc(m.id) + '"' + (m.id === modo().id ? ' class="on"' : '') + '><b>' + esc(m.nome) + '</b><small>' + esc(regraTxt(m)) + '</small></button>').join('');
const liquido = (kg) => Math.max(0, r3(kg - modo().g / 1000));
  const fixou = (liq) => { const m = modo(); return m.tipo === 'fixo' || (m.tipo === 'teto' && m.valor > 0 && r2(liq * m.preco) > m.valor) || (m.tipo === 'acima' && Math.round(liq * 1000) > m.acimaG); };
  const valorDe = (liq) => r2((fixou(liq) ? modo().valor : liq * modo().preco) * (E.semPeso ? E.qtd : 1));   // valor fixo sem pesar: vezes a quantidade (1 a 9 pessoas)
  const totalBeb = () => Object.keys(E.beb).reduce((s, id) => { const p = BEBIDAS.find((b) => b.id === id); return s + (p ? p.preco * E.beb[id] : 0); }, 0);
  // tem comida na balança que ainda não entrou na conta (peso parado não saiu)
  const pesando = () => !E.travado && !E.fixo && E.online && E.kg >= NA_BALANCA && liquido(E.kg) * 1000 >= (BALCFG.minG || 0);

  // ----- desenho do pedido -----
  let marcaPrato = '', marcaPeso = '';
  // tela grande de pesagem, a primeira depois do cartão
  function pintaPeso() {
    const liq = E.fixo ? liquido(E.fixo) : 0, v = E.fixo ? valorDe(liq) : 0, temBeb = BEBIDAS.length > 0;
    const marca = JSON.stringify([E.fixo, v, E.modo, E.qtd, pesando(), E.online, E.msgBal, E.kg >= NA_BALANCA, E.travado, E.enviando, temBeb]);
    if (marca === marcaPeso) return;
    marcaPeso = marca;
    $('#ps-caixa').classList.toggle('tem', !!E.fixo);
    $('#ps-t').hidden = !!E.fixo; $('#ps-kg').hidden = $('#ps-v').hidden = !E.fixo;
    $('#ps-qtd').hidden = !E.semPeso; if (E.semPeso) { $('#q-n').textContent = E.qtd; $('#q-t').textContent = E.qtd > 1 ? 'pessoas' : 'pessoa'; }
 $('#ps-kg').textContent = E.semPeso ? modo().nome : kgTxt(liq) + ' kg'; $('#ps-v').textContent = real(v);
    const antes = E.travado && E.kg >= NA_BALANCA;
    $('#ps-t').textContent = !E.online ? 'Sem balança' : antes ? 'Retire o prato anterior' : E.kg >= NA_BALANCA ? 'Pesando…' : 'Coloque o prato na balança';
    $('#ps-m').textContent = E.fixo ? (fixou(liq) ? modo().nome + ': valor fixo' : real(modo().preco) + ' o quilo')
      : !E.online ? (E.msgBal || 'A balança não está respondendo.') : antes ? 'Depois coloque o prato desta comanda.' : 'O peso e o preço entram sozinhos.';
    $('#ps-lado').hidden = !(MODOS.length > 1); $('#ps-lado').innerHTML = MODOS.length > 1 ? botoesModo() : '';
    $('#ps-perg').hidden = !E.fixo;
    $('#ps-q').hidden = $('#ps-sim').hidden = !temBeb;
    $('#ps-nao').textContent = E.enviando ? 'Lançando…' : temBeb ? 'Não, lançar' : 'Lançar na comanda ' + E.card;
    $('#ps-nao').disabled = $('#ps-sim').disabled = E.enviando;
    $('#ps-sobeb').hidden = !!E.fixo || !temBeb;
  }
  function bebidas() { tela('pedido'); marcaPrato = ''; $('#esq').scrollTop = 0; pinta(); }
  function pinta() {
    if (E.tela === 'peso') return pintaPeso();
    if (E.tela === 'inicio') $('#ini-m').textContent = E.travado && E.kg >= NA_BALANCA ? 'Retire o prato anterior da balança e passe o próximo cartão.' : 'Passe o cartão no leitor para começar.';
    if (E.tela !== 'pedido') return;
    const liq = E.fixo ? liquido(E.fixo) : 0, v = E.fixo ? valorDe(liq) : 0, bloco = $('#prato');
    const marca = JSON.stringify([E.fixo, v, E.modo, E.qtd, pesando(), E.online, E.kg >= NA_BALANCA, E.travado, NO_ANDROID_APP]);
    if (marca !== marcaPrato) {
      marcaPrato = marca;
      bloco.hidden = NO_ANDROID_APP; bloco.classList.toggle('tem', !!E.fixo);
      const chips = MODOS.length > 1 ? '<div id="modos">' + botoesModo() + '</div>' : '';
      bloco.innerHTML = (E.fixo
        ? '<div class="l1"><b>' + (E.semPeso ? 'Fixo' + (E.qtd > 1 ? ' x' + E.qtd : '') : kgTxt(liq) + ' kg') + '</b><strong>' + real(v) + '</strong><button type="button" id="prato-x" aria-label="Tirar o prato da conta">✕</button></div><small>' + (fixou(liq) ? esc(modo().nome) + ': valor fixo' : real(modo().preco) + ' o quilo') + '</small>'
        : E.travado && E.kg >= NA_BALANCA ? '<small>Este prato não entra na conta. Retire da balança para pesar de novo.</small>'
        : E.online && E.kg >= NA_BALANCA ? '<small>Pesando…</small>'
        : '<small>' + (E.online ? 'Coloque o prato na balança (ou lance só as bebidas).' : 'Sem balança: dá para lançar só as bebidas.') + '</small>') + chips;
    }
    const ids = Object.keys(E.beb);
    $('#itens').innerHTML = ids.map((id) => { const p = BEBIDAS.find((b) => b.id === id); return '<div class="lin"><div class="n">' + esc(p.nome) + '<small>' + real(p.preco * E.beb[id]) + '</small></div><button type="button" class="menos" data-menos="' + esc(id) + '" aria-label="Tirar um">−</button><u>' + E.beb[id] + '</u><button type="button" class="mais" data-add="' + esc(id) + '" aria-label="Mais um">+</button></div>'; }).join('');
    document.querySelectorAll('.beb').forEach((b) => { const q = E.beb[b.dataset.add] || 0, em = b.querySelector('em'); b.classList.toggle('tem', q > 0); em.hidden = !q; em.textContent = q; });
    $('#tot-v').textContent = real(v + totalBeb());
    const bt = $('#lancar');
    bt.disabled = E.enviando || pesando() || (!E.fixo && !ids.length);
    bt.textContent = E.enviando ? 'Lançando…' : pesando() ? 'Aguarde o peso…' : 'Lançar na comanda ' + E.card;
  }

  // ----- ações -----
  async function mostraJa(n) {
    const escreve = (t) => document.querySelectorAll('.ja').forEach((el) => { el.textContent = t; }); escreve('');
    try {
      const d = await buscar(API + '/live/balanca-comanda?loja=' + encodeURIComponent(LIGA.loja) + '&k=' + encodeURIComponent(LIGA.k) + '&cartao=' + n, null, 8000);
      const tem = d && d.ok ? r2(d.total + pendente(n)) : 0;
      if (d && d.ok && E.card === n) escreve(tem > 0 ? 'Já tem na comanda: ' + real(tem) : 'Comanda vazia');
    } catch (e) { /* sem a informação, segue */ }
  }
  function zera() { E.beb = {}; E.fixo = 0; E.semPeso = 0; E.qtd = 1; E.env = ''; E.modo = ''; E.card = 0; marcaPrato = ''; marcaPeso = ''; }
  function cartao(n) {
    if (!n || !BALCFG || E.enviando) return;
    if (E.tela === 'pedido' || E.tela === 'peso') {
      if (n === E.card) return;
      if (Object.keys(E.beb).length || E.fixo) { bip(220); aviso('Lance ou cancele a comanda ' + E.card + ' antes de passar outro cartão.'); return; }
    }
    bip(880); zera(); E.card = n; tela(NO_ANDROID_APP ? 'pedido' : 'peso');   // no Android não há balança: direto nas bebidas
    $('#com-n').textContent = 'Comanda ' + n; $('#ps-n').textContent = 'Comanda ' + n; $('#esq').scrollTop = 0;
    mostraJa(n); pinta();
  }
  function cancela() { if (E.enviando) return; if (E.fixo) E.travado = true; zera(); tela('inicio'); pinta(); }
  function soma(id, n) {
    if (E.enviando || E.tela !== 'pedido' || !BEBIDAS.some((b) => b.id === id)) return false;
    const q = Math.max(0, Math.min(20, (E.beb[id] || 0) + n));
    if (q && !E.beb[id] && Object.keys(E.beb).length >= 20) { aviso('São muitas bebidas de uma vez. Lance esta parte e passe o cartão de novo.'); return false; }
    if (q) E.beb[id] = q; else delete E.beb[id];
    E.mexeu = Date.now(); E.env = ''; pinta(); return true;
  }
  // ----- lançamento instantâneo: a tela libera na hora e o envio segue por trás -----
  // O que ainda não chegou ao servidor fica guardado no aparelho (sobrevive a fechar o app). O "env" impede lançar duas vezes.
  const ESPERA_MAX = 5 * 60000;   // passou disso sem enviar, para e pergunta: o cartão já pode estar com outro cliente
  let FILA = ler('lf-garcom-fila') || [], mandando = false, filaT = 0;
  const guardaFila = () => gravar('lf-garcom-fila', FILA);
  const falhou = () => FILA.find((x) => x.erro);
  const pendente = (n) => FILA.reduce((t, x) => t + (x.n === n && !x.erro ? x.valor : 0), 0);
  function pintaFila() {
    const esperando = FILA.filter((x) => !x.erro), lentos = esperando.filter((x) => x.tentou), el = $('#fila');
    el.hidden = !lentos.length;
    el.textContent = lentos.length ? 'Sem internet: ' + (lentos.length > 1 ? lentos.length + ' lançamentos ainda não entraram' : 'a comanda ' + lentos[0].n + ' ainda não entrou') + ' no caixa' : '';
    const f = falhou(); $('#falha').hidden = !f;
    if (f) { $('#falha-t').textContent = 'A comanda ' + f.n + ' NÃO foi lançada'; $('#falha-m').textContent = f.erro + ' Valor: ' + real(f.valor) + (f.resumo ? ' (' + f.resumo + ')' : '') + '.'; $('#falha-de').hidden = !f.repete; }
  }
  async function envia() {
    if (mandando) return;
    mandando = true; clearTimeout(filaT);
    let x;
    while ((x = FILA.find((y) => !y.erro))) {
      if (Date.now() - x.desde > ESPERA_MAX) { x.erro = 'Ficou sem internet por muito tempo.'; x.repete = true; guardaFila(); bip(220); continue; }
      pintaFila();
      let d = null, http = 0;
      const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 20000);
      try {
        const r = await fetch(API + '/live/balanca-pedido', { method: 'POST', cache: 'no-store', signal: ctrl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(x.corpo) });
        http = r.status; d = await r.json();
      } catch (e) { /* sem internet */ } finally { clearTimeout(t); }
      if (d && d.ok && d.cartao) FILA = FILA.filter((y) => y !== x);
      else if (d && ((http >= 400 && http < 500) || d.ok)) { x.erro = d.ok ? 'O servidor não aceita a tela do garçom.' : (d.mensagem || 'O servidor recusou.'); x.repete = false; bip(220); }
      else { if (!x.tentou) bip(220); x.tentou = true; guardaFila(); break; }   // sem internet ou servidor fora: tenta de novo já já
      guardaFila();
    }
    mandando = false; pintaFila();
    if (FILA.some((y) => !y.erro)) filaT = setTimeout(envia, 3000);
  }
  function lanca() {
    if ((E.tela !== 'pedido' && E.tela !== 'peso') || pesando()) return;
    const bebidas = Object.keys(E.beb).map((id) => ({ p: id, qty: E.beb[id] }));
    if (!E.fixo && !bebidas.length) return;
    const n = E.card, comPrato = !!E.fixo, valor = r2((comPrato ? valorDe(liquido(E.fixo)) : 0) + totalBeb());
    const env = 'gc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const resumo = [comPrato ? (E.semPeso ? modo().nome + (E.qtd > 1 ? ' x' + E.qtd : '') : kgTxt(liquido(E.fixo)) + ' kg') : ''].concat(Object.keys(E.beb).map((id) => { const p = BEBIDAS.find((b) => b.id === id); return E.beb[id] + 'x ' + (p ? p.nome : 'bebida'); })).filter(Boolean).join(', ');
    FILA.push({ n, valor, resumo, desde: Date.now(), corpo: { loja: LIGA.loja, k: LIGA.k, garcom: 1, cartao: n, kg: comPrato ? E.fixo : 0, imediato: E.semPeso ? 1 : undefined, qtd: E.semPeso && E.qtd > 1 ? E.qtd : undefined, soBebida: comPrato ? undefined : 1, modo: comPrato && MODOS.length ? modo().id : undefined, bebidas, env } });
    guardaFila();
    if (comPrato) E.travado = true;
    $('#fim-t').textContent = 'Lançado na comanda ' + n;
    $('#fim-m').textContent = real(valor);
    zera(); tela('fim'); bip(1175);
    envia();
  }
  function bipou(cod) {
    const txt = String(cod || '').trim(), m = CARTAO.exec(txt);
    if (m) { cartao(parseInt(m[1], 10)); return; }
    const lk = /garcom\.html/i.test(txt) && doLink(txt);
    if (lk) { liga(lk); return; }
    if (E.tela !== 'pedido' && E.tela !== 'peso') return;
    const norm = (c) => String(c || '').replace(/[^0-9A-Za-z]/g, '').replace(/^0+/, '').toUpperCase();
    const id = Object.keys(BARRAS).find((k) => norm(BARRAS[k]) === norm(txt) && BEBIDAS.some((b) => b.id === k));
    if (id) { if (E.tela === 'peso') bebidas(); if (soma(id, 1)) bip(880); } else { bip(220); aviso('Não achei esse código entre as bebidas.'); }
  }
  function liga(lk) { gravar('lf-garcom', lk); location.replace(location.pathname + (TESTE ? '?teste=1' : '')); }

  // ----- balança -----
  async function lePeso() {
    if (E.simKg !== null) { E.online = true; E.kg = E.simKg; E.kgAnt = E.kg; return true; }
    if (NO_ANDROID_APP) return false;
    try {
      const d = await buscar(BAL + '/balanca/peso', null, 1500);
      E.falhas = 0; E.online = !!d.ok; const kg = d.ok ? Number(d.kg) || 0 : 0;
      const parado = !!d.estavel || (d.ok && kg === E.kgAnt); E.kgAnt = kg; E.kg = kg;
      E.msgBal = d.ok ? '' : (d.mensagem || 'A balança não respondeu.');
      // balança que voltou sem preço, com a tara gravada nela: não dá para confiar no peso
      if (d.ok && d.preco === 0 && kg >= NA_BALANCA && BALCFG && modo().g === 0) { E.online = false; E.msgBal = 'Digite o preço do quilo na balança e aperte F e 7.'; return false; }
      return parado;
    } catch (e) {
      if (E.online && ++E.falhas < 8) return false;
      E.online = false; E.kg = 0; E.msgBal = TESTE ? '' : 'Balança não encontrada neste computador.'; return false;
    }
  }
  async function ciclo() {
    const parado = await lePeso();
    if (BALCFG) {
      if (E.online && E.kg < NA_BALANCA) E.travado = false;
      const atendendo = E.tela === 'pedido' || E.tela === 'peso';
      if (atendendo && !E.enviando && !E.travado && E.online && parado && E.kg >= NA_BALANCA && liquido(E.kg) * 1000 >= (BALCFG.minG || 0) && (!E.fixo || Math.abs(E.kg - E.fixo) >= 0.005)) { E.fixo = E.kg; E.env = ''; E.mexeu = Date.now(); bip(660); }
      // comanda aberta e esquecida, sem nada escolhido: volta para o início
      if (atendendo && !E.enviando && !E.fixo && !Object.keys(E.beb).length && E.kg < NA_BALANCA && Date.now() - E.mexeu > 60000) cancela();
      if (E.tela === 'fim' && Date.now() - E.mexeu > 1500) tela('inicio');
    }
    const s = $('#bal-sit'); s.hidden = NO_ANDROID_APP || !BALCFG; s.className = E.online ? 'ok' : E.msgBal ? 'erro' : '';
    s.querySelector('span').textContent = E.online ? 'Balança: ' + kgTxt(E.kg) + ' kg' : E.msgBal || 'Sem balança';
    pinta();
    setTimeout(ciclo, 300);
  }

  // ----- toques e leitor -----
  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.add) { if (soma(b.dataset.add, 1)) bip(880); }
    else if (b.dataset.menos) soma(b.dataset.menos, -1);
    else if (b.dataset.modo !== undefined) {
 E.modo = b.dataset.modo; E.env = '';
 const nm = modos().find((m) => m.id === E.modo);   // botão de valor fixo com 'imprimir ao tocar': vale o valor do botão, sem pesar (Worker 484)
 E.qtd = 1;
 if (nm && nm.imp && nm.tipo === 'fixo' && nm.valor > 0) { E.semPeso = 1; E.fixo = 0.001; } else if (E.semPeso) { E.semPeso = 0; E.fixo = 0; }
 pinta();
 }
    else if (b.dataset.qtd !== undefined) { if (E.semPeso) { E.qtd = Math.max(1, Math.min(9, E.qtd + Number(b.dataset.qtd))); E.env = ''; pinta(); } }
 else if (b.id === 'prato-x') { E.fixo = 0; E.semPeso = 0; E.qtd = 1; E.travado = true; E.env = ''; pinta(); }
    else if (b.id === 'lancar' || b.id === 'ps-nao') lanca();
    else if (b.id === 'falha-ok') { FILA = FILA.filter((x) => x !== falhou()); guardaFila(); pintaFila(); }
    else if (b.id === 'falha-de') { const f = falhou(); if (f) { delete f.erro; delete f.tentou; f.desde = Date.now(); guardaFila(); pintaFila(); envia(); } }
    else if (b.id === 'ps-sim' || b.id === 'ps-sobeb') bebidas();
    else if (b.id === 'cancelar' || b.id === 'ps-cancelar') cancela();
    else if (b.id === 'digitar') { dig = ''; $('#tc-visor').textContent = ''; $('#teclado').hidden = false; }
    else if (b.dataset.t) tecla(b.dataset.t);
    else if (b.id === 'ligar-ok') { const lk = doLink($('#ligar-link').value); if (lk) liga(lk); else aviso('Esse link não serve. Copie de novo no painel.'); }
    if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();   // o Enter do leitor não pode "apertar" o último botão
  });
  let dig = '';
  $('#tc-teclas').innerHTML = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Fechar', '0', 'OK'].map((t) => '<button type="button" data-t="' + t + '"' + (t === 'OK' ? ' class="ok"' : '') + (t === 'Fechar' ? ' style="font-size:18px"' : '') + '>' + t + '</button>').join('');
  function tecla(t) {
    if (t === 'Fechar') { $('#teclado').hidden = true; return; }
    if (t === 'OK') { const n = parseInt(dig, 10) || 0; if (n) { $('#teclado').hidden = true; cartao(n); } return; }
    dig = (dig + t).slice(-4); $('#tc-visor').textContent = dig;
  }
  // leitor (teclado muito rápido que termina com Enter)
  let buf = '', ultima = 0;
  document.addEventListener('keydown', (ev) => {
    if (ev.target.tagName === 'INPUT') { if (ev.key === 'Enter') { ev.preventDefault(); const lk = doLink(ev.target.value); if (lk) liga(lk); else aviso('Esse link não serve. Copie de novo no painel.'); } return; }
    const t = Date.now();
    if (ev.key === 'Enter') { if (buf.length >= 5 && t - ultima < 300) { ev.preventDefault(); bipou(buf); } buf = ''; return; }
    if (ev.key.length === 1) { if (t - ultima > 200) buf = ''; buf += ev.key; ultima = t; }
    if (TESTE) { if (ev.key === 'p' || ev.key === 'P') E.simKg = r3(0.3 + Math.random() * 0.6 + prato().g / 1000); if (ev.key === 'r' || ev.key === 'R') E.simKg = 0; }
  }, true);
  // 5 toques no nome da loja (canto de cima): ligar a outra loja
  let toques = [];
  $('#marca').addEventListener('click', () => {
    const t = Date.now(); toques = toques.filter((x) => t - x < 3000).concat(t);
    if (toques.length >= 5 && E.tela === 'inicio') { toques = []; tela('ligar'); $('#ligar-link').value = ''; }
  });

  (async function comeca() {
    if (!LIGA) { tela('ligar'); return; }
    try { await carrega(); } catch (e) {
      if (e && e.link) { tela('ligar'); aviso(e.message); return; }
      $('#carga-m').textContent = (e && e.name === 'Error' && e.message) || 'Sem internet. Vou tentar de novo.'; setTimeout(comeca, 8000); return;
    }
    if (!BALCFG.ativo) { $('#carga-m').textContent = 'A balança está desligada. Ligue no painel, no menu Balança.'; setTimeout(comeca, 20000); return; }
    tela('inicio'); ciclo(); pintaFila(); envia();
    // preço do quilo muda com o horário, bebida nova no cardápio: confere a cada 2 minutos, com a tela parada
    setInterval(async () => { if (E.tela !== 'inicio') return; try { await carrega(); } catch (e) { /* tenta depois */ } }, 120000);
  })();
})();
