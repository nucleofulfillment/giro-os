/* Tela da balança do buffet por quilo (buffet.html).
   - O peso vem do programa de impressão deste computador: GET http://127.0.0.1:17865/balanca/peso  ->  { ok, kg, estavel }.
   - A configuração (preço do quilo de agora, pratos, bebidas, vídeo, voz) vem do Worker: GET /live/balanca?loja=&k=
   - A pesagem vira pedido em POST /live/balanca-pedido: o servidor desconta o prato, calcula o valor e põe a comanda na impressora.
   Passos: espera -> pesando -> (modalidade?) -> (bebida?) -> enviando -> fim -> espera. A próxima pesagem só começa depois que o prato sai da balança.
   Comanda de cartão (opção da loja): o operador passa o cartão (QR "LFC0012") e a pesagem entra na conta dele; não sai papel.
   Teste sem servidor: buffet.html?teste=1 (com a balança de verdade; sem ela, as teclas P = põe um prato, R = retira). */
(function () {
  'use strict';
  const M = window.LIVEFOOD || {}, API = M.api || 'https://giro-os-api.nucleofull.workers.dev';
  const Q = new URLSearchParams(location.search), TESTE = Q.get('teste') === '1';
  const LOJA = M.codigo || '', KEY = (M.servidor && M.servidor.k) || '';
  const BAL = 'http://127.0.0.1:17865';
  const NO_PC = Q.get('pc') === '1';   // aberta pelo ícone LiveFood Balança: começa sozinha, sem tocar na tela
  let IMPRIME_AQUI = false;            // o programa deste computador diz se ele é só da balança: aí a comanda sai daqui, não da fila
  const $ = (s) => document.querySelector(s);
  const real = (v) => 'R$ ' + (Number(v) || 0).toFixed(2).replace('.', ',');
  const kgTxt = (v) => (Number(v) || 0).toFixed(3).replace('.', ',');
  const r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const NA_BALANCA = 0.03;      // acima disso há alguma coisa em cima da balança
  const ESPERA_RESPOSTA = 40000; // sem resposta na pergunta da bebida: fecha sozinho
  const CONTAGEM = 6;            // segundos da contagem antes de fechar sozinho
  const VOLTA_MS = 5000;         // depois da comanda, a tela volta sozinha para o início

  // ----- Live oficial (a mesma cabeça do totem) -----
  const LIVE = `<svg class="lv" viewBox="-110 -125 220 215" aria-hidden="true"><g class="lv-corpo">
    <g class="lv-antena"><path d="M-4,-76 L-27,-116" stroke="#FF5A00" stroke-width="10" stroke-linecap="round"/><path d="M4,-76 L27,-116" stroke="#FF5A00" stroke-width="10" stroke-linecap="round"/><rect x="-14" y="-84" width="28" height="15" rx="6" fill="#E84E00"/></g>
    <rect x="-30" y="64" width="60" height="18" rx="8" fill="#D44600"/>
    <rect x="-96" y="-74" width="192" height="148" rx="38" fill="url(#lv-cab)"/>
    <rect x="-96" y="-74" width="192" height="148" rx="38" fill="url(#lv-cab-lado)"/>
    <ellipse cx="-34" cy="-63" rx="48" ry="6" fill="#fff" opacity=".4"/>
    <rect x="-75" y="-59" width="150" height="118" rx="25" fill="url(#lv-moldura)"/>
    <rect x="-64" y="-49" width="128" height="98" rx="18" fill="url(#lv-tela)"/>
    <g class="lv-rosto" filter="url(#lv-brilho)" fill="#E9FCFF" stroke="#E9FCFF">
      <g class="lv-olhos" stroke="none"><rect x="-25.75" y="-18.75" width="14.5" height="20.5" rx="6"/><rect x="11.25" y="-18.75" width="14.5" height="20.5" rx="6"/></g>
      <path d="M-9,18 Q0,26 9,18" fill="none" stroke-width="3" stroke-linecap="round"/>
    </g></g></svg>`;
  document.querySelectorAll('.lv-aqui').forEach((e) => { e.innerHTML = LIVE; });

  // ----- configuração da loja -----
  let C = { ativo: 1, precoKg: 69.9, faixas: [], pratos: [{ n: 1, nome: 'Prato raso', g: 0 }], prato: 1, max: 0, minG: 20, bebida: 1, bebCats: [], frase: '', video: '', voz: 1 };
  let AGORA = { preco: 69.9, faixa: '' }, BARRAS = {}, VOZ_SERVIDOR = false, CLI = M.cli || '', NOME_LOJA = '';
  // cardápio cru (o cardapio.js guarda a cópia): categoria e código de barras de cada produto
  let CRU = {}; try { CRU = JSON.parse(localStorage.getItem('live-cardapio-' + LOJA) || '{}') || {}; } catch (e) { CRU = {}; }
  const PRODS = CRU.produtos || {};
  const prato = () => C.pratos.find((p) => p.n === C.prato) || { n: 0, nome: '', g: 0 };
  const normBarra = (c) => String(c || '').replace(/[^0-9A-Za-z]/g, '').replace(/^0+/, '').toUpperCase();

  // TEM_SENHA: a loja cadastrou senha para trocar o prato (a senha em si fica no servidor). SERVIDOR_312: o servidor já confere senha e aceita "teste".
  let TEM_SENHA = false, SERVIDOR_312 = false;
  let MODOS = [], ESPERA_MODO = 10, modosFeitos = '';   // (385) botões de modalidade que valem agora (vazio = a loja não usa)
  async function carregaConfig() {
    // demonstração aberta sem o link da loja: cardápio de exemplo e preços de exemplo
    if (TESTE && !(LOJA && KEY)) { const lv0 = parseFloat(String(Q.get('livre') || '').replace(',', '.')); if (lv0 > 0) AGORA.livre = lv0; BARRAS = {}; C.bebCats = (CRU.cats || []).filter((k) => /bebid|refri|suco|cervej|[aá]gua|drink/i.test(k.nome || '')).map((k) => k.id); Object.keys(PRODS).forEach((id) => { if (PRODS[id].barras) BARRAS[id] = PRODS[id].barras; }); return true; }
    // tela de verdade e demonstração pelo link da loja: a aparência, os preços, os pratos e as bebidas são os do painel
    const r = await fetch(`${API}/live/balanca?loja=${encodeURIComponent(LOJA)}&k=${encodeURIComponent(KEY)}`, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!d.ok) throw new Error(d.mensagem || (r.status === 404 ? 'O servidor ainda não conhece a balança (publique o Worker 310).' : 'Não consegui carregar a configuração da balança.'));
    C = d.bal; MODOS = d.modos || []; ESPERA_MODO = C.esperaSeg || 10; AGORA = d.agora || { preco: C.precoKg, faixa: '' }; BARRAS = d.barras || {}; VOZ_SERVIDOR = !!d.voz; CLI = d.cli || CLI; NOME_LOJA = d.nome || '';
    SERVIDOR_312 = d.temSenha !== undefined; TEM_SENHA = !!d.temSenha;
    if (TESTE && !(AGORA.preco > 0)) AGORA.preco = 69.9;   // demonstração de loja que ainda não informou o preço
    const lv = parseFloat(String(Q.get('livre') || '').replace(',', '.')); if (TESTE && lv > 0) AGORA.livre = lv;   // demonstração: ...&livre=49,90 mostra o buffet livre sem mexer na loja
    return true;
  }
  // bebidas por categoria, na ordem do cadastro (categorias na ordem do cardápio; produtos na ordem em que o cardápio os entrega)
  function bebidasPorCategoria() {
    const todos = Object.keys(PRODS).map((id, i) => Object.assign({ id, _i: i }, PRODS[id]))
      .filter((p) => C.bebCats.indexOf(p.cat) >= 0 && p.preco > 0 && !(p.tamanhos && p.tamanhos.length) && !(p.sabores && p.sabores.length))
      .sort((a, b) => ((a.ordem == null ? a._i : a.ordem) - (b.ordem == null ? b._i : b.ordem)) || a._i - b._i);
    return (CRU.cats || []).filter((k) => C.bebCats.indexOf(k.id) >= 0).map((k) => ({ id: k.id, nome: k.nome, itens: todos.filter((p) => p.cat === k.id) })).filter((g) => g.itens.length);
  }
  function pintaFixos() {
    $('#frase').textContent = C.frase || 'Coloque seu prato na balança';
    $('#preco-chip').hidden = MODOS.length > 0 || !(AGORA.preco > 0); $('#preco-v').textContent = real(AGORA.preco);
    $('#livre-chip').hidden = MODOS.length > 0 || !(livre() > 0); $('#livre-v').textContent = real(livre());
    const p = prato(); $('#prato-chip').hidden = !C.pratos.length; $('#prato-v').textContent = p.n ? ('0' + p.n).slice(-2) + ' · ' + p.nome : '';
    $('#selo-teste').hidden = !TESTE;
    const tela = $('#tela'), antigo = $('#fundo');
    const url = C.video && CLI ? `${API}/food/video/${encodeURIComponent(CLI)}/${C.video}` : '';
    if (!url) { if (antigo) antigo.remove(); if (tela.classList.contains('com-video')) { tela.classList.remove('com-video'); pintaLogo(); } }
    else if (!antigo || antigo.dataset.u !== url) {
      if (antigo) antigo.remove();
      const v = document.createElement('video'); v.id = 'fundo'; v.dataset.u = url; v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
      v.addEventListener('playing', () => { tela.classList.add('com-video'); pintaLogo(); }, { once: true });
      v.addEventListener('error', () => { v.remove(); tela.classList.remove('com-video'); pintaLogo(); });
      tela.prepend(v); v.play().catch(() => {});
    }
  }

  // ----- voz do Live -----
  // A fala tem de sair na hora em que o peso para. A voz do servidor (a do totem de voz) leva 2 a 3 segundos para gerar cada frase,
  // e aqui a frase muda a cada prato (não dá para deixar pronta). Por isso o Buffet fala com a voz do próprio navegador, que é imediata;
  // "aquece" deixa a ligação dela aberta antes da primeira fala (ao ligar a tela e quando um prato encosta na balança).
  // A voz NUNCA pode ficar muda: se a voz do navegador não existir neste aparelho, ou não começar em 1,5 s, a frase sai pela
  // voz do servidor (a do totem de voz), que demora mais mas sempre funcionou.
  function aquece() { try { if (C.voz && !vozProxy() && window.Voz && window.Voz.aquecer && !(speechSynthesis.speaking || speechSynthesis.pending)) window.Voz.aquecer(); } catch (e) { /* ok */ } }
  const vozProxy = () => (VOZ_SERVIDOR && KEY ? (texto, velocidade, signal) => fetch(API + '/live/voz', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify({ loja: LOJA, k: KEY, texto, velocidade }) }) : null);
  try { if (window.speechSynthesis) { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => {}; } } catch (e) { /* ok */ }   // pede a lista de vozes cedo (ela chega depois)
  function vozDoNavegador() {
    try {
      const todas = speechSynthesis.getVoices().filter((v) => /^pt/i.test(v.lang || ''));
      const br = todas.filter((v) => /pt[-_]BR/i.test(v.lang)), lista = br.length ? br : todas;
      const femininas = /Maria|Francisca|Thalita|Leticia|Brenda|Elza|Giovanna|Leila|Manuela|Yara|Luciana|Camila|Vitoria|Heloisa/i;
      const masc = lista.filter((v) => !femininas.test(v.name));
      for (const re of [/Ant[oô]nio.*Natural/i, /Natural/i, /Daniel/i, /Google/i]) { const v = masc.find((x) => re.test(x.name)); if (v) return v; }
      return masc[0] || lista[0] || null;
    } catch (e) { return null; }
  }
  // (18/11) No aparelho do dono a voz do navegador "começa" mas não sai som nenhum, e não há como a página perceber isso.
  // Por isso a voz PRINCIPAL voltou a ser a do servidor (a do Live, que sempre saiu); a do navegador só entra se a loja não tem
  // voz no servidor ou se o servidor falhar (o voz.js já faz essa troca). A demora da voz do servidor é compensada pedindo a
  // frase mais cedo: no primeiro instante em que o peso para, enquanto os números ainda correm na tela (ver "passo").
  let falaVez = 0;
  function fala(texto) {
    if (!C.voz || !texto) return;
    const V = window.Voz, vez = ++falaVez, px = vozProxy();
    if (V && px) { try { V.falar(texto, { tom: 1.6, velocidade: 1.1, elevenProxy: px }).catch(() => {}); } catch (e) { /* sem voz: a tela continua */ } return; }
    // loja sem voz no servidor (ou demonstração aberta sem o link da loja): voz do próprio navegador
    try {
      const synth = window.speechSynthesis, v = synth ? vozDoNavegador() : null;
      if (!v) return;   // sem voz no servidor e sem voz em português neste aparelho: a tela segue muda
      try { V && V.parar && V.parar(); } catch (e) { /* ok */ }
      const u = new SpeechSynthesisUtterance(V && V.paraFala ? V.paraFala(texto) : texto);
      u.voice = v; u.lang = v.lang || 'pt-BR'; u.rate = 1.1; u.pitch = /Natural/i.test(v.name) ? 1.6 : 1.1; u.volume = 1;
      // falar logo depois de um "cancelar" faz alguns navegadores engolirem a frase: dá um respiro antes
      if (synth.speaking || synth.pending) { synth.cancel(); setTimeout(() => { try { if (vez === falaVez) synth.speak(u); } catch (e) { /* ok */ } }, 120); } else synth.speak(u);
    } catch (e) { /* sem voz: a tela continua */ }
  }
  function calaFala() { falaVez++; try { window.Voz && window.Voz.parar && window.Voz.parar(); } catch (e) { /* ok */ } try { window.speechSynthesis && speechSynthesis.cancel(); } catch (e) { /* ok */ } try { somClipe && somClipe.pause(); } catch (e) { /* ok */ } }
  // FRASES FIXAS SEM DEMORA: "Prontinho! Retire a sua comanda..." e "Pagamento confirmado..." são sempre iguais. Em vez de pedir ao
  // servidor na hora (2 a 3 s de espera), a tela pede as duas uma vez, ao ligar, guarda o áudio e toca na hora em que precisa.
  const FIXAS = { fim: 'Prontinho! Retire a sua comanda e bom apetite!', pago: 'Pagamento confirmado. Obrigado e bom apetite!' }, CLIPES = {};
  let somClipe = null;
  function ligaSom() {   // chamado no toque de "ligar": o navegador só deixa tocar áudio que nasceu de um toque
    try {
      const n = 400, b = new Uint8Array(44 + n), dv = new DataView(b.buffer), t = (o, s) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
      t(0, 'RIFF'); dv.setUint32(4, 36 + n, true); t(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, 8000, true); dv.setUint32(28, 8000, true); dv.setUint16(32, 1, true); dv.setUint16(34, 8, true); t(36, 'data'); dv.setUint32(40, n, true); b.fill(128, 44);
      somClipe = somClipe || new Audio(); somClipe.src = URL.createObjectURL(new Blob([b], { type: 'audio/wav' })); somClipe.play().catch(() => {});
    } catch (e) { /* sem áudio: a tela continua */ }
  }
  function preparaClipes() {
    const px = vozProxy(), V = window.Voz; if (!C.voz || !px) return;
    Object.keys(FIXAS).forEach(async (k) => {
      if (CLIPES[k]) return;
      try { const r = await px(V && V.paraFala ? V.paraFala(FIXAS[k]) : FIXAS[k], 1.1); const d = await r.json(); if (r.ok && d && d.audio_base64) CLIPES[k] = d.audio_base64; } catch (e) { /* fica para a fala normal */ }
    });
  }
  function falaFixa(k) {
    if (!C.voz) return;
    if (CLIPES[k] && somClipe) { calaFala(); try { somClipe.src = 'data:audio/mpeg;base64,' + CLIPES[k]; somClipe.play().catch(() => fala(FIXAS[k])); return; } catch (e) { /* cai na fala normal */ } }
    fala(FIXAS[k]);
  }
  function pesoFalado(kg) {
    const g = Math.round(kg * 1000), q = Math.floor(g / 1000), r = g % 1000;
    if (!q) return g + ' gramas';
    return q + (q === 1 ? ' quilo' : ' quilos') + (r ? ' e ' + r + ' gramas' : '');
  }
  function valorFalado(v) {
    const c = Math.round(v * 100), re = Math.floor(c / 100), ce = c % 100;
    return (re ? re + (re === 1 ? ' real' : ' reais') : '') + (re && ce ? ' e ' : '') + (ce ? ce + (ce === 1 ? ' centavo' : ' centavos') : '') || 'zero';
  }

  // frase curta do peso e do valor (frase longa demora a terminar e é cortada pela próxima)
  const frasePeso = (liq) => 'Deu ' + pesoFalado(liq) + '. ' + (noLivre(liq) ? 'Passou do buffet livre, você paga o livre: ' : '') + valorFalado(valorDe(liq)) + '.';
  // ----- comemoração do final: o Live animado e o confete dos outros módulos (site/js/live-mascote.js e live-app.js) -----
  let festa = null;
  const esperaMs = (ms) => new Promise((r) => setTimeout(r, ms));
  const mola = (p) => 1 + 2.70158 * Math.pow(p - 1, 3) + 1.70158 * Math.pow(p - 1, 2);
  function paraFesta() { if (festa) { festa.vivo = false; try { festa.live.destruir(); } catch (e) { /* ok */ } festa = null; } }
  function comemora(alvo) {
    paraFesta(); alvo.innerHTML = '';
    if (!window.LiveMascote) { alvo.innerHTML = LIVE; return; }   // sem o personagem animado: fica o Live parado
    const live = window.LiveMascote.criar(alvo, { sombra: true, expressao: 'animado' }), eu = festa = { live, vivo: true };
    (async () => {
      try {
        Object.assign(live.P, { y: 140, sx: 0.5, sy: 0.5 });
        await live.animar({ y: 0, sx: 1, sy: 1 }, 520, mola);
        if (!eu.vivo) return;
        const r = alvo.getBoundingClientRect();
        if (window.LiveApp && window.LiveApp.confete) window.LiveApp.confete(r.left + r.width / 2, r.top + r.height / 2, 36);
        await live.gesto('comemorar');
        if (eu.vivo) await live.gesto('piscadinha');
        const gestos = ['comemorar', 'piscadinha', 'boas_vindas', 'piscadinha'];
        for (let k = 0; eu.vivo; k++) {
          await esperaMs(1800); if (!eu.vivo) break;
          await live.animar({ y: -18, sx: 1.04, sy: 0.97 }, 260, mola); await live.animar({ y: 0, sx: 1, sy: 1 }, 380, mola);
          if (!eu.vivo) break;
          await live.gesto(gestos[k % gestos.length]);
        }
      } catch (e) { /* a comemoração nunca pode travar a tela */ }
    })();
  }

  // ----- logo da loja -----
  // A loja tem duas logos no cadastro: a principal do cardápio (/_logo, a que costuma ser branca, feita para fundo escuro) e a do
  // painel (/_logop, escura). Sobre o vídeo de fundo vai a principal, solta, sem moldura; sem vídeo (fundo claro) vai a do painel.
  const LOGO = { painel: '', nome: '', branca: '', brancaOk: false };
  // (484) fundo claro e logo clara (a loja só tem a logo branca): vira silhueta preta, para não sumir. Logo colorida ou escura fica como está.
  const LOGO_CLARA = {};
  async function escurece(img, src) {
    try {
      if (LOGO_CLARA[src] === undefined) {
        const bm = await createImageBitmap(await fetch(src, { mode: 'cors' }).then((r) => r.blob())), c = document.createElement('canvas'); c.width = c.height = 48;
        const x = c.getContext('2d'); x.drawImage(bm, 0, 0, 48, 48); const d = x.getImageData(0, 0, 48, 48).data; let s = 0, n = 0;
        for (let k = 0; k < d.length; k += 4) if (d[k + 3] > 40) { s += (d[k] + d[k + 1] + d[k + 2]) / 3; n++; }
        LOGO_CLARA[src] = n > 20 && s / n > 200;
      }
      if (LOGO_CLARA[src]) img.style.filter = 'brightness(0)';
    } catch (e) { /* não deu para ler a imagem: fica como está */ }
  }
  function pintaLogo() {
    const comVideo = $('#tela').classList.contains('com-video'), src = comVideo && LOGO.brancaOk ? LOGO.branca : LOGO.painel;
    document.querySelectorAll('.loja-logo').forEach((el) => {
      el.textContent = '';
      if (src) { const i = new Image(); i.src = src; i.alt = LOGO.nome; if (comVideo && !LOGO.brancaOk) i.className = 'placa'; el.appendChild(i); if (!comVideo) escurece(i, src); } else el.textContent = LOGO.nome;
    });
  }
  (function () {
    const ja = document.querySelector('.loja-logo img');   // o que o cardapio.js já pintou antes deste arquivo carregar
    if (ja) { LOGO.painel = ja.src; LOGO.nome = ja.alt || ''; } else LOGO.nome = (document.querySelector('.loja-logo') || {}).textContent || M.loja || '';
    window.LIVE_LOGO = (src, clara, alt) => { LOGO.painel = src || ''; if (alt) LOGO.nome = alt; pintaLogo(); };
    const cli = M.cli || CRU.cli;
    if (cli && CRU.cfg && CRU.cfg.logo) {
      const u = `${API}/food/foto/${encodeURIComponent(cli)}/_logo?v=${CRU.cfg.v || 0}`, t = new Image();
      t.onload = () => { LOGO.branca = u; LOGO.brancaOk = true; pintaLogo(); };
      t.src = u;
    }
  })();

  // ----- estado -----
  const E = { fase: 'ligar', kg: 0, estavel: false, online: false, msgBal: '', fixo: 0, beb: {}, env: '', desde: 0, mexeu: 0, semPrato: 0, contagem: 0, resp: null, simKg: null, sel: '', qtd: 1, imediato: false, card: 0, prox: 0, cardEm: 0 };
  const CARTAO = /LFC0*(\d{1,4})$/i;   // o que o QR/código de barras do cartão de comanda traz
  // (385) a regra de cobrança: o botão escolhido (ou o principal); sem botões, uma regra só com o preço do quilo e o buffet livre
  const modos = () => (MODOS.length ? MODOS : [{ id: '', nome: 'Buffet por quilo', tipo: livre() > 0 ? 'teto' : 'kg', preco: AGORA.preco, valor: livre(), acimaG: 0, g: prato().g, principal: 1 }]);
  const modo = () => { const l = modos(); return l.find((m) => m.id === E.modo) || l.find((m) => m.principal) || l[0]; };
  const liquido = (kg, m) => Math.max(0, r3(kg - (m || modo()).g / 1000));
  const fixou = (liq, m) => { m = m || modo(); return m.tipo === 'fixo' || (m.tipo === 'teto' && m.valor > 0 && r2(liq * m.preco) > m.valor) || (m.tipo === 'acima' && Math.round(liq * 1000) > m.acimaG); };
  const regra = (m) => (m.tipo === 'fixo' ? real(m.valor) + ' fixo' : real(m.preco) + ' o quilo' + (m.tipo === 'teto' ? ', no máximo ' + real(m.valor) : m.tipo === 'acima' ? '; acima de ' + m.acimaG + ' g, ' + real(m.valor) : ''));
  const nomeLinha = (liq) => (MODOS.length ? modo().nome : noLivre(liq) ? 'Buffet livre' : 'Buffet por quilo');
  const descLinha = (liq) => (E.imediato ? 'valor fixo, sem pesar' : fixou(liq) ? kgTxt(liq) + (noLivre(liq) ? ' kg - passou do livre, vale o livre' : ' kg - valor fixo') : kgTxt(liq) + ' kg x ' + real(modo().preco) + '/kg');
  // BUFFET LIVRE (opcional): valor do livre que vale agora (o da faixa de horário, senão o padrão da loja). Passou dele, vale ele.
  const livre = () => (AGORA.livre > 0 ? AGORA.livre : (C.max > 0 ? C.max : 0));
  const noLivre = (liq) => modo().tipo === 'teto' && fixou(liq);
  const valorDe = (liq, m) => { m = m || modo(); return fixou(liq, m) ? m.valor : r2(liq * m.preco); };
  const totalBeb = () => Object.keys(E.beb).reduce((s, id) => s + (PRODS[id] ? PRODS[id].preco * E.beb[id] : 0), 0);
  function fase(f) {
    E.fase = f; E.desde = Date.now(); E.mexeu = Date.now(); E.contagem = 0;
    window.Totem.estado.modo = f === 'espera' ? 'standby' : 'conversa';
    const cena = { espera: 'c-espera', pesando: 'c-peso', pergunta: 'c-peso', bebida: 'c-beb', enviando: f === 'enviando' && $('#c-beb').classList.contains('on') ? 'c-beb' : 'c-peso', fim: 'c-fim', retire: 'c-fim', pix: 'c-pix', pago: 'c-pix' }[f];
    document.querySelectorAll('.cena').forEach((c) => c.classList.toggle('on', c.id === cena));
    $('#tela').classList.toggle('em-beb', cena === 'c-beb');   // na lista de bebidas a logo da loja sai, para as categorias subirem
    if (f !== 'fim' && f !== 'pago') paraFesta();
    $('#ligar').hidden = f !== 'ligar';
    // a pergunta da bebida guarda o lugar dela durante a pesagem (invisível), para o peso não pular quando os botões aparecem
    $('#pergunta').classList.toggle('fora', !C.bebida); $('#pergunta').classList.toggle('espera', f !== 'pergunta');
    if (f === 'espera') { E.cardEm = Date.now(); E.mexeu = Date.now(); E.modo = ''; E.beb = {}; E.fixo = 0; E.resp = null; E.env = ''; E.qtd = 1; E.imediato = false; E.tocou = false; $('#erro').hidden = true; }
    if (f !== 'espera' && f !== 'enviando' && E.modal) { E.modal = null; $('#modal-imp').hidden = true; }
    if (f === 'pesando') { E.modo = E.sel; mostraPeso = 0; alvoPeso = 0; ultAvanco = performance.now(); E.falouKg = null; E.saiu = false; }   // cada pesagem começa do zero
    pinta();
    if (cena === 'c-peso') roda();
  }

  // ----- desenho -----
  // Evolução da pesagem: o peso, o valor e o anel não pulam para o número final; correm até ele (uns 0,8 s), como um mostrador.
  // "avanca" é chamada a cada quadro da tela enquanto a pesagem está aberta e também a cada leitura da balança.
  let alvoPeso = 0, mostraPeso = 0, ultAvanco = 0, quadro = 0;
  function avanca() {
    const t = performance.now(), dt = Math.min(0.3, Math.max(0, (t - ultAvanco) / 1000)); ultAvanco = t;
    mostraPeso += (alvoPeso - mostraPeso) * (1 - Math.exp(-dt * 11));
    if (Math.abs(alvoPeso - mostraPeso) < 0.0006) mostraPeso = alvoPeso;
    $('#peso-num').textContent = kgTxt(mostraPeso);
    $('#valor').textContent = real(valorDe(mostraPeso));
    // o anel enche até 1 kg e dá a volta de novo a cada quilo
    const fr = mostraPeso <= 0 ? 0 : ((mostraPeso % 1) || 1);
    $('#anel-pg').style.strokeDashoffset = String(565.5 * (1 - fr));
  }
  function roda() { cancelAnimationFrame(quadro); const f = () => { if (!$('#c-peso').classList.contains('on')) return; avanca(); quadro = requestAnimationFrame(f); }; quadro = requestAnimationFrame(f); }
  // comanda de cartão: o número do cartão aparece no topo, na espera e no botão de lançar
  function pintaCartao() {
    const on = !!C.cartao, f = E.fase, chip = $('#cartao-chip'), bt = $('#b-cartao');
    chip.hidden = !on || !E.card || f === 'ligar' || f === 'fim'; chip.innerHTML = 'comanda <b>' + E.card + '</b>';
    bt.hidden = !on || f !== 'espera'; bt.textContent = E.card ? 'Trocar o cartão' : 'Digitar o número do cartão';
    $('#beb-titulo').textContent = on ? (E.card ? 'Comanda ' + E.card : 'Passe o cartão') : 'Sua comanda';
    if (!on) return;
    if (f === 'espera') { $('#frase').textContent = E.card ? 'Comanda ' + E.card + ': coloque o prato' : 'Passe o cartão da comanda'; }
  }
  function pinta() {
    pintaCartao();
    if (TESTE) { const tem = E.simKg > 0; $('#demo').hidden = E.fase === 'ligar'; $('#b-demo-poe').hidden = tem || E.fase !== 'espera'; $('#b-demo-tira').hidden = !tem; }
    $('#qtd').hidden = modos().length > 1 && !E.tocou;   // com botões, a quantidade só aparece depois de tocar no desejado
    $('#qtd-n').textContent = E.qtd; $('#qtd').classList.toggle('varias', E.qtd > 1);
    $('#qtd-chip').hidden = E.qtd < 2 || E.fase === 'espera' || E.fase === 'ligar' || E.fase === 'fim' || E.fase === 'pago'; $('#qtd-chip').textContent = E.qtd + ' comandas';
    $('#bal-dot').classList.toggle('off', !E.online); $('#bal-dot').title = E.online ? 'Balança conectada' : (E.msgBal || 'Balança sem leitura');
    // (484) o aviso grande só fica para o que pede uma ação (escolher a porta, programa não instalado, balança sem preço); "conectando" e queda curta ficam só na bolinha vermelha
    $('#aviso-bal').hidden = E.online || !E.alerta || E.fase !== 'espera'; $('#aviso-bal').textContent = E.msgBal;
    $('#seta').style.visibility = E.online ? 'visible' : 'hidden';
    if (E.fase === 'espera' && E.travado && E.online) { $('#aviso-bal').hidden = false; $('#aviso-bal').textContent = 'Retire o prato da balança para a próxima pesagem.'; $('#seta').style.visibility = 'hidden'; }
    if (E.fase === 'pesando' || E.fase === 'pergunta' || (E.fase === 'enviando' && $('#c-peso').classList.contains('on'))) {
      const kg = E.fase === 'pesando' ? E.kg : E.fixo, liq = liquido(kg), v = valorDe(liq), p = prato();
      alvoPeso = liq; avanca();   // os números e o anel correm até o peso (ver "avanca")
      $('#conta').innerHTML = (MODOS.length ? esc(modo().nome) + ' · ' : '') + esc(regra(modo())) + (modo().g ? '<br>já descontado o prato (' + modo().g + ' g)' : '') + (noLivre(liq) ? '<br><b class="selo-livre">Buffet livre</b> passou do valor do livre: você paga o livre' : '');
      const ok = E.fase !== 'pesando';
      $('#anel').classList.toggle('ok', ok); $('#anel').classList.toggle('vivo', !ok);
      $('#estado').classList.toggle('ok', ok);
      $('#estado-t').textContent = E.fase === 'enviando' ? 'Registrando a sua comanda…' : ok ? 'Peso registrado' : (liq * 1000 < C.minG ? 'Prato vazio? Sirva-se e coloque de novo' : 'Pesando…');
      $('#conta-reg').textContent = C.cartao && !E.card && ok ? 'Passe o cartão da comanda' : E.contagem ? 'Sem bebida: imprimindo a comanda em ' + E.contagem + '…' : '';
    }
    if (E.fase === 'espera') pintaModos();
    if (E.fase === 'bebida' || (E.fase === 'enviando' && $('#c-beb').classList.contains('on'))) pintaBebidas();
  }
  // botões na tela de espera: o operador toca antes de pesar; vale para a próxima pesagem e volta para o principal
  const voltaSeg = () => Math.max(10, ESPERA_MODO);
  function pintaModos() {
    const l = modos(), n = l.length, tem = n > 1;
    const sel = l.find((m) => m.id === E.sel) || l.find((m) => m.principal) || l[0];
    $('#modos').hidden = !tem; $('#c-espera').classList.toggle('com-modos', tem);
    const marca = JSON.stringify([sel.id, l]);
    if (tem && marca !== modosFeitos) {   // remontados só quando algo muda, para o toque não se perder
      modosFeitos = marca;
      $('#modos').innerHTML = l.map((m) => `<button type="button" data-sel="${esc(m.id)}"${m.id === sel.id ? ' class="pri" aria-pressed="true"' : ''}><b>${esc(m.nome)}</b><small>${esc(regra(m))}${m.imp ? ' \u00b7 toque imprime' : ''}</small></button>`).join('');
    }
    $('#esp-sub').textContent = tem && E.sel ? sel.nome + ' selecionado: coloque na balança. Volta em ' + (E.contagem || voltaSeg()) + ' s' : 'O peso e o valor aparecem na hora';
  }
  // (485) janela do botao com Imprimir: escolhe a quantidade e toca em IMPRIMIR (uma comanda só, com o valor somado)
  function pintaModal() {
    const m = E.modal; if (!m) return;
    $('#mi-nome').textContent = m.nome; $('#mi-regra').textContent = real(m.valor) + ' cada'; $('#mi-n').textContent = E.qtd;
    $('#mi-total').textContent = E.qtd > 1 ? E.qtd + ' \u00d7 ' + real(m.valor) + ' = ' + real(m.valor * E.qtd) : real(m.valor);
  }
  function fechaModal() { E.modal = null; $('#modal-imp').hidden = true; E.qtd = 1; }
  function imprimeModal() {
    const m = E.modal; if (!m) return;
    const q = E.qtd; $('#modal-imp').hidden = true; E.modal = null;
    E.qtd = q; E.modo = m.id; E.sel = ''; E.imediato = true; E.fixo = 0; E.mexeu = Date.now(); bip(880); concluir();
  }
  function seleciona(id) {
    if (E.fase !== 'espera') return;
    const m = modos().find((x) => x.id === id); if (!m) return;
    // (484) botao com "Imprimir": tocou, a comanda sai na hora com o valor fixo do botao (sem pesar e sem a pergunta da bebida)
    if (m.imp && m.tipo === 'fixo' && m.valor > 0 && C.cartao && !E.card) { bip(220); return; }   // sem cartão não há onde lançar
    if (m.imp && m.tipo === 'fixo' && m.valor > 0) { E.modal = m; E.qtd = 1; E.mexeu = Date.now(); pintaModal(); $('#modal-imp').hidden = false; return; }
    E.tocou = true; E.sel = m.principal ? '' : m.id; E.mexeu = Date.now(); E.contagem = 0; pinta();
  }
  // a grade é montada uma vez (só refaz se o cardápio mudar); a cada leitura da balança só os números mudam, para não piscar nem perder a rolagem
  let gradeFeita = '', comandaFeita = '';
  function montaGrade() {
    const grupos = bebidasPorCategoria(), marca = JSON.stringify(grupos.map((g) => [g.id, g.itens.map((p) => p.id + p.preco)]));
    if (marca === gradeFeita) return grupos.length;
    gradeFeita = marca;
    $('#beb-cats').innerHTML = grupos.length > 1 ? grupos.map((g, i) => `<button type="button" data-cat="${esc(g.id)}"${i ? '' : ' class="on"'}>${esc(g.nome)}</button>`).join('') : '';
    $('#beb-cats').hidden = grupos.length < 2;
    $('#grade').innerHTML = grupos.map((g) => (grupos.length > 1 ? `<h4 data-cat-t="${esc(g.id)}">${esc(g.nome)}</h4>` : '') + '<div class="gr4">'
      + g.itens.map((p) => `<button type="button" class="beb" data-add="${esc(p.id)}">${p.foto ? `<img loading="lazy" alt="" src="${API}/food/foto/${encodeURIComponent(CLI)}/${encodeURIComponent(p.id)}">` : '<div class="sem">🥤</div>'}<b>${esc(p.nome)}</b><span>${real(p.preco)}</span><em hidden></em><i aria-hidden="true">+</i></button>`).join('') + '</div>').join('');
    $('#grade').scrollTop = 0;
    return grupos.length;
  }
  function pintaBebidas() {
    const n = montaGrade(), liq = liquido(E.fixo), v = valorDe(liq);
    document.querySelectorAll('#grade .beb').forEach((b) => { const q = E.beb[b.dataset.add] || 0, em = b.querySelector('em'); b.classList.toggle('tem', q > 0); em.hidden = !q; em.textContent = q || ''; });
    if (!$('#beb-dica').dataset.erro) $('#beb-dica').textContent = n ? '' : 'Passe o código de barras da bebida no leitor';   // com a lista na tela não precisa de explicação
    const ids = Object.keys(E.beb), env0 = E.fase === 'enviando', marcaC = JSON.stringify([E.beb, liq, v, env0]);
    botaoConcluir();
    if (marcaC === comandaFeita) return;
    comandaFeita = marcaC;
    $('#beb-itens').innerHTML = `<div class="ln"><div class="n">${esc(nomeLinha(liq))}<small>${descLinha(liq)}</small></div><div class="v">${real(v)}</div></div>`
      + ids.map((id) => `<div class="ln"><div class="qt"><button type="button" data-menos="${esc(id)}" aria-label="Tirar uma">−</button><b>${E.beb[id]}</b><button type="button" data-add="${esc(id)}" aria-label="Mais uma">+</button></div><div class="n">${esc(PRODS[id].nome)}</div><div class="v">${real(PRODS[id].preco * E.beb[id])}</div></div>`).join('');
    $('#beb-total').textContent = real(v + totalBeb());
  }
  function botaoConcluir() {
    const env = E.fase === 'enviando';
    $('#b-concluir').textContent = env ? 'Registrando…' : !C.cartao ? 'Concluir e imprimir' : E.card ? 'Lançar na comanda ' + E.card : 'Passe o cartão da comanda'; $('#b-concluir').disabled = env; $('#b-cancelar').classList.toggle('guarda-lugar', env);   // some sem tirar o lugar: o botão de cima não se mexe
  }
  function pintaFim() {
    const r = E.resp;
    if (r.cartao) {   // comanda de cartão: não sai papel, mostra o número do cartão e quanto a comanda já tem
      $('#fim-num').innerHTML = '<small>COMANDA</small>' + esc(r.cartao);
    } else $('#fim-num').innerHTML = r.nums ? '<small>COMANDAS</small>' + esc(r.nums.join(' \u00b7 ')) : '<small>COMANDA</small>' + esc(r.num);
    // o recibo da tela é um resumo: a comida (com o peso) e as bebidas (com a quantidade), sem repetir item por item.
    // Os itens um a um já saem na comanda impressa.
    const lin = r.linhas || [], comida = (r.valor != null ? Number(r.valor) : valorDe(liquido(E.fixo))) * (r.qtd > 1 ? r.qtd : 1), beb = Math.max(0, r2(r.total - comida)), nBeb = lin.slice(1).reduce((s, l) => s + (Number(l.qty) || 1), 0);
    const pr = lin[0] || { nome: 'Buffet por quilo', desc: '' };
    $('#fim-itens').innerHTML = `<div class="ln"><div class="n">${esc(pr.nome)}${r.qtd > 1 ? ' \u00d7' + r.qtd : ''}${pr.desc ? `<small>${esc(pr.desc)}</small>` : ''}</div><div class="v">${real(comida)}</div></div>`
      + (nBeb ? `<div class="ln"><div class="n">Bebidas<small>${nBeb} ${nBeb === 1 ? 'item' : 'itens'}</small></div><div class="v">${real(beb)}</div></div>` : '');
    $('#fim-total').textContent = real(r.total);
    $('#fim-titulo').textContent = r.impressora === 0 && !TESTE ? 'Comanda ' + r.num + ' registrada' : r.nums ? 'Prontinho! Retire as suas comandas' : 'Prontinho! Retire a sua comanda';
    const pix = !!(r.pix && r.conta);
    $('#fim-aviso').textContent = r.impressora === 0 && !TESTE ? 'A impressora está desligada. Informe o número ' + r.num + ' no caixa.' : pix ? 'Pague agora por Pix, pelo QR da comanda no celular, ou no caixa ao sair.' : 'Pague no caixa ao sair. Bom apetite!';
    $('#fim-pagar').hidden = !pix;
    if (r.cartao) {
      $('#fim-titulo').textContent = 'Lançado na comanda ' + r.cartao;
      $('#fim-aviso').textContent = (r.totalComanda > 0 ? 'Total na comanda até agora: ' + real(r.totalComanda) + '. ' : '') + 'Pague no caixa apresentando o cartão.';
    }
  }

  // ----- pagar agora com Pix (opcional): gera o Pix da comanda, mostra o QR e espera a confirmação -----
  let pixVez = 0;
  function voltaInicio() {
    pixVez++;
    if (TESTE && E.simKg > 0) { E.simKg = 0; E.kg = 0; }   // demonstração: o prato de mentira sai sozinho, pronto para a próxima
    // (BAL-22/12) com a balança sem resposta, vale a última leitura boa: se o prato estava lá, continua travado até ele sair de verdade
    E.travado = E.online ? E.kg >= NA_BALANCA : !!E.ultTem; fase('espera');
  }
  async function abrePix() {
    const r = E.resp; if (!r || !r.conta) return;
    const vez = ++pixVez, c = r.conta;
    $('#pix-img').removeAttribute('src'); $('#pix-ok').hidden = true; $('#b-pix-voltar').hidden = false; $('#pix-live').hidden = true; $('#pix-caixa').hidden = false; $('#pix-total').hidden = false;
    $('#pix-titulo').textContent = 'Pague com Pix'; $('#pix-sub').textContent = 'Abra o aplicativo do seu banco e leia o QR Code';
    $('#pix-total').textContent = real(r.total); $('#pix-estado').textContent = 'Gerando o Pix…';
    fase('pix');
    try {
      let d;
      if (TESTE) { await new Promise((ok) => setTimeout(ok, 800)); d = { ok: true, conta: { pix_qr: '' } }; }
      else d = await fetch(API + '/live/conta-pix', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ l: c.l, n: c.n, t: c.t }) }).then((x) => x.json());
      if (vez !== pixVez) return;
      if (!d.ok) throw new Error(d.mensagem || 'Não consegui gerar o Pix.');
      if (d.conta.pix_qr) $('#pix-img').src = /^data:/.test(d.conta.pix_qr) ? d.conta.pix_qr : 'data:image/png;base64,' + d.conta.pix_qr;
      $('#pix-estado').textContent = TESTE ? 'Teste: o pagamento será confirmado sozinho em instantes' : 'Aguardando o pagamento…';
      const inicio = Date.now();
      const confere = async () => {
        if (vez !== pixVez || E.fase !== 'pix') return;
        let paga = false;
        try {
          if (TESTE) paga = Date.now() - inicio > 5000;
          else { const s = await fetch(`${API}/live/conta?l=${encodeURIComponent(c.l)}&n=${c.n}&t=${c.t}`, { cache: 'no-store' }).then((x) => x.json()); paga = !!(s.ok && (s.paga || !s.aberta)); }
        } catch (e) { /* sem rede agora: tenta de novo */ }
        if (vez !== pixVez || E.fase !== 'pix') return;
        if (paga) {
          $('#pix-caixa').hidden = true; $('#pix-live').hidden = false; $('#b-pix-voltar').hidden = true;   // pago: sai o QR, entra o Live comemorando
          $('#pix-titulo').textContent = 'Pagamento confirmado!'; $('#pix-sub').textContent = 'Comanda ' + r.num + ' paga. Obrigado e bom apetite!'; $('#pix-estado').textContent = '';
          bip(880); falaFixa('pago'); fase('pago'); comemora($('#pix-live')); return;
        }
        setTimeout(confere, 3000);
      };
      setTimeout(confere, 3000);
    } catch (e) {
      if (vez !== pixVez) return;
      $('#pix-estado').textContent = ((e && e.message) || 'Não consegui gerar o Pix.') + ' Pague no caixa.';
    }
  }

  // ----- ações -----
  function soma(id, n) {
    if (!PRODS[id]) return false;
    const q = Math.max(0, Math.min(20, (E.beb[id] || 0) + n));
    if (q) E.beb[id] = q; else delete E.beb[id];
    E.mexeu = Date.now(); E.contagem = 0;
    if (E.fase === 'pergunta') fase('bebida'); else pinta();
    return true;
  }
  // passou (ou digitou) o cartão da comanda
  function cartaoLido(n) {
    if (!C.cartao || !n || E.fase === 'ligar') return;
    // (BAL-22/12) o leitor às vezes lê o mesmo cartão duas vezes seguidas: a segunda leitura ficava guardada como "próximo" e a
    // pesagem seguinte (o mesmo prato de novo, ou o prato de outro cliente) caía sozinha nesse cartão
    if (E.fase === 'enviando' && n === E.card) return;
    if (n === E.ultCard && Date.now() - (E.ultCardEm || 0) < 2500) return;
    bip(880); E.mexeu = Date.now(); E.contagem = 0; $('#erro').hidden = E.fase !== 'erro';
    if (E.fase === 'enviando') { E.prox = n; return; }   // a anterior ainda está indo: este é o próximo
    if (E.fase === 'fim' || E.fase === 'pago' || E.fase === 'pix') { voltaInicio(); }
    if (E.fase === 'pergunta' || E.fase === 'bebida') {
      // o prato anterior já saiu da balança e veio outro cartão: lança o anterior na comanda dele e guarda este para o próximo prato
      if (E.card && E.card !== n && E.semPrato) { E.prox = n; concluir(); return; }
      E.card = n; E.cardEm = Date.now(); if (!C.bebida) { concluir(); return; }
    } else { E.card = n; E.cardEm = Date.now(); }
    pinta();
  }
  function bipou(cod) {
    const m = CARTAO.exec(String(cod || '').trim()); if (m) { cartaoLido(parseInt(m[1], 10)); return; }
    if (E.fase !== 'pergunta' && E.fase !== 'bebida') return;
    if (!C.bebida) return;
    const n = normBarra(cod), id = Object.keys(BARRAS).find((k) => normBarra(BARRAS[k]) === n && PRODS[k]);
    const dica = $('#beb-dica');
    if (id) { delete dica.dataset.erro; soma(id, 1); bip(880); }
    else { bip(220); if (E.fase === 'pergunta') fase('bebida'); dica.dataset.erro = '1'; dica.textContent = 'Não achei esse código. Chame um atendente.'; setTimeout(() => { delete dica.dataset.erro; }, 5000); }
  }
  let actx = null;
  function bip(f) { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = f; g.gain.value = .08; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + .12); } catch (e) { /* sem som */ } }

  // computador só da balança: entrega a comanda ao programa daqui, que imprime e guarda se a impressora estiver desligada
  async function imprimeAqui(d, env) {
    try {
      const r = await fetch(BAL + '/balanca/imprimir', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cli: CLI, env: env || E.env, lab: String(d.num), ms: d.ms || 0, comanda: { empresa: NOME_LOJA, l: d.linhas, total: real(d.total), qr: (d.conta && d.conta.link) || '', pix: d.qrPix ? 1 : 0, marcar: d.marcar || [] } }) }).then((x) => x.json());
      return r.ok && r.impresso ? 1 : 0;
    } catch (e) { return 0; }
  }

  async function concluir() {
    if (E.fase === 'enviando') return;
    if (C.cartao && !E.card) { bip(220); if (E.fase !== 'bebida') fase('bebida'); else { E.mexeu = Date.now(); pinta(); } return; }   // sem cartão não há onde lançar
    E.env = E.env || 'bf' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    fase('enviando');
    const bebidas1 = Object.keys(E.beb).map((id) => ({ p: id, qty: E.beb[id] }));
    try {
      // (484) quantidade: cada comanda e um pedido com o seu numero (so a primeira leva as bebidas); o envio repetido de cada uma nao duplica
      const qtd = Math.max(1, E.qtd | 0), todas = [];
      for (let i = 0; i < 1; i++) {   // (485) uma comanda so: a quantidade vai no pedido e o servidor soma
      const envI = E.env + (i ? '-' + i : ''), bebidas = i ? [] : bebidas1;
      let d;
      if (TESTE) {
        await new Promise((r) => setTimeout(r, 700));
        const liq = liquido(E.fixo), v = valorDe(liq);
        d = { ok: true, num: 100 + Math.floor(Math.random() * 900), total: r2(v * E.qtd + totalBeb()), valor: v, qtd: E.qtd, impressora: 1, pix: C.pagTela === 0 ? 0 : 1, conta: { l: 'teste', n: 1, t: 'x' },
          linhas: [{ qty: E.qtd, nome: nomeLinha(liq), desc: descLinha(liq), preco: real(v * E.qtd) }].concat(bebidas.map((b) => ({ qty: b.qty, nome: PRODS[b.p].nome, desc: '', preco: real(PRODS[b.p].preco * b.qty) }))) };
      } else {
        const t0 = Date.now();
        const r = await fetch(API + '/live/balanca-pedido', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ loja: LOJA, k: KEY, kg: E.fixo, bebidas, env: envI, modo: MODOS.length ? modo().id : undefined, imediato: E.imediato ? 1 : undefined, qtd: E.qtd > 1 ? E.qtd : undefined, local: IMPRIME_AQUI ? 1 : undefined, cartao: C.cartao ? E.card : undefined }) });
        d = await r.json().catch(() => ({ ok: false, mensagem: 'Resposta inválida do servidor (' + r.status + ').' }));
        d.ms = Date.now() - t0;   // (485) quanto o servidor demorou: vai para o log do programa, para saber de onde vem a lentidão
      }
      if (!d.ok) throw new Error(d.mensagem || 'Não consegui registrar a pesagem.');
        if (C.cartao && !TESTE && !d.cartao) throw new Error('O servidor ainda não aceita comanda de cartão. Publique o Worker 506.');
        if (C.cartao && TESTE) { d.cartao = E.card; d.semPapel = 1; d.totalComanda = d.total; d.pix = 0; d.conta = null; }
        if (E.qtd > 1 && !d.repetido && !TESTE && d.qtd !== E.qtd) throw new Error('O servidor ainda não soma a quantidade. Publique o Worker 485.');
        d.qtd = d.qtd || E.qtd;
      if (!TESTE && IMPRIME_AQUI && !d.semPapel) {
        // envio repetido (a resposta anterior se perdeu): o servidor devolve só o número e o total, a tela refaz as linhas
        if (!d.linhas || !d.linhas.length) { const liq = liquido(E.fixo); d.linhas = [{ qty: E.qtd, nome: nomeLinha(liq), desc: descLinha(liq), preco: real(valorDe(liq) * E.qtd) }].concat(bebidas.map((x) => ({ qty: x.qty, nome: PRODS[x.p].nome, desc: '', preco: real(PRODS[x.p].preco * x.qty) }))); }
        d.impressora = await imprimeAqui(d, envI);
      }
      if (!d.linhas) d.linhas = [];   // envio repetido: o servidor devolve só o número e o total
      todas.push(d);
      }
      const d = Object.assign({}, todas[0]);
      if (todas.length > 1) {
        d.qtd = todas.length; d.nums = todas.map((x) => x.num);
        d.total = r2(todas.reduce((s, x) => s + (Number(x.total) || 0), 0));
        d.valor = r2(todas.reduce((s, x) => s + (x.valor != null ? Number(x.valor) : valorDe(liquido(E.fixo))), 0));
        d.impressora = todas.every((x) => x.impressora !== 0) ? todas[0].impressora : 0;
      }
      E.ultCard = E.card || 0; E.ultCardEm = Date.now();   // (BAL-22/12) cartão que acabou de receber a pesagem (ver cartaoLido)
      E.resp = d; E.card = E.prox || 0; E.prox = 0; pintaFim(); fase('fim'); comemora($('#fim-live'));
      if (C.bebida) falaFixa('fim');   // sem a pergunta da bebida, essa frase já foi dita junto com o peso
    } catch (e) {
      $('#erro-m').textContent = (e && e.message) || 'Sem conexão com o sistema.'; $('#erro').hidden = false;
      E.fase = 'erro';
    }
  }
  function cancelar() { $('#erro').hidden = true; E.resp = null; E.card = E.prox || 0; E.prox = 0; if (TESTE && E.simKg > 0) { E.simKg = 0; E.kg = 0; } if (E.kg >= NA_BALANCA) { $('#fim-titulo').textContent = 'Pesagem cancelada'; $('#fim-num').innerHTML = ''; $('#fim-itens').innerHTML = ''; $('#fim-total').textContent = ''; $('#fim-pagar').hidden = true; $('#fim-aviso').textContent = 'Retire o prato da balança.'; fase('retire'); } else fase('espera'); }

  // ----- o passo de cada leitura da balança -----
  let estaveis = 0;
  function passo() {
    const agora = Date.now(), tem = E.online && E.kg >= NA_BALANCA;
    estaveis = E.online && E.estavel ? estaveis + 1 : 0;
    // (BAL-22/12) PESAGEM EM DOBRO: leitura que falhou (balança ou programa sem resposta) contava como "prato saiu". Isso soltava a trava
    // e o mesmo prato, ainda em cima da balança, era pesado e lançado de novo com o mesmo valor. Agora só leitura boa e vazia conta como saída.
    if (E.online) { E.ultTem = tem; E.vazias = tem ? 0 : (E.vazias || 0) + 1; }
    if (tem) E.semPrato = 0; else if (E.online && !E.semPrato) E.semPrato = agora;
    if (E.online && !tem && E.vazias >= 2) E.saiu = true;   // o prato saiu da balança desde o início desta pesagem (ver "fim"): duas leituras boas e vazias seguidas
    // lojas com cartão ou bebida (ex.: Samar): liberam o prato mais cedo; as demais continuam como estavam
    const rapido = !!(C.cartao || C.bebida);
    const fora = E.semPrato && agora - E.semPrato > (rapido ? 800 : 1200);   // o prato saiu de verdade (não foi só uma leitura ruim)
    switch (E.fase) {
      case 'espera':
        // depois de uma pesagem a tela volta sozinha para o início; se o prato ainda está na balança, só aceita outro depois que ele sair
        if (E.travado) { if (fora) E.travado = false; }   // (BAL-22/12) balança sem resposta não solta mais a trava
        else if (tem) { fase('pesando'); break; }
        if (C.cartao && E.card && !tem && agora - E.cardEm > 60000) E.card = 0;   // passou o cartão e ninguém pesou
        // botão tocado e ninguém pesou: volta sozinho para o principal
        if (E.modal && agora - E.mexeu > 30000) fechaModal();   // (485) esqueceram a janela aberta
        if (!E.modal && (E.qtd > 1 || E.tocou) && !tem && agora - E.mexeu > voltaSeg() * 1000) { E.qtd = 1; E.tocou = false; }   // (484) ninguem usou: a quantidade volta para 1
        if (E.sel) { if (tem) E.mexeu = agora; E.contagem = Math.max(0, voltaSeg() - Math.floor((agora - E.mexeu) / 1000)); if (!E.contagem) E.sel = ''; }
        break;
      case 'pesando':
        if (fora) { fase('espera'); break; }
        // a frase é pedida no primeiro instante em que o peso para (a voz do servidor leva uns 2 s para chegar): ela sai
        // mais ou menos junto com os números terminando de correr, em vez de 2 s depois
        if (tem && estaveis >= 1 && liquido(E.kg) * 1000 >= C.minG && E.falouKg !== E.kg) {
          E.falouKg = E.kg;
          fala(frasePeso(liquido(E.kg)) + (C.bebida ? ' Deseja uma bebida?' : C.cartao ? '' : ' Retire a sua comanda e bom apetite!'));
        }
        // "estavel" do programa já são 3 leituras iguais seguidas; o 1,1 s dá tempo de ver os números correndo
        if (tem && estaveis >= 1 && agora - E.desde >= 350 && liquido(E.kg) * 1000 >= C.minG) {
          E.fixo = E.kg; const liq = liquido(E.fixo);
          // com a pergunta da bebida, o Live fala o peso e pergunta; sem ela, a comanda já sai, então o peso é dito junto com o "retire a comanda"
          // (duas frases seguidas se atropelam: a segunda corta a primeira)
          // (a frase deste peso já foi pedida logo acima, no primeiro instante parado)
          E.sel = '';   // a escolha valeu para esta pesagem
          if (C.cartao) { if (C.bebida || !E.card) fase('bebida'); else concluir(); }   // com operador: vai direto para as bebidas
          else if (C.bebida) fase('pergunta'); else concluir();
        }
        break;
      case 'pergunta': case 'bebida':
        // o cliente pôs mais comida (ou tirou) com o prato ainda na balança: vale o peso novo
        if (tem && estaveis >= 2 && Math.abs(E.kg - E.fixo) >= 0.005 && liquido(E.kg) * 1000 >= C.minG) { E.fixo = E.kg; E.mexeu = agora; E.contagem = 0; }
        if (E.fase === 'pergunta') {
          // tirou o prato sem responder, ou ficou parado: conta e fecha sem bebida
          const parado = fora ? agora - E.semPrato : agora - E.mexeu - ESPERA_RESPOSTA + 1200;
          if (parado > 1200) { const falta = CONTAGEM - Math.floor((parado - 1200) / 1000); if (falta <= 0) { concluir(); return; } E.contagem = falta; } else E.contagem = 0;
        } else if (agora - E.mexeu > 90000) { if (C.cartao && !E.card) { if (fora) { cancelar(); return; } } else { concluir(); return; } }   // esqueceu a tela das bebidas aberta: fecha com o que escolheu
        break;
      case 'fim':
        // troca de prato (lojas com cartão ou bebida): o anterior saiu e já veio outro. Antes, o novo ficava parado esperando a tela de fim fechar (5 s).
        if (rapido && !E.imediato && E.saiu && tem) { E.travado = false; fase('espera'); break; }
        if (!E.imediato && fora && agora - E.desde > (rapido ? 800 : 1500)) { voltaInicio(); break; }   /* (485) tirou o prato da balança: já libera para o próximo */
        if (agora - E.desde > (E.resp && E.resp.pix && E.resp.conta ? VOLTA_MS + 7000 : E.imediato ? 3000 : VOLTA_MS)) voltaInicio(); break;   /* (485) botão Imprimir (sem prato na balança): volta em 3 s */   // volta sozinha para a tela inicial (com o botão do Pix, espera um pouco mais)
      case 'pix': if (agora - E.desde > 5 * 60000) voltaInicio(); break;   // ninguém pagou: a comanda segue aberta para o caixa ou para o QR
      case 'pago': if (agora - E.desde > 6000) voltaInicio(); break;
      case 'retire': if (fora || agora - E.desde > 5000) { E.travado = !fora; fase('espera'); } break;
    }
    pinta();
  }
  async function lePeso() {
    try {
      if (E.simKg !== null) { E.online = true; E.estavel = true; E.kg = E.simKg; return; }
      const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 1500);
      const d = await fetch(BAL + '/balanca/peso', { cache: 'no-store', signal: ctrl.signal }).then((r) => r.json()).finally(() => clearTimeout(t));
      E.falhasProg = 0;
      E.online = !!d.ok; E.kg = d.ok ? Number(d.kg) || 0 : 0; E.estavel = !!d.estavel || (d.ok && E.kg >= NA_BALANCA && E.kg === E.kgAnt); E.kgAnt = d.ok ? Number(d.kg) || 0 : 0;   /* (485) 2 leituras iguais seguidas já valem */ IMPRIME_AQUI = !!d.local;
      // (484) balança sem preço (voltou a 0,00 ao desligar) com a tara gravada nela (prato 0 g no sistema): não dá para saber se o peso é positivo, então não registra
      if (d.ok && d.preco === 0 && E.kg >= NA_BALANCA && modo().g === 0 && !(TESTE && E.simKg !== null)) { E.online = false; E.alerta = true; E.msgBal = 'Digite o preço do quilo na balança e aperte F e 7 para ele ficar fixo.'; return; }
      E.alerta = !d.ok && d.erro === 'sem-porta';
      E.msgBal = d.ok ? '' : (NO_PC && d.erro === 'sem-porta' ? 'Procurando a balança. Confira o cabo e se ela está ligada.' : d.erro === 'sem-porta' ? 'A balança ainda não foi escolhida. Abra o painel neste computador, menu Balança, e toque em Procurar balança.' : d.mensagem || 'A balança não respondeu.');
    } catch (e) {
      // (484) o programa daqui demorou mais de 1,5 s numa resposta (computador fraco ocupado): segura a tela uns 4 s antes de acusar que ele sumiu
      if (E.online && ++E.falhasProg < 14) { E.estavel = false; return; }
      E.online = false; E.kg = 0; E.estavel = false; E.alerta = true;
      E.msgBal = 'Não achei o programa de impressão neste computador. Ele precisa estar instalado e ligado (painel, Configurações, Impressoras).';
    }
    // demonstração: sem balança por perto a tela funciona igual, com o prato de mentira do botão
    if (TESTE && !E.online) { E.online = true; E.kg = 0; E.estavel = true; E.msgBal = ''; }
  }
  async function ciclo() { await lePeso(); if (E.fase !== 'ligar' && E.fase !== 'enviando' && E.fase !== 'erro') passo(); else pinta(); setTimeout(ciclo, 300); }

  // ----- teclado do prato (funcionário toca no "prato" lá em cima e digita o número) -----
  // Com senha cadastrada no painel, o teclado pede primeiro a senha (conferida no servidor) e só depois o número do prato.
  let digitos = '', tcModo = 'prato', tcSenha = '';
  function tcVisor() { $('#tc-visor').textContent = tcModo === 'senha' ? '•'.repeat(digitos.length) : digitos; }
  function tcPasso(modo) {
    tcModo = modo; digitos = ''; $('#tc-m').textContent = ''; tcVisor();
    $('#tc-titulo').textContent = modo === 'senha' ? 'Senha' : modo === 'cartao' ? 'Cartão da comanda' : 'Trocar o prato';
    $('#tc-texto').textContent = modo === 'senha' ? 'Digite a senha para trocar o prato.' : modo === 'cartao' ? 'Digite o número impresso no cartão.' : 'Digite o número do prato que está no buffet agora.';
    $('#tc-lista').hidden = modo !== 'prato';
  }
  function abreTeclado(cartao) {
    if (cartao !== true && (E.fase !== 'espera' || !C.pratos.length)) return;
    tcSenha = ''; tcPasso(cartao === true ? 'cartao' : TEM_SENHA ? 'senha' : 'prato');
    $('#tc-teclas').innerHTML = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Fechar', '0', 'OK'].map((t) => `<button type="button" data-t="${t}"${t === 'OK' ? ' class="ok"' : ''}${t === 'Fechar' ? ' style="font-size:calc(var(--u)*1.3)"' : ''}>${t}</button>`).join('');
    $('#tc-lista').innerHTML = C.pratos.map((p) => `<div>${('0' + p.n).slice(-2)} · ${esc(p.nome)} · ${p.g} g${p.n === C.prato ? ' (em uso)' : ''}</div>`).join('');
    $('#teclado').hidden = false; window.Totem.estado.modo = 'conversa';
  }
  function fechaTeclado() { $('#teclado').hidden = true; if (E.fase === 'espera') window.Totem.estado.modo = 'standby'; }
  async function tecla(t) {
    if (t === 'Fechar') return fechaTeclado();
    if (t !== 'OK') { digitos = tcModo === 'senha' ? (digitos + t).slice(0, 8) : (digitos + t).slice(tcModo === 'cartao' ? -4 : -2); tcVisor(); $('#tc-m').textContent = ''; return; }
    const prato_ = (corpo) => fetch(API + '/live/balanca-prato', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ loja: LOJA, k: KEY }, corpo)) }).then((r) => r.json());
    if (tcModo === 'cartao') { const c = parseInt(digitos, 10) || 0; if (!c) return; fechaTeclado(); cartaoLido(c); return; }
    if (tcModo === 'senha') {
      if (!digitos) return;
      try {
        const d = await prato_({ soSenha: 1, senha: digitos });
        if (!d.ok) { bip(220); digitos = ''; tcVisor(); $('#tc-m').textContent = d.mensagem || 'Senha incorreta.'; return; }
        tcSenha = digitos; tcPasso('prato');
      } catch (e) { $('#tc-m').textContent = 'Sem conexão.'; }
      return;
    }
    const n = parseInt(digitos, 10) || 0, p = C.pratos.find((x) => x.n === n);
    if (!p) { $('#tc-m').textContent = 'Não existe prato com esse número.'; digitos = ''; tcVisor(); return; }
    try {
      // tela de verdade: grava no servidor. Demonstração: só confere (no servidor novo) e troca nesta tela, sem mexer na loja
      if (!TESTE || (SERVIDOR_312 && TEM_SENHA)) {
        const d = await prato_({ n, senha: tcSenha, teste: TESTE ? 1 : undefined });
        if (!d.ok) throw new Error(d.mensagem || 'Não troquei o prato.');
      }
      C.prato = n; pintaFixos(); fechaTeclado(); bip(880);
    } catch (e) { $('#tc-m').textContent = (e && e.message) || 'Sem conexão.'; }
  }

  // ----- toques, leitor de código de barras e teclas de teste -----
  document.addEventListener('click', (ev) => {
    if (E.fase === 'fim' && !ev.target.closest('button') && ev.target.closest('#c-fim')) { voltaInicio(); return; }   // (485) tocou na comanda: já pode vir o próximo prato
    const b = ev.target.closest('button, #ligar'); if (!b) return;
    if (b.id === 'ligar') {
      try { const el = document.documentElement; if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {}); } catch (e) { /* ok */ }
      comecar(); return;
    }
    if (b.dataset.cat) {   // categoria: leva a lista até ela
      const g = $('#grade'), t = g.querySelector(`[data-cat-t="${CSS.escape(b.dataset.cat)}"]`);
      if (t) {
        const alvo = Math.min(t.offsetTop - g.offsetTop - 4, g.scrollHeight - g.clientHeight), de = g.scrollTop;
        g.scrollTo({ top: alvo, behavior: 'smooth' });
        setTimeout(() => { if (Math.abs(g.scrollTop - de) < 2 && Math.abs(alvo - de) > 2) g.scrollTo({ top: alvo, behavior: 'instant' }); }, 500);   // a rolagem suave não andou: vai direto
      }
      document.querySelectorAll('#beb-cats button').forEach((x) => x.classList.toggle('on', x === b));
      E.mexeu = Date.now(); return;
    }
    if (b.dataset.mq !== undefined) { E.qtd = Math.max(1, Math.min(9, E.qtd + (parseInt(b.dataset.mq, 10) || 0))); E.mexeu = Date.now(); pintaModal(); return; }
    if (b.id === 'mi-ok') return void imprimeModal();
    if (b.id === 'mi-x') return void fechaModal();
    if (b.dataset.q !== undefined) { if (E.fase === 'espera' || E.fase === 'pesando' || E.fase === 'pergunta') { E.qtd = Math.max(1, Math.min(9, E.qtd + (parseInt(b.dataset.q, 10) || 0))); E.mexeu = Date.now(); pinta(); } return; }
    if (b.dataset.sel !== undefined) return void seleciona(b.dataset.sel);
    if (b.dataset.add) return void soma(b.dataset.add, 1);
    if (b.dataset.menos) return void soma(b.dataset.menos, -1);
    if (b.dataset.t) return void tecla(b.dataset.t);
    if (b.id === 'b-sim') { calaFala(); E.mexeu = Date.now(); fase('bebida'); }   // vai escolher a bebida: a narração para
    else if (b.id === 'b-nao' || b.id === 'b-concluir' || b.id === 'b-de-novo') { $('#erro').hidden = true; if (E.fase === 'erro') E.fase = 'pergunta'; concluir(); }
    else if (b.id === 'b-cancelar' || b.id === 'b-desistir') cancelar();
    else if (b.id === 'prato-chip') abreTeclado();
    else if (b.id === 'b-cartao' || b.id === 'cartao-chip') abreTeclado(true);
    else if (b.id === 'b-demo-poe') { if (E.fase === 'espera') { E.travado = false; E.simKg = r3(0.35 + Math.random() * 0.5 + prato().g / 1000); pinta(); } }
    else if (b.id === 'b-demo-tira') { E.simKg = 0; pinta(); }
    else if (b.id === 'b-pix') abrePix();
    else if (b.id === 'b-depois' || b.id === 'b-pix-voltar') voltaInicio();
  });
  // a categoria acesa acompanha a rolagem da lista (e rolar conta como o cliente mexendo na tela)
  $('#grade').addEventListener('scroll', () => {
    const g = $('#grade'); let atual = '';
    g.querySelectorAll('[data-cat-t]').forEach((t) => { if (t.offsetTop - g.offsetTop <= g.scrollTop + 40) atual = t.dataset.catT; });
    if (g.scrollTop + g.clientHeight >= g.scrollHeight - 4) { const ts = g.querySelectorAll('[data-cat-t]'); if (ts.length) atual = ts[ts.length - 1].dataset.catT; }
    document.querySelectorAll('#beb-cats button').forEach((b, i) => b.classList.toggle('on', atual ? b.dataset.cat === atual : i === 0));
    E.mexeu = Date.now();
  }, { passive: true });
  // leitor de código de barras (funciona como um teclado muito rápido que termina com Enter)
  let buf = '', ultima = 0;
  document.addEventListener('keydown', (ev) => {
    const t = Date.now();
    if (ev.key === 'Enter') { if (buf.length >= 6 && t - ultima < 150) { ev.preventDefault(); bipou(buf); } buf = ''; return; }
    if (ev.key.length === 1 && /[0-9A-Za-z-]/.test(ev.key)) { if (t - ultima > 100) buf = ''; buf += ev.key; ultima = t; }
    if (TESTE) {   /* no teste, P põe um prato de mentira e R retira (vale mesmo com a balança ligada) */ if (ev.key === 'p' || ev.key === 'P') E.simKg = r3(0.3 + Math.random() * 0.6 + prato().g / 1000); if (ev.key === 'r' || ev.key === 'R') E.simKg = 0; }
  }, true);

  function comecar() {
    try { window.Voz && window.Voz.destravar && window.Voz.destravar(); } catch (e) { /* ok */ }
    bip(660); aquece(); ligaSom(); preparaClipes(); fase('espera');
  }

  // ----- começa -----
  (async function () {
    if (!TESTE && (!LOJA || !KEY)) { $('#carregando').textContent = 'Abra esta tela pelo link do painel, no menu Balança.'; return; }
    try { await carregaConfig(); } catch (e) { $('#carregando').textContent = (e && e.message) || 'Não carregou.'; setTimeout(() => location.reload(), 30000); return; }
    if (!TESTE && !C.ativo) { $('#carregando').textContent = 'A balança do buffet está desligada. Ligue no painel, no menu Balança.'; setTimeout(() => location.reload(), 30000); return; }
    if (C.cartao) FIXAS.fim = 'Prontinho! Bom apetite!';
    pintaFixos(); document.body.classList.add('pronto'); if (NO_PC) comecar(); else fase('ligar'); ciclo();
    // o preço do quilo muda com o horário e o prato pode ser trocado no painel: confere a cada minuto, só com a tela parada
    setInterval(async () => { if (E.fase !== 'espera' || !$('#teclado').hidden || E.modal) return; aquece(); try { await carregaConfig(); pintaFixos(); } catch (e) { /* tenta de novo no próximo minuto */ } }, 60000);
  })();
})();
