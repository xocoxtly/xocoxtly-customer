// ingredients.data.js — Desglose de ingredientes para que el cliente arme su platillo.
//
//  · BASE     → ingredientes que ya incluye el precio del producto. El cliente puede quitarlos ("Sin cebolla").
//  · CHOICES  → elecciones obligatorias sin costo (salsa verde o roja, pan integral o blanco…).
//  · EXTRAS   → ingredientes adicionales con COSTO EXTRA. Los precios son provisionales (5 a 10 pesos);
//               se ajustan aquí en EXTRA_CATALOG y aplican a todo el menú.
//
// Este archivo lo edita el restaurante a mano (sync-menu NO lo toca). El POS cobra el costo de extra
// que manda la app (con tope por extra) y el asesor lo ve desglosado antes de aceptar.

// ─── Catálogo de extras (precio provisional) ───
export const EXTRA_CATALOG = {
  aguacate:     { name: 'Aguacate',            cost: 10 },
  quesillo:     { name: 'Quesillo',            cost: 10 },
  huevo:        { name: 'Huevo',               cost: 10 },
  jamon:        { name: 'Jamón',               cost: 10 },
  tocino:       { name: 'Tocino',              cost: 10 },
  chorizo:      { name: 'Chorizo',             cost: 10 },
  salchicha:    { name: 'Salchicha',           cost: 10 },
  pollo:        { name: 'Pollo',               cost: 10 },
  champinones:  { name: 'Champiñones',         cost: 10 },
  espinaca:     { name: 'Espinaca',            cost: 5 },
  pina:         { name: 'Piña',                cost: 5 },
  queso_am:     { name: 'Queso amarillo',      cost: 5 },
  queso:        { name: 'Queso extra',         cost: 5 },
  crema:        { name: 'Crema extra',         cost: 5 },
  frijoles:     { name: 'Frijoles',            cost: 5 },
  cebolla:      { name: 'Cebolla extra',       cost: 5 },
  chipotle:     { name: 'Chipotle',            cost: 5 },
  rajas:        { name: 'Chiles en vinagre',   cost: 5 },
  pico:         { name: 'Pico de gallo',       cost: 5 },
  totopos:      { name: 'Totopos extra',       cost: 5 },
  crutones:     { name: 'Crutones',            cost: 5 },
  arandano:     { name: 'Arándano',            cost: 5 },
  nuez:         { name: 'Nuez',                cost: 10 },
  granola:      { name: 'Granola extra',       cost: 5 },
  miel:         { name: 'Miel extra',          cost: 5 },
  yogurt:       { name: 'Yogurt',              cost: 10 },
  chantilly:    { name: 'Chantilly',           cost: 10 },
  fruta:        { name: 'Fruta',               cost: 10 },
  lechera:      { name: 'Lechera extra',       cost: 5 },
  chocolate:    { name: 'Chocolate extra',     cost: 5 },
  mermelada:    { name: 'Mermelada extra',     cost: 5 },
  mantequilla:  { name: 'Mantequilla',         cost: 5 },
  jengibre:     { name: 'Jengibre',            cost: 5 },
  chia:         { name: 'Chía',                cost: 5 },
  linaza:       { name: 'Linaza',              cost: 5 },
  nopal:        { name: 'Nopal',               cost: 5 },
};

// ─── Grupos de extras por tipo de platillo ───
const X = {
  chilaquiles: ['huevo', 'pollo', 'aguacate', 'quesillo', 'frijoles', 'crema', 'queso'],
  torta:       ['quesillo', 'huevo', 'jamon', 'aguacate', 'queso_am', 'chipotle', 'rajas'],
  tacos:       ['aguacate', 'quesillo', 'crema', 'queso', 'frijoles'],
  enchiladas:  ['huevo', 'pollo', 'aguacate', 'quesillo', 'crema', 'queso', 'frijoles'],
  sopa:        ['aguacate', 'quesillo', 'crema'],
  huevos:      ['jamon', 'tocino', 'chorizo', 'salchicha', 'quesillo', 'aguacate', 'frijoles', 'totopos', 'pico'],
  omelette:    ['quesillo', 'jamon', 'tocino', 'espinaca', 'champinones', 'aguacate'],
  harina:      ['quesillo', 'jamon', 'chorizo', 'pina', 'aguacate', 'crema', 'frijoles'],
  sandwich:    ['quesillo', 'queso_am', 'jamon', 'huevo', 'tocino', 'aguacate', 'chipotle'],
  ensalada:    ['aguacate', 'pollo', 'nuez', 'arandano', 'crutones'],
  fruta:       ['granola', 'miel', 'yogurt', 'chantilly', 'chia'],
  clasicos:    ['fruta', 'tocino', 'lechera', 'chocolate', 'mermelada', 'miel', 'mantequilla'],
  jugo:        ['jengibre', 'chia', 'linaza', 'nopal', 'miel'],
  licuado:     ['granola', 'miel', 'nuez'],
};

const SALSA     = { label: 'Salsa', options: ['Verdes', 'Rojos'] };
const SALSA_F   = { label: 'Salsa', options: ['Verde', 'Roja'] };
const SALSA_ENC = { label: 'Salsa', options: ['Verdes', 'Rojas'] };
const RELLENO   = { label: 'Relleno', options: ['Jamón', 'Pollo', 'Chorizo', 'Quesillo'] };
const PAN       = { label: 'Pan', options: ['Integral', 'Blanco'] };
const TOPPING   = { label: 'Para acompañar', options: ['Lechera', 'Chocolate', 'Mermelada', 'Miel'] };
const FRUTA_AGUA = { label: 'Sabor', options: ['Melón', 'Sandía', 'Limón', 'Guayaba', 'Avena', 'Pepino'] };
const LICUADO   = { label: 'Sabor', options: ['Amaranto', 'Avena', 'Chocolate', 'Fresa', 'Nuez', 'Papaya', 'Plátano', 'Granola', 'Guayaba', 'Manzana', 'Melón', 'Mamey'] };

// Reglas: la primera que coincide gana. base: 'auto' = se toma de la descripción del menú.
const RULES = [
  // Maíz
  // conTodo: primero se elige la salsa; luego "Con todo" o el cliente escoge uno por uno sus ingredientes.
  { sub: 'Chilaquiles Verdes o Rojos', choices: [SALSA], base: ['Cebolla', 'Crema', 'Queso'], extras: X.chilaquiles, conTodo: true },
  { ids: ['ma16', 'ma17', 'ma18', 'ma19'], base: 'auto', extras: X.tacos },
  { ids: ['ma20'], choices: [SALSA_F, { label: 'Relleno', options: ['Pollo', 'Jamón', 'Quesillo'] }], base: [], extras: X.tacos },
  { ids: ['ma21', 'ma22', 'ma24'], choices: [RELLENO], base: ['Cebolla', 'Crema', 'Queso'], extras: X.enchiladas },
  { ids: ['ma23'], choices: [RELLENO], base: ['Frijoles', 'Cebolla', 'Crema', 'Queso'], extras: X.enchiladas },
  { ids: ['ma25', 'ma26'], choices: [RELLENO], base: ['Quesillo gratinado', 'Crema'], extras: X.enchiladas },
  { ids: ['ma27'], choices: [RELLENO], base: [], extras: X.enchiladas },
  { ids: ['ma28'], choices: [SALSA_ENC], base: ['Bistec asado', 'Crema', 'Cebolla', 'Queso'], extras: X.enchiladas },
  { ids: ['ma29'], choices: [SALSA_ENC], base: ['Queso gratinado', 'Crema', 'Cebolla', 'Queso'], extras: X.enchiladas },
  { ids: ['ma30'], choices: [SALSA_ENC, { label: 'Huevo', options: ['Estrellado', 'Revuelto'] }], base: ['Crema', 'Cebolla', 'Queso'], extras: X.enchiladas },
  { ids: ['ma31'], choices: [SALSA_ENC], base: ['Chorizo', 'Crema', 'Cebolla', 'Queso'], extras: X.enchiladas },
  { ids: ['ma32'], choices: [SALSA_ENC], base: ['Milanesa', 'Crema', 'Cebolla', 'Queso'], extras: X.enchiladas },
  { ids: ['ma33'], base: ['Tortilla', 'Crema', 'Quesillo', 'Aguacate', 'Chile de árbol', 'Bolillo'], extras: X.sopa },

  // Tortas
  { ids: ['to07'], choices: [SALSA, { label: 'Milanesa', options: ['Res', 'Pollo'] }], base: 'auto', extras: X.torta },
  { sub: 'Torta de Chilaquiles Verdes o Rojos', choices: [SALSA], base: 'auto', extras: X.torta },
  { cat: 'tortas', base: 'auto', extras: X.torta },

  // Huevos
  { ids: ['hu09'], base: ['Tortilla de maíz', 'Frijoles refritos', 'Totopos', 'Queso'], extras: X.huevos },
  { ids: ['hu10'], base: ['Carne de res', 'Pico de gallo', 'Tortillas de harina'], extras: X.huevos },
  { ids: ['hu11'], base: ['Tortilla de maíz', 'Salsa verde', 'Salsa roja', 'Frijoles'], extras: X.huevos },
  { ids: ['hu12'], base: ['Tortilla de maíz', 'Salsa verde'], extras: X.huevos },
  { ids: ['hu13'], choices: [SALSA_F], base: [], extras: X.huevos },
  { ids: ['hu14'], choices: [{ label: 'Huevo', options: ['Revuelto', 'Estrellado'] }], base: ['Tortillas de maíz', 'Frijoles refritos', 'Queso rallado'], extras: X.huevos },
  { sub: 'Omelettes', base: [], extras: X.omelette },
  { cat: 'huevos', base: 'auto', extras: X.huevos },

  // Con harina
  { cat: 'harina', base: 'auto', extras: X.harina },

  // Sandwichería
  { ids: ['sw15'], base: ['Papas de hojuela'], extras: X.sandwich },
  { ids: ['sw16'], base: ['Jamón', 'Quesillo', 'Frijol'], extras: X.sandwich },
  { sub: 'Sándwich Sencillo', choices: [PAN], base: 'auto', extras: X.sandwich },
  { sub: 'Sándwich Combinado', choices: [PAN], base: 'auto', extras: X.sandwich },
  { cat: 'sandwicheria', base: 'auto', extras: X.sandwich },

  // Ensaladas y fruta
  { ids: ['en10'], base: [], extras: X.ensalada },
  { cat: 'ensaladas', base: 'auto', extras: X.ensalada },
  { ids: ['fr05', 'fr06'], base: [], extras: X.fruta },
  { ids: ['fr04'], base: 'auto', extras: [] },
  { cat: 'fruta', base: 'auto', extras: X.fruta },

  // Clásicos
  { ids: ['cl03'], base: [], extras: [] },
  { ids: ['cl04'], choices: [{ label: 'Para acompañar', options: ['Lechera', 'Chocolate', 'Mermelada', 'Mantequilla', 'Miel'] }], base: [], extras: X.clasicos },
  { ids: ['cl02', 'cl02w'], choices: [TOPPING], base: ['Fruta'], extras: X.clasicos },
  { ids: ['cl02b'], choices: [TOPPING], base: ['Tocino'], extras: X.clasicos },
  { cat: 'clasicos', choices: [TOPPING], base: [], extras: X.clasicos },

  // Bebidas
  { sub: 'Licuados', choices: [LICUADO], base: [], extras: X.licuado },
  { ids: ['fr07', 'bf28'], choices: [FRUTA_AGUA], base: [], extras: [] },
  { cat: 'jugos', base: 'auto', extras: X.jugo },
];

// ─── Lectura automática de la descripción del menú ───
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const SKIP_TOKEN = /(^|\s)o(\s|$)|elige|acompañad|^\d|^agua$/i;
export function parseBase(desc) {
  if (!desc) return [];
  const clean = desc.replace(/\([^)]*\)/g, '').replace(/^con\s+/i, '');
  const out = [];
  clean.split(/,\s*|\s+y\s+/).map(t => t.trim()).filter(Boolean).forEach(t => {
    if (SKIP_TOKEN.test(t)) return;
    const n = cap(t);
    if (!out.some(x => x.toLowerCase() === n.toLowerCase())) out.push(n);
  });
  return out;
}

// Devuelve { choices, base, extras:[{id,name,cost}], conTodo } o null si el producto no se personaliza.
export function customFor(it) {
  const r = RULES.find(r =>
    (r.ids && r.ids.includes(it.id)) ||
    (!r.ids && r.sub && it.sub === r.sub) ||
    (!r.ids && !r.sub && r.cat && it.cat && it.cat.id === r.cat));
  if (!r) return null;
  const base = r.base === 'auto' ? parseBase(it.desc) : (r.base || []);
  const extras = (r.extras || []).map(id => ({ id, ...EXTRA_CATALOG[id] })).filter(e => e.name);
  const choices = r.choices || [];
  if (!base.length && !extras.length && !choices.length) return null;
  return { choices, base, extras, conTodo: !!r.conTodo && base.length > 0 };
}
