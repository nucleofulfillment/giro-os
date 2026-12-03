/* LiveFood Impressora — programa de impressão do restaurante
   Busca a fila de etiquetas no Worker e imprime direto nas impressoras: de rede (porta 9100) ou ligadas neste
   computador pelo cabo USB. No config.json, a impressora de cada setor é:
     um IP (192.168.0.50)                 -> impressora de rede
     USB:VID_0416&PID_5011#83700000000    -> impressora USB comum (o Windows mostra como "Suporte de impressão USB");
                                             os bytes vão direto para ela, sem instalar driver nem criar impressora no Windows
     uma porta (COM4)                     -> impressora que aparece como porta serial
   A loja não usa tela preta: o ícone "LiveFood Impressora" abre a tela de configuração (servida por este programa em
   http://127.0.0.1:17865, só neste computador) numa janela própria. Uma peça pequena (vigia.js) mantém o programa ligado,
   liga junto com o Windows e volta a versão anterior se uma atualização não abrir.
   Usos:
     node giro-impressao.js --instalar LOJA CHAVE  -> instala (ou atualiza) mantendo as impressoras já escolhidas
      (com "atendimento" no fim, instala também o ícone do Atendimento do balcão)
     node giro-impressao.js --servico              -> fica rodando e imprimindo (quem chama é o vigia.js)
     node giro-impressao.js --abrir                -> abre a tela
     node giro-impressao.js --teste cozinha        (ou bar / caixa / fiscal) -> imprime uma etiqueta de teste
     node giro-impressao.js --balanca [COM5]       -> só a balança do buffet: acha a porta e mostra o peso na tela
*/
'use strict';
const fs = require('fs'), net = require('net'), os = require('os'), path = require('path'), readline = require('readline');
const crypto = require('crypto'), cp = require('child_process');

const VERSAO = 3;   /* aumente a cada versão nova (o liberar.ps1 lê este número) */
const CFG_FILE = path.join(__dirname, 'config.json'), LOG_FILE = path.join(__dirname, 'impressao.log');
const API_PADRAO = 'https://giro-os-api.nucleofull.workers.dev';
const SITE_ATEND = process.env.LF_ATEND || 'https://livefood.tec.br/atendimento.html?pc=1';
const SITE = process.env.LF_SITE || 'https://livefood.tec.br/impressao/';
const PORTA = Number(process.env.LF_PORTA) || 17865;
const SUFIXO = process.env.LF_PIPE ? '-' + process.env.LF_PIPE : '';
const COLS = 48;   /* 80 mm, fonte A */
const dorme = ms => new Promise(r => setTimeout(r, ms));

const recentes = [];
function log(m) {
  const l = new Date().toLocaleString('pt-BR') + '  ' + m; console.log(l);
  recentes.push(l); if (recentes.length > 60) recentes.shift();
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1500000) fs.writeFileSync(LOG_FILE, fs.readFileSync(LOG_FILE, 'utf8').slice(-300000));
    fs.appendFileSync(LOG_FILE, l + '\n');
  } catch (e) {}
}
function ultimasLinhas(n) { try { return fs.readFileSync(LOG_FILE, 'utf8').split(/\r?\n/).filter(Boolean).slice(-n); } catch (e) { return recentes.slice(-n); } }
function lerJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch (e) { return null; } }
/* grava num arquivo ao lado e troca de uma vez: queda de luz no meio não deixa o arquivo pela metade */
function gravarArquivo(f, txt) { const t = f + '.tmp'; fs.writeFileSync(t, txt); fs.renameSync(t, f); }
function lerCfg() { return lerJson(CFG_FILE) || lerJson(CFG_FILE + '.bak'); }
function gravarCfg(c) {
  if (lerJson(CFG_FILE)) { try { fs.copyFileSync(CFG_FILE, CFG_FILE + '.bak'); } catch (e) {} }
  gravarArquivo(CFG_FILE, JSON.stringify(c, null, 2));
}
function perguntar(q) { return new Promise(r => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, a => { rl.close(); r(a.trim()); }); }); }
async function http(url, opt) { const r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(20000) }, opt)); let d = {}; try { d = await r.json(); } catch (e) {} d._h = r.status; return d; }

/* ── texto → bytes (CP860 português; "semAcento" tira os acentos) ── */
const CP860 = { 'Ç':0x80,'ü':0x81,'é':0x82,'â':0x83,'ã':0x84,'à':0x85,'Á':0x86,'ç':0x87,'ê':0x88,'Ê':0x89,'è':0x8A,'Í':0x8B,'Ô':0x8C,'ì':0x8D,'Ã':0x8E,'Â':0x8F,'É':0x90,'À':0x91,'È':0x92,'ô':0x93,'õ':0x94,'ò':0x95,'Ú':0x96,'ù':0x97,'Ì':0x98,'Õ':0x99,'Ü':0x9A,'Ù':0x9D,'Ó':0x9F,'á':0xA0,'í':0xA1,'ó':0xA2,'ú':0xA3,'ñ':0xA4,'Ñ':0xA5,'ª':0xA6,'º':0xA7,'·':0x2E };
function semAc(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function bytesTxt(s, cfg) {
  s = String(s).replace(/·/g, '-').replace(/[–—]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  if (cfg.semAcento) s = semAc(s);
  const out = [];
  for (const ch of s) { const c = ch.codePointAt(0); if (c < 128) out.push(c); else if (CP860[ch] !== undefined) out.push(CP860[ch]); else { const b = semAc(ch).codePointAt(0); out.push(b < 128 ? b : 63); } }
  return out;
}

/* ── montagem ESC/POS ── */
function Buf(cfg) { this.b = []; this.cfg = cfg; }
Buf.prototype.raw = function (...a) { this.b.push(...a); return this; };
Buf.prototype.txt = function (s) { this.b.push(...bytesTxt(s, this.cfg)); return this; };
Buf.prototype.ln = function (s) { return this.txt(s || '').raw(10); };
Buf.prototype.align = function (n) { return this.raw(0x1B, 0x61, n); };      /* 0 esq, 1 centro, 2 dir */
Buf.prototype.bold = function (on) { return this.raw(0x1B, 0x45, on ? 1 : 0); };
Buf.prototype.size = function (w, h) { return this.raw(0x1D, 0x21, ((w - 1) << 4) | (h - 1)); };
Buf.prototype.inv = function (on) { return this.raw(0x1D, 0x42, on ? 1 : 0); };
function quebra(s, n) { const out = []; let l = ''; String(s).split(' ').forEach(p => { while (p.length > n) { if (l) { out.push(l); l = ''; } out.push(p.slice(0, n)); p = p.slice(n); } if (!l) l = p; else if ((l + ' ' + p).length <= n) l += ' ' + p; else { out.push(l); l = p; } }); if (l) out.push(l); return out.length ? out : ['']; }
function dataHora(ms) { const d = new Date(ms || Date.now()); const o = { timeZone: 'America/Sao_Paulo' }; return d.toLocaleDateString('pt-BR', o) + ' ' + d.toLocaleTimeString('pt-BR', Object.assign({ hour: '2-digit', minute: '2-digit' }, o)); }

/* ── QR versão 1 (21x21), correção M, até 14 caracteres: o número do pedido ── */
function qrMatriz(txt) {
  const d = Buffer.from(String(txt), 'latin1');
  if (!d.length || d.length > 14) return null;
  const bits = [], poe = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  poe(4, 4); poe(d.length, 8); d.forEach(x => poe(x, 8)); poe(0, Math.min(4, 128 - bits.length));
  while (bits.length % 8) bits.push(0);
  const dados = []; for (let i = 0; i < bits.length; i += 8) dados.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let k = 0; dados.length < 16; k++) dados.push(k % 2 ? 17 : 236);
  /* Reed-Solomon em GF(256), 10 bytes de correção */
  const exp = [], log = []; for (let i = 0, x = 1; i < 255; i++) { exp[i] = x; log[x] = i; x <<= 1; if (x & 256) x ^= 285; }
  const mul = (a, b) => (a && b) ? exp[(log[a] + log[b]) % 255] : 0;
  let gerador = [1];
  for (let i = 0; i < 10; i++) { const n = gerador.concat(0); for (let j = 1; j < n.length; j++) n[j] ^= mul(gerador[j - 1], exp[i]); gerador = n; }
  const resto = dados.concat(new Array(10).fill(0));
  for (let i = 0; i < 16; i++) { const f = resto[i]; if (f) for (let j = 1; j < gerador.length; j++) resto[i + j] ^= mul(gerador[j], f); }
  const todos = dados.concat(resto.slice(16));
  /* desenho: marcas de posição, de tempo, módulo fixo e informação de formato (M, máscara 0) */
  const N = 21, m = [], fixo = [];
  for (let y = 0; y < N; y++) { m.push(new Array(N).fill(0)); fixo.push(new Array(N).fill(false)); }
  const marca = (x, y, v) => { m[y][x] = v ? 1 : 0; fixo[y][x] = true; };
  [[0, 0], [14, 0], [0, 14]].forEach(([ox, oy]) => {
    for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) {
      const px = ox + x, py = oy + y; if (px < 0 || py < 0 || px >= N || py >= N) continue;
      const dist = Math.max(Math.abs(x - 3), Math.abs(y - 3)); marca(px, py, dist !== 2 && dist !== 4);
    }
  });
  for (let i = 8; i < 13; i++) { marca(i, 6, i % 2 === 0); marca(6, i, i % 2 === 0); }
  const formato = 0x5412, f = i => (formato >> i) & 1;
  for (let i = 0; i <= 5; i++) marca(8, i, f(i));
  marca(8, 7, f(6)); marca(8, 8, f(7)); marca(7, 8, f(8));
  for (let i = 9; i < 15; i++) marca(14 - i, 8, f(i));
  for (let i = 0; i < 8; i++) marca(N - 1 - i, 8, f(i));
  for (let i = 8; i < 15; i++) marca(8, N - 15 + i, f(i));
  marca(8, N - 8, 1);
  let k = 0;
  for (let dir = N - 1; dir >= 1; dir -= 2) {
    if (dir === 6) dir = 5;
    const sobe = ((dir + 1) & 2) === 0;
    for (let v = 0; v < N; v++) for (let j = 0; j < 2; j++) {
      const x = dir - j, y = sobe ? N - 1 - v : v;
      if (fixo[y][x]) continue;
      let bit = k < todos.length * 8 ? (todos[k >> 3] >> (7 - (k & 7))) & 1 : 0; k++;
      if ((x + y) % 2 === 0) bit ^= 1;
      m[y][x] = bit;
    }
  }
  return m;
}
/* ── QR maior (versões 1 a 5, correção L, até 106 caracteres): o link do WhatsApp do cliente ── */
function qrMatrizL(txt) {
  const d = Buffer.from(String(txt), 'latin1'), CAP = [0, 19, 34, 55, 80, 108], ECC = [0, 7, 10, 15, 20, 26];
  let v = 0; for (let k = 1; k <= 5; k++) if (d.length + 2 <= CAP[k]) { v = k; break; }
  if (!v || !d.length) return null;
  const nd = CAP[v], ne = ECC[v], bits = [], poe = (x, n) => { for (let q = n - 1; q >= 0; q--) bits.push((x >> q) & 1); };
  poe(4, 4); poe(d.length, 8); d.forEach(x => poe(x, 8)); poe(0, Math.min(4, nd * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const dados = []; for (let q = 0; q < bits.length; q += 8) dados.push(parseInt(bits.slice(q, q + 8).join(''), 2));
  for (let k = 0; dados.length < nd; k++) dados.push(k % 2 ? 17 : 236);
  const exp = [], log = []; for (let q = 0, x = 1; q < 255; q++) { exp[q] = x; log[x] = q; x <<= 1; if (x & 256) x ^= 285; }
  const mul = (a, c) => (a && c) ? exp[(log[a] + log[c]) % 255] : 0;
  let ger = [1];
  for (let q = 0; q < ne; q++) { const n = ger.concat(0); for (let r = 1; r < n.length; r++) n[r] ^= mul(ger[r - 1], exp[q]); ger = n; }
  const resto = dados.concat(new Array(ne).fill(0));
  for (let q = 0; q < nd; q++) { const f = resto[q]; if (f) for (let r = 1; r < ger.length; r++) resto[q + r] ^= mul(ger[r], f); }
  const todos = dados.concat(resto.slice(nd));
  const N = 17 + 4 * v, m = [], fixo = [];
  for (let y = 0; y < N; y++) { m.push(new Array(N).fill(0)); fixo.push(new Array(N).fill(false)); }
  const marca = (x, y, val) => { m[y][x] = val ? 1 : 0; fixo[y][x] = true; };
  [[0, 0], [N - 7, 0], [0, N - 7]].forEach(([ox, oy]) => {
    for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) {
      const px = ox + x, py = oy + y; if (px < 0 || py < 0 || px >= N || py >= N) continue;
      const dist = Math.max(Math.abs(x - 3), Math.abs(y - 3)); marca(px, py, dist !== 2 && dist !== 4);
    }
  });
  if (v >= 2) { const c = N - 7; for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) marca(c + x, c + y, Math.max(Math.abs(x), Math.abs(y)) !== 1); }
  for (let q = 8; q < N - 8; q++) { marca(q, 6, q % 2 === 0); marca(6, q, q % 2 === 0); }
  const formato = 0x77C4, f = q => (formato >> q) & 1;   /* correção L, máscara 0 */
  for (let q = 0; q <= 5; q++) marca(8, q, f(q));
  marca(8, 7, f(6)); marca(8, 8, f(7)); marca(7, 8, f(8));
  for (let q = 9; q < 15; q++) marca(14 - q, 8, f(q));
  for (let q = 0; q < 8; q++) marca(N - 1 - q, 8, f(q));
  for (let q = 8; q < 15; q++) marca(8, N - 15 + q, f(q));
  marca(8, N - 8, 1);
  let k = 0;
  for (let dir = N - 1; dir >= 1; dir -= 2) {
    if (dir === 6) dir = 5;
    const sobe = ((dir + 1) & 2) === 0;
    for (let t = 0; t < N; t++) for (let r = 0; r < 2; r++) {
      const x = dir - r, y = sobe ? N - 1 - t : t;
      if (fixo[y][x]) continue;
      let bit = k < todos.length * 8 ? (todos[k >> 3] >> (7 - (k & 7))) & 1 : 0; k++;
      if ((x + y) % 2 === 0) bit ^= 1;
      m[y][x] = bit;
    }
  }
  return m;
}
/* letras 5x7 para escrever o número do pedido dentro da imagem, ao lado do QR */
const LETRAS = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'], '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00010', '00100', '01000', '11111'], '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'], '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['00110', '01000', '10000', '11110', '10001', '10001', '01110'], '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'], '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'], 'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110']
};
/* imprime o QR do pedido como imagem (GS v 0), com o número grande ao lado e, quando houver, o QR do WhatsApp do cliente à direita.
   Devolve true se o número coube ao lado (senão quem chamou imprime o número embaixo). */
function qrImagem(b, txt, zap, numero) {
  const m = qrMatriz(txt); if (!m) return false;
  const W = COLS * 12, esc = 8, borda = 2, lado = (m.length + borda * 2) * esc, margem = 16, larg = W / 8;
  const mz = zap ? qrMatrizL(zap) : null, ez = 4, ladoZ = mz ? (mz.length + 2) * ez : 0, zx = W - margem - ladoZ;
  const alt = Math.max(lado, ladoZ), oy = Math.round((alt - lado) / 2), zy = Math.round((alt - ladoZ) / 2);
  const t = String(numero || txt).toUpperCase(), temLetras = t.split('').every(c => LETRAS[c]);
  const livre = W - margem - lado - 24 - 8 - (mz ? ladoZ + margem + 8 : 0);
  const s = temLetras ? Math.min(6, Math.floor(livre / (t.length * 6))) : 0, aoLado = s >= 4;
  const tx = margem + lado + 24, ty = Math.round((alt - 7 * s) / 2);
  const preto = (x, y) => {
    if (x >= margem && x < margem + lado) { const mx = Math.floor((x - margem) / esc) - borda, my = Math.floor((y - oy) / esc) - borda; return y >= oy && my >= 0 && my < m.length && mx >= 0 && mx < m.length && !!m[my][mx]; }
    if (mz && x >= zx && x < zx + ladoZ) { const mx = Math.floor((x - zx) / ez) - 1, my = Math.floor((y - zy) / ez) - 1; return y >= zy && my >= 0 && my < mz.length && mx >= 0 && mx < mz.length && !!mz[my][mx]; }
    if (aoLado && x >= tx && x < tx + t.length * 6 * s && y >= ty && y < ty + 7 * s) { const k = Math.floor((x - tx) / (6 * s)), cx = Math.floor(((x - tx) % (6 * s)) / s), g = LETRAS[t[k]]; return !!g && cx < 5 && g[Math.floor((y - ty) / s)][cx] === '1'; }
    return false;
  };
  b.align(0).raw(0x1D, 0x76, 0x30, 0, larg & 255, larg >> 8, alt & 255, alt >> 8);
  for (let y = 0; y < alt; y++) for (let bx = 0; bx < larg; bx++) { let byte = 0; for (let k = 0; k < 8; k++) if (preto(bx * 8 + k, y)) byte |= 0x80 >> k; b.raw(byte); }
  return aoLado;
}

/* QR do WhatsApp sozinho, no meio da largura do papel */
function qrZap(b, url) {
  const mz = qrMatrizL(url); if (!mz) return;
  const W = COLS * 12, ez = 4, borda = 2, lado = (mz.length + borda * 2) * ez, larg = W / 8, x0 = Math.round((W - lado) / 2);
  b.align(0).raw(0x1D, 0x76, 0x30, 0, larg & 255, larg >> 8, lado & 255, lado >> 8);
  for (let y = 0; y < lado; y++) for (let bx = 0; bx < larg; bx++) {
    let byte = 0;
    for (let k = 0; k < 8; k++) {
      const x = bx * 8 + k; if (x < x0 || x >= x0 + lado) continue;
      const mx = Math.floor((x - x0) / ez) - borda, my = Math.floor(y / ez) - borda;
      if (my >= 0 && my < mz.length && mx >= 0 && mx < mz.length && mz[my][mx]) byte |= 0x80 >> k;
    }
    b.raw(byte);
  }
}

function etiqueta(p, cfg) {
  const b = new Buf(cfg), tr = '-'.repeat(COLS), setor = p.setor === 'bar' ? 'BAR' : (p.setor === 'caixa' ? 'CAIXA' : 'COZINHA');
  b.raw(0x1B, 0x40, 0x1B, 0x74, cfg.codepage == null ? 3 : cfg.codepage);   /* inicia + tabela de caracteres */
  b.align(1).bold(true).size(1, 2); quebra(p.empresa || '', COLS).forEach(l => b.ln(l)); b.size(1, 1);
  b.ln(setor.split('').join(' ') + (p.reimp ? '  -  2a VIA' : ''));
  /* (250) ficha do bar dividida: BEBIDA PRONTA / BEBIDA DE PREPARO logo abaixo do setor */
  if (p.grupo === 'pronta' || p.grupo === 'preparo') b.size(1, 2).ln(p.grupo === 'preparo' ? 'BEBIDA DE PREPARO' : 'BEBIDA PRONTA').size(1, 1);
  b.bold(false).align(0).ln(tr);
  /* QR do WhatsApp do cliente no ALTO da comanda, longe do QR do pedido (rodapé), para a maquininha não ler o código errado.
     O garçom aponta a câmera do celular dele e a conversa abre com o aviso já escrito. */
  if (/^55\d{10,11}$/.test(String(p.zap || ''))) {
    const nPed = String(p.lab).split('-')[0].replace(/\D/g, '');
    let zap = 'https://wa.me/' + p.zap + '?text=' + encodeURIComponent('Seu pedido ' + nPed + ' esta pronto');
    if (zap.length > 104) zap = 'https://wa.me/' + p.zap;
    b.align(1).bold(true).ln('AVISAR O CLIENTE PELO WHATSAPP').bold(false).ln('Aponte a camera do seu celular');
    qrZap(b, zap);
    b.align(0).ln(tr);
  }
  const local = p.mesa ? ((p.modo === 'balcao' ? 'BALCAO ' : 'MESA ') + p.mesa) : (p.modo === 'balcao' ? 'BALCAO' : 'CLIENTE ' + (p.joia || ''));
  /* (335) mesa com grupo (Mesa bistro, Mesa baixa...): número grande em bloco preto e o grupo ao lado; se não couber, o grupo vai embaixo */
  const gMesa = (p.mesa && p.modo !== 'balcao' && p.mg) ? String(p.mg).toUpperCase().slice(0, 30) : '', nMesa = String(p.mesa || '');
  /* (336) morador por apartamento (link /ap): AP grande em bloco preto com a palavra ao lado e o nome de quem pediu logo abaixo */
  const nAp = String(p.ap || '').toUpperCase();
  if (nAp && nAp.length <= 6) {
    const tAp = p.apTorre ? 'TORRE ' + String(p.apTorre).toUpperCase() : 'APARTAMENTO';   /* (337) com torre: "TORRE B" ao lado do AP */
    b.align(1);
    if ((nAp.length + 2) * 4 + 2 + tAp.length <= COLS) b.inv(true).bold(true).size(4, 4).txt(' ' + nAp + ' ').inv(false).size(1, 2).txt('  ' + tAp).size(1, 1).bold(false).raw(10);
    else b.inv(true).bold(true).size(4, 4).ln(' ' + nAp + ' ').inv(false).size(1, 2).ln(tAp).size(1, 1).bold(false);
    if (p.apNome) { b.bold(true).size(2, 2); quebra(String(p.apNome).toUpperCase(), Math.floor(COLS / 2)).forEach(l => b.ln(l)); b.size(1, 1).bold(false); }
    b.align(0);
  } else if (gMesa && nMesa.length <= 4) {
    const larg = (nMesa.length + 2) * 4 + 2 + gMesa.length;
    b.align(1);
    if (larg <= COLS) b.inv(true).bold(true).size(4, 4).txt(' ' + nMesa + ' ').inv(false).size(1, 2).txt('  ' + gMesa).size(1, 1).bold(false).raw(10);
    else b.inv(true).bold(true).size(4, 4).ln(' ' + nMesa + ' ').inv(false).size(1, 2).ln(gMesa).size(1, 1).bold(false);
    b.align(0);
  } else b.align(1).inv(true).bold(true).size(2, 3).ln(' ' + local + ' ').size(1, 1).inv(false).bold(false).align(0);
  if (p.copos > 0) b.align(1).bold(true).size(2, 2).ln('COPOS: ' + p.copos).size(1, 1).bold(false).align(0);   /* (250) copos que o garçom pediu */
  const esq = 'Pedido #' + (p.cod || p.lab), dir = dataHora(p.criado); b.bold(true).txt(esq).bold(false).ln(' '.repeat(Math.max(1, COLS - esq.length - dir.length)) + dir);
  if (p.nome && p.joia) { b.raw(10).bold(true).size(1, 2); quebra(p.nome + ' [' + p.joia + ']', COLS).forEach(l => b.ln(l)); b.size(1, 1).bold(false); }
  if (p.atend) b.ln('Atendente: ' + p.atend);
  b.ln(tr);
  (p.l || []).forEach(l => {
    const pre = l.qty + 'x ', nm = quebra(String(l.nome).toUpperCase(), COLS - pre.length);
    b.bold(true).size(1, 2).ln(pre + nm[0]); nm.slice(1).forEach(x => b.ln(' '.repeat(pre.length) + x)); b.size(1, 1).bold(false);
    const sub = []; if (l.tam) sub.push(l.tam); const n = (l.sab || []).length; (l.sab || []).forEach(x => sub.push((n > 1 ? '1/' + n + ' ' : '') + x)); if (l.borda) sub.push('Borda: ' + l.borda); (l.adds || []).forEach(a => sub.push('+ ' + a));
    b.bold(true).size(1, 2);
    sub.forEach(s => quebra(s, COLS - 3).forEach(x => b.ln('   ' + x)));
    if (l.obs) quebra('>> ' + String(l.obs).toUpperCase(), COLS - 3).forEach(x => b.ln('   ' + x));
    b.size(1, 1).bold(false);
    b.raw(10);
  });
  if (p.obs) { b.ln(tr).bold(true).size(1, 2); quebra('OBS: ' + p.obs, COLS).forEach(x => b.ln(x)); b.size(1, 1).bold(false); }
  /* total do pedido: referência para o garçom cobrar */
  if (Number(p.total) > 0) { const te = Number(p.totalPedido) > 0 ? 'TOTAL DESTA COMANDA' : 'TOTAL DO PEDIDO', td = 'R$ ' + Number(p.total).toFixed(2).replace('.', ','); b.ln(tr).bold(true).size(1, 2).ln(te + ' '.repeat(Math.max(1, COLS - te.length - td.length)) + td).size(1, 1).bold(false); if (Number(p.totalPedido) > 0) b.ln('Pedido completo: R$ ' + Number(p.totalPedido).toFixed(2).replace('.', ',')); }
  b.ln(tr).align(1);
  const cod = String(p.lab).replace(/[^0-9A-Za-z-]/g, '');
  /* QR com o mesmo número: a câmera da maquininha lê melhor que as barras. Vai como IMAGEM, porque muita impressora ignora o comando próprio de QR */
  /* só o QR (sem o código de barras) e o número ao lado: menos papel */
  if (!qrImagem(b, cod, '', p.cod)) b.align(1).bold(true).size(1, 2).ln(String(p.cod || p.lab)).size(1, 1).bold(false);
  b.raw(10, 10, 10, 0x1D, 0x56, 66, 3);   /* avança e corta */
  return Buffer.from(b.b);
}

/* (309) TICKET DO CLIENTE (setor caixa, vindo do totem): senha grande, itens com preço (pronto x preparo separados quando o pedido é misto), total, pagamento e o que o cliente deve fazer.
   Leva o mesmo código de barras da comanda da cozinha, para o operador conferir um papel com o outro. Programa instalado antes do 309 não conhece este formato e imprime a ficha CAIXA comum. */
function ticketCliente(p, cfg) {
  const b = new Buf(cfg), tr = '-'.repeat(COLS), par = (a, d) => a + ' '.repeat(Math.max(1, COLS - a.length - d.length)) + d;
  b.raw(0x1B, 0x40, 0x1B, 0x74, cfg.codepage == null ? 3 : cfg.codepage);
  b.align(1).bold(true).size(1, 2); quebra(p.empresa || '', COLS).forEach(l => b.ln(l)); b.size(1, 1);
  b.ln('T I C K E T   D O   C L I E N T E').bold(false).align(0).ln(tr);
  b.align(1).inv(true).bold(true).size(2, 3).ln(' SENHA ' + p.lab + ' ').size(1, 1).inv(false).bold(false).align(0);
  b.ln(par(p.modo === 'levar' ? 'Para levar' : (p.modo === 'aqui' ? 'Consumir aqui' : ''), dataHora(p.criado)));
  if (p.cliente) b.bold(true).ln('Cliente: ' + p.cliente).bold(false);
  b.ln(tr);
  const item = l => {
    const pre = l.qty + 'x ', preco = l.preco || '', nm = quebra(String(l.nome), COLS - pre.length - preco.length - 1);
    b.bold(true).ln(par(pre + nm[0], preco)).bold(false); nm.slice(1).forEach(x => b.ln(' '.repeat(pre.length) + x));
    if (l.desc) quebra(l.desc, COLS - 3).forEach(x => b.ln('   ' + x));
  };
  const itens = p.l || [];
  if (p.misto) {
    const pro = itens.filter(l => l.grupo === 'pronto'), prep = itens.filter(l => l.grupo !== 'pronto');
    if (pro.length) { b.align(1).bold(true).ln('== PRONTO PARA RETIRAR ==').bold(false).align(0); pro.forEach(item); }
    if (prep.length) { b.align(1).bold(true).ln('== EM PREPARO ==').bold(false).align(0); prep.forEach(item); }
  } else itens.forEach(item);
  b.ln(tr).bold(true).size(1, 2).ln(par('TOTAL', p.total || '')).size(1, 1).bold(false);
  if (p.pagto) b.ln(p.pagto);
  if (p.nsu || p.aut) b.ln('NSU ' + (p.nsu || '-') + '  AUT ' + (p.aut || '-'));
  b.ln(tr).align(1).bold(true);
  if (p.soPronto) b.size(1, 2).ln('PEDIDO PRONTO').size(1, 1).ln('Entregue este ticket no balcao').ln('para retirar');
  else { b.size(1, 2).ln('AGUARDE A SUA SENHA').size(1, 1).ln('Retire no balcao quando for chamada'); if (p.misto) b.ln('Itens prontos: retire ja'); b.ln('Guarde este ticket'); }
  b.bold(false);
  if (p.sim) b.raw(10).ln('*** SIMULACAO - nada foi cobrado ***');
  const cod = String(p.lab).replace(/[^0-9A-Za-z-]/g, '');
  b.raw(10, 0x1D, 0x68, 70, 0x1D, 0x77, 2, 0x1D, 0x48, 0, 0x1D, 0x6B, 73, cod.length + 2, 0x7B, 0x42, ...bytesTxt(cod, cfg)).raw(10);
  b.bold(true).size(1, 2).ln(String(p.lab)).size(1, 1).bold(false);
  b.raw(10, 10, 10, 0x1D, 0x56, 66, 3);   /* avança e corta */
  return Buffer.from(b.b);
}

/* (310) COMANDA DO BUFFET POR QUILO (setor caixa, vinda da tela da balança): número grande, o peso e o valor do prato, as bebidas,
   o total e o código de barras — o mesmo número que o Atendimento bipa para lançar mais bebidas e para fechar a conta. */
function comandaBuffet(p, cfg) {
  const b = new Buf(cfg), tr = '-'.repeat(COLS), par = (a, d) => a + ' '.repeat(Math.max(1, COLS - a.length - d.length)) + d;
  b.raw(0x1B, 0x40, 0x1B, 0x74, cfg.codepage == null ? 3 : cfg.codepage);
  b.align(1).bold(true).size(1, 2); quebra(p.empresa || '', COLS).forEach(l => b.ln(l)); b.size(1, 1);
  b.ln('C O M A N D A   D O   B U F F E T').bold(false).align(0).ln(tr);
  b.align(1).inv(true).bold(true).size(2, 3).ln(' COMANDA ' + p.lab + ' ').size(1, 1).inv(false).bold(false).align(0);
  b.ln(par('', dataHora(p.criado))).ln(tr);
  (p.l || []).forEach(l => {
    const pre = l.qty + 'x ', preco = l.preco || '', nm = quebra(String(l.nome), COLS - pre.length - preco.length - 1);
    b.bold(true).ln(par(pre + nm[0], preco)).bold(false); nm.slice(1).forEach(x => b.ln(' '.repeat(pre.length) + x));
    if (l.desc) quebra(l.desc, COLS - 3).forEach(x => b.ln('   ' + x));
  });
  b.ln(tr).bold(true).size(1, 2).ln(par('TOTAL', p.total || '')).size(1, 1).bold(false);
  b.ln(tr).align(1).bold(true).size(1, 2).ln('PAGUE NO CAIXA AO SAIR').size(1, 1).bold(false);
  b.ln('Quer mais uma bebida? Apresente esta comanda.').ln('Guarde este papel.');
  /* (311) QR da conta: o cliente aponta a câmera do celular, vê a comanda e paga por Pix (quando a loja recebe Pix pelo sistema) */
  if (p.qr) {
    const d = Buffer.from(String(p.qr), 'latin1'), n = d.length + 3;
    b.raw(10).bold(true).ln(p.pix ? 'PAGUE PELO CELULAR COM PIX' : 'VEJA A SUA CONTA NO CELULAR').bold(false).ln('Aponte a camera para o codigo abaixo');
    b.raw(0x1D, 0x28, 0x6B, 4, 0, 0x31, 0x41, 0x32, 0);          /* QR modelo 2 */
    b.raw(0x1D, 0x28, 0x6B, 3, 0, 0x31, 0x43, 6);                /* tamanho do ponto */
    b.raw(0x1D, 0x28, 0x6B, 3, 0, 0x31, 0x45, 0x31);             /* correção de erro M */
    b.raw(0x1D, 0x28, 0x6B, n & 255, n >> 8, 0x31, 0x50, 0x30, ...d);   /* guarda o texto */
    b.raw(0x1D, 0x28, 0x6B, 3, 0, 0x31, 0x51, 0x30).raw(10);     /* imprime */
  }
  /* código de barras com zeros à esquerda (000123): o leitor do caixa precisa de pelo menos 6 números para reconhecer a comanda */
  const cod = /^\d+$/.test(String(p.lab)) ? String(p.lab).padStart(6, '0') : String(p.lab).replace(/[^0-9A-Za-z-]/g, '');
  b.raw(10, 0x1D, 0x68, 70, 0x1D, 0x77, 2, 0x1D, 0x48, 0, 0x1D, 0x6B, 73, cod.length + 2, 0x7B, 0x42, ...bytesTxt(cod, cfg)).raw(10);
  b.bold(true).size(1, 2).ln(String(p.lab)).size(1, 1).bold(false);
  b.raw(10, 10, 10, 0x1D, 0x56, 66, 3);   /* avança e corta */
  return Buffer.from(b.b);
}

/* (378) CUPOM DA NFC-e (DANFE NFC-e): os dados vêm prontos do servidor, tirados do XML autorizado. Sai na impressora do setor escolhido pela loja
   (cozinha, bar, caixa ou "fiscal", a impressora própria da nota). O QR Code vai pelo comando próprio da impressora, porque o endereço é comprido demais para a imagem. */
function cupomNfce(p, cfg) {
  const b = new Buf(cfg), tr = '-'.repeat(COLS), par = (a, d) => { a = String(a); d = String(d); return a + ' '.repeat(Math.max(1, COLS - a.length - d.length)) + d; };
  const centro = s => quebra(String(s || ''), COLS).forEach(l => b.ln(l));
  b.raw(0x1B, 0x40, 0x1B, 0x74, cfg.codepage == null ? 3 : cfg.codepage);
  b.align(1).bold(true); centro(p.emp); b.bold(false);
  centro([p.razao && p.razao !== p.emp ? p.razao : '', p.cnpj ? 'CNPJ: ' + p.cnpj : ''].filter(Boolean).join(' - '));
  if (p.end) centro(p.end);
  centro([p.ie ? 'IE: ' + p.ie : '', p.tel ? 'Fone: ' + p.tel : ''].filter(Boolean).join('  '));
  b.bold(true); centro('DOCUMENTO AUXILIAR DA NOTA FISCAL DE CONSUMIDOR ELETRONICA');
  if (p.hom) centro('NFC-e EMITIDA EM AMBIENTE DE TESTE - SEM VALOR FISCAL');
  b.bold(false).align(0).ln(tr);
  b.bold(true).ln('CODIGO         DESCRICAO').ln(par('QTDE UN   VL UNIT', 'VL TOTAL')).bold(false).ln(tr);
  (p.l || []).forEach(l => {
    const cod = String(l.cod || '').slice(0, 14), ds = quebra(String(l.desc || ''), COLS - 15);
    b.ln(cod + ' '.repeat(15 - cod.length) + ds[0]); ds.slice(1).forEach(x => b.ln(' '.repeat(15) + x));
    b.ln(par((l.q || '') + ' ' + (l.un || '') + '  x ' + (l.vu || ''), l.vt || ''));
  });
  b.ln(tr).ln(par('QTD TOTAL DE ITENS', p.qtd || String((p.l || []).length))).ln(par('VALOR TOTAL R$', p.sub || p.total || ''));
  if (p.desc) b.ln(par('Desconto R$', '-' + p.desc));
  if (p.outros) b.ln(par('Acrescimos R$', p.outros));
  if (p.desc || p.outros) b.bold(true).ln(par('VALOR A PAGAR R$', p.total || '')).bold(false);
  b.ln(tr).bold(true).ln(par('FORMA PAGAMENTO', 'VALOR PAGO R$')).bold(false);
  (p.pg || []).forEach(x => b.ln(par(x.f || '', x.v || '')));
  b.ln(par('Troco R$', p.troco || '0,00')).ln(tr);
  b.align(1).bold(true).ln('Consulte pela Chave de Acesso em:').bold(false); centro(p.url);
  const ch = String(p.chave || '').replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 '); if (ch) { b.ln(ch.slice(0, 29).trim()); if (ch.length > 29) b.ln(ch.slice(29).trim()); }
  b.ln(tr).bold(true).ln(p.cons ? 'CONSUMIDOR - CPF/CNPJ ' + p.cons : 'CONSUMIDOR NAO IDENTIFICADO').bold(false);
  b.ln('NFC-e n. ' + (p.num || '') + '  Serie ' + (p.serie || '') + '  ' + (p.emi || ''));
  if (p.prot) b.ln('Protocolo de Autorizacao: ' + p.prot);
  if (p.aut) b.ln('Data de autorizacao: ' + p.aut);
  if (p.qr) {
    const d = Buffer.from(String(p.qr), 'latin1'), n = d.length + 3;
    b.raw(10);
    b.raw(0x1D, 0x28, 0x6B, 4, 0, 0x31, 0x41, 0x32, 0);          /* QR modelo 2 */
    b.raw(0x1D, 0x28, 0x6B, 3, 0, 0x31, 0x43, 5);                /* tamanho do ponto */
    b.raw(0x1D, 0x28, 0x6B, 3, 0, 0x31, 0x45, 0x31);             /* correção de erro M */
    b.raw(0x1D, 0x28, 0x6B, n & 255, n >> 8, 0x31, 0x50, 0x30, ...d);   /* guarda o endereço */
    b.raw(0x1D, 0x28, 0x6B, 3, 0, 0x31, 0x51, 0x30).raw(10);     /* imprime */
  }
  if (p.info) { b.align(0).ln(tr); quebra(String(p.info), COLS).forEach(l => b.ln(l)); }
  b.align(0).raw(10, 10, 10, 0x1D, 0x56, 66, 3);   /* avança e corta */
  return Buffer.from(b.b);
}

/* impressora no cabo USB: o Windows mostra como porta COM e os bytes vão direto para ela, sem passar pela rede */
const ehCom = d => /^COM\d+$/i.test(String(d || ''));
function enviarCom(porta, buf) {
  return new Promise((ok, erro) => {
    let fim = false; const f = e => { if (fim) return; fim = true; clearTimeout(t); e ? erro(e) : ok(); };
    const t = setTimeout(() => f(new Error('tempo esgotado (impressora no cabo não aceitou)')), 12000);
    fs.open('\\\\.\\' + String(porta).toUpperCase(), 'w', (e, fd) => {
      if (e) return f(new Error(e.code === 'ENOENT' ? 'porta ' + porta + ' não existe (impressora desligada ou cabo solto)' : e.message));
      fs.write(fd, buf, 0, buf.length, null, e2 => fs.close(fd, () => f(e2 || null)));
    });
  });
}
/* impressora USB comum: o Windows a expõe como um "arquivo de aparelho" e aceita os bytes direto. O Node não consegue abrir
   esse tipo de caminho, então a escrita é feita por um ajudante em PowerShell (usb-envia.ps1, criado ao lado do programa). */
const GUID_USB = '{28d78fad-5a12-11d1-ae5b-0000f803a8c2}';
const ehUsb = d => /^USB:/i.test(String(d || ''));
const AJUDANTE = path.join(__dirname, 'usb-envia.ps1');
const AJUDANTE_TXT = [
  'param([string]$Caminho, [string]$Arquivo)',
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -TypeDefinition @'",
  'using System; using System.Runtime.InteropServices; using Microsoft.Win32.SafeHandles;',
  'public static class LfUsb {',
  '  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]',
  '  public static extern SafeFileHandle CreateFile(string n, uint acc, uint share, IntPtr sec, uint disp, uint flags, IntPtr tpl);',
  '  [DllImport("kernel32.dll", SetLastError=true)]',
  '  public static extern bool WriteFile(SafeFileHandle h, byte[] b, uint n, out uint w, IntPtr o);',
  '  public static string Envia(string caminho, byte[] d) {',
  '    SafeFileHandle h = CreateFile(caminho, 0x40000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);',
  '    if (h.IsInvalid) return "ERRO abrir " + Marshal.GetLastWin32Error();',
  '    uint w; bool ok = WriteFile(h, d, (uint)d.Length, out w, IntPtr.Zero); int e = Marshal.GetLastWin32Error(); h.Close();',
  '    return (ok && w == d.Length) ? "OK" : ("ERRO escrever " + e);',
  '  }',
  '}',
  "'@",
  '[LfUsb]::Envia($Caminho, [IO.File]::ReadAllBytes($Arquivo))',
  ''].join('\r\n');
let nUsb = 0;
function enviarUsb(dest, buf) {
  return new Promise((ok, erro) => {
    const caminho = '\\\\?\\USB#' + String(dest).slice(4) + '#' + GUID_USB, tmp = path.join(os.tmpdir(), 'lf-imp-' + process.pid + '-' + (++nUsb) + '.bin');
    try { if (!fs.existsSync(AJUDANTE) || fs.readFileSync(AJUDANTE, 'utf8') !== AJUDANTE_TXT) fs.writeFileSync(AJUDANTE, AJUDANTE_TXT); fs.writeFileSync(tmp, buf); } catch (e) { return erro(e); }
    require('child_process').execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', AJUDANTE, '-Caminho', caminho, '-Arquivo', tmp], { timeout: 60000, windowsHide: true }, (e, out) => {
      try { fs.unlinkSync(tmp); } catch (x) {}
      const r = String(out || '').trim();
      if (r === 'OK') return ok();
      erro(new Error(/abrir 2$/.test(r) ? 'impressora USB não encontrada (desligada ou cabo solto)' : (r || (e && e.message) || 'falha ao escrever na impressora USB')));
    });
  });
}
/* roda um comando sem travar o programa (computador lento pode levar muitos segundos no PowerShell) */
function comando(prog, args, tempo) {
  return new Promise(r => cp.execFile(prog, args, { encoding: 'utf8', timeout: tempo, windowsHide: true, maxBuffer: 4000000 }, (e, out) => r({ ok: !e, out: String(out || ''), erro: e ? (e.killed ? 'demorou demais' : e.message) : '' })));
}
const powershell = (ps, tempo) => comando('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], tempo);

/* impressoras USB comuns ligadas agora neste computador */
async function impressorasUsb() {
  if (process.platform !== 'win32') return { lista: [], erro: '' };
  const ps = "Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.Service -eq 'usbprint' } | ForEach-Object { $d=''; try { $d=(Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName DEVPKEY_Device_BusReportedDeviceDesc -ErrorAction Stop).Data } catch {}; $_.InstanceId + '|' + $d }";
  const r = await powershell(ps, 90000);
  const lista = r.out.split(/\r?\n/).map(l => { const m = /^USB\\([^|]+)\|(.*)$/i.exec(l.trim()); return m ? { porta: 'USB:' + m[1].replace(/\\/g, '#'), nome: (m[2] || '').trim() || 'impressora USB' } : null; }).filter(Boolean);
  return { lista, erro: r.ok ? '' : r.erro };
}
/* portas COM: a lista vem do registro do Windows (na hora, mesmo em computador lento); o nome do aparelho é um extra */
async function portasComRapido() {
  if (process.platform !== 'win32') return [];
  const r = await comando('reg', ['query', 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM'], 20000);
  const portas = []; r.out.split(/\r?\n/).forEach(l => { const m = /REG_SZ\s+(COM\d+)\s*$/i.exec(l); if (m) portas.push({ porta: m[1].toUpperCase(), nome: 'porta serial' }); });
  return portas.sort((a, b) => +a.porta.slice(3) - +b.porta.slice(3));
}
async function portasCom() {
  const base = await portasComRapido(); if (!base.length) return base;
  const ps = "Get-PnpDevice -Class Ports -PresentOnly -ErrorAction SilentlyContinue | ForEach-Object { $d=''; try { $d=(Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName DEVPKEY_Device_BusReportedDeviceDesc -ErrorAction Stop).Data } catch {}; $_.FriendlyName + '|' + $d }";
  const r = await powershell(ps, 60000);
  r.out.split(/\r?\n/).forEach(l => { const m = /\((COM\d+)\)\|(.*)$/.exec(l.trim()); if (!m) return; const p = base.find(x => x.porta === m[1]); if (p) p.nome = (m[2] || '').trim() || l.split('(')[0].trim() || p.nome; });
  return base;
}

function enviarRede(ip, buf) {
  return new Promise((ok, erro) => {
    const s = new net.Socket(); let fim = false; const f = e => { if (fim) return; fim = true; s.destroy(); e ? erro(e) : ok(); };
    s.setTimeout(10000, () => f(new Error('tempo esgotado (impressora não respondeu)')));
    s.on('error', f); s.connect(9100, ip, () => { s.write(buf, () => setTimeout(() => f(null), 400)); });
  });
}
/* uma impressão de cada vez em cada impressora: o teste da tela não se mistura com um pedido */
const filaDestino = new Map();
function enviar(dest, buf) {
  const antes = filaDestino.get(dest) || Promise.resolve();
  const agora = antes.catch(() => {}).then(() => ehUsb(dest) ? enviarUsb(dest, buf) : ehCom(dest) ? enviarCom(dest, buf) : enviarRede(dest, buf));
  filaDestino.set(dest, agora.catch(() => {}));
  return agora;
}

/* aceita o endereço como a pessoa digita: vírgula no lugar do ponto, espaços, ":9100", "com 4" */
function normalizar(txt) {
  let t = String(txt || '').trim(); if (!t) return null;
  if (/^USB:/i.test(t)) return t;
  const c = /^com\s*(\d{1,3})$/i.exec(t); if (c) return 'COM' + Number(c[1]);
  t = t.replace(/[,;]/g, '.').replace(/\s+/g, '').replace(/:9100$/, '');
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(t); if (!m) return null;
  const n = m.slice(1).map(Number); if (n.some(x => x > 255) || n[3] === 0 || n[3] === 255 || n[0] === 0) return null;
  return n.join('.');
}
const tipoDe = d => ehUsb(d) ? 'usb' : ehCom(d) ? 'com' : 'rede';

function portaAberta(ip, tempo) {
  return new Promise(ok => { const s = new net.Socket(); let fim = false; const f = v => { if (fim) return; fim = true; s.destroy(); ok(v); }; s.setTimeout(tempo, () => f(false)); s.on('error', () => f(false)); s.connect(9100, ip, () => f(true)); });
}
async function emLotes(lista, juntos, fazer) {
  let i = 0; const um = async () => { while (i < lista.length) await fazer(lista[i++]); };
  await Promise.all(Array.from({ length: Math.min(juntos, lista.length) }, um));
}
function redesLocais() {
  const bases = new Set();
  Object.values(os.networkInterfaces()).forEach(l => (l || []).forEach(n => { if (n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.')) bases.add(n.address.split('.').slice(0, 3).join('.')); }));
  return Array.from(bases);
}
/* aparelhos que o Windows já conhece na rede: são os primeiros a testar, com mais paciência */
async function vizinhos(bases) {
  const r = await comando('arp', ['-a'], 20000);
  return Array.from(new Set((r.out.match(/\b\d{1,3}(\.\d{1,3}){3}\b/g) || []).filter(ip => bases.indexOf(ip.split('.').slice(0, 3).join('.')) >= 0 && !/\.(0|255)$/.test(ip))));
}

/* a busca vai preenchendo a lista enquanto procura, para a tela mostrar na hora o que já apareceu */
const busca = { rodando: false, pct: 0, fase: '', achadas: [], avisos: [], quando: 0 };
let buscaAtual = null;
function procurar() {
  if (buscaAtual) return buscaAtual;
  Object.assign(busca, { rodando: true, pct: 0, fase: 'Procurando na rede…', achadas: [], avisos: [] });
  const achou = (porta, nome) => { if (!busca.achadas.some(a => a.porta === porta)) busca.achadas.push({ porta, nome: nome || '', tipo: tipoDe(porta) }); };
  const rede = async () => {
    const bases = redesLocais();
    if (!bases.length) { busca.avisos.push('Este computador não está em nenhuma rede. Confira o cabo de rede ou o Wi-Fi.'); return; }
    const gravadas = Object.values((lerCfg() || {}).impressoras || {}).filter(d => tipoDe(d) === 'rede');
    const primeiro = Array.from(new Set(gravadas.concat(await vizinhos(bases))));
    await emLotes(primeiro, 24, async ip => { if (await portaAberta(ip, 5000)) achou(ip); });
    busca.pct = 15;
    const todos = []; bases.forEach(b => { for (let i = 1; i < 255; i++) todos.push(b + '.' + i); });
    const passada = async (tempo, juntos, de, ate) => {
      let n = 0; await emLotes(todos.filter(ip => !busca.achadas.some(a => a.porta === ip)), juntos, async ip => { if (await portaAberta(ip, tempo)) achou(ip); busca.pct = Math.max(busca.pct, Math.round(de + (ate - de) * (++n / todos.length))); });
    };
    await passada(1500, 40, 15, 60);
    if (!busca.achadas.some(a => a.tipo === 'rede')) { busca.fase = 'Ainda não apareceu. Procurando de novo, com mais calma…'; await passada(3500, 32, 60, 90); }
  };
  const cabo = async () => {
    const usb = await impressorasUsb(); usb.lista.forEach(u => achou(u.porta, u.nome));
    if (usb.erro) busca.avisos.push('Não consegui ver as impressoras no cabo USB (o Windows ' + (usb.erro === 'demorou demais' ? 'demorou demais para responder' : 'não respondeu') + '). Toque em Procurar de novo.');
    (await portasCom()).forEach(c => achou(c.porta, c.nome));
  };
  buscaAtual = Promise.all([rede(), cabo()]).catch(e => { busca.avisos.push('A busca falhou: ' + e.message); }).then(() => {
    Object.assign(busca, { rodando: false, pct: 100, fase: '', quando: Date.now() }); buscaAtual = null;
    busca.achadas.sort((a, b) => (a.tipo === 'rede' ? 0 : a.tipo === 'usb' ? 1 : 2) - (b.tipo === 'rede' ? 0 : b.tipo === 'usb' ? 1 : 2) || a.porta.localeCompare(b.porta, 'pt-BR', { numeric: true }));
    log('Busca de impressoras: ' + (busca.achadas.map(a => a.porta).join(', ') || 'nenhuma encontrada') + (busca.avisos.length ? ' (' + busca.avisos.join(' ') + ')' : ''));
    return busca;
  });
  return buscaAtual;
}

/* ── impressora de cada setor: quem não tem uma própria sai na da cozinha (a nota fiscal, na do caixa) ── */
const SETORES = ['cozinha', 'bar', 'caixa', 'fiscal'];
const NOMES = { cozinha: 'Cozinha', bar: 'Bar', caixa: 'Caixa', fiscal: 'Nota fiscal' };
function destinoDe(cfg, setor) {
  const i = (cfg && cfg.impressoras) || {};
  return i[setor] || (setor === 'fiscal' ? i.caixa : '') || i.cozinha || i.caixa || i.bar || '';
}
const configurado = cfg => !!(cfg && cfg.chave && destinoDe(cfg, 'cozinha'));

function etiquetaTeste(setor, cfg) {
  return etiqueta({ setor, lab: 'TESTE', empresa: 'Teste de impressao', mesa: '8', mg: 'Mesa bistro', modo: 'mesa', nome: 'Cliente Teste', joia: '10', atend: 'Teste', criado: Date.now(), obs: 'Etiqueta de teste da ' + NOMES[setor], l: [{ nome: 'Agua de coco', qty: 1, adds: [], sab: [] }, { nome: 'Chicken crispy burguer', qty: 2, tam: 'Grande', obs: 'sem cebola', adds: ['Bacon'], sab: [] }] }, cfg);
}

/* ══ BALANÇA (buffet por quilo) ══
   A balança (Urano POP-S, protocolo USE-P2) fica numa porta serial deste computador (cabo USB vira COMn). Ela só responde
   quando o computador pede: manda-se 1 byte ENQ (0x05) e ela devolve o peso em texto, "   0,162 kg ...". 9600, 8 bits, sem paridade.
   Um ajudante em PowerShell (balanca-le.ps1) fica perguntando o peso ~4 vezes por segundo e este programa guarda a última leitura.
   A tela do Buffet e o painel (abertos neste computador) leem o peso em http://127.0.0.1:17865/balanca/peso. Só leitura: nada é
   gravado na balança. */
const BAL_AJUDANTE = path.join(__dirname, 'balanca-le.ps1');
const BAL_AJUDANTE_TXT = [
  'param([string]$Porta, [int]$Baud = 9600, [int]$Pai = 0, [switch]$Uma)',
  "$ErrorActionPreference = 'Stop'",
  'function Get-Peso($p) {',
  '  $p.DiscardInBuffer(); $p.Write([byte[]](5), 0, 1); Start-Sleep -Milliseconds 220',
  '  $n = $p.BytesToRead; if ($n -le 0) { return $null }',
  '  $b = New-Object byte[] $n; [void]$p.Read($b, 0, $n)',
  "  return -join ($b | ForEach-Object { if ($_ -ge 32 -and $_ -lt 127) { [char]$_ } else { ' ' } })",
  '}',
  'function Test-Pai { if ($Pai -gt 0 -and -not (Get-Process -Id $Pai -ErrorAction SilentlyContinue)) { exit 0 } }',
  '$n = 0',
  'while ($true) {',
  '  $p = $null',
  '  try {',
  "    $p = New-Object System.IO.Ports.SerialPort $Porta, $Baud, 'None', 8, 'One'",
  '    $p.DtrEnable = $true; $p.RtsEnable = $true; $p.ReadTimeout = 500; $p.WriteTimeout = 500; $p.Open()',
  '    while ($true) {',
  '      $t = Get-Peso $p',
  "      if ($t -and $t -match '(-?)\\s*(\\d+[,.]\\d{3})\\s*kg') {",
  "        $sinal = $Matches[1]; $peso = $Matches[2].Replace(',', '.')",
  "        # com a tara gravada na balanca e o prato fora, o peso e negativo: o USE-P2 manda o preco e o total 0,00",
  "        if ($t -match 'kg[^\\d]*(\\d+[,.]\\d{2})[^\\d]*N1[^\\d]*(\\d+[,.]\\d{2})' -and [double]$Matches[1].Replace(',', '.') -gt 0 -and [double]$Matches[2].Replace(',', '.') -eq 0) { $sinal = '-' }",
  "        [Console]::Out.WriteLine('P ' + $sinal + $peso)",
  "      } else { [Console]::Out.WriteLine('S') }",
  '      [Console]::Out.Flush()',
  '      if ($Uma) { $p.Close(); exit 0 }',
  '      $n++; if (($n % 8) -eq 0) { Test-Pai }',
  '    }',
  '  } catch {',
  "    [Console]::Out.WriteLine('E ' + ($_.Exception.Message -replace '\\s+', ' ')); [Console]::Out.Flush()",
  '    try { if ($p) { $p.Close() } } catch {}',
  '    if ($Uma) { exit 1 }',
  '    Start-Sleep -Seconds 2; Test-Pai',
  '  }',
  '}',
  ''].join('\r\n');
const bal = { proc: null, porta: '', kg: null, quando: 0, hist: [], erro: '', quer: false };
function balAjudante() { if (!fs.existsSync(BAL_AJUDANTE) || fs.readFileSync(BAL_AJUDANTE, 'utf8') !== BAL_AJUDANTE_TXT) fs.writeFileSync(BAL_AJUDANTE, BAL_AJUDANTE_TXT); }
function balParar() { bal.quer = false; if (bal.proc) { try { bal.proc.kill(); } catch (e) {} bal.proc = null; } bal.kg = null; bal.hist = []; bal.quando = 0; }
function balIniciar(porta) {
  balParar(); bal.porta = ehCom(porta) ? String(porta).toUpperCase() : ''; bal.erro = '';
  if (!bal.porta || process.platform !== 'win32') return;
  try { balAjudante(); } catch (e) { bal.erro = e.message; return; }
  bal.quer = true;
  const sobe = () => {
    if (!bal.quer) return;
    const pr = require('child_process').spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', BAL_AJUDANTE, '-Porta', bal.porta, '-Pai', String(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    bal.proc = pr;
    readline.createInterface({ input: pr.stdout }).on('line', l => {
      if (l[0] === 'P') { const v = parseFloat(l.slice(2)); if (isFinite(v)) { bal.kg = v; bal.quando = Date.now(); bal.hist.push(v); if (bal.hist.length > 4) bal.hist.shift(); bal.erro = ''; } }
      else if (l[0] === 'E') { const m = l.slice(2); if (m !== bal.erro) log('Balança em ' + bal.porta + ': ' + m); bal.erro = m; }
    });
    pr.on('error', e => { bal.erro = e.message; });
    pr.on('exit', () => { if (bal.proc === pr) { bal.proc = null; if (bal.quer) setTimeout(sobe, 3000); } });
  };
  sobe(); log('Balança: lendo o peso em ' + bal.porta);
}
function balEstado() {
  if (!bal.porta) return { ok: false, erro: 'sem-porta', mensagem: 'A porta da balança ainda não foi escolhida.' };
  if (!bal.quando || Date.now() - bal.quando > 2500) return { ok: false, erro: 'sem-resposta', porta: bal.porta, mensagem: /denied|negado|does not exist|n.o existe/i.test(bal.erro) ? 'A porta ' + bal.porta + ' não abriu (cabo solto ou outro programa usando).' : 'A balança não responde em ' + bal.porta + '. Confira se está ligada e o cabo encaixado.' };
  const h = bal.hist, est = h.length >= 3 && h.slice(-3).every(v => v === h[h.length - 1]);
  return { ok: true, kg: bal.kg, estavel: est, porta: bal.porta };
}
/* pergunta o peso uma vez em cada porta serial (menos as que são impressora) e devolve a primeira que responde como balança */
function balProcurar() {
  const cfg = lerCfg() || {}, usadas = Object.values(cfg.impressoras || {}).map(x => String(x).toUpperCase());
  try { balAjudante(); } catch (e) { return Promise.resolve({ ok: false, mensagem: e.message }); }
  const era = bal.porta; balParar();
  const uma = c => new Promise(r => require('child_process').execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', BAL_AJUDANTE, '-Porta', c.porta, '-Uma'], { timeout: 8000, windowsHide: true }, (e, out) => r(/^P /m.test(String(out || '')))));
  return (async () => {
    const portas = (await portasCom()).filter(c => usadas.indexOf(c.porta.toUpperCase()) < 0);
    for (const c of portas) if (await uma(c)) return { ok: true, porta: c.porta, nome: c.nome, portas };
    if (era) balIniciar(era);
    return { ok: false, portas, mensagem: portas.length ? 'Nenhuma porta respondeu como balança. Confira se ela está ligada.' : 'Nenhuma porta serial encontrada. Ligue o cabo da balança no computador.' };
  })();
}
function balGravar(porta) { const c = lerCfg() || {}; c.balanca = Object.assign({}, c.balanca, { porta: porta || '' }); gravarCfg(c); balIniciar(porta); }
/* servidor só deste computador (127.0.0.1): a tela do Buffet e o painel leem o peso por aqui */
function balServidor() {
  const origemOk = o => !o || o === 'https://livefood.tec.br' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
  const srv = require('http').createServer((req, res) => {
    const o = req.headers.origin || '', u = new URL(req.url, 'http://127.0.0.1');
    const cab = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Private-Network': 'true', Vary: 'Origin' };
    if (o && origemOk(o)) cab['Access-Control-Allow-Origin'] = o;
    const fim = (d, st) => { res.writeHead(st || 200, cab); res.end(JSON.stringify(d)); };
    if (u.pathname.indexOf('/balcao/') === 0) {
      const meu = ['127.0.0.1:' + PORTA, 'localhost:' + PORTA];
      if (!origemOk(o) || meu.indexOf(String(req.headers.host || '').toLowerCase()) < 0) return fim({ ok: false, mensagem: 'origem não permitida' }, 403);
      if (req.method === 'OPTIONS') { res.writeHead(204, cab); return res.end(); }
      if (u.pathname === '/balcao/estado') return fim(estadoBalcao());
      if (u.pathname === '/balcao/imprimir' && req.method === 'POST' && /^application\/json/i.test(String(req.headers['content-type'] || ''))) return corpoJson(req, 100000).then(async b => {
        const cfg = lerCfg();
        if (!configurado(cfg)) return fim({ ok: false, mensagem: 'Falta escolher a impressora: toque em 🖨️ Impressoras no alto do Atendimento.' });
        if (String(b.cli || '') !== cfg.cli) return fim({ ok: false, mensagem: 'Este computador imprime para outra loja.' });
        const r = receberLocal(b, cfg); if (!r.ok) return fim(r);
        await Promise.race([imprimirLocais(), dorme(7000)]);
        const falta = locais.fila.some(x => x.id.indexOf(String(b.env) + '-') === 0);
        fim({ ok: true, impresso: !falta, ja: r.ja || 0 });
      }).catch(e => { log('Balcão: ' + e.message); try { fim({ ok: false, mensagem: e.message }, 500); } catch (x) {} });
      return fim({ ok: false, mensagem: 'não encontrado' }, 404);
    }
    if (u.pathname.indexOf('/balanca/') !== 0) return rotaTela(req, res, u).catch(e => { log('Tela: ' + e.message); try { fim({ ok: false, mensagem: e.message }, 500); } catch (x) {} });
    if (!origemOk(o)) return fim({ ok: false, mensagem: 'origem não permitida' }, 403);
    if (req.method === 'OPTIONS') { res.writeHead(204, cab); return res.end(); }
    if (u.pathname === '/balanca/peso') return fim(balEstado());
    if (u.pathname === '/balanca/portas') return portasCom().then(p => fim({ ok: true, porta: bal.porta, portas: p }));
    if (u.pathname === '/balanca/procurar' && req.method === 'POST') return balProcurar().then(r => { if (r.ok) { try { balGravar(r.porta); } catch (e) { return fim({ ok: false, mensagem: e.message }); } } fim(r); });
    if (u.pathname === '/balanca/porta' && req.method === 'POST') {
      let c = ''; req.on('data', x => { c += x; if (c.length > 2000) req.destroy(); });
      return req.on('end', () => { let p = ''; try { p = String(JSON.parse(c || '{}').porta || ''); } catch (e) {} if (p && !ehCom(p)) return fim({ ok: false, mensagem: 'Porta inválida. Exemplo: COM5' }, 400); try { balGravar(p.toUpperCase()); fim({ ok: true, porta: bal.porta }); } catch (e) { fim({ ok: false, mensagem: e.message }, 500); } });
    }
    fim({ ok: false, mensagem: 'não encontrado' }, 404);
  });
  let avisou = false;
  srv.on('error', e => { if (!avisou) { avisou = true; log('Não abri o endereço local ' + PORTA + ' (' + e.message + '). Tento de novo.'); } setTimeout(() => srv.listen(PORTA, '127.0.0.1'), 5000); });
  srv.listen(PORTA, '127.0.0.1');
  const c = lerCfg(); if (c && c.balanca && c.balanca.porta) balIniciar(c.balanca.porta);
}
/* node giro-impressao.js --balanca [COM5] -> só a balança: escolhe/procura a porta e mostra o peso na tela (teste) */
async function balTeste(porta) {
  balServidor();
  if (porta) balGravar(String(porta).toUpperCase());
  else if (!bal.porta) { console.log('Procurando a balança nas portas seriais...'); const r = await balProcurar(); if (!r.ok) { console.log(r.mensagem); process.exit(1); } balGravar(r.porta); console.log('Balança encontrada em ' + r.porta); }
  let ant = '';
  setInterval(() => { const e = balEstado(), t = e.ok ? e.kg.toFixed(3).replace('.', ',') + ' kg' + (e.estavel ? '' : '  (variando)') : e.mensagem; if (t !== ant) { console.log(t); ant = t; } }, 300);
}

/* ══ IMPRESSÃO DA FILA ══ */
const est = { consulta: 0, semNet: false, recusa: '', empresa: '', imprimindo: 0, ultimo: null, saude: {} };
const FEITOS_FILE = path.join(__dirname, 'feitos.json');
const feitos = new Set(lerJson(FEITOS_FILE) || []);
/* o que já saiu no papel fica guardado em disco: se o programa reiniciar antes de avisar o servidor, não imprime de novo */
function marcarFeito(id) { feitos.add(id); while (feitos.size > 500) feitos.delete(feitos.values().next().value); try { gravarArquivo(FEITOS_FILE, JSON.stringify(Array.from(feitos))); } catch (e) {} }
function saude(dest, ok, erro) {
  const s = est.saude[dest] || (est.saude[dest] = { ok: true, falhas: 0, erro: '', quando: 0 });
  s.quando = Date.now(); if (ok) { s.ok = true; s.falhas = 0; s.erro = ''; } else { s.falhas++; s.erro = erro || ''; }
  return s;
}
/* uma impressora recebe um papel de cada vez, venha ele da internet ou do balcão deste computador */
const vez = new Map();
function naImpressora(dest, fn) { const p = (vez.get(dest) || Promise.resolve()).then(fn, fn); vez.set(dest, p.catch(() => {})); return p; }

/* ══ BALCÃO SEM INTERNET ══
   O Atendimento aberto neste computador manda o pedido direto para cá (127.0.0.1) quando a internet cai. O que ainda não saiu no papel
   fica guardado em disco. O número do envio (env) vai junto na próxima busca da fila, para o sistema não imprimir o mesmo pedido outra vez. */
const LOCAIS_FILE = path.join(__dirname, 'locais.json');
const locais = Object.assign({ fila: [], envs: [] }, lerJson(LOCAIS_FILE) || {});
function gravarLocais() { try { gravarArquivo(LOCAIS_FILE, JSON.stringify(locais)); } catch (e) { log('Não consegui guardar os pedidos do balcão: ' + e.message); } }
function receberLocal(b, cfg) {
  const env = String(b.env || ''), lab = String(b.lab || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 12);
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(env) || !lab) return { ok: false, mensagem: 'Pedido incompleto.' };
  if (locais.envs.some(x => x.env === env)) return { ok: true, ja: 1 };
  const t = (v, n) => String(v == null ? '' : v).slice(0, n), p = b.pedido || {}, fila = Array.isArray(b.fila) ? b.fila.slice(0, 4) : [];
  const novos = [];
  fila.forEach((x, i) => {
    x = x || {}; const setor = x.setor === 'bar' ? 'bar' : (x.setor === 'caixa' ? 'caixa' : 'cozinha');
    const l = (Array.isArray(x.l) ? x.l : []).slice(0, 40).map(y => { y = y || {}; return { nome: t(y.nome, 80), qty: Math.max(1, Math.min(99, parseInt(y.qty, 10) || 1)), tam: t(y.tam, 40), sab: (Array.isArray(y.sab) ? y.sab : []).slice(0, 6).map(s => t(s, 60)), borda: t(y.borda, 60), adds: (Array.isArray(y.adds) ? y.adds : []).slice(0, 12).map(s => t(s, 60)), obs: t(y.obs, 200) }; });
    if (!l.length) return;
    const py = { lab, mesa: t(p.mesa, 6), modo: t(p.modo, 12), joia: t(p.joia, 12), nome: t(p.nome, 90), atend: t(p.atend, 40), criado: Number(p.criado) || Date.now(), obs: t(p.obs, 600), empresa: t(p.empresa, 60), l };
    if (fila.length === 1 && Number(p.total) > 0) py.total = Number(p.total);
    if (setor === 'bar' && (x.grupo === 'pronta' || x.grupo === 'preparo')) py.grupo = x.grupo;
    const copos = Math.max(0, Math.min(99, parseInt(x.copos, 10) || 0)); if (copos) py.copos = copos;
    novos.push({ id: env + '-' + i, setor, lab, p: py });
  });
  if (!novos.length) return { ok: false, mensagem: 'Pedido sem itens.' };
  if (locais.fila.length > 200) return { ok: false, mensagem: 'Muitos pedidos esperando a impressora.' };
  locais.fila.push(...novos); locais.envs.push({ env, lab, quando: Date.now(), avisado: 0 }); locais.envs = locais.envs.slice(-300); gravarLocais();
  log('Pedido ' + lab + ' recebido do balcão (sem internet).');
  return { ok: true };
}
let passadaLocal = Promise.resolve();
function imprimirLocais() { passadaLocal = passadaLocal.then(umaPassadaLocal).catch(e => log('Balcão: ' + e.message)); return passadaLocal; }
async function umaPassadaLocal() {
  const cfg = lerCfg(); if (!locais.fila.length || !configurado(cfg) || atualizando) return;
  const porDestino = new Map();
  for (const j of locais.fila) { const d = destinoDe(cfg, j.setor); if (!d) continue; if (!porDestino.has(d)) porDestino.set(d, []); porDestino.get(d).push(j); }
  await Promise.all(Array.from(porDestino, async ([dest, jobs]) => {
    for (const j of jobs) {
      est.imprimindo++;
      try {
        await naImpressora(dest, () => enviar(dest, montar(j, cfg))); saude(dest, true);
        locais.fila = locais.fila.filter(x => x.id !== j.id); gravarLocais();
        est.ultimo = { quando: Date.now(), setor: j.setor, lab: j.lab };
        log('Impresso ' + String(j.setor).toUpperCase() + ' pedido ' + j.lab + ' em ' + dest + ' (balcão)');
      } catch (e) {
        const s = saude(dest, false, e.message); s.falhas = Math.max(s.falhas, 2); s.ok = false;
        log('ERRO ao imprimir ' + j.setor + ' pedido ' + j.lab + ' em ' + dest + ': ' + e.message + ' (tento de novo)');
        break;
      } finally { est.imprimindo--; }
    }
  }));
}
/* números de envio que o sistema ainda precisa saber que já saíram no papel (continua avisando por 2 minutos depois do primeiro aviso que chegou) */
function enviosAAvisar() { const ag = Date.now(); return locais.envs.filter(x => ag - x.quando < 72 * 3600000 && (!x.avisado || ag - x.avisado < 120000)).slice(-40); }
function estadoBalcao() {
  const cfg = lerCfg() || {};
  return { ok: true, versao: VERSAO, loja: cfg.cli || '', pronto: configurado(cfg), semNet: !!est.semNet, pendentes: locais.fila.length, setores: SETORES.map(s => { const d = destinoDe(cfg, s), h = est.saude[d]; return { id: s, tem: !!d, falha: !!(h && !h.ok) }; }) };
}

function montar(j, cfg) {
  const p = j.p || {};
  if (p.tipo === 'nfce') return cupomNfce(Object.assign({}, p, { lab: j.lab }), cfg);
  if (p.tipo === 'buffet') return comandaBuffet(Object.assign({}, p, { lab: j.lab }), cfg);
  if (p.tipo === 'ticket') return ticketCliente(Object.assign({}, p, { lab: j.lab }), cfg);
  return etiqueta(Object.assign({}, p, { setor: j.setor, lab: j.lab }), cfg);
}
async function umaRodada(cfg) {
  const avisos = enviosAAvisar();
  const r = await http(cfg.api + '/imp/fila?cli=' + encodeURIComponent(cfg.cli) + '&key=' + encodeURIComponent(cfg.chave) + '&v=378' + (avisos.length ? '&ja=' + avisos.map(x => x.env).join(',') : ''));   /* (250) versão: o servidor manda grupo e copos em campos próprios · ja = já saíram pelo balcão sem internet */
  if (est.semNet) { log('Conexão voltou.'); est.semNet = false; }
  if (!r.ok) {
    const m = String(r.mensagem || r._h); if (m !== est.recusa) log('Fila recusou: ' + m);
    est.recusa = r._h === 401 ? 'chave' : m; return;
  }
  est.recusa = ''; est.consulta = Date.now();
  if (avisos.some(x => !x.avisado)) { avisos.forEach(x => { if (!x.avisado) x.avisado = Date.now(); }); gravarLocais(); }
  const baixa = [], porDestino = new Map();
  for (const j of r.jobs || []) {
    if (j.p && j.p.empresa && j.p.lab !== 'TESTE' && j.lab !== 'TESTE') est.empresa = String(j.p.empresa);
    if (feitos.has(j.id)) { baixa.push(j.id); continue; }
    const dest = destinoDe(cfg, j.setor); if (!dest) continue;
    if (!porDestino.has(dest)) porDestino.set(dest, []);
    porDestino.get(dest).push(j);
  }
  /* cada impressora anda sozinha: a do bar desligada não segura os pedidos da cozinha */
  await Promise.all(Array.from(porDestino, async ([dest, jobs]) => {
    for (const j of jobs) {
      est.imprimindo++;
      try {
        await naImpressora(dest, () => enviar(dest, montar(j, cfg))); marcarFeito(j.id); baixa.push(j.id); saude(dest, true);
        est.ultimo = { quando: Date.now(), setor: j.setor, lab: j.lab };
        log('Impresso ' + String(j.setor).toUpperCase() + ' pedido ' + j.lab + ' em ' + dest);
      } catch (e) {
        const s = saude(dest, false, e.message); s.falhas = Math.max(s.falhas, 2); s.ok = false;
        log('ERRO ao imprimir ' + j.setor + ' pedido ' + j.lab + ' em ' + dest + ': ' + e.message + ' (tento de novo)');
        break;
      } finally { est.imprimindo--; }
    }
  }));
  if (baixa.length) await http(cfg.api + '/imp/ok', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cli: cfg.cli, key: cfg.chave, ids: baixa }) });
}
async function lacoImpressao() {
  for (;;) {
    const cfg = lerCfg();
    /* sem impressora escolhida não busca a fila: os pedidos esperam no servidor em vez de se perderem */
    if (configurado(cfg) && !atualizando) {
      imprimirLocais();
      try { rodando = true; await umaRodada(cfg); }
      catch (e) { if (!est.semNet) { log('Sem conexão com o sistema: ' + (e.cause && e.cause.code ? e.cause.code : e.message)); est.semNet = true; } }
      finally { rodando = false; }
    }
    await dorme(((cfg && cfg.intervaloSeg) || 3) * 1000);
  }
}
/* de tempos em tempos confere se cada impressora de rede atende. Duas falhas seguidas é que viram alerta */
async function conferirImpressoras() {
  const cfg = lerCfg(); if (!configurado(cfg) || busca.rodando) return;
  const dests = Array.from(new Set(SETORES.map(s => destinoDe(cfg, s)).filter(Boolean)));
  let portas = null;
  for (const d of dests) {
    const s = est.saude[d];
    if (tipoDe(d) === 'rede') {
      if (est.imprimindo || (s && s.ok && !s.falhas && Date.now() - s.quando < 45000)) continue;
      const ok = await portaAberta(d, 6000), n = saude(d, ok, 'não responde na rede');
      if (!ok && n.falhas >= 2 && n.ok) { n.ok = false; log('A impressora ' + d + ' parou de responder.'); }
    } else if (tipoDe(d) === 'com') {
      portas = portas || await portasComRapido();
      if (!portas.some(p => p.porta === d)) { const n = saude(d, false, 'a porta ' + d + ' sumiu'); n.ok = false; }
      else if (s && /sumiu/.test(s.erro)) saude(d, true);
    }
  }
}

const DE_QUEM = { cozinha: 'da Cozinha', bar: 'do Bar', caixa: 'do Caixa', fiscal: 'da Nota fiscal' };
function situacao() {
  const cfg = lerCfg();
  if (!cfg || !cfg.chave) return { cor: 'vermelho', titulo: 'Instalação incompleta', texto: 'Falta ligar este programa à sua loja.', passos: ['Abra o painel do LiveFood neste computador.', 'Vá em Configurações > Aplicativos, escolha Impressora e toque em Baixar.', 'Abra o arquivo baixado.'] };
  if (!configurado(cfg)) return { cor: 'vermelho', falta: true, titulo: 'Falta escolher a impressora', texto: 'Escolha a impressora da cozinha para os pedidos começarem a sair.', passos: [] };
  if (est.recusa === 'chave') return { cor: 'vermelho', titulo: 'A loja não aceitou este computador', texto: 'A chave de impressão não confere.', passos: ['Abra o painel > Configurações > Aplicativos > Impressora.', 'Baixe o instalador de novo e abra. As impressoras continuam salvas.'] };
  const ruins = SETORES.filter(s => { const x = est.saude[destinoDe(cfg, s)]; return x && !x.ok && (s !== 'fiscal' || cfg.impressoras.fiscal); });
  if (est.semNet) return { cor: 'vermelho', titulo: 'Sem internet', texto: atendCfgPc(cfg).on ? 'Os pedidos lançados no Atendimento deste computador continuam saindo. Os outros saem quando a internet voltar.' : 'Os pedidos ficam guardados e saem quando a internet voltar.', passos: ['Veja se este computador abre outros sites.', 'Desligue o roteador, espere 30 segundos e ligue de novo.'] };
  if (ruins.length) {
    const d = destinoDe(cfg, ruins[0]), t = tipoDe(d);
    return { cor: 'vermelho', titulo: 'A impressora ' + (ruins.length === SETORES.filter(s => s !== 'fiscal' || cfg.impressoras.fiscal).length ? '' : ruins.map(s => DE_QUEM[s]).join(', ').replace(/, ([^,]+)$/, ' e $1') + ' ') + 'não responde', texto: 'Os pedidos esperam e saem quando ela voltar. (' + (t === 'rede' ? 'endereço ' : '') + (t === 'usb' ? 'cabo USB' : d) + ')', passos: ['Veja se a impressora está ligada, com papel e com a tampa fechada.', t === 'rede' ? 'Confira o cabo de rede ou o Wi-Fi dela.' : 'Confira o cabo entre a impressora e este computador.', 'Se ela mudou de endereço, toque em Trocar nesse setor.'] };
  }
  if (est.recusa) return { cor: 'amarelo', titulo: 'O sistema está com um problema', texto: 'Estou tentando de novo sozinho: ' + est.recusa, passos: [] };
  if (!est.consulta) return { cor: 'amarelo', titulo: 'Ligando…', texto: 'Conectando com a sua loja.', passos: [] };
  return { cor: 'verde', titulo: 'Tudo certo', texto: 'Os pedidos saem sozinhos. Pode fechar esta janela.', passos: [] };
}
function estadoTela() {
  const cfg = lerCfg() || {}, imp = cfg.impressoras || {};
  return {
    ok: true, versao: VERSAO, loja: cfg.cli || '', empresa: est.empresa || '', situacao: situacao(),
    setores: SETORES.map(s => { const d = destinoDe(cfg, s), h = est.saude[d]; return { id: s, nome: NOMES[s], destino: d, tipo: d ? tipoDe(d) : '', propria: !!imp[s], segue: imp[s] ? '' : (s === 'fiscal' && imp.caixa ? 'Caixa' : 'Cozinha'), saude: !d || !h ? '' : (h.ok ? 'ok' : 'falha') }; }),
    ultimo: est.ultimo, busca, atendimento: atendCfgPc(cfg), esperando: locais.fila.length, linhas: ultimasLinhas(8)
  };
}
function diagnostico() {
  const cfg = lerCfg() || {}, s = situacao();
  let t = ['LiveFood Impressora — pedido de ajuda', 'Data: ' + new Date().toLocaleString('pt-BR'), 'Loja: ' + (cfg.cli || '-') + (est.empresa ? ' (' + est.empresa + ')' : ''), 'Versão: ' + VERSAO + ' · Node ' + process.version + ' ' + process.arch + ' · Windows ' + os.release(),
    'Computador: ' + os.cpus().length + ' núcleos, ' + (os.totalmem() / 1073741824).toFixed(1) + ' GB, redes ' + (redesLocais().map(b => b + '.x').join(', ') || 'nenhuma'),
    'Situação: ' + s.titulo + ' — ' + s.texto]
    .concat(SETORES.map(x => { const d = destinoDe(cfg, x), h = est.saude[d]; return NOMES[x] + ': ' + (d || 'sem impressora') + ((cfg.impressoras || {})[x] ? '' : ' (emprestada)') + (h && !h.ok ? ' — FALHA: ' + h.erro : ''); }))
    .concat(['Última busca: ' + (busca.quando ? (busca.achadas.map(a => a.porta).join(', ') || 'nenhuma') : 'não feita'), '', 'Últimos registros:'], ultimasLinhas(25)).join('\n');
  if (cfg.chave) t = t.split(cfg.chave).join('***');
  return t;
}

/* ══ ATUALIZAÇÃO AUTOMÁTICA ══
   O site publica livefood.tec.br/impressao/atualizacao.json. Só vale um programa assinado com a chave privada do LiveFood
   (a pública está aqui embaixo) e com número de versão maior. A troca é feita com a impressão parada; se a versão nova não
   abrir, o vigia.js devolve a anterior. */
const CHAVE_PUBLICA = { kty: 'RSA', n: 'synbi_NtF5aKnFdGOwSyFha0c1shFbYWrkINWysdfBfu-2ymmmjTpWZfWY2ne0lZMCNvTBIRHoHVhUN4FvrmqoXd-62LXR5-2d8c0NTm8zifgPUv5QRCIXGMBIsRVY4ZpWl2bY8vKtKwP_e5vJ-NSnvoed5G-Lo8Lj8JvugnBMT6ttzX4xbqsnlALGb5aAvHDoCbQWmmYID8HmxW-VUduA4Qy31WeGyJWljSGiHxTnXywIZFl3yjBGMSr0J5lV8iqvawd5CVgsPfarB1vR3jRmQ03dc3LtMTvkArR2vnVI5CDU0wd3vE_zcRtgyzT7wSb9wGd0byZKCqM_4tlcOEmnGs3IcJCT5vEGP0XU4tajiOISH4qe8sVNuQit87G1WDWFk9aU3SSjIixsK32osXRvPVvEjhauYffP776h_oMCH2B0Qv0MqBkQKscbBvQFWPZhs1V8r5W0jJ9Ftm-UfOmZ57Vli8yJPq8du94PkIlY5fK9yJsJ-dMUA3wvg5eC_J', e: 'AQAB' };
const PEND_FILE = path.join(__dirname, 'atualizacao-pendente.json'), RECUSADA_FILE = path.join(__dirname, 'versao-recusada.txt');
const EU = path.join(__dirname, 'giro-impressao.js'), ANTERIOR = path.join(__dirname, 'giro-impressao.anterior.js');
let atualizando = false, rodando = false, ultimoAviso = '';
function avisar(m) { if (m !== ultimoAviso) { ultimoAviso = m; log('Atualização: ' + m); } }
function recusada() { try { return parseInt(fs.readFileSync(RECUSADA_FILE, 'utf8'), 10) || 0; } catch (e) { return 0; } }
function escolherPacote(man, loja) {
  let melhor = null;
  ['geral', 'piloto'].forEach(canal => {
    const x = man && man[canal]; if (!x) return;
    if (canal === 'piloto' && !(x.lojas || []).some(l => String(l).toLowerCase() === String(loja).toLowerCase())) return;
    if (x.versao > VERSAO && /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(x.arquivo || '') && (!melhor || x.versao > melhor.versao)) melhor = x;
  });
  return melhor;
}
function assinaturaConfere(programa, pac) {
  try {
    const hash = crypto.createHash('sha256').update(programa).digest('hex');
    return crypto.verify('sha256', Buffer.from('LiveFoodImpressao|' + pac.versao + '|' + hash), crypto.createPublicKey({ key: CHAVE_PUBLICA, format: 'jwk' }), Buffer.from(pac.assinatura, 'base64'));
  } catch (e) { return false; }
}
async function procurarAtualizacao() {
  if (atualizando) return;
  try {
    const r = await fetch(SITE + 'atualizacao.json?t=' + Date.now(), { signal: AbortSignal.timeout(30000) }); if (!r.ok) return;
    const cfg = lerCfg() || {}, pac = escolherPacote(await r.json(), cfg.cli || ''); if (!pac || recusada() >= pac.versao) return;
    const a = await fetch(SITE + pac.arquivo + '?t=' + Date.now(), { signal: AbortSignal.timeout(60000) }); if (!a.ok) return avisar('não consegui baixar a versão ' + pac.versao);
    const bytes = Buffer.from(await a.arrayBuffer());
    if (bytes.length > 3000000 || !assinaturaConfere(bytes, pac)) return avisar('versão ' + pac.versao + ' recusada: a assinatura não confere');
    const dentro = /^const VERSAO = (\d+);/m.exec(bytes.toString('utf8'));
    if (!dentro || Number(dentro[1]) !== pac.versao) return avisar('versão ' + pac.versao + ' recusada: o número dentro do arquivo é outro');
    const novo = path.join(__dirname, 'giro-impressao.novo.js'); fs.writeFileSync(novo, bytes);
    const chk = await comando(process.execPath, ['--check', novo], 90000); if (!chk.ok) { fs.writeFileSync(RECUSADA_FILE, String(pac.versao)); return avisar('versão ' + pac.versao + ' recusada: o arquivo não abre'); }
    atualizando = true;
    while (rodando || est.imprimindo) await dorme(500);   /* termina o que está imprimindo */
    fs.copyFileSync(EU, ANTERIOR);
    gravarArquivo(PEND_FILE, JSON.stringify({ versao: pac.versao, de: VERSAO }));
    fs.renameSync(novo, EU);
    log('Atualização: instalando a versão ' + pac.versao + '.');
    process.exit(11);
  } catch (e) { atualizando = false; avisar(e.message); }
}
/* a versão nova abriu e ficou de pé: confirma, senão o vigia volta a anterior */
function confirmarAtualizacao() {
  const p = lerJson(PEND_FILE); if (!p || p.versao !== VERSAO) return;
  setTimeout(() => { try { fs.unlinkSync(PEND_FILE); log('Atualizado para a versão ' + VERSAO + '.'); } catch (e) {} }, 20000);
}

/* ══ TELA E ENDEREÇO LOCAL (só deste computador: 127.0.0.1) ══ */
function corpoJson(req, max) {
  return new Promise(r => { let c = ''; req.on('data', x => { c += x; if (c.length > (max || 4000)) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(c || '{}')); } catch (e) { r({}); } }); });
}
async function rotaTela(req, res, u) {
  const meu = ['127.0.0.1:' + PORTA, 'localhost:' + PORTA], host = String(req.headers.host || '').toLowerCase(), o = req.headers.origin || '';
  const manda = (st, tipo, txt) => { res.writeHead(st, { 'Content-Type': tipo + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' }); res.end(txt); };
  const fim = (d, st) => manda(st || 200, 'application/json', JSON.stringify(d));
  if (meu.indexOf(host) < 0) return fim({ ok: false }, 403);
  /* a tela "ligando" é um arquivo do computador: ela só descobre aqui que o programa já está de pé */
  if (u.pathname === '/vivo.js') return manda(200, 'application/javascript', 'window.lfVivo=1;');
  if (u.pathname === '/') return manda(200, 'text/html', TELA.split('__PORTA__').join(String(PORTA)));
  if (u.pathname.indexOf('/app/') !== 0) return fim({ ok: false, mensagem: 'não encontrado' }, 404);
  /* nenhum site de fora manda no programa: exige o cabeçalho da própria tela (o navegador barra outros sites) */
  if (req.headers['x-livefood'] !== '1' || (o && meu.map(h => 'http://' + h).indexOf(o) < 0)) return fim({ ok: false, mensagem: 'não permitido' }, 403);
  if (u.pathname === '/app/estado') return fim(estadoTela());
  if (u.pathname === '/app/diagnostico') return fim({ ok: true, texto: diagnostico() });
  if (req.method !== 'POST') return fim({ ok: false }, 404);
  const b = await corpoJson(req), cfg = lerCfg();
  if (u.pathname === '/app/buscar') { procurar(); return fim({ ok: true }); }
  if (u.pathname === '/app/reiniciar') {
    fim({ ok: true }); log('Reinício pedido na tela.');
    return setTimeout(async () => { while (est.imprimindo) await dorme(300); if (!VIGIADO) { log('Sem o vigia: abra o ícone LiveFood Impressora para ligar de novo.'); } process.exit(10); }, 300);
  }
  if (u.pathname === '/app/atendimento') {
    if (!cfg || !cfg.chave) return fim({ ok: false, mensagem: 'Baixe o instalador no painel da loja.' });
    const antes = cfg.atendimento; cfg.atendimento = { on: !!b.ligar, iniciar: b.iniciar !== false }; gravarCfg(cfg);
    const r = await atalhoAtendimento();
    if (!r.ok && b.ligar) { const c = lerCfg(); c.atendimento = antes; gravarCfg(c); return fim({ ok: false, mensagem: r.erro }); }
    await atalhoImpressora(!b.ligar);
    log(b.ligar ? 'Atendimento instalado neste computador' + (cfg.atendimento.iniciar ? ' (abre junto com o Windows).' : '.') : 'Atendimento retirado deste computador.');
    return fim({ ok: true });
  }
  if (u.pathname === '/app/atendimento-abrir') { abrirAtendimento(); return fim({ ok: true }); }
  const setor = String(b.setor || ''); if (SETORES.indexOf(setor) < 0 || !cfg) return fim({ ok: false, mensagem: 'Baixe o instalador no painel da loja.' });
  if (u.pathname === '/app/impressora') {
    cfg.impressoras = cfg.impressoras || {};
    if (b.destino === null) {
      if (setor === 'cozinha') return fim({ ok: false, mensagem: 'A cozinha precisa de uma impressora.' });
      delete cfg.impressoras[setor]; gravarCfg(cfg); log(NOMES[setor] + ' passou a usar a impressora de outro setor.'); return fim({ ok: true });
    }
    const d = normalizar(b.destino); if (!d) return fim({ ok: false, mensagem: 'Não entendi esse endereço. Exemplo: 192.168.1.198 (ou COM4).' });
    if (!b.forcar && tipoDe(d) === 'rede' && !(await portaAberta(d, 6000))) return fim({ ok: false, semResposta: true, destino: d, mensagem: 'A impressora ' + d + ' não respondeu.' });
    /* os setores que usavam a mesma impressora da cozinha acompanham a troca */
    if (setor === 'cozinha') { const era = cfg.impressoras.cozinha; ['bar', 'caixa', 'fiscal'].forEach(s => { if (era && cfg.impressoras[s] === era) delete cfg.impressoras[s]; }); }
    cfg.impressoras[setor] = d; gravarCfg(cfg); delete est.saude[d]; log('Impressora de ' + NOMES[setor] + ': ' + d);
    return fim({ ok: true, destino: d });
  }
  if (u.pathname === '/app/teste') {
    const d = b.destino ? normalizar(b.destino) : destinoDe(cfg, setor); if (!d) return fim({ ok: false, mensagem: 'Escolha a impressora primeiro.' });
    try { await enviar(d, etiquetaTeste(setor, cfg)); saude(d, true); log('Teste de ' + NOMES[setor] + ' enviado para ' + d); return fim({ ok: true }); }
    catch (e) { const s = saude(d, false, e.message); s.ok = false; log('Teste de ' + NOMES[setor] + ' FALHOU em ' + d + ': ' + e.message); return fim({ ok: false, mensagem: 'Não imprimiu: ' + e.message }); }
  }
  fim({ ok: false, mensagem: 'não encontrado' }, 404);
}

/* ══ PÁGINAS E VIGIA (vão junto neste arquivo para a atualização ser uma peça só) ══ */
const TELA = String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LiveFood Impressora</title>
<style>
*{box-sizing:border-box}
body{margin:0;font-family:"Segoe UI",Arial,sans-serif;background:#F6F4F1;color:#1F1B18}
main{max-width:600px;margin:0 auto;padding:16px}
header{display:flex;align-items:baseline;gap:8px;margin-bottom:12px}
header b{font-size:26px;color:#FF5A00;letter-spacing:-1px}
header span{font-size:18px;font-weight:600}
header small{margin-left:auto;font-size:12px;color:#8A8079;text-align:right}
button{font-family:inherit;font-size:15px;font-weight:700;border:0;border-radius:10px;padding:12px 16px;cursor:pointer;background:#EDE8E3;color:#1F1B18}
button:hover{filter:brightness(.96)}
button:disabled{opacity:.5;cursor:default}
button.pri{background:#FF5A00;color:#fff}
button.ok{background:#15803D;color:#fff}
.status{border-radius:18px;padding:20px;color:#fff;margin-bottom:14px}
.status.verde{background:#15803D}.status.vermelho{background:#C5221F}.status.amarelo{background:#9A6B00}
.status .t{display:flex;align-items:center;gap:14px}
.status .i{width:52px;height:52px;border-radius:50%;background:#fff;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:900;flex:none}
.verde .i{color:#15803D}.vermelho .i{color:#C5221F}.amarelo .i{color:#9A6B00}
.status h1{font-size:25px;line-height:1.15;margin:0}
.status p{margin:4px 0 0;font-size:15.5px;line-height:1.4}
.status ol{margin:14px 0 0;padding:12px 14px 12px 34px;background:rgba(0,0,0,.18);border-radius:12px;font-size:15px;line-height:1.55}
.status button{margin-top:14px;width:100%;background:#fff;color:#C5221F;font-size:17px}
.setor{background:#fff;border-radius:14px;padding:14px;margin-bottom:10px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.setor .n{flex:1;min-width:210px}
.setor h2{margin:0;font-size:18px;display:flex;align-items:center;gap:8px}
.ponto{width:12px;height:12px;border-radius:50%;background:#C9C1BA;flex:none}
.ponto.ok{background:#16A34A}.ponto.falha{background:#DC2626}
.setor .d{font-size:14px;color:#5F5650;margin-top:3px}
.setor .d.falha{color:#C5221F;font-weight:700}
.acoes{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0}
.acoes button{padding:15px 10px;background:#fff}
details{background:#fff;border-radius:14px;padding:12px 14px;font-size:13px;color:#5F5650}
summary{cursor:pointer;font-weight:700;color:#1F1B18;font-size:14px}
details div{margin-top:8px;line-height:1.5;word-break:break-word}
footer{font-size:13px;color:#8A8079;text-align:center;margin:14px 0 6px;line-height:1.5}
.fundo{position:fixed;inset:0;background:rgba(31,27,24,.55);display:none;align-items:flex-start;justify-content:center;padding:14px;overflow:auto}
.fundo.aberta{display:flex}
.janela{background:#F6F4F1;border-radius:18px;padding:18px;width:100%;max-width:560px}
.janela h3{margin:0 0 4px;font-size:21px}
.janela p{margin:6px 0;font-size:14.5px;color:#5F5650;line-height:1.45}
.topo{display:flex;align-items:flex-start;gap:10px}.topo h3{flex:1}
.achada{background:#fff;border-radius:12px;padding:12px;margin-top:8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.achada .n{flex:1;min-width:170px}.achada b{font-size:18px;display:block;word-break:break-all}.achada span{font-size:13px;color:#5F5650}
.barra{height:10px;border-radius:5px;background:#E4DDD6;overflow:hidden;margin:8px 0}.barra i{display:block;height:100%;background:#FF5A00;transition:width .5s}
.digitar{display:flex;gap:8px;margin-top:8px;flex-wrap:wrap}
input{font-family:inherit;font-size:20px;padding:11px 12px;border:2px solid #D8D0C9;border-radius:10px;flex:1;min-width:200px;background:#fff}
.aviso{border-radius:12px;padding:12px;margin-top:10px;font-size:14.5px;font-weight:600;line-height:1.45}
.aviso.erro{background:#FDE8E7;color:#9B1C1C}.aviso.bom{background:#DCFCE7;color:#14532D}.aviso.atencao{background:#FEF3C7;color:#6B4A00}
.aviso .digitar button{flex:1}
.atend{background:#fff;border:2px solid #BBE5C8;border-radius:14px;padding:14px;margin-top:14px}
.atend h2{margin:0 0 4px;font-size:18px}.atend p{margin:0 0 10px;font-size:14px;color:#5F5650;line-height:1.45}
.atend label{display:flex;gap:10px;align-items:center;font-size:15px;font-weight:700;margin:0 0 12px;cursor:pointer}.atend input{flex:none;min-width:0;width:22px;height:22px;accent-color:#15803D}
.atend .l{display:flex;gap:8px;flex-wrap:wrap}.atend .l button{flex:1}
textarea{width:100%;height:230px;font-family:Consolas,monospace;font-size:12px;border:1px solid #D8D0C9;border-radius:10px;padding:10px;resize:vertical}
</style></head><body>
<main>
<header><b>livefood</b><span>Impressora</span><small id="loja"></small></header>
<section id="status" class="status amarelo"><div class="t"><div class="i">…</div><div><h1>Ligando…</h1></div></div></section>
<div id="setores"></div>
<div id="atend"></div>
<div class="acoes">
<button onclick="trocar('cozinha',true)">🔎 Procurar impressoras</button>
<button onclick="reiniciar()">🔄 Reiniciar o programa</button>
<button onclick="ajuda()">🆘 Pedir ajuda</button>
<button onclick="window.open('https://livefood.tec.br/painel.html')">🖥️ Abrir o painel da loja</button>
</div>
<details id="historico"><summary>O que aconteceu por último</summary><div id="linhas"></div></details>
<footer>Pode fechar esta janela: a impressão continua funcionando.<br>O programa liga sozinho junto com o computador.</footer>
</main>
<div class="fundo" id="m-trocar"><div class="janela">
<div class="topo"><h3 id="t-titulo"></h3><button onclick="fechar()">Fechar</button></div>
<div id="t-recado"></div>
<p id="t-fase"></p><div class="barra" id="t-barra"><i style="width:0"></i></div>
<div id="t-lista"></div>
<p style="margin-top:16px"><b>Não apareceu? Digite o endereço da impressora:</b></p>
<div class="digitar"><input id="t-end" placeholder="192.168.1.198" autocomplete="off"><button class="pri" onclick="usar(document.getElementById('t-end').value)">Usar este</button></div>
<div class="digitar"><button onclick="buscar()" id="t-buscar">Procurar de novo</button><button id="t-segue" onclick="seguir()"></button></div>
</div></div>
<div class="fundo" id="m-ajuda"><div class="janela">
<div class="topo"><h3>Pedir ajuda</h3><button onclick="fechar()">Fechar</button></div>
<p>Este texto conta ao suporte o que está acontecendo. Ele não leva senha.</p>
<textarea id="a-texto" readonly></textarea>
<div class="digitar"><button class="pri" onclick="copiar()">Copiar o texto</button><button class="ok" onclick="zap()">Enviar pelo WhatsApp</button></div>
<div id="a-recado"></div>
</div></div>
<script>
var E=null, setor='', salvando=false, abriuSozinho=false, ultimaLista='', ultimaTela='';
function $(i){ return document.getElementById(i); }
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
function api(r,corpo){
  var o={headers:{'x-livefood':'1','Content-Type':'application/json'}};
  if(corpo!==undefined){ o.method='POST'; o.body=JSON.stringify(corpo); }
  return fetch('/app/'+r,o).then(function(x){ return x.json(); });
}
function nomeDe(d,tipo){ return tipo==='usb'?'Impressora no cabo USB':(tipo==='com'?'Impressora na porta '+d:d); }
function pintar(){
  var s=E.situacao;
  var h='<div class="t"><div class="i">'+(s.cor==='verde'?'✓':(s.cor==='amarelo'?'…':'!'))+'</div><div><h1>'+esc(s.titulo)+'</h1><p>'+esc(s.texto)+'</p></div></div>';
  if(s.passos&&s.passos.length) h+='<ol>'+s.passos.map(function(p){ return '<li>'+esc(p)+'</li>'; }).join('')+'</ol>';
  if(s.falta) h+='<button onclick="trocar(\'cozinha\',true)">Escolher a impressora</button>';
  if(s.cor==='verde'&&E.ultimo) h+='<p style="margin-top:12px">Último impresso: pedido '+esc(E.ultimo.lab)+' às '+new Date(E.ultimo.quando).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})+'</p>';
  var tela=s.cor+h+JSON.stringify(E.setores);
  if(tela!==ultimaTela){
    ultimaTela=tela;
    $('status').className='status '+s.cor; $('status').innerHTML=h;
    $('setores').innerHTML=E.setores.map(function(x){
      var d=x.destino?nomeDe(x.destino,x.tipo):'Nenhuma impressora escolhida';
      if(x.destino&&!x.propria) d='A mesma da '+x.segue+' ('+(x.tipo==='usb'?'cabo USB':x.destino)+')';
      else if(x.destino&&x.tipo==='rede') d='Impressora de rede '+x.destino;
      if(x.saude==='falha') d+=' · não responde';
      return '<div class="setor"><div class="n"><h2><i class="ponto '+x.saude+'"></i>'+esc(x.nome)+'</h2><div class="d '+x.saude+'">'+esc(d)+'</div></div>'
        +'<button '+(x.destino?'':'disabled')+' onclick="testar(\''+x.id+'\',this)">Imprimir teste</button><button class="pri" onclick="trocar(\''+x.id+'\')">'+(x.destino?'Trocar':'Escolher')+'</button></div>';
    }).join('');
  }
  pintarAtend();
  $('loja').innerHTML=esc(E.empresa||(E.loja?'Loja '+E.loja:''))+'<br>versão '+E.versao;
  $('linhas').innerHTML=E.linhas.slice().reverse().map(function(l){ return '<div>'+esc(l)+'</div>'; }).join('');
  if(setor) pintarBusca();
  if(s.falta&&!abriuSozinho){ abriuSozinho=true; trocar('cozinha',true); }
}
var atTela='', atMsg='';
function pintarAtend(){
  var a=E.atendimento||{}, h;
  if(!a.on) h='<div class="atend"><h2>🖥️ Este computador é o balcão?</h2><p>Instale o Atendimento aqui: o computador fica com um ícone só (as impressoras abrem por dentro dele), a tela atualiza sozinha e os pedidos lançados neste computador saem na impressora <b>mesmo sem internet</b>.</p><div class="l"><button class="ok" onclick="atend(true,true)">Instalar o Atendimento neste computador</button></div>';
  else h='<div class="atend"><h2>🖥️ Atendimento instalado ✓</h2><p>Use o ícone verde <b>LiveFood Atendimento</b> na área de trabalho. Para voltar a esta tela, toque em <b>🖨️ Impressoras</b> no alto do Atendimento. Entre com o e-mail e a senha uma vez, com internet.</p><label><input type="checkbox" '+(a.iniciar?'checked':'')+' onchange="atend(true,this.checked)"> Abrir sozinho quando ligar o computador</label><div class="l"><button class="ok" onclick="api(\'atendimento-abrir\',{})">Abrir o Atendimento agora</button><button onclick="if(confirm(\'Tirar o Atendimento deste computador? O ícone LiveFood Impressora volta para a área de trabalho.\')) atend(false,false)">Tirar</button></div>';
  if(E.esperando) h+='<div class="aviso atencao">'+E.esperando+' papel(is) do balcão esperando a impressora.</div>';
  if(atMsg) h+='<div class="aviso erro">'+esc(atMsg)+'</div>';
  h+='</div>';
  if(h!==atTela){ atTela=h; $('atend').innerHTML=h; }
}
function atend(ligar,iniciar){ atMsg=''; api('atendimento',{ligar:ligar,iniciar:iniciar}).then(function(d){ if(!d.ok) atMsg=d.mensagem||'Não consegui.'; atTela=''; atualizar(); }).catch(function(){ atMsg='O programa não respondeu.'; atTela=''; }); }
function parado(){
  ultimaTela='';
  $('status').className='status vermelho';
  $('status').innerHTML='<div class="t"><div class="i">!</div><div><h1>O programa está desligado</h1><p>Se você acabou de reiniciar, aguarde um instante.</p></div></div><ol><li>Feche esta janela.</li><li>Abra o ícone <b>LiveFood '+(E&&E.atendimento&&E.atendimento.on?'Atendimento':'Impressora')+'</b> na área de trabalho.</li><li>Se não voltar, reinicie o computador.</li></ol>';
}
function atualizar(){ return api('estado').then(function(d){ E=d; pintar(); }).catch(parado); }
function laco(){ atualizar().then(function(){ setTimeout(laco,setor?900:2500); }); }
function recado(tipo,html){ $('t-recado').innerHTML=html?'<div class="aviso '+tipo+'">'+html+'</div>':''; if(html) $('m-trocar').scrollTop=0; }
function nomeSetor(){ var n={cozinha:'da Cozinha',bar:'do Bar',caixa:'do Caixa',fiscal:'da Nota fiscal'}; return n[setor]; }
function trocar(s,procurar){
  setor=s; ultimaLista=''; recado('','');
  $('t-titulo').textContent='Qual é a impressora '+nomeSetor()+'?';
  $('t-end').value='';
  $('t-segue').style.display=s==='cozinha'?'none':'';
  $('t-segue').textContent=s==='fiscal'?'Usar a mesma do Caixa':'Usar a mesma da Cozinha';
  $('m-trocar').className='fundo aberta';
  if(procurar||!E||!E.busca.quando&&!E.busca.rodando) buscar(); else pintarBusca();
}
function buscar(){ ultimaLista=''; api('buscar',{}).then(atualizar); }
function pintarBusca(){
  var b=E.busca;
  $('t-fase').textContent=b.rodando?(b.fase||'Procurando…')+' Pode escolher assim que aparecer.':(b.achadas.length?'Toque em "Usar esta" na impressora certa. Na dúvida, imprima um teste.':'Nenhuma impressora encontrada.');
  $('t-barra').style.display=b.rodando?'':'none'; $('t-barra').firstChild.style.width=Math.max(4,b.pct)+'%';
  $('t-buscar').disabled=b.rodando;
  var h=b.achadas.map(function(a,i){
    var t=a.tipo==='rede'?a.porta:(a.tipo==='usb'?(a.nome||'Impressora USB'):a.porta);
    var sub=a.tipo==='rede'?'Impressora na rede':(a.tipo==='usb'?'Ligada no cabo USB deste computador':'Porta serial'+(a.nome&&a.nome!=='porta serial'?': '+a.nome:' (use só se a impressora estiver nela)'));
    return '<div class="achada"><div class="n"><b>'+esc(t)+'</b><span>'+esc(sub)+'</span></div><button onclick="testarAchada('+i+',this)">Imprimir teste</button><button class="pri" onclick="usarAchada('+i+')">Usar esta</button></div>';
  }).join('');
  if(!b.rodando){
    if(b.avisos.length) h+='<div class="aviso atencao">'+b.avisos.map(esc).join('<br>')+'</div>';
    if(!b.achadas.length) h+='<div class="aviso atencao">Veja se a impressora está <b>ligada</b> e com o cabo de rede (ou USB) encaixado. Depois toque em <b>Procurar de novo</b> ou digite o endereço dela, que sai no papel de autoteste da impressora.</div>';
  }
  if(h!==ultimaLista){ ultimaLista=h; $('t-lista').innerHTML=h; }
}
function testarAchada(i,bt){ mandarTeste(setor,E.busca.achadas[i].porta,bt).then(function(d){ recado(d.ok?'bom':'erro',d.ok?'Teste enviado. Veja em qual impressora saiu o papel.':esc(d.mensagem)); }); }
function usarAchada(i){ usar(E.busca.achadas[i].porta); }
function mandarTeste(s,destino,bt){
  var antes=bt.textContent; bt.disabled=true; bt.textContent='Enviando…';
  var corpo={setor:s}; if(destino) corpo.destino=destino;
  return api('teste',corpo).catch(function(){ return {ok:false,mensagem:'O programa não respondeu.'}; }).then(function(d){ bt.disabled=false; bt.textContent=antes; return d; });
}
function testar(s,bt){
  mandarTeste(s,null,bt).then(function(d){
    bt.textContent=d.ok?'Enviado ✓':'Não imprimiu';
    if(!d.ok) alert(d.mensagem);
    ultimaTela=''; setTimeout(function(){ bt.textContent='Imprimir teste'; },3000);
  });
}
function usar(destino,forcar){
  if(salvando) return;
  if(!String(destino).trim()){ recado('erro','Digite o endereço da impressora.'); return; }
  salvando=true; recado('atencao','Conferindo a impressora…');
  api('impressora',{setor:setor,destino:destino,forcar:!!forcar}).then(function(d){
    salvando=false;
    if(d.ok){ abriuSozinho=true; return confirmar(d.destino); }
    if(d.semResposta) recado('erro',esc(d.mensagem)+' Veja se ela está ligada e se o endereço está certo.<div class="digitar"><button onclick="usar(\''+esc(d.destino)+'\',true)">Salvar assim mesmo</button></div>');
    else recado('erro',esc(d.mensagem||'Não salvou.'));
    atualizar();
  }).catch(function(){ salvando=false; recado('erro','O programa não respondeu.'); });
}
function confirmar(destino){
  recado('bom','Salvo. Imprimindo um teste…');
  api('teste',{setor:setor}).then(function(t){
    if(!t.ok) recado('erro','Salvei, mas o teste não saiu. '+esc(t.mensagem));
    else recado('bom','Salvo! <b>Saiu o papel de teste na impressora certa?</b><div class="digitar"><button class="ok" onclick="fechar()">Sim, saiu</button><button onclick="naoSaiu()">Não saiu</button></div>');
    atualizar();
  });
}
function naoSaiu(){ recado('atencao','Escolha outra impressora na lista abaixo. Se saiu na impressora errada, é só tocar em "Usar esta" na outra.'); }
function seguir(){ api('impressora',{setor:setor,destino:null}).then(function(d){ if(d.ok){ fechar(); } else recado('erro',esc(d.mensagem)); }); }
function fechar(){ setor=''; $('m-trocar').className='fundo'; $('m-ajuda').className='fundo'; ultimaTela=''; atualizar(); }
function reiniciar(){
  if(!confirm('Reiniciar o programa de impressão? Leva alguns segundos. Nada se perde.')) return;
  api('reiniciar',{}).then(parado);
}
function ajuda(){
  $('a-recado').innerHTML=''; $('a-texto').value='Juntando as informações…'; $('m-ajuda').className='fundo aberta';
  api('diagnostico').then(function(d){ $('a-texto').value=d.texto; }).catch(function(){ $('a-texto').value='O programa está desligado neste computador.'; });
}
function copiar(){
  var t=$('a-texto'); t.select();
  var feito=function(){ $('a-recado').innerHTML='<div class="aviso bom">Copiado. Cole na conversa com o suporte.</div>'; };
  if(navigator.clipboard) navigator.clipboard.writeText(t.value).then(feito,function(){ document.execCommand('copy'); feito(); });
  else { document.execCommand('copy'); feito(); }
}
function zap(){ copiar(); window.open('https://wa.me/?text='+encodeURIComponent($('a-texto').value.slice(0,1800))); }
laco();
</script></body></html>
`;
const LIGANDO = String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>LiveFood Impressora</title>
<style>
body{margin:0;font-family:"Segoe UI",Arial,sans-serif;background:#F6F4F1;color:#1F1B18;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center}
div.c{padding:32px;max-width:420px}
b.m{display:block;font-size:34px;color:#FF5A00;letter-spacing:-1px;margin-bottom:28px}
i{display:block;width:56px;height:56px;margin:0 auto 24px;border:6px solid #F0DDD0;border-top-color:#FF5A00;border-radius:50%;animation:g 1s linear infinite}
@keyframes g{to{transform:rotate(360deg)}}
h1{font-size:24px;margin:0 0 10px}p{font-size:17px;line-height:1.5;color:#5F5650;margin:0}
#ajuda{display:none;text-align:left;background:#fff;border:2px solid #F3C2BC;border-radius:14px;padding:16px 20px;margin-top:22px;font-size:16px;line-height:1.6}
</style></head><body><div class="c">
<b class="m">livefood</b><i></i>
<h1>Ligando a impressora…</h1>
<p>Aguarde. Em computador lento pode levar um minuto.<br>Não precisa abrir de novo.</p>
<div id="ajuda"><b>Está demorando demais?</b><ol><li>Feche esta janela.</li><li>Reinicie o computador.</li><li>Abra de novo o ícone do LiveFood na área de trabalho.</li><li>Se continuar assim, baixe o instalador no painel: Configurações &gt; Aplicativos.</li></ol></div>
</div>
<script>
var U='http://127.0.0.1:__PORTA__/';
function tenta(){
  var s=document.createElement('script');
  s.src=U+'vivo.js?'+Date.now();
  s.onload=function(){ location.replace(U); };
  s.onerror=function(){ s.remove(); setTimeout(tenta,1500); };
  document.body.appendChild(s);
}
tenta();
setTimeout(function(){ document.getElementById('ajuda').style.display='block'; },60000);
</script></body></html>
`;
const VIGIA = String.raw`/* LiveFood Impressora — vigia: mantém o programa de impressão ligado. Se ele fechar, abre de novo.
   Se uma atualização não abrir, devolve a versão anterior. Este arquivo é pequeno de propósito e não se atualiza sozinho. */
'use strict';
const fs = require('fs'), net = require('net'), path = require('path'), cp = require('child_process');
const D = __dirname, f = n => path.join(D, n);
const PROG = f('giro-impressao.js'), ANT = f('giro-impressao.anterior.js'), PEND = f('atualizacao-pendente.json'), LOG = f('impressao.log');
const SUF = process.env.LF_PIPE ? '-' + process.env.LF_PIPE : '';
const log = m => { try { fs.appendFileSync(LOG, new Date().toLocaleString('pt-BR') + '  vigia: ' + m + '\n'); } catch (e) {} };
function voltar() {
  try {
    let v = 0; try { v = JSON.parse(fs.readFileSync(PEND, 'utf8')).versao || 0; } catch (e) {}
    if (v) fs.writeFileSync(f('versao-recusada.txt'), String(v));
    if (fs.existsSync(ANT)) fs.copyFileSync(ANT, PROG);
    log('a versao ' + v + ' nao abriu; voltei para a anterior');
  } catch (e) { log('nao consegui voltar a versao anterior: ' + e.message); }
  try { fs.unlinkSync(PEND); } catch (e) {}
}
let filho = null;
function ligar() {
  if (!fs.existsSync(PROG) && fs.existsSync(ANT)) fs.copyFileSync(ANT, PROG);
  let erro = '', prazo = null;
  filho = cp.spawn(process.execPath, [PROG, '--servico'], { cwd: D, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  filho.stderr.on('data', x => { erro = (erro + x).slice(-1500); });
  /* versão recém-trocada tem 3 minutos para dizer que está funcionando */
  const emTeste = fs.existsSync(PEND);
  if (emTeste) prazo = setTimeout(() => { if (fs.existsSync(PEND)) { filho.travou = true; filho.kill(); } }, 180000);
  let fim = false;
  const acabou = code => {
    if (fim) return; fim = true; clearTimeout(prazo);
    if (code === 11 || code === 10) return setTimeout(ligar, 500);   /* atualizou ou pediram para reiniciar */
    if (code === 12) return setTimeout(ligar, 15000);                /* outro programa já está imprimindo */
    log('o programa fechou (' + code + ')' + (erro ? ': ' + erro.replace(/\s+/g, ' ').slice(-400) : ''));
    if (emTeste && fs.existsSync(PEND)) voltar();
    setTimeout(ligar, 5000);
  };
  filho.on('exit', acabou); filho.on('error', e => { erro = e.message; acabou(-1); });
}
const trava = net.createServer(c => c.destroy());
trava.once('error', () => process.exit(0));   /* já tem um vigia ligado */
trava.listen('\\\\.\\pipe\\livefood-vigia' + SUF, ligar);
process.on('exit', () => { try { if (filho) filho.kill(); } catch (e) {} });
`;

/* ══ SERVIÇO ══ */
let VIGIADO = false, trava = null;
const nomePipe = n => process.platform === 'win32' ? '\\\\.\\pipe\\livefood-' + n + SUFIXO : path.join(os.tmpdir(), 'livefood-' + n + SUFIXO + '.sock');
/* trava do computador: só um programa imprime. O segundo que tentar abrir desiste */
function travar(n) { return new Promise(r => { const s = net.createServer(c => c.destroy()); s.once('error', () => r(null)); s.listen(nomePipe(n), () => r(s)); }); }
async function rodar(vigiado) {
  VIGIADO = vigiado;
  trava = await travar('impressao');
  if (!trava) { console.log('O programa de impressão já está ligado neste computador.'); process.exit(12); }
  const cfg = lerCfg();
  log('LiveFood Impressora ligado (versão ' + VERSAO + '). Impressoras: ' + JSON.stringify((cfg && cfg.impressoras) || {}));
  balServidor();
  confirmarAtualizacao();
  setInterval(() => { conferirImpressoras().catch(() => {}); }, 20000); setTimeout(() => { conferirImpressoras().catch(() => {}); }, 3000);
  if (VIGIADO) { setTimeout(procurarAtualizacao, 60000); setInterval(procurarAtualizacao, Number(process.env.LF_INTERVALO) || 20 * 60000); if (process.env.LF_INTERVALO) setTimeout(procurarAtualizacao, 4000); }
  lacoImpressao();
}

/* ══ INSTALAÇÃO (sem perguntas: a escolha das impressoras é na tela) ══ */
const sysDir = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const WSCRIPT = () => path.join(sysDir(), 'wscript.exe');
const pastaIniciar = () => process.env.LF_INICIAR || path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const vb = s => '"' + String(s).replace(/"/g, '""') + '"';
/* UTF-16 com marca: o Windows lê certo mesmo com acento no nome do usuário */
const gravarVbs = (f, linhas) => fs.writeFileSync(f, Buffer.from('\uFEFF' + linhas.join('\r\n') + '\r\n', 'utf16le'));
function navegador() {
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.ProgramW6432, process.env.LOCALAPPDATA].filter(Boolean);
  for (const rel of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']) for (const p of pf) { const f = path.join(p, rel); if (fs.existsSync(f)) return f; }
  return '';
}
const CARREGANDO = () => path.join(__dirname, 'carregando.html');
function abrirTela() {
  if (process.env.LF_SEMJANELA) return;
  const url = require('url').pathToFileURL(CARREGANDO()).href, nav = navegador();
  const p = nav ? cp.spawn(nav, ['--app=' + url, '--window-size=620,940'], { detached: true, stdio: 'ignore' }) : cp.spawn('cmd', ['/c', 'start', '', CARREGANDO()], { detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', e => log('Não consegui abrir a janela: ' + e.message)); p.unref();
}
function ligarVigia() {
  const vbs = path.join(__dirname, 'ligar.vbs');
  const direto = () => { const p = cp.spawn(process.execPath, [path.join(__dirname, 'vigia.js')], { detached: true, stdio: 'ignore', windowsHide: true }); p.unref(); };
  if (!fs.existsSync(WSCRIPT()) || !fs.existsSync(vbs)) return direto();
  const p = cp.spawn(WSCRIPT(), ['//B', '//Nologo', vbs], { detached: true, stdio: 'ignore' }); p.on('error', direto); p.unref();
}
function iconeIco(fundo) {
  const N = 64, px = Buffer.alloc(N * N * 4);
  const ret = (x0, y0, x1, y1, r, cor) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const dx = Math.max(x0 + r - x - 0.5, 0, x + 0.5 - (x1 - r)), dy = Math.max(y0 + r - y - 0.5, 0, y + 0.5 - (y1 - r)); if (dx * dx + dy * dy > r * r) continue; px.set([cor[0], cor[1], cor[2], 255], (y * N + x) * 4); } };
  const laranja = [255, 90, 0], branco = [255, 255, 255], escuro = [60, 30, 15];
  ret(0, 0, 64, 64, 14, fundo || laranja); ret(19, 9, 45, 24, 2, branco); ret(10, 22, 54, 45, 6, escuro); ret(18, 35, 46, 56, 2, branco); ret(23, 41, 41, 43, 0, laranja); ret(23, 47, 36, 49, 0, laranja); ret(44, 27, 49, 31, 2, [34, 197, 94]);
  const zlib = require('zlib'), tab = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xFFFFFFFF; for (const x of b) c = tab[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const parte = (t, d) => { const c = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(d.length + 12); o.writeUInt32BE(d.length, 0); c.copy(o, 4); o.writeUInt32BE(crc(c), d.length + 8); return o; };
  const linhas = Buffer.alloc((N * 4 + 1) * N); for (let y = 0; y < N; y++) px.copy(linhas, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
  const ih = Buffer.alloc(13); ih.writeUInt32BE(N, 0); ih.writeUInt32BE(N, 4); ih[8] = 8; ih[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), parte('IHDR', ih), parte('IDAT', zlib.deflateSync(linhas)), parte('IEND', Buffer.alloc(0))]);
  const cab = Buffer.alloc(22); cab.writeUInt16LE(1, 2); cab.writeUInt16LE(1, 4); cab[6] = N; cab[7] = N; cab.writeUInt16LE(1, 10); cab.writeUInt16LE(32, 12); cab.writeUInt32LE(png.length, 14); cab.writeUInt32LE(22, 18);
  return Buffer.concat([cab, png]);
}
/* escreve o vigia, os atalhos e a tela de "ligando" */
async function criarAtalhos() {
  const node = process.execPath, vigia = path.join(__dirname, 'vigia.js'), ico = path.join(__dirname, 'livefood-impressora.ico');
  fs.writeFileSync(vigia, VIGIA);
  fs.writeFileSync(ico, iconeIco());
  fs.writeFileSync(CARREGANDO(), LIGANDO.split('__PORTA__').join(String(PORTA)));
  const ligar = ['Set s = CreateObject("WScript.Shell")', 's.CurrentDirectory = ' + vb(__dirname), 's.Run ' + vb('"' + node + '" "' + vigia + '"') + ', 0, False'];
  gravarVbs(path.join(__dirname, 'ligar.vbs'), ligar);
  const nav = navegador(), url = require('url').pathToFileURL(CARREGANDO()).href;
  /* o ícone abre a janela primeiro (aparece na hora, mesmo em computador lento) e liga o programa se estiver desligado */
  gravarVbs(path.join(__dirname, 'abrir.vbs'), ['Set s = CreateObject("WScript.Shell")', 's.Run ' + vb(nav ? '"' + nav + '" "--app=' + url + '" --window-size=620,940' : '"' + CARREGANDO() + '"') + ', 1, False'].concat(ligar.slice(1)));
  const temWs = fs.existsSync(WSCRIPT());
  let atendOk = false;
  if (atendCfgPc(lerCfg()).on) { try { atendOk = (await atalhoAtendimento()).ok; } catch (e) { log('Atalho do Atendimento: ' + e.message); } }
  try {
    const ini = pastaIniciar(); fs.mkdirSync(ini, { recursive: true });
    ['LiveFood Impressao.bat', 'LiveFood Impressora.cmd'].forEach(f => { try { fs.unlinkSync(path.join(ini, f)); } catch (e) {} });
    if (temWs) gravarVbs(path.join(ini, 'LiveFood Impressora.vbs'), ligar);
    else fs.writeFileSync(path.join(ini, 'LiveFood Impressora.cmd'), ['@echo off', 'chcp 65001 >nul', 'start "" /min "' + node + '" "' + vigia + '"', ''].join('\r\n'));
  } catch (e) { log('Não consegui ligar junto com o Windows: ' + e.message); }
  try { fs.unlinkSync(path.join(__dirname, 'iniciar.bat')); } catch (e) {}
  /* se o ícone do Atendimento não saiu, o da Impressora fica: o computador nunca termina sem ícone */
  const ic = await atalhoImpressora(!atendOk);
  return atendOk || ic;
}
/* ícone da Impressora na área de trabalho. No computador do balcão ele não aparece: as impressoras abrem por dentro do Atendimento */
async function atalhoImpressora(mostrar) {
  if (!fs.existsSync(WSCRIPT())) return false;
  const ico = path.join(__dirname, 'livefood-impressora.ico'), tmp = path.join(__dirname, 'atalho.vbs');
  const cab = ['Set s = CreateObject("WScript.Shell")', 'pasta = ' + (process.env.LF_DESKTOP ? vb(process.env.LF_DESKTOP) : 's.SpecialFolders("Desktop")'), 'alvo = pasta & "\\LiveFood Impressora.lnk"'];
  gravarVbs(tmp, cab.concat(mostrar ? ['Set a = s.CreateShortcut(alvo)', 'a.TargetPath = ' + vb(WSCRIPT()), 'a.Arguments = ' + vb('//B //Nologo "' + path.join(__dirname, 'abrir.vbs') + '"'),
    'a.WorkingDirectory = ' + vb(__dirname), 'a.IconLocation = ' + vb(ico + ',0'), 'a.Description = "Tela da impressora do LiveFood"', 'a.Save']
    : ['Set f = CreateObject("Scripting.FileSystemObject")', 'If f.FileExists(alvo) Then f.DeleteFile alvo']));
  const r = await comando(path.join(sysDir(), 'cscript.exe'), ['//B', '//Nologo', tmp], 60000);
  try { fs.unlinkSync(tmp); } catch (e) {}
  if (!r.ok) log('Não consegui mexer no ícone da Impressora: ' + r.erro);
  return r.ok;
}
/* ── ATENDIMENTO NESTE COMPUTADOR: ícone próprio, em janela própria, e (se quiser) abrindo junto com o Windows ── */
const atendCfgPc = c => Object.assign({ on: false, iniciar: true }, c && c.atendimento);
function linhasAbrirAtend() {
  const nav = navegador(), lig = ['s.CurrentDirectory = ' + vb(__dirname), 's.Run ' + vb('"' + process.execPath + '" "' + path.join(__dirname, 'vigia.js') + '"') + ', 0, False'];
  /* liga a impressão antes (se já estiver ligada, nada acontece) e abre o Atendimento numa janela sem barra de endereço */
  return ['Set s = CreateObject("WScript.Shell")'].concat(lig, ['s.Run ' + vb(nav ? '"' + nav + '" "--app=' + SITE_ATEND + '" --start-maximized' : '"' + SITE_ATEND + '"') + ', 1, False']);
}
async function atalhoAtendimento() {
  if (!fs.existsSync(WSCRIPT())) return { ok: false, erro: 'Este Windows não deixa criar o ícone. Abra o Atendimento pelo navegador em ' + SITE_ATEND };
  const a = atendCfgPc(lerCfg()), abre = path.join(__dirname, 'atendimento.vbs'), ico = path.join(__dirname, 'livefood-atendimento.ico');
  const noInicio = path.join(pastaIniciar(), 'LiveFood Atendimento.vbs');
  if (a.on) { fs.writeFileSync(ico, iconeIco([21, 128, 61])); gravarVbs(abre, linhasAbrirAtend()); }
  try {
    if (a.on && a.iniciar) { fs.mkdirSync(pastaIniciar(), { recursive: true }); const l = linhasAbrirAtend(); gravarVbs(noInicio, ['WScript.Sleep 6000'].concat(l)); }
    else if (fs.existsSync(noInicio)) fs.unlinkSync(noInicio);
  } catch (e) { return { ok: false, erro: 'Não consegui mexer na pasta Iniciar: ' + e.message }; }
  const tmp = path.join(__dirname, 'atalho-atend.vbs');
  const cab = ['Set s = CreateObject("WScript.Shell")', 'pasta = ' + (process.env.LF_DESKTOP ? vb(process.env.LF_DESKTOP) : 's.SpecialFolders("Desktop")'), 'alvo = pasta & "\\LiveFood Atendimento.lnk"'];
  gravarVbs(tmp, cab.concat(a.on ? ['Set a = s.CreateShortcut(alvo)', 'a.TargetPath = ' + vb(WSCRIPT()), 'a.Arguments = ' + vb('//B //Nologo "' + abre + '"'), 'a.WorkingDirectory = ' + vb(__dirname), 'a.IconLocation = ' + vb(ico + ',0'), 'a.Description = "Atendimento do LiveFood"', 'a.Save']
    : ['Set f = CreateObject("Scripting.FileSystemObject")', 'If f.FileExists(alvo) Then f.DeleteFile alvo']));
  const r = await comando(path.join(sysDir(), 'cscript.exe'), ['//B', '//Nologo', tmp], 60000);
  try { fs.unlinkSync(tmp); } catch (e) {}
  if (!r.ok) { log('Não consegui criar o ícone do Atendimento: ' + r.erro); return { ok: false, erro: 'Não consegui criar o ícone na área de trabalho.' }; }
  return { ok: true };
}
function abrirAtendimento() {
  if (process.env.LF_SEMJANELA) return;
  const nav = navegador();
  const p = nav ? cp.spawn(nav, ['--app=' + SITE_ATEND, '--start-maximized'], { detached: true, stdio: 'ignore' }) : cp.spawn('cmd', ['/c', 'start', '', SITE_ATEND], { detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', e => log('Não consegui abrir o Atendimento: ' + e.message)); p.unref();
}
const portaLivre = () => new Promise(r => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(PORTA, '127.0.0.1', () => s.close(() => r(true))); });
/* desliga o programa que já estava ligado (o antigo, da tela preta, ou uma versão anterior deste) para nunca imprimir em dobro */
async function pararAntigos() {
  if (process.platform !== 'win32') return true;
  const aqui = __dirname.toLowerCase();
  const r = await powershell("Get-CimInstance Win32_Process -Filter \"Name='node.exe' or Name='cmd.exe'\" | ForEach-Object { '' + $_.ProcessId + '|' + $_.Name + '|' + $_.CommandLine }", 120000);
  const alvos = r.out.split(/\r?\n/).map(l => { const m = /^(\d+)\|([^|]+)\|(.*)$/.exec(l); if (!m) return null; const c = m[3].toLowerCase(), nome = m[2].toLowerCase(); if (+m[1] === process.pid || c.indexOf(aqui) < 0) return null; if (nome === 'cmd.exe') return c.indexOf('iniciar.bat') >= 0 ? { pid: +m[1], ordem: 0 } : null; return /vigia\.js|giro-impressao/.test(c) ? { pid: +m[1], ordem: /vigia\.js/.test(c) ? 1 : 2 } : null; }).filter(Boolean).sort((a, b) => a.ordem - b.ordem);
  for (const a of alvos) await comando('taskkill', ['/F', '/PID', String(a.pid)], 30000);
  /* se o PowerShell não respondeu, tenta pelo título da janela antiga */
  if (!r.ok) await comando('taskkill', ['/F', '/T', '/FI', 'WINDOWTITLE eq LiveFood - Impressao automatica*'], 60000);
  for (let i = 0; i < 20; i++) { if (await portaLivre()) return true; await dorme(500); }
  return false;
}
async function instalar(cli, chave, app) {
  const old = lerCfg();
  if (!cli || !chave) { cli = old && old.cli; chave = old && old.chave; }
  if (!cli || !chave) { console.log('\n  Instalador incompleto. Baixe de novo no painel.'); process.exit(1); }
  console.log('  Desligando o programa anterior...');
  const parou = await pararAntigos();
  console.log('  Guardando a configuracao...');
  if (path.resolve(__filename).toLowerCase() !== EU.toLowerCase()) { if (fs.existsSync(EU)) { try { fs.copyFileSync(EU, ANTERIOR); } catch (e) {} } fs.copyFileSync(__filename, EU); }
  const cfg = Object.assign({ api: API_PADRAO, intervaloSeg: 3, codepage: 3, semAcento: true }, old || {}, { cli, chave });
  cfg.impressoras = cfg.impressoras || {};
  /* baixado pelo painel como "Atendimento": este computador é o balcão e já ganha o ícone verde */
  if (app === 'atendimento') cfg.atendimento = Object.assign(atendCfgPc(cfg), { on: true });
  gravarCfg(cfg);
  [PEND_FILE, RECUSADA_FILE].forEach(f => { try { fs.unlinkSync(f); } catch (e) {} });
  console.log('  Criando o icone na area de trabalho...');
  const icone = await criarAtalhos();
  log('Instalado (versão ' + VERSAO + '). Impressoras mantidas: ' + JSON.stringify(cfg.impressoras));
  if (!parou) { console.log('\n  ATENCAO: o programa antigo ainda esta ligado. REINICIE o computador para terminar.'); log('O programa antigo continuou ligado: é preciso reiniciar o computador.'); process.exit(2); }
  console.log('  Ligando...');
  ligarVigia();
  if (app === 'atendimento') {
    abrirAtendimento();
    /* sem impressora escolhida ainda: a tela da impressora abre por cima, para terminar a instalação */
    if (!cfg.impressoras.cozinha) { await dorme(2500); abrirTela(); }
  } else abrirTela();
  console.log('\n  Pronto! ' + (icone ? 'Use o icone "' + (atendCfgPc(cfg).on ? 'LiveFood Atendimento' : 'LiveFood Impressora') + '" na area de trabalho.' : 'A tela vai abrir agora.'));
  await dorme(1500);
}
/* chamado sem opção: é o iniciar.bat da instalação antiga (ou alguém abrindo o arquivo na mão) */
async function semOpcao() {
  if (path.basename(__dirname).toLowerCase() !== 'livefoodimpressao') return rodar(false);
  if (!lerCfg()) { console.log('Falta instalar: baixe o instalador no painel da loja.'); return rodar(false); }
  if (!fs.existsSync(path.join(__dirname, 'vigia.js'))) return instalar();
  await criarAtalhos(); ligarVigia();
  /* fecha a janela preta antiga, que ficaria chamando o programa de 5 em 5 segundos */
  await comando('taskkill', ['/F', '/PID', String(process.ppid)], 20000);
}
async function teste(setor) {
  const cfg = lerCfg() || {}, dest = SETORES.indexOf(setor) >= 0 ? destinoDe(cfg, setor) : '';
  if (!dest) { console.log('Escolha a impressora na tela do LiveFood Impressora.'); return; }
  try { await enviar(dest, etiquetaTeste(setor, cfg)); console.log('Enviado para ' + setor + ' (' + dest + '). Deve ter saido uma etiqueta de teste.'); } catch (e) { console.log('FALHOU em ' + dest + ': ' + e.message); }
}
async function configurar() {
  const email = await perguntar('E-mail do dono/gerente do restaurante: '), senha = await perguntar('Senha (não fica gravada): ');
  const lg = await http(API_PADRAO + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha }) });
  if (!lg.ok) { console.log('Não entrou: ' + (lg.mensagem || 'erro ' + lg._h)); return; }
  const ch = await http(API_PADRAO + '/painel/atend-imp-chave', { headers: { Authorization: 'Bearer ' + lg.token } });
  if (!ch.ok) { console.log('Não consegui a chave: ' + (ch.mensagem || 'erro ' + ch._h)); return; }
  await instalar(ch.cli, ch.chave);
}

module.exports = { VERSAO, receberLocal, etiqueta, ticketCliente, comandaBuffet, cupomNfce, enviar, portasCom, impressorasUsb, normalizar, destinoDe, escolherPacote, assinaturaConfere, iconeIco };
if (require.main === module) {
  const a = process.argv.slice(2), sair = p => p.then(() => process.exit(0)).catch(e => { log('Erro: ' + e.message); console.log('\n  Nao consegui terminar: ' + e.message); process.exit(1); });
  if (a[0] === '--servico') rodar(true);
  else if (a[0] === '--instalar') sair(instalar(a[1], a[2], a[3]));
  else if (a[0] === '--abrir') { ligarVigia(); abrirTela(); }
  else if (a[0] === '--configurar') sair(configurar());
  else if (a[0] === '--teste') sair(teste(a[1] || 'cozinha'));
  else if (a[0] === '--balanca') balTeste(a[1]);
  else semOpcao();
}
