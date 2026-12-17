// scripts/sync-menu.mjs — Copia el MENU del POS a la app de clientes.
//
// El MENU vive en app.jsx del POS (xocoxtly-pos-native). Para no
// mantener dos menús a mano, este script lo lee de ahí y genera menu.data.js.
//
// Uso (desde la carpeta de este repo):
//   npm run sync-menu                                   # usa la ruta por defecto
//   node scripts/sync-menu.mjs ..\ruta\al\pos\app.jsx    # ruta explícita
//
// Corre esto cada vez que cambies precios o productos en el POS, luego
// `npm run build` y despliega. Aunque se te olvide, el POS recalcula los precios
// con SU menú al aceptar cada pedido, así que nunca se cobra un precio viejo.

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(process.argv[2] || resolve(here, '../../xocoxtly-pos-native/app.jsx'));
const OUT = resolve(here, '../menu.data.js');

// Categorías que el cliente no debe ver: el asesor las agrega a mano.
const EXCLUDED_CATS = new Set(['plasticos', 'producto_libre']);

const DAYS = {
  domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6,
};
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const text = readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
const start = text.indexOf('const MENU=[');
if (start < 0) throw new Error(`No encontré "const MENU=[" en ${SRC}`);
const end = text.indexOf('\n];', start);
const body = text.slice(start + 'const MENU='.length, end + 3);
const MENU = new Function(`return ${body.replace(/;\s*$/, '')}`)();

// Subsecciones: los comentarios /* Omelettes */ dentro de cada categoría.
const subById = {};
let sub = null;
for (const raw of body.split('\n')) {
  const line = raw.trim();
  if (/^\{id:"[^"]+",name:"[^"]+",e:"/.test(line) && line.includes('items:[')) { sub = null; continue; }
  const c = line.match(/^\/\*\s*(.+?)\s*\*\/$/);
  if (c) { if (!c[1].includes('───')) sub = c[1]; continue; }
  const it = line.match(/^\{id:"([^"]+)"/);
  if (it) subById[it[1]] = sub;
}

// "Viernes — Taco de Pastor" → días [5] y nombre "Taco de Pastor".
function parseDays(prefix) {
  const tokens = norm(prefix).split(/\s*(?:\/|,|\by\b)\s*/).filter(Boolean);
  if (!tokens.length || !tokens.every(t => t in DAYS)) return null;
  return tokens.map(t => DAYS[t]);
}

function splitName(full) {
  let parts = full.split(' — ');
  let days = null;
  if (parts.length > 1) {
    const d = parseDays(parts[0]);
    if (d) { days = d; parts = parts.slice(1); }
  }
  const title = parts[0].trim();
  const desc = parts.slice(1).join(' — ').trim();
  return { title, desc, days };
}

const out = MENU
  .filter(c => !EXCLUDED_CATS.has(c.id))
  .map(c => ({
    id: c.id,
    name: c.name,
    e: c.e,
    items: c.items
      .filter(i => !i.esLibre)
      .map(i => {
        const { title, desc, days } = splitName(i.name);
        const o = { id: i.id, full: i.name, title, p: i.p };
        if (desc) o.desc = desc;
        if (subById[i.id]) o.sub = subById[i.id];
        if (days) o.days = days;
        return o;
      }),
  }));

const json = JSON.stringify(out);
const version = createHash('sha1').update(json).digest('hex').slice(0, 8);
const count = out.reduce((s, c) => s + c.items.length, 0);

writeFileSync(OUT,
`// GENERADO por scripts/sync-menu.mjs a partir del MENU del POS. No editar a mano.
// Fuente: ${SRC.split(/[\\/]/).slice(-2).join('/')} · ${count} productos · ${new Date().toISOString()}
export const MENU_VERSION = '${version}';
export const MENU = ${JSON.stringify(out, null, 1)};
`);
console.log(`✔ menu.data.js: ${out.length} categorías, ${count} productos (versión ${version})`);
