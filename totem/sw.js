/* LiveFood · app do totem (Windows e Android): guarda a tela e as fotos no aparelho, para abrir rápido
   com internet ruim e abrir mesmo sem internet. O cardápio e as configurações já ficam guardados pelo cardapio.js.
   Tela e programas: primeiro a internet (para atualizar sozinho), a cópia entra se ela falhar ou demorar.
   Fotos: primeiro a cópia (o endereço muda com ?v= quando a foto muda no painel). Pedidos e dados: nunca passam por aqui. */
const TELA = 'totem-tela-1', FOTOS = 'totem-fotos-1';
const API = 'https://giro-os-api.nucleofull.workers.dev';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (/^totem-/.test(n) && n !== TELA && n !== FOTOS) await caches.delete(n);
  await self.clients.claim();
})()));

// imagens de fundo da entrada moram junto dos vídeos (/food/video/); a tela pede com ?f=1 para entrarem aqui como foto
const ehFoto = (u) => u.origin === API && (u.pathname.startsWith('/food/foto/') || (u.pathname.startsWith('/food/video/') && u.searchParams.get('f') === '1'));
const ehFonte = (u) => u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
const ehTela = (u) => u.origin === self.location.origin && (u.pathname.startsWith('/totem/') || u.pathname.startsWith('/site/'))
  && !/\.(mp4|webm|mov|zip|apk|exe)$/i.test(u.pathname);
const chaveTela = (u) => u.origin + u.pathname; // ?loja= e ?v= não criam cópias novas
function chaveFoto(u) { const k = new URL(u.href); k.searchParams.delete('r'); return k.href; } // ?r= é a nova tentativa

async function foto(u) {
  const c = await caches.open(FOTOS), k = chaveFoto(u), g = await c.match(k);
  if (g) return g;
  try {
    const r = await fetch(u.href, { mode: 'cors', credentials: 'omit' });
    if (r.ok) await guardaFoto(c, k, r.clone());
    else { const velha = await c.match(k, { ignoreSearch: true }); if (velha) return velha; }
    return r;
  } catch (e) {
    const velha = await c.match(k, { ignoreSearch: true }); // sem internet: vale a foto anterior do mesmo produto
    if (velha) return velha;
    throw e;
  }
}
async function guardaFoto(c, k, r) {
  const caminho = new URL(k).pathname;
  for (const q of await c.keys(k, { ignoreSearch: true })) if (q.url !== k && new URL(q.url).pathname === caminho) await c.delete(q);
  await c.put(k, r);
}

async function tela(pedido, u) {
  const c = await caches.open(TELA), k = chaveTela(u), g = await c.match(k);
  const rede = fetch(pedido).then(async (r) => { if (r.ok && pedido.method === 'GET') await c.put(k, r.clone()); return r; });
  if (!g) return rede;
  const demora = new Promise((ok) => setTimeout(() => ok(null), 4000));
  try { const r = await Promise.race([rede, demora]); return r && r.ok ? r : g; } catch (e) { return g; }
}

async function fonte(pedido) {
  const c = await caches.open(TELA), g = await c.match(pedido.url);
  if (g) return g;
  const r = await fetch(pedido);
  if (r.ok || r.type === 'opaque') await c.put(pedido.url, r.clone());
  return r;
}

self.addEventListener('fetch', (e) => {
  const p = e.request;
  if (p.method !== 'GET' || p.headers.has('range')) return;
  const u = new URL(p.url);
  if (ehFoto(u)) e.respondWith(foto(u));
  else if (ehFonte(u)) e.respondWith(fonte(p));
  else if (ehTela(u)) e.respondWith(tela(p, u));
});

// a tela manda a lista do que usa: guarda tudo, inclusive as fotos que ninguém rolou até ver, uma de cada vez
let guardando = Promise.resolve();
self.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.tipo !== 'guardar') return;
  guardando = guardando.then(async () => {
    const t = await caches.open(TELA), f = await caches.open(FOTOS);
    for (const href of d.arquivos || []) {
      try {
        const u = new URL(href);
        if (ehFoto(u)) continue;
        if (ehTela(u)) { if (!(await t.match(chaveTela(u)))) { const r = await fetch(u.href); if (r.ok) await t.put(chaveTela(u), r); } }
        else if (ehFonte(u) && !(await t.match(u.href))) { const r = await fetch(u.href, { mode: 'cors' }); if (r.ok) await t.put(u.href, r); }
      } catch (err) { /* sem internet agora: guarda na próxima vez */ }
    }
    let faltam = 0;
    for (const href of d.fotos || []) {
      try {
        const k = chaveFoto(new URL(href));
        if (await f.match(k)) continue;
        const r = await fetch(k, { mode: 'cors', credentials: 'omit' });
        if (r.ok) await guardaFoto(f, k, r); else faltam++;
        await new Promise((ok) => setTimeout(ok, 350)); // devagar, para não pesar no servidor
      } catch (err) { faltam++; }
    }
    if (e.source) e.source.postMessage({ tipo: 'guardado', total: (d.fotos || []).length, faltam });
  }).catch(() => {});
  e.waitUntil(guardando);
});
