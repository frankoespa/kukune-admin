import { useState } from "react";
import { pesos } from "./Catalogo";

/* ============================================================
   El cuerpo del diálogo que crea un producto propio en Tiendanube. Lo usan
   las cajas de descubrimiento (pestaña Cajas) y los decants (pestaña
   Tiendanube, modo Decants). Avisa cada cambio por `onCambio`: quien abre el
   diálogo lee lo último al aceptar (molde de `atarAlPasar` en App).

   Trae todo lo que la API deja mandar al crear (doc "Product" y "Product
   Variant" 2025-03), salvo las fotos: la API las pide como un link público y
   la app corre en la compu de Franco, así que van en el panel.
   Lo que valida (medidas > 0, SEO ≤ 70 / 320, video https…) lo hace
   `pedidoDeProducto` en el server; acá solo se cuenta y se avisa.
   ============================================================ */

const estilo = { background: "var(--papel)", borderColor: "var(--linea)", color: "var(--tinta)" };
const campo = "w-full rounded-[3px] border px-2 py-1.5 text-[12.5px]";

/* Peso y medidas del paquete: se recuerdan por tipo de decant y por caja. */
export const CLAVES_ENVIO = ["peso", "ancho", "alto", "profundidad"];
export const envioDe = (v) => Object.fromEntries(CLAVES_ENVIO.map((k) => [k, v[k] ?? ""]));

/* Texto plano para la descripción de Google: la descripción sin la lista. */
const resumenSEO = (descripcion) =>
  String(descripcion ?? "")
    .split("\n")
    .map((r) => r.replace(/^[-•]\s*/, "").trim())
    .filter(Boolean)
    .join(" · ")
    .slice(0, 320);

/* Los valores con los que arranca el diálogo. */
export function inicialProducto({ nombre, descripcion = "", categoria = "", costo = null, marca = "", genero = "", envio = {}, etiquetas = "" }) {
  return {
    nombre,
    descripcion,
    stock: "",
    categoria,
    publicado: false,
    ...envioDe(envio),
    sku: "",
    codigoBarras: "",
    costo: costo > 0 ? String(Math.round(costo)) : "",
    genero,
    marca,
    seoTitulo: String(nombre ?? "").slice(0, 70),
    seoDescripcion: resumenSEO(descripcion),
    etiquetas,
    video: "",
    envioGratis: false,
  };
}

/* Lo que se le pasa a `crearProductoTN`. */
export const datosDeCrear = (v, precio) => ({
  ...v,
  precio,
  stock: v.stock === "" ? null : Number(v.stock),
  categoria: v.categoria || null,
  costo: v.costo === "" ? null : Number(v.costo),
});

function Campo({ etiqueta, ayuda, children, className = "" }) {
  return (
    <label className={`grid content-start gap-1 ${className}`}>
      <span className="k-col">{etiqueta}</span>
      {children}
      {ayuda && <span className="text-[11px]">{ayuda}</span>}
    </label>
  );
}

function Seccion({ titulo, children }) {
  return (
    <fieldset className="grid gap-2 border-t pt-2.5" style={{ borderColor: "var(--linea)" }}>
      <legend className="k-rotulo pr-2 text-[11px]">{titulo}</legend>
      {children}
    </fieldset>
  );
}

export function CuerpoCrearProductoTN({ inicial, precio, categorias, onCambio, aviso = null, recordarMedidas = null }) {
  const [v, setV] = useState(inicial);
  const cambiar = (campos) => {
    const nuevo = { ...v, ...campos };
    setV(nuevo);
    onCambio(nuevo);
  };
  const texto = (clave, extra = {}) => ({
    value: v[clave],
    onChange: (e) => cambiar({ [clave]: e.target.value }),
    className: campo,
    style: estilo,
    ...extra,
  });
  const numero = (clave, extra = {}) =>
    texto(clave, { inputMode: "decimal", className: `${campo} k-num`, onChange: (e) => cambiar({ [clave]: e.target.value.replace(/[^\d.,]/g, "") }), ...extra });

  const faltaEnvio = CLAVES_ENVIO.some((k) => String(v[k]).trim() === "");
  return (
    // El diálogo no scrollea: el cuerpo sí, para que los botones queden a la vista.
    <div data-scroll className="-mr-2 grid max-h-[62vh] gap-3 overflow-y-auto pr-2">
      <p>
        Se crea un producto nuevo en la <strong>tienda real</strong>, a <span className="k-num">{pesos(precio)}</span>. Las fotos se
        agregan después en el panel de Tiendanube: la API las pide como un link público y la app corre en tu compu.
      </p>
      {aviso}

      <Seccion titulo="Producto">
        <Campo etiqueta="Nombre">
          <input {...texto("nombre")} />
        </Campo>
        <div className="grid grid-cols-3 gap-2">
          <Campo etiqueta="Stock" ayuda="Vacío = sin llevar la cuenta.">
            <input {...texto("stock", { inputMode: "numeric", placeholder: "sin límite", className: `${campo} k-num`, onChange: (e) => cambiar({ stock: e.target.value.replace(/\D/g, "") }) })} />
          </Campo>
          <Campo etiqueta="Categoría" className="col-span-2">
            <select {...texto("categoria")}>
              <option value="">sin categoría</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </Campo>
        </div>
        <Campo etiqueta="Descripción" ayuda='Los renglones que empiezan con "-" van como lista.'>
          <textarea {...texto("descripcion", { rows: 5 })} />
        </Campo>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={v.publicado} onChange={(e) => cambiar({ publicado: e.target.checked })} />
          Publicarlo visible ya (si no, nace oculto hasta que le agregues fotos)
        </label>
      </Seccion>

      <Seccion titulo="Envío: peso y medidas del paquete">
        <div className="grid grid-cols-4 gap-2">
          <Campo etiqueta="Peso (kg)">
            <input {...numero("peso", { placeholder: "0,08" })} />
          </Campo>
          <Campo etiqueta="Ancho (cm)">
            <input {...numero("ancho")} />
          </Campo>
          <Campo etiqueta="Alto (cm)">
            <input {...numero("alto")} />
          </Campo>
          <Campo etiqueta="Profundidad (cm)">
            <input {...numero("profundidad")} />
          </Campo>
        </div>
        <p className="text-[11px]" style={{ color: faltaEnvio ? "var(--oxido)" : undefined }}>
          Con el paquete armado, no el frasquito solo: con esto se cotiza el envío.
          {faltaEnvio ? " Si falta alguno, el envío se puede cotizar mal o no cotizar." : ""}
          {recordarMedidas ? ` ${recordarMedidas}` : ""}
        </p>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-[3px]" checked={v.envioGratis} onChange={(e) => cambiar({ envioGratis: e.target.checked })} />
          <span>
            Envío gratis siempre para este producto.{" "}
            <span className="text-[11px]">
              Lo pagás vos en cualquier compra, llegue o no al monto mínimo. La ganancia de la app no lo sabe: la calcula con el envío
              gratis desde el monto de los ajustes.
            </span>
          </span>
        </label>
      </Seccion>

      <Seccion titulo="Identificación">
        <div className="grid grid-cols-2 gap-2">
          <Campo etiqueta="Marca">
            <input {...texto("marca")} />
          </Campo>
          <Campo etiqueta="Género">
            <select {...texto("genero")}>
              <option value="">sin indicar</option>
              <option value="unisex">Unisex</option>
              <option value="female">Mujer</option>
              <option value="male">Hombre</option>
            </select>
          </Campo>
          <Campo etiqueta="SKU" ayuda="Tu código interno. No lo ve el cliente.">
            <input {...texto("sku")} />
          </Campo>
          <Campo etiqueta="Código de barras" ayuda="EAN o GTIN, si tiene.">
            <input {...texto("codigoBarras")} />
          </Campo>
          <Campo etiqueta="Costo" ayuda="Lo ves solo vos, en los reportes de Tiendanube. Precargado con el de la app.">
            <input {...numero("costo")} />
          </Campo>
        </div>
      </Seccion>

      <Seccion titulo="Google y búsqueda">
        <Campo etiqueta={`Título para Google · ${String(v.seoTitulo).length}/70`}>
          <input {...texto("seoTitulo", { maxLength: 70 })} />
        </Campo>
        <Campo etiqueta={`Descripción para Google · ${String(v.seoDescripcion).length}/320`}>
          <textarea {...texto("seoDescripcion", { rows: 3, maxLength: 320 })} />
        </Campo>
        <div className="grid grid-cols-2 gap-2">
          <Campo etiqueta="Etiquetas" ayuda="Separadas por coma. Ayudan al buscador de la tienda.">
            <input {...texto("etiquetas")} />
          </Campo>
          <Campo etiqueta="Video" ayuda="Link de YouTube o Vimeo, con https://">
            <input {...texto("video", { placeholder: "https://…" })} />
          </Campo>
        </div>
      </Seccion>
    </div>
  );
}
