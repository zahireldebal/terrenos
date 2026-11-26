/* =====================================================================
   APP.JS · configuración y lógica de la landing
   ===================================================================== */
(function () {
  'use strict';

  /* -------------------------------------------------------------------
     1. CONFIGURACIÓN · EDITÁ ACÁ
     ------------------------------------------------------------------- */
  const CONFIG = {
    nombre: '[Nombre]',             // se usa en los mensajes de WhatsApp y email
    whatsapp: '598XXXXXXXX',        // con código de país, sin "+" ni espacios
    email: 'ventas@ejemplo.com',    // destino del formulario si no hay formEndpoint

    tipoCambio: 40,                 // pesos por dólar, para mostrar la cuota en pesos
    tasaAnual: 0,                   // interés anual en %. 0 = cuotas sin interés
    entregaMinPct: 10,              // entrega mínima (%) del simulador
    entregaMaxPct: 50,              // entrega máxima (%) del simulador
    cuotasOpciones: [12, 24, 36, 48, 60, 72],
    cuotasDefault: 60,              // plazo que se muestra en la ficha del lote

    lotesUrl: 'lotes.json',         // archivo con los lotes reales
    formEndpoint: '',               // ej. https://formspree.io/f/xxxx . Vacío = abre el correo

    // Rangos del filtro "Superficie" (min exclusivo, max inclusivo)
    rangosM2: [
      { etiqueta: 'Hasta 350 m²', min: 0, max: 350 },
      { etiqueta: '351 a 450 m²', min: 350, max: 450 },
      { etiqueta: '451 a 550 m²', min: 450, max: 550 },
      { etiqueta: 'Más de 550 m²', min: 550, max: Infinity }
    ],

    // Plano esquemático: cómo se acomodan los lotes
    plano: { lotesPorFila: 25, manzanasPorFila: 4, anchoLote: 14, altoLote: 22, calle: 30 }
  };

  /* -------------------------------------------------------------------
     2. UTILIDADES
     ------------------------------------------------------------------- */
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const num = n => Math.round(n).toLocaleString('es-UY');
  const usd = n => 'U$S ' + num(n);
  const uyu = n => '$ ' + num(n);
  const pad = n => String(n).padStart(2, '0');
  const ESTADOS = { disponible: 'Disponible', reservado: 'Reservado', vendido: 'Vendido' };
  const ORDEN = { disponible: 0, reservado: 1, vendido: 2 };

  function cuotaUSD(saldo, n) {
    const i = CONFIG.tasaAnual / 100 / 12;
    if (!i) return saldo / n;
    return saldo * i / (1 - Math.pow(1 + i, -n));   // sistema francés
  }
  function waLink(texto) {
    return 'https://wa.me/' + CONFIG.whatsapp + '?text=' + encodeURIComponent(texto);
  }

  const S = { lotes: [], porId: new Map(), filtrados: [], mostrados: 0, actual: null };

  /* -------------------------------------------------------------------
     3. LOTES · se leen de lotes.json
     Formato de cada lote:
       { "id": 1, "manzana": 1, "m2": 400, "precio": 11200, "entrega": 1100, "estado": "disponible" }
     estado: "disponible" | "reservado" | "vendido"
     ------------------------------------------------------------------- */
  async function cargarLotes() {
    try {
      const r = await fetch(CONFIG.lotesUrl, { cache: 'no-cache' });
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      return Array.isArray(d) ? d : d.lotes;
    } catch (e) {
      // Pasa si abrís index.html con doble clic (sin servidor): el navegador bloquea la lectura.
      console.info('No se pudo leer ' + CONFIG.lotesUrl + '. Se usan datos de ejemplo.');
      return generarLotesEjemplo();
    }
  }

  // Mismos datos que lotes.json, generados acá como respaldo.
  function generarLotesEjemplo() {
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const sup = [300, 360, 400, 450, 500, 600];
    const lotes = [];
    for (let m = 1; m <= 40; m++) {
      for (let k = 1; k <= 50; k++) {
        const m2 = sup[Math.floor(rnd() * sup.length)];
        const usdM2 = 26 + Math.floor(rnd() * 4) * 2;
        const precio = Math.round(m2 * usdM2 / 100) * 100;
        const r = rnd();
        const estado = r < 0.68 ? 'disponible' : r < 0.82 ? 'reservado' : 'vendido';
        lotes.push({ id: (m - 1) * 50 + k, manzana: m, m2, precio, entrega: Math.round(precio * 0.1 / 100) * 100, estado });
      }
    }
    return lotes;
  }

  /* -------------------------------------------------------------------
     4. DATOS DEL HERO (se calculan solos)
     ------------------------------------------------------------------- */
  function completarHero() {
    const set = (k, v) => { const el = $('[data-dato="' + k + '"]'); if (el) el.textContent = v; };
    set('total', String(S.lotes.length));
    set('m2min', num(Math.min(...S.lotes.map(l => l.m2))) + ' m²');
    set('entregamin', usd(Math.min(...S.lotes.map(l => l.entrega))));
    set('cuotasmax', 'Hasta ' + Math.max(...CONFIG.cuotasOpciones));
  }

  /* -------------------------------------------------------------------
     5. PLANO SVG
     Es un plano esquemático generado. Si tenés el plano real en SVG,
     podés reemplazar dibujarPlano() y darle a cada lote
     class="lote <estado>" y data-id="<número>".
     ------------------------------------------------------------------- */
  const Z = { niveles: [1, 1.5, 2, 3, 4, 6], i: 0 };
  let svg, plano, hl, geo;
  const rects = new Map(), nums = new Map();

  function calcularLayout(lotes) {
    const c = CONFIG.plano;
    const grupos = new Map();
    lotes.forEach(l => { if (!grupos.has(l.manzana)) grupos.set(l.manzana, []); grupos.get(l.manzana).push(l); });
    const manzanas = [...grupos.keys()].sort((a, b) => a - b);
    const anchoMz = c.lotesPorFila * c.anchoLote;
    const pos = new Map(), mz = [];
    let y = c.calle;
    for (let i = 0; i < manzanas.length; i += c.manzanasPorFila) {
      let altoFila = 0;
      manzanas.slice(i, i + c.manzanasPorFila).forEach((m, j) => {
        const ls = grupos.get(m).sort((a, b) => a.id - b.id);
        const x0 = c.calle + j * (anchoMz + c.calle);
        ls.forEach((l, k) => pos.set(l.id, {
          x: x0 + (k % c.lotesPorFila) * c.anchoLote,
          y: y + Math.floor(k / c.lotesPorFila) * c.altoLote
        }));
        const alto = Math.ceil(ls.length / c.lotesPorFila) * c.altoLote;
        mz.push({ m, x: x0, y });
        altoFila = Math.max(altoFila, alto);
      });
      y += altoFila + c.calle;
    }
    const cols = Math.min(c.manzanasPorFila, manzanas.length);
    return { pos, mz, ancho: c.calle + cols * (anchoMz + c.calle), alto: y };
  }

  function dibujarPlano() {
    plano = $('#plano');
    svg = $('#plano-svg');
    const c = CONFIG.plano;
    geo = calcularLayout(S.lotes);
    svg.setAttribute('viewBox', '0 0 ' + geo.ancho + ' ' + geo.alto);

    let h = '<rect class="perimetro" x="' + c.calle / 2 + '" y="' + c.calle / 2 + '" width="' + (geo.ancho - c.calle) + '" height="' + (geo.alto - c.calle) + '"/>';
    geo.mz.forEach(m => { h += '<text class="mz-label" x="' + m.x + '" y="' + (m.y - 8) + '">Manzana ' + pad(m.m) + '</text>'; });
    let lr = '', ln = '';
    S.lotes.forEach(l => {
      const p = geo.pos.get(l.id);
      lr += '<rect class="lote ' + l.estado + '" data-id="' + l.id + '" x="' + p.x + '" y="' + p.y + '" width="' + c.anchoLote + '" height="' + c.altoLote + '"/>';
      ln += '<text class="num ' + l.estado + '" x="' + (p.x + c.anchoLote / 2) + '" y="' + (p.y + c.altoLote / 2 + 1.8) + '">' + l.id + '</text>';
    });
    h += '<g>' + lr + '</g><g aria-hidden="true">' + ln + '</g>';
    h += '<rect id="hl" width="' + c.anchoLote + '" height="' + c.altoLote + '" visibility="hidden"/>';
    svg.innerHTML = h;

    hl = $('#hl', svg);
    $$('.lote', svg).forEach(r => rects.set(+r.dataset.id, r));
    const textos = $$('.num', svg);
    S.lotes.forEach((l, i) => nums.set(l.id, textos[i]));

    // Clic en un lote → ficha
    svg.addEventListener('click', e => {
      const r = e.target.closest('.lote');
      if (r) abrirFicha(+r.dataset.id);
    });

    // Tooltip al pasar el mouse
    const tip = $('#tip');
    svg.addEventListener('mousemove', e => {
      const r = e.target.closest('.lote');
      if (!r) { tip.classList.remove('visible'); return; }
      const l = S.porId.get(+r.dataset.id);
      tip.textContent = 'Lote ' + l.id + ' · ' + l.m2 + ' m² · ' + ESTADOS[l.estado];
      tip.style.left = e.clientX + 14 + 'px';
      tip.style.top = e.clientY + 14 + 'px';
      tip.classList.add('visible');
    });
    svg.addEventListener('mouseleave', () => tip.classList.remove('visible'));

    // Zoom
    $('#zoom-mas').addEventListener('click', () => setZoom(Z.i + 1));
    $('#zoom-menos').addEventListener('click', () => setZoom(Z.i - 1));
    window.addEventListener('resize', actualizarNumeros);
    setZoom(0);
  }

  function setZoom(i) {
    i = Math.max(0, Math.min(Z.niveles.length - 1, i));
    const cx = (plano.scrollLeft + plano.clientWidth / 2) / plano.scrollWidth;
    const cy = (plano.scrollTop + plano.clientHeight / 2) / plano.scrollHeight;
    Z.i = i;
    svg.style.width = Z.niveles[i] * 100 + '%';
    plano.scrollLeft = cx * plano.scrollWidth - plano.clientWidth / 2;
    plano.scrollTop = cy * plano.scrollHeight - plano.clientHeight / 2;
    $('#zoom-menos').disabled = i === 0;
    $('#zoom-mas').disabled = i === Z.niveles.length - 1;
    actualizarNumeros();
  }

  function escala() { return svg.getBoundingClientRect().width / geo.ancho; }

  // Los números de lote se muestran solo cuando hay espacio para leerlos
  function actualizarNumeros() {
    plano.classList.toggle('con-numeros', escala() * CONFIG.plano.anchoLote >= 18);
  }

  function marcarLote(id) {
    const p = geo.pos.get(id);
    if (!p) return;
    hl.setAttribute('x', p.x);
    hl.setAttribute('y', p.y);
    hl.setAttribute('visibility', 'visible');
  }

  function irALote(id) {
    const p = geo.pos.get(id);
    if (!p) return;
    if (Z.i < 2) setZoom(2);
    const e = escala();
    plano.scrollTo({
      left: p.x * e - plano.clientWidth / 2,
      top: p.y * e - plano.clientHeight / 2,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    });
    marcarLote(id);
  }

  /* -------------------------------------------------------------------
     6. FILTROS Y LISTA
     ------------------------------------------------------------------- */
  let F = {};

  function initFiltros() {
    const fm = $('#f-manzana'), f2 = $('#f-m2'), fp = $('#f-precio'), fb = $('#f-buscar');
    [...new Set(S.lotes.map(l => l.manzana))].sort((a, b) => a - b)
      .forEach(m => fm.add(new Option('Manzana ' + pad(m), m)));
    CONFIG.rangosM2.forEach((r, i) => f2.add(new Option(r.etiqueta, i)));

    const precios = S.lotes.map(l => l.precio);
    fp.min = Math.floor(Math.min(...precios) / 100) * 100;
    fp.max = Math.ceil(Math.max(...precios) / 100) * 100;
    fp.step = 100;
    fp.value = fp.max;

    const form = $('#filtros');
    form.addEventListener('input', () => { leerFiltros(); aplicar(); });
    form.addEventListener('submit', e => e.preventDefault());
    form.addEventListener('reset', () => setTimeout(() => {
      fp.value = fp.max;
      hl.setAttribute('visibility', 'hidden');
      leerFiltros(); aplicar();
    }));
    fb.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const id = parseInt(fb.value, 10);
      if (S.porId.has(id)) { irALote(id); abrirFicha(id); }
    });

    $('#ver-mas').addEventListener('click', () => renderLista(false));
    $('#lista').addEventListener('click', e => {
      const b = e.target.closest('button[data-id]');
      if (!b) return;
      const id = +b.dataset.id;
      irALote(id);
      abrirFicha(id);
    });

    leerFiltros();
    aplicar();
  }

  function leerFiltros() {
    F = {
      buscar: $('#f-buscar').value.replace(/\D/g, ''),
      manzana: $('#f-manzana').value,
      rango: $('#f-m2').value === '' ? null : CONFIG.rangosM2[+$('#f-m2').value],
      precioMax: +$('#f-precio').value,
      estado: $('#f-estado').value
    };
    $('#f-precio-out').textContent = usd(F.precioMax);
  }

  function coincide(l) {
    return (!F.buscar || String(l.id).startsWith(F.buscar)) &&
      (!F.manzana || String(l.manzana) === F.manzana) &&
      (!F.rango || (l.m2 > F.rango.min && l.m2 <= F.rango.max)) &&
      l.precio <= F.precioMax &&
      (!F.estado || l.estado === F.estado);
  }

  function aplicar() {
    S.filtrados = [];
    let disp = 0;
    S.lotes.forEach(l => {
      const ok = coincide(l);
      rects.get(l.id).classList.toggle('off', !ok);
      nums.get(l.id).classList.toggle('off', !ok);
      if (ok) { S.filtrados.push(l); if (l.estado === 'disponible') disp++; }
    });
    S.filtrados.sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado] || a.id - b.id);
    $('#conteo').textContent = num(S.filtrados.length) + ' de ' + num(S.lotes.length) + ' lotes · ' + num(disp) + (disp === 1 ? ' disponible' : ' disponibles');

    // Si el buscador coincide exacto con un lote, lo marcamos en el plano
    const exacto = S.porId.get(parseInt(F.buscar, 10));
    if (exacto && String(exacto.id) === F.buscar) irALote(exacto.id);

    renderLista(true);
  }

  function renderLista(reset) {
    const POR_PAGINA = 12;
    S.mostrados = reset ? POR_PAGINA : S.mostrados + POR_PAGINA;
    const ul = $('#lista');
    if (!S.filtrados.length) {
      ul.innerHTML = '<li class="vacio">No hay lotes con esos filtros. Probá ampliando la búsqueda.</li>';
    } else {
      ul.innerHTML = S.filtrados.slice(0, S.mostrados).map(l =>
        '<li><button type="button" data-id="' + l.id + '">' +
        '<strong>' + l.id + '</strong>' +
        '<span class="meta">Mz ' + pad(l.manzana) + ' · ' + l.m2 + ' m² · ' + usd(l.precio) + '</span>' +
        '<span class="est">' + ESTADOS[l.estado] + '</span></button></li>'
      ).join('');
    }
    $('#ver-mas').hidden = S.mostrados >= S.filtrados.length;
  }

  /* -------------------------------------------------------------------
     7. FICHA LATERAL
     ------------------------------------------------------------------- */
  let ultimoFoco = null;

  function abrirFicha(id) {
    const l = S.porId.get(id);
    if (!l) return;
    S.actual = l;
    const n = CONFIG.cuotasDefault;
    const c = cuotaUSD(l.precio - l.entrega, n);

    $('#ficha-estado').innerHTML = '<i class="l-' + l.estado + '"></i>' + ESTADOS[l.estado];
    $('#ficha-titulo').textContent = 'Lote ' + l.id;
    $('#ficha-manzana').textContent = pad(l.manzana);
    $('#ficha-m2').textContent = num(l.m2) + ' m²';
    $('#ficha-precio').textContent = usd(l.precio);
    $('#ficha-entrega').textContent = usd(l.entrega);
    $('#ficha-cuota').textContent = n + ' cuotas de ' + uyu(c * CONFIG.tipoCambio);

    const nota = {
      disponible: '',
      reservado: 'Este lote está reservado. Si la reserva se libera, te avisamos.',
      vendido: 'Este lote ya tiene dueño. Te sugerimos otros parecidos.'
    }[l.estado];
    $('#ficha-nota').textContent = nota;

    const wa = $('#ficha-wa');
    if (l.estado === 'vendido') {
      wa.textContent = 'Consultar por lotes similares';
      wa.href = waLink('Hola. Vi que el lote ' + l.id + ' de ' + CONFIG.nombre + ' está vendido. ¿Tienen lotes parecidos, de unos ' + l.m2 + ' m²?');
    } else {
      wa.textContent = 'Consultar por este lote';
      wa.href = waLink('Hola. Me interesa el lote ' + l.id + ' (manzana ' + pad(l.manzana) + ', ' + l.m2 + ' m²) de ' + CONFIG.nombre + '. ¿Me pasan más información?');
    }

    marcarLote(id);
    const ficha = $('#ficha');
    if (!ficha.classList.contains('abierta')) ultimoFoco = document.activeElement;
    ficha.inert = false;
    ficha.classList.add('abierta');
    $('#ficha-fondo').classList.add('visible');
    document.body.classList.add('ficha-abierta');
    $('#tip').classList.remove('visible');
    setTimeout(() => $('#ficha-cerrar').focus({ preventScroll: true }), 60);
  }

  function cerrarFicha() {
    const ficha = $('#ficha');
    if (!ficha.classList.contains('abierta')) return;
    ficha.classList.remove('abierta');
    ficha.inert = true;
    $('#ficha-fondo').classList.remove('visible');
    document.body.classList.remove('ficha-abierta');
    if (ultimoFoco) ultimoFoco.focus({ preventScroll: true });
  }

  function initFicha() {
    $('#ficha-cerrar').addEventListener('click', cerrarFicha);
    $('#ficha-fondo').addEventListener('click', cerrarFicha);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrarFicha(); });
    $('#ficha-simular').addEventListener('click', () => {
      if (!S.actual) return;
      $('input[name="modo"][value="lote"]').checked = true;
      $('#sim-lote').value = S.actual.id;
      calcularSim();
      ultimoFoco = null;
      cerrarFicha();
      $('#financiacion').scrollIntoView();
    });
    $('#ficha-llamar').addEventListener('click', () => {
      if (!S.actual) return;
      $('#c-lote').value = 'Lote ' + S.actual.id + ' · Manzana ' + pad(S.actual.manzana);
      ultimoFoco = null;
      cerrarFicha();
      $('#contacto').scrollIntoView();
      setTimeout(() => $('#form-contacto [name="nombre"]').focus({ preventScroll: true }), 400);
    });
  }

  /* -------------------------------------------------------------------
     8. SIMULADOR DE FINANCIACIÓN
     ------------------------------------------------------------------- */
  function initSimulador() {
    const sc = $('#sim-cuotas');
    CONFIG.cuotasOpciones.forEach(n => sc.add(new Option(n + ' cuotas', n)));
    sc.value = CONFIG.cuotasDefault;

    const se = $('#sim-entrega');
    se.min = CONFIG.entregaMinPct;
    se.max = CONFIG.entregaMaxPct;
    se.value = CONFIG.entregaMinPct;

    const primero = S.lotes.find(l => l.estado === 'disponible') || S.lotes[0];
    $('#sim-lote').value = primero ? primero.id : 1;

    $('#sim').addEventListener('input', calcularSim);
    calcularSim();
  }

  function calcularSim() {
    const modo = $('input[name="modo"]:checked').value;
    $('#sim-campo-lote').hidden = modo !== 'lote';
    $('#sim-campo-monto').hidden = modo !== 'monto';

    let precio = 0, lote = null;
    if (modo === 'lote') {
      lote = S.porId.get(parseInt($('#sim-lote').value, 10));
      $('#sim-lote-info').textContent = lote
        ? 'Manzana ' + pad(lote.manzana) + ' · ' + lote.m2 + ' m² · ' + ESTADOS[lote.estado]
        : 'No encontramos ese número de lote.';
      precio = lote ? lote.precio : 0;
    } else {
      precio = Math.max(0, parseFloat($('#sim-monto').value) || 0);
    }

    const pct = +$('#sim-entrega').value;
    const n = +$('#sim-cuotas').value;
    const entrega = precio * pct / 100;
    const saldo = precio - entrega;
    const c = precio ? cuotaUSD(saldo, n) : 0;

    $('#sim-entrega-out').textContent = pct + ' % · ' + usd(entrega);
    $('#sim-cuota').textContent = uyu(c * CONFIG.tipoCambio);
    $('#sim-equiv').textContent = 'por mes, durante ' + n + ' meses · aprox. ' + usd(c);
    $('#sim-precio').textContent = usd(precio);
    $('#sim-entrega-usd').textContent = usd(entrega);
    $('#sim-saldo').textContent = usd(saldo);

    const btn = $('#financiacion [data-wa]');
    btn.href = waLink('Hola. Simulé en la web ' + (lote ? 'el lote ' + lote.id : 'un monto de ' + usd(precio)) +
      ', con ' + pct + ' % de entrega y ' + n + ' cuotas. ¿Me pasan una propuesta?');
  }

  /* -------------------------------------------------------------------
     9. MENÚ, HEADER, APARICIONES, WHATSAPP Y FORMULARIO
     ------------------------------------------------------------------- */
  function initMenu() {
    const btn = $('.menu-btn'), menu = $('#menu');
    const cerrar = () => { menu.classList.remove('abierto'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-label', 'Abrir menú'); };
    btn.addEventListener('click', () => {
      const abierto = menu.classList.toggle('abierto');
      btn.setAttribute('aria-expanded', abierto);
      btn.setAttribute('aria-label', abierto ? 'Cerrar menú' : 'Abrir menú');
    });
    $$('a', menu).forEach(a => a.addEventListener('click', cerrar));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrar(); });

    const header = $('#header');
    const onScroll = () => header.classList.toggle('con-borde', window.scrollY > 10);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  function initReveal() {
    const els = $$('.reveal');
    if (!('IntersectionObserver' in window)) { els.forEach(el => el.classList.add('visible')); return; }
    const io = new IntersectionObserver(entries => {
      entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add('visible'); io.unobserve(en.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    els.forEach(el => io.observe(el));
  }

  function initWhatsApp() {
    $$('[data-wa]').forEach(a => {
      a.href = waLink(a.dataset.wa || 'Hola. Quiero información sobre los terrenos de ' + CONFIG.nombre + '.');
      a.target = '_blank';
      a.rel = 'noopener';
    });
  }

  function initForm() {
    const form = $('#form-contacto'), estado = $('#form-estado');
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form));
      if (!d.nombre.trim() || !d.telefono.trim()) {
        estado.textContent = 'Necesitamos tu nombre y un teléfono para contactarte.';
        (!d.nombre.trim() ? form.nombre : form.telefono).focus();
        return;
      }
      if (d.email && !form.email.checkValidity()) {
        estado.textContent = 'Revisá el email, parece que le falta algo.';
        form.email.focus();
        return;
      }
      if (CONFIG.formEndpoint) {
        estado.textContent = 'Enviando…';
        try {
          const r = await fetch(CONFIG.formEndpoint, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } });
          if (!r.ok) throw new Error(r.status);
          form.reset();
          estado.textContent = 'Gracias. Ya recibimos tu mensaje y te escribimos pronto.';
        } catch (err) {
          estado.textContent = 'No pudimos enviarlo. Probá de nuevo o escribinos por WhatsApp.';
        }
      } else {
        const cuerpo = 'Nombre: ' + d.nombre + '\nTeléfono: ' + d.telefono + '\nEmail: ' + d.email +
          '\nLote de interés: ' + d.lote + '\n\n' + d.mensaje;
        location.href = 'mailto:' + CONFIG.email + '?subject=' + encodeURIComponent('Consulta · ' + CONFIG.nombre) + '&body=' + encodeURIComponent(cuerpo);
        estado.textContent = 'Abrimos tu correo con el mensaje listo para enviar.';
      }
    });
  }

  /* -------------------------------------------------------------------
     10. INICIO
     ------------------------------------------------------------------- */
  document.documentElement.classList.add('js');
  initMenu();
  initReveal();
  initWhatsApp();
  initForm();
  initFicha();

  cargarLotes().then(lotes => {
    S.lotes = lotes;
    S.porId = new Map(lotes.map(l => [l.id, l]));
    completarHero();
    dibujarPlano();
    initFiltros();
    initSimulador();
  });
})();
