import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { loadEnv } from "vite";

/* ============================================================
   Tiendanube, del lado del server. Mismo molde que vite-plugin-ml.js.

   El client secret y el token viven SOLO acá: el navegador habla con
   /api/tn/* y nunca ve ninguno de los dos.

   · App    → `.env.local` (ignorado por git): TN_CLIENT_ID y TN_CLIENT_SECRET
              (obligatorios). La app se crea en el portal de Partners de
              Tiendanube con el permiso `write_products` y la redirección a
              https://kukune.com.ar (Franco pega la dirección con ?code=…).
   · Token  → datos/tn/tokens.json (como todo `datos/`, fuera de git). El token
              de Tiendanube NO vence (doc "Authentication"): no hay renovación.

   Endpoints:
   · GET  /api/tn/estado                    ¿hay app? ¿hay token? ¿qué tienda?
   · POST /api/tn/autorizar                 la URL para autorizar la app
   · POST /api/tn/autorizar/codigo          {pegado} → canjea el código (dura 5 min)
   · GET  /api/tn/productos                 todos los productos con sus variantes
   · PUT  /api/tn/variantes/<prod>/<var>    {price?, promotional_price?, stock?} (ESCRIBE)
   · GET  /api/tn/categorias                -> {categorias: [{id, nombre}]}
   · PUT  /api/tn/productos/<prod>/categorias {agregar|quitar: id}   (ESCRIBE)
   · POST /api/tn/productos                 crea un producto nuevo (caja de descubrimiento) (ESCRIBE)
   · GET  /api/tn/ventas?desde&hasta        las órdenes del período (permiso `read_orders`), sin datos del comprador
   · GET  /api/tn/cupones                   los cupones de la tienda (permiso de cupones)
   · POST /api/tn/cupones                   crea un cupón (ESCRIBE)
   · PUT  /api/tn/cupones/<id>              cambia un cupón, solo lo que cambió (ESCRIBE)

   Doc oficial: https://tiendanube.dev (la de antes era
   tiendanube.github.io/api-documentation). Versión 2025-03,
   `Authorization: Bearer`, `User-Agent` obligatorio (sin él da 400) y tope de
   2 pedidos por segundo: todo va de a uno.
   ============================================================ */

const API = "https://api.tiendanube.com/2025-03";
const AUTORIZAR = "https://www.tiendanube.com/apps";
// El portal de socios pide el correo de contacto como User-Agent.
const AGENTE = "KUKUNE (frankoespa@gmail.com)";
const POR_PAGINA = 200;
const POR_PAGINA_CUPONES = 100;
const TOPE_PAGINAS_VENTAS = 10; // 2000 órdenes
const RESPIRO_MS = 550; // tope de 2 pedidos por segundo
const FECHA_VALIDA = /^\d{4}-\d{2}-\d{2}$/;

/* Lo que se pega puede ser la dirección entera (…?code=…&state=…) o el código
   solo. Pura y exportada para probarla desde Node. -> { code, state } o null. */
export function extraerCodigoTN(pegado) {
  const texto = String(pegado ?? "").trim();
  const code = texto.match(/[?&]code=([^&\s#]+)/);
  if (code) {
    const state = texto.match(/[?&]state=([^&\s#]+)/);
    return { code: decodeURIComponent(code[1]), state: state ? decodeURIComponent(state[1]) : null };
  }
  return /^[\w-]{10,}$/.test(texto) ? { code: texto, state: null } : null;
}

/* El nombre de un producto viene por idioma ({"es": "…"}). */
const nombreDe = (n) => (typeof n === "string" ? n : n?.es ?? Object.values(n ?? {})[0] ?? "");

const numero = (v) => (v == null || v === "" ? null : Number(v));

/* Lo que la pantalla necesita de una variante. `promocional` es lo que paga el
   cliente cuando hay promoción; si no, paga `precio`. */
export const resumirVariante = (v) => ({
  id: v.id,
  precio: numero(v.price),
  promocional: numero(v.promotional_price),
  stock: v.stock_management === false ? null : numero(v.stock), // null = infinito
  sku: v.sku ?? "",
  valores: (v.values ?? []).map(nombreDe).filter(Boolean).join(" · "),
});

export const resumirProducto = (p) => ({
  id: p.id,
  nombre: nombreDe(p.name),
  publicado: !!p.published,
  imagen: p.images?.[0]?.src ?? null,
  variantes: (p.variants ?? []).map(resumirVariante),
  // Para saber a qué productos les aplica un cupón restringido por categoría.
  categorias: (p.categories ?? []).map((c) => (typeof c === "object" ? c.id : c)),
});

/* El envío de una orden, sumando sus Fulfillment Orders. El listado los puede
   traer a medias (doc "Order"): si a alguno le falta el costo devuelve
   `undefined` y hay que pedir la orden suelta. Sin ninguno, null.
   -> { costo, retiro } | null | undefined */
const resumirEnvio = (o) => {
  const lista = Array.isArray(o.fulfillments) ? o.fulfillments : Array.isArray(o.fulfillment_orders) ? o.fulfillment_orders : [];
  if (!lista.length) return null;
  if (lista.some((f) => !f?.shipping || (f.shipping.type !== "pickup" && f.shipping.merchant_cost?.value == null))) return undefined;
  return {
    costo: lista.reduce((s, f) => s + (Number(f.shipping.merchant_cost?.value) || 0), 0),
    retiro: lista.every((f) => f.shipping.type === "pickup"),
  };
};

/* Lo que la pantalla de ventas necesita de una orden. Nombre, contacto,
   documento y dirección del comprador NO salen de acá: no hacen falta. */
export const resumirOrdenTN = (o) => ({
  id: o.id,
  numero: o.number ?? null,
  // "…+0000" no es ISO estricto: se le agregan los dos puntos.
  fecha: String(o.created_at ?? "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"),
  estado: o.status ?? null,
  pago: o.payment_status ?? null,
  origen: o.storefront ?? null,
  subtotal: Number(o.subtotal) || 0,
  descuento: Number(o.discount) || 0,
  total: Number(o.total) || 0,
  pasarela: o.gateway ?? null,
  pasarelaNombre: o.gateway_name ?? null,
  pasarelaId: o.gateway_id ?? null,
  medio: o.payment_details?.method ?? null,
  cuotas: Number(o.payment_details?.installments) || 1,
  envio: resumirEnvio(o),
  items: (o.products ?? []).map((x) => ({
    productId: x.product_id,
    variantId: x.variant_id,
    nombre: nombreDe(x.name),
    precio: Number(x.price) || 0,
    cantidad: Number(x.quantity) || 0,
  })),
});

/* Crear la variante de un decant (doc "Product Variant" 2025-03): `POST
   /products/<p>/variants` con `values` (uno por cada propiedad del producto) y
   `price`. Sin `stock` nace sin llevar la cuenta (infinito). Pura y exportada
   para probarla desde Node.

   El producto tiene que tener UNA sola propiedad y que sea "Tamaño" (Franco ya
   la tiene en todos, con la variante del frasco entero). Si no, no se crea
   nada: tocar las propiedades le cambiaría la publicación al frasco. Si ya hay
   una variante con ese valor, se devuelve para vincularla en vez de repetirla
   (Tiendanube respondería 422 "Variants cannot be repeated").
   -> { existente: variante } | { cuerpo }. Tira Error con el motivo. */
const sinTildes = (s) => String(s ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const mismoValor = (a, b) => sinTildes(a).replace(/\s+/g, "") === sinTildes(b).replace(/\s+/g, "");

export function pedidoDeVariante({ producto, valor, precio, stock = null }) {
  const atributos = (producto?.attributes ?? []).map(nombreDe);
  if (atributos.length !== 1 || sinTildes(atributos[0]) !== "tamano")
    throw new Error(
      atributos.length === 0
        ? 'El producto no tiene la propiedad "Tamaño". Agregala en el panel de Tiendanube (con la variante del frasco entero) y volvé a probar.'
        : `El producto tiene las propiedades ${atributos.map((a) => `"${a}"`).join(", ")}: la app solo sabe agregar variantes cuando la única es "Tamaño".`
    );
  const texto = String(valor ?? "").trim();
  if (!texto) throw new Error("Falta el tamaño de la variante");
  if (!(Number(precio) > 0)) throw new Error("Precio inválido");
  const existente = (producto.variants ?? []).find((v) => (v.values ?? []).length === 1 && mismoValor(nombreDe(v.values[0]), texto));
  if (existente) return { existente };
  const cuerpo = { values: [{ es: texto }], price: Number(precio) };
  if (stock != null && stock !== "") {
    const n = Number(stock);
    if (!Number.isInteger(n) || n < 0) throw new Error("Stock inválido");
    cuerpo.stock = n;
  }
  return { cuerpo };
}

/* Crear un producto nuevo de una variante (doc "Product" 2025-03): lo usa la
   caja de descubrimiento, que en la tienda es un producto propio. `name` y
   `description` van por idioma, la descripción es HTML, `categories` son ids y
   el precio y el stock van en la única variante. Sin `stock` la variante nace
   sin llevar la cuenta (infinito). `published` y no `visibility`: mandar los
   dos da 422. Pura y exportada para probarla desde Node. Tira Error. */
const escaparHTML = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const esItem = (r) => /^[-•]\s*/.test(r);
export function descripcionHTML(texto) {
  return String(texto ?? "")
    .trim()
    .split(/\n\s*\n/)
    .filter((b) => b.trim())
    .map((b) => {
      const renglones = b.split("\n").map((r) => r.trim()).filter(Boolean);
      const resto = renglones.filter((r) => !esItem(r));
      const items = renglones.filter(esItem);
      const p = resto.length ? `<p>${resto.map(escaparHTML).join("<br>")}</p>` : "";
      const ul = items.length ? `<ul>${items.map((r) => `<li>${escaparHTML(r.replace(/^[-•]\s*/, ""))}</li>`).join("")}</ul>` : "";
      return p + ul;
    })
    .join("");
}

/* Además de lo básico, todo lo que la doc deja mandar al crear (Product y
   Product Variant 2025-03). Lo vacío no se manda.
   · De la variante: `weight` (kg), `width`/`height`/`depth` (cm), todos como
     texto; `sku`, `barcode`, `cost` (> 0 si va) y `gender` (female | male |
     unisex).
   · Del producto: `brand`, `seo_title` (≤ 70) y `seo_description` (≤ 320) por
     idioma, `tags` (separadas por coma), `video_url` (https) y `free_shipping`.
   `requires_shipping` no se manda: un perfume siempre es físico y es el default. */
export const GENEROS_TN = ["female", "male", "unisex"];
const texto = (v) => String(v ?? "").trim();
const medida = (v, nombre) => {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  if (!(n > 0)) throw new Error(`${nombre} inválido`);
  return String(+n.toFixed(3));
};

export function pedidoDeProducto({
  nombre,
  descripcion = "",
  precio,
  stock = null,
  categoria = null,
  publicado = false,
  peso = null,
  ancho = null,
  alto = null,
  profundidad = null,
  sku = "",
  codigoBarras = "",
  costo = null,
  genero = "",
  marca = "",
  seoTitulo = "",
  seoDescripcion = "",
  etiquetas = "",
  video = "",
  envioGratis = false,
}) {
  const n = texto(nombre);
  if (!n) throw new Error("Falta el nombre del producto");
  if (!(Number(precio) > 0)) throw new Error("Precio inválido");
  const variante = { price: Number(precio).toFixed(2) };
  if (stock != null && stock !== "") {
    const k = Number(stock);
    if (!Number.isInteger(k) || k < 0) throw new Error("Stock inválido");
    variante.stock = k;
  }
  for (const [clave, valor, nombreCampo] of [
    ["weight", peso, "Peso"],
    ["width", ancho, "Ancho"],
    ["height", alto, "Alto"],
    ["depth", profundidad, "Profundidad"],
  ]) {
    const m = medida(valor, nombreCampo);
    if (m != null) variante[clave] = m;
  }
  if (texto(sku)) variante.sku = texto(sku);
  if (texto(codigoBarras)) variante.barcode = texto(codigoBarras);
  if (costo != null && costo !== "") {
    const c = Number(costo);
    if (!(c > 0)) throw new Error("El costo tiene que ser mayor a cero");
    variante.cost = c.toFixed(2);
  }
  if (texto(genero)) {
    if (!GENEROS_TN.includes(texto(genero))) throw new Error("Género inválido");
    variante.gender = texto(genero);
  }

  const cuerpo = { name: { es: n }, variants: [variante], published: !!publicado };
  const html = descripcionHTML(descripcion);
  if (html) cuerpo.description = { es: html };
  if (categoria != null && categoria !== "") {
    const c = Number(categoria);
    if (!(c > 0)) throw new Error("Categoría inválida");
    cuerpo.categories = [c];
  }
  if (texto(marca)) cuerpo.brand = texto(marca);
  if (texto(seoTitulo)) {
    if (texto(seoTitulo).length > 70) throw new Error("El título para Google pasa de 70 caracteres");
    cuerpo.seo_title = { es: texto(seoTitulo) };
  }
  if (texto(seoDescripcion)) {
    if (texto(seoDescripcion).length > 320) throw new Error("La descripción para Google pasa de 320 caracteres");
    cuerpo.seo_description = { es: texto(seoDescripcion) };
  }
  const tags = texto(etiquetas)
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  if (tags.length) cuerpo.tags = tags.join(",");
  if (texto(video)) {
    if (!/^https:\/\//i.test(texto(video))) throw new Error("El video tiene que ser un link que empiece con https://");
    cuerpo.video_url = texto(video);
  }
  if (envioGratis) cuerpo.free_shipping = true;
  return cuerpo;
}

/* Lo que se le manda a Tiendanube para crear o cambiar un cupón, revisado antes
   (doc "Coupons" 2025-03). Con `actual` (editar) devuelve solo lo que cambió.
   Pura y exportada para probarla desde Node. Tira Error con el motivo. */
export function pedidoDeCupon(entrada, actual = null) {
  const e = entrada ?? {};
  const salida = {};
  // Tiendanube devuelve "10000.00" y fechas con hora: se comparan normalizados.
  const normal = (v) => {
    if (v == null || v === "") return null;
    if (typeof v === "boolean") return v;
    const s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    return s !== "" && !Number.isNaN(Number(s)) ? Number(s) : s;
  };
  const poner = (campo, valor) => {
    if (!actual || normal(actual[campo]) !== normal(valor)) salida[campo] = valor;
  };
  const code = String(e.code ?? "").trim();
  if (!/^[A-Za-z0-9]+$/.test(code)) throw new Error("El código solo puede tener letras y números, sin espacios");
  poner("code", code);
  if (!["percentage", "absolute", "shipping"].includes(e.type)) throw new Error("Tipo de cupón inválido");
  poner("type", e.type);
  if (e.type !== "shipping") {
    const valor = Number(e.value);
    if (!(valor > 0)) throw new Error("El valor tiene que ser mayor a cero");
    if (e.type === "percentage" && valor > 100) throw new Error("Un porcentaje no puede pasar de 100");
    poner("value", String(valor));
  }
  const minimo = e.min_price == null || e.min_price === "" ? null : Number(e.min_price);
  if (minimo != null && !(minimo >= 0)) throw new Error("El mínimo tiene que ser cero o más");
  poner("min_price", minimo);
  for (const campo of ["start_date", "end_date"]) {
    const f = e[campo] ? String(e[campo]) : null;
    if (f && Number.isNaN(new Date(f).getTime())) throw new Error(`Fecha inválida: ${f}`);
    poner(campo, f);
  }
  const usos = e.max_uses == null || e.max_uses === "" ? null : Number(e.max_uses);
  if (usos != null && !(Number.isInteger(usos) && usos > 0)) throw new Error("La cantidad de usos tiene que ser un número entero");
  poner("max_uses", usos);
  for (const campo of ["first_consumer_purchase", "combines_with_other_discounts", "valid"])
    if (e[campo] != null) poner(campo, !!e[campo]);
  const productos = (e.products ?? []).map(Number).filter((n) => n > 0);
  const categorias = (e.categories ?? []).map(Number).filter((n) => n > 0);
  if (productos.length && categorias.length) throw new Error("Un cupón va por productos o por categorías, no las dos cosas");
  // Productos y categorías: al crear, solo si hay; al editar, solo si cambiaron.
  const ids = (lista) => (lista ?? []).map((x) => Number(typeof x === "object" ? x.id : x)).sort((a, b) => a - b).join();
  if (actual ? ids(actual.products) !== ids(productos) : productos.length) salida.products = productos;
  if (actual ? ids(actual.categories) !== ids(categorias) : categorias.length) salida.categories = categorias;
  return salida;
}

export default function pluginTN() {
  let appId = "";
  let secret = "";

  const montar = (server) => {
    const raiz = path.resolve(server.config.root, "datos", "tn");
    const archivoToken = path.join(raiz, "tokens.json");
    const faltantes = () => [!appId && "TN_CLIENT_ID", !secret && "TN_CLIENT_SECRET"].filter(Boolean);
    let estadoPendiente = null; // `state` del pedido de autorización, solo en memoria

    /* Un token de otra app (se cambió TN_CLIENT_ID) se lee como "no conectado". */
    const leerToken = async () => {
      try {
        const t = JSON.parse(await readFile(archivoToken, "utf8"));
        return t.app_id === appId ? t : null;
      } catch {
        return null;
      }
    };

    const guardarToken = async (r) => {
      const t = { access_token: r.access_token, store_id: r.user_id ?? r.store_id, app_id: appId, scope: r.scope };
      await mkdir(raiz, { recursive: true });
      const tmp = archivoToken.replace(/\.json$/, ".tmp.json");
      await writeFile(tmp, JSON.stringify(t, null, 2), "utf8");
      await rename(tmp, archivoToken);
      return t;
    };

    const tn = async (ruta, opciones = {}) => {
      const t = await leerToken();
      if (!t?.access_token) throw new ErrorTN(401, "Tiendanube no está conectado");
      const r = await fetch(`${API}/${t.store_id}${ruta}`, {
        ...opciones,
        headers: {
          Authorization: `Bearer ${t.access_token}`,
          "User-Agent": AGENTE,
          ...(typeof opciones.body === "string" ? { "content-type": "application/json" } : {}),
        },
      });
      const datos = await r.json().catch(() => ({}));
      if (!r.ok) {
        const detalle = typeof datos.description === "string" ? datos.description : datos.description ? JSON.stringify(datos.description) : "";
        throw new ErrorTN(r.status, [datos.message, detalle].filter(Boolean).join(" — ") || `Error ${r.status}`);
      }
      return datos;
    };

    /* Todos los productos, de a 200 por página hasta que venga una página corta. */
    const productos = async () => {
      const lista = [];
      for (let pagina = 1; pagina <= 50; pagina++) {
        const q = new URLSearchParams({ per_page: String(POR_PAGINA), page: String(pagina), fields: "id,name,published,images,variants,categories" });
        let r;
        try {
          r = await tn(`/products?${q}`);
        } catch (e) {
          // Pasada la última página, Tiendanube responde 404 "Last page is …".
          if (e.codigo === 404 && pagina > 1) break;
          throw e;
        }
        lista.push(...r.map(resumirProducto));
        if (r.length < POR_PAGINA) break;
      }
      return lista;
    };

    /* Los cupones, todas las páginas. Sin el permiso de cupones Tiendanube
       responde 403/401: se avisa qué hacer en vez del error crudo. */
    const sinPermiso = (e) =>
      e.codigo === 403 || e.codigo === 401
        ? new ErrorTN(403, "Falta el permiso de cupones: agregá \"Coupons\" en Datos básicos de la app (portal de socios) y tocá \"Volver a conectar\": el permiso nuevo recién vale al autorizar la app otra vez")
        : e;
    const cupones = async () => {
      const lista = [];
      for (let pagina = 1; pagina <= 20; pagina++) {
        let r;
        try {
          r = await tn(`/coupons?per_page=${POR_PAGINA_CUPONES}&page=${pagina}`);
        } catch (e) {
          if (e.codigo === 404 && pagina > 1) break;
          throw sinPermiso(e);
        }
        lista.push(...r);
        if (r.length < POR_PAGINA_CUPONES) break;
      }
      return lista;
    };

    /* Las órdenes creadas en el período. Solo lectura. A las que cuentan y
       vinieron con el envío a medias se les pide el detalle de a una; si falla,
       quedan con `envio: null` y la pantalla lo dice. */
    const ventas = async (desde, hasta) => {
      const crudas = [];
      let truncado = false;
      for (let pagina = 1; ; pagina++) {
        const q = new URLSearchParams({
          created_at_min: `${desde}T00:00:00-03:00`,
          created_at_max: `${hasta}T23:59:59-03:00`,
          aggregates: "fulfillment_orders",
          per_page: String(POR_PAGINA),
          page: String(pagina),
        });
        let r;
        try {
          r = await tn(`/orders?${q}`);
        } catch (e) {
          // Sin órdenes, o pasada la última página: 404 "Last page is …".
          if (e.codigo === 404) break;
          if (e.codigo === 403 || e.codigo === 401)
            throw new ErrorTN(
              403,
              "Falta el permiso para leer órdenes: agregá \"Orders\" (lectura) en Datos básicos de la app (portal de socios) y tocá \"Volver a conectar\": el permiso nuevo recién vale al autorizar la app otra vez"
            );
          throw e;
        }
        crudas.push(...r);
        if (r.length < POR_PAGINA) break;
        if (pagina === TOPE_PAGINAS_VENTAS) {
          truncado = true;
          break;
        }
        await new Promise((ok) => setTimeout(ok, RESPIRO_MS));
      }
      const ordenes = crudas.map(resumirOrdenTN);
      for (const o of ordenes) {
        if (o.envio !== undefined) continue;
        o.envio = null;
        if (o.estado === "cancelled" || !["paid", "partially_refunded"].includes(o.pago)) continue;
        await new Promise((ok) => setTimeout(ok, RESPIRO_MS));
        try {
          o.envio = resumirEnvio(await tn(`/orders/${o.id}?aggregates=fulfillment_orders`)) ?? null;
        } catch {
          /* queda null: envío desconocido */
        }
      }
      return { ordenes, truncado };
    };

    /* El stock va por POST /products/<p>/variants/stock (doc "Product Variant",
       tiendanube.dev): `replace` con el `id` de la variante escribe en la
       ubicación por defecto, haya o no Múltiples Ubicaciones. Si la variante
       tiene stock en más de una ubicación (`inventory_levels`, solo presente con
       Múltiples Ubicaciones) no se toca: habría que elegir en cuál. Se mira en la
       variante y no en GET /locations, que pediría el permiso `read_locations`. */
    const cambiarStock = async (producto, variante, n) => {
      const actual = await tn(`/products/${producto}/variants/${variante}`);
      if ((actual.inventory_levels?.length ?? 0) > 1)
        throw new ErrorTN(409, "Ese producto tiene stock en varias ubicaciones: cambialo desde Tiendanube");
      const r = await tn(`/products/${producto}/variants/stock`, {
        method: "POST",
        body: JSON.stringify({ action: "replace", value: n, id: Number(variante) }),
      });
      return (Array.isArray(r) ? r : []).find((v) => String(v.id) === String(variante)) ?? actual;
    };

    /* Las categorías de la tienda (solo id y nombre), todas las páginas. */
    const categorias = async () => {
      const lista = [];
      for (let pagina = 1; pagina <= 20; pagina++) {
        let r;
        try {
          r = await tn(`/categories?per_page=${POR_PAGINA}&page=${pagina}&fields=id,name,parent`);
        } catch (e) {
          if (e.codigo === 404 && pagina > 1) break;
          throw e;
        }
        lista.push(...r.map((c) => ({ id: c.id, nombre: nombreDe(c.name), padre: c.parent ?? null })));
        if (r.length < POR_PAGINA) break;
      }
      return lista;
    };

    /* Meter o sacar un producto de UNA categoría sin tocar las demás. En
       `PUT /products/<id>` el campo `categories` REEMPLAZA la lista entera (doc
       "Product" 2025-03: mandarla vacía deja el producto sin categorías), así
       que se relee la lista actual justo antes y se manda completa. Si no
       cambia nada, no se escribe. */
    const moverCategoria = async (producto, { agregar, quitar }) => {
      const id = Number(agregar ?? quitar);
      if (!(id > 0)) throw new ErrorTN(400, "Falta la categoría");
      const actual = await tn(`/products/${producto}?fields=id,categories`);
      const ids = (actual.categories ?? []).map((c) => Number(typeof c === "object" ? c.id : c));
      const nuevas = agregar != null ? (ids.includes(id) ? ids : [...ids, id]) : ids.filter((x) => x !== id);
      if (nuevas.length === ids.length && nuevas.every((x, i) => x === ids[i])) return { categorias: ids, cambio: false };
      const r = await tn(`/products/${producto}`, { method: "PUT", body: JSON.stringify({ categories: nuevas }) });
      return { categorias: (r.categories ?? []).map((c) => (typeof c === "object" ? c.id : c)), cambio: true };
    };

    const cuerpo = async (req) => {
      const partes = [];
      for await (const parte of req) partes.push(parte);
      const texto = Buffer.concat(partes).toString("utf8");
      return texto ? JSON.parse(texto) : {};
    };

    const responder = (res, datos, codigo = 200) => {
      res.statusCode = codigo;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(datos));
    };

    server.middlewares.use("/api/tn", async (req, res) => {
      const ruta = (req.url || "/").split("?")[0].replace(/\/+$/, "") || "/";
      try {
        if (req.method === "GET" && ruta === "/estado") {
          const falta = faltantes();
          if (falta.length) return responder(res, { conectado: false, falta });
          const t = await leerToken();
          if (!t?.access_token) return responder(res, { conectado: false });
          const tienda = await tn("/store?fields=id,name");
          return responder(res, { conectado: true, tienda: nombreDe(tienda.name), storeId: t.store_id });
        }

        if (req.method === "POST" && ruta === "/autorizar") {
          const falta = faltantes();
          if (falta.length) throw new ErrorTN(400, `Falta ${falta.join(" y ")} en .env.local`);
          estadoPendiente = randomBytes(12).toString("hex");
          return responder(res, { url: `${AUTORIZAR}/${appId}/authorize?state=${estadoPendiente}` });
        }

        if (req.method === "POST" && ruta === "/autorizar/codigo") {
          const { pegado } = await cuerpo(req);
          const leido = extraerCodigoTN(pegado);
          if (!leido) throw new ErrorTN(400, "No encontré el código en lo que pegaste");
          if (leido.state && estadoPendiente && leido.state !== estadoPendiente)
            throw new ErrorTN(400, "Ese código es de otro pedido de autorización: volvé a tocar Conectar");
          const r = await fetch(`${AUTORIZAR}/authorize/token`, {
            method: "POST",
            headers: { "content-type": "application/json", "User-Agent": AGENTE },
            body: JSON.stringify({ client_id: appId, client_secret: secret, grant_type: "authorization_code", code: leido.code }),
          });
          const datos = await r.json().catch(() => ({}));
          if (!r.ok || !datos.access_token)
            throw new ErrorTN(r.status || 400, datos.error_description || datos.error || "Tiendanube rechazó el código (dura 5 minutos)");
          await guardarToken(datos);
          estadoPendiente = null;
          const tienda = await tn("/store?fields=id,name");
          return responder(res, { conectado: true, tienda: nombreDe(tienda.name) });
        }

        if (req.method === "GET" && ruta === "/productos") return responder(res, { productos: await productos() });

        /* Crear un producto nuevo (la caja de descubrimiento). Devuelve el
           producto resumido: su única variante es la que se vincula. */
        if (req.method === "POST" && ruta === "/productos") {
          let cuerpoTN;
          try {
            cuerpoTN = pedidoDeProducto(await cuerpo(req));
          } catch (e) {
            throw new ErrorTN(400, e.message);
          }
          const r = await tn("/products", { method: "POST", body: JSON.stringify(cuerpoTN) });
          const producto = resumirProducto(r);
          if (!producto.variantes.length)
            throw new ErrorTN(502, "Tiendanube creó el producto pero no devolvió su variante: buscalo y vinculalo a mano");
          return responder(res, { producto }, 201);
        }

        if (req.method === "GET" && ruta === "/ventas") {
          const q = new URL(req.url, "http://x").searchParams;
          const desde = q.get("desde") ?? "";
          const hasta = q.get("hasta") ?? "";
          if (!FECHA_VALIDA.test(desde) || !FECHA_VALIDA.test(hasta)) throw new ErrorTN(400, "Fechas inválidas (AAAA-MM-DD)");
          if (desde > hasta) throw new ErrorTN(400, "La fecha de inicio es posterior a la de fin");
          return responder(res, await ventas(desde, hasta));
        }

        // Cupones: leer, crear y editar. No se borran desde acá.
        if (req.method === "GET" && ruta === "/cupones") return responder(res, { cupones: await cupones() });
        if (req.method === "POST" && ruta === "/cupones") {
          let cuerpoTN;
          try {
            cuerpoTN = pedidoDeCupon(await cuerpo(req));
          } catch (e) {
            throw new ErrorTN(400, e.message);
          }
          try {
            return responder(res, { cupon: await tn("/coupons", { method: "POST", body: JSON.stringify(cuerpoTN) }) }, 201);
          } catch (e) {
            throw sinPermiso(e);
          }
        }
        const mc = ruta.match(/^\/cupones\/(\d+)$/);
        if (req.method === "PUT" && mc) {
          const pedido = await cuerpo(req);
          let actual;
          try {
            actual = await tn(`/coupons/${mc[1]}`);
          } catch (e) {
            throw sinPermiso(e);
          }
          let cambios;
          try {
            cambios = pedidoDeCupon(pedido, actual);
          } catch (e) {
            throw new ErrorTN(400, e.message);
          }
          if (!Object.keys(cambios).length) throw new ErrorTN(400, "No hay nada que cambiar");
          try {
            return responder(res, { cupon: await tn(`/coupons/${mc[1]}`, { method: "PUT", body: JSON.stringify(cambios) }) });
          } catch (e) {
            throw sinPermiso(e);
          }
        }

        if (req.method === "GET" && ruta === "/categorias") return responder(res, { categorias: await categorias() });
        const mcat = ruta.match(/^\/productos\/(\d+)\/categorias$/);
        if (req.method === "PUT" && mcat) return responder(res, await moverCategoria(mcat[1], await cuerpo(req)));

        /* Agregar la variante de un decant al producto del frasco. Se relee el
           producto (propiedades y variantes) justo antes: lo que se decide sale
           de cómo está HOY en la tienda, no de la lista que tiene la pantalla. */
        const mv = ruta.match(/^\/productos\/(\d+)\/variantes$/);
        if (req.method === "POST" && mv) {
          const pedido = await cuerpo(req);
          const producto = await tn(`/products/${mv[1]}`);
          let plan;
          try {
            plan = pedidoDeVariante({ producto, valor: pedido.valor, precio: pedido.precio, stock: pedido.stock });
          } catch (e) {
            throw new ErrorTN(409, e.message);
          }
          if (plan.existente) return responder(res, { variante: resumirVariante(plan.existente), yaExistia: true });
          const r = await tn(`/products/${mv[1]}/variants`, { method: "POST", body: JSON.stringify(plan.cuerpo) });
          return responder(res, { variante: resumirVariante(r), yaExistia: false }, 201);
        }

        const m = ruta.match(/^\/variantes\/(\d+)\/(\d+)$/);
        if (req.method === "PUT" && m) {
          const [, producto, variante] = m;
          const pedido = await cuerpo(req);
          const cambios = {};
          if (pedido.price != null) {
            if (!(Number(pedido.price) > 0)) throw new ErrorTN(400, "Precio inválido");
            cambios.price = Number(pedido.price);
          }
          if ("promotional_price" in pedido) {
            const promo = pedido.promotional_price;
            if (promo !== null && !(Number(promo) > 0)) throw new ErrorTN(400, "Precio promocional inválido");
            if (promo !== null && cambios.price && !(Number(promo) < cambios.price))
              throw new ErrorTN(400, "El promocional tiene que ser menor que el precio normal");
            cambios.promotional_price = promo === null ? null : Number(promo);
          }
          let stock = null;
          if (pedido.stock != null) {
            stock = Number(pedido.stock);
            if (!Number.isInteger(stock) || stock < 0) throw new ErrorTN(400, "Stock inválido");
          }
          if (!Object.keys(cambios).length && stock == null) throw new ErrorTN(400, "No hay nada que cambiar");
          let r = null;
          if (Object.keys(cambios).length) {
            const ruta = `/products/${producto}/variants/${variante}`;
            r = await tn(ruta, { method: "PUT", body: JSON.stringify(cambios) });
            /* Sacar la promoción: Tiendanube acepta `promotional_price: null` sin
               error pero puede dejar el promocional viejo, y con el precio normal
               bajado al mismo valor la tienda muestra "0% OFF" (le pasó a Franco).
               La doc no dice cómo se borra, así que se mira la respuesta: si
               quedó, se reintenta con texto vacío, y si sigue, se avisa en vez
               de dar por bueno algo que no lo es. */
            if (cambios.promotional_price === null && numero(r?.promotional_price) != null) {
              r = await tn(ruta, { method: "PUT", body: JSON.stringify({ promotional_price: "" }) });
              if (numero(r?.promotional_price) != null)
                throw new ErrorTN(
                  502,
                  `Tiendanube no sacó el precio promocional (quedó en $${numero(r.promotional_price)}). Sacalo a mano en el panel de Tiendanube.`
                );
            }
          }
          if (stock != null) r = await cambiarStock(producto, variante, stock);
          return responder(res, { variante: resumirVariante(r) });
        }

        responder(res, { error: "No existe" }, 404);
      } catch (e) {
        responder(res, { error: e.message }, e.codigo || 500);
      }
    });
  };

  return {
    name: "kukune-tn",
    configResolved(config) {
      const env = loadEnv(config.mode, config.root, "TN_");
      appId = (env.TN_CLIENT_ID || "").trim();
      secret = (env.TN_CLIENT_SECRET || "").trim();
    },
    configureServer: montar,
    configurePreviewServer: montar,
  };
}

class ErrorTN extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.codigo = codigo;
  }
}
