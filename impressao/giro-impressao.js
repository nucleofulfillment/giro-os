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
      (com "atendimento" no fim, instala também o ícone LiveFood Caixa, o do balcão)
     node giro-impressao.js --servico              -> fica rodando e imprimindo (quem chama é o vigia.js)
     node giro-impressao.js --abrir                -> abre a tela
     node giro-impressao.js --teste cozinha        (ou bar / delivery / caixa / fiscal) -> imprime uma etiqueta de teste
     node giro-impressao.js --balanca [COM5]       -> só a balança do buffet: acha a porta e mostra o peso na tela
*/
'use strict';
const fs = require('fs'), net = require('net'), os = require('os'), path = require('path'), readline = require('readline');
const crypto = require('crypto'), cp = require('child_process');

const VERSAO = 24;  /* aumente a cada versão nova (o liberar.ps1 lê este número) */
const CFG_FILE = path.join(__dirname, 'config.json'), LOG_FILE = path.join(__dirname, 'impressao.log');
const API_PADRAO = 'https://giro-os-api.nucleofull.workers.dev';
const SITE_ATEND = process.env.LF_ATEND || 'https://livefood.tec.br/atendimento.html?pc=1';
const SITE_BAL = process.env.LF_SITE_BAL || 'https://livefood.tec.br/totem/buffet.html';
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

const QR_PEDIDO = false;
/* (v20) comanda compactada: a opção vem do servidor a cada consulta da fila e fica guardada no config.json (vale também sem internet e no teste) */
const compacta = cfg => !(cfg && cfg.compacta === false);
function etiqueta(p, cfg) {
  const b = new Buf(cfg), tr = '-'.repeat(COLS), setor = p.setor === 'bar' ? 'BAR' : p.setor === 'delivery' ? 'DELIVERY' : (p.setor === 'caixa' ? 'CAIXA' : (ehCaixaN(p.setor) ? 'CAIXA ' + p.setor.slice(5) : 'COZINHA'));
  b.raw(0x1B, 0x40, 0x1B, 0x74, cfg.codepage == null ? 3 : cfg.codepage);   /* inicia + tabela de caracteres */
  b.align(1).bold(true).size(1, 2);
  /* (v7) no fechamento a faixa vem junto do nome da loja: cada linha é tratada sozinha, para o nome não sair quebrado ao meio */
  String(p.empresa || '').split('\n').forEach(parte => { if (parte.indexOf('\x1D') >= 0) b.ln(parte); else quebra(parte, COLS).forEach(l => b.ln(l)); }); b.size(1, 1);
  b.ln(setor.split('').join(' ') + (p.reimp ? '  -  2a VIA' : ''));
  /* (250) ficha do bar dividida: BEBIDA PRONTA / BEBIDA DE PREPARO logo abaixo do setor */
  if (p.grupo === 'pronta' || p.grupo === 'preparo') b.size(1, 2).ln(p.grupo === 'preparo' ? 'BEBIDA DE PREPARO' : 'BEBIDA PRONTA').size(1, 1);
  b.bold(false).align(0).ln(tr);
  /* (v16) comanda do buffet/cartão: a mesa de entrega vai no alto, grande e SEM bloco preto (o bloco preto é só o número da comanda) */
  const ehCmd = String(p.mg || '') === 'COMANDA' && p.modo !== 'balcao';
  const mesaEnt = ehCmd ? ((/Entregar na mesa ([A-Z0-9]+)/.exec(String(p.obs || '')) || [])[1] || '') : '';
  if (mesaEnt) {
    /* (v18) invertido: a COMANDA vem pequena no alto e a MESA de entrega é o número grande no bloco preto */
    const rot = 'ENTREGAR NA MESA  ';
    b.align(1).bold(true);
    if (String(p.mesa || '')) b.size(2, 2).ln('COMANDA ' + String(p.mesa));
    b.size(1, 2);
    if (rot.length + (mesaEnt.length + 2) * 4 <= COLS) b.txt(rot).inv(true).size(4, 4).txt(' ' + mesaEnt + ' ').inv(false).size(1, 1).bold(false).raw(10);
    else b.ln(rot.trim()).inv(true).size(4, 4).ln(' ' + mesaEnt + ' ').inv(false).size(1, 1).bold(false);
    b.align(0).ln('='.repeat(COLS));
  }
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
  } else if (ehCmd && nMesa && mesaEnt) {
    /* (v18) a comanda já saiu no alto, pequena: aqui não repete o bloco preto */
  } else if (ehCmd && nMesa && nMesa.length <= 4) {
    /* (v16) a palavra vem à esquerda e o número no bloco preto */
    b.align(1).size(1, 2).bold(true).txt('COMANDA  ').inv(true).size(4, 4).txt(' ' + nMesa + ' ').inv(false).size(1, 1).bold(false).raw(10).align(0);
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
  /* (v9) TODA comanda no mesmo padrão: um item por linha, valor à direita. A observação do item fica em linha própria, em negrito, para a cozinha não perder.
     (v20) "Comanda compactada" é opção da loja (painel > Configurações do Atendimento):
       ligada (padrão)  = letra normal, menos papel: item em negrito, adicionais em letra comum e a observação depois;
       desligada        = letra mais alta no item, na observação e nos adicionais (mesma largura, não muda a quebra de linha), com a observação ANTES dos adicionais (v18). */
  const comp = compacta(cfg), alto = () => { if (!comp) b.size(1, 2); }, baixo = () => { if (!comp) b.size(1, 1); };
  (p.l || []).forEach(l => {
    const m = p.fechamento ? /(?:^| - )(R\$ [\d.,]+)$/.exec(String(l.tam || '')) : null, preco = m ? m[1] : String(l.preco || ''), tam = m ? String(l.tam).slice(0, m.index) : l.tam;
    const pre = l.qty + 'x ', nm = quebra(String(l.nome).toUpperCase(), COLS - pre.length - (preco ? preco.length + 1 : 0)), um = pre + nm[0];
    b.bold(true); alto(); b.ln(preco ? um + ' '.repeat(Math.max(1, COLS - um.length - preco.length)) + preco : um); nm.slice(1).forEach(x => b.ln(' '.repeat(pre.length) + x)); baixo(); b.bold(false);
    const obsItem = () => { if (l.obs) { b.bold(true); alto(); quebra('>> ' + String(l.obs).toUpperCase(), COLS - 3).forEach(x => b.ln('   ' + x)); baixo(); b.bold(false); } };
    const n = (l.sab || []).length, det = [tam].concat((l.sab || []).map(x => (n > 1 ? '1/' + n + ' ' : '') + x), l.borda ? 'Borda: ' + l.borda : '', (l.adds || []).map(a => '+ ' + a)).filter(Boolean).join(', ');
    if (!comp) obsItem();
    if (det) { if (!comp) b.bold(true).size(1, 2); quebra(det, COLS - 3).forEach(x => b.ln('   ' + x)); if (!comp) b.size(1, 1).bold(false); }
    if (comp) obsItem();
  });
  /* (v9) entrega e retirada num bloco próprio: quem, telefone e endereço, uma informação por linha */
  const e = p.ent;
  if (e) {
    const linha = (t) => { if (t) quebra(String(t), COLS).forEach(x => b.ln(x)); };
    b.ln(tr).bold(true).size(1, 2).ln(e.tipo === 'retirada' ? 'RETIRAR NO BALCAO' : 'ENTREGA').size(1, 1);
    linha(String(e.nome || '').toUpperCase() + (e.joia ? '  [' + e.joia + ']' : ''));
    b.bold(false); linha(e.fone);
    if (e.tipo !== 'retirada') {
      b.bold(true); linha([e.rua, e.numero].filter(Boolean).join(', ').toUpperCase()); b.bold(false);
      linha(e.compl); linha(e.bairro); if (e.ref) linha('Ref: ' + e.ref);
    }
  }
  /* (v7) no fechamento a faixa do alto já avisa que não é pedido novo: não repete na observação. (v9) cada aviso em sua linha */
  const obs = (mesaEnt ? String(p.obs || '').replace(/Entregar na mesa [A-Z0-9]+(\s*[-·]\s*)?/g, '').replace(/\s*[-·]\s*$/, '') : String(p.obs || '')).split(' | ').filter(s => s && !(p.fechamento && /^(FECHAMENTO - |CONTA COMPLETA:)/.test(s)));
  if (obs.length) { b.ln(tr).bold(true); obs.forEach((s, i) => quebra((i ? '' : 'OBS: ') + s, COLS).forEach(x => b.ln(x))); b.bold(false); }
  /* total do pedido: referência para o garçom cobrar */
  if (Number(p.total) > 0) { const te = p.fechamento ? 'TOTAL DA CONTA' : Number(p.totalPedido) > 0 ? 'TOTAL DESTA COMANDA' : 'TOTAL DO PEDIDO', td = 'R$ ' + Number(p.total).toFixed(2).replace('.', ','); b.ln(tr).bold(true).size(1, 2).ln(te + ' '.repeat(Math.max(1, COLS - te.length - td.length)) + td).size(1, 1).bold(false); if (Number(p.totalPedido) > 0) b.ln('Pedido completo: R$ ' + Number(p.totalPedido).toFixed(2).replace('.', ',')); }
  /* QR com o número do pedido no rodapé: desligado a pedido da loja (07/12/2026) para gastar menos papel. Para voltar, QR_PEDIDO = true.
     Vai como IMAGEM, porque muita impressora ignora o comando próprio de QR */
  if (QR_PEDIDO) {
    b.ln(tr).align(1);
    const cod = String(p.lab).replace(/[^0-9A-Za-z-]/g, '');
    if (!qrImagem(b, cod, '', p.cod)) b.align(1).bold(true).size(1, 2).ln(String(p.cod || p.lab)).size(1, 1).bold(false);
  }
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
  b.bold(false).align(0).ln(tr);
  b.align(1).inv(true).bold(true).size(2, 3).ln(' COMANDA ' + p.lab + ' ').size(1, 1).inv(false).bold(false).align(0);
  b.ln(par('', dataHora(p.criado))).ln(tr);
  (p.l || []).forEach(l => {
    const pre = l.qty + 'x ', preco = l.preco || '', nm = quebra(String(l.nome), COLS - pre.length - preco.length - 1);
    b.bold(true).ln(par(pre + nm[0], preco)).bold(false); nm.slice(1).forEach(x => b.ln(' '.repeat(pre.length) + x));
    if (l.desc) quebra(l.desc, COLS - 3).forEach(x => b.ln('   ' + x));
  });
  b.ln(tr).bold(true).size(1, 2).ln(par('TOTAL', p.total || '')).size(1, 1).bold(false);
  /* (493) bebidas para o garcom marcar a caneta (lista do painel, menu Balanca): so no papel, o caixa lanca ao cobrar */
  const marcar = (Array.isArray(p.marcar) ? p.marcar : []).map(x => String(x || '').trim().slice(0, 18)).filter(Boolean).slice(0, 8);
  if (marcar.length) {
    b.ln(tr).bold(true).ln('BEBIDAS (marque com X)').bold(false).size(1, 2);
    marcar.forEach(x => b.raw(10).ln(par(x, '[  ] [  ] [  ] [  ] [  ]')));
    b.raw(10).ln('Outras: ' + '_'.repeat(COLS - 8)).size(1, 1);
  }
  b.ln(tr).align(1).bold(true).size(1, 2).ln('PAGUE NO CAIXA AO SAIR').size(1, 1).bold(false);
  /* (485) recibo curto: sem as linhas de aviso, QR so no Pix e o numero nao se repete no fim */
  /* (311) QR da conta: o cliente aponta a câmera do celular, vê a comanda e paga por Pix (quando a loja recebe Pix pelo sistema) */
  if (p.qr && p.pix) {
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
  b.raw(10, 0x1D, 0x56, 66, 3);   /* avança e corta */
  return Buffer.from(b.b);
}

/* (378) CUPOM DA NFC-e (DANFE NFC-e): os dados vêm prontos do servidor, tirados do XML autorizado. Sai na impressora do setor escolhido pela loja
   (cozinha, bar, caixa ou "fiscal", a impressora própria da nota). O QR Code vai pelo comando próprio da impressora, porque o endereço é comprido demais para a imagem. */
/* (19) código de barras da chave da NF-e (Code 128 C), desenhado ponto a ponto. Pelo comando da impressora não serve: a chave tem bytes zero,
   que algumas impressoras entendem como fim do código (barras incompletas e o resto como texto), e o modo imagem escrevia os bytes como letras.
   277 módulos de 2 pontos = 554 dos 576 pontos da bobina. */
const BARRAS128 = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
function barrasChave(b, k44) {
  const v = [105].concat(k44.match(/\d\d/g).map(Number)); let soma = 105; for (let i = 1; i < v.length; i++) soma += v[i] * i;
  v.push(soma % 103, 106);
  const LARG = COLS * 12, BYTES = LARG / 8, ALT = 80, mod = v.reduce((a, c) => a + (c === 106 ? 13 : 11), 0), lin = new Array(BYTES).fill(0);
  let x = Math.floor((LARG - mod * 2) / 2);
  v.forEach(c => BARRAS128[c].split('').forEach((n, i) => { for (let k = 0; k < n * 2; k++, x++) if (i % 2 === 0) lin[x >> 3] |= 0x80 >> (x & 7); }));
  b.align(0).raw(10, 0x1D, 0x76, 0x30, 0, BYTES & 255, BYTES >> 8, ALT & 255, ALT >> 8);
  for (let y = 0; y < ALT; y++) b.raw(...lin);
  return b.raw(10);
}
function cupomNfce(p, cfg) {
  const b = new Buf(cfg), tr = '-'.repeat(COLS), par = (a, d) => { a = String(a); d = String(d); return a + ' '.repeat(Math.max(1, COLS - a.length - d.length)) + d; };
  const centro = s => quebra(String(s || ''), COLS).forEach(l => b.ln(l));
  b.raw(0x1B, 0x40, 0x1B, 0x74, cfg.codepage == null ? 3 : cfg.codepage);
  b.align(1).bold(true); centro(p.emp); b.bold(false);
  centro([p.razao && p.razao !== p.emp ? p.razao : '', p.cnpj ? 'CNPJ: ' + p.cnpj : ''].filter(Boolean).join(' - '));
  if (p.end) centro(p.end);
  centro([p.ie ? 'IE: ' + p.ie : '', p.tel ? 'Fone: ' + p.tel : ''].filter(Boolean).join('  '));
  const nfe = p.mod === '55', nomeDoc = nfe ? 'NF-e' : 'NFC-e';   /* (415) NF-e: DANFE Simplificado na mesma bobina */
  b.bold(true); centro(nfe ? 'DANFE SIMPLIFICADO - NOTA FISCAL ELETRONICA' : 'DOCUMENTO AUXILIAR DA NOTA FISCAL DE CONSUMIDOR ELETRONICA');
  if (nfe) centro('SAIDA' + (p.nat ? ' - ' + p.nat : ''));
  if (p.hom) centro(nomeDoc + ' EMITIDA EM AMBIENTE DE TESTE - SEM VALOR FISCAL');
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
  b.align(1).bold(true).ln('Consulte pela Chave de Acesso em:').bold(false); centro(p.url || (nfe ? 'www.nfe.fazenda.gov.br/portal' : ''));   /* (19) o XML da NF-e não traz o endereço de consulta */
  const ch = String(p.chave || '').replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 '); if (ch) { b.ln(ch.slice(0, 29).trim()); if (ch.length > 29) b.ln(ch.slice(29).trim()); }
  if (nfe) { const d = p.dest || {}; b.ln(tr).bold(true).ln('DESTINATARIO').bold(false); centro(d.nome); b.ln('CPF/CNPJ ' + (p.cons || '') + (d.ie ? '  IE ' + d.ie : '')); if (d.end) centro(d.end); b.ln(tr); }
  else b.ln(tr).bold(true).ln(p.cons ? 'CONSUMIDOR - CPF/CNPJ ' + p.cons : 'CONSUMIDOR NAO IDENTIFICADO').bold(false);
  b.ln(nomeDoc + ' n. ' + (p.num || '') + '  Serie ' + (p.serie || '') + '  ' + (p.emi || ''));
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
  const k44 = String(p.chave || '').replace(/\D/g, '');
  if (nfe && k44.length === 44) barrasChave(b, k44);
  if (p.info) { b.align(0).ln(tr); quebra(String(p.info), COLS).forEach(l => b.ln(l)); }
  b.align(0).raw(10, 10, 10, 0x1D, 0x56, 66, 3);   /* avança e corta */
  return Buffer.from(b.b);
}

/* ── MODO IMAGEM (opcional, por impressora) ──
   Algumas impressoras (ex.: Bematech MP-4200 TH em rede) ignoram os comandos de tamanho/negrito e imprimem pequeno, com
   símbolos soltos. No modo imagem o programa desenha a comanda inteira como figura (letra 12x24, igual em qualquer modelo)
   e manda só o comando de imagem, que toda impressora térmica entende. Só vale para as impressoras marcadas em
   config.json -> "imagem": { "192.168.0.50": true }. As demais não passam por aqui e saem exatamente como antes. */
const FONTE_HEX = {
  32:'000000000000000000000000000000000000000000000000000000000000000000000000', 
  33:'0000000000000000000e00e00e00e00600600600600600600000600e00e0000000000000', 
  34:'000000000000000000398398198198198000000000000000000000000000000000000000', 
  35:'00000000000000000000018c1981987fe7fe198198318ffeffe318330330000000000000', 
  36:'0000000000000000300301fc7fc7607607e03f01fc07c0ce0ce4dc7fc7f0080180180000', 
  37:'000000000000000300786cccccccd87b03300600c00dc1b6326326636c3c000000000000', 
  38:'0000000000000000001f03f87187183383f01c07ee6eee7ce3ce1c7fe3fe000000000000', 
  39:'0000000000000000000e0060060060060000000000000000000000000000000000000000', 
  40:'0000000000000000180380700e00e00c01c01801801801801801c01c00e00e0070038018', 
  41:'0000000000000001801c00e00e00700300300380380380380380300300700e00c01c0180', 
  42:'00000000000000000006026c7fc1f01f83fc268060000000000000000000000000000000', 
  43:'0000000000000000000000000000600600600607fe7fe060060060060000000000000000', 
  44:'0000000000000000000000000000000000000000000000000600e00f00700600e03c0300', 
  45:'0000000000000000000000000000000000000001f81f81f8000000000000000000000000', 
  46:'0000000000000000000000000000000000000000000000000600f00f00e0000000000000', 
  47:'00000000000000000001c0180180380300700600e00c00c01c0180380300700600000000', 
  48:'0000000000000000000601f83bc70c60e61e67e6ee7ce70e70e71c3fc1f0000000000000', 
  49:'0000000000000000000000f03f07702700700700700700700700703fc3fc000000000000', 
  50:'0000000000000000000e03f83fc21c01c01c0180380700e01c03807fc7fc000000000000', 
  51:'0000000000000000000e03f833c01c01c0181f01f801c00c00c01c7fc7f0000000000000', 
  52:'0000000000000000000000780f80d81d8198318718618ffeffe018018018000000000000', 
  53:'0000000000000000000003fc3fc3003003003f83fc01c00c00c01c3f83f0000000000000', 
  54:'0000000000000000000000fc1fc3803007007f87fc70e70e70e30c3fc1f8000000000000', 
  55:'0000000000000000000007fc7fc01c01c0380380700700e00e01c01c0380000000000000', 
  56:'0000000000000000000e03f839c70c70c39c1f81f83bc70c70c70c7fc1f8000000000000', 
  57:'0000000000000000000e03f87bc71c60c60c71c7fc1ec00c01c0383f03e0000000000000', 
  58:'0000000000000000000000000000000e00f00e00000000000000e00f00e0000000000000', 
  59:'0000000000000000000000000000000e00f00e00000000000600f00f00700700603c0300', 
  60:'0000000000000000000000000000180380f01e03c07803c00e0070038018000000000000', 
  61:'0000000000000000000000000000000007fc7fc0000007fc7fc000000000000000000000', 
  62:'0000000000000000000000000001803c00e007003801c0380701e03c0100000000000000', 
  63:'0000000000000000001f01f803c01c01c01c0f80f00c00c00000c01e00c0000000000000', 
  64:'0000000000000000700fc18c30670667e6feffedb6db6db6db6db6dfcc086006003f81f8', 
  65:'0000000000000000000000f01f01f01b81b839831c31c7fc7fc60ee0ee06000000000000', 
  66:'0000000000000000000007f87fc71c70c71c7f87fc71c70e70e71c7fc7f0000000000000', 
  67:'0000000000000000000381fc3fc3807007007007007007007003843fc0fc000000000000', 
  68:'0000000000000000000007f87fc61c60e60e60e60e60e60e60c63c7f87e0000000000000', 
  69:'0000000000000000000003fc3fc3003003003fc3fc3003003003003fc3fc000000000000', 
  70:'0000000000000000000003fc3fc3003003003fc3fc3fc300300300300300000000000000', 
  71:'0000000000000000000381fe3fe78070060063ee3e60e60e70e78e3fe1fc000000000000', 
  72:'00000000000000000000070e70e70e70e70e7fe7fe70e70e70e70e70e70e000000000000', 
  73:'0000000000000000000003fc3fc0e00e00e00e00e00e00e00e00e03fc3fc000000000000', 
  74:'0000000000000000000003f83f80180180180180180180180180383f83f0000000000000', 
  75:'00000000000000000000071c71c7387707607e07e076077073873871c70e000000000000', 
  76:'0000000000000000000003803803803803803803803803803803803fc3fc000000000000', 
  77:'00000000000000000000071c79e7967b67b66f66e66e6666606606606e06000000000000', 
  78:'00000000000000000000070e78e78e7ce6ce6ee66e67e63e63e63e61e61e000000000000', 
  79:'0000000000000000000601f83fc70e60e60ee0ee0ee0e60e70e71c3fc1f0000000000000', 
  80:'0000000000000000000007f87fc70e70e70e70c73c7f87e0700700700700000000000000', 
  81:'0000000000000000000601f83fc70e60e60ee0ee0ee0e60e70e71c3fc1f00e007207e01c', 
  82:'0000000000000000000007f87fc71c71c71c7f87f077073871871c71c70e000000000000', 
  83:'0000000000000000000703f83f87007007803f01f803c01c00c41c7fc7f0000000000000', 
  84:'0000000000000000000007fe7fe0e00e00e00e00e00e00e00e00e00e00e0000000000000', 
  85:'00000000000000000000060e60e60e60e60e60e60e60e60e70e70c3fc1f8000000000000', 
  86:'000000000000000000000e0660e70e70c71c39c3983981b81f81f00f00f0000000000000', 
  87:'000000000000000000000e06e066066066666e66f66f66b67b679e71e71c000000000000', 
  88:'00000000000000000000070e71c3981b81f00f00f01f01b83b871c71ee0e000000000000', 
  89:'00000000000000000000060e70c31c3981b81f00f00e00e00e00e00e00e0000000000000', 
  90:'0000000000000000000007fc7fc01c0380700700e01c01c03807007fc7fc000000000000', 
  91:'0000000000000001f81f81801801801801801801801801801801801801801801801f81f8', 
  92:'0000000000000000003003803801801c00c00e006007003003003801801c00c00e000000', 
  93:'0000000000000001f01f00300300300300300300300300300300300300300300301f01f0', 
  94:'0000000000000000000000e00f01b031831c60c000000000000000000000000000000000', 
  95:'000000000000000000000000000000000000000000000000000000000000000000ffffff', 
  96:'0000000000000000003800c0000000000000000000000000000000000000000000000000', 
  97:'0000000000000000000000000000e03f821c00c00c1fc38c70c71c7fc3ec000000000000', 
  98:'0000000000000000007007007007307fc7fc78e70e70e70e70e71c7fc7f0000000000000', 
  99:'0000000000000000000000000000301fc3fc3803007007003003803fc0fc000000000000', 
  100:'00000000000000000000c00c00c06c1fc39c70c70c60c60c71c71c3fc3ec000000000000', 
  101:'0000000000000000000000000000601f839c70c70c7fc7007003003fc1fc000000000000', 
  102:'00000000000000001c07e0e20e00c00c07fc7fc0c00c00c00c00c00c00c0000000000000', 
  103:'0000000000000000000000000000e03fe31871c71c3183f87407007f83fc70e60e79c3f8', 
  104:'0000000000000000007007007007307f87fc78c70c70c70c70c70c70c70c000000000000', 
  105:'0000000000000000600f00e00000003e03e00600600600600600607fc7fc000000000000', 
  106:'0000000000000000180380380000003f83f80180180180180180180180180380387f07e0', 
  107:'00000000000000000030030030030031c3383703e03e037037033831c30e000000000000', 
  108:'0000000000000000003e00600600600600600600600600600600607fc7fc000000000000', 
  109:'00000000000000000000000000008c5de7f6666666666666666666666666000000000000', 
  110:'0000000000000000000000000000307f87fc78c70c70c70c70c70c70c70c000000000000', 
  111:'0000000000000000000000000000603f83fc70e60e60e60e70e71c3fc1f0000000000000', 
  112:'0000000000000000000000000000307fc7fc78e70e70e70e70e71c7fc7f0700700700700', 
  113:'0000000000000000000000000000601fc39c70c70c60c60c71c71c3fc3ec00c00c00c00c', 
  114:'00000000000000000000000000003037c3dc38e30e300300300300300300000000000000', 
  115:'0000000000000000000000000000703f83883003c03f80fc01c01c3fc3f8000000000000', 
  116:'0000000000000000000401c01c01c07fc7fc1c01c01c01c01c01c00fc07c000000000000', 
  117:'00000000000000000000000000000070c70c70c70c70c70c71c73c3fc3ec000000000000', 
  118:'00000000000000000000000000000060e70e70c31c3981b81f81f00f00e0000000000000', 
  119:'000000000000000000000000000000e06e06e666666e66f66bc7bc79c79c000000000000', 
  120:'00000000000000000000000000000070c39c1f81f00f00f01f83b871c70e000000000000', 
  121:'00000000000000000000000000000060e70e70c31c3981b81f81f00f00e00e01c07c0780', 
  122:'0000000000000000000000000000003fc3fc0380700e00e01c03803fc3fc000000000000', 
  123:'0000000000000000380780e00e00e00e00e00c03c03800c00c00e00e00e00e00e0078038', 
  124:'000000000060060060060060060060060060060060060060060060060060060060060060', 
  125:'0000000000000003803e00e006006006006007003c03c0700600600600600600603e03c0', 
  126:'0000000000000000000000000000000000003807c66fee7c018000000000000000000000', 
  163:'0000000000000000000300fc1cc1803803807f87f83803803803807fc7fc000000000000', 
  170:'0000000000000000000e01f00180f81f83183f81d80003f83f8000000000000000000000', 
  176:'0000000000000000e01f839831c31c3981f8000000000000000000000000000000000000', 
  186:'0000000000000000000601f83983183183981f80e00003f83f8000000000000000000000', 
  191:'0000000000000000000000000000200700700200000700701f03f03803003803c01f8078', 
  192:'0000000003800c00000000f01f01f01b81b839831c31c7fc7fc60ee0ee06000000000000', 
  193:'0000000000380700000000f01f01f01b81b839831c31c7fc7fc60ee0ee06000000000000', 
  194:'0000000000f01b80000000f01f01f01b81b839831c31c7fc7fc60ee0ee06000000000000', 
  195:'0000000003e83780000000f01f01f01b81b839831c31c7fc7fc60ee0ee06000000000000', 
  196:'0000000003983980000000f01f01f01b81b839831c31c7fc7fc60ee0ee06000000000000', 
  199:'0000000000000000000381fc3fc3807007007007007007007003843fc0fc060060060000', 
  200:'0000000003800c00000003fc3fc3003003003fc3fc3003003003003fc3fc000000000000', 
  201:'0000000000380700000003fc3fc3003003003fc3fc3003003003003fc3fc000000000000', 
  202:'0000000000f01b80000003fc3fc3003003003fc3fc3003003003003fc3fc000000000000', 
  203:'0000000003983980000003fc3fc3003003003fc3fc3003003003003fc3fc000000000000', 
  204:'0000000003800c00000003fc3fc0e00e00e00e00e00e00e00e00e03fc3fc000000000000', 
  205:'0000000000380700000003fc3fc0e00e00e00e00e00e00e00e00e03fc3fc000000000000', 
  206:'0000000000f01b80000003fc3fc0e00e00e00e00e00e00e00e00e03fc3fc000000000000', 
  207:'0000000003983980000003fc3fc0e00e00e00e00e00e00e00e00e03fc3fc000000000000', 
  209:'0000000003e837800000070e78e78e7ce6ce6ee66e67e63e63e63e61e61e000000000000', 
  211:'0000000000380700000601f83fc70e60e60ee0ee0ee0e60e70e71c3fc1f0000000000000', 
  212:'0000000000f01b80000601f83fc70e60e60ee0ee0ee0e60e70e71c3fc1f0000000000000', 
  213:'0000000003e83780000601f83fc70e60e60ee0ee0ee0e60e70e71c3fc1f0000000000000', 
  214:'0000000003983980000601f83fc70e60e60ee0ee0ee0e60e70e71c3fc1f0000000000000', 
  217:'0000000003800c000000060e60e60e60e60e60e60e60e60e70e70c3fc1f8000000000000', 
  218:'00000000003807000000060e60e60e60e60e60e60e60e60e70e70c3fc1f8000000000000', 
  219:'0000000000f01b800000060e60e60e60e60e60e60e60e60e70e70c3fc1f8000000000000', 
  220:'00000000039839800000060e60e60e60e60e60e60e60e60e70e70c3fc1f8000000000000', 
  221:'00000000003807000000060e70c31c3981b81f00f00e00e00e00e00e00e0000000000000', 
  224:'0000000000000000003800c00000e03f821c00c00c1fc38c70c71c7fc3ec000000000000', 
  225:'00000000000000000003c0700000e03f821c00c00c1fc38c70c71c7fc3ec000000000000', 
  226:'0000000000000000000f01b80000e03f821c00c00c1fc38c70c71c7fc3ec000000000000', 
  227:'0000000000000001803fc2780000e03f821c00c00c1fc38c70c71c7fc3ec000000000000', 
  228:'0000000000000001183983980000e03f821c00c00c1fc38c70c71c7fc3ec000000000000', 
  231:'0000000000000000000000000000301fc3fc3803007007003003803fc0fc0600600c0000', 
  232:'0000000000000000003800c00000601f839c70c70c7fc7007003003fc1fc000000000000', 
  233:'00000000000000000003c0700000601f839c70c70c7fc7007003003fc1fc000000000000', 
  234:'0000000000000000000f01b80000601f839c70c70c7fc7007003003fc1fc000000000000', 
  235:'0000000000000001183983980000601f839c70c70c7fc7007003003fc1fc000000000000', 
  236:'0000000000000000003c00e00000003e03e00600600600600600607fc7fc000000000000', 
  237:'00000000000000000003c0700000003e03e00600600600600600607fc7fc000000000000', 
  238:'0000000000000000000f01b80000003e03e00600600600600600607fc7fc000000000000', 
  239:'00000000000000011839c1980000003e03e00600600600600600607fc7fc000000000000', 
  241:'0000000000000001803fc2780000307f87fc78c70c70c70c70c70c70c70c000000000000', 
  242:'0000000000000000003800c00000603f83fc70e60e60e60e70e71c3fc1f0000000000000', 
  243:'00000000000000000003c0700000603f83fc70e60e60e60e70e71c3fc1f0000000000000', 
  244:'0000000000000000000f01b80000603f83fc70e60e60e60e70e71c3fc1f0000000000000', 
  245:'0000000000000001803fc2780000603f83fc70e60e60e60e70e71c3fc1f0000000000000', 
  246:'0000000000000001183983980000603f83fc70e60e60e60e70e71c3fc1f0000000000000', 
  249:'0000000000000000003800c000000070c70c70c70c70c70c71c73c3fc3ec000000000000', 
  250:'00000000000000000003c07000000070c70c70c70c70c70c71c73c3fc3ec000000000000', 
  251:'0000000000000000000f01b800000070c70c70c70c70c70c71c73c3fc3ec000000000000', 
  252:'00000000000000011839839800000070c70c70c70c70c70c71c73c3fc3ec000000000000', 
  253:'00000000000000000003c07000000060e70e70c31c3981b81f81f00f00e00e01c07c0780', 
  255:'00000000000000011839839800000060e70e70c31c3981b81f81f00f00e00e01c07c0780', 
};

const GLIFOS = {};
Object.keys(FONTE_HEX).forEach(k => { const h = FONTE_HEX[k], r = []; for (let i = 0; i < 24; i++) r.push(parseInt(h.substr(i * 3, 3), 16)); GLIFOS[k] = r; });
const DE_CP860 = {}; Object.keys(CP860).forEach(ch => { DE_CP860[CP860[ch]] = ch; }); DE_CP860[0x2E] = '.';
function glifoDe(byte) {
  const ch = byte < 128 ? String.fromCharCode(byte) : (DE_CP860[byte] || '?');
  return GLIFOS[ch.codePointAt(0)] || GLIFOS[63];
}
function paraImagem(buf) {
  const LARG = COLS * 12, BYTES = LARG / 8, rows = [];
  let al = 0, neg = false, inv = false, w = 1, h = 1, seg = [], qrDado = null, corte = false;
  const novaLinha = () => Buffer.alloc(BYTES);
  const pinta = (r, x) => { if (x >= 0 && x < LARG) r[x >> 3] |= 0x80 >> (x & 7); };
  const folga = n => { for (let i = 0; i < n; i++) rows.push(novaLinha()); };
  function fechaLinha() {
    const alt = (seg.length ? Math.max(...seg.map(s => s.h)) : h) * 24;
    const larg = seg.reduce((a, s) => a + 12 * s.w, 0);
    let x0 = al === 1 ? Math.round((LARG - larg) / 2) : al === 2 ? LARG - larg : 0; if (x0 < 0) x0 = 0;
    const lin = []; for (let y = 0; y < alt + 3; y++) lin.push(novaLinha());
    let x = x0;
    seg.forEach(s => {
      const g = glifoDe(s.c), ys = alt - 24 * s.h;
      for (let gy = 0; gy < 24 * s.h; gy++) {
        const bitsLinha = g[Math.floor(gy / s.h)], r = lin[ys + gy];
        for (let cx = 0; cx < 12 * s.w; cx++) {
          const sx = Math.floor(cx / s.w);
          let on = ((bitsLinha >> (11 - sx)) & 1) === 1;
          if (!on && s.neg && sx > 0) on = ((bitsLinha >> (11 - (sx - 1))) & 1) === 1 && s.w === 1;
          if (s.inv) on = !on;
          if (on) pinta(r, x + cx);
        }
      }
      x += 12 * s.w;
    });
    lin.forEach(r => rows.push(r)); seg = [];
  }
  function matriz(m, esc, margem) {
    const n = m.length, lado = (n + margem * 2) * esc, x0 = al === 1 ? Math.round((LARG - lado) / 2) : 0;
    for (let y = 0; y < lado; y++) {
      const r = novaLinha();
      for (let x = 0; x < lado; x++) { const mx = Math.floor(x / esc) - margem, my = Math.floor(y / esc) - margem; if (mx >= 0 && my >= 0 && mx < n && my < n && m[my][mx]) pinta(r, x0 + x); }
      rows.push(r);
    }
  }
  const b = buf; let i = 0;
  while (i < b.length) {
    const c = b[i];
    if (c === 0x1B) {
      const n = b[i + 1];
      if (n === 0x40) { al = 0; neg = false; inv = false; w = 1; h = 1; i += 2; }
      else if (n === 0x61) { if (seg.length) fechaLinha(); al = b[i + 2] & 3; i += 3; }
      else if (n === 0x45) { neg = !!(b[i + 2] & 1); i += 3; }
      else i += 3;
    } else if (c === 0x1D) {
      const n = b[i + 1];
      if (n === 0x21) { w = ((b[i + 2] >> 4) & 7) + 1; h = (b[i + 2] & 7) + 1; i += 3; }
      else if (n === 0x42) { inv = !!(b[i + 2] & 1); i += 3; }
      else if (n === 0x56) { if (seg.length) fechaLinha(); corte = true; i += (b[i + 2] === 65 || b[i + 2] === 66) ? 4 : 3; }
      else if (n === 0x76 && b[i + 2] === 0x30) {
        if (seg.length) fechaLinha();
        const wb = b[i + 4] | (b[i + 5] << 8), hh = b[i + 6] | (b[i + 7] << 8); let p = i + 8;
        for (let y = 0; y < hh; y++) { const r = novaLinha(); for (let k = 0; k < wb && k < BYTES; k++) r[k] = b[p + k]; p += wb; rows.push(r); }
        i = p;
      } else if (n === 0x28 && b[i + 2] === 0x6B) {
        const len = b[i + 3] | (b[i + 4] << 8), fn = b[i + 6];
        if (fn === 0x50) qrDado = Buffer.from(b.slice(i + 8, i + 5 + len)).toString('latin1');
        else if (fn === 0x51 && qrDado) { if (seg.length) fechaLinha(); const m = qrMatrizL(qrDado); if (m) { matriz(m, 5, 2); } qrDado = null; folga(6); }
        i += 5 + len;
      } else if (n === 0x6B) {
        const m = b[i + 2]; let ln = b[i + 3]; const dado = Buffer.from(b.slice(i + 4, i + 4 + ln)).toString('latin1').replace(/^\{[ABC]/, '');
        if (seg.length) fechaLinha();
        const a0 = al; al = 1; String(dado).split('').forEach(ch => seg.push({ c: ch.charCodeAt(0) & 127, w: 1, h: 1, neg: false, inv: false })); fechaLinha(); al = a0;
        i += 4 + ln;
      } else i += 3;   /* GS h, GS w, GS H e parecidos: um parâmetro */
    } else if (c === 10) { if (!seg.length) { seg = []; } fechaLinha(); i++; }
    else if (c === 13) i++;
    else { seg.push({ c, w, h, neg, inv }); i++; }
  }
  if (seg.length) fechaLinha();
  const out = [0x1B, 0x40];
  for (let y0 = 0; y0 < rows.length; y0 += 128) {
    const n = Math.min(128, rows.length - y0);
    out.push(0x1D, 0x76, 0x30, 0, BYTES & 255, BYTES >> 8, n & 255, n >> 8);
    for (let y = 0; y < n; y++) out.push(...rows[y0 + y]);
  }
  out.push(10, 10, 10);
  if (corte) out.push(0x1D, 0x56, 66, 3);
  return Buffer.from(out);
}
function usaImagem(dest) { const c = lerCfg(); return !!(c && c.imagem && c.imagem[dest]); }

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
  "$fonte = @'",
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
  '# (485) compilar o C# leva varios segundos em computador fraco: compila uma vez para lf-usb.dll e nas proximas comandas so carrega',
  "$dll = Join-Path $PSScriptRoot 'lf-usb.dll'",
  'try {',
  '  if (-not (Test-Path $dll)) { Add-Type -TypeDefinition $fonte -OutputAssembly $dll }',
  '  Add-Type -Path $dll',
  '} catch { if (-not ([System.Management.Automation.PSTypeName]\'LfUsb\').Type) { Add-Type -TypeDefinition $fonte } }',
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
  if (usaImagem(dest)) { try { buf = paraImagem(buf); } catch (e) { log('Modo imagem falhou, imprimindo no modo normal: ' + e.message); } }
  if (usaBema(dest)) buf = Buffer.concat([BEMA_POS, Buffer.from(buf)]);   /* v24 */
  const agora = antes.catch(() => {}).then(() => ehUsb(dest) ? enviarUsb(dest, buf) : ehCom(dest) ? enviarCom(dest, buf) : enviarRede(dest, buf));
  filaDestino.set(dest, agora.catch(() => {}));
  return agora;
}
/* v24: BEMATECH (MP-4200 TH e parecidas) tem dois modos de comando, ESC/Bema e ESC/POS. Em ESC/Bema o papel sai com "!" e "VB" soltos e sem corte,
   porque ela nao entende os comandos GS. Antes de cada papel vai o comando "GS F9h SP n" do manual dela (escolher o modo so por agora, sem gravar
   na memoria da impressora), com n = 1 (ESC/POS). So vai para a impressora que a loja marcou na tela ("Corrigir simbolos e corte"),
   guardada em config.json -> "bema": { "192.168.0.50": true }. A opcao so aparece na impressora que se identificou como Bematech.
   As demais nao recebem nada a mais e saem exatamente como antes. */
const BEMA_POS = Buffer.from([0x1D, 0xF9, 0x20, 0x01]);
function usaBema(dest) { const c = lerCfg(); return !!(c && c.bema && c.bema[dest]); }
function ehBematech(dest) { try { const x = marcas[dest]; return !!(x && /bematech/i.test(String(x.m || ''))); } catch (e) { return false; } }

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
/* v13: mais de um caixa. "caixa2" a "caixa6" só aparecem depois que a loja toca em "+ Adicionar caixa"; sem impressora própria, saem na do Caixa */
const CAIXAS_MAX = 6;
const ehCaixaN = s => /^caixa[2-6]$/.test(String(s || ''));
/* v23: setor Delivery, o terceiro destino de categoria do cardápio (Painel > Cardápio > Categorias). Sem impressora própria, sai na da Cozinha */
const SETORES = ['cozinha', 'bar', 'delivery', 'caixa', 'caixa2', 'caixa3', 'caixa4', 'caixa5', 'caixa6', 'fiscal'];
const NOMES = { cozinha: 'Cozinha', bar: 'Bar', delivery: 'Delivery', caixa: 'Caixa', caixa2: 'Caixa 2', caixa3: 'Caixa 3', caixa4: 'Caixa 4', caixa5: 'Caixa 5', caixa6: 'Caixa 6', fiscal: 'Nota fiscal' };
const qtdCaixas = cfg => Math.max(1, Math.min(CAIXAS_MAX, parseInt(cfg && cfg.caixas, 10) || 1));
/* v17: SEGUNDO COMPUTADOR. Marcado como "Caixa N", este computador imprime só o que é daquele caixa, na impressora dele */
const souCaixa = cfg => { const n = parseInt(cfg && cfg.souCaixa, 10); return n >= 2 && n <= CAIXAS_MAX && !soBalanca(cfg) ? n : 1; };
const setoresDaLoja = cfg => souCaixa(cfg) > 1 ? ['caixa'] : SETORES.filter(s => !ehCaixaN(s) || Number(s.slice(5)) <= qtdCaixas(cfg));
function destinoDe(cfg, setor) {
  const i = (cfg && cfg.impressoras) || {};
  if (souCaixa(cfg) > 1) return i.caixa || i.cozinha || i.bar || '';
  return i[setor] || (setor === 'fiscal' || ehCaixaN(setor) ? i.caixa : '') || i.cozinha || i.caixa || i.bar || '';
}
const configurado = cfg => !!(cfg && cfg.chave && destinoDe(cfg, 'cozinha'));
/* BALANÇA NESTE COMPUTADOR (instalada pelo painel em Aplicativos > Balança). "soBalanca": o computador existe só para a balança —
   ele NÃO busca os pedidos da loja (senão tiraria a comanda da cozinha de outro computador); imprime apenas a comanda que a
   própria tela da balança entrega. Se o computador já imprimia os pedidos ou era o Caixa, continua fazendo tudo. */
const balPcCfg = c => Object.assign({ on: false, iniciar: true, k: '' }, c && c.telaBalanca);
const soBalanca = c => !!(c && c.soBalanca && balPcCfg(c).on);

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
  '  $p.DiscardInBuffer(); $p.Write([byte[]](5), 0, 1)',
  "  $txt = ''; $fim = [DateTime]::UtcNow.AddMilliseconds(900); $ult = $null",
  '  while ([DateTime]::UtcNow -lt $fim) {',
  '    Start-Sleep -Milliseconds 30',
  '    $n = $p.BytesToRead',
  '    if ($n -gt 0) {',
  '      $b = New-Object byte[] $n; [void]$p.Read($b, 0, $n); $ult = [DateTime]::UtcNow',
  "      $txt += -join ($b | ForEach-Object { if ($_ -ge 32 -and $_ -lt 127) { [char]$_ } else { ' ' } })",
  "      if ($txt -match 'kg[^\\d]*\\d+[,.]\\d{2}[^\\d]*N1[^\\d]*\\d+[,.]\\d{2}') { break }",
  '    } elseif ($ult -and (([DateTime]::UtcNow - $ult).TotalMilliseconds -gt 120)) { break }',
  '  }',
  '  if ($txt.Length -eq 0) { return $null }',
  '  return $txt',
  '}',
  'function Test-Pai { if ($Pai -gt 0 -and -not (Get-Process -Id $Pai -ErrorAction SilentlyContinue)) { exit 0 } }',
  '$n = 0; $mudo = 0',
  'while ($true) {',
  '  $p = $null',
  '  try {',
  "    $p = New-Object System.IO.Ports.SerialPort $Porta, $Baud, 'None', 8, 'One'",
  '    $p.DtrEnable = $true; $p.RtsEnable = $true; $p.ReadTimeout = 500; $p.WriteTimeout = 500; $p.Open()',
  '    while ($true) {',
  '      $t = Get-Peso $p',
  '      if (-not $t) { $t = Get-Peso $p }',
  "      if (-not $t) { $mudo++; if (-not $Uma -and $mudo -ge 8) { $mudo = 0; try { $p.Close() } catch {}; Start-Sleep -Milliseconds 500; $p.Open() } } else { $mudo = 0 }",
  "      if ($t -and $t -match '(-?)\\s*(\\d+[,.]\\d{3})\\s*kg') {",
  "        $sinal = $Matches[1]; $peso = $Matches[2].Replace(',', '.')",
  "        # com a tara gravada na balanca e o prato fora, o peso e negativo: o USE-P2 manda o preco e o total 0,00",
  "        if ($t -match 'kg[^\\d]*(\\d+[,.]\\d{2})[^\\d]*N1[^\\d]*(\\d+[,.]\\d{2})' -and [double]$Matches[1].Replace(',', '.') -gt 0 -and [double]$Matches[2].Replace(',', '.') -eq 0) { $sinal = '-' }",
  "        $preco = ''; if ($t -match 'kg[^\\d]*(\\d+[,.]\\d{2})') { $preco = $Matches[1].Replace(',', '.') }",
  "        [Console]::Out.WriteLine('P ' + $sinal + $peso + ' ' + $preco)",
  "      } elseif ($t) { [Console]::Out.WriteLine('N ' + ($t -replace '\\s+', ' ').Trim()) } else { [Console]::Out.WriteLine('S') }",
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
const bal = { proc: null, porta: '', kg: null, preco: null, quando: 0, hist: [], erro: '', quer: false, inicio: 0, mudoDesde: 0 };
function balAjudante() { if (!fs.existsSync(BAL_AJUDANTE) || fs.readFileSync(BAL_AJUDANTE, 'utf8') !== BAL_AJUDANTE_TXT) fs.writeFileSync(BAL_AJUDANTE, BAL_AJUDANTE_TXT); }
function balParar() { bal.quer = false; if (bal.proc) { try { bal.proc.kill(); } catch (e) {} bal.proc = null; } bal.kg = null; bal.hist = []; bal.quando = 0; }
function balIniciar(porta) {
  balParar(); bal.porta = ehCom(porta) ? String(porta).toUpperCase() : ''; bal.erro = ''; bal.inicio = Date.now(); bal.mudoDesde = 0;
  if (!bal.porta || process.platform !== 'win32') return;
  try { balAjudante(); } catch (e) { bal.erro = e.message; return; }
  bal.quer = true;
  const sobe = () => {
    if (!bal.quer) return;
    const pr = require('child_process').spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', BAL_AJUDANTE, '-Porta', bal.porta, '-Pai', String(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    bal.proc = pr;
    readline.createInterface({ input: pr.stdout }).on('line', l => {
      if (l[0] === 'P') { const pt = l.slice(2).split(' '), v = parseFloat(pt[0]); if (isFinite(v)) { bal.kg = v; bal.preco = pt[1] ? parseFloat(pt[1]) : null; bal.quando = Date.now(); bal.hist.push(v); if (bal.hist.length > 4) bal.hist.shift(); bal.erro = ''; if (bal.mudoDesde) { const s = Math.round((Date.now() - bal.mudoDesde) / 1000); if (s >= 3) log('Balan\u00e7a em ' + bal.porta + ': voltou a responder depois de ' + s + ' s sem leitura'); bal.mudoDesde = 0; } } }
      /* (ATEND-155) respondeu, mas sem peso legivel (com a tara gravada e o prato fora o visor fica negativo): a balanca esta viva e vazia */
      else if (l[0] === 'N') { bal.kg = 0; bal.preco = null; bal.quando = Date.now(); bal.hist.push(0); if (bal.hist.length > 4) bal.hist.shift(); bal.erro = ''; bal.mudoDesde = 0; const bruto = l.slice(2, 82); if (bruto !== bal.bruto) { bal.bruto = bruto; if ((bal.brutos = (bal.brutos || 0) + 1) <= 20) log('Balan\u00e7a em ' + bal.porta + ': resposta sem peso: [' + bruto + ']'); } }
      else if (l[0] === 'S') { if (!bal.mudoDesde) bal.mudoDesde = Date.now(); }   /* (484) sem resposta nesta rodada: so conta como queda se durar */
      else if (l[0] === 'E') { const m = l.slice(2); if (m !== bal.erro) log('Balança em ' + bal.porta + ': ' + m); bal.erro = m; }
    });
    pr.on('error', e => { bal.erro = e.message; });
    pr.on('exit', () => { if (bal.proc === pr) { bal.proc = null; if (bal.quer) setTimeout(sobe, 3000); } });
  };
  sobe(); log('Balança: lendo o peso em ' + bal.porta);
}
function balEstado() {
  if (!bal.porta) return { ok: false, erro: 'sem-porta', mensagem: 'A porta da balan\u00e7a ainda n\u00e3o foi escolhida.' };
  /* (484) o aviso "n\u00e3o responde" aparecia com a balan\u00e7a ligada: bastava a balan\u00e7a deixar de responder por 2,5 s (ela n\u00e3o responde
     enquanto atende o teclado ou o cabo USB engasga) ou o ajudante estar subindo. Agora: falha curta (at\u00e9 5 s) segura a \u00faltima leitura sem alarme
     (e sem dar o peso como parado, para n\u00e3o registrar prato que j\u00e1 saiu); s\u00f3 depois disso o aviso aparece, dizendo h\u00e1 quanto tempo. */
  const idade = bal.quando ? Date.now() - bal.quando : Infinity;
  if (idade <= 2500) { const h = bal.hist, est = h.length >= 3 && h.slice(-3).every(v => v === h[h.length - 1]); return { ok: true, kg: bal.kg, estavel: est, porta: bal.porta, preco: bal.preco }; }
  if (idade <= 5000) return { ok: true, kg: bal.kg, estavel: false, porta: bal.porta, preco: bal.preco, atrasado: 1 };
  if (/denied|negado|does not exist|n.o existe/i.test(bal.erro)) return { ok: false, erro: 'sem-resposta', porta: bal.porta, mensagem: 'A porta ' + bal.porta + ' n\u00e3o abriu (cabo solto ou outro programa usando).' };
  if (!bal.quando) return Date.now() - bal.inicio < 20000 ? { ok: false, erro: 'conectando', porta: bal.porta, mensagem: 'Conectando \u00e0 balan\u00e7a em ' + bal.porta + '\u2026' } : { ok: false, erro: 'sem-resposta', porta: bal.porta, mensagem: 'A balan\u00e7a n\u00e3o respondeu em ' + bal.porta + ' desde que o programa abriu. Confira se est\u00e1 ligada e o cabo USB encaixado.' };
  /* (ATEND-155) porta aberta e balanca calada depois de ja ter pesado: e o prato fora com o visor negativo. Nao e defeito:
     fica esperando o proximo prato (peso zero nao registra nada). So avisa se passar de 30 minutos ou se a porta der erro. */
  if (!bal.erro && bal.proc && idade <= 30 * 60000) return { ok: true, kg: 0, estavel: false, porta: bal.porta, preco: null, mudo: 1 };
  const seg = Math.round(idade / 1000);
  return { ok: false, erro: 'sem-resposta', porta: bal.porta, mensagem: 'A balan\u00e7a parou de responder em ' + bal.porta + ' h\u00e1 ' + seg + ' s. Se ela est\u00e1 ligada e mostra o peso, aguarde alguns segundos ou tire e encaixe de novo o cabo USB.' };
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
      if (u.pathname === '/balcao/reiniciar' && req.method === 'POST' && /^application\/json/i.test(String(req.headers['content-type'] || ''))) {
        if (!VIGIADO) return fim({ ok: false, mensagem: 'Feche esta janela e abra de novo pelo ícone LiveFood Caixa.' });
        fim({ ok: true }); log('Reinício pedido no Caixa.');
        return setTimeout(async () => { while (est.imprimindo) await dorme(300); process.exit(10); }, 300);
      }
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
    if (u.pathname === '/balanca/imprimir') {
      const meu = ['127.0.0.1:' + PORTA, 'localhost:' + PORTA];
      if (!origemOk(o) || meu.indexOf(String(req.headers.host || '').toLowerCase()) < 0) return fim({ ok: false, mensagem: 'origem não permitida' }, 403);
      if (req.method === 'OPTIONS') { res.writeHead(204, cab); return res.end(); }
      if (req.method !== 'POST' || !/^application\/json/i.test(String(req.headers['content-type'] || ''))) return fim({ ok: false, mensagem: 'não encontrado' }, 404);
      return corpoJson(req, 60000).then(async b => {
        const cfg = lerCfg();
        if (!soBalanca(cfg)) return fim({ ok: false, mensagem: 'Neste computador a comanda sai pela fila de impressão.' });
        if (!configurado(cfg)) return fim({ ok: false, mensagem: 'Falta escolher a impressora da balança.' });
        if (String(b.cli || '') !== cfg.cli) return fim({ ok: false, mensagem: 'Este computador imprime para outra loja.' });
        const r = receberBalanca(b); if (!r.ok) return fim(r);
        const t0 = Date.now();
        await Promise.race([imprimirLocais(), dorme(7000)]);
        log('Balan\u00e7a: comanda ' + String(b.lab || '') + ' impressa em ' + (Date.now() - t0) + ' ms' + (b.ms ? ' (servidor ' + b.ms + ' ms)' : ''));
        fim({ ok: true, impresso: !locais.fila.some(x => x.id === String(b.env) + '-0'), ja: r.ja || 0 });
      }).catch(e => { log('Balança: ' + e.message); try { fim({ ok: false, mensagem: e.message }, 500); } catch (x) {} });
    }
    if (u.pathname.indexOf('/balanca/') !== 0) return rotaTela(req, res, u).catch(e => { log('Tela: ' + e.message); try { fim({ ok: false, mensagem: e.message }, 500); } catch (x) {} });
    if (!origemOk(o)) return fim({ ok: false, mensagem: 'origem não permitida' }, 403);
    if (req.method === 'OPTIONS') { res.writeHead(204, cab); return res.end(); }
    if (u.pathname === '/balanca/peso') return fim(Object.assign({ local: soBalanca(lerCfg()) ? 1 : 0 }, balEstado()));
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
const est = { consulta: 0, semNet: false, recusa: '', empresa: '', imprimindo: 0, ultimo: null, saude: {}, estImp: {}, eMandado: null, eQuando: 0, mMandado: null, mQuando: 0, usbVendo: false };
const FEITOS_FILE = path.join(__dirname, 'feitos.json');
const feitos = new Set(lerJson(FEITOS_FILE) || []);
/* o que já saiu no papel fica guardado em disco: se o programa reiniciar antes de avisar o servidor, não imprime de novo */
function marcarFeito(id) { feitos.add(id); while (feitos.size > 500) feitos.delete(feitos.values().next().value); try { gravarArquivo(FEITOS_FILE, JSON.stringify(Array.from(feitos))); } catch (e) {} }
function saude(dest, ok, erro) {
  const s = est.saude[dest] || (est.saude[dest] = { ok: true, falhas: 0, erro: '', quando: 0 });
  s.quando = Date.now(); if (ok) { s.ok = true; s.falhas = 0; s.erro = ''; } else { s.falhas++; s.erro = erro || ''; }
  return s;
}
/* ══ (v21) MOTIVO DA QUEDA ══
   Quando o programa passa mais de 100 s sem conseguir consultar o sistema, ele descobre o porquê e conta ao servidor na consulta seguinte (&q=),
   para aparecer no Admin > Dash:
     net:<erro>  o programa estava ligado e não alcançou o sistema (internet)
     recusa:<n>  o sistema respondeu com erro
     sono        o computador ficou suspenso
     pc          o computador foi desligado ou reiniciado
     prog        o computador ficou ligado, mas o programa estava fechado
     fechado     o programa não estava rodando e não deu para saber se o computador estava ligado
   O pulso (pulso.json) guarda a última consulta que deu certo, para a conta valer também depois de o programa reiniciar. */
const PULSO_FILE = path.join(__dirname, 'pulso.json');
const pulsoAntes = lerJson(PULSO_FILE) || {};
const vida = { subiu: Date.now(), tique: Date.now(), sono: 0, ultimaOk: Number(pulsoAntes.net) || 0, primeira: true, falhaDesde: 0, falhaErro: '', motivo: '' };
/* o relógio pulou mais de 90 s entre dois tiques de 20 s: o computador estava suspenso */
function olhaSono(ag) { if (ag - vida.tique > 90000) { vida.sono = ag; log('O computador ficou suspenso por ' + Math.round((ag - vida.tique) / 60000) + ' min.'); } vida.tique = ag; }
function pulsar() {
  const ag = Date.now(); olhaSono(ag);
  try { gravarArquivo(PULSO_FILE, JSON.stringify({ t: ag, net: vida.ultimaOk })); } catch (e) {}
}
const MOTIVOS = { net: 'sem internet', recusa: 'o sistema respondeu com erro', sono: 'o computador ficou suspenso', pc: 'o computador foi desligado ou reiniciado', prog: 'o programa de impressão estava fechado', fechado: 'o programa de impressão não estava rodando' };
function motivoTexto(m) { const p = String(m || '').split(':'); return (MOTIVOS[p[0]] || p[0]) + (p[1] ? ' (' + p[1] + ')' : ''); }
function falhou(erro) { if (!vida.falhaDesde) vida.falhaDesde = Date.now(); vida.falhaErro = String(erro || '').toLowerCase().replace(/[^a-z0-9_:-]/g, '_').slice(0, 30); }
/* o programa acabou de abrir depois de um tempo fora: o registro do Windows diz se o computador foi desligado (Kernel-Boot 27, Kernel-General 12) ou suspenso (Kernel-Power 42 e 107) */
async function motivoDoInicio(desde) {
  if (process.platform !== 'win32') return 'fechado';
  const ms = Math.min(7 * 86400000, Date.now() - desde + 60000);
  const ps = "$d=[DateTime]::Now.AddMilliseconds(-" + ms + "); Get-WinEvent -FilterHashtable @{LogName='System';Id=12,13,27,42,107;StartTime=$d} -ErrorAction SilentlyContinue | ForEach-Object { $_.ProviderName + '|' + $_.Id }";
  const r = await powershell(ps, 90000);
  if (/Kernel-Boot\|27|Kernel-General\|12/.test(r.out)) return 'pc';
  if (/Kernel-Power\|(42|107)/.test(r.out)) return 'sono';
  return r.ok ? 'prog' : 'fechado';
}
/* chamada a cada consulta que deu certo */
function consultaDeuCerto() {
  const ag = Date.now(), antes = vida.ultimaOk, primeira = vida.primeira; olhaSono(ag); vida.ultimaOk = ag; vida.primeira = false;
  const erro = vida.falhaErro; vida.falhaDesde = 0; vida.falhaErro = '';
  if (!antes || ag - antes < 100000 || vida.motivo) return;
  const anota = m => { vida.motivo = m; log('Fiquei ' + Math.round((ag - antes) / 60000) + ' min sem falar com o sistema. Motivo: ' + motivoTexto(m) + '.'); };
  if (vida.sono > antes) return anota('sono');
  /* primeira consulta desta vez que o programa abriu, e ele já estava fora havia mais de 100 s antes de abrir: não estava rodando */
  if (primeira && vida.subiu - antes > 100000) { motivoDoInicio(antes).then(anota, () => anota('fechado')); return; }
  anota(/^recusa/.test(erro) ? erro : 'net' + (erro ? ':' + erro : ''));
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
    x = x || {}; const setor = x.setor === 'bar' ? 'bar' : x.setor === 'delivery' ? 'delivery' : (x.setor === 'caixa' || ehCaixaN(x.setor) ? x.setor : 'cozinha');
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
/* a comanda da balança, quando o computador é só da balança: mesma fila em disco do balcão (impressora desligada não perde papel) */
function receberBalanca(b) {
  const env = String(b.env || ''), lab = String(b.lab || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 12);
  if (!/^[A-Za-z0-9_-]{6,40}$/.test(env) || !lab) return { ok: false, mensagem: 'Comanda incompleta.' };
  if (locais.envs.some(x => x.env === env)) return { ok: true, ja: 1 };
  const t = (v, n) => String(v == null ? '' : v).slice(0, n), c = b.comanda || {};
  const l = (Array.isArray(c.l) ? c.l : []).slice(0, 25).map(y => { y = y || {}; return { qty: Math.max(1, Math.min(99, parseInt(y.qty, 10) || 1)), nome: t(y.nome, 80), desc: t(y.desc, 80), preco: t(y.preco, 20) }; }).filter(y => y.nome);
  if (!l.length) return { ok: false, mensagem: 'Comanda sem itens.' };
  if (locais.fila.length > 200) return { ok: false, mensagem: 'Muitas comandas esperando a impressora.' };
  const qr = String(c.qr || ''), p = { tipo: 'buffet', setor: 'caixa', lab, empresa: t(c.empresa, 60), criado: Date.now(), l, total: t(c.total, 20), qr: /^https:\/\/livefood\.tec\.br\/[!-~]{1,280}$/.test(qr) ? qr : '', pix: c.pix ? 1 : 0, marcar: (Array.isArray(c.marcar) ? c.marcar : []).slice(0, 8).map(x => t(x, 18)).filter(Boolean) };
  locais.fila.push({ id: env + '-0', setor: 'caixa', lab, p }); locais.envs.push({ env, lab, quando: Date.now(), avisado: 0 }); locais.envs = locais.envs.slice(-300); gravarLocais();
  log('Comanda ' + lab + ' recebida da balança.');
  return { ok: true };
}
/* computador com a balança instalada e sem porta escolhida: procura sozinho até achar (não precisa abrir o painel) */
let achando = false;
async function acharBalanca() {
  const c = lerCfg(); if (achando || !c || !balPcCfg(c).on || (c.balanca && c.balanca.porta)) return null;
  achando = true;
  try { const r = await balProcurar(); if (r.ok) { balGravar(r.porta); log('Balança encontrada na porta ' + r.porta + '.'); } return r; }
  catch (e) { log('Procurando a balança: ' + e.message); return null; }
  finally { achando = false; }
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
  return { ok: true, versao: VERSAO, loja: cfg.cli || '', souCaixa: souCaixa(cfg), pronto: configurado(cfg), semNet: !!est.semNet, pendentes: locais.fila.length, setores: setoresDaLoja(cfg).map(s => { const d = destinoDe(cfg, s), h = est.saude[d]; return { id: s, tem: !!d, falha: !!(h && !h.ok), tipo: d ? tipoDe(d) : '', propria: !!(cfg.impressoras || {})[s], est: estadoDoSetor(cfg, s) }; }),
    /* (v21) há quanto tempo e por que está sem falar com o sistema, e se o sistema recusou */
    foraMs: vida.falhaDesde ? Date.now() - vida.falhaDesde : 0, foraErro: vida.falhaErro, recusa: est.recusa || '', ligadoMs: Date.now() - vida.subiu, vigiado: !!VIGIADO, imprimindo: est.imprimindo };
}

/* (v15) RECIBO com campo de assinatura: conta marcada no cliente, despesa paga pelo caixa e fechamento do caixa */
function recibo(p, cfg) {
  const b = new Buf(cfg), tr = '-'.repeat(COLS), par = (a, d) => a + ' '.repeat(Math.max(1, COLS - a.length - d.length)) + d;
  b.raw(0x1B, 0x40, 0x1B, 0x74, cfg.codepage == null ? 3 : cfg.codepage);
  b.align(1).bold(true).size(1, 2); quebra(p.empresa || '', COLS).forEach(l => b.ln(l)); b.size(1, 1);
  b.inv(true).ln(' ' + String(p.titulo || 'RECIBO') + ' ').inv(false);
  if (p.reimp) b.ln('2a VIA');
  b.bold(false).ln(dataHora(p.criado)).align(0).ln(tr);
  (p.info || []).forEach(s => quebra(s, COLS).forEach(l => b.ln(l)));
  const itens = p.itens || [];
  if (itens.length) {
    b.ln(tr);
    itens.forEach(i => {
      const v = String(i.v || ''), ls = quebra(String(i.t || ''), COLS - (v ? v.length + 1 : 0));
      b.ln(v ? par(ls[0], v) : ls[0]); ls.slice(1).forEach(l => b.ln('   ' + l));
    });
  }
  if (p.total) { const r = String(p.totalRot || 'TOTAL'); b.ln(tr).bold(true).size(1, 2); if (r.length + p.total.length < COLS) b.ln(par(r, p.total)); else b.ln(r).ln(par('', p.total)); b.size(1, 1).bold(false); }
  if (p.assina != null) {
    (p.rodape || []).forEach(s => quebra(s, COLS).forEach(l => b.ln(l)));
    b.raw(10, 10, 10, 10).align(1).ln('_'.repeat(COLS - 4)).ln('Assinatura'); if (p.assina) b.bold(true).ln(String(p.assina).slice(0, COLS)).bold(false); b.align(0);
  }
  b.raw(10, 10, 10, 0x1D, 0x56, 66, 3);
  return Buffer.from(b.b);
}

function montar(j, cfg) {
  const p = j.p || {};
  if (p.tipo === 'nfce') return cupomNfce(Object.assign({}, p, { lab: j.lab }), cfg);
  if (p.tipo === 'buffet') return comandaBuffet(Object.assign({}, p, { lab: j.lab }), cfg);
  if (p.tipo === 'ticket') return ticketCliente(Object.assign({}, p, { lab: j.lab }), cfg);
  if (p.tipo === 'recibo') return recibo(p, cfg);
  return etiqueta(Object.assign({}, p, { setor: j.setor, lab: j.lab }), cfg);
}
async function umaRodada(cfg) {
  const avisos = enviosAAvisar(), mandouQ = vida.motivo, mandouE = estadoParaMandar(cfg), mandouM = marcaParaMandar(cfg);
  const r = await http(cfg.api + '/imp/fila?cli=' + encodeURIComponent(cfg.cli) + '&key=' + encodeURIComponent(cfg.chave) + '&v=513' + (souCaixa(cfg) > 1 ? '&cx=' + souCaixa(cfg) : '') + (avisos.length ? '&ja=' + avisos.map(x => x.env).join(',') : '') + (mandouQ ? '&q=' + encodeURIComponent(mandouQ) : '') + (mandouE ? '&e=' + encodeURIComponent(mandouE) : '') + (mandouM ? '&m=' + encodeURIComponent(mandouM) : ''));   /* (250) versão: o servidor manda grupo e copos em campos próprios · ja = já saíram pelo balcão sem internet */
  if (est.semNet) { log('Conexão voltou.'); est.semNet = false; }
  if (!r.ok) {
    const m = String(r.mensagem || r._h); if (m !== est.recusa) log('Fila recusou: ' + m);
    est.recusa = r._h === 401 ? 'chave' : m; falhou('recusa:' + r._h); return;
  }
  if (mandouQ && vida.motivo === mandouQ) vida.motivo = '';   /* o servidor já recebeu */
  if (mandouE) { est.eMandado = mandouE; est.eQuando = Date.now(); }
  if (mandouM) { est.mMandado = mandouM; est.mQuando = Date.now(); }
  consultaDeuCerto();
  est.recusa = ''; est.consulta = Date.now();
  /* (v20) servidor antigo não manda o campo: fica como está */
  if (typeof r.compacta === 'boolean' && r.compacta !== compacta(cfg)) {
    cfg.compacta = r.compacta; const c = lerCfg(); if (c) { c.compacta = r.compacta; gravarCfg(c); }
    log('Comanda compactada ' + (r.compacta ? 'ligada: itens em letra normal.' : 'desligada: itens em letra maior.'));
  }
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
      if (soBalanca(cfg)) { est.consulta = Date.now(); est.recusa = ''; est.semNet = false; }
      else try { rodando = true; await umaRodada(cfg); }
      catch (e) { const cod = e.cause && e.cause.code ? e.cause.code : (/timeout/i.test(e.message) ? 'timeout' : e.message); falhou(cod); if (!est.semNet) { log('Sem conexão com o sistema: ' + (e.cause && e.cause.code ? e.cause.code : e.message)); est.semNet = true; } }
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

/* ══ (v22) ESTADO DA IMPRESSORA ══
   A impressora térmica responde na hora a três perguntas (DLE EOT 1, 2 e 4), mesmo parada por falta de papel. Cada resposta é um byte.
   Só a impressora de rede é perguntada: no cabo USB e na porta COM o programa só escreve. Impressora que não responde fica como "não informa".
   Uma letra por situação, mandada ao servidor na consulta (&e=cozinha:p,bar:k) quando muda e a cada 5 minutos:
     k tudo certo · p sem papel · a papel acabando · t tampa aberta · f fora de linha ou com erro · n não informa · x não responde (desligada ou cabo solto)
   Nada muda em como o papel sai. Para desligar numa loja: "estado": false no config.json. */
function perguntarRede(ip) {
  return new Promise(ok => {
    const s = new net.Socket(), resp = []; let i = 0, t = null, fim = false, ligou = false;
    /* não conseguiu nem ligar: devolve null (quem diz que a impressora não responde é a conferência de rede, não esta pergunta) */
    const f = () => { if (fim) return; fim = true; clearTimeout(t); s.destroy(); ok(ligou ? resp : null); };
    const prox = () => { if (i >= 3) return f(); s.write(Buffer.from([0x10, 0x04, [1, 2, 4][i]])); clearTimeout(t); t = setTimeout(f, 1200); };
    s.setTimeout(5000, f); s.on('error', f);
    /* byte de estado tem sempre os bits 1 e 4 ligados e os bits 0 e 7 desligados: o resto é ruído */
    s.on('data', d => { for (const b of d) { if (fim || (b & 0x93) !== 0x12) continue; resp[i++] = b; prox(); } });
    s.connect(9100, ip, () => { ligou = true; prox(); });
  });
}
function lerEstado(resp) {
  if (!resp.length) return 'n';
  const r1 = resp[0] || 0, r2 = resp[1] || 0, r4 = resp[2] || 0;
  let c = '';
  if ((r4 & 0x60) || (r2 & 0x20)) c += 'p';
  if (r2 & 0x04) c += 't';
  if (!c && ((r2 & 0x40) || (r1 & 0x08))) c = 'f';
  if (!c && (r4 & 0x0C)) c = 'a';
  return c || 'k';
}
const ESTADO_TXT = { k: 'tudo certo', p: 'sem papel', a: 'papel acabando', t: 'tampa aberta', f: 'fora de linha ou com erro', n: 'não informa o estado' };
const estadoTexto = c => String(c).split('').map(x => ESTADO_TXT[x] || x).join(' e ');
/* MARCA E MODELO. Rede: a impressora diz o fabricante e o nome (GS I 66 e 67). É uma pergunta comum, não de tempo real: só é feita uma vez,
   a quem já respondeu ao estado e está com tudo certo. Cabo USB: o nome que o Windows mostra e o código do fabricante (VID).
   Fica guardado em marcas.json ao lado do programa e vai ao servidor na consulta (&m=cozinha=Bematech MP-4200 TH;bar=...). Sem resposta, tenta de novo depois de 24 h. */
const MARCAS_FILE = path.join(__dirname, 'marcas.json');
const marcas = lerJson(MARCAS_FILE) || {};
const marcaVelha = d => !marcas[d] || (!marcas[d].m && Date.now() - marcas[d].t > 86400000);
function guardarMarca(d, m) {
  m = String(m || '').replace(/[^A-Za-z0-9 _.()\/-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  marcas[d] = { m, t: Date.now() }; try { gravarArquivo(MARCAS_FILE, JSON.stringify(marcas)); } catch (e) {}
  log('Impressora ' + d + ': ' + (m ? 'é uma ' + m : 'não diz a marca') + '.');
}
function perguntarMarca(ip) {
  return new Promise(ok => {
    const s = new net.Socket(), partes = ['', '']; let i = 0, t = null, fim = false, ligou = false;
    const f = () => {
      if (fim) return; fim = true; clearTimeout(t); s.destroy(); if (!ligou) return ok(null);
      const fab = partes[0].replace(/^_/, '').trim(), mod = partes[1].replace(/^_/, '').trim();
      ok(mod.toLowerCase().indexOf(fab.toLowerCase()) === 0 ? mod : (fab + ' ' + mod).trim());
    };
    const prox = () => { if (i >= 2) return f(); s.write(Buffer.from([0x1D, 0x49, 66 + i])); clearTimeout(t); t = setTimeout(() => { if (!partes[i]) return f(); i++; prox(); }, 1500); };
    s.setTimeout(6000, f); s.on('error', f);
    s.on('data', d => { for (const b of d) { if (fim || i >= 2) return; if (b === 0) { i++; prox(); } else if (b >= 32 && b < 127 && partes[i].length < 40) partes[i] += String.fromCharCode(b); } });
    s.connect(9100, ip, () => { ligou = true; prox(); });
  });
}
function marcaParaMandar(cfg) {
  const m = setoresDaLoja(cfg).filter(s => (cfg.impressoras || {})[s]).map(s => { const x = marcas[destinoDe(cfg, s)]; return x && x.m ? s + '=' + x.m : ''; }).filter(Boolean).join(';');
  return m && (m !== est.mMandado || Date.now() - est.mQuando > 6 * 3600000) ? m : '';
}
async function conferirEstados() {
  const cfg = lerCfg(); if (!configurado(cfg) || cfg.estado === false || busca.rodando || atualizando) return;
  const todos = Array.from(new Set(SETORES.map(s => destinoDe(cfg, s)).filter(Boolean))), dests = todos.filter(d => tipoDe(d) === 'rede');
  const usb = todos.filter(d => tipoDe(d) === 'usb' && marcaVelha(d));
  if (usb.length && !est.usbVendo) {
    est.usbVendo = true;
    impressorasUsb().then(r => { usb.forEach(d => { const a = r.lista.find(x => x.porta.toUpperCase() === d.toUpperCase()), v = /VID_([0-9A-F]{4})/i.exec(d); guardarMarca(d, a ? a.nome + (v ? ' (USB ' + v[1].toUpperCase() + ')' : '') : ''); }); }).catch(() => {}).then(() => { est.usbVendo = false; });
  }
  for (const d of dests) {
    const a = est.estImp[d], h = est.saude[d];
    if (h && !h.ok) { delete est.estImp[d]; continue; }   /* parou de responder: o estado antigo não vale quando ela voltar */
    if (est.imprimindo) continue;
    if (a && a.c === 'n' && Date.now() - a.quando < 300000) continue;   /* a que não informa é perguntada de novo só a cada 5 min */
    /* espera a vez da impressora: a pergunta não se mistura com um papel saindo */
    const resp = await naImpressora(d, () => (filaDestino.get(d) || Promise.resolve()).then(() => perguntarRede(d))).catch(() => null);
    if (!resp) continue;
    const c = lerEstado(resp);
    if (!a || a.c !== c) log('Impressora ' + d + ': ' + estadoTexto(c) + '.');
    est.estImp[d] = { c, quando: Date.now() };
    if (c === 'k' && marcaVelha(d) && !est.imprimindo) {
      const m = await naImpressora(d, () => (filaDestino.get(d) || Promise.resolve()).then(() => perguntarMarca(d))).catch(() => null);
      if (m !== null) guardarMarca(d, m);
    }
  }
}
/* a letra de um setor, para a tela do Caixa e para o servidor */
function estadoDoSetor(cfg, s) {
  const d = destinoDe(cfg, s); if (!d) return '';
  const h = est.saude[d]; if (h && !h.ok) return 'x';
  if (tipoDe(d) !== 'rede' || cfg.estado === false) return 'n';
  return est.estImp[d] ? est.estImp[d].c : '';
}
function estadoParaMandar(cfg) {
  /* só o setor dono da impressora: quem usa uma emprestada não repete o estado dela */
  const e = setoresDaLoja(cfg).filter(s => (cfg.impressoras || {})[s]).map(s => { const c = estadoDoSetor(cfg, s); return c ? s + ':' + c : ''; }).filter(Boolean).join(',');
  return e && (e !== est.eMandado || Date.now() - est.eQuando > 300000) ? e : '';
}

const DE_QUEM = { cozinha: 'da Cozinha', bar: 'do Bar', delivery: 'do Delivery', caixa: 'do Caixa', caixa2: 'do Caixa 2', caixa3: 'do Caixa 3', caixa4: 'do Caixa 4', caixa5: 'do Caixa 5', caixa6: 'do Caixa 6', fiscal: 'da Nota fiscal' };
function situacao() {
  const cfg = lerCfg();
  if (!cfg || !cfg.chave) return { cor: 'vermelho', titulo: 'Instalação incompleta', texto: 'Falta ligar este programa à sua loja.', passos: ['Abra o painel do LiveFood neste computador.', 'Vá em Configurações > Aplicativos, escolha Impressora e toque em Baixar.', 'Abra o arquivo baixado.'] };
  if (!configurado(cfg) && soBalanca(cfg)) return { cor: 'vermelho', falta: true, titulo: 'Falta escolher a impressora', texto: 'Escolha a impressora da balança para as comandas saírem.', passos: [] };
  if (soBalanca(cfg)) { const x = est.saude[destinoDe(cfg, 'cozinha')]; return x && !x.ok ? { cor: 'vermelho', titulo: 'A impressora da balança não responde', texto: 'As comandas esperam e saem quando ela voltar.', passos: ['Veja se a impressora está ligada, com papel e com o cabo firme.'] } : { cor: 'verde', titulo: 'Tudo certo', texto: 'As comandas da balança saem nesta impressora. Pode fechar esta janela.', passos: [] }; }
  if (!configurado(cfg)) return { cor: 'vermelho', falta: true, titulo: 'Falta escolher a impressora', texto: souCaixa(cfg) > 1 ? 'Escolha a impressora do Caixa ' + souCaixa(cfg) + '.' : 'Escolha a impressora da cozinha para os pedidos começarem a sair.', passos: [] };
  if (est.recusa === 'chave') return { cor: 'vermelho', titulo: 'A loja não aceitou este computador', texto: 'A chave de impressão não confere.', passos: ['Abra o painel > Configurações > Aplicativos > Impressora.', 'Baixe o instalador de novo e abra. As impressoras continuam salvas.'] };
  const ruins = setoresDaLoja(cfg).filter(s => { const x = est.saude[destinoDe(cfg, s)]; return x && !x.ok && (s !== 'fiscal' || cfg.impressoras.fiscal); });
  if (est.semNet) return { cor: 'vermelho', titulo: 'Sem internet', texto: atendCfgPc(cfg).on ? 'Os pedidos lançados no Atendimento deste computador continuam saindo. Os outros saem quando a internet voltar.' : 'Os pedidos ficam guardados e saem quando a internet voltar.', passos: ['Veja se este computador abre outros sites.', 'Desligue o roteador, espere 30 segundos e ligue de novo.'] };
  if (ruins.length) {
    const d = destinoDe(cfg, ruins[0]), t = tipoDe(d);
    return { cor: 'vermelho', titulo: 'A impressora ' + (ruins.length === setoresDaLoja(cfg).filter(s => s !== 'fiscal' || cfg.impressoras.fiscal).length ? '' : ruins.map(s => DE_QUEM[s]).join(', ').replace(/, ([^,]+)$/, ' e $1') + ' ') + 'não responde', texto: 'Os pedidos esperam e saem quando ela voltar. (' + (t === 'rede' ? 'endereço ' : '') + (t === 'usb' ? 'cabo USB' : d) + ')', passos: ['Veja se a impressora está ligada, com papel e com a tampa fechada.', t === 'rede' ? 'Confira o cabo de rede ou o Wi-Fi dela.' : 'Confira o cabo entre a impressora e este computador.', 'Se ela mudou de endereço, toque em Trocar nesse setor.'] };
  }
  if (est.recusa) return { cor: 'amarelo', titulo: 'O sistema está com um problema', texto: 'Estou tentando de novo sozinho: ' + est.recusa, passos: [] };
  if (!est.consulta) return { cor: 'amarelo', titulo: 'Ligando…', texto: 'Conectando com a sua loja.', passos: [] };
  return { cor: 'verde', titulo: 'Tudo certo', texto: 'Os pedidos saem sozinhos. Pode fechar esta janela.', passos: [] };
}
function estadoTela() {
  const cfg = lerCfg() || {}, imp = cfg.impressoras || {};
  return {
    ok: true, versao: VERSAO, loja: cfg.cli || '', empresa: est.empresa || '', situacao: situacao(),
    balanca: telaBal(cfg),
    souCaixa: soBalanca(cfg) ? 0 : souCaixa(cfg), caixas: soBalanca(cfg) || souCaixa(cfg) > 1 ? 0 : qtdCaixas(cfg), setores: (soBalanca(cfg) ? ['cozinha'] : setoresDaLoja(cfg)).map(s => { const d = destinoDe(cfg, s), h = est.saude[d]; return { id: s, nome: soBalanca(cfg) ? 'Impressora da balança' : souCaixa(cfg) > 1 ? 'Impressora do Caixa ' + souCaixa(cfg) : NOMES[s], destino: d, tipo: d ? tipoDe(d) : '', propria: !!imp[s], imagem: !!(d && cfg.imagem && cfg.imagem[d]), bema: !!(d && cfg.bema && cfg.bema[d]), bemaPode: !!(d && (ehBematech(d) || (cfg.bema && cfg.bema[d]))), segue: imp[s] ? '' : ((s === 'fiscal' || ehCaixaN(s)) && imp.caixa ? 'Caixa' : 'Cozinha'), saude: !d || !h ? '' : (h.ok ? 'ok' : 'falha') }; }),
    ultimo: est.ultimo, busca, atendimento: atendCfgPc(cfg), esperando: locais.fila.length, linhas: ultimasLinhas(8)
  };
}
function telaBal(cfg) {
  const b = balPcCfg(cfg), e = balEstado();
  return { on: !!b.on, iniciar: !!b.iniciar, so: soBalanca(cfg), lendo: !!e.ok, porta: (e.ok && e.porta) || (cfg.balanca && cfg.balanca.porta) || '', kg: e.ok ? e.kg : 0, procurando: achando };
}
function diagnostico() {
  const cfg = lerCfg() || {}, s = situacao();
  let t = ['LiveFood Impressora — pedido de ajuda', 'Data: ' + new Date().toLocaleString('pt-BR'), 'Loja: ' + (cfg.cli || '-') + (est.empresa ? ' (' + est.empresa + ')' : ''), 'Versão: ' + VERSAO + ' · Node ' + process.version + ' ' + process.arch + ' · Windows ' + os.release(),
    'Computador: ' + os.cpus().length + ' núcleos, ' + (os.totalmem() / 1073741824).toFixed(1) + ' GB, redes ' + (redesLocais().map(b => b + '.x').join(', ') || 'nenhuma'),
    'Situação: ' + s.titulo + ' — ' + s.texto]
    .concat(setoresDaLoja(cfg).map(x => { const d = destinoDe(cfg, x), h = est.saude[d]; return NOMES[x] + ': ' + (d || 'sem impressora') + ((cfg.impressoras || {})[x] ? '' : ' (emprestada)') + (h && !h.ok ? ' — FALHA: ' + h.erro : ''); }))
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
  if (u.pathname === '/app/balanca-abrir') { abrirBalanca(); return fim({ ok: true }); }
  if (u.pathname === '/app/balanca-procurar') { if (!achando) { const c = lerCfg(); if (c && c.balanca) { c.balanca.porta = ''; gravarCfg(c); balIniciar(''); } acharBalanca(); } return fim({ ok: true }); }
  if (u.pathname === '/app/balanca-iniciar') {
    if (!cfg || !balPcCfg(cfg).on) return fim({ ok: false, mensagem: 'Baixe o instalador da Balança no painel da loja.' });
    cfg.telaBalanca = Object.assign(balPcCfg(cfg), { iniciar: !!b.iniciar }); gravarCfg(cfg);
    const r = await atalhoBalanca(); return fim(r.ok ? { ok: true } : { ok: false, mensagem: r.erro });
  }
  if (u.pathname === '/app/sou-caixa') {   /* v17: qual caixa é este computador */
    if (!cfg) return fim({ ok: false, mensagem: 'Baixe o instalador no painel da loja.' });
    const n = parseInt(b.n, 10) || 1;
    if (n < 1 || n > CAIXAS_MAX) return fim({ ok: false, mensagem: 'O máximo são ' + CAIXAS_MAX + ' caixas.' });
    cfg.souCaixa = n; gravarCfg(cfg); log(n > 1 ? 'Este computador agora é o Caixa ' + n + ': imprime só o que é dele.' : 'Este computador voltou a ser o principal.'); return fim({ ok: true });
  }
  if (u.pathname === '/app/caixas') {   /* v13: + Adicionar caixa / Remover o último */
    if (!cfg) return fim({ ok: false, mensagem: 'Baixe o instalador no painel da loja.' });
    const n = qtdCaixas(cfg) + (b.tirar ? -1 : 1);
    if (n < 1 || n > CAIXAS_MAX) return fim({ ok: false, mensagem: 'O máximo são ' + CAIXAS_MAX + ' caixas.' });
    if (b.tirar && cfg.impressoras) delete cfg.impressoras['caixa' + (n + 1)];
    cfg.caixas = n; gravarCfg(cfg); log(b.tirar ? 'Caixa ' + (n + 1) + ' removido.' : 'Caixa ' + n + ' adicionado.'); return fim({ ok: true });
  }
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
    if (setor === 'cozinha') { const era = cfg.impressoras.cozinha; ['bar', 'delivery', 'caixa', 'caixa2', 'caixa3', 'caixa4', 'caixa5', 'caixa6', 'fiscal'].forEach(s => { if (era && cfg.impressoras[s] === era) delete cfg.impressoras[s]; }); }
    cfg.impressoras[setor] = d; gravarCfg(cfg); delete est.saude[d]; log('Impressora de ' + NOMES[setor] + ': ' + d);
    return fim({ ok: true, destino: d });
  }
  if (u.pathname === '/app/imagem') {
    const d = destinoDe(cfg, setor); if (!d) return fim({ ok: false, mensagem: 'Escolha a impressora primeiro.' });
    cfg.imagem = cfg.imagem || {}; if (b.ligar) cfg.imagem[d] = true; else delete cfg.imagem[d]; gravarCfg(cfg); log('Modo imagem ' + (b.ligar ? 'ligado' : 'desligado') + ' em ' + d); return fim({ ok: true });
  }
  if (u.pathname === '/app/bema') {   /* v24 */
    const d = destinoDe(cfg, setor); if (!d) return fim({ ok: false, mensagem: 'Escolha a impressora primeiro.' });
    cfg.bema = cfg.bema || {}; if (b.ligar) cfg.bema[d] = true; else delete cfg.bema[d]; gravarCfg(cfg); log('Correcao Bematech (modo ESC/POS) ' + (b.ligar ? 'ligada' : 'desligada') + ' em ' + d); return fim({ ok: true });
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
<div id="maisCx"></div>
<div id="qualPc"></div>
<div id="atend"></div>
<div id="bal"></div>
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
  if(s.falta) h+='<button onclick="trocar(\''+(E.souCaixa>1?'caixa':'cozinha')+'\',true)">Escolher a impressora</button>';
  if(s.cor==='verde'&&E.ultimo) h+='<p style="margin-top:12px">Último impresso: pedido '+esc(E.ultimo.lab)+' às '+new Date(E.ultimo.quando).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})+'</p>';
  var tela=s.cor+h+E.souCaixa+JSON.stringify(E.setores);
  if(tela!==ultimaTela){
    ultimaTela=tela;
    $('status').className='status '+s.cor; $('status').innerHTML=h;
    $('setores').innerHTML=E.setores.map(function(x){
      var d=x.destino?nomeDe(x.destino,x.tipo):'Nenhuma impressora escolhida';
      if(x.destino&&!x.propria) d='A mesma '+(x.segue==='Caixa'?'do ':'da ')+x.segue+' ('+(x.tipo==='usb'?'cabo USB':x.destino)+')';
      else if(x.destino&&x.tipo==='rede') d='Impressora de rede '+x.destino;
      if(x.saude==='falha') d+=' · não responde';
      return '<div class="setor"><div class="n"><h2><i class="ponto '+x.saude+'"></i>'+esc(x.nome)+'</h2><div class="d '+x.saude+'">'+esc(d)+'</div></div>'
        +(x.destino?'<label class="img" style="font-size:13px;color:#666;display:flex;gap:6px;align-items:center;margin-right:8px" title="Use se a letra sai muito pequena ou com simbolos soltos"><input type="checkbox" '+(x.imagem?'checked ':'')+'onchange="modoImagem(\''+x.id+'\',this.checked)">Imprimir como imagem</label>':'')+(x.destino&&x.bemaPode?'<label class="img" style="font-size:13px;color:#666;display:flex;gap:6px;align-items:center;margin-right:8px" title="Use na Bematech que imprime ! soltos e nao corta o papel"><input type="checkbox" '+(x.bema?'checked ':'')+'onchange="modoBema(\''+x.id+'\',this.checked)">Corrigir simbolos e corte</label>':'')+'<button '+(x.destino?'':'disabled')+' onclick="testar(\''+x.id+'\',this)">Imprimir teste</button><button class="pri" onclick="trocar(\''+x.id+'\')">'+(x.destino?'Trocar':'Escolher')+'</button></div>';
    }).join('');
    $('qualPc').innerHTML=E.souCaixa?qualPc():'';
  $('maisCx').innerHTML=E.caixas?'<div style="display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 14px">'+(E.caixas<6?'<button onclick="caixas(0)">+ Adicionar caixa</button>':'')+(E.caixas>1?'<button onclick="caixas(1)">Remover o Caixa '+E.caixas+'</button>':'')+'</div>':'';
  }
  pintarAtend(); pintarBal();
  $('loja').innerHTML=esc(E.empresa||(E.loja?'Loja '+E.loja:''))+'<br>versão '+E.versao;
  $('linhas').innerHTML=E.linhas.slice().reverse().map(function(l){ return '<div>'+esc(l)+'</div>'; }).join('');
  if(setor) pintarBusca();
  if(s.falta&&!abriuSozinho){ abriuSozinho=true; trocar(E.souCaixa>1?'caixa':'cozinha',true); }
}
var balTela='', balMsg='';
function pintarBal(){
  var b=E.balanca||{}, h='';
  if(b.on){
    var leit=b.lendo?'Balança ligada na porta '+esc(b.porta)+' · lendo '+Number(b.kg).toFixed(3).replace('.',',')+' kg':(b.procurando?'Procurando a balança…':'Não estou lendo a balança. Confira o cabo, se ela está ligada e toque em Procurar a balança.');
    h='<div class="atend"><h2>⚖️ Balança instalada ✓</h2><p>Use o ícone <b>LiveFood Balança</b> na área de trabalho. A tela abre cheia; para sair dela, aperte <b>Alt + F4</b>.</p><div class="aviso '+(b.lendo?'bom':'atencao')+'" style="margin:0 0 12px">'+leit+'</div><label><input type="checkbox" '+(b.iniciar?'checked':'')+' onchange="bal(\'balanca-iniciar\',{iniciar:this.checked})"> Abrir sozinho quando ligar o computador</label><div class="l"><button class="ok" onclick="bal(\'balanca-abrir\',{})">Abrir a balança agora</button><button onclick="bal(\'balanca-procurar\',{})">Procurar a balança</button></div>'+(balMsg?'<div class="aviso erro">'+esc(balMsg)+'</div>':'')+'</div>';
  }
  if(h!==balTela){ balTela=h; $('bal').innerHTML=h; }
}
function bal(r,corpo){ balMsg=''; api(r,corpo).then(function(d){ if(!d.ok) balMsg=d.mensagem||'Não consegui.'; balTela=''; atualizar(); }).catch(function(){ balMsg='O programa não respondeu.'; balTela=''; }); }
var atTela='', atMsg='';
function pintarAtend(){
  var a=E.atendimento||{}, h;
  if(E.balanca&&E.balanca.so){ if(atTela!=='so'){ atTela='so'; $('atend').innerHTML=''; } return; }
  if(!a.on) h='<div class="atend"><h2>🖥️ Este computador é o balcão?</h2><p>Instale o Atendimento aqui: o computador fica com um ícone só (as impressoras abrem por dentro dele), a tela atualiza sozinha e os pedidos lançados neste computador saem na impressora <b>mesmo sem internet</b>.</p><div class="l"><button class="ok" onclick="atend(true,true)">Instalar o Atendimento neste computador</button></div>';
  else h='<div class="atend"><h2>🖥️ Atendimento instalado ✓</h2><p>Use o ícone <b>LiveFood Caixa</b> na área de trabalho. Para voltar a esta tela, toque em <b>🖨️ Impressoras</b> no alto do Atendimento. Entre com o e-mail e a senha uma vez, com internet.</p><label><input type="checkbox" '+(a.iniciar?'checked':'')+' onchange="atend(true,this.checked)"> Abrir sozinho quando ligar o computador</label><div class="l"><button class="ok" onclick="api(\'atendimento-abrir\',{})">Abrir o Atendimento agora</button><button onclick="if(confirm(\'Tirar o Atendimento deste computador? O ícone LiveFood Impressora volta para a área de trabalho.\')) atend(false,false)">Tirar</button></div>';
  if(E.esperando) h+='<div class="aviso atencao">'+E.esperando+' papel(is) do balcão esperando a impressora.</div>';
  if(atMsg) h+='<div class="aviso erro">'+esc(atMsg)+'</div>';
  h+='</div>';
  if(h!==atTela){ atTela=h; $('atend').innerHTML=h; }
}
function atend(ligar,iniciar){ atMsg=''; api('atendimento',{ligar:ligar,iniciar:iniciar}).then(function(d){ if(!d.ok) atMsg=d.mensagem||'Não consegui.'; atTela=''; atualizar(); }).catch(function(){ atMsg='O programa não respondeu.'; atTela=''; }); }
function parado(){
  ultimaTela='';
  $('status').className='status vermelho';
  $('status').innerHTML='<div class="t"><div class="i">!</div><div><h1>O programa está desligado</h1><p>Se você acabou de reiniciar, aguarde um instante.</p></div></div><ol><li>Feche esta janela.</li><li>Abra o ícone <b>LiveFood '+(E&&E.balanca&&E.balanca.on?'Balança':(E&&E.atendimento&&E.atendimento.on?'Caixa':'Impressora'))+'</b> na área de trabalho.</li><li>Se não voltar, reinicie o computador.</li></ol>';
}
function atualizar(){ return api('estado').then(function(d){ E=d; pintar(); }).catch(parado); }
function laco(){ atualizar().then(function(){ setTimeout(laco,setor?900:2500); }); }
function recado(tipo,html){ $('t-recado').innerHTML=html?'<div class="aviso '+tipo+'">'+html+'</div>':''; if(html) $('m-trocar').scrollTop=0; }
function nomeSetor(){ if(E&&E.balanca&&E.balanca.so) return 'da Balança'; var n={cozinha:'da Cozinha',bar:'do Bar',delivery:'do Delivery',caixa:'do Caixa',fiscal:'da Nota fiscal'}; return n[setor]; }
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
function qualPc(){ var o='',i; for(i=1;i<=6;i++) o+='<option value="'+i+'"'+(E.souCaixa===i?' selected':'')+'>'+(i===1?'o computador principal (imprime tudo)':'o Caixa '+i+' (imprime só o que é dele)')+'</option>'; return '<label style="display:block;margin:4px 0 14px;font-size:14px">Este computador é <select onchange="souEu(this.value)" style="font:inherit;padding:6px">'+o+'</select></label>'; }
function souEu(n){ api('sou-caixa',{n:n}).then(function(){ ultimaTela=''; }); }
function caixas(tirar){ if(tirar&&!confirm('Remover o último caixa? A impressora dele deixa de ser usada.')) return; api('caixas',{tirar:tirar}).then(function(){ ultimaTela=''; }); }
function modoImagem(s,on){ api('imagem',{setor:s,ligar:on}).then(function(){ ultimaTela=''; }); }
function modoBema(s,on){ api('bema',{setor:s,ligar:on}).then(function(){ ultimaTela=''; }); }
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
  setTimeout(acharBalanca, 4000); setInterval(acharBalanca, 30000);
  confirmarAtualizacao();
  setTimeout(() => { renovarIcones().catch(e => log('Ícone do balcão: ' + e.message)); }, Number(process.env.LF_ESPERA_ICONE) || 30000);
  setInterval(() => { conferirImpressoras().catch(() => {}); }, 20000); setInterval(() => { conferirEstados().catch(() => {}); }, 20000); setTimeout(() => { conferirEstados().catch(() => {}); }, 6000); setTimeout(() => { conferirImpressoras().catch(() => {}); }, 3000);
  if (VIGIADO) { setTimeout(procurarAtualizacao, 60000); setInterval(procurarAtualizacao, Number(process.env.LF_INTERVALO) || 20 * 60000); if (process.env.LF_INTERVALO) setTimeout(procurarAtualizacao, 4000); }
  pulsar(); setInterval(pulsar, 20000);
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
/* desenho do ícone "Caixa" (logo oficial do LiveFood), em vários tamanhos */
const ICONE_CAIXA = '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';
/* desenho do ícone "Balança" (logo oficial do LiveFood) */
const ICONE_BALANCA = 'AAABAAYAEBAAAAEAIABoBAAAZgAAABgYAAABACAAiAkAAM4EAAAgIAAAAQAgAKgQAABWDgAAMDAAAAEAIACoJQAA/h4AAEBAAAABACAAKEIAAKZEAAAAAAAAAQAgAHJ1AADOhgAAKAAAABAAAAAgAAAAAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlbP5Slbz+yLjS/ue60/7outP+6LrT/ui60/7outP+6LrT/ui60/7outP+6LfS/ueVvP7IJWz+UgAAAAAvcv9QzOP//////////////////////////////////////////////////////////////////8zj//8vb/9Qlbv+0P////+Ptv//r8v//6PE//+zzv//eqn//7bQ///A1v//ga3//57A//+Hsv//mb3//4Ww////////lbv+0L7V/uv/////W5X//2id//9wo///Ypn//0SG//9HiP//UY///06N//9jmv//UY///16X//8wef///////73V/uvC2P7o/////6rI///K3P/////////////9/f//vNT//7DM///8/f////////z9////////rMn////////C2P7orcr+6O30///2+f//8vf//+/1///v9f//8fb///f6///1+P//8fb//+/0///x9v//7/T///f6///t8///rcr+6BFo/ugYb///F2z//xZr//8Vav//FWn//xRo//8UaP//E2f//xJm//8SZf//EmX+/xJl/v8SZP3/Emb//w1g/OgBXv7oAmP//wFf//8AXv//AF3//wBc//8AW///AFr//wBZ//8AWP//AFj//wBR//8AVf//AFX//wBX//8AVf3oB2T+6App//8AXf//AFv//wBb//8AWv//AFr//wBY//8AV///AFv//wBW//8jcv//AFb//wBR//8AW///AFv+6Adk/ugSb///ZaD//2Gd//9ro///X5v//1aV//9qof//XZn//yZ2//9Njf//lbv//2Ga//9qoP//GG3//wFX/ugGZP7oIHn//7HP//+yz///wdn//9Hi//+cwv//w9n//9Pj//+Esv//z+H//3Wo//+Mtv//3+r//zWB//8AVf7oCGf+6Bx4//+wz///kbv//0mO//9loP//bqb//06R//9Ei///ZqD//ziD//9Zl///O4T//1qX//8Naf//A17+6A1q/usTdP//J3z//xx1//8AY///CGj//xhy//8AYf//AWL//wBf//8BYv//AF7//wBf//8AXP//B2b//wZh/usMaP7QFnz//w1u//8Pb///EnD//xBu//8NbP//EG7//w9s//8Oa///DWv//w1q//8Maf//C2j//wxv//8GYP7QA13+TxJ3//8Yfv//Fnj//xV3//8Vdv//FHX//xN0//8Sc///EnL//xFx//8QcP//D2///w9z//8Kbf//A1r+TwAAAAADWv5SDm7+yBBv/ucPbf7oD2z+6A5r/ugOa/7oDWr+6A1q/ugMaf7oDGn+6Axp/ucIaP7IA1r+UgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKAAAABgAAAAwAAAAAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACT+MT6D/qN2qP7gh7L+7Yix/u2Isv7tiLL+7Yiy/u2Isv7tiLL+7Yiy/u2Isv7tiLL+7Yiy/u2Isv7tiLH+7Yey/u12qP7gPoP+owAk/jEAAAAAAAAAAAAAAAAASf5aibX++vj/////////////////////////////////////////////////////////////////////////////////////////+P///4i0/foASv5ZAAAAAAAs/i6Itf79//////////////////////////////////////////////////////////////////////////////////////////////////////////+Htf79ACz+Ljl//qj+/////////7PO//+Zvf//3ur//9vo///I2///+vz//4mv//++1f//xtr//+vy//++1f//iLD///X5//+Vuv//qcf///H2//+Rs///rcr////////+////OX3+qHmo/uX//////v7//0SG//9Jif//fav//1KP//80fP//b6L//xhe//9ypP//YJj//5i8//9Ag///RIP//zR8//9Chf//QYT//z6C//80dP//Nn3/////////////eaj+5Yu0/u///////f7//1aR//+dwP//WJP//4u0//+YvP//XZb//zx///9imf//KHT//1KP//9qn///RYX//5y///9OjP//YJj//5/B//8/fP//PIH/////////////ibP+74mz/u3//////f7//2KZ//+jxP//rcr///////////////////X5////////fav//1+X////////9Pj////////3+v///P3////////e6v//WZT/////////////iLL+7Yy1/u3///////////v8///3+v//+Pr///////////////////////////////////D1////////////////////////////////////////+vz/////////////i7T+7YCt/u3t9P//7fT///L3///x9v//8fb//+30///t9P//7fT//+3z///t8///7/X///P3///t8///7fP//+3z///t8///7fP//+3z///u9P//8vb//+3z///t8///fqz+7Qxk/u0Yb///F2z//xdr//8Wa///Fmr//xVq//8Vaf//FGn//xRo//8UaP//E2f//xJm//8SZv//Emb//xJl//8SZf7/EmX+/xJk/f8SZP3/EmT9/xJk/P8SZf//CV797QFc/u0CYv//AF7//wBe//8AXf//AFz//wBc//8AW///AFv//wBa//8AWf//AFn//wBY//8AWP//AFf//wBW//8AVv//AFX//wBV//8AVf7/AFT+/wBU/f8AVv//AFf97QVf/u0KaP//CGT//whk//8HY///B2L//wZi//8GYf//BWH//wVg//8EX///BF///wNe//8DXv//Al3//wJd//8AW///AFn//wFb//8AWv//AFr//wBZ/v8AW///AFn97QVg/u0Lav//Cmb//whl//8IZP//CGT//wdj//8GYv//BmL//wZh//8FYP//BF///wRg//8EX///BF///wJd//8IYf//DmT//wFb//8AW///AFr//wBa//8AXP//AFn+7QZh/u0NbP//C2f//wJi//8GZP//AFz//wNh//8IZP//AF7//wBe//8BX///B2L//wBb//8AXf//BF///wBW//8YbP//kbn//wBQ//8DXf//AFj//wBa//8BXv//AFr+7Qdi/u0MbP//DGn//5rB//+bwf//grH//5S8//+Wvf//g7H//3Km//+PuP//lb3//4q1//9xpf//IXL//3ip//+DsP//yNz//4Ct//+Yvf//nMD//y14//8BWv//AVv+7Qdk/u0Mbf//E27//8fd//9qo///yN3//7DN//+szP//xtz//6HE//+awP//qcn//9Di//+jxf//H3L//+ry//+00P//EmL//3ur//+jxP//1OT//0eK//8AWf//Alz+7Qhl/u0Ob///Em7//8Xb//+hxf//qMr//3Kn///S4///mMD//5G7//9spP//z+H//5i///+30v//sc7//5m///+cwf//p8f//2ug//+ox///1eX//yh2//8BXv//Al3+7Qll/u0Qcf//Em///7jT//+ixv//irf//xhx//81g///KHv//6bI//8acf//OIT//w9q//8hdf//Pof//whl//8Vbf//PYb//wpl//8xff//Jnf//wJf//8HZf//A17+7Qlm/u8TdP//EW///yJ5//8ugP//Dmz//wpp//8EZv//EG3//yN4//8KaP//A2T//wpo//8GZf//AmL//wlm//8HZf//AGD//whl//8BYP//AWD//whk//8JZ///BF7+7whm/uMVd///E3H//w1t//8MbP//EG7//xFv//8Rbv//D23//wpp//8PbP//D2z//w5r//8Oa///DWr//w1q//8Maf//DGj//wto//8LZ///Cmb//wpm//8Kav//BF/+4wRg/qcVfP//FXP//xRy//8Tcv//E3H//xJw//8ScP//EW///xFv//8Qbv//EG3//w9t//8PbP//Dmz//w5r//8Nav//DWr//wxp//8Maf//C2j//wto//8Lb///AV3+pgBP/i0Lav79GHv//xZ0//8Uc///FHP//xRy//8Tcv//E3H//xJw//8ScP//EW///xFv//8Qbv//EG3//w9t//8PbP//Dmz//w5r//8Nav//DWr//w5v//8GZP79AFT+LQAAAAAAVv5YDG3++Rd+//8Ye///F3n//xd4//8WeP//Fnf//xV2//8Vdv//FHX//xR1//8TdP//E3P//xJz//8Scv//EXH//xFx//8Qcf//DnT//wdn/vkAVv5YAAAAAAAAAAAAAAAAAE//MAZk/qMLaf7fC2n+7Qto/u0LaP7tCmj+7Qpn/u0KZ/7tCmf+7Qlm/u0JZv7tCWb+7Qll/u0JZf7tCGX+7Qhl/u0IZf7fA2L+owBV/zAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACgAAAAgAAAAQAAAAAEAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP4TAFD/eDB7/sZUkf7pXJX+7luU/u5blP7uW5T+7luU/u5blP7uW5T+7luU/u5blP7uW5T+7luU/u5blP7uW5T+7luU/u5blP7uW5T+7luU/u5clf7uVJH+6TB7/sYAUP94AAD+EwAAAAAAAAAAAAAAAAAAAAAAAAAAADX+SD2D/uO22P//+f//////////////////////////////////////////////////////////////////////////////////////////////////////////////+f///7bY//89g/7jADH+SAAAAAAAAAAAAAAAAAA2/kZalv7++/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////r///9Zlv7+ADL+RgAAAAAAAP4SOX/+6v3///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////3///85fv7qAADwEgBN/nm83f/////////////i7P//vdT//83f///v9P///////8vf/////////////7XO//+hwP//8fb//9Dg///u9P///////7XO//+80/////////H2//+nwP//4+3////////S4v//vdL//9fl/////////////7zd//8AS/55Lnj+y/3//////////////0CD//89gf//K3b//8LX//+yzf//AEL//9rn//+XvP//C1r//zV2///Z5v//Mnr//8TZ//+Zvf//HWb//xpm//+Zvf//Sor//ytq//8ze///qMb//x1s//8aYf//P4L//////////////f///y54/ctWkv7r////////////////L3j//7DM//87gP//krn//y13//9Phv//P4P//0GE//8xdf//PX7//4my//8wef//mr3//zl///9zpP//X5b//y94//8WaP//ss3//x1t//9AhP//O3///2ud//84fv//////////////////VpL+61yW/u////////////////8yev//qsj//4Ct//9uof//Xpf///////9Jif//kbj//zd9//81fP//hbD//wJY//8wef//osP//ydx//8sc///2Ob//4Ww//8aXf//aJ3//+Xu//9Hh///F2D//0eH//////////////////9clv7vW5T+7v///////////////yRy//+kxP//f6z//8nc/////////////////////////P3///v8////////PoL//yt1/////////P3///7///////////////b5//////////////////+Vu///LHb//////////////////1uU/u5blP7u////////////////uNH//+Xu//+zzv//4Ov////////////////////////////////////////k7f//mr3///n7/////////////////////////////////////////////+Dr//+91P//////////////////W5T+7l2V/u7///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////9dlf7uVZH+7u/1///v9f//7/X//+/1///v9P//7/T//+/0///v9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//1SQ/u4HYP7uF27//xZr//8Wa///FWv//xVq//8Vav//FGn//xRp//8UaP//E2j//xNo//8TZ///Emf//xJm//8SZv//EWb//xFl//8RZf//EWX//xFk//8RZP7/EWT+/xFk/v8RZP3/EWP9/xFj/f8RY/3/EWP8/xFj/P8RZf//Bl397gBc/u4BYv//AF7//wBe//8AXf//AF3//wBc//8AXP//AFz//wBb//8AW///AFr//wBa//8AWf//AFn//wBY//8AWP//AFf//wBX//8AVv//AFb//wBW//8AVf//AFX+/wBV/v8AVf7/AFX+/wBU/f8AVP3/AFT9/wBW//8AV/3uA17+7gln//8IZP//B2P//wdj//8HYv//BmL//wZh//8GYf//BWD//wVg//8EX///BF///wRf//8DXv//A17//wNd//8CXf//Alz//wJc//8BXP//AVv//wBb//8AWv//AFr//wBa//8AWf7/AFn+/wBZ/v8AWf3/AFv//wBZ/u4DXv7uCmj//wll//8IZP//CGT//whj//8HY///B2L//wdi//8GYv//BmH//wVh//8FYP//BWD//wVf//8EX///BF7//wNe//8DXv//Al3//wJd//8CXP//AVz//wFb//8BW///AFr//wBa//8AWv//AFr//wBZ/v8AW///AFn+7gNe/u4Lav//Cmb//wll//8JZf//CWX//whk//8IZP//CGP//wdj//8HYv//BmL//wZi//8GYf//BWH//wVg//8FYP//BF///wRf//8EXv//A17//wNe//8AWf//AFT//wJd//8BXP//AVv//wBb//8AWv//AFr//wBc//8AWf7uBF/+7gxr//8LZ///Cmf//wVj//8DYv//A2L//whl//8FYv//AF7//wNh//8EYf//A2D//wVh//8AXP//AF3//wJf//8BXv//Al7//wRf//8AXP//AFf//0yN//9tov//AFb//wBZ//8AV///AFn//wBa//8BW///AV3//wBZ/u4EX/7uDWz//wxo//8LaP//F2///yJ2//8gdP//AF7//w5p//84gv//FWz//xBp//8VbP//A2D//y58//8jdP//DWb//xJp//8NZv//BmH//xRq//8AUP//baL//7nS//8AS///FWr//y96//8NY///B2D//wJc//8CXv//AFv+7gRg/u4Obf//C2n//wZl///A2f//1OT//9Tk//+Su///tND//6bH///P4f//hLL//6rK//+Fsv//yNz//6nJ//+zz///pcb//2ig//8Tav//v9b//2ie///c6f//1ub//5a6///D2f//nMD//9zo//9Chv//AFX//wNg//8BW/7uBWD+7g9v//8Mav//CWf//9fn//9MkP//OYX//+/1///P4f//hbP//87g//+Xv///u9X//5C6//+71P//jrj//8re//+10f//a6L//wpk///X5v//7PP//1ST//8JXf//VJL//9Hh//92qP//6fH//0yN//8AVf//BGH//wFb/u4FYP7uEHD//w1r//8IaP//zuH//9Hj///Y5///kLv//16Z//+lx///6fH//5K7///A2P//Qor//57C//+91v//zuD//7XR//+mx///VJP//93q///O4f//grD//1KQ//9mnf//fav//6TF///8/f//Ror//wBX//8FYv//AVz+7gVh/u4Rcf//Dmz//wpq///X5v//Yp///4y5//+20v//V5f//7/Y//+yz///PYf//9Di//9Bif//rcz//7zW//9fnP//bKP//7vV///U5P//aaH//yd2///E2v//0eP//1WT//95q///u9T//6LE//8RZ///A1///wZk//8CXP7uBmH+7hJz//8Pbf//C2v//8Ha///P4v//0uP//2uk//8AXP//DWr//wBi//8WcP//3er//yF2//8AX///C2j//wBh//8EY///AGD//wlm//8AYP//AWD//wJh//8FYv//AF3//wBd//8IZP//AFz//wRg//8HY///B2X//wJd/u4GYv7vE3T//xJw//8Rb///HXb//yh8//8fd///BWf//xBt//8Na///DWv//xFt//8sfv//Em3//wtp//8Laf//DWr//wxp//8LaP//CWf//wtn//8LZ///CWb//whl//8KZv//CWX//wdj//8IZP//CGT//whk//8IZv//A13+7wZi/uoUdv//E3H//xJx//8Nbf//C2z//wxs//8Qb///EW7//xBu//8Qbv//D23//wdn//8Oa///D2z//w5r//8Oa///DWr//w1q//8Naf//DGn//wxo//8MaP//C2j//wtn//8KZ///Cmb//wlm//8JZf//CWX//wlo//8DXf7qA1/+yRR4//8Uc///E3L//xNx//8Scf//EnD//xJw//8ScP//EW///xFv//8Qbv//EG7//xBt//8Pbf//D2z//w9s//8Oa///Dmv//w1r//8Nav//DWr//wxp//8Maf//DGj//wto//8LZ///C2f//wpn//8KZv//CWv//wFc/skAV/53EHb//xZ1//8Uc///FHP//xNy//8Tcv//E3H//xNx//8ScP//EnD//xFv//8Rb///EW7//xBu//8Qbv//EG3//w9t//8PbP//Dmz//w5r//8Oa///DWv//w1q//8Nav//DGn//wxp//8MaP//C2j//wxo//8Ibf//AFn+dwBL/xEFYP7pFnr//xZ1//8VdP//FHP//xRz//8Ucv//FHL//xNx//8Tcf//EnH//xJw//8ScP//EW///xFv//8Rbv//EG7//xBt//8Pbf//D23//w9s//8PbP//Dmv//w5r//8Nav//DWr//wxp//8Naf//DG7//wJe/ukAS/8RAAAAAABS/0QIZ/79F3v//xh3//8Wdf//FXT//xV0//8Vc///FHP//xRy//8Tcv//E3H//xNx//8Scf//EnD//xJw//8Rb///EW///xBu//8Qbv//EG3//w9t//8PbP//D2z//w5s//8Oa///D2z//w5w//8EY/79AFb/RAAAAAAAAAAAAAAAAABS/kcFZP7iEXf//xd7//8Yev//F3n//xd5//8XeP//Fnj//xZ3//8Wd///FXb//xV2//8Udf//FHX//xN0//8TdP//E3P//xJz//8Scv//EnL//xFx//8Rcf//EHH//w9x//8LcP//A2H+4gBS/kcAAAAAAAAAAAAAAAAAAAAAAAAAAABG/hIAW/94A2H+xgdk/ucIZP7uCGP+7gdj/u4HY/7uB2P+7gdj/u4HY/7uB2L+7gdi/u4HYv7uBmL+7gZi/u4GYv7uBmL+7gZh/u4GYf7uBmH+7gZh/u4FYv7nAl/+xgBb/3gARv4SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAoAAAAMAAAAGAAAAABACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFT+JwBM/nwAVP6+CmD+4xRm/u4SZf7uEmX+7hJl/u4SZf7uEmX+7hJl/u4SZf7uEmX+7hJl/u4SZf7uEmX+7hJl/u4SZf7uEmX+7hJl/u4SZf7uEmX+7hJl/u4SZf7uEmX+7hJl/u4SZf7uEmX+7hJl/u4SZf7uEmX+7hRm/u4KYP7jAFT+vgBM/nwAVP4nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAxh/hUATf6aF2j++Wql//+x0f//2er//+v0///u9///7vf//+73///u9///7vf//+73///u9///7vf//+73///u9///7vf//+73///u9///7vf//+73///u9///7vf//+73///u9///7vf//+73///u9///7vf//+73///u9///7vf//+v0///Z6v//sdH//2ql//8XaP75AE7+mQxh/hUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFH+OABX/uBuqP//5/H////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////n8f//baf//wBX/uAAUfo4AAAAAAAAAAAAAAAAAAAAAAAAAAAAUf44BV3+9KfL/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////6fL//8FXP7zBFP+NwAAAAAAAAAAAAAAAAxZ/xQAVv7mqs7///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////+pzf//AFX+5gxZ8hQAAAAAAAAAAABK/p5sqf//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////a6j//wBK/p0AAAAAAFD+IxRn/v3u9f///////////////////////////////////////////////////////////////////////////////////////+3y///1+f/////////////9//////////////////////////L1////////////////////////9fj///v9////////////////////////////////////////////////////////7vX//xRm/v0AUP4jAEb+fmqn////////////////////////udL//yll//9Wkv//dab//0CE/////////////2+j//84fP//+/z////////M3v//MHP//wVZ//8OWv//uNH//+nx//8laP//s87////////W5f//OXr//wRU//9Jhv//6vH///////91pv//CVn//xpk//+nx////////8XZ//8ucv//L3j//zJ0//+LtP///////////////////////2mm//8AR/59AFH+wbXV////////////////////////WpT//wBD//+Otv//R4j//whf////////0+P//wBP//8APv//kLn///////8odP//AlT//2yg//9hk///1eT//9Li//8AQf//mb3///////8oc///CFj//0+O//8AS///YZn//6LD//8ARf//Rof//yZv//8BVv//ydz//xtr//8RX///Lnj//wBC//9imv///////////////////////7XV//8AUf7BC2D+5d7t////////////////////////U5D//whh////////TIv//xVn////////O4D//xhl//8+gP//Dlz//9fl//8IX///HGz//3Gj//8ka///iLL//+Tu//8ASP//q8n///////8AS///aqD///////83f///HGz//0yL//8BVf///////77W//8AR///dqb//wBP//+Uu////v7//wBO//9mnP///////////////////////97t//8KYP7lFGf+7+31////////////////////////VZH//whf////////QYT//xdp//+Zvf//ADz//5u////j7f//AEX//1eS//8+gv//A1b//22h//8ATf//TYz//1aS//8AUv//JWr//4Ku//83ff//AlX//0SG//8ASv//ZJv//6TE//8ARP//O3///x9q//8DV///zd///yNw//8IWf//IG///wBK//9qn////////////////////////+z1//8UZ/7vEmX+7u/3////////////////////////VZH//wdf///9/f//ibP//3Ci//+YvP//NXj///f6////////Xpj//2KZ///c6P//RIL//wpZ//9Dgv//0+L//z2B//8AUf//Imj//36s///h7P//QoD//w1a//9Vjv//7vT///////99q///El7//yVs//+vzP///////9Dg//8+ff//OH7//wNX//9nnf///////////////////////+/3//8SZf7uEmX+7u73////////////////////////UY7//wFb///6/P//tM///5a7//////////////////////////////////////////////f4/////////////9fl//8ASf//SIL//9Hh//////////////j5////////////////////////+vz/////////////////////////////+fv//wBW//9elv///////////////////////+73//8SZf7uEmX+7u73////////////////////////YZn//xdp////////UI7//xRn//////////////////////////////////////////////////////////////z9//9fmf//AEP//4Ku////////////////////////////////////////////////////////////////////////9fj//xFk//9zpf///////////////////////+73//8SZf7uEmX+7u73////////////////////////8vb//+nx////////8/f//+70////////////////////////////////////////////////////////////////////////4+v///b5/////////////////////////////////////////////////////////////////////////////+zy///2+f///////////////////////+73//8SZf7uEmX+7u73/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////+73//8SZf7uEmX+7vT7//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////T7//8SZf7uEWT+7t/t///v9f//7/X//+/1///v9f//7/X//+/1///v9f//7/X//+/0///v9P//7vT//+/0///v9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//+70///u9P//7vT//97t//8RZP7uAVz+7hVt//8WbP//Fmv//xZr//8Va///FWv//xVq//8Vav//FGr//xRp//8Uaf//FGn//xRp//8TaP//E2j//xNo//8TZ///E2f//xJn//8SZ///Emb//xJm//8SZv//EWX//xFl//8RZf//EWX//xFl//8RZP//EWX+/xFk/v8RZP7/EWT+/xFk/v8RZP7/EWT9/xFk/f8RY/3/EWP9/xFj/f8RY/3/EWP8/xFj/P8RY/z/EWL8/xBk//8BW/7uAFv+7gBg//8AXv//AF7//wBd//8AXf//AF3//wBd//8AXP//AFz//wBc//8AW///AFv//wBb//8AWv//AFr//wBa//8AWf//AFn//wBZ//8AWf//AFj//wBY//8AWP//AFf//wBX//8AV///AFb//wBW//8AVv//AFb//wBW//8AVf7/AFX+/wBV/v8AVf7/AFX+/wBV/v8AVf3/AFT9/wBU/f8AVP3/AFT9/wBU/P8AVPz/AFT8/wBW//8AWf7uAFv+7gdl//8HY///B2P//wdi//8GYv//BmL//wZh//8GYf//BWH//wVh//8FYP//BWD//wVg//8EX///BF///wRf//8EX///A17//wNe//8DXv//A13//wJd//8CXf//Alz//wJc//8CXP//AVv//wFb//8BW///AFv//wBa//8AWv//AFr//wBa//8AWv7/AFn+/wBZ/v8AWf7/AFn+/wBZ/v8AWf3/AFn9/wBZ/f8AWP3/AFj8/wBa//8AWf7uAVv+7ghm//8IZP//CGP//wdj//8HY///B2P//wdi//8GYv//BmL//wZh//8GYf//BmH//wVh//8FYP//BWD//wVf//8EX///BF///wRf//8DXv//A17//wNe//8DXv//A13//wJd//8CXP//Alz//wJc//8BXP//AVv//wFb//8BW///AFr//wBa//8AWv//AFr//wBa//8AWv7/AFr+/wBZ/v8AWf7/AFn+/wBZ/v8AWf3/AFj9/wBb//8AWf7uAVv+7ghm//8JZf//CGT//whk//8IZP//CGP//wdj//8HY///B2L//wdi//8GYv//BmH//wZh//8GYf//BWH//wVg//8FYP//BWD//wRg//8EX///BF///wRf//8EXv//A17//wNe//8DXf//Al3//wJd//8CXP//Alz//wFc//8BXP//AVv//wFb//8BW///AFr//wBa//8AWv//AFr//wBa//8AWv7/AFn+/wBZ/v8AWf7/AFn9/wBb//8AWf7uAVv+7gln//8JZv//CWX//wll//8IZP//CGT//whk//8IY///B2P//wdj//8HY///B2L//wdi//8GYv//BmL//wZh//8GYf//BWH//wVg//8FYP//BWD//wRf//8EX///BF///wRe//8DXv//A17//wNe//8DXf//Al3//wJd//8CXP//Alz//wFc//8BXP//AVv//wFb//8AW///AFr//wBa//8AWv//AFr//wBa//8AWv7/AFn+/wBb//8AWf7uAVv+7glo//8KZv//Cmb//wll//8JZf//CWX//wll//8IZP//CGT//whk//8IZP//CGP//wdj//8HY///B2L//wdi//8GYv//BmH//wZh//8FYf//BWH//wVg//8FYP//BWD//wRf//8EX///BF///wRe//8DXv//A17//wNe//8DXf//AVz//wBZ//8BXP//Alz//wFc//8BXP//AVv//wFb//8AW///AFr//wBa//8AWv//AFr//wBc//8AWf7uAVv+7gpp//8LZ///Cmf//wpm//8KZv//CWb//wll//8JZf//CWX//wll//8IZP//CGT//whk//8IY///B2P//wdj//8HY///B2L//wdi//8GYv//BmH//wZh//8GYf//BWD//wVg//8FYP//BV///wRf//8EX///BF///wNe//8DXf//CmP//xZq//8AWf//Al3//wJd//8CXP//Alz//wFc//8BW///AVv//wFb//8AW///AFr//wBc//8AWf7uAVv+7gtp//8LaP//C2f//wtn//8LZ///Cmf//wpm//8KZv//CWb//wll//8JZf//CWX//whk//8IZP//CGT//whk//8IY///B2P//wdj//8HY///BmL//wZi//8GYv//BmH//wZh//8FYf//BWD//wVg//8FYP//BGD//wRf//8BWP//LXf//9vo//9roP//AFP//wNd//8CXf//Al3//wJd//8CXP//Alz//wFc//8BW///AVv//wBd//8AWf7uAVv+7gtq//8Maf//DGj//wto//8MaP//AF///wBb//8AWv//AFr//wBb//8IZf//AWD//wBa//8AWv//AFv//wBY//8DYf//AFj//wBd//8CYP//AFf//wBY//8AWP//AFb//wBd//8AVv//AFn//wZi//8DX///AFP//wBb//8AW///AFT//87g//9/rf//AE3//wBb//8AUv//AFP//wBT//8AUP//AFj//wJd//8CXP//AVz//wFe//8AWf7uAVv+7gxr//8Nav//DGn//wxo//8GZP//Yp7//4i1//+Ru///kLr//2mi//8FYf//K3r//6nJ//+41P//X5r//3yt//8md///fK3//0eM//8Wa///nMH//73W//9knf//ear//zF9//92qf//UpL//wNY//8Va///g7H//zZ///8CWv//gK////////+av///E2b//w5k//+WvP//vNX//2ad//94qP//M3z//wFX//8CXf//Al3//wJf//8AWf7uAVv+7g1s//8Oav//DWr//wxp//8AYP//yd3////////p8f//7/b///////+Vvf//zeD//+Ds//+Ksf//7/X///////9Fi////////4+5//+kx///9vn//4au///f6////////1yZ///2+v//q8r//wBP//8mdv///////3Ck//+av////////7jP////////2Of//7HO///5+///hqz//9nn////////ZZz//wBR//8DXv//A17//wJf//8AWf7uAVv+7g1t//8Oa///Dmv//w1q//8AYv//x93//9Lj//8AWP//AFX//63M///6/P//8ff//8/h//8kbf//dan///////9Bif//7fT//4Wz//+20///6/P//y51//9UlP///////1aV///k7v//ncH//wBR//8jdf///////5m/////////hrP//wBI//87g///ZZn//8nd///x9v//MnX//0eK////////X5n//wBT//8EXv//BF7//wNg//8AWf7uAVv+7g5t//8PbP//Dmv//w1r//8AY///wtr//+Lt//9Mkf//UJH//9Pk//+/2P//OIH//7/X///u9v//6vL///7+//9Div//7vX//4u3//8dbf//sc7//+71///p8f///////1iW///l7v//ncL//wBK//8ecf///////6/N////////VpX//wBO//8AV///AE7//x5v//+ryf//7fX//+nx////////X5r//wBU//8EX///BF///wRh//8AWf7uAVv+7g5u//8Pbf//D2z//w5s//8BY///uNT///////////////////////87hv//Rov//5G7//89hP//o8b///////8+h///7/X//4u3//8we///k7z//z6H//+Itf///////1WV///d6v//5O7//yt0//92qf///////26k///x9v//vtb//yZs//+Yvv//zuH//0iL//+Ot///QIX//32s////////W5f//wBV//8FYP//BWD//wRh//8AWf7uAVv+7g9v//8Qbv//EG3//w5t//8CZP//xtz//9fn//8Nav//Ln////v8//+FtP//TZD////////+/////////6/N//8Sbf//+Pr//4i1//8zff//9/r/////////////x9z//xlv///c6f//7/X/////////////1OT//whh//9cmP///v7/////////////lLv//zR8///z9/////////7////S4v//F2v//wJd//8GYf//BmH//wVi//8AW/7uAVv+7hBv//8Rb///EG7//w9t//8CZf//x93//+ry//9amf//dqv///////+Kt///AFj//yh7//9XmP//RY3//wZl//8Rbf///f7//5e///8AVv//HXP//1OV//9Kj///Dmn//wVk//8wf///HXL//0OK//9Rk///FW3//wRh//8AXf//J3j//1OT//83gv//AF7//wBb//8Wbf//UJH//0mN//8OZ///AV3//wdj//8GYv//BmL//wVj//8AW/7uAVz+7hBw//8ScP//EW///xBu//8EZ///rM3///P3/////////v7//7bS//8ac///CWn//wZn//8AYv//AWP//wZm//8Ycf///f7//5e///8AXv//BmX//wBg//8AYP//CGb//wxp//8BYv//BGP//wBf//8AXf//BWP//wtn//8KZv//AWD//wBc//8AXv//CGT//wll//8CYf//AFr//wBb//8DYf//CGT//wdj//8HY///B2P//wZk//8AW/7uAVz+7hFx//8ScP//EnD//xFv//8Qbv//G3X//yB4//8geP//Hnb//wdo//8Jaf//EG7//w9t//8PbP//D2z//w1r//8Qbf//Oob//yd6//8LaP//DWr//w1q//8Nav//DWn//wxp//8Maf//DGj//wto//8LaP//C2j//wtn//8LZ///Cmf//wpm//8KZv//Cmb//wlm//8JZf//CWX//wll//8IZP//CGT//whk//8IZP//CGP//wdl//8AW/7uAVz+7hFy//8Tcf//EnH//xJw//8ScP//DW3//wtr//8La///C2v//w9t//8Rbv//EG7//xBu//8Pbf//D23//w9t//8ObP//A2X//who//8PbP//Dmv//w5r//8Nav//DWr//w1q//8Nav//DWn//wxp//8Maf//DGn//wxo//8LaP//C2f//wtn//8KZ///Cmf//wpm//8KZv//CWb//wlm//8JZf//CWX//wll//8IZP//CGT//wdl//8BW/7uAFv+4hFy//8Ucv//E3H//xNx//8Scf//EnD//xJw//8ScP//EnD//xFv//8Rb///EW///xBu//8Qbv//EG7//xBt//8Pbf//D23//w9t//8PbP//D2z//w5s//8Oa///Dmv//w5r//8Na///DWr//w1q//8Naf//DGn//wxp//8Maf//DGj//wto//8LaP//C2j//wtn//8KZ///Cmf//wpm//8KZv//CWb//wll//8JZf//CWX//wdm//8AWv7iAFj+vw5x//8VdP//FHL//xNy//8Tcv//E3H//xNx//8Scf//EnD//xJw//8RcP//EW///xFv//8Rb///EW7//xBu//8Qbv//EG7//xBt//8Pbf//D23//w9t//8PbP//D2z//w5s//8Oa///Dmv//w1r//8Nav//DWr//w1q//8Nav//DGn//wxp//8Maf//DGj//wto//8LaP//C2f//wtn//8KZ///Cmf//wpm//8KZv//Cmb//wdo//8AWf6+AFb+fAlt//8Wdf//FHP//xRz//8Ucv//FHL//xNy//8Tcf//E3H//xJx//8Scf//EnD//xJw//8ScP//EW///xFv//8Rb///EW7//xBu//8Qbv//EG3//xBt//8Pbf//D23//w9s//8PbP//Dmz//w5s//8Oa///Dmv//w5r//8Nav//DWr//w1q//8Naf//DGn//wxp//8MaP//C2j//wto//8LaP//C2f//wtn//8KZ///C2f//wRn//8AV/56AFT+IQJd/vwUdP//FnX//xVz//8Uc///FHP//xRy//8Ucv//FHL//xNy//8Tcf//E3H//xNx//8Scf//EnD//xJw//8RcP//EW///xFv//8Rbv//EW7//xBu//8Qbv//EG7//w9t//8Pbf//D23//w9s//8PbP//Dmz//w5r//8Oa///Dmv//w1q//8Nav//DWr//w1q//8Naf//DGn//wxp//8Maf//C2j//wto//8LaP//Cmj//wFc/vwAXP4hAAAAAABX/poJbv//GHf//xV0//8VdP//FXT//xVz//8Uc///FHP//xRz//8Ucv//E3L//xNy//8Tcf//E3H//xJx//8ScP//EnD//xJw//8Rb///EW///xFv//8Rb///EW7//xBu//8Qbv//EG3//w9t//8Pbf//D23//w9s//8PbP//Dmz//w5r//8Oa///Dmv//w1r//8Nav//DWr//w1q//8Maf//DGn//wxp//8Nav//BWn//wBX/poAAAAAAAAAAABU/hIAWv7jD3L//xh4//8Wdf//FXT//xV0//8VdP//FXP//xRz//8Uc///FHL//xRy//8Tcv//E3L//xNx//8Tcf//E3H//xJx//8ScP//EnD//xJw//8Rb///EW///xFv//8Rb///EG7//xBu//8Qbv//EG3//w9t//8Pbf//D23//w9s//8PbP//Dmv//w5r//8Oa///DWr//w1q//8Nav//DWr//w5r//8Iav//AFr+4wBU/hIAAAAAAAAAAAAAAAAAWv8zAF3+8g9y//8ZeP//F3b//xZ1//8Wdf//FXT//xV0//8VdP//FXP//xRz//8Uc///FHL//xRy//8Tcv//E3L//xNx//8Tcf//EnH//xJw//8ScP//EnD//xJw//8Rb///EW///xFv//8Rbv//EG7//xBu//8Qbf//EG3//w9t//8Pbf//D2z//w9s//8PbP//Dmv//w5r//8Oa///D2z//wlr//8AXf7yAFr/MwAAAAAAAAAAAAAAAAAAAAAAAAAAAFj+NwBc/t8Kbv//FXb//xl4//8YeP//F3b//xd2//8Wdf//FnX//xZ1//8WdP//FXT//xV0//8Vc///FXP//xRz//8Uc///FHL//xNy//8Tcv//E3H//xNx//8Scf//EnD//xJw//8ScP//Em///xFv//8Rb///EW///xBu//8Qbv//EG7//xBt//8Qbf//EG7//xBu//8NbP//Bmr//wBc/t8AWf42AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABZ/xQAWv6YAl/++Qpu//8Qc///E3X//xV2//8Vdv//FXb//xR1//8Udf//FHX//xR1//8TdP//E3T//xN0//8Tc///E3P//xJz//8Sc///EnL//xJy//8Rcv//EXH//xFx//8Rcf//EXH//xBw//8QcP//EHD//xBv//8Pb///D2///w9u//8Obv//C23//wZq//8BXv75AFv+lwBZ/xQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFf+JgBZ/n0AWv69AVz+4AJc/u4CXP7uAlz+7gFc/u4CXP7uAVz+7gFc/u4BXP7uAVz+7gFc/u4BXP7uAVz+7gFc/u4BXP7uAVz+7gFc/u4BXP7uAVz+7gFc/u4BXP7uAVz+7gFc/u4BXP7uAVz+7gFc/u4BW/7uAVz+7gFc/u4BXP7gAFr+vQBb/n0AV/4mAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKAAAAEAAAACAAAAAAQAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACF0/i4AXP53AFP+tQBQ/toAUv7tAE/+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4ATv7uAE7+7gBO/u4AT/7uAFL+7QBQ/toAU/61AFz+dyFx/i0AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGWv+RQBV/rgAVP//HnP//1KU//9+r///nMH//6nK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qsr//6rK//+qyv//qcr//5zB//9+sP//UZT//x1z//8AVP//AFX+uBZs/0QAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABVmf8PAVr/oABX//9Ah///rMn///T3///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////z9///rMn//0CH//8AV///AVr/oFWZ/w8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAtdf4nAFX+1hlu//+px///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////qcf//xlu//8AVf7WJ3X+JwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAsef8oAFP+5zR////i7P/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////h7P//NH///wBT/uYscvgoAAAAAAAAAAAAAAAAAAAAAAAAAABEmf8PAFT+3TN////y9/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////L3//8zf///AFT+3VWZ/w8AAAAAAAAAAAAAAAAAAAAABlj+pRZu///m7///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////5u///xVt//8GWP6kAAAAAAAAAAAAAAAAF2n+QQBX//+ty/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////+ty///AFf//xdp+0EAAAAAAAAAAABS/r89iP///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////z2I//8AU/6+AAAAACNw/isAVP//sc7//////////////////////////////v7//6TE//91nf//tM7//9Pj//96n///0OD//////////////v///32p//+mxv///////////////////////5y+//9ZkP//UYz//2yc///U4////////8XZ//91m///0eH//////////////////63K//9hlP//Zpj//77W///////////////////H2///bZz//16S//+kxP//////////////////5O///4iu//+Uuv//ss3//32k///c6P////////////////////////////+xzv//AFP//yRz/ioEWv55GnP///f6/////////////////////////////67L//8ASP//ADr//0GE//90pf//ADH//3Ol/////////////5e8//8AQP//AFX//9rn/////////////2Ka//8ARf//AEv//wBR//8AOv//aZ7///////9hmf//ADD//3en/////////////3Gl//8ASP//AD///wBA//8AT///ncD///////+mxv//AFL//wBA//8AQP//AEf//2mf////////2eb//xpn//8AQf//AEP//wBT//8APv//ibP/////////////////////////////9vn//xlz//8EWv55AE/+tlSX//////////////////////////////////98q///AEX//y5z///B1///c6T//wA///95qP///////+3z//8TZf//AE7//wBJ//9Njf///////8/g//8AUP//Bln//4ex//+syf//hKz//97p////////aJ3//wA///97qf///////8fb//8ATv//BVn//3Kk//9Wkv//AE7//xJm///b6P//F2n//wBN//9Yk///cKP//wZa//8ATf//z+D//12W//8ARf//LHf//1yW//8DW///AEz//4y0//////////////////////////////////9Ul///AE/+tgBO/tyFtP//////////////////////////////////eqn//wA///9vo////////2ue//8AP///eqn///////9roP//AEP//zqA//8ca///AEv//8ze//+0z///AEr//wdg//8ye///JXL//xxj//9km////////3Kk//8APf//hLD///////+Vuv//AED//0WH/////////////xRn//8AVv//j7f//wBX//8QZP////////////9GiP//AEP//4y0//8xev//AEr//8/f////////QoX//wBC//+Ntf//////////////////////////////////hLP//wBP/tsAUv7un8P//////////////////////////////////3uq//8AQP//Z53///////9sn///AD///4ey///e6v//AlT//wBS///g6///kLf//wBB//85gP//utL//wBO//8KXf//ttD//6HC//8ASv//E2b//9vo//9Oiv//AEf//1aQ//+50v//pcT//wBJ//8XZ///tM7//5m9//8FV///BFz//7/V//8HXv//BFX//5S6//+1z///Gmn//wBH//+0zv//SYn//wBH//9blf//mr7//xNl//8ASf//jbX//////////////////////////////////5/D//8AUv3tAE/+7qnK//////////////////////////////////97qv//AED//2ed////////Y5n//wA0//+Crv//WZP//wA4//9Ukv////////H2//8TZf//AD3//5a7//9Njf//AEP//wBZ//8FXf//AEP//26h//9UkP//AEX//wBd//8AUP//AED//6nH//9Jiv//AEP//wBL//8ASf//AET//2ed////////baH//wBE//8ASf//AEv//wBD//8ye////v7//7vT//8AUv//AET//wBD//8AVP//AE7//421//////////////////////////////////+pyv//AE7+7QBO/u6qyv//////////////////////////////////e6r//wBA//9nnf///////7DM//9Ugv//xdr//6TE//8wbv//1+X/////////////mL3//zhx///U4///9fn//2ud//8jbP//Hmn//2SY///2+f//ocL//xtk//8AUv//KnT//1WM///d6f//9fj//2qc//8jbP//KnD//4Ou///9/v////////7///+Hsf//LHH//yJs//9lmP//6/L/////////////uNL//0qE//9clf//O4D//wBG//+Ntf//////////////////////////////////qsr//wBN/u0ATv7uqsr//////////////////////////////////3uq//8AQP//Z53////////s8v//tcz//+70/////////////////////////////////////////////////////////f7///v8//////////////////9tof//AED//1KM///Q4f///////////////////P3////////////////////////////////////////7/P///////////////////////////////////////1+X//8AQP//jbX//////////////////////////////////6rK//8ATf7tAE7+7qrK//////////////////////////////////9zpP//ADT//16X////////ZJv//wAo//9zpP//////////////////////////////////////////////////////////////////////////////////s87//wBM//8AQ///AFj//+70//////////////////////////////////////////////////////////////////////////////////////////////////9NjP//ADX//4ax//////////////////////////////////+qyv//AE3+7QBO/u6qyv//////////////////////////////////tM7//z1x//+ox////////6vJ//9HeP//tc////////////////////////////////////////////////////////////////////////////////////////+fwv//QXv//1iT///4+v//////////////////////////////////////////////////////////////////////////////////////////////////nb///0h5///F2f//////////////////////////////////qsr//wBN/u0ATv7uqsr//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////6rK//8ATf7tAE7+7qrK//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////+qyv//AE3+7QBO/u6qyv//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////qsr//wBN/u0ATv7urs3//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////6/N//8ATf7tAE/+7p7D///t9P//7fT//+30///t9P//7fT//+30///t9P//7fT//+30///t9P//7fT//+30///t9P//7fT//+30///t9P//7fT//+30///t9P//7fT//+30///t9P//7fT//+30///t9P//7fP//+3z///t8///7fP//+3z///t8///7fP//+3z///t8///7fP//+3z///t8///7fP//+3z///t8///7fP//+3z///t8///7fP//+3z///t8///7fP//+3z///t8///7fP//+3z///t8///7fP//+3z///t8///7fP//+3z///t8///7fP//+3z//+ewv//AE7+7QBY/u4PaP//Fmz//xZr//8Wa///Fmv//xZr//8Vav//FWr//xVq//8Vav//FWr//xRq//8Uaf//FGn//xRp//8Uaf//FGj//xRo//8TaP//E2j//xNo//8TZ///E2f//xJn//8SZ///Emf//xJm//8SZv//Emb//xJm//8RZv//EWX//xFl//8RZf//EWX//xFl//8RZP//EWX//xFk/v8RZP7/EWT+/xFk/v8RZP7/EWT+/xFk/v8RZP7/EWT9/xFj/f8RZP3/EWP9/xFj/f8RY/3/EWP9/xFj/f8RY/z/EWP8/xFj/P8RY/z/EWL8/xFi/P8RYvv/C2L//wBZ/u0AWf7uAF///wBf//8AXf//AF3//wBd//8AXf//AF3//wBc//8AXP//AFz//wBc//8AXP//AFv//wBb//8AW///AFv//wBa//8AWv//AFr//wBa//8AWf//AFn//wBZ//8AWf//AFn//wBY//8AWP//AFj//wBY//8AV///AFf//wBX//8AV///AFb//wBW//8AVv//AFb//wBW//8AVv//AFX//wBV//8AVf//AFX+/wBV/v8AVf7/AFX+/wBV/v8AVf3/AFX9/wBU/f8AVP3/AFT9/wBU/f8AVP3/AFT8/wBU/P8AVPz/AFP8/wBT/P8AU/z/AFP8/wBY//8AWv7tAFn+7gVi//8IY///B2L//wdi//8GYv//BmL//wZi//8GYf//BmH//wZh//8FYP//BWD//wVg//8FYP//BWD//wRg//8EX///BF///wRf//8EX///BF7//wNe//8DXv//A17//wNd//8DXf//Al3//wJd//8CXf//Alz//wJc//8CXP//AVz//wFb//8BW///AVv//wFb//8AW///AFr//wBa//8AWv//AFr//wBa//8AWf7/AFr+/wBa/v8AWf7/AFn+/wBZ/v8AWf7/AFn9/wBZ/f8AWf3/AFn9/wBY/f8AWP3/AFj9/wBY/f8AWPz/AFj8/wBY/P8AW///AFr+7QBY/u4FY///CGT//wdj//8HY///B2P//wdi//8HYv//BmL//wZi//8GYf//BmH//wVh//8GYf//BWH//wVg//8FYP//BWD//wVg//8EX///BF///wRf//8EX///A17//wNe//8DXv//A17//wNe//8DXf//A13//wJd//8CXf//Al3//wJc//8CXP//Alz//wFc//8BXP//AVv//wFb//8AW///AFv//wBa//8AWv//AFr//wBa//8AWv//AFn+/wBZ/v8AWv7/AFn+/wBZ/v8AWf7/AFn+/wBZ/v8AWf3/AFn9/wBZ/f8AWf3/AFj9/wBY/f8AWPz/AFv//wBa/u0AWP7uBWP//wlk//8IZP//B2P//whj//8HY///B2P//wdi//8HYv//B2L//wZi//8GYf//BmH//wZh//8FYf//BWH//wVg//8FYP//BWD//wVg//8FX///BF///wRf//8EX///BF///wRe//8DXv//A17//wNe//8DXv//A13//wNd//8CXf//Al3//wJc//8CXP//Alz//wFc//8BXP//AVv//wFb//8BW///AVv//wBa//8AWv//AFr//wBa//8AWv//AFr//wBa/v8AWf7/AFn+/wBZ/v8AWf7/AFn+/wBZ/f8AWf7/AFn+/wBZ/f8AWP3/AFj9/wBb//8AWv7tAFj+7gZj//8JZf//CGT//whk//8IZP//CGP//whj//8HY///B2P//wdj//8HYv//B2L//wZi//8GYv//BmH//wZh//8GYf//BWH//wVg//8FYP//BWD//wVg//8FYP//BGD//wRf//8EX///BF///wRf//8EXv//BF7//wNe//8DXv//A13//wNd//8CXf//Al3//wJd//8CXP//Alz//wJc//8BXP//AVv//wFb//8BW///AVv//wBb//8AWv//AFr//wBa//8AWv//AFr//wBa//8AWv//AFr+/wBZ/v8AWf7/AFn+/wBZ/v8AWf7/AFn9/wBZ/f8AW///AFr+7QBY/u4GZP//Cmb//wll//8JZP//CGT//whk//8IZP//CGT//whk//8HY///B2P//wdj//8HY///B2L//wZi//8GYv//BmL//wZh//8GYf//BmH//wVh//8FYf//BWD//wVg//8FYP//BWD//wVg//8EX///BF///wRf//8EXv//A17//wNe//8DXv//A13//wNe//8DXf//Al3//wJd//8CXP//Alz//wJc//8BXP//AVz//wFc//8BW///AVv//wFb//8AW///AFr//wBa//8AWv//AFr//wBa//8AWf7/AFn+/wBa/v8AWf7/AFn+/wBZ/v8AWf3/AFz//wBa/u0AWP7uBmT//wpm//8JZf//CWX//wll//8JZf//CGT//whk//8IZP//CGT//whk//8HY///B2P//wdj//8HY///B2P//wdi//8HYv//BmL//wZh//8GYf//BmH//wZh//8FYf//BWD//wVg//8FYP//BWD//wVf//8EX///BF///wRf//8EX///BF7//wNe//8DXv//A17//wNe//8DXf//A13//wJd//8CXf//Alz//wJc//8CXP//AVz//wFc//8BW///AVv//wFb//8BW///AFr//wBa//8AWv//AFr//wBa//8AWv//AFr//wBZ/v8AWf7/AFn+/wBc//8AWv7tAFj+7gdl//8LZ///Cmb//wlm//8KZf//CWX//wll//8JZf//CWX//whk//8IZP//CGT//whk//8IY///CGP//wdj//8HY///B2P//wdi//8HYv//B2L//wZi//8GYf//BmH//wZh//8FYf//BWH//wVg//8FYP//BWD//wVg//8FX///BF///wRf//8EX///BF///wRe//8DXv//A17//wNe//8DXf//A13//wNd//8CXf//Al3//wJc//8CXP//Alz//wJc//8BW///AVv//wFb//8BW///AFv//wBa//8AWv//AFr//wBa//8AWv//AFr//wBZ/v8AXP//AFr+7QBY/u4HZf//C2j//wpm//8KZv//Cmb//wpm//8KZv//CWb//wll//8JZf//CWX//wll//8IZP//CGT//whk//8IZP//CGT//wdj//8HY///B2P//wdj//8HYv//B2L//wZi//8GYv//BmL//wZh//8GYf//BWH//wZh//8FYP//BWD//wVg//8FYP//BF///wRf//8EX///BF///wRe//8DXv//A17//wNe//8DXv//Al3//wBS//8AU///AV3//wJd//8CXP//Alz//wFc//8BXP//AVz//wFb//8BW///AVv//wFb//8AWv//AFr//wBa//8AWv//AFz//wBa/u0AWP7uB2X//wxp//8LZ///C2f//wpn//8KZ///Cmb//wpm//8KZv//CWb//wlm//8JZf//CWX//wll//8IZP//CWT//whk//8IZP//CGT//whj//8HY///B2P//wdj//8HY///B2L//wdi//8GYv//BmL//wZh//8GYf//BmH//wVh//8FYf//BWD//wVg//8FYP//BGD//wVf//8EX///BF///wRf//8EX///Al3//wlh//9dl///Roj//wBZ//8CXf//Al3//wJd//8CXP//Alz//wJc//8BXP//AVz//wFb//8BW///AVv//wFb//8AW///AFr//wBc//8AWv7tAFj+7ghm//8Maf//C2j//wtn//8LZ///C2f//wpn//8KZ///Cmb//wpm//8KZv//CWb//wll//8JZf//CWX//wll//8JZf//CWT//whk//8IZP//CGT//whk//8IY///B2P//wdj//8HY///B2L//wdi//8GYv//BmL//wZh//8GYf//BmH//wZh//8GYf//BWD//wVg//8FYP//BWD//wRg//8EX///BF///wFc//8JYv//y97///////9TkP//AFP//wNd//8DXf//Al3//wJd//8CXf//Alz//wJc//8CXP//AVz//wFb//8BW///AVv//wFb//8AXf//AFr+7QBY/u4IZv//DWr//wxo//8LaP//C2j//wto//8LaP//B2X//wRj//8EY///BGP//wRi//8FY///CWb//wpm//8JZv//AmH//wBc//8AXv//B2P//wNh//8DYP//CGT//wJg//8BYP//B2P//wdj//8AXf//AFr//wBc//8FYf//AF7//wJf//8FYf//AF3//wFe//8GYf//BWH//wRg//8AXP//AFz//wVg//8FYP//AFX//0qM///+/v//a6H//wBR//8DXv//Al3//wBW//8AVP//AFn//wFc//8AWf//AFv//wJd//8CXP//AVz//wFc//8BXP//AV3//wBa/u0AWP7uCGf//w1q//8Maf//DGn//wxp//8MaP//C2f//xZv//8ccv//HHL//xxy//8ccv//Fm7//wBe//8GY///AF///x5z//9Gi///NYH//wJg//8Ta///GW///wll//8Ybv//Gm///wll//8AW///JXb//0WK//8sev//AFz//xZs//8Tav//CmT//xht//8Uav//BmH//wZh//8IYv//F2z//xVq//8FYf//AFb//wda//+60///5e///yBv//8AUv//AVv//wBZ//8xe///QYX//xhr//8AWP//FWn//wtj//8CXP//Al3//wJd//8CXP//Alz//wFe//8AWv7tAFj+7gln//8Oa///DWr//w1p//8Maf//DGn//wFf//+Xv///7/X///f6///8/v///P3//+30//+ixf//CWL//0mN///s8/////////////+81f//1OT//87h//8Sa///1uX//+zz//8Rav//Y53///f6/////////////63L///k7v//ocT//zB9///v9f//t9H//wBc//8AW///J3b//+/1///Q4f//AFj//0CE///Y5v/////////////r8v//cKP//wBT//+dwP/////////////7/f//psb//+/1//9ypf//AFH//wNd//8DXf//Al3//wJd//8BXv//AFr+7QBY/u4JZ///Dmz//w1q//8Nav//DWr//wxp//8AXv//psj////////m7///0eL//9Lj///9/v///////4+6///D2v///////3Wp//9clv//5e/////////a6P//E2z//+ry///9/v//LXz//+71///5+///Xpr//2mf///3+v///////6vK//81gP///////8jd//8AXP//AFv//yp5////////2uj//yFx///w9v///////7bR//+ewP////////////+Su////////9Pj//9Oh///irX/////////////fKv//wBR//8DXv//A17//wNd//8DXv//Al///wBZ/u0AWP7uCWj//w9s//8Oa///DWv//w1q//8Nav//AF///6LG////////Yp7//wBa//8AXf//S5D////////c6f//3+v///////9Kjv//AE3//y19////////2Of//xNs///k7v//9vn//zOA///3+v//8fb//yt6//8AR///UpP///////+oyP//NH/////////E2v//AF3//wBc//8qef///////8nd//97rP///////7jS//8AVP//AE7//2if//+Isv//grD////////B2P//Cl7//wBC//+VvP///////3mq//8AUv//BF///wRe//8DXv//A17//wJf//8AWf7tAFj+7gpo//8Qbf//Dmz//w5r//8Oa///DWv//wBg//+ixv///////1yb//8AVP//AFj//zWC////////z+H//2+l/////////////+Xv//+81f///f7//9fm//8Ubf//5O7///v9//8Vbf//irX/////////////2+f//8DY////////qMj//zSA////////wtn//wBd//8AXf//J3j////////L3v//pMX///////91qP//AFP//wdj//8AVP//AEv//wNd///I3P/////////////M3P//0OH///////96qv//AFP//wRf//8EX///BF///wRf//8CX///AFn+7QBY/u4Kaf//EG7//w9s//8ObP//Dmz//w5r//8AYP//osb////////T5P//ttH//7bS///m7///9fn//22l//8AUv//Pof//4m2///A2P//5O7////////Y5///FW7//+Xv///8/f//IHX//wBV//9Nj///kbr//8bb///p8f///////6rK//81gf///////9Lj//8AW///AFP//zF+////////yNz//5W9////////i7b//wBO//8AV///InT//y98//8FX///AFv//2Kb//+ewf//0uH///L3////////fKz//wBT//8FYP//BF///wRf//8EX///A2D//wBZ/u0AWP7uCmn//xFu//8Pbf//D2z//w9s//8ObP//AGH//6LG/////////////////////////////9jn//8EY///T5P//77X//90qf//FWj//2ag////////1uX//w9r///m7////P3//xlw//9moP//vdb//1qZ//8WZf//hLL///////+myP//Mn//////////////a6P//yhw//+pyf///////7PP//9BiP///////+nx//9EiP//MHn//9Tk////////bKP//4Wx//+30f//Mn3//xto//+30f///////3Km//8AVP//BWH//wVg//8FYP//BWD//wNg//8AWf7tAFj+7gtq//8Rb///EG3//xBt//8Pbf//D2z//wBi//+jx////////3yv//8jdf//LH3//8DZ////////WJn//zqD/////////////////////////////3er//8DY///6PH///z9//8Ubv//YJv/////////////////////////////So3//zmE//////////////////////////////////9bmP//AFP//6HE////////////////////////3er//xtq//+Zv////////////////////////+70//8kc///AVz//wZh//8GYf//BWH//wZh//8DYP//AFn+7QBY/u4Lav//Em///xBu//8Qbv//EG3//w9t//8AYv//o8f///////9enf//AFb//wBa//+lyP///////3is//8AVv//OIX//5rB//+/1///qsv//2Cd//8CYv//Em3//+jx///8/f//JHj//wBb//9Jjv//osX//7/X//+hxf//TpH//wBc//8oef//ibb//1eW//9xpv//udP//7LP//9emv//AV///wZi//8DYP//Y53//67M//+30v//grD//xlu//8AW///BF///2ae//+uzP//u9T//4+5//8sef//AFv//wZj//8GYv//BmL//wZh//8GYv//BGH//wBZ/u0AWP7uC2r//xJw//8Rb///EG7//xBu//8Qbv//AGP//6fJ////////5vD//9Di///a6P////////////8zgv//BWb//wNl//8AYP//AWP//wBh//8AYP//B2f//xVv///p8v///v7//yR4//8EZf//AGD//wBe//8AYP//AF3//wBf//8Maf//B2X//wBb//8AXv//AFz//wBe//8AXf//AFz//wlm//8KZ///B2T//wBb//8AW///AFz//wBZ//8CYP//CWX//wZj//8AWf//AFn//wBb//8AV///AFz//whj//8HY///B2L//wdi//8GYv//B2L//wRh//8AWf7tAFj+7gxr//8Tcf//EW///xFv//8Rb///EG7//wFl//+YwP//7vX///X5///7/f//+fv//9Tl//9Zmv//AmT//w9s//8PbP//D2z//w1r//8Oa///Dmv//wlo//8VcP//8Pb///////8mef//BWX//w1q//8Maf//C2n//wxp//8Maf//DGn//wxo//8LaP//C2j//wtn//8KZ///Cmf//wtn//8KZ///Cmf//wpm//8KZv//CWX//wll//8JZf//CWX//wll//8JZf//CWT//whk//8HZP//CGT//whk//8IY///CGP//wdj//8HY///B2L//wdj//8EYv//AFn+7QBY/u4Ma///E3L//xJw//8ScP//EW///xFv//8Qbv//GnT//yB4//8fd///H3f//x93//8Pbf//AWX//xBt//8Pbf//D23//w9s//8PbP//D2z//w5s//8Na///EG3//0GL//9Gjf//E27//wtp//8Nav//DWr//w1q//8Naf//DGn//wxp//8Maf//DGn//wxo//8LaP//C2j//wto//8LaP//C2f//wtn//8KZ///Cmf//wpm//8KZv//Cmb//wlm//8JZf//CWX//wll//8JZf//CWX//wlk//8IZP//CGT//whk//8IY///CGP//wdj//8IZP//BWL//wBZ/u0AWP7vDGv//xRy//8ScP//EnD//xJw//8ScP//EnD//w1t//8La///C2v//wtr//8Ka///Dmz//xBu//8Qbv//EG7//xBt//8Qbf//D23//w9t//8PbP//D2z//w5s//8CZP//AWP//w1q//8Oa///Dmv//w5r//8Nav//DWr//w1q//8Nav//DWn//wxp//8Maf//DGn//wxp//8MaP//DGj//wto//8LaP//C2j//wtn//8LZ///Cmf//wpm//8KZv//Cmb//wpm//8KZv//CWb//wll//8JZf//CWX//wll//8JZP//CGT//whk//8IZP//CGT//wVj//8AWf7tAFn+6gxr//8Uc///E3H//xJx//8Scf//EnD//xJw//8ScP//EnD//xFw//8Rb///EW///xFv//8Rb///EG7//xBu//8Qbv//EG7//xBt//8Pbf//EG3//w9t//8PbP//D2z//w9s//8ObP//Dmz//w5r//8Oa///Dmv//w5r//8Nav//DWr//w1q//8Nav//DWn//wxp//8Maf//DGn//wxp//8Maf//DGj//wxo//8LaP//C2j//wto//8LZ///Cmf//wpn//8KZ///Cmb//wpm//8KZv//CWb//wll//8JZf//CWX//wll//8JZP//CGT//wll//8FY///AFn+6QBY/tcKav//FXT//xNy//8Tcf//E3H//xNx//8Scf//EnH//xJw//8ScP//EnD//xJw//8Rb///EW///xFv//8Rb///EW7//xBu//8Qbv//EG7//xBu//8Qbf//D23//w9t//8Pbf//D2z//w9s//8PbP//Dmz//w5r//8Oa///Dmv//w5r//8Oa///DWr//w1q//8Nav//DWr//w1q//8Maf//DGn//wxp//8Maf//DGj//wxo//8LaP//C2j//wto//8LZ///C2f//wpn//8KZ///Cmb//wpm//8KZv//CWb//wlm//8JZf//CWX//wll//8JZv//BGP//wBZ/tYAWP6yB2j//xV0//8Ucv//E3L//xNy//8Tcf//E3H//xNx//8Tcf//EnH//xJw//8ScP//EnD//xJw//8Rb///EW///xFv//8Rb///EW///xFu//8Qbv//EG7//xBu//8Qbf//EG3//xBt//8Pbf//D23//w9s//8PbP//D2z//w5s//8Oa///Dmv//w5r//8Oa///DWv//w1q//8Nav//DWr//w1q//8Naf//DGn//wxp//8Maf//DGn//wxo//8MaP//C2j//wto//8LZ///C2f//wtn//8KZ///Cmf//wpm//8KZv//Cmb//wpm//8JZv//Cmb//wNk//8AWP6yAFn+dQJl//8Ucv//FXP//xRz//8Ucv//FHL//xNy//8Tcv//E3L//xNx//8Tcf//EnH//xJx//8ScP//EnD//xJw//8ScP//EXD//xFv//8Rb///EW///xFv//8Rbv//EG7//xBu//8Qbv//EG3//xBt//8Pbf//D23//w9t//8PbP//D2z//w5s//8ObP//Dmz//w5r//8Oa///Dmv//w1r//8Nav//DWr//w1q//8Nav//DWr//wxp//8Maf//DGn//wxp//8MaP//C2j//wto//8LaP//C2j//wtn//8LZ///Cmf//wpn//8KZv//Cmb//wpl//8BY///AFn+dQBf/ygAWv7+Dm3//xZ1//8Uc///FHP//xRz//8Uc///FHL//xRy//8Tcv//E3L//xNx//8Tcf//E3H//xNx//8Scf//EnD//xJw//8ScP//EnD//xFv//8Rb///EW///xFv//8Rbv//EW7//xBu//8Qbv//EG7//xBt//8Qbf//D23//w9t//8Pbf//D2z//w5s//8PbP//Dmz//w5r//8Oa///Dmv//w5r//8Nav//DWr//w1q//8Nav//DWr//wxp//8Maf//DGn//wxp//8Maf//DGj//wto//8LaP//C2j//wtn//8LZ///Cmf//wto//8HZP//AFv+/gBb/icAAAAAAFj+uwVn//8Wdv//FXT//xVz//8Vc///FHP//xRz//8Uc///FHL//xRy//8Ucv//E3L//xNy//8Tcf//E3H//xNx//8Tcf//EnD//xJw//8ScP//EnD//xJv//8RcP//EW///xFv//8Rb///EW///xBu//8Qbv//EG7//xBu//8Qbf//EG3//w9t//8Pbf//D2z//w9s//8PbP//Dmz//w5r//8Oa///Dmv//w5r//8Na///DWr//w1q//8Nav//DWr//w1q//8Maf//DGn//wxp//8Maf//DGj//wxo//8LaP//C2j//wto//8MaP//A2T//wBY/rsAAAAAAAAAAARa/j4AXv//D23//xh3//8VdP//FXT//xV0//8Vc///FXP//xRz//8Uc///FHP//xRz//8Ucv//FHL//xNy//8Tcf//E3H//xNx//8Scf//E3H//xJw//8ScP//EnD//xJw//8ScP//EW///xFv//8Rb///EW///xFu//8Qbv//EG7//xBu//8Qbv//EG3//w9t//8Pbf//D23//w9s//8PbP//D2z//w5s//8Oa///Dmv//w5r//8Oa///Dmv//w1q//8Nav//DWr//w1q//8Naf//DWn//wxp//8Maf//DGn//wxo//8Nav//CGT//wBe//8AW/49AAAAAAAAAAAAAAAAAFn/oAJk//8Ucv//F3f//xZ1//8VdP//FXT//xV0//8VdP//FXP//xRz//8Uc///FHP//xRz//8Ucv//FHL//xRy//8Tcv//E3H//xNx//8Tcf//EnH//xJx//8ScP//EnD//xJw//8ScP//Em///xFv//8Rb///EW///xFv//8Rbv//EG7//xBu//8Qbv//EG7//w9t//8Qbf//D23//w9t//8PbP//D2z//w5s//8ObP//Dmv//w5r//8Oa///Dmv//w5r//8Nav//DWr//w1q//8Nav//DGn//wxp//8Nav//C2f//wFk//8AWf+gAAAAAAAAAAAAAAAAAAAAAABi/g0AWf7YBGb//xZ1//8Yd///FnX//xZ1//8VdP//FXT//xV0//8VdP//FXT//xV0//8Vc///FHP//xRz//8Ucv//FHL//xRy//8Tcv//E3L//xNx//8Tcf//E3H//xJx//8ScP//EnD//xJw//8ScP//EnD//xFv//8Rb///EW///xFv//8Rbv//EG7//xBu//8Qbv//EG7//xBu//8Qbf//D23//w9t//8PbP//D2z//w9s//8ObP//Dmz//w5s//8Oa///Dmv//w5r//8Nav//DWr//w1q//8Oa///DGn//wJj//8AWv7YAGL+DQAAAAAAAAAAAAAAAAAAAAAAAAAAAF7+IwBb/uQFZv//FXP//xh4//8Wdv//FnX//xZ1//8Wdf//FXT//xV0//8VdP//FXT//xVz//8Vc///FHP//xRz//8Uc///FHP//xRy//8Tcv//E3L//xNy//8Tcf//E3H//xNx//8Scf//EnD//xJw//8ScP//EnD//xJw//8Rb///EW///xFv//8Rb///EW7//xBu//8Qbv//EG7//xBt//8Qbf//D23//xBt//8Pbf//D2z//w9s//8PbP//D2z//w5r//8Oa///Dmv//w5r//8PbP//DGn//wNk//8AW/7kAF7+IwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGXf4mAFv+1gJk//8Qbv//GHf//xh4//8Xdv//FnX//xZ1//8Wdf//FnX//xV0//8VdP//FXT//xV0//8VdP//FHP//xRz//8Uc///FHP//xRy//8Ucv//E3L//xNy//8Tcf//E3H//xNx//8Tcf//EnH//xJw//8ScP//EnD//xJw//8RcP//EW///xFv//8Rb///EW///xFu//8Qbv//EG7//xBu//8Qbv//EG3//xBt//8Pbf//D23//w9s//8PbP//D2z//xBt//8PbP//Cmb//wFj//8AXP7VAFf+JgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABb/g4AXP6dAF3//wZn//8Qbv//FnX//xh4//8YeP//GHf//xh3//8Yd///F3f//xd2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';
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
  let balOk = false;
  if (balPcCfg(lerCfg()).on) { try { balOk = (await atalhoBalanca()).ok; } catch (e) { log('Atalho da Balança: ' + e.message); } }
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
  return atendOk || balOk || ic;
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
  const a = atendCfgPc(lerCfg()), abre = path.join(__dirname, 'atendimento.vbs'), ico = path.join(__dirname, 'livefood-caixa.ico');
  const noInicio = path.join(pastaIniciar(), 'LiveFood Atendimento.vbs');
  if (a.on) { fs.writeFileSync(ico, Buffer.from(ICONE_CAIXA, 'base64')); gravarVbs(abre, linhasAbrirAtend()); }
  try {
    if (a.on && a.iniciar) { fs.mkdirSync(pastaIniciar(), { recursive: true }); const l = linhasAbrirAtend(); gravarVbs(noInicio, ['WScript.Sleep 6000'].concat(l)); }
    else if (fs.existsSync(noInicio)) fs.unlinkSync(noInicio);
  } catch (e) { return { ok: false, erro: 'Não consegui mexer na pasta Iniciar: ' + e.message }; }
  const tmp = path.join(__dirname, 'atalho-atend.vbs');
  const cab = ['Set s = CreateObject("WScript.Shell")', 'pasta = ' + (process.env.LF_DESKTOP ? vb(process.env.LF_DESKTOP) : 's.SpecialFolders("Desktop")'), 'alvo = pasta & "\\LiveFood Caixa.lnk"', 'velho = pasta & "\\LiveFood Atendimento.lnk"', 'Set f = CreateObject("Scripting.FileSystemObject")'];
  const apagaVelho = 'If f.FileExists(velho) Then f.DeleteFile velho';   /* o ícone com o nome antigo só sai depois que o novo foi gravado */
  gravarVbs(tmp, cab.concat(a.on ? ['Set a = s.CreateShortcut(alvo)', 'a.TargetPath = ' + vb(WSCRIPT()), 'a.Arguments = ' + vb('//B //Nologo "' + abre + '"'), 'a.WorkingDirectory = ' + vb(__dirname), 'a.IconLocation = ' + vb(ico + ',0'), 'a.Description = "Caixa do LiveFood"', 'a.Save', apagaVelho]
    : ['If f.FileExists(alvo) Then f.DeleteFile alvo', apagaVelho]));
  const r = await comando(path.join(sysDir(), 'cscript.exe'), ['//B', '//Nologo', tmp], 60000);
  try { fs.unlinkSync(tmp); } catch (e) {}
  if (!r.ok) { log('Não consegui criar o ícone LiveFood Caixa: ' + r.erro); return { ok: false, erro: 'Não consegui criar o ícone na área de trabalho.' }; }
  return { ok: true };
}
/* quem se atualizou sozinho não passa pelo instalador: troca o ícone do balcão uma vez, depois que a versão nova ficou de pé */
async function renovarIcones() {
  const cfg = lerCfg(); if (!cfg || cfg.icones >= 4 || !atendCfgPc(cfg).on || lerJson(PEND_FILE)) return;
  const r = await atalhoAtendimento(); if (!r.ok) return;
  const c = lerCfg(); c.icones = 4; gravarCfg(c);
  try { fs.unlinkSync(path.join(__dirname, 'livefood-atendimento.ico')); } catch (e) {}
  log('Ícone do balcão trocado: agora é LiveFood Caixa.');
}
function abrirAtendimento() {
  if (process.env.LF_SEMJANELA) return;
  const nav = navegador();
  const p = nav ? cp.spawn(nav, ['--app=' + SITE_ATEND, '--start-maximized'], { detached: true, stdio: 'ignore' }) : cp.spawn('cmd', ['/c', 'start', '', SITE_ATEND], { detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', e => log('Não consegui abrir o Atendimento: ' + e.message)); p.unref();
}
/* ── BALANÇA NESTE COMPUTADOR: a tela do Buffet em tela cheia, com ícone próprio. É o navegador do Windows (Edge ou Chrome),
   por isso não há programa novo para o Windows bloquear. */
const BAL_PAGINA = String.raw`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>LiveFood Balança</title>
<style>body{margin:0;font-family:"Segoe UI",Arial,sans-serif;background:#FF5A00;color:#fff;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center}b{display:block;font-size:44px;letter-spacing:-1px;margin-bottom:30px}i{display:block;width:60px;height:60px;margin:0 auto 26px;border:7px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;animation:g 1s linear infinite}@keyframes g{to{transform:rotate(360deg)}}h1{font-size:28px;margin:0 0 10px}p{font-size:19px;margin:0;opacity:.92}</style></head>
<body><div><b>livefood</b><i></i><h1>Abrindo a balança…</h1><p id="m">Aguarde um instante.</p></div>
<script>var U=__URL__,n=0;function tenta(){fetch(U,{mode:'no-cors',cache:'no-store'}).then(function(){location.replace(U)},function(){if(++n>2)document.getElementById('m').textContent='Sem internet. Estou tentando de novo sozinho.';setTimeout(tenta,3000)})}tenta();</script></body></html>`;
const BAL_ABRINDO = () => path.join(__dirname, 'balanca-abrindo.html');
const balUrl = c => (balPcCfg(c).garcom ? SITE_BAL.replace('buffet.html', 'garcom.html') : SITE_BAL) + '?loja=' + encodeURIComponent(c.cli) + '&k=' + encodeURIComponent(balPcCfg(c).k) + '&pc=1';
const balArgs = () => ['--user-data-dir=' + path.join(__dirname, 'balanca-janela'), '--app=' + require('url').pathToFileURL(BAL_ABRINDO()).href, '--start-fullscreen', '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required'];
function gravarPaginaBal() { fs.writeFileSync(BAL_ABRINDO(), BAL_PAGINA.replace('__URL__', () => JSON.stringify(balUrl(lerCfg())).replace(/</g, '\\u003c'))); }
function linhasAbrirBal() {
  const nav = navegador(), lig = ['s.CurrentDirectory = ' + vb(__dirname), 's.Run ' + vb('"' + process.execPath + '" "' + path.join(__dirname, 'vigia.js') + '"') + ', 0, False'];
  return ['Set s = CreateObject("WScript.Shell")'].concat(lig, ['s.Run ' + vb(nav ? '"' + nav + '" ' + balArgs().map(a => '"' + a + '"').join(' ') : '"' + BAL_ABRINDO() + '"') + ', 1, False']);
}
async function atalhoBalanca() {
  if (!fs.existsSync(WSCRIPT())) return { ok: false, erro: 'Este Windows não deixa criar o ícone. Abra a tela pelo painel, no menu Balança.' };
  const a = balPcCfg(lerCfg()), abre = path.join(__dirname, 'balanca.vbs'), ico = path.join(__dirname, 'livefood-balanca.ico');
  const noInicio = path.join(pastaIniciar(), 'LiveFood Balanca.vbs');
  try {
    if (a.on) { gravarPaginaBal(); fs.writeFileSync(ico, Buffer.from(ICONE_BALANCA, 'base64')); gravarVbs(abre, linhasAbrirBal()); }
    if (a.on && a.iniciar) { fs.mkdirSync(pastaIniciar(), { recursive: true }); gravarVbs(noInicio, ['WScript.Sleep 8000'].concat(linhasAbrirBal())); }
    else if (fs.existsSync(noInicio)) fs.unlinkSync(noInicio);
  } catch (e) { return { ok: false, erro: 'Não consegui preparar a Balança: ' + e.message }; }
  const tmp = path.join(__dirname, 'atalho-bal.vbs');
  const cab = ['Set s = CreateObject("WScript.Shell")', 'pasta = ' + (process.env.LF_DESKTOP ? vb(process.env.LF_DESKTOP) : 's.SpecialFolders("Desktop")'), 'alvo = pasta & "\\' + (a.garcom ? 'LiveFood Garçom' : 'LiveFood Balança') + '.lnk"', 'outro = pasta & "\\' + (a.garcom ? 'LiveFood Balança' : 'LiveFood Garçom') + '.lnk"', 'Set fo = CreateObject("Scripting.FileSystemObject")', 'If fo.FileExists(outro) Then fo.DeleteFile outro'];
  gravarVbs(tmp, cab.concat(a.on ? ['Set a = s.CreateShortcut(alvo)', 'a.TargetPath = ' + vb(WSCRIPT()), 'a.Arguments = ' + vb('//B //Nologo "' + abre + '"'), 'a.WorkingDirectory = ' + vb(__dirname), 'a.IconLocation = ' + vb(ico + ',0'), 'a.Description = "Balança do LiveFood"', 'a.Save']
    : ['Set f = CreateObject("Scripting.FileSystemObject")', 'If f.FileExists(alvo) Then f.DeleteFile alvo']));
  const r = await comando(path.join(sysDir(), 'cscript.exe'), ['//B', '//Nologo', tmp], 60000);
  try { fs.unlinkSync(tmp); } catch (e) {}
  if (!r.ok) { log('Não consegui criar o ícone LiveFood Balança: ' + r.erro); return { ok: false, erro: 'Não consegui criar o ícone na área de trabalho.' }; }
  return { ok: true };
}
function abrirBalanca() {
  if (process.env.LF_SEMJANELA || !balPcCfg(lerCfg()).on) return;
  try { gravarPaginaBal(); } catch (e) { return log('Balança: ' + e.message); }
  const nav = navegador();
  const p = nav ? cp.spawn(nav, balArgs(), { detached: true, stdio: 'ignore' }) : cp.spawn('cmd', ['/c', 'start', '', BAL_ABRINDO()], { detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', e => log('Não consegui abrir a Balança: ' + e.message)); p.unref();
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
async function instalar(cli, chave, app, chaveTela) {
  const old = lerCfg(), doInstalador = !!(cli && chave);
  const daBalanca = app === 'balanca' || app === 'garcom';   /* garcom: a tela do garçom no lugar da tela da balança, mesmo programa */
  if (daBalanca && !/^[A-Za-z0-9]{8,64}$/.test(String(chaveTela || ''))) { console.log('\n  Instalador incompleto. Baixe de novo no painel.'); process.exit(1); }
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
  /* Aplicativos > Balança: ganha a tela da balança. Só vira "computador da balança" (sem buscar os pedidos da loja) se ele não
     imprimia pedidos nem era o Caixa. Instalar Impressora ou Caixa depois volta a buscar os pedidos. */
  if (daBalanca) {
    const imprimia = !!(old && ((old.impressoras && old.impressoras.cozinha && !old.soBalanca) || atendCfgPc(old).on));
    cfg.telaBalanca = { on: true, iniciar: true, k: String(chaveTela), garcom: app === 'garcom' }; cfg.soBalanca = !imprimia;
  } else if (doInstalador) delete cfg.soBalanca;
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
  } else if (app === 'balanca') {
    abrirBalanca();
    if (!cfg.impressoras.cozinha) { await dorme(4000); abrirTela(); }
  } else abrirTela();
  console.log('\n  Pronto! ' + (icone ? 'Use o icone "' + (app === 'balanca' ? 'LiveFood Balanca' : (atendCfgPc(cfg).on ? 'LiveFood Caixa' : 'LiveFood Impressora')) + '" na area de trabalho.' : 'A tela vai abrir agora.'));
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

module.exports = { VERSAO, paraImagem, receberLocal, etiqueta, ticketCliente, comandaBuffet, cupomNfce, enviar, portasCom, impressorasUsb, normalizar, destinoDe, escolherPacote, assinaturaConfere, iconeIco };
if (require.main === module) {
  const a = process.argv.slice(2), sair = p => p.then(() => process.exit(0)).catch(e => { log('Erro: ' + e.message); console.log('\n  Nao consegui terminar: ' + e.message); process.exit(1); });
  if (a[0] === '--servico') rodar(true);
  else if (a[0] === '--instalar') sair(instalar(a[1], a[2], a[3], a[4]));
  else if (a[0] === '--abrir') { ligarVigia(); abrirTela(); }
  else if (a[0] === '--configurar') sair(configurar());
  else if (a[0] === '--teste') sair(teste(a[1] || 'cozinha'));
  else if (a[0] === '--balanca') balTeste(a[1]);
  else semOpcao();
}
