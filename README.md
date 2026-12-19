# Xocoxtly Pedidos — app de clientes

`xocoxtly-customer` es la PWA donde el cliente arma su pedido con el
menú real de Xocoxtly, lo envía y ve en vivo cómo avanza. Usa el mismo proyecto de
Firebase que el POS (`xocoxtly-pos-00`) y el mismo flujo de build
(esbuild → `index.html` → Netlify).

## Cómo funciona

```
Cliente (esta app)                 Firestore                       POS (xocoxtly-pos-native)
──────────────────                 ─────────                       ──────────────────────────
Envía pedido ───────────────► online_orders/{id}  status=pending ──► 🌐 Bandeja "Pedidos en línea"
                                                                     acepta: tiempo + envío (+IVA)
                                                                     → crea orders + order_items
                                                                       en 'pending' (directo a cocina)
Ve el avance ◄─────────────── online_orders.status ◄────────────── OnlineOrderSync lo actualiza solo:
                                                                     cocina → listo → repartidor → entregado
Ve agotados/horario ◄──────── config/online_store ◄──────────────── pestaña "Tienda y agotados"
```

* **Precios:** el POS siempre cobra con *su* `MENU`. Si el cliente vio un precio
  viejo, el asesor ve la diferencia antes de aceptar y el cliente ve el total corregido.
* **Envío:** lo define el asesor al aceptar (igual que hoy en un pedido a domicilio).
* **IVA:** solo si el cliente pide factura (el asesor puede cambiarlo al aceptar),
  con la misma fórmula del POS: `(subtotal + envío) × 16%`.
* **Pedidos del día** (`Viernes — Taco de Pastor`, etc.): solo se pueden pedir ese día.
  Los de precio 0 se muestran como "Precio a consultar".
* **Agotados, horario, WhatsApp, datos de transferencia y aviso:** se editan en el POS.

## Estructura

| Archivo | Tipo | Notas |
| --- | --- | --- |
| `app.jsx` | fuente | Toda la app (React 18 por CDN, Firebase compat 10.7.1). |
| `menu.data.js` | generado | Menú copiado del POS por `npm run sync-menu`. No editar a mano. |
| `index.template.html` | fuente | Shell HTML + estilos con colores corporativos. |
| `build.mjs` | herramienta | Une `app.jsx` + `menu.data.js` y los inyecta en el template. |
| `index.html` | generado | Lo que sirve Netlify. |
| `scripts/sync-menu.mjs` | herramienta | Lee `const MENU=[…]` del `app.jsx` del POS. |
| `service-worker.js`, `manifest.json` | PWA | Mismo esquema de caché que el SW v7 del POS. |

## Uso

```powershell
npm install
# Copiar el menú del POS (por defecto busca ..\xocoxtly-pos-native\app.jsx)
npm run sync-menu
# o con ruta explícita
node scripts\sync-menu.mjs ..\xocoxtly-pos-native\app.jsx
npm run build
python -m http.server 8090   # http://localhost:8090  (o /?demo para modo demostración)
```

**Modo demostración:** abre la app con `?demo` y el pedido no se envía; su avance se
simula solo. Sirve para enseñarla o probar el diseño sin tocar Firestore.

Cada vez que cambies precios o productos en el POS: `npm run sync-menu`, `npm run build`
y despliega. Si se te olvida, no pasa nada grave: el POS reprecia al aceptar.

## Despliegue (Netlify)

1. Crea el repo `xocoxtly/xocoxtly-customer` en GitHub y sube esta carpeta.
2. En Netlify, sitio nuevo desde ese repo (o arrastra la carpeta con `index.html`).
   Es un sitio **separado** del POS, como `xocoxtly-tickets`.
3. Asegúrate de que las reglas de Firestore permiten las colecciones `online_orders` y
   `config` (ver abajo).

## Antes de abrirla al público

1. **Desplegar el POS** (`xocoxtly-pos-native`) y, desde un dispositivo de asesor,
   llenar la pestaña *Tienda y agotados*: horario real, WhatsApp y datos de transferencia.
2. **Reglas de Firestore:** agrega las reglas de `xocoxtly-pos-native/firestore.rules`. Revisa primero
   tus reglas actuales; si siguen en modo prueba con fecha de expiración, el día que expiren
   también se caería esta app.
3. **Datos personales:** los pedidos guardan nombre, teléfono y dirección. Mientras el POS no
   inicie sesión en Firebase, la lista de `online_orders` es legible para quien tenga la
   configuración pública del proyecto. El siguiente paso recomendado es el inicio de sesión
   anónimo en el POS para cerrar esa lectura solo al personal.
4. Haz un pedido real de prueba de punta a punta (domicilio y para recoger) con el equipo.

## Ingredientes y extras (`ingredients.data.js`)

Cada platillo se puede personalizar en la app:

- **Ingredientes incluidos**: ya vienen en el precio; el cliente puede quitarlos ("Sin cebolla"). Se leen de la descripción del menú o se definen a mano en `RULES`.
- **Elecciones** (salsa, pan, sabor…): obligatorias y sin costo.
- **Extras**: tienen costo adicional. Los precios están en `EXTRA_CATALOG` (provisionales, de $5 a $10). Cambia el precio ahí y aplica a todo el menú; luego `npm run build`.

El POS cobra precio base del menú + extras (tope de $50 por extra) y manda a cocina las elecciones, lo que se quitó y los extras.
`npm run sync-menu` no toca este archivo.
