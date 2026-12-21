/* ════════════════════════════════════════════════════════════════════
   Xocoxtly Pedidos — app de clientes (PWA)
   ─────────────────────────────────────────────────────────────────────
   Flujo:
     1. El cliente arma su pedido con el MENU real del POS (menu.data.js).
     2. Al enviarlo se crea un documento en `online_orders` (status 'pending').
     3. El asesor lo ve en la bandeja "Pedidos en línea" del POS, lo acepta
        (tiempo estimado + costo de envío) y el POS crea la orden normal en
        `orders` / `order_items` directo a cocina.
     4. El POS refleja en `online_orders.status` el avance real
        (cocina → listo → repartidor → entregado) y aquí se ve en vivo.
   Disponibilidad (agotados, horario, recibiendo pedidos) vive en
   `config/online_store` y la controla el POS.

   Modo demostración: abre la app con ?demo para probarla sin Firebase;
   el avance del pedido se simula solo.
   ════════════════════════════════════════════════════════════════════ */
import { MENU, MENU_VERSION } from './menu.data.js';
import { customFor, EXTRA_CATALOG } from './ingredients.data.js';

const { useState, useEffect, useMemo, useRef, useCallback } = React;

const APP_VERSION = '1.15.0';   // se ve al pie del menú: sirve para saber qué versión tiene el teléfono

/* Misma configuración pública del proyecto de Firebase del POS. */
const FB_CFG = {
  apiKey:            "AIzaSyCoTAuXsiG6s2-SlzuzXaG40KePVGLto70",
  authDomain:        "xocoxtly-pos-00.firebaseapp.com",
  projectId:         "xocoxtly-pos-00",
  storageBucket:     "xocoxtly-pos-00.firebasestorage.app",
  messagingSenderId: "137755414450",
  appId:             "1:137755414450:web:72d22d78bc9d9e09e25eab"
};

const ORDERS_COL  = 'online_orders';
const CONFIG_COL  = 'config';
const CONFIG_DOC  = 'online_store';
const IVA_RATE    = 0.16;
const LOGO_URL    = '/logo_oficial.jpeg';
const MAX_TRACKED = 12;            // pedidos propios que se siguen en vivo
const DEFAULT_CFG = {
  // TEMPORAL PRUEBAS: horario 00:00–23:59. Regresar a '08:00' / '16:00' antes de publicar.
  acceptingOrders: true, opensAt: '00:00', closesAt: '23:59',
  whatsapp: '', transferInfo: '', notice: '', soldOut: [],
};
const DEMO = new URLSearchParams(location.search).has('demo');

/* ═══ Google Maps (pin de ubicación del cliente) ═══════════════════════
   Llave de navegador restringida a los dominios de la app y a "Maps JavaScript API".
   Mientras diga AQUI_…, el mapa se oculta y solo se ofrece la ubicación por GPS.     */
const GMAPS_KEY = 'AIzaSyC_y5rW73qpktz2Cw13-Pc9mx0SeAiJERc';
const MAPS_ENABLED = !GMAPS_KEY.startsWith('AQUI_');
const FALLBACK_CENTER = { lat: 18.75, lng: -99.07 };   // Morelos; el POS guarda el punto exacto del restaurante en config

/* ═══ Utilidades ═══════════════════════════════════════════════════════ */
const money = n => { n = +n || 0; const c = Math.round(Math.abs(n) * 100) % 100;
  return '$' + n.toLocaleString('es-MX', { minimumFractionDigits: c ? 2 : 0, maximumFractionDigits: 2 }); };
const round2 = n => Math.round(n * 100) / 100;
const normTxt = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const toMin = hhmm => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const minToHHMM = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fmt12 = hhmm => { if (!hhmm) return ''; const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}`; };
const toDate = t => !t ? null : (t.toDate ? t.toDate() : (t instanceof Date ? t : new Date(t)));
const timeOf = t => { const d = toDate(t); return d ? d.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' }) : ''; };
const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const daysLabel = days => 'Solo ' + days.map(d => DAY_NAMES[d]).join(' y ');
const onlyDigits = s => String(s || '').replace(/\D/g, '');
const waLink = (num, text) => {
  let n = onlyDigits(num); if (n.length === 10) n = '52' + n;
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
};
const genCode = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = '';
  for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)]; return s; };
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ═══ Menú ═════════════════════════════════════════════════════════════ */
const ITEM_BY_ID = {};
MENU.forEach(c => c.items.forEach(i => { ITEM_BY_ID[i.id] = { ...i, cat: c }; }));

// Desglose de ingredientes por producto (null si no se personaliza).
const CUSTOM_BY_ID = {};
Object.values(ITEM_BY_ID).forEach(it => { const c = customFor(it); if (c) CUSTOM_BY_ID[it.id] = c; });

// Platillo especial del día: lo captura el asesor en el POS (config/online_store.special).
// Se registra junto al menú para que funcione igual que cualquier otro platillo.
let SPECIAL_ID = null;
function syncSpecial(cfg) {
  const sp = cfg && cfg.special;
  const ok = !!(sp && sp.active && sp.id && sp.name && +sp.price > 0);
  const sig = ok ? JSON.stringify([sp.id, sp.name, sp.price, sp.ingredients, sp.extras]) : null;
  if (sig === syncSpecial.sig) return ok ? ITEM_BY_ID[sp.id] : null;
  syncSpecial.sig = sig;
  if (SPECIAL_ID) { delete ITEM_BY_ID[SPECIAL_ID]; delete CUSTOM_BY_ID[SPECIAL_ID]; SPECIAL_ID = null; }
  if (!ok) return null;
  const ingredients = (sp.ingredients || []).map(x => String(x).trim()).filter(Boolean).map(x => x.charAt(0).toUpperCase() + x.slice(1));
  const it = { id: sp.id, title: sp.name, full: sp.name + (ingredients.length ? ' — ' + ingredients.join(', ').toLowerCase() : ''),
    p: +sp.price, desc: ingredients.join(', ').toLowerCase(), special: true,
    cat: { id: 'especial_app', name: 'Platillo especial', e: '⭐' } };
  const extras = (sp.extras || []).filter(e => e && e.name && +e.cost > 0)
    .map((e, i) => ({ id: 'sx' + i, name: String(e.name), cost: +e.cost }));
  ITEM_BY_ID[it.id] = it;
  if (ingredients.length || extras.length) CUSTOM_BY_ID[it.id] = { choices: [], base: ingredients, extras, conTodo: false };
  SPECIAL_ID = it.id;
  return it;
}

// Texto de lo que eligió el cliente, para carrito, seguimiento y cocina.
function lineDetails(l) {
  const out = [];
  (l.choices || []).forEach(c => out.push({ t: `${c.label}: ${c.value}`, k: 'choice' }));
  if (Array.isArray(l.included)) {
    const low = a => a.map(x => x.toLowerCase()).join(', ');
    if (l.conTodo) out.push({ t: `Con todo (${low(l.included)})`, k: 'choice' });
    else out.push({ t: l.included.length ? `Con ${low(l.included)}` : 'Sin ingredientes', k: 'choice' });
  } else (l.removed || []).forEach(r => out.push({ t: `Sin ${r.toLowerCase()}`, k: 'removed' }));
  (l.extras || []).forEach(e => out.push({ t: `+ ${e.name} (${money(e.cost)})`, k: 'extra' }));
  return out;
}
function LineDetails({ l }) {
  const d = lineDetails(l);
  if (!d.length) return null;
  return <span className="ldet">{d.map((x, i) => <span key={i} className={x.k}>{x.t}</span>)}</span>;
}
const lineSig = l => JSON.stringify([l.group || '', l.id, l.note || '', l.choices || [], l.removed || [], !!l.conTodo, (l.extras || []).map(e => e.id)]);

/* ═══ Pedidos agrupados: un cliente arma varios pedidos (el suyo y el de otros) y paga todo.
   Cada línea del carrito lleva `group`; al enviar, cada producto lleva `groupName` y
   `groupIdx` para que en Xocoxtly se empaque por persona. ═══ */
const DEFAULT_GROUPS = [{ id: 'g1', name: '' }];
const groupLabel = (g, i) => (g && g.name && g.name.trim()) || `Pedido ${i + 1}`;
// Pone groupName/groupIdx a las líneas del carrito (solo si hay más de un pedido con productos).
function cartWithGroups(cart, groups) {
  const parts = splitCart(cart, groups).filter(p => p.lines.length);
  if (parts.length < 2) return cart.map(l => ({ ...l, groupName: undefined, groupIdx: undefined }));
  return parts.flatMap((p, i) => p.lines.map(l => ({ ...l, groupName: p.label, groupIdx: i })));
}
function splitCart(cart, groups) {
  const gs = groups && groups.length ? groups : DEFAULT_GROUPS;
  return gs.map((g, i) => {
    const lines = cart.filter(l => (l.group || gs[0].id) === g.id);
    return { g, idx: i, label: groupLabel(g, i), lines, sub: lines.reduce((s, l) => s + l.price * l.qty, 0) };
  });
}
// Productos de un pedido ya enviado, agrupados por persona (si los hay).
function splitItems(items) {
  const out = [];
  (items || []).forEach(l => {
    const name = l.groupName || '';
    let b = out.find(x => x.name === name);
    if (!b) out.push(b = { name, idx: +l.groupIdx || 0, lines: [] });
    b.lines.push(l);
  });
  return out.sort((a, b) => a.idx - b.idx).map(b => ({ ...b, sub: b.lines.reduce((s, l) => s + (l.price || 0) * (l.qty || 1), 0) }));
}
function ItemLines({ items, keyOf }) {
  const parts = splitItems(items);
  const grouped = parts.length > 1 || (parts[0] && parts[0].name);
  return parts.map((p, pi) => (
    <div key={'g' + pi} className={grouped ? 'pgroup' : ''}>
      {grouped && <div className="pg-h"><span><IcoUser size={15} /> {p.name || `Pedido ${pi + 1}`}</span><b>{money(p.sub)}</b></div>}
      {p.lines.map((l, i) => (
        <div key={keyOf ? keyOf(l, i) : i} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, padding: '3px 0' }}>
          <span>{l.qty}× {l.title || l.itemName}{l.note ? <span className="muted"> — {l.note}</span> : null}<LineDetails l={l} /></span>
          <span style={{ whiteSpace: 'nowrap' }}>{money(l.price * l.qty)}</span>
        </div>
      ))}
    </div>
  ));
}

// ¿Se puede pedir hoy? Devuelve también la etiqueta a mostrar.
function itemState(it, cfg, today) {
  if (it.special && !(cfg.special && cfg.special.active && cfg.special.id === it.id)) return { ok: false, tag: 'Ya no está disponible', cls: 'red' };
  if ((cfg.soldOut || []).includes(it.id)) return { ok: false, tag: 'Agotado hoy', cls: 'red' };
  if (it.days && !it.days.includes(today)) return { ok: false, tag: daysLabel(it.days), cls: 'amber' };
  if (!(it.p > 0)) return { ok: false, inquire: true, tag: 'Precio a consultar', cls: 'amber' };
  return { ok: true, tag: it.days ? daysLabel(it.days) : null, cls: 'green' };
}

function isStoreOpen(cfg) {
  if (!cfg.acceptingOrders) return false;
  const m = nowMin();
  return m >= toMin(cfg.opensAt) && m < toMin(cfg.closesAt);
}

/* ═══ Estados del pedido (los escribe el POS) ═══════════════════════════ */
const ACTIVE_STATUSES = ['pending', 'accepting', 'awaiting_payment', 'accepted', 'preparing', 'quality_check', 'ready', 'on_the_way', 'arrived'];
const STEP_IDX = { pending: 0, accepting: 0, accepted: 1, preparing: 2, quality_check: 3, ready: 4, on_the_way: 4 };
// A domicilio hay un paso más ("Llegó tu pedido") que para recoger.
const stepIndex = o => o.status === 'arrived' ? 5
  : o.status === 'delivered' ? (o.type === 'pickup' ? 5 : 6)
  : (STEP_IDX[o.status] ?? 0);
const isTransfer = o => !!(o && o.payment && o.payment.method === 'transferencia');
// Barra de avance: con transferencia hay un paso más ("Pago") entre Aceptado y Cocina.
function progressSteps(o) {
  const del = o.type === 'delivery';
  const steps = del ? ['Recibido', 'Aceptado', 'Cocina', 'Calidad', 'En camino', 'Llegó', 'Entregado']
                    : ['Recibido', 'Aceptado', 'Cocina', 'Calidad', 'Listo', 'Entregado'];
  const base = stepIndex(o);
  if (!isTransfer(o)) return { steps, idx: base };
  steps.splice(2, 0, 'Pago');
  if (o.status === 'awaiting_payment') return { steps, idx: 2 };
  if (o.status === 'pending' || o.status === 'accepting') return { steps, idx: 0 };
  if (o.status === 'accepted') return { steps, idx: 3 };
  return { steps, idx: base + 1 };
}
function statusLabel(o) {
  switch (o.status) {
    case 'awaiting_payment':
      return o.payStatus === 'review' ? 'Verificando tu pago' : o.payStatus === 'mismatch' ? 'Revisa tu comprobante' : 'Esperando tu pago';
    case 'pending': case 'accepting': return 'Por confirmar';
    case 'accepted':   return 'Confirmado';
    case 'preparing':  return 'En preparación';
    case 'quality_check': return 'Revisión de calidad';
    case 'ready':      return o.type === 'pickup' ? 'Listo para recoger' : 'Validado, sale pronto';
    case 'on_the_way': return 'En camino';
    case 'arrived':    return 'Llegó tu pedido';
    case 'delivered':  return 'Entregado';
    case 'rejected':   return 'No aceptado';
    case 'cancelled':  return 'Cancelado';
    default:           return o.status;
  }
}
function headline(o) {
  switch (o.status) {
    case 'pending': case 'accepting':
      return o._pending ? 'Enviando tu pedido…' : 'Esperando confirmación del restaurante';
    case 'awaiting_payment':
      return o.payStatus === 'review' ? 'Estamos verificando tu pago'
        : o.payStatus === 'mismatch' ? 'Tu comprobante no coincide' : '¡Pedido aceptado! Ya puedes transferir';
    case 'accepted':   return isTransfer(o) && o.payStatus === 'confirmed' ? '¡Pago confirmado!' : isTransfer(o) && o.payStatus === 'not_reflected' ? '¡Comprobante verificado!' : '¡Pedido confirmado!';
    case 'preparing':  return 'Estamos preparando tu pedido';
    case 'quality_check': return 'Estamos revisando que todo esté perfecto';
    case 'ready':      return o.type === 'pickup' ? '¡Tu pedido está listo! Pasa por él' : 'Tu pedido pasó la revisión y sale pronto';
    case 'on_the_way': return 'Tu pedido va en camino';
    case 'arrived':    return '¡Llegó tu pedido! Tu repartidor está afuera';
    case 'delivered':  return '¡Buen provecho!';
    case 'rejected':   return 'No pudimos tomar tu pedido';
    case 'cancelled':  return 'Tu pedido fue cancelado';
    default:           return statusLabel(o);
  }
}
function subline(o) {
  switch (o.status) {
    case 'pending': case 'accepting': return 'En cuanto el restaurante lo confirme, te avisamos aquí.';
    case 'awaiting_payment':
      return o.payStatus === 'review' ? 'En cuanto confirmemos el depósito, tu pedido entra a cocina.'
        : o.payStatus === 'mismatch' ? (o.payMismatchReason ? `Motivo: ${o.payMismatchReason}. ` : '') + 'Sube otro comprobante para continuar.'
        : 'Tu pedido entra a cocina en cuanto confirmemos tu transferencia.';
    case 'accepted':   return 'Ya lo tenemos. En unos momentos entra a cocina.';
    case 'preparing':  return 'Cocina está trabajando en tu pedido.';
    case 'quality_check': return o.type === 'pickup' ? 'Cocina ya lo terminó. Revisamos presentación y empaque.' : 'Cocina ya lo terminó. En cuanto pase la revisión, sale a tu casa.';
    case 'ready':      return o.type === 'pickup' ? 'Te esperamos en el restaurante.' : 'Tu repartidor lo recoge en un momento.';
    case 'on_the_way': return 'Tu repartidor ya va hacia tu domicilio.';
    case 'arrived':    return 'Sal a recibirlo, tu repartidor te espera.';
    case 'delivered':  return 'Gracias por pedir en Xocoxtly.';
    default:           return '';
  }
}
// Saludo según la hora local del teléfono.
function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
}
const firstName = n => String(n || '').trim().split(/\s+/)[0] || '';

// Íconos de línea (heredan el color del texto).
function Ico({ d, size = 20, sw = 1.8, children }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d ? <path d={d} /> : children}</svg>
  );
}
const IcoPlus    = p => <Ico {...p} sw={2.2} d="M12 5v14M5 12h14" />;
const IcoReceipt = p => <Ico {...p}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></Ico>;
const IcoSearch  = p => <Ico {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Ico>;
const IcoBowl    = p => <Ico {...p}><path d="M3 12h18a9 9 0 0 1-18 0z" /><path d="M8 8c0-1.5 1-2 1-3.5M12 8c0-1.5 1-2 1-3.5M16 8c0-1.5 1-2 1-3.5" /></Ico>;
const IcoArrow   = p => <Ico {...p} d="M5 12h14M13 6l6 6-6 6" />;
const IcoCheck   = p => <Ico {...p}><circle cx="11" cy="11" r="6" /><path d="m20 20-4.2-4.2M9 11l1.6 1.6L13.5 9.5" /></Ico>;
const IcoClock   = p => <Ico {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Ico>;
const IcoFire    = p => <Ico {...p} d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-3.8 2.5-5 .5 1.5 1.2 2.3 2 2.5C11 8 11.5 5.5 12 3z" />;
const IcoBike    = p => <Ico {...p}><circle cx="6" cy="17" r="3" /><circle cx="18" cy="17" r="3" /><path d="M6 17h5l3-7h3M14 10l-2-3H9" /></Ico>;
const IcoHome    = p => <Ico {...p} d="M4 11l8-7 8 7v9H4zM10 20v-5h4v5" />;
const IcoX       = p => <Ico {...p} d="M6 6l12 12M18 6L6 18" />;
const IcoCash    = p => <Ico {...p}><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6.5 9.5v.01M17.5 14.5v.01" /></Ico>;
const IcoCopy    = p => <Ico {...p}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></Ico>;
const IcoUpload  = p => <Ico {...p} d="M12 16V4M7 9l5-5 5 5M4 20h16" />;
const IcoUser    = p => <Ico {...p}><circle cx="12" cy="8" r="3.5" /><path d="M5 20c1.2-3.6 3.8-5.5 7-5.5s5.8 1.9 7 5.5" /></Ico>;
const IcoTick    = p => <Ico {...p} sw={p.sw || 2.2} d="M5 12.5l4.5 4.5L19 7.5" />;
function statusIcon(o) {
  switch (o.status) {
    case 'awaiting_payment': return <IcoCash size={22} />;
    case 'pending': case 'accepting': case 'accepted': return <IcoClock size={22} />;
    case 'preparing': return <IcoFire size={22} />;
    case 'quality_check': return <IcoCheck size={22} />;
    case 'ready': case 'on_the_way': return <IcoBike size={22} />;
    case 'arrived': case 'delivered': return <IcoHome size={22} />;
    default: return <IcoX size={22} />;
  }
}

// Totales: antes de aceptar, el envío está por confirmar; después se usan los del POS.
function orderTotals(o) {
  const sub = o.finalSubtotal != null ? o.finalSubtotal : o.subtotal || 0;
  const env = o.deliveryCost != null ? o.deliveryCost : (o.type === 'pickup' ? 0 : null);
  const iva = (o.ivaApplied != null ? o.ivaApplied : o.invoice) ? round2((sub + (env || 0)) * IVA_RATE) : 0;
  return { sub, env, iva, total: round2(sub + (env || 0) + iva) };
}

/* ═══ Ubicación ═══════════════════════════════════════════════════════ */
const validLoc = l => !!l && typeof l.lat === 'number' && typeof l.lng === 'number' && Math.abs(l.lat) <= 90 && Math.abs(l.lng) <= 180;
const mapsPointUrl = l => `https://www.google.com/maps/search/?api=1&query=${l.lat},${l.lng}`;

function getPosition() {
  return new Promise((res, rej) => {
    if (!('geolocation' in navigator)) return rej(new Error('Tu navegador no permite obtener la ubicación. Mueve el mapa a mano.'));
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      e => rej(new Error(e.code === 1 ? 'No diste permiso de ubicación. Actívalo en tu navegador o mueve el mapa a mano.'
        : e.code === 3 ? 'Tardó demasiado en encontrar tu ubicación. Intenta de nuevo o mueve el mapa.'
        : 'No pudimos obtener tu ubicación. Mueve el mapa a mano.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  });
}

// Carga Google Maps solo cuando el cliente abre el mapa (cada carga cuenta para la cuota).
let gmapsPromise = null;
function loadGoogleMaps() {
  if (window.google && google.maps && google.maps.importLibrary) return Promise.resolve();
  if (gmapsPromise) return gmapsPromise;
  gmapsPromise = new Promise((resolve, reject) => {
    window.__xoGmapsReady = () => resolve();
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GMAPS_KEY)}&v=weekly&loading=async&callback=__xoGmapsReady&language=es&region=MX`;
    s.async = true;
    s.onerror = () => { gmapsPromise = null; reject(new Error('No se pudo cargar el mapa. Revisa tu conexión.')); };
    document.head.appendChild(s);
  });
  return gmapsPromise;
}

/* ═══ Datos: Firebase o demostración ══════════════════════════════════ */
function makeFirebaseApi() {
  if (!firebase.apps.length) firebase.initializeApp(FB_CFG);
  const db = firebase.firestore();
  const ts = () => firebase.firestore.FieldValue.serverTimestamp();
  return {
    demo: false,
    // Imagen publicitaria: documento aparte para no descargarla cada vez que cambian los agotados.
    watchBanner(cb) {
      return db.collection(CONFIG_COL).doc('online_banner').onSnapshot(
        s => cb(s.exists ? s.data() : null), e => { console.warn('[Xocoxtly] banner:', e.message); cb(null); });
    },
    watchConfig(cb) {
      return db.collection(CONFIG_COL).doc(CONFIG_DOC).onSnapshot(
        s => cb({ ...DEFAULT_CFG, ...(s.exists ? s.data() : {}) }),
        e => { console.warn('[Xocoxtly] config:', e.message); cb({ ...DEFAULT_CFG, _error: true }); });
    },
    // Devuelve el id de inmediato: el pedido se sigue aunque la red tarde en confirmar.
    createOrder(data) {
      const ref = db.collection(ORDERS_COL).doc();
      const done = ref.set({ ...data, createdAt: ts(), updatedAt: ts() });
      return { id: ref.id, done };
    },
    // Comprobante de transferencia: va en su propio documento (la imagen pesa) y el pedido
    // solo cambia a "verificando". El POS es quien confirma el pago.
    async uploadProof(o, proof) {
      const n = (+o.proofCount || 0) + 1;
      await db.collection('payment_proofs').doc(o.id).set({ ...proof, n, orderCode: o.code, uploadedAt: ts() });
      await db.collection(ORDERS_COL).doc(o.id).update({ payStatus: 'review', proofCount: n, proofAt: ts(), updatedAt: ts() });
    },
    watchOrder(id, cb) {
      return db.collection(ORDERS_COL).doc(id).onSnapshot(
        s => cb(s.exists ? { id: s.id, ...s.data({ serverTimestamps: 'estimate' }), _pending: s.metadata.hasPendingWrites } : null),
        e => { console.warn('[Xocoxtly] pedido:', e.message); cb(null); });
    },
  };
}

function makeDemoApi() {
  const orders = {}, subs = {};
  const cfg = { ...DEFAULT_CFG, opensAt: '00:00', closesAt: '23:59', whatsapp: '',
    transferInfo: 'Si prefieres, también puedes enviarnos el comprobante por WhatsApp.',
    bankName: 'Banco de ejemplo', clabe: '012180001234567891', bankHolder: 'Xocoxtly', payWindowMin: 15,
    notice: 'Hoy: café de olla de cortesía en pedidos mayores a $200', soldOut: ['ju07', 'ju08'],
    special: { active: true, id: 'esp_demo', name: 'Enfrijoladas de cecina', price: 95,
      ingredients: ['Cecina', 'Frijoles', 'Crema', 'Queso', 'Cebolla'], extras: [{ name: 'Aguacate', cost: 10 }, { name: 'Huevo', cost: 10 }] } };
  let seq = 41;
  const emit = id => (subs[id] || new Set()).forEach(f => f(orders[id] ? { ...orders[id] } : null));
  const patch = (id, p) => { orders[id] = { ...orders[id], ...p, updatedAt: new Date() }; emit(id); };
  return {
    demo: true,
    watchConfig(cb) { cb(cfg); return () => {}; },
    watchBanner(cb) { cb(null); return () => {}; },
    createOrder(data) {
      const id = 'demo-' + Date.now();
      orders[id] = { id, ...data, createdAt: new Date(), updatedAt: new Date() };
      const del = data.type === 'delivery';
      const env = del ? 30 : 0, sub = data.subtotal;
      const iva = data.invoice ? round2((sub + env) * IVA_RATE) : 0;
      const totals = { deliveryCost: env, ivaApplied: !!data.invoice, finalSubtotal: sub, finalTotal: round2(sub + env + iva) };
      if (data.payment && data.payment.method === 'transferencia') {
        // Demo: se queda esperando el comprobante; al subirlo, el "asesor" lo confirma en 5 s.
        setTimeout(() => patch(id, { status: 'awaiting_payment', payStatus: 'awaiting', payDeadline: Date.now() + 15 * 60000, ...totals }), 3000);
        return { id, done: Promise.resolve() };
      }
      const plan = [
        [4000, { status: 'accepted', orderNumber: String(seq++).padStart(3, '0'), ...totals }],
        [6000, { status: 'preparing' }],
        [6000, { status: 'quality_check' }],
        [6000, { status: 'ready' }],
        ...(del ? [[5000, { status: 'on_the_way' }], [5000, { status: 'arrived' }]] : []),
        [6000, { status: 'delivered', active: false }],
      ];
      let t = 0; plan.forEach(([ms, p]) => { t += ms; setTimeout(() => patch(id, p), t); });
      return { id, done: Promise.resolve() };
    },
    async uploadProof(o, proof) {
      patch(o.id, { payStatus: 'review', proofCount: (+o.proofCount || 0) + 1, _proof: proof.image });
      setTimeout(() => {
        patch(o.id, { status: 'accepted', payStatus: 'confirmed', orderNumber: String(seq++).padStart(3, '0') });
        [[6000, { status: 'preparing' }], [6000, { status: 'quality_check' }], [6000, { status: 'ready' }]]
          .reduce((t, [ms, p]) => { setTimeout(() => patch(o.id, p), t + ms); return t + ms; }, 0);
      }, 5000);
    },
    watchOrder(id, cb) {
      (subs[id] || (subs[id] = new Set())).add(cb);
      cb(orders[id] ? { ...orders[id] } : null);
      return () => subs[id].delete(cb);
    },
  };
}

let api = null, apiError = null;
try {
  if (DEMO) api = makeDemoApi();
  else if (typeof firebase === 'undefined') apiError = 'No se pudo cargar la conexión con el restaurante.';
  else api = makeFirebaseApi();
} catch (e) { apiError = e.message; }

/* ═══ Hooks ═══════════════════════════════════════════════════════════ */
function useMinuteTick() {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set(x => x + 1), 30000); return () => clearInterval(t); }, []);
}

/* ═══ Perfil del cliente: ID único y aviso de privacidad ═══════════════ */
// El ID se crea una sola vez en el teléfono y nunca cambia al editar el perfil. Viaja en cada pedido
// (customer.id) para que el restaurante identifique al cliente aunque cambie su nombre o teléfono.
// En otro teléfono se puede recuperar escribiéndolo en "Mi perfil".
const PRIVACY_VERSION = '2026-12';            // súbelo cuando cambie el aviso: se vuelve a pedir la aceptación
const PRIVACY_URL = '/privacidad.html';
const ID_ALPHA = 'ACDEFGHJKMNPQRTUVWXY23456789'; // sin 0/O ni 1/I/L para dictarlo sin confusiones
const ID_RE = /^XC-[ACDEFGHJKMNPQRTUVWXY2-9]{8}$/;
function newCustomerId() {
  const a = new Uint32Array(8);
  (window.crypto || window.msCrypto).getRandomValues(a);
  return 'XC-' + Array.from(a, n => ID_ALPHA[n % ID_ALPHA.length]).join('');
}
function normId(v) {
  const t = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^XC/, '');
  return 'XC-' + t;
}
const fmtId = id => String(id || '').replace(/^(XC-)(\w{4})(\w{4})$/, '$1$2 $3');

function useStored(key, initial, persist = true) {
  const [v, setV] = useState(() => persist ? ls.get(key, initial) : initial);
  useEffect(() => { if (persist) ls.set(key, v); }, [key, v, persist]);
  return [v, setV];
}

// Sigue en vivo los pedidos de este dispositivo y avisa cuando cambian de estado.
function useMyOrders(ids, onChange) {
  const [map, setMap] = useState({});
  const prev = useRef({});
  const cbRef = useRef(onChange); cbRef.current = onChange;
  const key = ids.slice(0, MAX_TRACKED).join('|');
  useEffect(() => {
    if (!api) return;
    const unsubs = ids.slice(0, MAX_TRACKED).map(id => api.watchOrder(id, doc => {
      setMap(m => ({ ...m, [id]: doc }));
      if (!doc) return;
      // También avisa cuando cambia el pago (confirmado, no coincide…), salvo el envío del propio cliente.
      const before = prev.current[id];
      prev.current[id] = { st: doc.status, pay: doc.payStatus || '' };
      if (!before) return;
      const payChanged = before.pay !== (doc.payStatus || '') && doc.payStatus !== 'review';
      if (payChanged || before.st !== doc.status) cbRef.current(doc, payChanged);
    }));
    return () => unsubs.forEach(u => { try { u(); } catch {} });
  }, [key]);
  return map;
}

/* ═══ Avisos ══════════════════════════════════════════════════════════ */
// Avisos de pago (cuando el asesor resuelve el comprobante).
function payNotice(o) {
  switch (o.payStatus) {
    case 'confirmed':     return { title: 'Pago confirmado', body: '¡Recibimos tu transferencia! Gracias.' };
    case 'not_reflected': return { title: 'Comprobante verificado', body: 'Tu comprobante es válido; ya preparamos tu pedido mientras se refleja el depósito.' };
    case 'pending':       return { title: 'Pago en verificación', body: 'Ya preparamos tu pedido mientras terminamos de verificar tu transferencia.' };
    case 'mismatch':      return { title: 'Revisa tu comprobante', body: (o.payMismatchReason ? o.payMismatchReason + '. ' : '') + 'Sube otro comprobante para continuar.' };
    case 'unpaid':        return { title: 'No vemos tu transferencia', body: 'Por favor ten listo tu pago al recibir tu pedido o escríbenos.' };
    default:              return null;
  }
}
function notifyStatus(o, pn) {
  const title = `Xocoxtly · ${pn ? pn.title : statusLabel(o)}`;
  const body = `${pn ? pn.body : headline(o)} (pedido ${o.code})`;
  try { if (navigator.vibrate) navigator.vibrate([200, 80, 200]); } catch {}
  if (document.visibilityState === 'visible') return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const opts = { body, icon: '/icon-192.png', badge: '/icon-192.png', tag: 'xo-' + o.id, renotify: true,
                 data: { url: `${location.origin}/#/pedido/${o.id}` } };
  const reg = window.__swReg;
  if (reg && reg.showNotification) reg.showNotification(title, opts).catch(() => {});
  else { try { new Notification(title, opts); } catch {} }
}

/* ═══ Componentes pequeños ═════════════════════════════════════════════ */
function Toast({ msg }) {
  return <div className={'toast' + (msg ? ' show' : '')}>{msg}</div>;
}

function Overlay({ onClose, children }) {
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prevOverflow; };
  }, []);
  return (
    <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet"><div className="grab" />{children}</div>
    </div>
  );
}

function Qty({ value, onChange, min = 1, small }) {
  return (
    <div className={'qty' + (small ? ' sm' : '')}>
      <button aria-label="Menos" onClick={() => onChange(Math.max(min, value - 1))}>−</button>
      <b>{value}</b>
      <button aria-label="Más" onClick={() => onChange(Math.min(30, value + 1))}>+</button>
    </div>
  );
}

function Totals({ sub, env, iva, total, type, pendingEnv }) {
  return (
    <div className="sum">
      <div><span>Subtotal</span><span>{money(sub)}</span></div>
      {type === 'delivery' && (
        <div><span>Envío</span><span>{env == null || pendingEnv ? <span className="muted">Lo confirma el restaurante</span> : money(env)}</span></div>
      )}
      {iva > 0 && <div><span>IVA 16% (factura)</span><span>{money(iva)}</span></div>}
      <div className="grand"><span>Total{type === 'delivery' && (env == null || pendingEnv) ? ' sin envío' : ''}</span><span>{money(total)}</span></div>
    </div>
  );
}

/* ═══ Menú ════════════════════════════════════════════════════════════ */
function SpecialCard({ cfg, today, onPick }) {
  const it = syncSpecial(cfg);
  if (!it) return null;
  const st = itemState(it, cfg, today);
  return (
    <button className={'special' + (st.ok ? '' : ' off')} onClick={() => onPick(it.id)}
      aria-label={`Platillo especial: ${it.title}, ${money(it.p)}`}>
      <span className="badge"><Ico size={13} sw={2} d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6L3.4 9.3l6-.7z" />Platillo especial</span>
      <b>{it.title}</b>
      {it.desc && <small>{it.desc}</small>}
      <span className="foot-row">
        <span className="price">{money(it.p)}</span>
        {st.ok ? <span className="plus"><IcoPlus size={16} /></span> : <span className={'tag ' + st.cls}>{st.tag}</span>}
      </span>
    </button>
  );
}

function MenuView({ cfg, open, mode, setMode, onPick, today, name, banner }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const stickyRef = useRef(null), listRef = useRef(null), chipsRef = useRef(null);
  // Al cambiar de categoría la vista se queda en el menú: si ya bajaste, la lista
  // empieza justo debajo de la barra de búsqueda y categorías (no se va hasta arriba).
  const pickCat = (id, btn) => {
    setCat(id);
    if (btn && btn.scrollIntoView) btn.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    requestAnimationFrame(() => {
      const st = stickyRef.current, lr = listRef.current;
      if (!st || !lr) return;
      const stuckBottom = (parseFloat(getComputedStyle(st).top) || 0) + st.offsetHeight;
      const target = lr.getBoundingClientRect().top + window.scrollY - stuckBottom - 4;
      if (window.scrollY > target) window.scrollTo({ top: target });
    });
  };
  const words = normTxt(q).split(/\s+/).filter(Boolean);

  const groups = useMemo(() => {
    const match = (it, c) => {
      if (!words.length) return true;
      const hay = normTxt(`${it.title} ${it.desc || ''} ${it.sub || ''} ${c.name}`);
      return words.every(w => hay.includes(w));
    };
    return MENU
      .filter(c => words.length || cat === 'all' || c.id === cat)
      .map(c => ({ c, items: c.items.filter(it => match(it, c)) }))
      .filter(g => g.items.length);
  }, [q, cat]);
  const total = groups.reduce((s, g) => s + g.items.length, 0);

  return (
    <>
      <div className="greet">
        <div className="tx">
          <small>{open ? `Abierto · hasta ${fmt12(cfg.closesAt)}` : cfg.acceptingOrders ? `Cerrado · abrimos ${fmt12(cfg.opensAt)}` : 'Pedidos en línea pausados'}</small>
          <h1>{greeting()}{firstName(name) ? `, ${firstName(name)}` : ''}</h1>
          <p>{firstName(name) ? '¿Qué se te antoja hoy?' : 'Bienvenido a Xocoxtly. ¿Qué se te antoja hoy?'}</p>
        </div>
        <div className="ic"><IcoBowl size={32} sw={1.6} /></div>
      </div>
      {cfg.notice && <div className="notice info">{cfg.notice}</div>}
      {banner && banner.active && typeof banner.image === 'string' && banner.image.startsWith('data:image/') && (
        <img className="promo" src={banner.image} alt={banner.alt || 'Promoción de Xocoxtly'}
          width={banner.width || undefined} height={banner.height || undefined} />
      )}
      <SpecialCard cfg={cfg} today={today} onPick={onPick} />
      {!open && (
        <div className="notice warn">
          {cfg.acceptingOrders
            ? <>Por ahora no estamos recibiendo pedidos. Horario: {fmt12(cfg.opensAt)} a {fmt12(cfg.closesAt)}. Puedes ver el menú y armar tu pedido.</>
            : <>Por el momento no estamos recibiendo pedidos en línea. Puedes ver el menú.</>}
        </div>
      )}
      <div className="seg">
        <button className={mode === 'delivery' ? 'on' : ''} onClick={() => setMode('delivery')}>A domicilio</button>
        <button className={mode === 'pickup' ? 'on' : ''} onClick={() => setMode('pickup')}>Para recoger</button>
      </div>
      <div className="sticky-tools" ref={stickyRef}>
        <div className="search">
          <IcoSearch size={18} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="¿Qué se te antoja?" aria-label="Buscar en el menú" enterKeyHint="search" />
        </div>
        {!words.length && (
          <div className="chips" ref={chipsRef}>
            <button className={'chip' + (cat === 'all' ? ' on' : '')} onClick={e => pickCat('all', e.currentTarget)}>Todo</button>
            {MENU.map(c => (
              <button key={c.id} className={'chip' + (cat === c.id ? ' on' : '')} onClick={e => pickCat(c.id, e.currentTarget)}>
                {c.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div ref={listRef} />
      {words.length > 0 && <p className="muted" style={{ fontSize: 13, margin: '8px 2px 0' }}>{total} resultado{total === 1 ? '' : 's'}</p>}
      {groups.length === 0 && <div className="empty"><div className="e">🔎</div>No encontramos “{q}”. Prueba con otra palabra.</div>}

      {groups.map(({ c, items }) => {
        let lastSub = null;
        return (
          <section key={c.id}>
            <h2 className="cat-h">{c.name}</h2>
            <div className="list">
              {items.map(it => {
                const st = itemState(it, cfg, today);
                const showSub = it.sub && it.sub !== lastSub; lastSub = it.sub || lastSub;
                return (
                  <React.Fragment key={it.id}>
                    {showSub && <div className="sub-h">{it.sub}</div>}
                    <button className={'item' + (st.ok || st.inquire ? '' : ' off')} onClick={() => onPick(it.id)}
                      aria-label={`${it.title}${it.p > 0 ? ', ' + money(it.p) : ''}${st.tag ? ', ' + st.tag : ''}`}>
                      <div className="info">
                        <b>{it.title}</b>
                        {it.desc && <small>{it.desc}</small>}
                        {st.tag && <div className="row"><span className={'tag ' + st.cls}>{st.tag}</span></div>}
                      </div>
                      <div className="foot-row">
                        {it.p > 0 ? <span className="price">{money(it.p)}</span> : <span />}
                        {st.ok ? <span className="plus"><IcoPlus size={16} /></span> : st.inquire ? <span className="inq">Consultar</span> : null}
                      </div>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </section>
        );
      })}
      <p className="foot">Xocoxtly · Sabor, Tradición y Calidad<br /><a href={PRIVACY_URL} target="_blank" rel="noopener" style={{ color: 'inherit' }}>Aviso de privacidad</a> · <a href="/terminos.html" target="_blank" rel="noopener" style={{ color: 'inherit' }}>Términos</a><br /><span style={{ opacity: .6, fontSize: 11 }}>versión {APP_VERSION}</span></p>
    </>
  );
}

function ItemSheet({ it, cfg, today, onAdd, onClose, groupName }) {
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const custom = CUSTOM_BY_ID[it.id] || null;
  const [picks, setPicks] = useState({});          // { Salsa: 'Verdes' }
  const [removed, setRemoved] = useState([]);      // ['Cebolla']
  const [extraIds, setExtraIds] = useState([]);    // ['aguacate']
  const [conTodo, setConTodo] = useState(false);    // chilaquiles: "con todo"
  const [included, setIncluded] = useState([]);     // chilaquiles: ingredientes elegidos uno por uno
  const [tried, setTried] = useState(false);
  const st = itemState(it, cfg, today);
  const choice = /elige|al gusto|1 ingrediente|2 ingredientes|3 ingredientes/i.test(`${it.title} ${it.desc || ''}`);
  const extras = custom ? custom.extras.filter(e => extraIds.includes(e.id)) : [];
  const extraCost = extras.reduce((s, e) => s + e.cost, 0);
  const unit = it.p + extraCost;
  const missing = custom ? custom.choices.filter(c => !picks[c.label]) : [];
  const toggle = (arr, set, v) => set(arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v]);
  const stepMode = !!(custom && custom.conTodo);      // ingredientes condicionados a elegir primero la salsa
  const unlocked = !stepMode || missing.length === 0;
  const inc = conTodo ? custom.base : (custom ? custom.base.filter(b => included.includes(b)) : []);
  const pickIngredient = b => {
    if (conTodo) { setConTodo(false); setIncluded(custom.base.filter(x => x !== b)); return; }
    const next = included.includes(b) ? included.filter(x => x !== b) : [...included, b];
    if (next.length === custom.base.length) { setConTodo(true); setIncluded([]); } else setIncluded(next);
  };
  const add = () => {
    if (missing.length) { setTried(true); return; }
    onAdd(it, qty, note.trim(), custom ? {
      choices: custom.choices.map(c => ({ label: c.label, value: picks[c.label] })),
      removed: stepMode ? custom.base.filter(b => !inc.includes(b)) : custom.base.filter(b => removed.includes(b)),
      ...(stepMode ? { conTodo, included: inc } : {}),
      extras: extras.map(e => ({ id: e.id, name: e.name, cost: e.cost })),
      extraCost,
    } : null);
  };
  return (
    <Overlay onClose={onClose}>
      <div className="hero">{it.cat.e}</div>
      <h3>{it.title}</h3>
      {it.desc && <p className="muted" style={{ marginTop: 4, fontSize: 14.5, lineHeight: 1.45 }}>{it.desc}</p>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
        {it.p > 0 && <span className="price" style={{ fontSize: 18 }}>{money(it.p)}</span>}
        {st.tag && <span className={'tag ' + st.cls}>{st.tag}</span>}
      </div>
      {st.ok ? (
        <>
          {custom && custom.choices.map(c => (
            <div className="opt" key={c.label}>
              <div className="opt-h"><b>{c.label}</b><span className={'req' + (tried && !picks[c.label] ? ' miss' : '')}>Elige una</span></div>
              <div className="pills" role="radiogroup" aria-label={c.label}>
                {c.options.map(o => (
                  <button key={o} role="radio" aria-checked={picks[c.label] === o} className={'pill' + (picks[c.label] === o ? ' on' : '')}
                    onClick={() => setPicks(p => ({ ...p, [c.label]: o }))}>{o}</button>
                ))}
              </div>
            </div>
          ))}

          {stepMode && !unlocked && (
            <div className="locked">Primero elige {missing.map(c => c.label.toLowerCase()).join(' y ')}; después escoges tus ingredientes y extras.</div>
          )}

          {stepMode && unlocked && (
            <div className="opt">
              <div className="opt-h"><b>Ingredientes</b><span>Ya vienen en el precio</span></div>
              <button role="checkbox" aria-checked={conTodo} className={'todo' + (conTodo ? ' on' : '')}
                onClick={() => { setConTodo(!conTodo); setIncluded([]); }}>
                <span className="box">{conTodo && <IcoTick size={15} sw={2.6} />}</span>
                <span className="tx"><b>Con todo</b><small>{custom.base.join(', ').toLowerCase()}</small></span>
              </button>
              <p className="hint" style={{ margin: '10px 0 8px' }}>{conTodo ? 'Llevan todos los ingredientes. Toca uno si quieres quitarlo.' : 'O elige solo los que quieras:'}</p>
              <div className="pills">
                {custom.base.map(b => {
                  const on = inc.includes(b);
                  return (
                    <button key={b} aria-pressed={on} className={'pill pick' + (on ? ' on' : '')} onClick={() => pickIngredient(b)}>
                      {on ? <IcoTick size={14} /> : <IcoPlus size={13} />}{b}
                    </button>
                  );
                })}
              </div>
              {!conTodo && inc.length === 0 && <p className="hint" style={{ marginTop: 8 }}>Si no eliges ninguno, van solos con la salsa.</p>}
            </div>
          )}

          {!stepMode && custom && custom.base.length > 0 && (
            <div className="opt">
              <div className="opt-h"><b>Ingredientes incluidos</b><span>Ya vienen en el precio</span></div>
              <p className="hint" style={{ marginTop: 0 }}>Toca un ingrediente para quitarlo.</p>
              <div className="pills">
                {custom.base.map(b => {
                  const off = removed.includes(b);
                  return (
                    <button key={b} aria-pressed={!off} className={'pill base' + (off ? ' off' : '')} onClick={() => toggle(removed, setRemoved, b)}>
                      {off ? <IcoX size={14} sw={2.2} /> : <IcoTick size={14} />}{off ? 'Sin ' + b.toLowerCase() : b}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {unlocked && custom && custom.extras.length > 0 && (
            <div className="opt">
              <div className="opt-h"><b>Extras</b><span className="cost">Costo adicional</span></div>
              <div className="xnote">Cada ingrediente extra tiene un <b>costo adicional</b> que se suma al precio del producto.</div>
              <div className="xlist">
                {custom.extras.map(e => {
                  const on = extraIds.includes(e.id);
                  return (
                    <button key={e.id} role="checkbox" aria-checked={on} className={'xrow' + (on ? ' on' : '')} onClick={() => toggle(extraIds, setExtraIds, e.id)}>
                      <span className="box">{on && <IcoTick size={14} sw={2.6} />}</span>
                      <span className="nm">{e.name}</span>
                      <span className="pr">+{money(e.cost)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <label className="lbl">{choice ? 'Tu elección e indicaciones' : 'Indicaciones para cocina'} <em>(opcional)</em></label>
          <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} maxLength={160}
            placeholder={choice ? 'Ej. aderezo de mango, semilla de girasol' : 'Ej. salsa aparte, bien dorado'} />

          {custom && (
            <div className="sum" style={{ marginTop: 14 }}>
              <div><span>Precio del producto</span><span>{money(it.p)}</span></div>
              {extras.map(e => <div key={e.id} className="xline"><span>+ {e.name}</span><span>{money(e.cost)}</span></div>)}
              {extras.length > 0 && <div style={{ fontWeight: 700 }}><span>Por pieza</span><span>{money(unit)}</span></div>}
            </div>
          )}
          {tried && missing.length > 0 && <p className="err">Elige {missing.map(c => c.label.toLowerCase()).join(' y ')} para continuar.</p>}
          <div className="actions">
            <Qty value={qty} onChange={setQty} />
            <button className="btn" onClick={add}>{groupName ? `Agregar a ${groupName}` : 'Agregar'} · {money(unit * qty)}</button>
          </div>
        </>
      ) : st.inquire ? (
        <>
          <p className="hint" style={{ fontSize: 14 }}>El precio de este platillo cambia según el día. Pregúntanos antes de pedirlo.</p>
          {cfg.whatsapp
            ? <a className="btn block" style={{ textAlign: 'center', textDecoration: 'none' }} target="_blank" rel="noopener"
                href={waLink(cfg.whatsapp, `Hola, ¿cuál es el precio de hoy de ${it.title}?`)}>Preguntar por WhatsApp</a>
            : <p className="hint">También puedes escribirlo en las notas de tu pedido y te confirmamos.</p>}
        </>
      ) : (
        <p className="hint" style={{ fontSize: 14, marginTop: 12 }}>
          {st.tag === 'Agotado hoy' ? 'Se nos terminó por hoy. ¡Vuelve pronto!' : `Este platillo se prepara ${st.tag.replace('Solo ', 'solo los ')}.`}
        </p>
      )}
    </Overlay>
  );
}

function CartSheet({ cart, setCart, groups, setGroups, curGroup, setCurGroup, mode, open, onCheckout, onClose, say }) {
  const sub = cart.reduce((s, l) => s + l.price * l.qty, 0);
  const setQty = (key, q) => setCart(c => q <= 0 ? c.filter(l => l.key !== key) : c.map(l => l.key === key ? { ...l, qty: q } : l));
  useEffect(() => { if (!cart.length) onClose(); }, [cart.length]);
  const parts = splitCart(cart, groups);
  const multi = groups.length > 1;
  const addGroup = () => {
    const id = 'g' + Date.now().toString(36);
    setGroups(g => [...g, { id, name: '' }]);
    setCurGroup(id);
    onClose();
    say(`Ahora agregas productos al Pedido ${groups.length + 1}`);
  };
  const addHere = id => { setCurGroup(id); onClose(); };
  const removeGroup = p => {
    if (p.lines.length && !confirm(`¿Quitar ${p.label} y sus ${p.lines.length} producto(s)?`)) return;
    setCart(c => c.filter(l => (l.group || groups[0].id) !== p.g.id));
    const rest = groups.filter(g => g.id !== p.g.id);
    setGroups(rest.length ? rest : DEFAULT_GROUPS);
    if (curGroup === p.g.id) setCurGroup((rest[0] || DEFAULT_GROUPS[0]).id);
  };
  const rename = (id, name) => setGroups(gs => gs.map(g => g.id === id ? { ...g, name: name.slice(0, 30) } : g));
  const lineRow = l => (
    <div className="line" key={l.key}>
      <div className="t">
        <b>{l.title}</b>
        <LineDetails l={l} />
        {l.note && <i>“{l.note}”</i>}
        <small>{money(l.price)} c/u{l.extraCost > 0 ? ` (incluye ${money(l.extraCost)} de extras)` : ''}</small>
      </div>
      <Qty small value={l.qty} min={0} onChange={q => setQty(l.key, q)} />
    </div>
  );
  return (
    <Overlay onClose={onClose}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h3>{multi ? `Tus pedidos (${groups.length})` : 'Tu pedido'}</h3>
        <span className="muted" style={{ fontSize: 13.5 }}>{mode === 'delivery' ? 'A domicilio' : 'Para recoger'}</span>
      </div>
      {multi && <p className="hint" style={{ marginTop: 4 }}>Ponle nombre a cada pedido para que lo empaquemos por separado. Pagas todo junto.</p>}
      {!multi ? cart.map(lineRow) : parts.map(p => (
        <div key={p.g.id} className={'cgroup' + (p.g.id === curGroup ? ' cur' : '')}>
          <div className="cg-h">
            <IcoUser size={17} />
            <input value={p.g.name} onChange={e => rename(p.g.id, e.target.value)} placeholder={`Pedido ${p.idx + 1} · ¿para quién?`}
              aria-label={`Nombre del pedido ${p.idx + 1}`} maxLength={30} />
            <b>{money(p.sub)}</b>
          </div>
          {p.lines.length ? p.lines.map(lineRow) : <p className="hint" style={{ margin: '8px 0' }}>Aún sin productos.</p>}
          <div className="cg-a">
            <button className="link" onClick={() => addHere(p.g.id)}>＋ Agregar productos aquí</button>
            <button className="link danger" onClick={() => removeGroup(p)}>Quitar pedido</button>
          </div>
        </div>
      ))}
      <button className="btn block ghost" style={{ marginTop: 12 }} onClick={addGroup}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><IcoUser size={17} />Agregar otro pedido (para otra persona)</span>
      </button>
      <Totals sub={sub} env={mode === 'pickup' ? 0 : null} iva={0} total={sub} type={mode} />
      <p className="hint">Si necesitas factura, se agrega IVA (16%). Lo eliges en el siguiente paso.</p>
      <button className="btn block" disabled={!open} onClick={onCheckout}>{open ? 'Continuar' : 'Ahora estamos cerrados'}</button>
      <button className="link" style={{ width: '100%', marginTop: 6 }} onClick={onClose}>Seguir agregando</button>
    </Overlay>
  );
}

/* ═══ Selector de ubicación (pin fijo al centro, como en apps de reparto) ═══ */
function MapPicker({ initial, center, onConfirm, onClose }) {
  const boxRef = useRef(null);
  const mapRef = useRef(null);
  const gpsRef = useRef(null);      // última lectura de GPS
  const movedRef = useRef(false);   // ¿el cliente movió el mapa después del GPS?
  const [state, setState] = useState('loading');
  const [msg, setMsg] = useState('');
  const [locating, setLocating] = useState(false);

  const locate = async () => {
    setLocating(true); setMsg('');
    try {
      const p = await getPosition();
      gpsRef.current = p; movedRef.current = false;
      if (mapRef.current) { mapRef.current.panTo(p); mapRef.current.setZoom(18); }
      if (p.accuracy > 100) setMsg(`Tu GPS tiene poca precisión (±${p.accuracy} m). Mueve el mapa hasta tu puerta.`);
    } catch (e) { setMsg(e.message); }
    setLocating(false);
  };

  useEffect(() => {
    let cancelled = false;
    window.gm_authFailure = () => { setState('error'); setMsg('El mapa no está autorizado para este sitio. Avísale al restaurante.'); };
    loadGoogleMaps().then(async () => {
      const { Map } = await google.maps.importLibrary('maps');
      if (cancelled || !boxRef.current) return;
      const start = validLoc(initial) ? initial : validLoc(center) ? center : FALLBACK_CENTER;
      const map = new Map(boxRef.current, {
        center: start, zoom: validLoc(initial) ? 18 : validLoc(center) ? 15 : 10,
        gestureHandling: 'greedy', clickableIcons: false, disableDefaultUI: true,
        zoomControl: true, mapTypeControl: true,
        mapTypeControlOptions: { style: google.maps.MapTypeControlStyle.HORIZONTAL_BAR, position: google.maps.ControlPosition.TOP_LEFT },
      });
      map.addListener('dragstart', () => { movedRef.current = true; });
      mapRef.current = map;
      setState('ready');
      if (!validLoc(initial)) locate();
    }).catch(e => { if (!cancelled) { setState('error'); setMsg(e.message); } });
    return () => { cancelled = true; };
  }, []);

  const confirm = () => {
    const c = mapRef.current.getCenter();
    const gps = gpsRef.current;
    const fromGps = gps && !movedRef.current;
    onConfirm({
      lat: Math.round(c.lat() * 1e6) / 1e6, lng: Math.round(c.lng() * 1e6) / 1e6,
      accuracy: fromGps ? gps.accuracy : null, source: fromGps ? 'gps' : 'pin',
    });
  };

  return (
    <Overlay onClose={onClose}>
      <h3>¿Dónde te entregamos?</h3>
      <p className="hint" style={{ marginTop: 2 }}>Mueve el mapa hasta que el pin quede en tu puerta. Puedes cambiar a vista satélite.</p>
      <div className="mapwrap">
        <div ref={boxRef} className="map" />
        {state === 'ready' && <div className="pin" aria-hidden="true"><span /></div>}
        {state === 'loading' && <div className="map-msg">Cargando mapa…</div>}
        {state === 'error' && <div className="map-msg">{msg || 'No se pudo cargar el mapa.'}</div>}
      </div>
      {msg && state === 'ready' && <p className="hint" style={{ color: 'var(--amber)' }}>{msg}</p>}
      <div className="actions">
        <button className="btn ghost" style={{ flex: '0 0 auto' }} disabled={state !== 'ready' || locating} onClick={locate}>
          {locating ? 'Buscando…' : '📍 Mi ubicación'}
        </button>
        <button className="btn" disabled={state !== 'ready'} onClick={confirm}>Confirmar ubicación</button>
      </div>
    </Overlay>
  );
}

function LocationCard({ value, onChange, center }) {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const gpsOnly = async () => {          // sin llave de Maps: solo GPS
    setBusy(true); setMsg('');
    try { const p = await getPosition(); onChange({ ...p, source: 'gps' }); if (p.accuracy > 100) setMsg(`Precisión baja (±${p.accuracy} m). Si puedes, sal a un lugar abierto e intenta de nuevo.`); }
    catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const open = () => MAPS_ENABLED ? setPicking(true) : gpsOnly();
  return (
    <div className="card">
      <h4>📍 Ubicación en el mapa <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>(recomendado)</span></h4>
      {validLoc(value) ? (
        <>
          <p style={{ fontSize: 14, marginTop: 6, color: 'var(--lime-d)', fontWeight: 700 }}>
            ✓ Ubicación guardada{value.accuracy ? ` (±${value.accuracy} m)` : ''}
          </p>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 8 }}>
            <button className="btn ghost" style={{ flex: '0 0 auto', minHeight: 42, padding: '9px 14px' }} onClick={open} disabled={busy}>Cambiar</button>
            <a className="link" href={mapsPointUrl(value)} target="_blank" rel="noopener">Ver en Google Maps</a>
            <button className="link" style={{ marginLeft: 'auto', color: 'var(--brown-m)' }} onClick={() => onChange(null)}>Quitar</button>
          </div>
        </>
      ) : (
        <>
          <p className="hint">Así tu repartidor llega directo a tu puerta, como en las apps de reparto.</p>
          <button className="btn block" style={{ marginTop: 10 }} onClick={open} disabled={busy}>
            {busy ? 'Buscando tu ubicación…' : MAPS_ENABLED ? '📍 Marcar mi ubicación en el mapa' : '📍 Usar mi ubicación actual'}
          </button>
        </>
      )}
      {msg && <p className="hint" style={{ color: 'var(--amber)' }}>{msg}</p>}
      {picking && (
        <MapPicker initial={value} center={center}
          onConfirm={loc => { onChange(loc); setPicking(false); }} onClose={() => setPicking(false)} />
      )}
    </div>
  );
}

/* ═══ Checkout ═══════════════════════════════════════════════════════ */
function CheckoutView({ cfg, open, mode, setMode, cart, groups, profile, onBack, onSubmit, sending }) {
  const [f, setF] = useState(() => ({
    name: profile.name || '', phone: profile.phone || '', address: profile.address || '', addressRef: profile.addressRef || '',
    when: 'asap', time: '', pay: 'efectivo', cash: '', invoice: false, note: '',
    location: validLoc(profile.location) ? profile.location : null,
    accept: false,
  }));
  const needsConsent = !profile.privacy || profile.privacy.v !== PRIVACY_VERSION;
  const [err, setErr] = useState({});
  const set = (k, v) => { setF(x => ({ ...x, [k]: v })); if (err[k]) setErr(e => { const n = { ...e }; delete n[k]; return n; }); };
  const del = mode === 'delivery';
  const sub = cart.reduce((s, l) => s + l.price * l.qty, 0);
  const iva = f.invoice ? round2(sub * IVA_RATE) : 0;           // sobre productos; el envío se suma al confirmar
  const total = round2(sub + iva);
  const minTime = minToHHMM(Math.max(toMin(cfg.opensAt), nowMin() + 30));

  const validate = () => {
    const e = {};
    if (f.name.trim().length < 2) e.name = 'Escribe tu nombre.';
    if (onlyDigits(f.phone).length !== 10) e.phone = 'El teléfono debe tener 10 dígitos.';
    if (del && f.address.trim().length < 6) e.address = 'Escribe calle, número y colonia.';
    if (f.when === 'later') {
      if (!f.time) e.time = 'Elige la hora.';
      else if (toMin(f.time) < toMin(minTime) || toMin(f.time) >= toMin(cfg.closesAt))
        e.time = `Elige entre ${fmt12(minTime)} y ${fmt12(cfg.closesAt)}.`;
    }
    if (f.pay === 'efectivo' && f.cash && +f.cash < total) e.cash = `Debe cubrir al menos ${money(total)}${del ? ' más el envío' : ''}.`;
    if (needsConsent && !f.accept) e.accept = 'Para enviar tu pedido necesitamos que aceptes el aviso de privacidad.';
    return e;
  };
  const submit = () => {
    const e = validate(); setErr(e);
    const ks = Object.keys(e);
    if (ks.length) { if (!(ks.length === 1 && ks[0] === 'accept')) window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    onSubmit({ ...f, consent: needsConsent ? { v: PRIVACY_VERSION, at: Date.now() } : null });
  };
  const Err = ({ k }) => err[k] ? <div className="err">{err[k]}</div> : null;

  return (
    <>
      <button className="link" onClick={onBack}>← Seguir comprando</button>
      <div className="seg" style={{ marginTop: 6 }}>
        <button className={del ? 'on' : ''} onClick={() => setMode('delivery')}>A domicilio</button>
        <button className={!del ? 'on' : ''} onClick={() => setMode('pickup')}>Para recoger</button>
      </div>

      <div className="card">
        <h4>Tus datos</h4>
        <label className="lbl">Nombre</label>
        <input value={f.name} onChange={e => set('name', e.target.value)} placeholder="¿A nombre de quién?" autoComplete="name" maxLength={60} />
        <Err k="name" />
        <label className="lbl">Teléfono</label>
        <input value={f.phone} onChange={e => set('phone', e.target.value)} placeholder="10 dígitos" inputMode="tel" autoComplete="tel" maxLength={16} />
        <Err k="phone" />
        <p className="hint">Solo lo usamos para avisarte sobre tu pedido.</p>
      </div>

      {del ? (
        <div className="card">
          <h4>¿A dónde lo llevamos?</h4>
          <label className="lbl">Dirección</label>
          <input value={f.address} onChange={e => set('address', e.target.value)} placeholder="Calle, número, colonia" autoComplete="street-address" maxLength={140} />
          <Err k="address" />
          <label className="lbl">Referencias <em>(opcional)</em></label>
          <input value={f.addressRef} onChange={e => set('addressRef', e.target.value)} placeholder="Ej. portón verde, frente a la tienda" maxLength={120} />
          <p className="hint">El costo de envío depende de la distancia; te lo confirmamos al aceptar tu pedido.</p>
        </div>
      ) : (
        <div className="card">
          <h4>Recoger en Xocoxtly</h4>
          <p className="hint" style={{ fontSize: 13.5 }}>Te avisamos cuando esté listo. Al llegar, da tu nombre o el código de tu pedido.</p>
        </div>
      )}
      {del && <LocationCard value={f.location} onChange={v => set('location', v)} center={cfg.mapCenter} />}

      <div className="card">
        <h4>¿Para cuándo?</h4>
        <div className="radios" style={{ marginTop: 10 }}>
          <button className={f.when === 'asap' ? 'on' : ''} onClick={() => set('when', 'asap')}>Lo antes posible</button>
          <button className={f.when === 'later' ? 'on' : ''} onClick={() => set('when', 'later')}>Programar hora</button>
        </div>
        {f.when === 'later' && (
          <>
            <label className="lbl">Hora {del ? 'de entrega' : 'para recoger'}</label>
            <input type="time" value={f.time} min={minTime} max={cfg.closesAt} onChange={e => set('time', e.target.value)} />
            <Err k="time" />
          </>
        )}
      </div>

      <div className="card">
        <h4>Pago</h4>
        <div className="radios" style={{ marginTop: 10 }}>
          <button className={f.pay === 'efectivo' ? 'on' : ''} onClick={() => set('pay', 'efectivo')}>💵 Efectivo</button>
          <button className={f.pay === 'transferencia' ? 'on' : ''} onClick={() => set('pay', 'transferencia')}>📲 Transferencia</button>
        </div>
        {f.pay === 'efectivo' ? (
          <>
            <label className="lbl">¿Con cuánto pagas? <em>(opcional, para llevar cambio)</em></label>
            <input value={f.cash} onChange={e => set('cash', e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder="Ej. 500" />
            <Err k="cash" />
          </>
        ) : (
          <p className="hint">Cuando confirmemos tu pedido te mostramos los datos para transferir.</p>
        )}
        <label className="check">
          <input type="checkbox" checked={f.invoice} onChange={e => set('invoice', e.target.checked)} />
          <span>Necesito factura <span className="muted">(se agrega IVA 16%)</span></span>
        </label>
      </div>

      <div className="card">
        <h4>Notas para el pedido <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>(opcional)</span></h4>
        <textarea rows={2} value={f.note} onChange={e => set('note', e.target.value)} maxLength={240}
          placeholder="Ej. traer cubiertos, tocar el timbre" style={{ marginTop: 8 }} />
      </div>

      <div className="card">
        <h4>Resumen</h4>
        <ItemLines items={cartWithGroups(cart, groups)} keyOf={l => l.key} />
        <Totals sub={sub} env={del ? null : 0} iva={iva} total={total} type={mode} />
      </div>

      {needsConsent && (
        <div className="card consent">
          <label className="check" style={{ marginTop: 0 }}>
            <input type="checkbox" checked={f.accept} onChange={e => set('accept', e.target.checked)} />
            <span>He leído el <a href={PRIVACY_URL} target="_blank" rel="noopener">aviso de privacidad</a> y acepto que Xocoxtly use mis datos,
              incluidos los de mi pago o comprobante de transferencia, para atender y entregar mi pedido.</span>
          </label>
          <Err k="accept" />
        </div>
      )}

      <button className="btn block" disabled={!open || sending || !cart.length} onClick={submit}>
        {sending ? 'Enviando…' : !open ? 'Ahora estamos cerrados' : `Enviar pedido · ${money(total)}${del ? ' + envío' : ''}`}
      </button>
      <p className="hint" style={{ textAlign: 'center' }}>El restaurante revisa y confirma tu pedido en unos minutos.</p>
    </>
  );
}

/* ═══ Seguimiento ════════════════════════════════════════════════════ */
/* ═══ Pago por transferencia ═══════════════════════════════════════════ */
const transferConcept = o => `Pago de ${o.code}`;
async function copyToClipboard(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch (e) {
    const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (_) {}
    ta.remove(); return ok;
  }
}
function CopyRow({ label, value, shown, big }) {
  const [ok, setOk] = useState(false);
  return (
    <div className={'cprow' + (big ? ' big' : '')}>
      <div className="tx"><small>{label}</small><b>{shown || value}</b></div>
      <button className="cpbtn" aria-label={`Copiar ${label.toLowerCase()}`}
        onClick={async () => { if (await copyToClipboard(value)) { setOk(true); setTimeout(() => setOk(false), 1500); } }}>
        {ok ? <><IcoTick size={15} /> Copiado</> : <><IcoCopy size={15} /> Copiar</>}
      </button>
    </div>
  );
}
// Comprime la captura del comprobante para que quepa en Firestore (≈ 500 KB) y se siga leyendo bien.
async function compressProof(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Sube una imagen: una captura de pantalla o una foto del comprobante.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('No pudimos abrir esa imagen.')); i.src = url; });
    for (const maxW of [1080, 900, 760]) {
      const sc = Math.min(1, maxW / img.naturalWidth, 2600 / img.naturalHeight);
      const w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h); cx.drawImage(img, 0, 0, w, h);
      for (const q of [0.85, 0.75, 0.65]) {
        let d = cv.toDataURL('image/webp', q);
        if (!d.startsWith('data:image/webp')) d = cv.toDataURL('image/jpeg', q);
        if (d.length <= 700000) return { image: d, width: w, height: h };
      }
    }
    throw new Error('La imagen es muy pesada. Prueba con una captura de pantalla del comprobante.');
  } finally { URL.revokeObjectURL(url); }
}
const clockOf = ms => new Date(ms).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' });
const fmtClabe = c => String(c || '').replace(/(\d{3})(\d{3})(\d{11})(\d)/, '$1 $2 $3 $4');

function TransferPanel({ o, cfg, total }) {
  const [draft, setDraft] = useState(null);
  const [rastreo, setRastreo] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const fileRef = useRef(null);
  const waiting = o.status === 'awaiting_payment';
  const review = waiting && o.payStatus === 'review';
  const clabe = String(cfg.clabe || '').replace(/\D/g, '');
  const pick = async e => {
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    if (!f) return;
    setErr(''); setBusy(true);
    try { setDraft(await compressProof(f)); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const send = async () => {
    setBusy(true); setErr('');
    try {
      await api.uploadProof(o, { ...draft, rastreo: rastreo.trim().toUpperCase().slice(0, 40) });
      setDraft(null); setRastreo('');
    } catch (x) { setErr('No se pudo enviar el comprobante. Revisa tu conexión e intenta de nuevo.'); }
    setBusy(false);
  };

  // Ya en cocina: solo el estado del pago.
  if (!waiting) {
    if (o.payStatus === 'confirmed') return <div className="notice ok" style={{ marginBottom: 14 }}>Pago por transferencia confirmado. ¡Gracias!</div>;
    if (o.payStatus === 'not_reflected') return <div className="notice info" style={{ marginBottom: 14 }}>Tu comprobante es válido. Estamos esperando que el depósito se refleje en nuestra cuenta; mientras, ya preparamos tu pedido.</div>;
    if (o.payStatus === 'pending' || o.payStatus === 'review') return <div className="notice info" style={{ marginBottom: 14 }}>Ya estamos preparando tu pedido mientras terminamos de verificar tu transferencia.</div>;
    if (o.payStatus === 'unpaid') return <div className="notice warn" style={{ marginBottom: 14 }}>No vemos tu transferencia en nuestra cuenta. Ten listo tu pago al recibir tu pedido o escríbenos.</div>;
    return null;
  }

  return (
    <div className="card paycard">
      {!review && (
        <>
          <h4>Transfiere y sube tu comprobante</h4>
          {o.payDeadline && <p className="hint" style={{ marginTop: 2 }}>Envíalo antes de las <b>{clockOf(o.payDeadline)}</b> para que preparemos tu pedido.</p>}
          <CopyRow big label="Monto exacto" value={total.toFixed(2)} shown={money(total)} />
          {clabe && <CopyRow label="CLABE" value={clabe} shown={fmtClabe(clabe)} />}
          <CopyRow label="Concepto" value={transferConcept(o)} />
          {(cfg.bankName || cfg.bankHolder) && (
            <div className="cpinfo">
              {cfg.bankName && <div><small>Banco</small><b>{cfg.bankName}</b></div>}
              {cfg.bankHolder && <div><small>A nombre de</small><b>{cfg.bankHolder}</b></div>}
            </div>
          )}
          {!clabe && !cfg.transferInfo && <p className="hint">Te compartimos los datos bancarios por WhatsApp.</p>}
          {cfg.transferInfo && <p className="hint" style={{ whiteSpace: 'pre-line' }}>{cfg.transferInfo}</p>}
        </>
      )}

      {review && !draft && (
        <div className="review">
          <IcoCheck size={22} />
          <div><b>Recibimos tu comprobante</b><small>Lo estamos verificando con el banco. Aquí verás cuando quede confirmado.</small></div>
        </div>
      )}

      <input ref={fileRef} type="file" accept="image/*" onChange={pick} style={{ display: 'none' }} />
      {draft ? (
        <div className="proof-draft">
          <img src={draft.image} alt="Vista previa de tu comprobante" />
          <label className="lbl" style={{ marginTop: 12 }}>Clave de rastreo <em>(opcional, nos ayuda a encontrarlo más rápido)</em></label>
          <input value={rastreo} onChange={e => setRastreo(e.target.value)} placeholder="Ej. MBAN01002612200041234567" maxLength={40} autoCapitalize="characters" />
          <div className="actions">
            <button className="btn ghost" onClick={() => setDraft(null)} disabled={busy} style={{ flex: '0 0 auto' }}>Cambiar</button>
            <button className="btn" onClick={send} disabled={busy}>{busy ? 'Enviando…' : 'Enviar comprobante'}</button>
          </div>
        </div>
      ) : (
        <button className={'btn block' + (review ? ' ghost' : '')} style={{ marginTop: 12 }} disabled={busy} onClick={() => fileRef.current && fileRef.current.click()}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><IcoUpload size={18} />{busy ? 'Preparando imagen…' : review ? 'Enviar otro comprobante' : 'Subir comprobante'}</span>
        </button>
      )}
      {err && <p className="err">{err}</p>}
      {cfg.whatsapp && !draft && (
        <a className="walink" target="_blank" rel="noopener" href={waLink(cfg.whatsapp, `Hola, tengo una duda con el pago de mi pedido ${o.code}.`)}>¿Problemas para pagar? Escríbenos por WhatsApp</a>
      )}
    </div>
  );
}

function TrackView({ o, cfg, onBack, onRepeat }) {
  const [perm, setPerm] = useState(() => ('Notification' in window) ? Notification.permission : 'unsupported');
  if (o === undefined) return <div className="empty"><div className="e">⏳</div>Cargando tu pedido…</div>;
  if (o === null) return (
    <div className="empty"><div className="e">🧾</div>No encontramos este pedido.
      <button className="btn block" onClick={onBack}>Volver al menú</button></div>
  );
  const del = o.type === 'delivery';
  const t = orderTotals(o);
  const accepted = !['pending', 'accepting', 'rejected'].includes(o.status) && o.status !== 'cancelled';
  const finished = ['delivered', 'rejected', 'cancelled'].includes(o.status);
  // Leyendas cortas para que quepan debajo de cada segmento de la barra.
  const { steps, idx } = progressSteps(o);
  const n = steps.length;
  const cur = o.status === 'delivered' ? n - 1 : idx;
  const tagPos = cur <= 1 ? 's' : cur >= n - 2 ? 'e' : 'c';
  const bad = o.status === 'rejected' || o.status === 'cancelled';
  const priceChanged = o.finalSubtotal != null && Math.abs(o.finalSubtotal - (o.subtotal || 0)) > 0.009;
  const askPerm = () => Notification.requestPermission().then(setPerm).catch(() => {});

  return (
    <>
      <div className="track-h" style={{ textAlign: 'left', padding: '4px 2px 10px' }}>
        <div className="code">PEDIDO {o.code}{o.orderNumber ? ` · #${o.orderNumber}` : ''}</div>
        <div className="muted" style={{ fontSize: 13.5, marginTop: 3 }}>
          {del ? 'A domicilio' : 'Para recoger'} · {timeOf(o.createdAt)}
          {o.scheduledTime && !finished ? <> · <b style={{ color: 'var(--ink)' }}>para las {fmt12(o.scheduledTime)}</b></> : null}
        </div>
      </div>

      <div className={'status-card' + (bad || (o.status === 'awaiting_payment' && o.payStatus === 'mismatch') ? ' bad' : '')} role="status">
        <div className="hd"><span className="i">{statusIcon(o)}</span><span>{statusLabel(o)}</span></div>
        <h2>{headline(o)}</h2>
        {bad
          ? <p>{o.rejectReason ? <><b>Motivo:</b> {o.rejectReason}. </> : null}No se te cobró nada. Si tienes dudas, escríbenos.</p>
          : subline(o) && <p>{subline(o)}</p>}
      </div>

      {!bad && (
        <div className="card">
          <div className="prog" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
            aria-label={`Paso ${cur + 1} de ${n}: ${statusLabel(o)}`}>
            <div className="tagcell" style={{ gridColumn: cur + 1 }}>
              <span className={'tag2 ' + tagPos}>{o.status === 'delivered' ? 'Entregado' : 'Ahora: ' + statusLabel(o).toLowerCase()}</span>
            </div>
            {steps.map((s, i) => {
              const st = o.status === 'delivered' || i < cur ? 'done' : i === cur ? 'cur' : '';
              return <span key={'b' + i} className={'bar ' + st} style={{ gridColumn: i + 1 }} />;
            })}
            {steps.map((s, i) => {
              const st = o.status === 'delivered' || i < cur ? 'done' : i === cur ? 'cur' : '';
              return <span key={'l' + i} className={'lb ' + st + (i % 2 ? ' odd' : '') + (i === 0 ? ' first' : i === n - 1 ? ' last' : '')} style={{ gridColumn: i + 1 }} aria-hidden="true">{s}</span>;
            })}
          </div>
        </div>
      )}

      {!finished && perm === 'default' && (
        <div className="card" style={{ background: 'var(--lime-xl)' }}>
          <h4>¿Te avisamos cuando cambie?</h4>
          <p className="hint">Recibe una notificación cuando confirmemos y cuando tu pedido esté listo.</p>
          <button className="btn block dark" onClick={askPerm}>Activar avisos</button>
        </div>
      )}

      {isTransfer(o) && accepted && !finished && <TransferPanel o={o} cfg={cfg} total={t.total} />}
      {isTransfer(o) && o.status === 'delivered' && (
        ['pending', 'not_reflected', 'review'].includes(o.payStatus)
          ? <div className="notice info" style={{ marginBottom: 14 }}><b>Tu pago aún no está confirmado.</b> Ya recibiste tu pedido; en cuanto veamos tu transferencia en nuestra cuenta te avisamos aquí.</div>
          : o.payStatus === 'confirmed' ? <div className="notice ok" style={{ marginBottom: 14 }}>Pago por transferencia confirmado. ¡Gracias!</div>
          : o.payStatus === 'unpaid' ? <div className="notice warn" style={{ marginBottom: 14 }}>No vemos tu transferencia en nuestra cuenta. Escríbenos para aclararlo.</div>
          : null
      )}

      <div className="card">
        <h4>Tu pedido</h4>
        <ItemLines items={o.items} />
        <Totals {...t} type={o.type} pendingEnv={!accepted} />
        {priceChanged && <p className="hint">El restaurante actualizó algún precio; el total ya lo incluye.</p>}
        {o.payment?.method === 'efectivo' && o.payment.cashAmount > 0 && (
          <p className="hint">Pagas con {money(o.payment.cashAmount)}{accepted ? ` · cambio ${money(Math.max(0, o.payment.cashAmount - t.total))}` : ''}.</p>
        )}
        {del && o.address && <p className="hint">📍 {o.address}{o.addressRef ? ` (${o.addressRef})` : ''}</p>}
        {del && validLoc(o.location) && <p className="hint">🗺️ Compartiste tu ubicación en el mapa · <a className="link" href={mapsPointUrl(o.location)} target="_blank" rel="noopener">ver</a></p>}
        {o.note && <p className="hint">🗒 {o.note}</p>}
      </div>

      {cfg.whatsapp && !finished && (
        <a className="btn block ghost" style={{ textAlign: 'center', textDecoration: 'none' }} target="_blank" rel="noopener"
          href={waLink(cfg.whatsapp, `Hola, tengo una duda sobre mi pedido ${o.code}.`)}>¿Dudas? Escríbenos por WhatsApp</a>
      )}
      {finished && <button className="btn block" onClick={() => onRepeat(o)}>Pedir lo mismo otra vez</button>}
      <button className="link" style={{ width: '100%', marginTop: 8 }} onClick={onBack}>← Volver al menú</button>
    </>
  );
}

function ProfileView({ profile, setProfile, say, onBack, onForget }) {
  const [f, setF] = useState(() => ({ name: profile.name || '', phone: profile.phone || '', address: profile.address || '', addressRef: profile.addressRef || '' }));
  const [err, setErr] = useState({});
  const [restoring, setRestoring] = useState(false);
  const [rid, setRid] = useState('');
  const set = (k, v) => { setF(x => ({ ...x, [k]: v })); if (err[k]) setErr(e => { const n = { ...e }; delete n[k]; return n; }); };
  const save = () => {
    const e = {};
    if (f.name.trim() && f.name.trim().length < 2) e.name = 'Escribe tu nombre.';
    if (f.phone.trim() && onlyDigits(f.phone).length !== 10) e.phone = 'El teléfono debe tener 10 dígitos.';
    setErr(e); if (Object.keys(e).length) return;
    setProfile(p => ({ ...p, name: f.name.trim(), phone: f.phone.trim(), address: f.address.trim(), addressRef: f.addressRef.trim(), updatedAt: Date.now() }));
    say('✓ Perfil actualizado');
  };
  const copyId = () => {
    const done = () => say('✓ ID copiado');
    if (navigator.clipboard) navigator.clipboard.writeText(profile.id).then(done, () => say(profile.id));
    else say(profile.id);
  };
  const restore = () => {
    const v = normId(rid);
    if (!ID_RE.test(v)) { say('Ese ID no es válido. Tiene la forma XC-XXXX XXXX.'); return; }
    if (v === profile.id) { setRestoring(false); return; }
    if (!window.confirm(`¿Usar el ID ${fmtId(v)} en este teléfono?\n\nEl ID actual (${fmtId(profile.id)}) dejará de usarse aquí.`)) return;
    setProfile(p => ({ ...p, id: v, idRestoredAt: Date.now() }));
    setRestoring(false); setRid(''); say('✓ Listo, ya usamos tu ID en este teléfono');
  };
  const forget = () => {
    if (!window.confirm('¿Borrar tus datos de este teléfono?\n\nSe borran tu nombre, teléfono, dirección y la lista de pedidos guardada aquí. Si quieres conservar tu ID de cliente, cópialo antes.')) return;
    onForget();
  };
  const Err = ({ k }) => err[k] ? <div className="err">{err[k]}</div> : null;
  return (
    <>
      <button className="link" onClick={onBack}>← Volver al menú</button>
      <h2 className="ptitle">Mi perfil</h2>

      <div className="card idcard">
        <h4>Tu ID de cliente</h4>
        <div className="idrow">
          <span className="idval">{fmtId(profile.id)}</span>
          <button className="btn ghost sm" onClick={copyId}><IcoCopy size={16} /> Copiar</button>
        </div>
        <p className="hint">Es único y no cambia aunque edites tus datos. Con él te identificamos en cada pedido y en tus puntos. Guárdalo: si cambias de teléfono puedes recuperarlo aquí.</p>
        {!restoring
          ? <button className="link" style={{ marginTop: 6 }} onClick={() => setRestoring(true)}>¿Ya tenías un ID en otro teléfono?</button>
          : (
            <div style={{ marginTop: 8 }}>
              <label className="lbl">Escribe tu ID anterior</label>
              <input value={rid} onChange={e => setRid(e.target.value)} placeholder="XC-XXXX XXXX" autoCapitalize="characters" maxLength={14} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button className="btn sm" onClick={restore}>Usar este ID</button>
                <button className="btn ghost sm" onClick={() => { setRestoring(false); setRid(''); }}>Cancelar</button>
              </div>
            </div>
          )}
      </div>

      <div className="card">
        <h4>Tus datos</h4>
        <label className="lbl">Nombre</label>
        <input value={f.name} onChange={e => set('name', e.target.value)} placeholder="¿A nombre de quién?" autoComplete="name" maxLength={60} />
        <Err k="name" />
        <label className="lbl">Teléfono</label>
        <input value={f.phone} onChange={e => set('phone', e.target.value)} placeholder="10 dígitos" inputMode="tel" autoComplete="tel" maxLength={16} />
        <Err k="phone" />
        <label className="lbl">Dirección <em>(opcional)</em></label>
        <input value={f.address} onChange={e => set('address', e.target.value)} placeholder="Calle, número y colonia" autoComplete="street-address" maxLength={140} />
        <label className="lbl">Referencias <em>(opcional)</em></label>
        <input value={f.addressRef} onChange={e => set('addressRef', e.target.value)} placeholder="Ej. portón verde" maxLength={120} />
        <button className="btn block" style={{ marginTop: 14 }} onClick={save}>Guardar cambios</button>
        <p className="hint">Tus datos se guardan en este teléfono y se envían al restaurante solo cuando haces un pedido.</p>
      </div>

      <div className="card">
        <h4>Privacidad</h4>
        <p className="hint" style={{ marginTop: 4 }}>
          {profile.privacy ? `Aceptaste el aviso de privacidad el ${new Date(profile.privacy.at).toLocaleDateString('es-MX')}.` : 'Te pediremos aceptar el aviso de privacidad en tu primer pedido.'}
          {' '}<a href={PRIVACY_URL} target="_blank" rel="noopener">Leer el aviso de privacidad</a>
        </p>
        <button className="btn ghost block" style={{ marginTop: 10 }} onClick={forget}>Borrar mis datos de este teléfono</button>
        <p className="hint">Para que también borremos tus datos de los registros del restaurante, o para ejercer tus derechos de acceso, rectificación, cancelación u oposición, sigue los pasos del aviso de privacidad.</p>
      </div>
    </>
  );
}

function OrdersView({ ids, orders, onOpen, onBack }) {
  const list = ids.map(id => orders[id]).filter(Boolean)
    .sort((a, b) => (toDate(b.createdAt) || 0) - (toDate(a.createdAt) || 0));
  if (!list.length) return (
    <div className="empty"><div className="e">🧾</div>Aún no tienes pedidos en este teléfono.
      <button className="btn block" onClick={onBack}>Ver el menú</button></div>
  );
  return (
    <>
      <h2 style={{ fontSize: 20, margin: '6px 2px 12px' }}>Mis pedidos</h2>
      {list.map(o => (
        <div className="card" key={o.id}>
          <button className="order-row" onClick={() => onOpen(o.id)}>
            <div>
              <b>Pedido {o.code}</b>
              <div className="muted" style={{ fontSize: 13 }}>
                {toDate(o.createdAt)?.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })} · {timeOf(o.createdAt)} · {(o.items || []).reduce((s, l) => s + l.qty, 0)} productos · {money(orderTotals(o).total)}
              </div>
            </div>
            <span className={'st ' + o.status}>{statusLabel(o)}</span>
          </button>
        </div>
      ))}
    </>
  );
}

/* ═══ App ════════════════════════════════════════════════════════════ */
function parseHash() {
  const m = location.hash.match(/^#\/pedido\/([\w-]+)/);
  if (m) return { name: 'track', id: m[1] };
  if (location.hash === '#/pedidos') return { name: 'orders' };
  if (location.hash === '#/pagar') return { name: 'checkout' };
  if (location.hash === '#/perfil') return { name: 'profile' };
  return { name: 'menu' };
}

function App() {
  useMinuteTick();
  const [cfg, setCfg] = useState(null);
  const [view, setView] = useState(parseHash);
  const [mode, setMode] = useStored('xo_mode', 'delivery');
  const [cart, setCart] = useStored('xo_cart', []);
  const [groups, setGroups] = useStored('xo_groups', DEFAULT_GROUPS);
  const [curGroup, setCurGroup] = useStored('xo_gcur', 'g1');
  const [profile, setProfile] = useStored('xo_profile', {});
  // ID único del cliente: se crea una vez y ya no cambia (solo se reemplaza si el cliente recupera el suyo).
  useEffect(() => { if (!ID_RE.test(profile.id || '')) setProfile(p => ({ ...p, id: newCustomerId(), idCreatedAt: Date.now() })); }, [profile.id]);
  const [myIds, setMyIds] = useStored('xo_orders', [], !api?.demo);
  const [sheet, setSheet] = useState(null);       // {kind:'item', id} | {kind:'cart'}
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState('');
  const toastT = useRef();
  const say = useCallback(msg => { setToast(msg); clearTimeout(toastT.current); toastT.current = setTimeout(() => setToast(''), 2800); }, []);

  const orders = useMyOrders(myIds, (o, payChanged) => {
    const pn = payChanged ? payNotice(o) : null;
    say(`🔔 Pedido ${o.code}: ${pn ? pn.title : statusLabel(o)}`); notifyStatus(o, pn);
  });

  useEffect(() => api ? api.watchConfig(setCfg) : undefined, []);
  const [banner, setBanner] = useState(null);
  useEffect(() => api ? api.watchBanner(setBanner) : undefined, []);
  useEffect(() => {
    const on = () => setView(parseHash());
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => { window.removeEventListener('hashchange', on); window.removeEventListener('popstate', on); };
  }, []);
  useEffect(() => { const s = document.getElementById('splash'); if (s && (cfg || apiError)) { s.style.opacity = '0'; setTimeout(() => s.remove(), 350); } }, [cfg]);

  const go = useCallback((name, id) => {
    const h = name === 'track' ? `#/pedido/${id}` : name === 'orders' ? '#/pedidos' : name === 'checkout' ? '#/pagar' : name === 'profile' ? '#/perfil' : '#/';
    if (location.hash !== h) history.pushState(null, '', h);
    setView({ name, id }); setSheet(null); window.scrollTo(0, 0);
  }, []);

  const today = new Date().getDay();

  // Si algo del carrito se agota o deja de estar disponible hoy, se quita y se avisa.
  useEffect(() => {
    if (!cfg || !cart.length) return;
    const gone = cart.filter(l => { const it = ITEM_BY_ID[l.id]; return !it || !itemState(it, cfg, today).ok; });
    if (gone.length) {
      setCart(c => c.filter(l => !gone.includes(l)));
      say(`Se agotó: ${gone.map(l => l.title).join(', ')}. Lo quitamos de tu pedido.`);
    }
  }, [cfg, today]);

  if (apiError) return (
    <div className="app"><div className="content"><div className="empty"><div className="e">📡</div>{apiError}<br />Revisa tu conexión y vuelve a abrir la página.</div></div></div>
  );
  if (!cfg) return null;
  syncSpecial(cfg);

  const open = isStoreOpen(cfg);
  const cartCount = cart.reduce((s, l) => s + l.qty, 0);
  const cartSub = cart.reduce((s, l) => s + l.price * l.qty, 0);
  const activeCount = myIds.map(id => orders[id]).filter(o => o && ACTIVE_STATUSES.includes(o.status)).length;
  const gIdx = Math.max(0, groups.findIndex(g => g.id === curGroup));
  const curG = groups[gIdx] || groups[0];
  const curLabel = groups.length > 1 ? groupLabel(curG, gIdx) : '';

  const addToCart = (it, qty, note, custom) => {
    const line = { key: it.id + '|' + Date.now(), id: it.id, full: it.full, title: it.title,
      group: curG.id, basePrice: it.p, extraCost: custom ? custom.extraCost : 0, price: it.p + (custom ? custom.extraCost : 0), qty, note,
      choices: custom ? custom.choices : [], removed: custom ? custom.removed : [], extras: custom ? custom.extras : [],
      ...(custom && Array.isArray(custom.included) ? { conTodo: !!custom.conTodo, included: custom.included } : {}) };
    setCart(c => {
      const i = c.findIndex(l => lineSig(l) === lineSig(line));
      if (i >= 0) return c.map((l, j) => j === i ? { ...l, qty: Math.min(30, l.qty + qty) } : l);
      return [...c, line];
    });
    setSheet(null);
    say(`✓ ${it.title} agregado${curLabel ? ' a ' + curLabel : ''}`);
  };

  const submit = f => {
    // Revalida contra la disponibilidad actual justo antes de enviar.
    const bad = cart.filter(l => !ITEM_BY_ID[l.id] || !itemState(ITEM_BY_ID[l.id], cfg, today).ok);
    if (bad.length) { setCart(c => c.filter(l => !bad.includes(l))); say('Algunos productos ya no están disponibles; revisa tu pedido.'); return; }
    if (!isStoreOpen(cfg)) { say('El restaurante acaba de cerrar los pedidos.'); return; }
    const del = mode === 'delivery';
    const subtotal = round2(cart.reduce((s, l) => s + l.price * l.qty, 0));
    const data = {
      code: genCode(), channel: 'app', status: 'pending', active: true, type: mode,
      customer: { name: f.name.trim(), phone: onlyDigits(f.phone),
        ...(ID_RE.test(profile.id || '') ? { id: profile.id } : {}),
        ...((f.consent || profile.privacy) ? { privacy: f.consent || profile.privacy } : {}) },
      address: del ? f.address.trim() : '', addressRef: del ? f.addressRef.trim() : '',
      scheduledTime: f.when === 'later' ? f.time : '',
      payment: { method: f.pay, cashAmount: f.pay === 'efectivo' && +f.cash > 0 ? +f.cash : null },
      invoice: !!f.invoice, note: f.note.trim(),
      location: del && validLoc(f.location)
        ? { lat: f.location.lat, lng: f.location.lng, accuracy: f.location.accuracy ?? null, source: f.location.source || 'pin' }
        : null,
      items: cartWithGroups(cart, groups).map(l => ({ itemId: l.id, itemName: l.full, title: l.title, price: l.price, qty: l.qty, note: l.note || '',
        ...(l.groupName ? { groupName: l.groupName, groupIdx: l.groupIdx } : {}),
        basePrice: l.basePrice ?? l.price, extraCost: l.extraCost || 0,
        choices: l.choices || [], removed: l.removed || [], extras: l.extras || [],
        ...(Array.isArray(l.included) ? { conTodo: !!l.conTodo, included: l.included } : {}) })),
      subtotal, menuVersion: MENU_VERSION, clientVersion: APP_VERSION,
    };
    // Los nombres de cada pedido (persona) viajan en cada producto (groupName/groupIdx); no se
    // agrega un campo nuevo al pedido para no depender de que las reglas de Firestore lo permitan.
    setSending(true);
    const cartCopy = cart;
    let res;
    try { res = api.createOrder(data); }
    catch (e) { setSending(false); say('No se pudo enviar: ' + e.message); return; }
    setProfile(pr => ({ ...pr, name: data.customer.name, phone: f.phone.trim(), address: f.address.trim(), addressRef: f.addressRef.trim(),
      location: del ? (data.location || null) : (pr.location || null), ...(f.consent ? { privacy: f.consent } : {}) }));
    setMyIds(ids => [res.id, ...ids.filter(x => x !== res.id)].slice(0, 30));
    const groupsCopy = groups;
    setCart([]); setGroups(DEFAULT_GROUPS); setCurGroup('g1');
    setSending(false);
    go('track', res.id);
    res.done.catch(e => {
      console.error('[Xocoxtly] envío:', e);
      setMyIds(ids => ids.filter(x => x !== res.id));
      setCart(cartCopy); setGroups(groupsCopy);
      go('checkout');
      // permission-denied = el restaurante rechazó los datos (reglas), no es la conexión.
      say(e && e.code === 'permission-denied'
        ? 'El restaurante no pudo recibir tu pedido (permiso denegado). Escríbenos por WhatsApp.'
        : `No pudimos enviar tu pedido (${(e && (e.code || e.message) || 'sin detalle').toString().slice(0, 60)} · v${APP_VERSION}). Revisa tu conexión e intenta de nuevo.`);
    });
  };

  const repeat = o => {
    const lines = [], missing = [];
    const names = [...new Set((o.items || []).map(l => l.groupName || ''))];
    const gs = names.length > 1 || names[0] ? names.map((n, i) => ({ id: 'r' + i, name: n })) : DEFAULT_GROUPS;
    (o.items || []).forEach(l => {
      const it = ITEM_BY_ID[l.itemId];
      if (it && itemState(it, cfg, today).ok) {
        // Los extras se cobran con el precio vigente del catálogo.
        const cur = (CUSTOM_BY_ID[it.id] || {}).extras || [];
        const extras = (l.extras || []).map(e => cur.find(x => x.id === e.id)).filter(Boolean).map(e => ({ id: e.id, name: e.name, cost: e.cost }));
        const extraCost = extras.reduce((s, e) => s + e.cost, 0);
        lines.push({ key: it.id + '|' + Math.random(), group: gs[Math.max(0, names.indexOf(l.groupName || ''))].id, id: it.id, full: it.full, title: it.title, basePrice: it.p, extraCost,
          price: it.p + extraCost, qty: l.qty, note: l.note || '', choices: l.choices || [], removed: l.removed || [], extras,
          ...(Array.isArray(l.included) ? { conTodo: !!l.conTodo, included: l.included } : {}) });
      }
      else missing.push(l.title || l.itemName);
    });
    setCart(lines); setGroups(gs); setCurGroup(gs[0].id); setMode(o.type);
    go('menu');
    if (lines.length) setSheet({ kind: 'cart' });
    if (missing.length) say(`Hoy no hay: ${missing.join(', ')}`);
  };

  const sheetItem = sheet?.kind === 'item' ? ITEM_BY_ID[sheet.id] : null;

  return (
    <div className="app">
      <header className="top">
        <img src={LOGO_URL} alt="Xocoxtly" onClick={() => go('menu')} />
        <div className="brand">
          <b>Xocoxtly</b>
          <small><span className={'dot ' + (open ? 'on' : 'off')} />
            <span className="ell">{mode === 'delivery' && profile.address ? `Entregar en ${profile.address}` : 'Sabor, Tradición y Calidad'}</span>
          </small>
        </div>
        <button className="icon-btn" aria-label="Mi perfil" onClick={() => go('profile')}>
          <IcoUser size={20} />
        </button>
        <button className="icon-btn" aria-label="Mis pedidos" onClick={() => go('orders')}>
          <IcoReceipt size={20} />{activeCount > 0 && <span className="n">{activeCount}</span>}
        </button>
      </header>

      <main className="content">
        {api.demo && <div className="notice demo">Modo demostración: el pedido no se envía al restaurante y su avance se simula.</div>}
        {cfg._error && <div className="notice warn">No pudimos leer la disponibilidad del restaurante. Puedes pedir; te confirmamos al recibirlo.</div>}
        {view.name === 'menu' && (
          <MenuView cfg={cfg} open={open} mode={mode} setMode={setMode} today={today} name={profile.name} banner={banner}
            onPick={id => setSheet({ kind: 'item', id })} />
        )}
        {view.name === 'checkout' && (
          cart.length
            ? <CheckoutView cfg={cfg} open={open} mode={mode} setMode={setMode} cart={cart} groups={groups} profile={profile}
                sending={sending} onBack={() => go('menu')} onSubmit={submit} />
            : <div className="empty"><div className="e">🛒</div>Tu pedido está vacío.<button className="btn block" onClick={() => go('menu')}>Ver el menú</button></div>
        )}
        {view.name === 'track' && (
          <TrackView o={orders[view.id]} cfg={cfg} onBack={() => go('menu')} onRepeat={repeat} />
        )}
        {view.name === 'profile' && (
          <ProfileView profile={profile} setProfile={setProfile} say={say} onBack={() => go('menu')}
            onForget={() => { setProfile({}); setMyIds([]); setCart([]); setGroups(DEFAULT_GROUPS); setCurGroup('g1'); go('menu'); say('Borramos tus datos de este teléfono.'); }} />
        )}
        {view.name === 'orders' && (
          <OrdersView ids={myIds} orders={orders} onOpen={id => go('track', id)} onBack={() => go('menu')} />
        )}
      </main>

      {view.name === 'menu' && cartCount > 0 && !sheet && (
        <button className="cartbar" onClick={() => setSheet({ kind: 'cart' })}>
          <span className="l">{cartCount} producto{cartCount === 1 ? '' : 's'} · {money(cartSub)}
            {curLabel && <small className="cb-g">Agregando a: {curLabel}</small>}</span>
          <span className="go">Ver pedido <IcoArrow size={16} /></span>
        </button>
      )}
      {sheetItem && <ItemSheet it={sheetItem} cfg={cfg} today={today} onAdd={addToCart} onClose={() => setSheet(null)} groupName={curLabel} />}
      {sheet?.kind === 'cart' && cart.length > 0 && (
        <CartSheet cart={cart} setCart={setCart} groups={groups} setGroups={setGroups} curGroup={curG.id} setCurGroup={setCurGroup} say={say} mode={mode} open={open}
          onCheckout={() => go('checkout')} onClose={() => setSheet(null)} />
      )}
      <Toast msg={toast} />
    </div>
  );
}

// Si alguien abre un pedido que no es de este teléfono (link compartido), también se sigue.
(function adoptLinkedOrder() {
  const m = location.hash.match(/^#\/pedido\/([\w-]+)/);
  if (!m || DEMO) return;
  const ids = ls.get('xo_orders', []);
  if (!ids.includes(m[1])) ls.set('xo_orders', [m[1], ...ids].slice(0, 30));
})();

ReactDOM.createRoot(document.getElementById('root')).render(<App />);
