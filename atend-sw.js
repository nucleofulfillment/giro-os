/* (ATEND-72) LiveFood · apoio do Atendimento instalado no computador do balcão: a tela abre mesmo sem internet.
   Com internet tudo vem do site na hora, como sempre; a cópia guardada só é usada quando a rede falha.
   Os pedidos e o cardápio NÃO passam por aqui (ficam por conta da própria tela). Registrado só no computador do balcão. */
var CAIXA = 'lf-atend-1';
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
function guarda(req, res) { if (res && (res.ok || res.type === 'opaque')) { var c = res.clone(); caches.open(CAIXA).then(function (x) { x.put(req, c); }).catch(function () {}); } return res; }
function guardado(req, outros) {
  return caches.open(CAIXA).then(function (c) {
    return c.match(req).then(function (a) { return a || c.match(req, { ignoreSearch: true }); }).then(function (a) {
      return (outros || []).reduce(function (p, u) { return p.then(function (r) { return r || c.match(u, { ignoreSearch: true }); }); }, Promise.resolve(a));
    });
  });
}
function redePrimeiro(req, prazo, outros) {
  return new Promise(function (ok, falha) {
    var feito = false;
    var reserva = function (erro) { guardado(req, outros).then(function (r) { if (feito) return; if (r) { feito = true; ok(r); } else if (erro) { feito = true; falha(erro); } }); };
    var t = setTimeout(function () { reserva(null); }, prazo);
    /* (ATEND-90) sempre confere com o site: sem isto o navegador entregava a cópia dele por até 10 minutos */
    fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) { clearTimeout(t); guarda(req, res); if (!feito) { feito = true; ok(res); } }, function (e) { clearTimeout(t); reserva(e); });
  });
}
self.addEventListener('fetch', function (e) {
  var req = e.request; if (req.method !== 'GET') return;
  var u = new URL(req.url);
  if (u.origin === self.location.origin) {
    e.respondWith(redePrimeiro(req, req.mode === 'navigate' ? 5000 : 4000, req.mode === 'navigate' ? ['/atendimento.html', '/atendimento'] : []));
    return;
  }
  /* letras e fotos do cardápio: usa a cópia e, se não tiver, busca e guarda */
  if (/(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(u.hostname) || /\/food\/(foto|marca)\//.test(u.pathname) && !/\/food\/marca\/[^/]+$/.test(u.pathname)) {
    e.respondWith(caches.open(CAIXA).then(function (c) { return c.match(req).then(function (a) { return a || fetch(req).then(function (r) { return guarda(req, r); }); }); }));
  }
});
