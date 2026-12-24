import { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Plus,
  Copy,
  Trash2,
  Info,
  TrendingUp,
  TrendingDown,
  Download,
  Upload,
  FileDown,
  ImagePlus,
  X,
  Check,
  Lock,
  ArrowRightToLine,
  RotateCcw,
} from "lucide-react";
import {
  construirPDF,
  nombreArchivoPDF,
  construirPDFPrecios,
  nombreArchivoPrecios,
} from "./pdf";
import {
  listarPedidos,
  leerPedido,
  leerUsos,
  escribirPedido,
  crearPedido,
  borrarPedido,
  urlDePedido,
  leerPerfumes,
  escribirPerfumes,
  AJUSTES_POR_DEFECTO,
  subirFoto,
  fotoComoDataUrl,
  urlFoto,
} from "./almacenamiento";
import Catalogo, { buscarPerfumes, ConVistaPrevia } from "./Catalogo";
import { registrarCosto } from "./historialCostos";
import { aportesPendientes, conStockAsignado, sumarAportes } from "./stock";
import { aplicarDolar, atarAlDolar, conCostoEnPesos, costoAlDolar, costoUSDParaPasar, desatar, estaAtado } from "./dolar";
import MercadoLibre from "./MercadoLibre";
import PestanaTiendaNube from "./PestanaTiendaNube";
import { gananciaDeBanda, preciosDePlanes, resolverPrecios, resolverPreciosDelCatalogo } from "./precios";
import { aplicarAVendibles, asignarTipo, nombreConMedida, pasesDeMedida, resolverDecantsDelCatalogo, soltarEnDecant } from "./cuentasDecant";
import PestanaDecants from "./PestanaDecants";
import PestanaCajas from "./PestanaCajas";
import PestanaResumen from "./PestanaResumen";
import { aplicarACajas, resolverCajas } from "./cuentasCaja";
import { NumberCell } from "./NumberCell";
import { ContextoBloqueo, useBloqueo } from "./bloqueo";

/* ============================================================
   KUKUNE · Análisis de Pedido
   Réplica de la hoja "AnalisisPedido" con recálculo en vivo.
   Todas las fórmulas siguen el Excel original.
   ============================================================ */

/* Qué pedido estabas mirando. Es una preferencia de esta pantalla, no un dato
   del negocio: por eso vive en localStorage y no en los archivos. */
const PEDIDO_ACTIVO = "kukune:pedido-activo";

const DEFAULT_GLOBALS = {
  precioUsdt: 1570,       // Precio Usdt (dólar en pesos)   -> D1
  comisionRedUsdt: 0,     // Comisión Red (Usdt)            -> F1
  envioCorreo: 16000,     // Envío Correo (Pesos)           -> F2
  comisionML: 0.1532,     // Comisión Mercado Libre (%)     -> 15,32%
  // En qué moneda te cobra el proveedor de ESTE pedido. No entra en ninguna
  // fórmula: con "ARS" el dólar queda en 1 y el motor sigue siendo el mismo.
  // Lo único que cambia es cómo se rotula y se formatea la pantalla.
  monedaPedido: "USD",
};

const nuevoProducto = (over = {}) => ({
  id: crypto.randomUUID(),
  producto: "",
  tamano: "",       // Tamaño (ml)
  cantidad: 1,      // C
  costoBase: 0,     // D  Costo Base (usdt)
  otrasComis: 0,    // J  Otras Comisiones (fracción)
  envioML: 7470,    // K  Costo Envío Mercado Libre
  vendeML: true,    // M  Se Vende Por Mercado Libre?
  precioFinal: 0,   // N  Precio Final (precio de venta)
  incluir: true,    // T  Incluir en Totales
  // La fila apunta al catálogo por id. `producto` queda como copia del nombre:
  // hace legible el JSON y sirve de red si la referencia se rompiera.
  perfumeId: null,
  // Margen al que está clavada la fila, como fracción. `null` = precio a mano
  // (el comportamiento de siempre). Si tiene valor, el Precio Final se despeja
  // de acá en cada recálculo: ver src/precios.js.
  margenObjetivo: null,
  ...over,
});

const SEED = [
  nuevoProducto({
    producto: "ARMAF CLUB DE NUIT ICONIC BLUE EDP 105ML",
    tamano: "105",
    cantidad: 10,
    costoBase: 38,
    otrasComis: 0,
    envioML: 7470,
    vendeML: true,
    precioFinal: 90000,
    incluir: true,
  }),
];

/* ---------- Motor de cálculo (idéntico al Excel) ---------- */
function calcular(globals, productos) {
  const { precioUsdt, comisionRedUsdt, envioCorreo, comisionML } = globals;

  // Inversión total en USD = SUM(Costo Total usdt) = SUM(C*D)   -> D2
  const inversionUsdt = productos.reduce(
    (s, p) => s + (p.cantidad || 0) * (p.costoBase || 0),
    0
  );
  const inversionPesos = inversionUsdt * precioUsdt;                 // B2
  const costosExtras = comisionRedUsdt * precioUsdt + envioCorreo;   // H2
  const factorGasto = inversionUsdt === 0 ? 0 : costosExtras / inversionUsdt; // H1

  const filas = productos.map((p) => {
    const costoTotalUsdt = (p.cantidad || 0) * (p.costoBase || 0);          // E
    const costosExtra = (p.costoBase || 0) * factorGasto;                   // F
    const precioSinGanPesos = (p.costoBase || 0) * precioUsdt + costosExtra; // G
    const precioSinGanUsdt = precioUsdt === 0 ? 0 : precioSinGanPesos / precioUsdt; // H (corregido)
    const comisionMLval = (p.precioFinal || 0) * comisionML;                // I
    const costoVentaML =
      comisionMLval + (p.envioML || 0) + (p.precioFinal || 0) * (p.otrasComis || 0); // L
    const gananciaBruta = p.vendeML ? (p.precioFinal || 0) - costoVentaML : (p.precioFinal || 0); // O
    const gananciaBrutaTotal = gananciaBruta * (p.cantidad || 0);           // P
    const gananciaNeta = gananciaBruta - precioSinGanPesos;                 // Q
    const margen = precioSinGanPesos === 0 ? 0 : gananciaNeta / precioSinGanPesos; // R
    const gananciaNetaTotal = gananciaNeta * (p.cantidad || 0);             // S
    return {
      ...p,
      costoTotalUsdt,
      costosExtra,
      precioSinGanPesos,
      precioSinGanUsdt,
      comisionMLval,
      costoVentaML,
      gananciaBruta,
      gananciaBrutaTotal,
      gananciaNeta,
      margen,
      gananciaNetaTotal,
    };
  });

  const gananciaBrutaTotalGeneral = filas
    .filter((f) => f.incluir)
    .reduce((s, f) => s + f.gananciaBrutaTotal, 0); // J2
  const gananciaNetaTotalGeneral = filas
    .filter((f) => f.incluir)
    .reduce((s, f) => s + f.gananciaNetaTotal, 0); // L2

  return {
    filas,
    inversionUsdt,
    inversionPesos,
    costosExtras,
    factorGasto,
    gananciaBrutaTotalGeneral,
    gananciaNetaTotalGeneral,
  };
}

/* ---------- Descomposición del ingreso ----------
   A dónde va cada peso que se cobra por el pedido. No es una fórmula nueva:
   es la misma cadena del Excel sumada sobre las filas incluidas. La identidad
   cierra exacta — ingresos − costo − comisión − envío − otras = ganancia neta —
   porque gananciaNeta ya es precioFinal menos todo eso. */
function descomponerIngreso(filas) {
  const incluidas = filas.filter((f) => f.incluir);
  // Solo entran las filas que ya tienen precio de venta. Una fila incluida con
  // Precio Final en 0 todavía no es una decisión de precio: es una fila a medio
  // cargar. Mezclarlas mostraba el costo de todo el pedido contra el ingreso de
  // las pocas ya cotizadas, y eso pintaba una pérdida enorme que no existe.
  const cotizadas = incluidas.filter((f) => (f.precioFinal || 0) > 0);
  const por = (fn) => cotizadas.reduce((s, f) => s + fn(f) * (f.cantidad || 0), 0);
  return {
    incluidas: incluidas.length,
    cotizadas: cotizadas.length,
    sinPrecio: incluidas.length - cotizadas.length,
    ingresos: por((f) => f.precioFinal || 0),
    costo: por((f) => f.precioSinGanPesos),
    comision: por((f) => (f.vendeML ? f.comisionMLval : 0)),
    envio: por((f) => (f.vendeML ? f.envioML || 0 : 0)),
    otras: por((f) => (f.vendeML ? (f.precioFinal || 0) * (f.otrasComis || 0) : 0)),
    neta: cotizadas.reduce((s, f) => s + f.gananciaNetaTotal, 0),
  };
}

/* ---------- Formateadores ---------- */
const ars = (n) =>
  new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 0,
  }).format(Number.isFinite(n) ? n : 0);

const arsExact = (n) =>
  new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);

const usd = (n) =>
  new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);

/* es-AR: coma decimal, como el resto de los números de la app. */
const pct = (n, decimales = 1) =>
  new Intl.NumberFormat("es-AR", {
    style: "percent",
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  }).format(Number.isFinite(n) ? n : 0);

/* ---------- Fotos ----------
   Se guardan como data URL dentro del mismo JSON de localStorage, así que hay
   que achicarlas sí o sí: el navegador da unos pocos MB en total. 700 px de
   lado largo alcanza de sobra para el PDF (la foto se imprime a ~86 mm). */
const FOTO_MAX_LADO = 700;
const FOTO_CALIDAD = 0.72;

async function comprimirImagen(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const escala = Math.min(1, FOTO_MAX_LADO / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * escala));
  const h = Math.max(1, Math.round(bitmap.height * escala));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF"; // los PNG con transparencia quedarían negros en JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  return canvas.toDataURL("image/jpeg", FOTO_CALIDAD);
}

/* ---------- Inputs controlados ---------- */
function TextCell({ value, onChange, placeholder }) {
  const bloqueado = useBloqueo();
  return (
    <input
      value={value ?? ""}
      placeholder={placeholder}
      readOnly={bloqueado}
      onChange={(e) => !bloqueado && onChange(e.target.value)}
      className="w-full rounded-[3px] border px-2 py-1.5 text-[12.5px] transition focus:outline-none"
      style={{
        background: bloqueado ? "var(--vidrio-hondo)" : "var(--papel)",
        borderColor: "var(--linea)",
        color: bloqueado ? "var(--humo)" : "var(--tinta)",
        cursor: bloqueado ? "not-allowed" : undefined,
      }}
    />
  );
}

function CheckCell({ value, onChange }) {
  const bloqueado = useBloqueo();
  return (
    <button
      type="button"
      onClick={() => !bloqueado && onChange(!value)}
      disabled={bloqueado}
      role="switch"
      aria-checked={value}
      aria-disabled={bloqueado || undefined}
      title={
        bloqueado
          ? "El pedido está cerrado"
          : value
          ? "Activado — tocá para desactivar"
          : "Desactivado — tocá para activar"
      }
      className="mx-auto block min-w-[44px] rounded-full px-3 py-1 text-[11px] font-bold tracking-wide"
      style={{
        backgroundColor: value ? "#2E7D5B" : "#E7E4DC",
        color: value ? "#FFFFFF" : "#8A857C",
        border: value ? "1px solid #2E7D5B" : "1px solid #D8D4CB",
        opacity: bloqueado ? 0.55 : 1,
        cursor: bloqueado ? "not-allowed" : undefined,
      }}
    >
      {value ? "SÍ" : "NO"}
    </button>
  );
}

function FotoCell({ value, onChange, nombre }) {
  const inputRef = useRef(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(false);

  const elegir = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite volver a elegir el mismo archivo
    if (!file) return;
    setCargando(true);
    setError(false);
    try {
      onChange(await comprimirImagen(file));
    } catch (err) {
      setError(true);
    } finally {
      setCargando(false);
    }
  };

  return (
    <div className="relative mx-auto w-[46px]">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        onChange={elegir}
        className="hidden"
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        title={
          error
            ? "No se pudo leer esa imagen. Probá con otra."
            : value
            ? "Cambiar la foto"
            : "Cargar una foto"
        }
        className="block h-[46px] w-[46px] overflow-hidden rounded-md border transition"
        style={{
          borderColor: error ? "#C0392B" : value ? "#DAD6CD" : "#D8D4CB",
          borderStyle: value ? "solid" : "dashed",
          backgroundColor: value ? "#FFFFFF" : "#F6F4EF",
        }}
      >
        {cargando ? (
          <span className="text-[9px] text-[var(--humo-claro)]">···</span>
        ) : value ? (
          <img
            src={value}
            alt={nombre ? `Foto de ${nombre}` : "Foto del perfume"}
            className="h-full w-full object-cover"
          />
        ) : (
          <ImagePlus size={16} className="mx-auto text-[var(--humo-claro)]" />
        )}
      </button>
      {value && !cargando && (
        <button
          type="button"
          onClick={() => onChange(null)}
          title="Quitar la foto"
          className="absolute -right-1.5 -top-1.5 rounded-full bg-white p-0.5 text-[#9A958A] shadow-sm ring-1 ring-[#DAD6CD] hover:text-[#C0392B] transition"
        >
          <X size={11} />
        </button>
      )}
    </div>
  );
}

/* El par Precio Final / Margen. */
function ParPrecioMargen({ fila, onPrecio, onVolverAlCatalogo }) {
  const bloqueado = useBloqueo();
  const td = "px-2 py-1.5 border-b border-[#EFEDE7]";
  /* El precio sale del catálogo (venta directa) salvo que lo escribas: ahí la
     fila queda "a mano" y aparece la flecha para volver al del catálogo. Una
     fila clavada a un margen (de antes, ya no se clava desde acá) cuenta como a
     mano. El margen es solo lectura: lo que te deja ESTE pedido a ese precio. */
  const aMano = fila.origenPrecio === "mano";
  const desdeCatalogo = fila.origenPrecio === "catalogo";

  return (
    <>
      <td className={td}>
        <div className="relative">
          <NumberCell
            value={fila.precioFinal}
            onChange={(v) => onPrecio(fila.id, v)}
            suffix="ARS"
            className="font-semibold"
            style={desdeCatalogo ? { color: "var(--humo)", fontWeight: 500 } : undefined}
          />
          {aMano && !bloqueado && (
            <button
              type="button"
              onClick={() => onVolverAlCatalogo(fila.id)}
              title="Volver al precio de venta directa del catálogo"
              aria-label="Volver al precio del catálogo"
              className="absolute -right-1.5 -top-1.5 rounded-full bg-white p-0.5 transition"
              style={{ color: "var(--humo)", boxShadow: "0 0 0 1px var(--linea)" }}
            >
              <RotateCcw size={10} />
            </button>
          )}
        </div>
        <span className="mt-0.5 block text-right text-[10px]" style={{ color: "var(--humo-claro)" }}>
          {desdeCatalogo ? "del catálogo" : aMano ? "a mano" : bloqueado ? "sin precio" : "sin precio en el catálogo"}
        </span>
      </td>
      <td className={td}>
        <CalcCell tone={(fila.precioFinal || 0) > 0 ? (fila.margen >= 0 ? "pos" : "neg") : undefined}>
          {(fila.precioFinal || 0) > 0 ? pct(fila.margen, 1) : "—"}
        </CalcCell>
      </td>
    </>
  );
}

/* Celda Producto: busca en el catálogo mientras escribís.

   El nombre no se tipea libre — sale del catálogo. Si lo que escribiste no está,
   la última opción de la lista lo da de alta con ese nombre y engancha la fila.
   Ese alta va sin foto: la foto se carga solo en la pantalla del catálogo. */
function BuscadorPerfume({ fila, perfumes, huerfana, yaUsados, onElegir, onCrear }) {
  const bloqueado = useBloqueo();
  const [consulta, setConsulta] = useState(null); // null = mostrando el nombre guardado
  const [abierto, setAbierto] = useState(false);
  const [resaltado, setResaltado] = useState(0);
  // Los que ya están en otra fila del pedido se muestran a pedido (ver abajo).
  const [verUsados, setVerUsados] = useState(false);
  const contenedor = useRef(null);
  const campo = useRef(null);
  // Posición de la lista en coordenadas de pantalla. La lista se dibuja en un
  // portal al body: dentro de la celda quedaba recortada por el `overflow` de
  // la tabla y se veía cortada por abajo.
  const [caja, setCaja] = useState(null);

  const texto = consulta ?? fila.producto ?? "";
  /* Un perfume va una sola vez por pedido: los que ya están en otra fila no se
     ofrecen. Se pueden mostrar a pedido —igual que las publicaciones ya
     vinculadas en el buscador de ML— porque el caso legítimo existe: el mismo
     perfume comprado a dos proveedores en la misma compra, con dos costos. Solo
     se esconden, no se prohíben. */
  const { coincidencias, ocultos } = useMemo(() => {
    if (consulta === null) return { coincidencias: [], ocultos: 0 };
    const todas = buscarPerfumes(perfumes, consulta);
    const libres = todas.filter((p) => p.id === fila.perfumeId || !yaUsados?.has(p.id));
    const lista = verUsados ? todas : libres;
    return { coincidencias: lista.slice(0, 8), ocultos: todas.length - libres.length };
  }, [perfumes, consulta, yaUsados, verUsados, fila.perfumeId]);
  const puedeCrear =
    consulta !== null &&
    consulta.trim().length > 0 &&
    !perfumes.some((p) => p.nombre.trim().toLowerCase() === consulta.trim().toLowerCase());

  const opciones = [...coincidencias, ...(puedeCrear ? [{ crear: true }] : [])];

  const medir = () => {
    const r = campo.current?.getBoundingClientRect();
    if (r) setCaja({ left: r.left, top: r.top, bottom: r.bottom, width: r.width });
  };

  const abrir = () => {
    if (bloqueado) return; // pedido cerrado: la lista ni se despliega
    setConsulta("");
    setAbierto(true);
    medir();
  };

  const cerrar = () => {
    setAbierto(false);
    setConsulta(null);
    setResaltado(0);
    setCaja(null);
    setVerUsados(false);
  };

  // La tabla scrollea por dentro: si se mueve, la lista tiene que seguir al campo.
  useEffect(() => {
    if (!abierto) return;
    const seguir = () => medir();
    window.addEventListener("scroll", seguir, true);
    window.addEventListener("resize", seguir);
    return () => {
      window.removeEventListener("scroll", seguir, true);
      window.removeEventListener("resize", seguir);
    };
  }, [abierto]);

  const elegir = (opcion) => {
    if (!opcion) return;
    if (opcion.crear) onElegir(onCrear(consulta.trim()));
    else onElegir(opcion);
    cerrar();
  };

  const teclas = (e) => {
    if (!abierto || !opciones.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setResaltado((i) => (i + 1) % opciones.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setResaltado((i) => (i - 1 + opciones.length) % opciones.length); }
    else if (e.key === "Enter") { e.preventDefault(); elegir(opciones[resaltado]); }
    else if (e.key === "Escape") cerrar();
  };

  return (
    <div className="relative" ref={contenedor}>
      <input
        ref={campo}
        value={texto}
        placeholder="Buscar en el catálogo"
        onFocus={abrir}
        onBlur={() => setTimeout(cerrar, 120)} // da tiempo al clic de la lista
        readOnly={bloqueado}
        onChange={(e) => {
          if (bloqueado) return;
          setConsulta(e.target.value);
          setAbierto(true);
          setResaltado(0);
          medir();
        }}
        onKeyDown={bloqueado ? undefined : teclas}
        title={
          bloqueado
            ? "El pedido está cerrado"
            : huerfana
            ? "Este perfume ya no está en el catálogo. Elegí otro de la lista."
            : undefined
        }
        className="w-full rounded-[3px] border px-2 py-1.5 text-[12.5px] transition focus:outline-none"
        style={{
          background: bloqueado ? "var(--vidrio-hondo)" : huerfana ? "#FDF3F1" : "var(--papel)",
          // ámbar: falta elegir perfume · óxido: apunta a uno que ya no existe
          borderColor: huerfana
            ? "var(--oxido)"
            : fila.perfumeId
            ? "var(--linea)"
            : "var(--ambar)",
          color: bloqueado ? "var(--humo)" : "var(--tinta)",
          cursor: bloqueado ? "not-allowed" : undefined,
        }}
      />
      {abierto && (opciones.length > 0 || ocultos > 0) && caja && createPortal(
        <ul
          className="fixed z-[80] max-h-[280px] overflow-auto rounded-[4px] border py-1 shadow-xl"
          style={{
            background: "var(--papel)",
            borderColor: "var(--linea)",
            width: Math.max(caja.width, 320),
            left: Math.min(caja.left, window.innerWidth - Math.max(caja.width, 320) - 8),
            // Si abajo no entra, se abre para arriba.
            ...(window.innerHeight - caja.bottom < 300 && caja.top > 300
              ? { bottom: window.innerHeight - caja.top + 4 }
              : { top: caja.bottom + 4 }),
          }}
        >
          {/* Va contra `coincidencias`, no contra `opciones`: con "Crear …" en la
              lista, opciones nunca llega a cero y el aviso no aparecía justo
              cuando más hace falta — sin él, lo único visible es "Crear", que
              invita a duplicar en el catálogo un perfume que ya existe. */}
          {coincidencias.length === 0 && ocultos > 0 && (
            <li className="k-col px-2 py-1.5" style={{ color: "var(--humo-claro)" }}>
              {ocultos === 1 ? "El que coincide ya está cargado" : "Los que coinciden ya están cargados"} en
              este pedido.
            </li>
          )}
          {opciones.map((o, i) => (
            <li key={o.crear ? "crear" : o.id}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => elegir(o)}
                onMouseEnter={() => setResaltado(i)}
                className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[12.5px]"
                style={{ background: i === resaltado ? "#F4F6F2" : "transparent" }}
              >
                {o.crear ? (
                  <>
                    <Plus size={14} style={{ color: "var(--ambar)" }} />
                    <span style={{ color: "var(--ambar)" }}>
                      Crear &laquo;{consulta.trim()}&raquo; en el catálogo
                    </span>
                  </>
                ) : (
                  <>
                    <span
                      className="h-7 w-7 shrink-0 overflow-hidden rounded-[2px]"
                      style={{ background: "#F4F6F2" }}
                    >
                      {o.foto && (
                        <img src={urlFoto(o.foto)} alt="" className="h-full w-full object-cover" />
                      )}
                    </span>
                    <span style={{ color: "var(--tinta)" }}>{o.nombre}</span>
                    {yaUsados?.has(o.id) && o.id !== fila.perfumeId ? (
                      <span className="k-col ml-auto" style={{ color: "var(--oxido)" }}>
                        ya en este pedido
                      </span>
                    ) : (
                      !o.foto && (
                        <span className="k-col ml-auto" style={{ color: "var(--humo-claro)" }}>
                          sin foto
                        </span>
                      )
                    )}
                  </>
                )}
              </button>
            </li>
          ))}
          {ocultos > 0 && (
            <li>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setVerUsados((v) => !v)}
                className="k-col w-full border-t px-2 py-2 text-left transition hover:bg-[#F4F6F2]"
                style={{ borderColor: "var(--linea)", color: "var(--humo)" }}
              >
                {verUsados
                  ? "Ocultar los ya cargados"
                  : `Mostrar ${ocultos === 1 ? "el ya cargado" : `los ${ocultos} ya cargados`}`}
              </button>
            </li>
          )}
        </ul>,
        document.body
      )}
    </div>
  );
}

/* La foto se ve, no se toca: se carga en el catálogo.
   Al pasar el mouse por encima se agranda, que con 46 px es la única forma de
   reconocer un frasco sin irse a la otra pantalla. */
function FotoDeFila({ perfume, huerfana }) {
  if (!perfume) {
    return (
      <div
        className="mx-auto flex h-[46px] w-[46px] items-center justify-center rounded-md"
        title={huerfana ? "Este perfume ya no está en el catálogo" : undefined}
        style={{
          background: huerfana ? "#FDF3F1" : "#F4F6F2",
          border: huerfana ? "1px dashed var(--oxido)" : "none",
        }}
      >
        {huerfana && <X size={14} style={{ color: "var(--oxido)" }} />}
      </div>
    );
  }
  return (
    <ConVistaPrevia archivo={perfume.foto} nombre={perfume.nombre}>
      <div
        className="mx-auto h-[46px] w-[46px] overflow-hidden rounded-md border"
        title={
          perfume.foto
            ? perfume.nombre
            : `${perfume.nombre} todavía no tiene foto — se carga en el catálogo`
        }
        style={{
          borderColor: "var(--linea)",
          borderStyle: perfume.foto ? "solid" : "dashed",
          background: perfume.foto ? "var(--papel)" : "#F4F6F2",
        }}
      >
        {perfume.foto ? (
          <img
            src={urlFoto(perfume.foto)}
            alt={`Foto de ${perfume.nombre}`}
            className="h-full w-full object-cover"
          />
        ) : (
          <ImagePlus size={15} className="mx-auto mt-3.5" style={{ color: "var(--humo-claro)" }} />
        )}
      </div>
    </ConVistaPrevia>
  );
}

/* Diálogo propio para pedir un nombre o confirmar algo.

   No se usa `window.prompt` ni `window.confirm`: en el navegador embebido
   `prompt()` directamente no existe y `confirm()` devuelve siempre false, así que
   los botones que dependían de ellos no hacían nada — y sin decir por qué. */
function Dialogo({ dialogo, onCerrar }) {
  const [valor, setValor] = useState("");
  const campo = useRef(null);
  const caja = useRef(null);

  useEffect(() => {
    setValor(dialogo?.valor ?? "");
    if (dialogo?.conCampo) setTimeout(() => campo.current?.select(), 30);
    // Una lista larga tiene que abrirse arriba de todo: el navegador a veces
    // conserva el scroll y el diálogo aparece empezado por el medio.
    caja.current?.querySelectorAll("[data-scroll]").forEach((e) => (e.scrollTop = 0));
  }, [dialogo]);

  if (!dialogo) return null;
  const puedeAceptar = !dialogo.conCampo || valor.trim().length > 0;
  const aceptar = () => {
    if (!puedeAceptar) return;
    onCerrar();
    dialogo.onAceptar?.(valor.trim());
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      onClick={onCerrar}
    >
      {/* `ancho` lo usan los diálogos que muestran una lista; el resto queda en md. */}
      <div
        ref={caja}
        role="dialog"
        aria-modal="true"
        aria-label={dialogo.titulo}
        className={`w-full ${dialogo.ancho ?? "max-w-md"} rounded-[5px] p-5 shadow-xl`}
        style={{ background: "var(--papel)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-2 text-[15px] font-semibold" style={{ color: "var(--tinta)" }}>
          {dialogo.titulo}
        </h3>
        {/* Un div y no un <p>: el texto puede traer una lista (párrafos, grillas). */}
        {dialogo.texto && (
          <div className="mb-3 text-[12.5px]" style={{ color: "var(--humo)" }}>
            {dialogo.texto}
          </div>
        )}
        {dialogo.conCampo && (
          <input
            ref={campo}
            value={valor}
            onChange={(e) => setValor(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") aceptar();
              if (e.key === "Escape") onCerrar();
            }}
            placeholder={dialogo.marcador}
            className="mb-4 w-full rounded-[3px] border px-2 py-2 text-[13px]"
            style={{ background: "var(--papel)", borderColor: "var(--linea)", color: "var(--tinta)" }}
          />
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            onClick={onCerrar}
            className="rounded-[3px] border px-3 py-1.5 text-[12.5px]"
            style={{ borderColor: "var(--linea)", color: "var(--humo)" }}
          >
            Cancelar
          </button>
          {/* Segunda acción, para cuando hay dos salidas razonables y elegir por
              el usuario sería decidir algo que no nos toca. */}
          {dialogo.segunda && (
            <button
              onClick={() => {
                onCerrar();
                dialogo.segunda.onAceptar?.();
              }}
              className="rounded-[3px] border px-3 py-1.5 text-[12.5px] font-medium"
              style={{ borderColor: "var(--tinta)", color: "var(--tinta)" }}
            >
              {dialogo.segunda.etiqueta}
            </button>
          )}
          <button
            onClick={aceptar}
            disabled={!puedeAceptar}
            className="rounded-[3px] px-3.5 py-1.5 text-[12.5px] font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-40"
            style={{ background: dialogo.peligro ? "var(--oxido)" : "var(--tinta)" }}
          >
            {dialogo.etiquetaOk ?? "Aceptar"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Pasar los costos del pedido al catálogo ----------
   El Precio sin Ganancia de la fila es lo que el perfume terminó costando puesto
   acá (costo del proveedor × dólar + su parte de los costos extras), y eso es
   exactamente lo que el catálogo llama `costo`. Esto solo arma la lista de qué
   cambiaría; quién la llama decide con qué filas (las incluidas, o una sola).
   Si el mismo perfume está en dos filas, se promedia **por unidad** (ponderado
   por cantidad): el costo del catálogo es por unidad, no por fila.

   `yaPasado` es el último pase de ESTE pedido a ese perfume (`pasesDeCosto`,
   en el perfume del catálogo), o null: lo usa el diálogo para avisar y saltear
   lo que ya se pasó. */
const ultimoPase = (perfume, pedidoId) => {
  const pases = Array.isArray(perfume?.pasesDeCosto) ? perfume.pasesDeCosto : [];
  for (let i = pases.length - 1; i >= 0; i--) if (pases[i].pedido === pedidoId) return pases[i];
  return null;
};

function costosParaElCatalogo(filas, perfumePorId, monedaPedido = "USD", dolarCatalogo = 0, pedidoId = null) {
  const porPerfume = new Map();
  for (const f of filas) {
    if (!f.perfumeId || !(f.precioSinGanPesos > 0)) continue;
    const perfume = perfumePorId.get(f.perfumeId);
    if (!perfume) continue; // fila huérfana: el perfume ya no está en el catálogo
    const unidades = Math.max(1, Number(f.cantidad) || 1);
    const acum = porPerfume.get(f.perfumeId) ?? { perfume, pesos: 0, usd: 0, unidades: 0 };
    acum.pesos += f.precioSinGanPesos * unidades;
    // En dólares, para atarlo: el "s/Gan. USD" si el pedido es en dólares, o
    // sus pesos al dólar del catálogo si es en pesos.
    acum.usd += costoUSDParaPasar(f, monedaPedido, dolarCatalogo) * unidades;
    acum.unidades += unidades;
    porPerfume.set(f.perfumeId, acum);
  }
  return [...porPerfume.values()]
    .map(({ perfume, pesos, usd, unidades }) => ({
      id: perfume.id,
      nombre: perfume.nombre,
      actual: Number(perfume.costo) || 0,
      nuevo: Math.round(pesos / unidades),
      nuevoUSD: usd / unidades,
      actualUSD: Number(perfume.costoUSD) || 0,
      atado: estaAtado(perfume),
      yaPasado: pedidoId ? ultimoPase(perfume, pedidoId) : null,
    }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

/* Las cifras de un renglón del pase según se ate o no al dólar. Atado: el
   costo sale de los dólares al dólar del catálogo, y el promedio se hace en
   dólares (contra el USD guardado, o el costo de hoy pasado a dólares). */
function cifrasDelPase(p, atar, dolar) {
  if (!atar) return { nuevo: p.nuevo, promedio: p.actual > 0 ? promediado(p) : null };
  const actualUSD = p.actualUSD > 0 ? p.actualUSD : p.actual > 0 ? p.actual / dolar : 0;
  const promedioUSD = actualUSD > 0 ? (actualUSD + p.nuevoUSD) / 2 : null;
  return {
    nuevo: costoAlDolar(p.nuevoUSD, dolar),
    promedio: promedioUSD === null ? null : costoAlDolar(promedioUSD, dolar),
    nuevoUSD: p.nuevoUSD,
    promedioUSD,
  };
}

/* El promedio contra lo que ya había: la cuenta que se hacía a mano cuando el
   mismo perfume se le compró a dos proveedores distintos. */
export const promediado = (p) => Math.round((p.actual + p.nuevo) / 2);

/* Encabezado y filas del diálogo de costos comparten esta grilla: si se
   escribieran por separado, se desalinean al primer cambio de ancho. */
const COLUMNAS_COSTO = "grid grid-cols-[minmax(0,1fr)_96px_96px_96px] gap-x-3 items-baseline";

/* El cuerpo del diálogo de "pasar costos al catálogo". Es un componente y no
   JSX suelto porque la casilla "Atar al dólar" cambia las cifras al tildarla:
   atado, el costo sale de los dólares al dólar del catálogo. La casilla le
   avisa a App por `onAtar`, que es lo que lee `aplicarAlCatalogo` al confirmar. */
const fechaCorta = (iso) => (iso ? new Date(iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" }) : "");

function CuerpoDelPase({ lista, uno, dolar, enDolares, atarInicial, onAtar, onSaltear }) {
  const [atar, setAtar] = useState(atarInicial);
  /* Los que ya se pasaron desde este pedido se saltean por defecto: volver a
     apretar por confusión no tiene que mover nada (con Promediar, volvería a
     promediar y correría el costo). Destildando se pasan igual. */
  const yaPasados = lista.filter((p) => p.yaPasado);
  const [saltear, setSaltear] = useState(true);
  const salteando = saltear && yaPasados.length > 0;
  const atando = atar && dolar > 0;
  const yaConCosto = lista.filter((p) => p.actual > 0);
  const seDesatan = !atando ? lista.filter((p) => p.atado).length : 0;
  return (
    <>
      <span className="block mb-2">
        El <b>Precio sin Ganancia</b> {uno ? "de esta fila" : `de ${lista.length} perfumes incluidos`} pasa a
        ser su <b>costo</b> en el catálogo. Cada botón deja la columna que lleva su nombre.
      </span>
      <label
        className={`mb-2 flex items-start gap-2 rounded-[3px] border px-2.5 py-2 text-[12px] ${dolar > 0 ? "cursor-pointer" : "opacity-60"}`}
        style={{ borderColor: "var(--linea)", color: "var(--tinta)" }}
      >
        <input
          type="checkbox"
          className="mt-0.5"
          disabled={!(dolar > 0)}
          checked={atando}
          onChange={(e) => {
            setAtar(e.target.checked);
            onAtar(e.target.checked);
          }}
        />
        <span>
          <b>Atar al dólar</b>
          {dolar > 0 ? (
            <>
              {" "}
              — el costo se guarda en dólares ({enDolares ? "el s/Gan. USD del pedido" : "estos pesos al dólar del catálogo"}) y en
              pesos sale del dólar del catálogo (${new Intl.NumberFormat("es-AR").format(dolar)}): si sube el dólar, sube el costo.
              {enDolares ? "" : " El pedido es en pesos: tildalo si tu proveedor ajusta por dólar."}
            </>
          ) : (
            <> — primero cargá el dólar del catálogo (en el catálogo, al lado de Venta directa).</>
          )}
        </span>
      </label>
      {yaPasados.length > 0 && (
        <label
          className="mb-2 flex cursor-pointer items-start gap-2 rounded-[3px] border px-2.5 py-2 text-[12px]"
          style={{ borderColor: "var(--oxido)", color: "var(--tinta)", background: "#FDF6F4" }}
        >
          <input
            type="checkbox"
            className="mt-0.5"
            checked={saltear}
            onChange={(e) => {
              setSaltear(e.target.checked);
              onSaltear(e.target.checked);
            }}
          />
          <span>
            <b>
              {uno
                ? `Saltearlo: ya lo pasaste desde este pedido el ${fechaCorta(yaPasados[0].yaPasado.fecha)}`
                : `Saltear ${yaPasados.length === 1 ? "el que ya pasaste" : `los ${yaPasados.length} que ya pasaste`} desde este pedido`}
            </b>{" "}
            — pasarlo de nuevo con Promediar vuelve a promediar y corre el costo. Destildá solo si querés repetirlo a
            propósito.
            {!uno && lista.length === yaPasados.length && salteando && (
              <span className="block mt-0.5" style={{ color: "var(--oxido)" }}>
                Ya pasaste todos: tildado, no se cambia nada.
              </span>
            )}
          </span>
        </label>
      )}
      {/* Las tres cifras en columnas, no una frase con flechas: lo que se
          compara es una contra otra, y en renglones envueltos no se sabe
          cuál es de cuál. La lista va entera, con scroll propio — recortada
          a unos pocos obliga a aceptar a ciegas. */}
      <span
        data-scroll
        className="block max-h-[42vh] overflow-y-auto rounded-[3px] border px-2.5 pb-2"
        style={{ borderColor: "var(--linea)" }}
      >
        {/* El encabezado va adentro de la caja que scrollea: afuera, la barra
            de scroll le corre las columnas a las filas y dejan de alinear.
            Sticky para que no se pierda al bajar. */}
        <span
          className={`${COLUMNAS_COSTO} k-col sticky top-0 pt-2 pb-1`}
          style={{ color: "var(--humo)", background: "var(--papel)" }}
        >
          <span />
          <span className="text-right">En el catálogo</span>
          <span className="text-right">Este pedido</span>
          <span className="text-right">Promedio</span>
        </span>
        {lista.map((p) => {
          const c = cifrasDelPase(p, atando, dolar);
          /* El color contesta "¿cambia algo?" de un vistazo: verde si este
             pedido salió más barato que lo que hay guardado, óxido si salió
             más caro, gris si es el mismo número. Sin costo previo no hay
             con qué comparar y queda en tinta. Ámbar no: está reservado
             para la ganancia. */
          const dif = p.actual > 0 ? c.nuevo - p.actual : null;
          const color =
            dif === null ? "var(--tinta)" : dif === 0 ? "var(--humo)" : dif < 0 ? "var(--verde)" : "var(--oxido)";
          return (
            <span
              key={p.id}
              className={`${COLUMNAS_COSTO} text-[11.5px] leading-[1.75]`}
              title={
                dif === null || dif === 0
                  ? p.nombre
                  : `${p.nombre} · ${dif > 0 ? "más caro" : "más barato"} que el catálogo: ${ars(Math.abs(dif))} (${pct(Math.abs(dif) / p.actual, 1)})`
              }
            >
              <span className="truncate" style={{ color: "var(--humo)", opacity: salteando && p.yaPasado ? 0.55 : 1 }}>
                {p.nombre}
                {p.yaPasado && (
                  <span className="ml-1" style={{ color: "var(--oxido)" }}>
                    (ya pasado el {fechaCorta(p.yaPasado.fecha)}
                    {p.yaPasado.modo === "promediar" ? ", promediado" : ""}
                    {salteando ? " · se saltea" : ""})
                  </span>
                )}
                {atando && (
                  <span className="ml-1 k-num" style={{ color: "var(--humo-claro)" }}>
                    US$ {c.nuevoUSD.toFixed(2).replace(".", ",")}
                  </span>
                )}
                {!atando && p.atado && (
                  <span className="ml-1" style={{ color: "var(--oxido)" }}>
                    (se desata del dólar)
                  </span>
                )}
              </span>
              <span className="k-num text-right" style={{ color: "var(--humo)" }}>
                {p.actual > 0 ? ars(p.actual) : "—"}
              </span>
              <span className="k-num text-right font-medium" style={{ color }}>
                {ars(c.nuevo)}
              </span>
              <span className="k-num text-right" style={{ color: "var(--humo)" }}>
                {c.promedio !== null ? ars(c.promedio) : "—"}
              </span>
            </span>
          );
        })}
      </span>
      {yaConCosto.length > 0 && (
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-[11px]">
          <span style={{ color: "var(--verde)" }}>● más barato que el catálogo</span>
          <span style={{ color: "var(--oxido)" }}>● más caro</span>
          <span style={{ color: "var(--humo)" }}>● igual</span>
        </span>
      )}
      <span className="block mt-2">
        {yaConCosto.length > 0 ? (
          <>
            {uno ? (
              <>Ya tenía un costo cargado.</>
            ) : (
              <>
                {yaConCosto.length} {yaConCosto.length === 1 ? "ya tenía" : "ya tenían"} un costo cargado.
              </>
            )}{" "}
            <b>Promediar</b> {uno ? "lo deja" : "los deja"} en la mitad entre ese valor y el de
            este pedido{atando ? " (en dólares)" : ""}, para cuando compraste el mismo perfume a dos proveedores
            {uno ? "" : "; a los demás les pone el de este pedido"}.
          </>
        ) : (
          <>
            {uno ? "No tenía" : "Ninguno tenía"} un costo cargado todavía, así que no hay nada que promediar.
          </>
        )}
        {seDesatan > 0 && (
          <span className="block mt-1" style={{ color: "var(--oxido)" }}>
            {seDesatan === 1 ? "Uno estaba atado al dólar y queda" : `${seDesatan} estaban atados al dólar y quedan`} con el
            costo fijo en pesos.
          </span>
        )}
      </span>
    </>
  );
}

/* Precio sin Ganancia con el atajo para mandarlo al catálogo. El botón aparece
   al pasar el mouse por la fila (`group-hover`) y no ocupa lugar cuando no está:
   son 21 columnas y una más para esto no entra. Va en la celda del número que
   se copia, así no hay que explicar qué se pasa. */
function CostoConPase({ valor, candidato, recienPasado, onPasar }) {
  const distinto = candidato && candidato.actual !== candidato.nuevo;
  return (
    <span className="flex items-center justify-end gap-1.5">
      <CalcCell strong>{ars(valor)}</CalcCell>
      {recienPasado ? (
        <Check size={13} style={{ color: "var(--verde)" }} aria-label="Pasado al catálogo" />
      ) : candidato ? (
        <button
          onClick={() => onPasar([candidato])}
          title={
            (candidato.actual > 0
              ? `Pasar al catálogo · hoy ${ars(candidato.actual)}${distinto ? "" : " (el mismo)"}`
              : "Pasar al catálogo · todavía no tiene costo") +
            (candidato.yaPasado ? ` · ya lo pasaste desde este pedido el ${fechaCorta(candidato.yaPasado.fecha)}` : "")
          }
          aria-label={`Pasar el costo de ${candidato.nombre} al catálogo`}
          className="opacity-0 transition group-hover:opacity-100 focus:opacity-100"
          style={{ color: "var(--humo)" }}
        >
          <ArrowRightToLine size={13} />
        </button>
      ) : null}
    </span>
  );
}

/* El pedido sin los nombres cacheados de cada fila.

   `producto` es una copia del nombre del catálogo: la referencia real es
   `perfumeId`. Comparar ignorando esa copia es lo que permite que un pedido
   cerrado acepte la sincronización de un nombre renombrado en el catálogo y
   rechace cualquier otro cambio. */
function sinNombres(globals, productos) {
  return JSON.stringify({
    globals,
    productos: (productos ?? []).map(({ producto, ...resto }) => resto),
  });
}

/* Celda calculada (solo lectura) */
function CalcCell({ children, tone = "default", strong = false }) {
  const color =
    tone === "pos" ? "var(--verde)" : tone === "neg" ? "var(--oxido)" : "var(--tinta-suave)";
  return (
    <div
      className="k-num px-2 py-1.5 text-right text-[12.5px]"
      style={{ color, fontWeight: strong ? 600 : 400 }}
    >
      {children}
    </div>
  );
}

/* ---------- Encabezado de grupo ---------- */
/* Alto de la barra espejo de scroll. Se pega al viewport de la página. */
const ALTO_BARRA = 12;

/* Alto de la fila de grupos. Lo *impone* (`height`) y a la vez es el offset del
   ColHead, así que los dos no pueden desalinearse.
   OJO: estos dos offsets son relativos al contenedor de la tabla, no a la
   página — el contenedor tiene `overflow-y: auto` (se lo fuerza el
   `overflow-x`), así que es él el scrollport de los `sticky` de adentro. No
   encadenar estos valores con los de la barra espejo: viven en sistemas de
   coordenadas distintos. */
const ALTO_GRUPOS = 32;
// Columnas de la tabla del pedido: 4 + 6 + 2 + 2 de los grupos, más acciones.
// La usan el estado vacío y el pie; si se agrega una columna, se cambia acá.
const COLUMNAS_PEDIDO = 15;

/* El costo que tiene hoy el perfume en el catálogo, al lado del Precio s/Ganancia
   de la fila: se comparan de un vistazo sin pasar el mouse por la flecha del
   pase. Debajo, "igual" si ya coinciden y "pasado dd/mm" si esta fila ya se pasó
   desde este pedido. Solo lectura: el costo se cambia en el catálogo o con el pase. */
function CostoDelCatalogo({ perfume, valor, yaPasado }) {
  const costo = Number(perfume?.costo) || 0;
  if (!perfume || !(costo > 0)) return <CalcCell>—</CalcCell>;
  const igual = Math.round(costo) === Math.round(Number(valor) || 0);
  return (
    <div className="text-right">
      <CalcCell>{ars(costo)}</CalcCell>
      {(igual || yaPasado) && (
        <small className="-mt-1.5 block px-2 pb-1 text-[10.5px]" style={{ color: "var(--humo-claro)" }}>
          {[igual && "igual", yaPasado && `pasado ${fechaCorta(yaPasado.fecha)}`].filter(Boolean).join(" · ")}
        </small>
      )}
    </div>
  );
}

function GroupHead({ label, span, accent }) {
  return (
    <th
      colSpan={span}
      className="sticky z-20 px-3 text-left text-[10px] font-semibold uppercase tracking-[0.14em]"
      style={{
        top: 0,
        background: accent,
        color: "rgba(255,255,255,.9)",
        height: ALTO_GRUPOS,
      }}
    >
      {label}
    </th>
  );
}

/* Ancho exacto de la columna "Incluir". Es la primera y queda fija al hacer
   scroll horizontal, así que "Producto" se pega justo a continuación: los dos
   valores tienen que coincidir o las columnas se superponen. */
const ANCHO_INCLUIR = 72;

function ColHead({ children, w, left }) {
  const fija = left !== undefined;
  return (
    <th
      className={`k-col sticky ${fija ? "z-20" : "z-10"} whitespace-nowrap px-2 py-2`}
      style={{
        top: ALTO_GRUPOS,
        minWidth: w,
        ...(fija ? { width: w, left } : null),
        background: "var(--tinta)",
        color: "#9AA094",
        borderBottom: "1px solid rgba(255,255,255,.12)",
      }}
    >
      {children}
    </th>
  );
}

/* ---------- Persistencia (localStorage) ----------
   Cada guardado escribe dos claves: la principal y un respaldo. Si la principal
   aparece vacía o ilegible al arrancar, se recupera del respaldo en vez de caer
   al SEED — caer al SEED y volver a guardar borraba el pedido entero. */
/* Deja los datos crudos (de localStorage o del archivo) con la forma que espera
   la app: completa globals faltantes y le pone a cada producto los campos que
   se hayan agregado después de que ese dato se guardó. */
export function normalizarEstado(data) {
  const productos = Array.isArray(data?.productos) ? data.productos : null;
  if (!productos || !productos.length) return null;
  const globals = { ...DEFAULT_GLOBALS, ...(data.globals || {}) };
  // Migración de pedidos viejos: antes de que existiera monedaPedido, la forma
  // de armar un pedido en pesos era poner el dólar en 1. Un dólar que vale un
  // peso no es un pedido en dólares, así que se infiere una sola vez y después
  // queda guardado explícito.
  if (data.globals?.monedaPedido === undefined && globals.precioUsdt === 1) {
    globals.monedaPedido = "ARS";
  }
  return {
    globals,
    productos: productos.map((x) => ({ ...nuevoProducto(), ...x })),
  };
}

/* ============================================================ */
export default function App() {
  const tablaRef = useRef(null);
  const [vista, setVista] = useState("pedido");

  /* --- Estado del pedido que se está mirando --- */
  const [globals, setGlobals] = useState(DEFAULT_GLOBALS);
  const [productos, setProductos] = useState([]);
  const [pedidos, setPedidos] = useState([]);           // la lista, sin las filas
  const [pedidoId, setPedidoId] = useState(null);
  const [nombrePedido, setNombrePedido] = useState("");
  /* "abierto" mientras el pedido está en curso; "cerrado" cuando ya llegó todo y
     los números son definitivos. Lo que no tenga estado se lee como abierto, y
     esa lectura NO reescribe el archivo: los pedidos viejos quedan como están
     hasta que cierres uno a mano. */
  const [estadoPedido, setEstadoPedido] = useState("abierto");

  // "cargando" | "archivo" (guarda en disco) | "sin-servidor"
  const [modoGuardado, setModoGuardado] = useState("cargando");
  const [rutaArchivo, setRutaArchivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [avisoCarga, setAvisoCarga] = useState("");
  const [dialogo, setDialogo] = useState(null);

  const [perfumes, setPerfumes] = useState([]);
  const [ajustes, setAjustes] = useState(AJUSTES_POR_DEFECTO);
  const [armandoPrecios, setArmandoPrecios] = useState(false);
  /* El catálogo resuelto: los perfumes con un margen clavado ya traen su precio
     de venta despejado. Es el gemelo de `productosResueltos` y está por la misma
     razón — lo que se guarda, se exporta y va al PDF tiene que ser esto y no el
     estado crudo, o el precio calculado nunca llega al archivo.
     `resolverPreciosDelCatalogo` devuelve el mismo array si no cambió nada, así
     que abrir la pantalla no dispara ningún guardado. */
  /* Los decants se resuelven después, sobre la lista ya resuelta: su costo
     cuelga del costo del perfume. También devuelve el mismo array si nada cambió. */
  const perfumesResueltos = useMemo(
    () => resolverDecantsDelCatalogo(resolverPreciosDelCatalogo(perfumes, ajustes), ajustes),
    [perfumes, ajustes]
  );

  /* Las cajas de descubrimiento viven en `ajustes.cajas` y su costo cuelga de
     los perfumes ya resueltos: sus precios despejados están en estos ajustes, y
     lo que se guarda son ellos (mismo motivo que `perfumesResueltos`).
     Devuelve el mismo objeto si nada cambió. */
  const ajustesResueltos = useMemo(() => resolverCajas(perfumesResueltos, ajustes), [perfumesResueltos, ajustes]);

  const perfumePorId = useMemo(
    () => new Map(perfumesResueltos.map((p) => [p.id, p])),
    [perfumesResueltos]
  );

  /* Qué perfumes ya están cargados en este pedido. Lo lee el buscador de la celda
     Producto para no volver a ofrecerlos: un perfume va una sola vez por pedido. */
  const perfumesDelPedido = useMemo(
    () => new Set(productos.map((p) => p.perfumeId).filter(Boolean)),
    [productos]
  );

  // Foto del estado tal como se cargó, para saber si el usuario cambió algo.
  const jsonInicial = useRef(null);
  const sinNombresInicial = useRef(null);
  // Se levanta una sola vez, para la escritura que cambia el estado del pedido:
  // es lo único que un pedido cerrado acepta además de sincronizar nombres.
  const forzarGuardado = useRef(false);
  // El id del pedido que está en pantalla, leído desde los temporizadores.
  const idActivo = useRef(null);
  idActivo.current = pedidoId;

  /* --- Carga inicial: la lista de pedidos y el que estabas mirando --- */
  useEffect(() => {
    let vigente = true;
    (async () => {
      const lista = await listarPedidos();
      if (!vigente) return;
      if (lista.estado === "sin-servidor") {
        setModoGuardado("sin-servidor");
        return;
      }
      setPedidos(lista.pedidos);

      // Cuál estaba abierto es una preferencia de esta pantalla, no un dato:
      // por eso vive en localStorage y no en los archivos.
      const guardado = localStorage.getItem(PEDIDO_ACTIVO);
      const elegido =
        lista.pedidos.find((p) => p.id === guardado) ?? lista.pedidos[0] ?? null;

      if (!elegido) {
        // Instalación limpia: se crea el primero para que haya dónde escribir.
        const creado = await crearPedido({
          nombre: "Pedido 1",
          globals: DEFAULT_GLOBALS,
          productos: [],
        });
        if (!vigente) return;
        setPedidos([{ id: creado.id, nombre: creado.nombre, filas: 0 }]);
        abrirPedido(creado.id, creado);
      } else {
        const r = await leerPedido(elegido.id);
        if (!vigente) return;
        if (r.estado === "ok") abrirPedido(elegido.id, r.datos);
        else setModoGuardado("sin-servidor");
      }
    })();
    return () => {
      vigente = false;
    };
  }, []);

  // Deja un pedido en pantalla. `jsonInicial` se reinicia acá: es lo que evita
  // que abrir o cambiar de pedido dispare un guardado por sí solo.
  const abrirPedido = (id, datos) => {
    const normalizado = normalizarEstado(datos) ?? {
      globals: { ...DEFAULT_GLOBALS, ...(datos?.globals || {}) },
      productos: [],
    };
    setGlobals(normalizado.globals);
    setProductos(normalizado.productos);
    setNombrePedido(datos?.nombre || "Sin nombre");
    setEstadoPedido(datos?.estado === "cerrado" ? "cerrado" : "abierto");
    setPedidoId(id);
    idActivo.current = id;
    jsonInicial.current = JSON.stringify(normalizado);
    // Marca sin los nombres cacheados: con esto un pedido cerrado puede
    // distinguir "solo se sincronizó un nombre del catálogo" de "alguien tocó
    // un número". Ver la guarda del efecto que persiste.
    sinNombresInicial.current = sinNombres(normalizado.globals, normalizado.productos);
    forzarGuardado.current = false;
    yaGuarda.current = false;
    pendiente.current = null;
    clearTimeout(temporizador.current);
    localStorage.setItem(PEDIDO_ACTIVO, id);
    setModoGuardado("archivo");
    setRutaArchivo(`datos/pedidos/${id}.json`);
    setAvisoCarga("");
  };

  /* Lo que ve el motor, que no es lo que se guarda. En un pedido en pesos el
     dólar del cálculo vale 1 —el proveedor ya cobra en pesos— pero el
     `precioUsdt` que escribió el usuario queda intacto en el estado, para
     cuando vuelva a dólares. Mismo molde que `productosVista`, que le pasa
     `vendeML: false` al motor sin escribirlo en el archivo. */
  const globalsMotor = useMemo(
    () => (globals.monedaPedido === "ARS" ? { ...globals, precioUsdt: 1 } : globals),
    [globals]
  );

  // Pasada previa: las filas clavadas a un margen reciben su Precio Final
  // despejado. Recién después corre el motor de siempre, sin enterarse.
  const productosResueltos = useMemo(() => {
    const conPrecio = resolverPrecios(globalsMotor, productos);
    // El nombre lo manda el catálogo. En la fila queda una copia (hace legible
    // el JSON y sirve de red si la referencia se rompiera), pero si el catálogo
    // dice otra cosa, gana el catálogo: renombrar ahí tiene que verse acá.
    let cambio = false;
    const conNombre = conPrecio.map((p) => {
      const nombre = perfumePorId.get(p.perfumeId)?.nombre;
      if (nombre === undefined || nombre === p.producto) return p;
      cambio = true;
      return { ...p, producto: nombre };
    });
    return cambio ? conNombre : conPrecio;
  }, [globalsMotor, productos, perfumePorId]);

  /* Lo que se VE y se CALCULA, que no es lo que se guarda.
     · Mercado Libre salió de la mesa (tiene su pestaña): toda fila se cuenta como
       venta directa (`vendeML: false`). Las fórmulas del Excel no cambian: es el
       camino que ya seguían los pedidos cerrados, todos sin ML.
     · Precio Final: una fila sin precio propio (0, y sin margen clavado) toma el
       precio de venta directa del catálogo, en vivo. Escribirle un precio la deja
       "a mano"; volver a 0 la devuelve al catálogo.
     Esto NO entra en lo que se guarda (`productosResueltos`): si entrara, abrir
     un pedido lo reescribiría cada vez que el catálogo tenga otro precio. Al
     CERRAR el pedido se escriben (`congelarPrecios`), para que el registro no
     cambie si después se toca el catálogo. Un cerrado no sigue al catálogo. */
  const productosVista = useMemo(
    () =>
      productosResueltos.map((p) => {
        const conPrecioPropio = (p.precioFinal || 0) > 0 || p.margenObjetivo != null;
        const delCatalogo = perfumePorId.get(p.perfumeId)?.precioPublico || 0;
        if (estadoPedido !== "cerrado" && !conPrecioPropio && delCatalogo > 0)
          return { ...p, vendeML: false, precioFinal: delCatalogo, origenPrecio: "catalogo" };
        return {
          ...p,
          vendeML: false,
          origenPrecio: p.precioDelCatalogo ? "catalogo" : conPrecioPropio ? "mano" : null,
        };
      }),
    [productosResueltos, perfumePorId, estadoPedido]
  );
  const R = useMemo(
    () => calcular(globalsMotor, productosVista),
    [globalsMotor, productosVista]
  );
  const D = useMemo(() => descomponerIngreso(R.filas), [R.filas]);

  // El catálogo se lee una vez y se guarda con el mismo respiro que el pedido.
  // `catalogoInicial` evita que abrir la app escriba el archivo por las dudas.
  const catalogoInicial = useRef(null);
  useEffect(() => {
    let vigente = true;
    leerPerfumes().then((r) => {
      if (!vigente) return;
      catalogoInicial.current = JSON.stringify({ perfumes: r.perfumes, ajustes: r.ajustes });
      setPerfumes(r.perfumes);
      setAjustes(r.ajustes);
    });
    return () => {
      vigente = false;
    };
  }, []);

  /* Los usos se releen cada vez que entrás al catálogo: entre visita y visita
     pudiste haber tocado otro pedido. No hace falta más seguido — el pedido en
     pantalla ya se cuenta en vivo. */
  useEffect(() => {
    if (vista !== "catalogo") return;
    let vigente = true;
    leerUsos().then((r) => {
      if (vigente) setUsosGuardados(r.usos);
    });
    return () => {
      vigente = false;
    };
  }, [vista]);

  const guardaCatalogo = useRef(null);
  useEffect(() => {
    if (catalogoInicial.current === null) return; // todavía no cargó
    const json = JSON.stringify({ perfumes: perfumesResueltos, ajustes: ajustesResueltos });
    if (json === catalogoInicial.current) return; // nada cambió
    // La marca se actualiza ACÁ, no cuando el PUT responde. Si se esperara a la
    // respuesta, un cambio hecho mientras la escritura anterior está en vuelo se
    // compara contra una marca vieja; y si ese cambio devuelve el catálogo a una
    // forma ya guardada antes, la comparación da igual y el guardado se saltea
    // en silencio. Pasó: crear un perfume y borrarlo enseguida dejaba el archivo
    // con el perfume que la pantalla ya no mostraba.
    catalogoInicial.current = json;
    clearTimeout(guardaCatalogo.current);
    guardaCatalogo.current = setTimeout(() => {
      escribirPerfumes(perfumesResueltos, ajustesResueltos).catch((e) => {
        // Se suelta la marca para que el próximo cambio reintente.
        catalogoInicial.current = "";
        setErrorGuardado(`No se pudo guardar el catálogo (${e.message}).`);
      });
    }, 800);
  }, [perfumesResueltos, ajustesResueltos]);

  const [showHelp, setShowHelp] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState("");
  const [copiado, setCopiado] = useState(false);
  const [errorGuardado, setErrorGuardado] = useState("");
  const [pasadosAlCatalogo, setPasadosAlCatalogo] = useState("");
  const [pasadoEnFila, setPasadoEnFila] = useState("");
  const cerrado = estadoPedido === "cerrado";
  /* En qué pedidos está cada perfume, según los archivos. Se trae al entrar al
     catálogo y no más seguido: el pedido en pantalla se cuenta en vivo (ver
     `usosPorPerfume`) y al cambiar de pedido `guardarPendiente()` ya dejó el
     archivo al día. */
  const [usosGuardados, setUsosGuardados] = useState({});

  // Guardar en localStorage ante cualquier cambio.
  // Abrir la app NO escribe nada: mientras el estado siga siendo idéntico al que
  // se cargó, no se guarda. Si el arranque cayó al SEED porque el localStorage
  // no se pudo leer en ese momento, guardar acá pisaría el pedido entero con el
  // producto de ejemplo — que es exactamente como se perdieron los datos una vez.
  // La comparación (y no un "primer render") es a propósito: StrictMode corre
  // los efectos dos veces en desarrollo y un contador de renders no alcanza.
  const yaGuarda = useRef(false);
  const temporizador = useRef(null);
  const pendiente = useRef(null); // { id, json } todavía no confirmado en disco

  // Guardar ante cualquier cambio.
  // Abrir un pedido NO escribe nada: mientras el estado siga siendo idéntico al
  // que se cargó, no se guarda. Es lo que evita que un arranque a medias pise
  // un pedido entero — así se perdieron los datos una vez.
  // La comparación (y no un "primer render") es a propósito: StrictMode corre
  // los efectos dos veces en desarrollo y un contador de renders no alcanza.
  useEffect(() => {
    if (modoGuardado !== "archivo" || !pedidoId) return;
    const json = JSON.stringify({ globals, productos: productosResueltos }); // para comparar

    /* Un pedido cerrado está congelado, y esta guarda es la que de verdad lo
       protege: apagar la UI no alcanza. Solo pasan dos cosas:
       · el propio cambio de estado (`forzarGuardado`), y
       · la sincronización de un nombre renombrado en el catálogo — la copia
         guardada en la fila tiene que quedar al día o el archivo envejece con
         nombres que ya no existen. Números, cantidades y precios no se tocan. */
    if (estadoPedido === "cerrado" && !forzarGuardado.current) {
      if (json === jsonInicial.current) return; // nada cambió
      if (sinNombres(globals, productosResueltos) !== sinNombresInicial.current) return;
    } else if (!yaGuarda.current) {
      if (json === jsonInicial.current) return; // nada cambió todavía
      yaGuarda.current = true;
    }

    // El guardado pendiente se marca con el pedido que lo originó. Si al
    // despertarse el temporizador ya estás en otro pedido, NO escribe: sin esto,
    // cambiar de pedido antes de los 800 ms mete los datos de uno en el archivo
    // del otro.
    const idAlProgramar = pedidoId;
    // Lo pendiente lleva el pedido entero, con su nombre. `json` de arriba es
    // solo para comparar contra el estado cargado (que no incluye el nombre).
    pendiente.current = {
      id: idAlProgramar,
      json: JSON.stringify({
        nombre: nombrePedido,
        estado: estadoPedido,
        globals,
        productos: productosResueltos,
      }),
    };
    setGuardando(true);
    clearTimeout(temporizador.current);
    temporizador.current = setTimeout(async () => {
      if (idActivo.current !== idAlProgramar) {
        setGuardando(false);
        return;
      }
      try {
        const r = await escribirPedido(idAlProgramar, {
          nombre: nombrePedido,
          estado: estadoPedido,
          globals,
          productos: productosResueltos,
        });
        setRutaArchivo(r.ruta);
        pendiente.current = null;
        forzarGuardado.current = false;
        setErrorGuardado("");
      } catch (e) {
        setErrorGuardado(
          `No se pudo guardar el pedido (${e.message}). Fijate que el servidor (npm run dev) siga corriendo.`
        );
      } finally {
        setGuardando(false);
      }
    }, 800);
  }, [globals, productosResueltos, modoGuardado, pedidoId, nombrePedido, estadoPedido]);

  // Si cerrás la pestaña con un guardado a medio camino, se manda igual.
  useEffect(() => {
    const alSalir = () => {
      const p = pendiente.current;
      if (!p) return;
      navigator.sendBeacon?.(urlDePedido(p.id), new Blob([p.json], { type: "application/json" }));
    };
    window.addEventListener("pagehide", alSalir);
    return () => window.removeEventListener("pagehide", alSalir);
  }, []);

  /* --- Cambiar, crear, renombrar y borrar pedidos --- */

  // Antes de soltar un pedido se fuerza su guardado pendiente: si no, los
  // últimos 800 ms de edición se perderían al cambiar de hoja.
  const guardarPendiente = async () => {
    clearTimeout(temporizador.current);
    const p = pendiente.current;
    if (!p) return;
    try {
      await escribirPedido(p.id, JSON.parse(p.json));
    } catch (e) {
      /* si falla, el aviso ya lo da el efecto de guardado */
    }
    pendiente.current = null;
  };

  const refrescarLista = async () => {
    const lista = await listarPedidos();
    if (lista.estado === "ok") setPedidos(lista.pedidos);
  };

  const cambiarPedido = async (id) => {
    if (id === pedidoId) return;
    await guardarPendiente();
    const r = await leerPedido(id);
    if (r.estado === "ok") {
      abrirPedido(id, r.datos);
      refrescarLista();
    }
  };

  const nuevoPedido = (duplicando) =>
    setDialogo({
      titulo: duplicando ? "Duplicar el pedido" : "Pedido nuevo",
      texto: duplicando
        ? "Se copian los perfumes, las cantidades y los costos. Los precios y los márgenes clavados arrancan vacíos."
        : "Arranca sin perfumes, con los mismos parámetros que el pedido actual.",
      conCampo: true,
      valor: duplicando ? `${nombrePedido} (copia)` : "",
      marcador: "Nombre del proveedor",
      etiquetaOk: duplicando ? "Duplicar" : "Crear",
      onAceptar: (nombre) => crearPedidoConNombre(nombre, duplicando),
    });

  const crearPedidoConNombre = async (nombre, duplicando) => {
    await guardarPendiente();
    // Al duplicar se lleva los perfumes, cantidades y costos, pero no los
    // precios: son de ese pedido, no del proveedor.
    const filas = duplicando
      ? productosResueltos.map(({ precioDelCatalogo, ...p }) => ({
          ...p,
          id: crypto.randomUUID(),
          // Sin precio propio: el pedido nuevo sigue al catálogo.
          precioFinal: 0,
          margenObjetivo: null,
          vendeML: false,
        }))
      : [];
    const creado = await crearPedido({ nombre, globals, productos: filas });
    abrirPedido(creado.id, creado);
    refrescarLista();
  };

  // Lista de precios para clientes: solo los que tienen precio de venta, con la
  // foto traída del disco como en el PDF del proveedor.
  const exportarPrecios = async () => {
    setArmandoPrecios(true);
    try {
      const fecha = new Date();
      const conPrecio = perfumesResueltos
        .filter((p) => (p.precioPublico || 0) > 0)
        .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
      const items = await Promise.all(
        conPrecio.map(async (p) => ({
          // La medida ya no va en el nombre: el cliente la necesita ver.
          nombre: nombreConMedida(p),
          precioPublico: p.precioPublico,
          foto: await fotoComoDataUrl(p.foto),
        }))
      );
      construirPDFPrecios(items, { fecha }).save(nombreArchivoPrecios(fecha));
    } finally {
      setArmandoPrecios(false);
    }
  };

  /* Cerrar y reabrir, los dos con confirmación: cerrar apaga la escritura sobre
     un pedido entero, y reabrir la vuelve a encender sobre algo que ya diste por
     terminado. Ninguna de las dos es un clic al pasar. */
  const cambiarEstadoPedido = (nuevo, { sumarStock = true } = {}) => {
    forzarGuardado.current = true; // es la única escritura que un cerrado acepta
    yaGuarda.current = true;
    // En el mismo movimiento que el estado, así viajan juntos en la escritura.
    if (nuevo === "cerrado") {
      congelarPrecios();
      /* Cerrar es cuando la mercadería llegó, así que acá entra al stock —si
         Franco lo elige: también se puede cerrar sin sumar—. Va al CATÁLOGO y
         no al archivo del pedido: un cerrado acepta exactamente dos escrituras,
         y marcarlo sería una tercera. El candado contra sumar dos veces es
         `aportesStock`, en el perfume. Cerrar sin sumar no deja marca: al volver
         a cerrar se vuelve a ofrecer. */
      if (sumarStock) setPerfumes((ps) => sumarAportes(ps, productos, perfumePorId, pedidoId));
    } else soltarPreciosCongelados();
    setEstadoPedido(nuevo);
  };

  /* Lo que este pedido todavía no le aportó al stock. Lo dice el diálogo de
     cerrar: el stock no se mueve en silencio. Reabrir no resta, así que volver a
     cerrar no vuelve a sumar y esto queda vacío. */
  const aportesAlCerrar = useMemo(
    () => aportesPendientes(productos, perfumePorId, pedidoId),
    [productos, perfumePorId, pedidoId]
  );

  /* Al cerrar, las filas que seguían al catálogo se quedan con el precio de ese
     momento, marcadas `precioDelCatalogo`: el pedido cerrado es un registro y no
     puede cambiar porque después se toque el catálogo. Todas quedan sin ML. */
  const congelarPrecios = () =>
    setProductos((ps) =>
      ps.map((p) => {
        const conPrecioPropio = (p.precioFinal || 0) > 0 || p.margenObjetivo != null;
        const delCatalogo = perfumePorId.get(p.perfumeId)?.precioPublico || 0;
        if (!conPrecioPropio && delCatalogo > 0) return { ...p, vendeML: false, precioFinal: delCatalogo, precioDelCatalogo: true };
        return p.vendeML ? { ...p, vendeML: false } : p;
      })
    );

  // Al reabrir, esas filas vuelven a seguir al catálogo; las puestas a mano quedan.
  const soltarPreciosCongelados = () =>
    setProductos((ps) =>
      ps.map((p) => {
        if (!p.precioDelCatalogo) return p;
        const { precioDelCatalogo, ...resto } = p;
        return { ...resto, precioFinal: 0 };
      })
    );

  const cerrarPedido = () => {
    const unidades = aportesAlCerrar.reduce((s, a) => s + a.unidades, 0);
    setDialogo({
      titulo: `¿Cerrar "${nombrePedido}"?`,
      texto:
        "Queda congelado: no vas a poder cambiar celdas, agregar o borrar filas, " +
        "renombrarlo ni borrarlo hasta que lo reabras. Los precios que hoy salen del catálogo quedan " +
        "fijos en el pedido, aunque después cambies el catálogo. Podés seguir exportando, sacando el PDF del " +
        "proveedor y pasando los costos al catálogo." +
        (unidades > 0
          ? ` Podés sumar al stock del catálogo ${unidades} ${
              unidades === 1 ? "unidad" : "unidades"
            } en ${aportesAlCerrar.length} ${
              aportesAlCerrar.length === 1 ? "perfume" : "perfumes"
            } (cerrar es cuando la mercadería llegó), o cerrarlo sin tocar el stock. Si lo sumás y después lo ` +
            "reabrís y volvés a cerrar, no se suma de nuevo; si no lo sumás, la próxima vez que lo cierres se vuelve a ofrecer."
          : perfumesDelPedido.size > 0
          ? " Las unidades de este pedido ya están sumadas al stock del catálogo, así que el stock no cambia."
          : ""),
      etiquetaOk: unidades > 0 ? "Cerrar y sumar al stock" : "Cerrar pedido",
      onAceptar: () => cambiarEstadoPedido("cerrado"),
      ...(unidades > 0
        ? { segunda: { etiqueta: "Cerrar sin sumar", onAceptar: () => cambiarEstadoPedido("cerrado", { sumarStock: false }) } }
        : {}),
    });
  };

  const reabrirPedido = () =>
    setDialogo({
      titulo: `¿Reabrir "${nombrePedido}"?`,
      texto:
        "Vuelve a ser editable y sus números pueden cambiar: los precios que se habían tomado del catálogo " +
        "vuelven a seguirlo. El stock que sumó al cerrarse NO se devuelve: la mercadería ya llegó. " +
        "Si era un pedido terminado, " +
        "conviene reabrirlo solo para corregir algo puntual y volver a cerrarlo.",
      etiquetaOk: "Reabrir",
      onAceptar: () => cambiarEstadoPedido("abierto"),
    });

  const renombrarPedido = () =>
    setDialogo({
      titulo: "Renombrar el pedido",
      conCampo: true,
      valor: nombrePedido,
      marcador: "Nombre del proveedor",
      etiquetaOk: "Guardar",
      onAceptar: (nombre) => {
        setNombrePedido(nombre);
        // También en la lista del selector, o el desplegable sigue mostrando el
        // nombre viejo hasta la próxima recarga.
        setPedidos((ps) => ps.map((p) => (p.id === pedidoId ? { ...p, nombre } : p)));
        yaGuarda.current = true; // el nombre es parte del pedido: hay que guardarlo
      },
    });

  const eliminarPedido = () => {
    if (pedidos.length <= 1) {
      setDialogo({
        titulo: "Es el único pedido",
        texto: "No se puede borrar el último: la app necesita al menos un pedido donde escribir.",
        etiquetaOk: "Entendido",
      });
      return;
    }
    setDialogo({
      titulo: `¿Mandar "${nombrePedido}" a la papelera?`,
      texto: "El archivo queda en datos/papelera/ con la fecha en el nombre. No se borra.",
      etiquetaOk: "Mandar a la papelera",
      peligro: true,
      onAceptar: eliminarPedidoConfirmado,
    });
  };

  const eliminarPedidoConfirmado = async () => {
    clearTimeout(temporizador.current);
    pendiente.current = null;
    await borrarPedido(pedidoId);
    const lista = await listarPedidos();
    const quedan = lista.estado === "ok" ? lista.pedidos : [];
    setPedidos(quedan);
    if (quedan[0]) {
      const r = await leerPedido(quedan[0].id);
      if (r.estado === "ok") abrirPedido(quedan[0].id, r.datos);
    }
  };

  const exportar = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ globals, productos: productosResueltos }, null, 2)
      );
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch (e) {}
  };

  // Importar: pega el JSON exportado desde la app anterior
  const importar = () => {
    try {
      const data = JSON.parse(importText);
      const g = { ...DEFAULT_GLOBALS, ...(data.globals || {}) };
      const p = Array.isArray(data.productos)
        ? data.productos.map((x) => ({ ...nuevoProducto(), ...x }))
        : null;
      if (!p || !p.length) throw new Error("No encontré perfumes en el texto.");
      setGlobals(g);
      setProductos(p);
      setImportError("");
      setImportText("");
      setShowImport(false);
    } catch (e) {
      setImportError("El texto no es válido. Pegá exactamente lo que copiaste de la app anterior.");
    }
  };


  // Catálogo para el proveedor: solo las filas con "Incluir" en SÍ.
  const paraProveedor = productosResueltos.filter((p) => p.incluir);
  const [armandoPDF, setArmandoPDF] = useState(false);
  const exportarPDF = async () => {
    setArmandoPDF(true);
    try {
      const fecha = new Date();
      // Las fotos viven como archivos: hay que traerlas y pasarlas a data URL,
      // que es lo único que jsPDF sabe incrustar. Solo las filas incluidas.
      const filas = await Promise.all(
        paraProveedor.map(async (p) => {
          const perfume = perfumePorId.get(p.perfumeId);
          return {
            producto: perfume ? nombreConMedida(perfume) : p.producto,
            cantidad: p.cantidad,
            foto: await fotoComoDataUrl(perfume?.foto),
          };
        })
      );
      construirPDF(filas, { fecha }).save(nombreArchivoPDF(fecha));
    } finally {
      setArmandoPDF(false);
    }
  };

  const setG = (k) => (v) => setGlobals((g) => ({ ...g, [k]: v }));

  // Moneda del pedido: solo cambia rótulos y formatos. Lo único que toca del
  // cálculo es el dólar — en pesos vale 1, que es lo que deja el motor intacto.
  const enPesos = globals.monedaPedido === "ARS";
  const monedaCosto = enPesos ? "ARS" : "USD";
  const montoCosto = enPesos ? ars : usd; // formatea las columnas de costo base
  /* Cambiar de moneda **no toca el dólar que escribiste**. Antes, pasar a
     pesos lo pisaba con 1 y volver a dólares ponía el default: si habías
     cargado 1700, al volver te encontrabas 1570 y no había forma de
     recuperarlo. El 1 que necesita el motor se lo pasa `globalsMotor`, que es
     una vista: el estado —y el archivo— se quedan con tu cotización.
     La única excepción es un pedido guardado con el comportamiento viejo, que
     tiene el dólar en 1 de verdad: ahí sí hace falta un valor de arranque. */
  const cambiarMoneda = (moneda) =>
    setGlobals((g) => ({
      ...g,
      monedaPedido: moneda,
      ...(moneda === "USD" && g.precioUsdt === 1
        ? { precioUsdt: DEFAULT_GLOBALS.precioUsdt }
        : null),
    }));
  const setP = (id, k, v) =>
    setProductos((ps) =>
      ps.map((p) => {
        if (p.id !== id) return p;
        // Un precio escrito a mano ya no es "el del catálogo congelado".
        if (k === "precioFinal" && p.precioDelCatalogo) {
          const { precioDelCatalogo, ...resto } = p;
          return { ...resto, precioFinal: v };
        }
        return { ...p, [k]: v };
      })
    );
  // Escribir un precio deja la fila a mano (y suelta un margen clavado de antes).
  const ponerPrecio = (id, v) =>
    setProductos((ps) =>
      ps.map((p) => {
        if (p.id !== id) return p;
        const { precioDelCatalogo, ...resto } = p;
        return { ...resto, precioFinal: v, margenObjetivo: null };
      })
    );
  // Volver al precio del catálogo: sin precio propio ni margen clavado.
  const volverAlCatalogo = (id) =>
    setProductos((ps) => ps.map((p) => (p.id === id ? { ...p, precioFinal: 0, margenObjetivo: null } : p)));
  const addP = () => setProductos((ps) => [...ps, nuevoProducto()]);
  /* Duplicar copia los costos y las cantidades, pero NO el perfume: un perfume va
     una sola vez por pedido, y duplicar era la vía más fácil de repetirlo. La
     copia nace sin elegir, con el borde ámbar que pide elegir uno. */
  const dupP = (id) =>
    setProductos((ps) => {
      const i = ps.findIndex((p) => p.id === id);
      const { perfumeId, ...resto } = ps[i];
      const clone = { ...resto, id: crypto.randomUUID(), producto: "" };
      const next = [...ps];
      next.splice(i + 1, 0, clone);
      return next;
    });
  const delP = (id) => setProductos((ps) => ps.filter((p) => p.id !== id));

  /* --- Catálogo --- */
  /* En cuántas filas está usado cada perfume, contando TODOS los pedidos.

     Dos fuentes, y la mezcla no es cosmética: de los archivos salen los demás
     pedidos, y el que está en pantalla se cuenta en vivo sobre `productos`. Si
     se usara el archivo también para ése, lo que acabás de tipear no contaría
     hasta que pasen los 800 ms del guardado.

     Devuelve por perfume `{ total, enPantalla, enOtros, pedidos: [{nombre, filas}] }`:
     el diálogo de borrado necesita saber no solo cuántas son, sino dónde, porque
     desde acá solo se pueden borrar las del pedido en pantalla. */
  const usosPorPerfume = useMemo(() => {
    const salida = {};
    const anotar = (perfumeId) =>
      (salida[perfumeId] ??= { total: 0, enPantalla: 0, enOtros: 0, pedidos: [] });

    for (const [perfumeId, lista] of Object.entries(usosGuardados)) {
      for (const uso of lista) {
        if (uso.pedidoId === pedidoId) continue; // ése se cuenta en vivo
        const u = anotar(perfumeId);
        u.total += uso.filas;
        u.enOtros += uso.filas;
        u.pedidos.push({ nombre: uso.nombre, filas: uso.filas });
      }
    }

    const enVivo = {};
    for (const p of productos) if (p.perfumeId) enVivo[p.perfumeId] = (enVivo[p.perfumeId] || 0) + 1;
    for (const [perfumeId, filas] of Object.entries(enVivo)) {
      const u = anotar(perfumeId);
      u.total += filas;
      u.enPantalla = filas;
      u.pedidos.unshift({ nombre: nombrePedido || "Este pedido", filas, enPantalla: true });
    }

    return salida;
  }, [usosGuardados, productos, pedidoId, nombrePedido]);

  const crearPerfume = (nombre) => {
    const perfume = { id: crypto.randomUUID(), nombre: nombre.trim(), foto: null };
    setPerfumes((ps) => [...ps, perfume]);
    return perfume;
  };

  /* Soltar el margen de un perfume deja el precio donde había quedado.

     El precio calculado vive en la lista resuelta, no en el estado: si solo se
     borrara `margenObjetivo`, la fila volvería al precio viejo que tiene el
     estado crudo. Por eso los dos cambios van en el mismo `setPerfumes`. Es la
     misma trampa que en los pedidos (`soltarMargen`), y ya se pagó una vez. */
  /* Soltar el objetivo (margen o ganancia) de un plan de ML: mismo cuidado que en la venta directa —
     el precio calculado vive en la lista resuelta, así que hay que escribirlo en
     el estado en el mismo `setPerfumes` o el plan vuelve al precio viejo. */
  const soltarMargenMLDelCatalogo = (id, plan, precioResuelto) =>
    setPerfumes((ps) =>
      ps.map((p) => {
        if (p.id !== id) return p;
        const margenes = { ...(p.margenesML ?? {}) };
        const ganancias = { ...(p.gananciasML ?? {}) };
        delete margenes[plan];
        delete ganancias[plan];
        return {
          ...p,
          margenesML: margenes,
          gananciasML: Object.keys(ganancias).length ? ganancias : undefined,
          preciosML: { ...preciosDePlanes(p), [plan]: precioResuelto },
          precioML: undefined,
        };
      })
    );

  /* Fijar el objetivo de uno o varios planes de ML en uno o varios perfumes:
     margen (fracción) o ganancia en pesos. Fijar uno suelta el otro en ESE plan;
     los demás planes no se enteran. Lo usan las celdas y "Aplicar a todos". */
  const fijarObjetivoML = (ids, planes, { margen, ganancia }) =>
    setPerfumes((ps) =>
      ps.map((p) => {
        if (!ids.includes(p.id)) return p;
        const margenes = { ...(p.margenesML ?? {}) };
        const ganancias = { ...(p.gananciasML ?? {}) };
        for (const plan of planes) {
          delete margenes[plan];
          delete ganancias[plan];
          if (ganancia != null) ganancias[plan] = ganancia;
          else margenes[plan] = margen;
        }
        return {
          ...p,
          margenesML: margenes,
          gananciasML: Object.keys(ganancias).length ? ganancias : undefined,
        };
      })
    );

  /* Soltar el objetivo de Tiendanube: mismo cuidado — margen o ganancia, la forma
     fijada y el precio resuelto van juntos, o el perfume vuelve al precio viejo
     del estado crudo. */
  /* En un decant (id compuesto) cae en su entrada: con objetivo propio vuelve a
     heredar del tipo, heredando pasa a precio a mano (`soltarEnDecant`). */
  const soltarMargenTNDelCatalogo = (id, precioResuelto) => {
    setPerfumes((ps) =>
      aplicarAVendibles(
        ps,
        [id],
        (p) => {
          const { gananciaTN, formaTN, igualarDirectoTN, ...resto } = p;
          return { ...resto, margenTN: null, precioTN: precioResuelto };
        },
        (e) => soltarEnDecant(e, "tn", precioResuelto)
      )
    );
    /* Una caja no hereda de nadie: soltar la deja a mano, con su precio. */
    setAjustes((a) =>
      aplicarACajas(a, [id], (c) => {
        const { gananciaTN, formaTN, igualarDirectoTN, ...resto } = c;
        return { ...resto, margenTN: null, precioTN: precioResuelto };
      })
    );
  };

  /* Fijar el objetivo de Tiendanube en uno o varios perfumes, en un solo
     `setPerfumes`: margen (fracción), ganancia en pesos, o igualar lo que paga
     una forma al precio de venta directa. Los tres se excluyen —fijar uno borra
     los otros dos— y va la forma de pago contra la que se mide (`formaId` null =
     la que menos deja; `undefined` = la que ya tenía). Igualar necesita forma sí
     o sí: sin ella `objetivoTN` no lo lee y el precio quedaría a mano.
     Lo usan el popup y "Aplicar a todos". */
  /* Los ids pueden ser de decants (`aplicarAVendibles`): la misma cuenta cae en
     su entrada, que pasa a tener objetivo propio y deja de heredar del tipo. */
  const fijarObjetivoTN = (ids, { margen, ganancia, igualarDirecto, formaId }) => {
    const fijar = (p) => {
      const { gananciaTN, formaTN, igualarDirectoTN, ...resto } = p;
      const forma = formaId === undefined ? formaTN : formaId;
      return {
        ...resto,
        ...(igualarDirecto
          ? { margenTN: null, igualarDirectoTN: true }
          : ganancia != null
            ? { margenTN: null, gananciaTN: ganancia }
            : { margenTN: margen }),
        ...(forma != null ? { formaTN: forma } : {}),
      };
    };
    setPerfumes((ps) => aplicarAVendibles(ps, ids, fijar));
    // Los ids `caja:` caen en `ajustes.cajas`, con la misma cuenta.
    setAjustes((a) => aplicarACajas(a, ids, fijar));
  };

  /* Soltar el objetivo de la venta directa (margen o ganancia fija): el precio
     resuelto va en el mismo movimiento, o el perfume vuelve al precio viejo. */
  const soltarMargenDelCatalogo = (id, precioResuelto) => {
    setPerfumes((ps) =>
      aplicarAVendibles(
        ps,
        [id],
        (p) => {
          const { gananciaObjetivo, ...resto } = p;
          return { ...resto, margenObjetivo: null, precioPublico: precioResuelto };
        },
        (e) => soltarEnDecant(e, "directo", precioResuelto)
      )
    );
    setAjustes((a) =>
      aplicarACajas(a, [id], (c) => {
        const { gananciaObjetivo, ...resto } = c;
        return { ...resto, margenObjetivo: null, precioPublico: precioResuelto };
      })
    );
  };

  /* Fijar el objetivo de la venta directa en uno o varios perfumes, en un solo
     `setPerfumes`: margen (fracción) o ganancia en pesos, uno borra al otro. Lo
     usan las celdas del catálogo y "Aplicar a todos". Gemelo de `fijarObjetivoTN`. */
  /* Con `banda` no se escribe el mismo número a todos: a cada perfume le toca la
     ganancia que sale de SU costo (`gananciaDeBanda`), y lo que queda guardado
     es una `gananciaObjetivo` común y corriente. La banda es la calculadora, no
     un objetivo nuevo: por eso nada aguas abajo —`objetivoDirecto`, el resolver,
     Tiendanube, ML— se entera de que existe.
     La banda usada se guarda en `ajustes.bandaDirecta` para no retipear los tres
     números y para poder marcar después a los que se salieron. */
  const fijarObjetivoDirecto = (ids, { margen, ganancia, banda }) => {
    const fijar = (o) => {
      const { gananciaObjetivo, ...resto } = o;
      return ganancia != null
        ? { ...resto, margenObjetivo: null, gananciaObjetivo: ganancia }
        : { ...resto, margenObjetivo: margen };
    };
    setPerfumes((ps) =>
      aplicarAVendibles(
        ps,
        ids,
        (p) => {
          if (!banda) return fijar(p);
          const { gananciaObjetivo, ...resto } = p;
          const g = gananciaDeBanda(p.costo, banda);
          // Sin costo no hay banda que aplicar: la fila queda como estaba.
          return g == null ? p : { ...resto, margenObjetivo: null, gananciaObjetivo: g };
        },
        // La banda es del frasco: en un decant no se aplica.
        (e) => (banda ? e : fijar(e))
      )
    );
    // La banda es del frasco: a una caja no se le aplica.
    if (!banda) setAjustes((a) => aplicarACajas(a, ids, fijar));
    if (banda) setAjustes((a) => ({ ...a, bandaDirecta: banda }));
  };

  /* El costo pasa por `registrarCosto`: deja asentado desde cuándo rige, para
     que las ventas de ML se midan contra el costo de su momento. */
  /* Con el id de un decant, los campos caen en su entrada (precio, oferta,
     vínculo con la variante). Un decant no tiene costo propio. */
  const cambiarPerfume = (id, { costo, ...campos }) => {
    setPerfumes((ps) =>
      aplicarAVendibles(
        ps,
        [id],
        (p) => {
          const conCampos = { ...p, ...campos };
          // Un atado al dólar sigue atado: su costo en USD se mueve con el de pesos.
          return costo === undefined ? conCampos : conCostoEnPesos(conCampos, costo, ajustes.dolar?.valor);
        },
        (e) => ({ ...e, ...campos })
      )
    );
    // Una caja tampoco tiene costo propio: sale de sus decants y su lista.
    setAjustes((a) => aplicarACajas(a, [id], (c) => ({ ...c, ...campos })));
  };

  /* Ofrecer o dejar de ofrecer un tipo de decant en varios perfumes. */
  const asignarDecant = (ids, tipoId, ofrecer) => setPerfumes((ps) => asignarTipo(ps, ids, tipoId, ofrecer));

  /* El pase único de los nombres viejos: la medida sale del nombre y queda en
     `ml`. Los que ya tienen `ml` distinto se saltean. Un solo `setPerfumes`. */
  const pasarMedidas = () =>
    setPerfumes((ps) => {
      const porId = new Map(pasesDeMedida(ps).filter((x) => !x.conflicto).map((x) => [x.id, x]));
      return porId.size ? ps.map((p) => (porId.has(p.id) ? { ...p, nombre: porId.get(p.id).nombre, ml: porId.get(p.id).ml } : p)) : ps;
    });

  /* Asignarle unidades a ML o a Tiendanube las saca del stock base: son las que
     dejaste de tener sin publicar. El `anterior` lo lee quien llama de la
     publicación o la variante justo antes de escribir, así que si el canal vendió
     en el medio el delta sigue siendo correcto.

     Lo llaman las dos pestañas DESPUÉS de que el canal aceptó el cambio: si la
     escritura en ML o Tiendanube falla, la base no se mueve. */
  const asignarStockACanal = (perfumeId, anterior, nuevo) =>
    setPerfumes((ps) => ps.map((p) => (p.id === perfumeId ? conStockAsignado(p, anterior, nuevo) : p)));

  /* Dólar del catálogo: el nuevo valor y, en el mismo movimiento, el costo de
     los atados (con su historial). Los precios clavados se mueven solos porque
     cuelgan del costo. */
  const cambiarDolar = (valor, casa) => {
    setAjustes((a) => ({ ...a, dolar: { valor, casa, fecha: new Date().toISOString() } }));
    setPerfumes((ps) => aplicarDolar(ps, valor));
  };
  const atarPerfume = (id) => setPerfumes((ps) => ps.map((p) => (p.id === id ? atarAlDolar(p, ajustes.dolar?.valor) : p)));
  const desatarPerfume = (id) => setPerfumes((ps) => ps.map((p) => (p.id === id ? desatar(p) : p)));

  const borrarPerfume = (perfume) => {
    const u = usosPorPerfume[perfume.id] ?? { total: 0, enPantalla: 0, enOtros: 0, pedidos: [] };
    const quitarDelCatalogo = () => setPerfumes((ps) => ps.filter((p) => p.id !== perfume.id));
    const borrarFilasDeEstePedido = () =>
      setProductos((ps) => ps.filter((p) => p.perfumeId !== perfume.id));
    const filas = (n) => `${n} fila${n === 1 ? "" : "s"}`;

    if (u.total === 0) {
      setDialogo({
        titulo: `¿Quitar "${perfume.nombre}" del catálogo?`,
        texto: "No está usado en ninguna fila de ningún pedido.",
        etiquetaOk: "Quitar",
        peligro: true,
        onAceptar: quitarDelCatalogo,
      });
      return;
    }

    const enOtros = u.pedidos.filter((x) => !x.enPantalla);
    const listaDeOtros = enOtros.map((x) => `${x.nombre} (${filas(x.filas)})`).join(", ");
    // Con el pedido en pantalla cerrado, sus filas son tan intocables como las
    // de los demás: un pedido cerrado no se edita desde ningún lado.
    const puedeBorrarAcá = u.enPantalla > 0 && !cerrado;

    // Está en otros pedidos: son los que NO se pueden tocar desde acá. Editar el
    // archivo de un pedido que el usuario no está mirando es justo lo que no se
    // hace, así que el diálogo lo dice en vez de decidirlo solo.
    if (u.enOtros > 0) {
      setDialogo({
        titulo: `"${perfume.nombre}" está en ${filas(u.total)} de pedido`,
        texto: (
          <>
            <span className="block">
              Otros pedidos lo usan y no los puedo tocar desde acá: <b>{listaDeOtros}</b>. Esas
              filas van a quedar huérfanas —con el nombre, sin foto y marcadas en rojo— hasta que
              les elijas otro perfume.
            </span>
            {u.enPantalla > 0 && (
              <span className="mt-2 block">
                En este pedido hay {filas(u.enPantalla)}.{" "}
                {puedeBorrarAcá
                  ? "Ésas sí puedo borrarlas, con sus cantidades y costos."
                  : "Está cerrado, así que tampoco las toco: van a quedar huérfanas como las otras."}
              </span>
            )}
          </>
        ),
        etiquetaOk: puedeBorrarAcá ? `Quitar y borrar ${filas(u.enPantalla)} de acá` : "Quitar igual",
        peligro: true,
        ...(puedeBorrarAcá
          ? { segunda: { etiqueta: "Quitar y dejar todo", onAceptar: quitarDelCatalogo } }
          : {}),
        onAceptar: () => {
          if (puedeBorrarAcá) borrarFilasDeEstePedido();
          quitarDelCatalogo();
        },
      });
      return;
    }

    // Solo en el pedido en pantalla, pero cerrado: no hay nada que elegir, sus
    // filas no se tocan.
    if (cerrado) {
      setDialogo({
        titulo: `"${perfume.nombre}" está en ${filas(u.enPantalla)} de este pedido`,
        texto:
          "El pedido está cerrado, así que esas filas no se borran: se quedan con el nombre, " +
          "sin foto y marcadas en rojo. Si querés borrarlas, reabrí el pedido primero.",
        etiquetaOk: "Quitar igual",
        peligro: true,
        onAceptar: quitarDelCatalogo,
      });
      return;
    }

    // Solo en el pedido en pantalla: dos salidas razonables y ninguna es
    // obviamente la correcta —borrar filas se lleva puestos costos y cantidades,
    // y dejarlas huérfanas tampoco es gratis—. Lo elige el usuario.
    setDialogo({
      titulo: `"${perfume.nombre}" está en ${filas(u.enPantalla)} de este pedido`,
      texto:
        "Si lo quitás solo del catálogo, esas filas se quedan con el nombre pero sin foto, " +
        "marcadas en rojo hasta que les elijas otro perfume. También podés borrarlas del pedido, " +
        "con sus cantidades y costos.",
      etiquetaOk: `Quitar y borrar ${u.enPantalla === 1 ? "la fila" : `las ${u.enPantalla} filas`}`,
      peligro: true,
      segunda: {
        etiqueta: "Quitar y dejar las filas",
        onAceptar: quitarDelCatalogo,
      },
      onAceptar: () => {
        borrarFilasDeEstePedido();
        quitarDelCatalogo();
      },
    });
  };

  // La foto se achica en el navegador y se sube; el servidor la guarda como
  // archivo nombrado por el hash de su contenido.
  const ponerFoto = async (id, file) => {
    const archivo = await subirFoto(await comprimirImagen(file));
    cambiarPerfume(id, { foto: archivo });
  };

  // Engancha una fila del pedido a un perfume del catálogo.
  const asignarPerfume = (filaId, perfume) =>
    setProductos((ps) =>
      ps.map((p) =>
        p.id === filaId ? { ...p, perfumeId: perfume.id, producto: perfume.nombre } : p
      )
    );

  const dolarCatalogo = Number(ajustes.dolar?.valor) || 0;
  const paraElCatalogo = useMemo(
    () => costosParaElCatalogo(R.filas.filter((f) => f.incluir), perfumePorId, globals.monedaPedido, dolarCatalogo, pedidoId),
    [R.filas, perfumePorId, globals.monedaPedido, dolarCatalogo, pedidoId]
  );
  // Las casillas del diálogo; las lee `aplicarAlCatalogo` al confirmar.
  const atarAlPasar = useRef(false);
  const saltearAlPasar = useRef(true);

  /* Tanto el botón de la banda (todas las incluidas) como el de cada fila pasan
     por acá: la lista es el parámetro, y el diálogo es el mismo. Atado al dólar,
     el costo sale de sus dólares; sin atar, en pesos como siempre (y si estaba
     atado, se desata: el costo nuevo es en pesos fijos). */
  const aplicarAlCatalogo = (todos, promediando) => {
    // Los que ya se pasaron desde este pedido, salvo que se haya destildado.
    const lista = saltearAlPasar.current ? todos.filter((p) => !p.yaPasado) : todos;
    if (!lista.length) {
      setPasadosAlCatalogo("Nada nuevo para pasar");
      setTimeout(() => setPasadosAlCatalogo(""), 4000);
      return;
    }
    const fecha = new Date().toISOString();
    const atar = atarAlPasar.current && dolarCatalogo > 0;
    const nuevos = new Map(
      lista.map((p) => {
        const c = cifrasDelPase(p, atar, dolarCatalogo);
        const usarPromedio = promediando && c.promedio !== null;
        return [p.id, { costo: usarPromedio ? c.promedio : c.nuevo, usd: atar ? (usarPromedio ? c.promedioUSD : c.nuevoUSD) : null }];
      })
    );
    setPerfumes((ps) =>
      ps.map((p) => {
        if (!nuevos.has(p.id)) return p;
        const { costo, usd } = nuevos.get(p.id);
        /* El asiento del pase va en el perfume (como `aportesStock`): un pedido
           cerrado no acepta otra escritura. Es lo que permite avisar y saltear
           si se aprieta de nuevo. */
        const pases = Array.isArray(p.pasesDeCosto) ? p.pasesDeCosto : [];
        const conCosto = {
          ...registrarCosto(p, costo),
          pasesDeCosto: [...pases, { pedido: pedidoId, fecha, costo, modo: promediando ? "promediar" : "reemplazar" }],
        };
        return usd ? { ...conCosto, costoUSD: usd } : desatar(conCosto);
      })
    );
    if (nuevos.size === 1) {
      // El aviso va donde estaba el ojo: en la propia fila, no en la banda.
      setPasadoEnFila(lista[0].id);
      setTimeout(() => setPasadoEnFila(""), 2500);
    } else {
      setPasadosAlCatalogo(
        `${nuevos.size} costos ${promediando ? "promediados" : "pasados"}`
      );
      setTimeout(() => setPasadosAlCatalogo(""), 4000);
    }
  };

  const pasarAlCatalogo = (lista = paraElCatalogo) => {
    const yaConCosto = lista.filter((p) => p.actual > 0);
    const uno = lista.length === 1;
    // La casilla arranca tildada en pedidos en dólares y destildada en pesos.
    const atarInicial = globals.monedaPedido === "USD" && dolarCatalogo > 0;
    atarAlPasar.current = atarInicial;
    saltearAlPasar.current = true;
    setDialogo({
      titulo: uno ? `Pasar el costo de ${lista[0].nombre}` : "Pasar los costos al catálogo",
      ancho: uno ? "max-w-lg" : "max-w-2xl",
      texto: (
        <CuerpoDelPase
          lista={lista}
          uno={uno}
          dolar={dolarCatalogo}
          enDolares={globals.monedaPedido === "USD"}
          atarInicial={atarInicial}
          onAtar={(v) => (atarAlPasar.current = v)}
          onSaltear={(v) => (saltearAlPasar.current = v)}
        />
      ),
      etiquetaOk: "Reemplazar",
      onAceptar: () => aplicarAlCatalogo(lista, false),
      ...(yaConCosto.length > 0
        ? { segunda: { etiqueta: "Promediar", onAceptar: () => aplicarAlCatalogo(lista, true) } }
        : {}),
    });
  };

  const AMBER = "#B8862F";

  return (
    <div className="min-h-screen" style={{ background: "var(--vidrio)" }}>
      {/* Cabecera de marca */}
      <header style={{ background: "var(--tinta)" }}>
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-baseline justify-between gap-y-3 px-6 py-4">
          <div className="flex items-baseline gap-3">
            <span className="text-[21px] font-light tracking-[0.38em] text-white">KUKUNE</span>
            <nav className="flex items-baseline gap-4">
              {[
                ["pedido", "Mesa de precios"],
                ["catalogo", "Catálogo"],
                ["decants", "Decants"],
                ["cajas", "Cajas"],
                ["mercadolibre", "Mercado Libre"],
                ["tiendanube", "Tiendanube"],
                ["resumen", "Resumen"],
              ].map(([id, texto]) => (
                <button
                  key={id}
                  onClick={() => setVista(id)}
                  aria-current={vista === id ? "page" : undefined}
                  className="k-col transition"
                  style={{
                    color: vista === id ? "var(--ambar)" : "#8E938A",
                    letterSpacing: "0.16em",
                    borderBottom: vista === id ? "1px solid var(--ambar)" : "1px solid transparent",
                    paddingBottom: 2,
                  }}
                >
                  {texto}
                </button>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={exportarPDF}
              disabled={paraProveedor.length === 0}
              title={
                paraProveedor.length === 0
                  ? "Marcá al menos un perfume con Incluir en SÍ"
                  : `Descargar el catálogo de ${paraProveedor.length} perfume(s) para el proveedor`
              }
              className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-[12px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40"
              style={{ borderColor: "#B8862F", color: "#B8862F" }}
            >
              <FileDown size={14} /> {armandoPDF ? "Armando…" : "PDF proveedor"}
            </button>
            <button
              disabled={cerrado}
              title={cerrado ? "El pedido está cerrado: reabrilo para esto" : undefined}
              onClick={() => setShowImport(true)}
              className="flex items-center gap-1.5 text-[12px] text-[#CBC7BE] hover:text-white transition"
            >
              <Upload size={14} /> Importar datos
            </button>
            <button
              onClick={exportar}
              className="flex items-center gap-1.5 text-[12px] text-[#CBC7BE] hover:text-white transition"
            >
              <Download size={14} /> {copiado ? "¡Copiado!" : "Exportar"}
            </button>
            <button
              onClick={() => setShowHelp((s) => !s)}
              className="flex items-center gap-1.5 text-[12px] text-[#CBC7BE] hover:text-white transition"
            >
              <Info size={14} /> Cómo funciona
            </button>
          </div>
        </div>
      </header>

      {avisoCarga && (
        <div className="mx-auto max-w-[1400px] px-6 pt-4">
          <div className="flex items-start justify-between gap-4 rounded-lg border border-[#E5D3A8] bg-[#FBF5E7] px-4 py-3 text-[12.5px] text-[#7A5B18]">
            <span>{avisoCarga}</span>
            <button
              onClick={() => setAvisoCarga("")}
              className="shrink-0 rounded px-2 py-0.5 text-[11px] font-medium hover:bg-[#F2E7CC] transition"
            >
              Entendido
            </button>
          </div>
        </div>
      )}

      {errorGuardado && (
        <div className="mx-auto max-w-[1400px] px-6 pt-4">
          <div className="rounded-lg border border-[#E8C4BD] bg-[#FBEFEC] px-4 py-3 text-[12.5px] text-[#8E3B2D]">
            {errorGuardado}
          </div>
        </div>
      )}

      {showImport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setShowImport(false)}
        >
          <div
            className="w-full max-w-2xl rounded-xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-semibold text-[#373737] mb-1">Importar datos</h3>
            <p className="text-[12.5px] text-[#6B665D] mb-3">
              Pegá acá el texto que copiaste de la app anterior (botón <b>Exportar datos</b>).
              Reemplaza tus parámetros y perfumes actuales.
            </p>
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder='Pegá acá el JSON, por ejemplo: {"globals":{...},"productos":[...]}'
              className="w-full h-64 rounded-md border border-[#DAD6CD] bg-[#FBFAF7] p-3 text-[11px] font-mono text-[#4A463E] resize-none focus:outline-none focus:border-[#B8862F]"
            />
            {importError && <p className="mt-2 text-[12px] text-[#C0392B]">{importError}</p>}
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                onClick={() => { setShowImport(false); setImportError(""); }}
                className="rounded-lg border border-[#DAD6CD] bg-white px-3 py-1.5 text-[12.5px] text-[#6B665D] hover:bg-[#F5F3EE] transition"
              >
                Cancelar
              </button>
              <button
                onClick={importar}
                className="rounded-lg bg-[#373737] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#2A2A2A] transition"
              >
                Importar
              </button>
            </div>
          </div>
        </div>
      )}

      {showHelp && (
        <div className="mx-auto max-w-[1400px] px-6 pt-4">
          <div className="rounded-lg border border-[#E4E1DA] bg-white p-4 text-[13px] leading-relaxed text-[#4A463E]">
            <p className="mb-1"><b>Celdas blancas</b> = las editás vos. <b>Celdas grises</b> = se calculan solas.</p>
            <p className="mb-1"><b>Precio Final:</b> sale del precio de venta directa del catálogo; si escribís otro, esa fila queda a mano (la flecha la devuelve al del catálogo). <b>Ganancia:</b> lo que ganás de verdad por frasco, ya descontado tu costo con su parte de los costos extras. Mercado Libre y Tiendanube tienen sus pestañas.</p>
            <p className="mb-1"><b>Costos Extras</b> (envío del correo + comisión de red) se reparten entre los productos según su costo en dólares, con el <b>Factor de Gasto</b>. Solo las filas con <b>Incluir</b> tildado suman a los totales de arriba.</p>
            <p><b>PDF proveedor:</b> descarga un catálogo con la foto, el nombre y la cantidad de cada perfume — sin precios ni márgenes. Incluye únicamente las filas con <b>Incluir</b> en <b>SÍ</b>.</p>
          </div>
        </div>
      )}

      <Dialogo dialogo={dialogo} onCerrar={() => setDialogo(null)} />

      {vista === "catalogo" && (
        <Catalogo
          perfumes={perfumesResueltos}
          usos={usosPorPerfume}
          ajustes={ajustes}
          onAjustes={(campos) => setAjustes((a) => ({ ...a, ...campos }))}
          onConfirmar={setDialogo}
          onExportarPrecios={exportarPrecios}
          exportando={armandoPrecios}
          onCambiar={cambiarPerfume}
          onSoltarMargen={soltarMargenDelCatalogo}
          onFijarObjetivo={fijarObjetivoDirecto}
          onCrear={crearPerfume}
          onBorrar={borrarPerfume}
          onFoto={ponerFoto}
          onCambiarDolar={cambiarDolar}
          onAtar={atarPerfume}
          onDesatar={desatarPerfume}
          onStockBase={asignarStockACanal}
          onPasarMedidas={pasarMedidas}
        />
      )}

      {vista === "decants" && (
        <PestanaDecants
          perfumes={perfumesResueltos}
          ajustes={ajustes}
          onAjustes={(campos) => setAjustes((a) => ({ ...a, ...campos }))}
          onCambiar={cambiarPerfume}
          onAsignar={asignarDecant}
          onFijarObjetivo={fijarObjetivoDirecto}
          onSoltarMargen={soltarMargenDelCatalogo}
          onConfirmar={setDialogo}
        />
      )}

      {vista === "cajas" && (
        <PestanaCajas
          perfumes={perfumesResueltos}
          ajustes={ajustesResueltos}
          onCajas={(cambiar) => setAjustes((a) => ({ ...a, cajas: cambiar(Array.isArray(a.cajas) ? a.cajas : []) }))}
          onCambiar={cambiarPerfume}
          onFijarObjetivo={fijarObjetivoDirecto}
          onSoltarMargen={soltarMargenDelCatalogo}
          onFijarObjetivoTN={fijarObjetivoTN}
          onSoltarMargenTN={soltarMargenTNDelCatalogo}
          onConfirmar={setDialogo}
        />
      )}

      {vista === "mercadolibre" && (
        <MercadoLibre
          perfumes={perfumesResueltos}
          ajustes={ajustes}
          onAjustes={(campos) => setAjustes((a) => ({ ...a, ...campos }))}
          onCambiar={cambiarPerfume}
          onSoltarMargenML={soltarMargenMLDelCatalogo}
          onFijarObjetivoML={fijarObjetivoML}
          onStockBase={asignarStockACanal}
          onConfirmar={setDialogo}
        />
      )}

      {vista === "resumen" && <PestanaResumen perfumes={perfumesResueltos} ajustes={ajustesResueltos} />}

      {vista === "tiendanube" && (
        <PestanaTiendaNube
          perfumes={perfumesResueltos}
          ajustes={ajustesResueltos}
          // Con una función, los campos salen de los ajustes de ese momento (recordar las medidas de un tipo de decant).
          onAjustes={(campos) => setAjustes((a) => ({ ...a, ...(typeof campos === "function" ? campos(a) : campos) }))}
          onCambiar={cambiarPerfume}
          onSoltarMargenTN={soltarMargenTNDelCatalogo}
          onFijarObjetivoTN={fijarObjetivoTN}
          onStockBase={asignarStockACanal}
          onConfirmar={setDialogo}
        />
      )}

      {/* Todo lo que se edita del pedido vive adentro: cada celda pregunta por su
          cuenta si está bloqueada, en vez de recibir un prop por cada una de las
          21 columnas y que alguna se quede afuera. */}
      {vista === "pedido" && (
        <ContextoBloqueo.Provider value={cerrado}>
      {/* Qué pedido estás mirando */}
      <section style={{ background: "var(--vidrio)", borderBottom: "1px solid var(--linea)" }}>
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-6 py-3">
          <div className="flex items-center gap-3">
            <span className="k-col" style={{ color: "var(--humo)" }}>
              Pedido
            </span>
            <select
              value={pedidoId ?? ""}
              onChange={(e) => cambiarPedido(e.target.value)}
              className="rounded-[3px] border px-2 py-1.5 text-[13px] font-medium"
              style={{ background: "var(--papel)", borderColor: "var(--linea)", color: "var(--tinta)" }}
            >
              {pedidos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                  {p.filas ? ` · ${p.filas} perfumes` : ""}
                  {(p.id === pedidoId ? cerrado : p.estado === "cerrado") ? " · cerrado" : ""}
                </option>
              ))}
            </select>
            {/* El sello dice en qué estado está lo que estás mirando. Gris y no
                óxido: cerrado no es un error ni un peligro, es un estado. */}
            <span
              className="k-col rounded-full border px-2.5 py-1"
              style={{
                borderColor: cerrado ? "var(--humo)" : "var(--linea)",
                color: cerrado ? "var(--tinta)" : "var(--humo)",
                background: cerrado ? "var(--vidrio-hondo)" : "transparent",
              }}
            >
              {cerrado ? "Cerrado" : "Abierto"}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={cerrado ? reabrirPedido : cerrarPedido}
              title={
                cerrado
                  ? "Volver a habilitar la edición de este pedido"
                  : "Congelar este pedido: ya llegó todo y los números son definitivos"
              }
              className="k-col rounded-[3px] border px-2.5 py-1.5 transition"
              style={{ borderColor: "var(--linea)", color: "var(--humo)" }}
            >
              {cerrado ? "Reabrir" : "Cerrar pedido"}
            </button>
            <span className="mx-1 h-4 w-px" style={{ background: "var(--linea)" }} />
            {[
              ["Nuevo", () => nuevoPedido(false), "Crear un pedido vacío, con los mismos parámetros", false],
              ["Duplicar", () => nuevoPedido(true), "Copiar los perfumes y costos de este pedido, sin los precios", false],
              ["Renombrar", renombrarPedido, "Cambiar el nombre de este pedido", true],
              ["Borrar", eliminarPedido, "Mandar este pedido a datos/papelera/", true],
            ].map(([texto, accion, ayuda, escribe]) => (
              <button
                key={texto}
                onClick={accion}
                disabled={escribe && cerrado}
                title={escribe && cerrado ? "El pedido está cerrado: reabrilo para esto" : ayuda}
                className="k-col rounded-[3px] px-2.5 py-1.5 transition disabled:cursor-not-allowed disabled:opacity-40"
                style={{ color: "var(--humo)" }}
              >
                {texto}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* La banda: a dónde va cada peso del pedido */}
      <section style={{ background: "var(--tinta)" }}>
        <div className="mx-auto max-w-[1400px] px-6 py-7">
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h2 className="k-rotulo" style={{ color: "var(--ambar)" }}>
              A dónde va cada peso de este pedido
            </h2>
            {/* El margen se mide sobre las mismas filas que la barra, no sobre
                todo el pedido: si no, la línea y la barra se contradicen. */}
            <p className="k-num text-[11px]" style={{ color: "#8E938A" }}>
              {D.cotizadas > 0
                ? `${ars(D.ingresos)} de venta · ${
                    D.costo > 0 ? pct(D.neta / D.costo) : "0,0%"
                  } de margen sobre el costo`
                : `${ars(R.inversionPesos)} invertidos en este pedido`}
            </p>
          </div>
          <BarraDelPedido d={D} />
        </div>
      </section>

      {/* Instrumentos: lo que se ajusta y lo que sale de eso */}
      <section
        style={{ background: "var(--vidrio-hondo)", borderBottom: "1px solid var(--linea)" }}
      >
        <div className="mx-auto grid max-w-[1400px] gap-x-8 gap-y-5 px-6 py-5 lg:grid-cols-2">
          <div>
            <h2 className="k-rotulo mb-3">Lo que ajustás</h2>
            <div className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-4">
              <SelectorMoneda valor={globals.monedaPedido} onChange={cambiarMoneda} />
              {/* En pesos no hay conversión que hacer: el campo Dólar no va.
                  El sufijo dice la unidad de la CIFRA, que es una cotización:
                  con "ARS" a secas se lee como si el campo fuera un importe en
                  pesos. */}
              {!enPesos && (
                <Field label="Dólar" hint="cuántos pesos vale un dólar">
                  <NumberCell
                    value={globals.precioUsdt}
                    onChange={setG("precioUsdt")}
                    suffix="ARS/USD"
                  />
                </Field>
              )}
              <Field label="Comisión red">
                <NumberCell
                  value={globals.comisionRedUsdt}
                  onChange={setG("comisionRedUsdt")}
                  suffix={monedaCosto}
                />
              </Field>
              <Field label="Envío correo" hint="fijo del pedido">
                <NumberCell value={globals.envioCorreo} onChange={setG("envioCorreo")} suffix="ARS" />
              </Field>
            </div>
          </div>
          <div>
            <h2 className="k-rotulo mb-3">Lo que sale de eso</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {/* Como porcentaje se lee solo: "el envío del correo le agrega
                  tanto por ciento arriba del costo a cada frasco". El número
                  crudo queda abajo para poder cruzarlo contra el Excel. */}
              <Derived
                label="Factor de gasto"
                value={R.inversionPesos > 0 ? pct(R.costosExtras / R.inversionPesos, 2) : "0,00 %"}
                nota={`sobre el costo · ${arsExact(R.factorGasto)}`}
              />
              <Derived label="Costos extras" value={ars(R.costosExtras)} />
              {!enPesos && <Derived label="Inversión USD" value={usd(R.inversionUsdt)} />}
              <Derived
                label={enPesos ? "Inversión" : "Inversión ARS"}
                value={ars(R.inversionPesos)}
              />
            </div>
          </div>
        </div>
      </section>

      {cerrado && (
        <section className="mx-auto max-w-[1400px] px-6 pt-6">
          <div
            className="flex items-center gap-2 rounded-[4px] border px-3 py-2 text-[12.5px]"
            style={{ borderColor: "var(--linea)", background: "var(--vidrio-hondo)", color: "var(--humo)" }}
          >
            <Lock size={14} />
            <span>
              <b style={{ color: "var(--tinta)" }}>Pedido cerrado.</b> Los números quedaron como
              estaban: se puede mirar, exportar y pasar los costos al catálogo. Para cambiar algo,
              reabrilo arriba.
            </span>
          </div>
        </section>
      )}

      {/* Barra de acciones */}
      <section className="mx-auto max-w-[1400px] px-6 pt-6 pb-2 flex items-center justify-between">
        <h2 className="text-[13px] font-semibold text-[#373737]">
          Perfumes <span className="text-[var(--humo-claro)] font-normal">({productos.length})</span>
          <span className="text-[var(--humo-claro)] font-normal">
            {" · "}
            {productos.reduce((s, p) => s + (Number(p.cantidad) || 0), 0)} unidades
          </span>
        </h2>
        <div className="flex items-center gap-3">
          <button
            onClick={() => pasarAlCatalogo()}
            disabled={paraElCatalogo.length === 0}
            title={
              paraElCatalogo.length === 0
                ? "Ninguna fila incluida tiene perfume del catálogo y Precio sin Ganancia calculado"
                : `Pasa el Precio sin Ganancia de ${paraElCatalogo.length} perfume(s) incluido(s) al costo del catálogo. Podés reemplazar o promediar con lo que ya había.`
            }
            className="k-col rounded-[3px] border px-3 py-[7px] transition disabled:cursor-not-allowed disabled:opacity-40"
            style={{ borderColor: "var(--linea)", color: "var(--humo)" }}
          >
            {pasadosAlCatalogo || "Pasar costos al catálogo"}
          </button>
          <button
            onClick={addP}
            disabled={cerrado}
            title={cerrado ? "El pedido está cerrado: reabrilo para esto" : undefined}
            className="flex items-center gap-1.5 rounded-[3px] px-4 py-2 text-[13px] font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-40"
            style={{ background: "var(--tinta)" }}
          >
            <Plus size={16} /> Agregar perfume
          </button>
        </div>
      </section>

      {/* Tabla */}
      <section className="mx-auto max-w-[1400px] px-6 pb-16">
        <ScrollEspejo objetivo={tablaRef} />
        {/* El alto máximo es lo que hace que los encabezados se peguen de verdad:
            sin él el contenedor nunca scrollea por dentro y los `sticky` de la
            tabla no tienen contra qué pegarse. De paso deja la barra horizontal
            de abajo siempre a la vista. */}
        <div
          ref={tablaRef}
          className="overflow-auto rounded-[4px]"
          style={{
            border: "1px solid var(--linea)",
            background: "var(--papel)",
            maxHeight: "calc(100vh - 5rem)",
          }}
        >
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr>
                {/* Los tonos de los grupos son los mismos tramos de la barra de
                    arriba: costo, lo que se lleva ML, y en ámbar lo que queda. */}
                <GroupHead label="Producto" span={4} accent="var(--tinta)" />
                <GroupHead label="Costo" span={6} accent="#4A4F45" />
                <GroupHead label="Venta directa" span={2} accent="#5A5F55" />
                {/* La banda del grupo que contiene la ganancia: verde, como la
                    ganancia. Antes era ámbar y el rótulo blanco encima daba
                    3,24:1. */}
                <GroupHead label="Resultado" span={2} accent="var(--verde)" />
                <th className="sticky top-0 z-20" style={{ background: "var(--tinta)" }} />
              </tr>
              <tr>
                <ColHead w={ANCHO_INCLUIR} left={0}>Incluir</ColHead>
                <ColHead w={380} left={ANCHO_INCLUIR}>Producto</ColHead>
                <ColHead w={64}>Foto</ColHead>
                <ColHead w={70}>Cantidad</ColHead>
                <ColHead w={90}>Costo Base {monedaCosto}</ColHead>
                <ColHead w={90}>Costo Total {monedaCosto}</ColHead>
                <ColHead w={100}>Costos Extra</ColHead>
                <ColHead w={120}>Precio s/Ganancia</ColHead>
                <ColHead w={110}>Costo catálogo</ColHead>
                <ColHead w={90}>s/Gan. {monedaCosto}</ColHead>
                <ColHead w={130}>Precio Final</ColHead>
                <ColHead w={90}>Margen</ColHead>
                <ColHead w={120}>Ganancia</ColHead>
                <ColHead w={130}>Ganancia total</ColHead>
                <ColHead w={70}></ColHead>
              </tr>
            </thead>
            <tbody>
              {R.filas.map((f, idx) => (
                <tr
                  key={f.id}
                  // `group`: el atajo de la celda de costo aparece al pasar el mouse.
                  className="group transition"
                  style={{
                    background: idx % 2 ? "#F4F6F2" : "var(--papel)",
                    // Las filas que no entran al pedido se apagan, pero siguen
                    // legibles: se leen igual, pesan menos.
                    opacity: f.incluir ? 1 : 0.45,
                  }}
                >
                  {/* Producto */}
                  <td
                    className="sticky left-0 z-[2] px-2 py-1.5 border-b border-[#EFEDE7]"
                    style={{ background: "inherit", width: ANCHO_INCLUIR, minWidth: ANCHO_INCLUIR }}
                  >
                    <CheckCell value={f.incluir} onChange={(v) => setP(f.id, "incluir", v)} />
                  </td>
                  <td
                    className="sticky z-[1] px-2 py-1.5 border-b border-[#EFEDE7]"
                    style={{ background: "inherit", left: ANCHO_INCLUIR }}
                  >
                    <BuscadorPerfume
                      fila={f}
                      perfumes={perfumesResueltos}
                      huerfana={!!f.perfumeId && !perfumePorId.has(f.perfumeId)}
                      yaUsados={perfumesDelPedido}
                      onElegir={(perfume) => asignarPerfume(f.id, perfume)}
                      onCrear={crearPerfume}
                    />
                  </td>
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]">
                    <FotoDeFila
                      perfume={perfumePorId.get(f.perfumeId)}
                      huerfana={!!f.perfumeId && !perfumePorId.has(f.perfumeId)}
                    />
                  </td>
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]">
                    <NumberCell value={f.cantidad} onChange={(v) => setP(f.id, "cantidad", v)} />
                  </td>
                  {/* Costo */}
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]">
                    <NumberCell value={f.costoBase} onChange={(v) => setP(f.id, "costoBase", v)} suffix={monedaCosto} />
                  </td>
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]"><CalcCell>{montoCosto(f.costoTotalUsdt)}</CalcCell></td>
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]"><CalcCell>{ars(f.costosExtra)}</CalcCell></td>
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]">
                    <CostoConPase
                      valor={f.precioSinGanPesos}
                      candidato={costosParaElCatalogo([f], perfumePorId, globals.monedaPedido, dolarCatalogo, pedidoId)[0]}
                      recienPasado={pasadoEnFila === f.perfumeId}
                      onPasar={pasarAlCatalogo}
                    />
                  </td>
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]">
                    <CostoDelCatalogo
                      perfume={perfumePorId.get(f.perfumeId)}
                      valor={f.precioSinGanPesos}
                      yaPasado={f.perfumeId ? ultimoPase(perfumePorId.get(f.perfumeId), pedidoId) : null}
                    />
                  </td>
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]"><CalcCell>{montoCosto(f.precioSinGanUsdt)}</CalcCell></td>
                  {/* Venta directa: el precio del catálogo, o el que escribas */}
                  <ParPrecioMargen fila={f} onPrecio={ponerPrecio} onVolverAlCatalogo={volverAlCatalogo} />
                  {/* Resultado: sin ML, la ganancia bruta es el mismo Precio
                      Final, así que quedan solo las netas. */}
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]">
                    <CalcCell tone={f.gananciaNeta >= 0 ? "pos" : "neg"} strong>{ars(f.gananciaNeta)}</CalcCell>
                  </td>
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]">
                    <CalcCell tone={f.gananciaNetaTotal >= 0 ? "pos" : "neg"} strong>{ars(f.gananciaNetaTotal)}</CalcCell>
                  </td>
                  {/* Acciones */}
                  <td className="px-2 py-1.5 border-b border-[#EFEDE7]">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        onClick={() => dupP(f.id)}
                        disabled={cerrado}
                        title={cerrado ? "El pedido está cerrado" : "Duplicar"}
                        className="rounded-md p-1.5 text-[#9A958A] transition enabled:hover:bg-[#EEEBE3] enabled:hover:text-[#373737] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        onClick={() => delP(f.id)}
                        disabled={cerrado}
                        title={cerrado ? "El pedido está cerrado" : "Eliminar"}
                        className="rounded-md p-1.5 text-[#9A958A] transition enabled:hover:bg-[#F7E4E0] enabled:hover:text-[#C0392B] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {R.filas.length === 0 && (
                <tr>
                  <td colSpan={COLUMNAS_PEDIDO} className="px-6 py-12 text-center text-[var(--humo-claro)] text-[13px]">
                    No hay perfumes cargados. Tocá <b>Agregar perfume</b> para empezar.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={COLUMNAS_PEDIDO} className="border-t border-[#E4E1DA] bg-[#FBFAF7] px-3 py-2">
                  <button
                    onClick={addP}
                    disabled={cerrado}
                    className="flex items-center gap-1.5 text-[13px] font-medium text-[#6B665D] hover:text-[#373737] transition"
                  >
                    <Plus size={15} /> Agregar perfume
                  </button>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-3 text-[11.5px] text-[var(--humo-claro)]">
          <IndicadorGuardado modo={modoGuardado} ruta={rutaArchivo} guardando={guardando} />{" "}
          El "Precio Final" es el de venta directa del catálogo (o el que escribas en la fila);
          el <b>Margen</b> dice cuánto te deja este pedido, con lo que le pagaste a este proveedor, a ese precio.
        </p>
      </section>
        </ContextoBloqueo.Provider>
      )}
    </div>
  );
}

/* La firma de la pantalla: a dónde se va cada peso del pedido.
   El ámbar es lo único saturado de la banda — y es siempre lo que te queda. */
function BarraDelPedido({ d }) {
  const perdida = d.neta < 0;
  const costos = d.costo + d.comision + d.envio + d.otras;
  // La barra mide siempre lo más grande entre lo que cobrás y lo que te cuesta,
  // así los tramos suman 100% exacto en los dos casos. Con ganancia, la cola
  // ámbar es tu margen. Con pérdida, la barra es el costo y una zona rayada
  // marca la parte que tu precio de venta no llega a cubrir.
  const base = perdida ? costos : d.ingresos;
  const tramos = [
    { id: "costo", etiqueta: "Costo de los frascos", valor: d.costo, color: "#4A4F45" },
    { id: "comision", etiqueta: "Comisión Mercado Libre", valor: d.comision, color: "#6E7369" },
    { id: "envio", etiqueta: "Envío Mercado Libre", valor: d.envio, color: "#8C9186" },
    { id: "otras", etiqueta: "Otras comisiones", valor: d.otras, color: "#A9AEA3" },
    ...(perdida
      ? []
      : [{ id: "neta", etiqueta: "Te queda", valor: d.neta, color: "var(--verde-vivo)" }]),
  ].filter((t) => t.valor > 0.5);

  const leyenda = perdida
    ? [...tramos, { id: "falta", etiqueta: "Tu precio no cubre", valor: -d.neta, color: "var(--oxido)" }]
    : tramos;

  if (!d.incluidas) {
    return (
      <p className="text-[13px]" style={{ color: "var(--humo-claro)" }}>
        Marcá un perfume con Incluir en SÍ para ver a dónde va tu plata.
      </p>
    );
  }
  if (!d.cotizadas) {
    return (
      <p className="text-[13px]" style={{ color: "var(--humo-claro)" }}>
        Ninguno de los {d.incluidas} perfumes incluidos tiene precio todavía. Cargá su precio de venta
        directa en el catálogo (o escribilo en la fila) y acá vas a ver cuánto te queda.
      </p>
    );
  }

  return (
    <div>
      <div
        className="relative flex h-11 w-full overflow-hidden rounded-[3px]"
        role="img"
        aria-label={
          perdida
            ? `Cobrando ${ars(d.ingresos)} te faltan ${ars(-d.neta)} para cubrir el costo de ${ars(costos)}`
            : `De ${ars(d.ingresos)} de venta, te quedan ${ars(d.neta)}`
        }
      >
        {tramos.map((t) => (
          <div
            key={t.id}
            title={`${t.etiqueta}: ${ars(t.valor)}`}
            /* El reparto va por flex-grow con basis 0, no por width en %:
               dentro de un flex container los porcentajes de ancho no dan el
               reparto proporcional y los tramos terminan mintiendo.
               Y va como fracción con decimales fijos, no como el importe crudo:
               con pesos del orden del millón, React lo serializa en notación
               científica (1.3603e+06) y CSS no la toma. */
            style={{
              flex: `${(t.valor / base).toFixed(6)} 0 0%`,
              background: t.color,
              borderRight: "1px solid rgba(230,233,227,.35)",
            }}
          />
        ))}
        {perdida && (
          <div
            className="pointer-events-none absolute inset-y-0 right-0"
            title={`Tu precio no cubre: ${ars(-d.neta)}`}
            style={{
              width: `${(((-d.neta) / base) * 100).toFixed(4)}%`,
              borderLeft: "2px solid var(--oxido)",
              background:
                "repeating-linear-gradient(-45deg, rgba(166,58,42,.85) 0 6px, rgba(166,58,42,.45) 6px 12px)",
            }}
          />
        )}
      </div>

      {d.sinPrecio > 0 && (
        <p className="mt-3 text-[11.5px]" style={{ color: "#8E938A" }}>
          Calculado sobre {d.cotizadas} de los {d.incluidas} perfumes incluidos: los otros{" "}
          {d.sinPrecio} no tienen precio de venta directa en el catálogo ni uno puesto a mano.
        </p>
      )}

      <div className="mt-4 flex flex-wrap gap-x-9 gap-y-3">
        {leyenda.map((t) => (
          <div key={t.id} className="min-w-[124px]">
            <div className="flex items-center gap-2">
              <span
                className="inline-block h-2 w-2 shrink-0 rounded-[1px]"
                style={{ background: t.color }}
              />
              <span
                className="k-col"
                style={{
                  color:
                    t.id === "neta" ? "var(--verde-vivo)" : t.id === "falta" ? "#E8917F" : "#8E938A",
                }}
              >
                {t.etiqueta}
              </span>
            </div>
            <div
              className="k-num mt-1.5"
              style={{
                fontSize: t.id === "neta" || t.id === "falta" ? 27 : 16,
                fontWeight: t.id === "neta" || t.id === "falta" ? 500 : 400,
                lineHeight: 1.1,
                color:
                  t.id === "neta"
                    ? "var(--verde-vivo)"
                    : t.id === "falta"
                    ? "#E8917F"
                    : "#D3D7CE",
              }}
            >
              {ars(t.valor)}
            </div>
            {/* Gris de la banda oscura: #787D74 daba 3,86:1 sobre la tinta. */}
            <div className="k-num mt-0.5 text-[10.5px]" style={{ color: "#8E938A" }}>
              {pct(t.valor / base)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function IndicadorGuardado({ modo, ruta, guardando }) {
  if (modo === "cargando") return <span>Buscando el archivo de datos…</span>;
  if (modo === "navegador") {
    return (
      <span style={{ color: "#B8862F" }}>
        Guardando <b>solo en este navegador</b> — no encontré el servidor, así que no hay archivo.
        Exportá un respaldo por las dudas.
      </span>
    );
  }
  return (
    <span>
      {guardando ? "Guardando en " : "Guardado en "}
      <b>{ruta || "datos/analisis-pedido.json"}</b>
      {guardando ? "…" : ", dentro de la carpeta del proyecto."}
    </span>
  );
}

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="k-col mb-1.5 block" style={{ color: "var(--humo)" }}>
        {label}
      </span>
      {children}
      {hint && (
        <span className="mt-1 block text-[9.5px]" style={{ color: "var(--humo-claro)" }}>
          {hint}
        </span>
      )}
    </label>
  );
}

/* Copia de la barra de scroll horizontal de la tabla, arriba y pegajosa.
   No duplica la tabla: es un div vacío del mismo ancho que el contenido, y las
   dos barras se espejan. Sin esto hay que bajar hasta la última fila para
   mover las columnas de lado. */
function ScrollEspejo({ objetivo }) {
  const propia = useRef(null);
  const [medidas, setMedidas] = useState({ contenido: 0, visible: 0 });
  const sincronizando = useRef(false);

  useEffect(() => {
    const cont = objetivo.current;
    if (!cont) return;
    const medir = () =>
      setMedidas({ contenido: cont.scrollWidth, visible: cont.clientWidth });
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(cont);
    if (cont.firstElementChild) ro.observe(cont.firstElementChild); // la tabla
    return () => ro.disconnect();
  }, [objetivo]);

  useEffect(() => {
    const cont = objetivo.current;
    const barra = propia.current;
    if (!cont || !barra) return;
    // El guard evita el ping-pong: mover una dispara el scroll de la otra.
    const espejar = (desde, hacia) => () => {
      if (sincronizando.current) return;
      sincronizando.current = true;
      hacia.scrollLeft = desde.scrollLeft;
      requestAnimationFrame(() => (sincronizando.current = false));
    };
    const deBarra = espejar(barra, cont);
    const deTabla = espejar(cont, barra);
    barra.addEventListener("scroll", deBarra, { passive: true });
    cont.addEventListener("scroll", deTabla, { passive: true });
    return () => {
      barra.removeEventListener("scroll", deBarra);
      cont.removeEventListener("scroll", deTabla);
    };
  }, [objetivo, medidas.contenido]);

  // Si la tabla entra entera en pantalla no hay nada que arrastrar.
  if (medidas.contenido <= medidas.visible + 1) return null;

  return (
    <div
      ref={propia}
      className="k-scroll-espejo sticky z-30"
      style={{ top: 0, height: ALTO_BARRA, background: "var(--vidrio)" }}
      aria-hidden="true"
    >
      <div style={{ width: medidas.contenido, height: 1 }} />
    </div>
  );
}

function SelectorMoneda({ valor, onChange }) {
  const bloqueado = useBloqueo();
  const opciones = [
    ["USD", "Dólares"],
    ["ARS", "Pesos"],
  ];
  return (
    <div>
      <span className="k-col mb-1.5 block" style={{ color: "var(--humo)" }}>
        El proveedor cobra en
      </span>
      <div
        className="inline-flex rounded-[3px] p-[2px]"
        style={{ background: "var(--papel)", border: "1px solid var(--linea)" }}
        role="group"
      >
        {opciones.map(([id, texto]) => {
          const activo = valor === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={activo}
              disabled={bloqueado}
              title={bloqueado ? "El pedido está cerrado" : undefined}
              onClick={() => onChange(id)}
              className="k-col rounded-[2px] px-3 py-[5px] transition disabled:cursor-not-allowed"
              style={{
                background: activo ? "var(--tinta)" : "transparent",
                color: activo ? "#FFFFFF" : "var(--humo)",
                opacity: bloqueado && !activo ? 0.45 : 1,
              }}
            >
              {texto}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* Valor calculado: sin caja, colgado de una línea. Se lee, no se toca.
   `nota` es para el valor crudo que queda abajo en chico (el Factor de Gasto
   se muestra como porcentaje, pero el número del Excel sigue a la vista). */
function Derived({ label, value, nota }) {
  return (
    <div style={{ borderTop: "1px solid var(--linea)" }} className="pt-2">
      <div className="k-col" style={{ color: "var(--humo)" }}>
        {label}
      </div>
      <div className="k-num mt-1 text-[15px]" style={{ color: "var(--tinta)" }}>
        {value}
      </div>
      {nota && (
        <div className="k-num mt-0.5 text-[10px]" style={{ color: "var(--humo-claro)" }}>
          {nota}
        </div>
      )}
    </div>
  );
}
