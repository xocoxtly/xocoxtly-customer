// build.mjs — Xocoxtly Pedidos (app de clientes)
// Mismo flujo que el POS: app.jsx + menu.data.js → esbuild → se inyecta en
// index.template.html en el marcador <!--APP_BUNDLE--> → index.html para Netlify.
//
//   npm run build        # build único
//   npm run watch        # reconstruye al guardar
//   npm run sync-menu    # copia el MENU del POS a menu.data.js

import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const TEMPLATE = resolve(root, 'index.template.html');
const OUT_HTML = resolve(root, 'index.html');

// Identificador de compilación: el aviso de "nueva versión" compara este valor con /version.json.
import { createHash } from 'node:crypto';
function stamp(js, html){
  const id = createHash('sha256').update(js).digest('hex').slice(0, 12);
  writeFileSync(resolve(root, 'version.json'), JSON.stringify({ build: id, builtAt: new Date().toISOString() }) + '\n');
  return html.replace('<!--BUILD_ID-->', () => `<script>window.__BUILD__=${JSON.stringify(id)};</script>`);
}

const WATCHED = ['app.jsx', 'menu.data.js', 'index.template.html'].map(f => resolve(root, f));

async function buildOnce() {
  const t0 = Date.now();
  const result = await build({
    entryPoints: [resolve(root, 'app.jsx')],
    bundle: true,            // une app.jsx + menu.data.js; React y Firebase llegan por CDN (globales)
    format: 'iife',
    loader: { '.jsx': 'jsx' },
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    write: false,
  });
  const js = result.outputFiles[0].text;
  const tpl = readFileSync(TEMPLATE, 'utf8');
  if (!tpl.includes('<!--APP_BUNDLE-->')) throw new Error('index.template.html debe contener <!--APP_BUNDLE-->');
  const banner = '/* Xocoxtly Pedidos — bundle precompilado por esbuild. NO editar a mano; editar app.jsx y correr `npm run build`. */';
  // Reemplazo con función: evita que `$$` dentro del bundle se interprete como token especial.
  writeFileSync(OUT_HTML, stamp(js, tpl.replace('<!--APP_BUNDLE-->', () => `<script>\n${banner}\n${js}\n</script>`)));
  console.log(`✔ build: ${(Buffer.byteLength(js) / 1024).toFixed(1)} KB JS · ${Date.now() - t0} ms · ${OUT_HTML}`);
}

if (process.argv.includes('--watch')) {
  let last = '';
  console.log('👁  watch: app.jsx, menu.data.js, index.template.html');
  setInterval(async () => {
    try {
      const sig = WATCHED.map(f => statSync(f).mtimeMs).join('|');
      if (sig !== last) { last = sig; await buildOnce(); }
    } catch (e) { console.error(e.message); }
  }, 500);
} else {
  await buildOnce();
}
