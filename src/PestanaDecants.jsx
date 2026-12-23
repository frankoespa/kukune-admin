import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Search, Trash2, X } from "lucide-react";
import { urlFoto } from "./almacenamiento";
import { objetivoDirecto } from "./precios";
import { NumberCell } from "./NumberCell";
import { CampoProtegido } from "./CampoProtegido";
import { SelectorRedondeo } from "./TiendaNube";
import { buscarPerfumes, ConVistaPrevia, pesos } from "./Catalogo";
import { ordenar, siguienteOrden } from "./orden";
import { ColumnaOrdenable } from "./ColumnaOrdenable";
import { ALTO_TABLA, anchoDeColumnas } from "./tabla";
import { pctSinMiles } from "./numeros";
import { actualizarVarianteTN, estadoTN, leerProductosTN, vinculoTN } from "./clienteTN";
import { stockPorPerfume } from "./stock";
import {
  CLAVES_DIRECTO,
  CLAVES_TN,
  costoPorMl,
  formatoMl,
  idDecant,
  nombreDeTipo,
  tiposDeDecant,
  vendibleDeDecant,
} from "./cuentasDecant";

/* ============================================================
   Decants: porciones chicas de un perfume, en su frasquito y su caja.

   Acá se definen los TIPOS (ml + costo de frasco y caja + el objetivo de
   precio por defecto, para venta directa y para Tiendanube), se asignan a los
   perfumes y se ve la venta directa de cada uno. Lo de Tiendanube vive en la
   pestaña Tiendanube, modo Decants: ahí está todo lo que ya existe para los
   frascos (detalle por forma de pago, cupones, ofertas, Actualizar precios).

   La excepción es el stock ("En TN"): se cambia acá porque depende de si hay un
   frasco abierto para sacar decants. Se lee en vivo y no se guarda, igual que en
   el catálogo, y no mueve el stock del perfume.

   "Fuente" es si hay un frasco disponible para sacar decants. Se guarda solo
   cuando NO hay (`sinFuente: true` en el perfume); sacar el check pone en 0 en
   Tiendanube todos los decants de ese perfume, y volver a ponerlo los deja en
   STOCK_CON_FUENTE.

   Las cuentas están en `cuentasDecant.js`. El costo de un decant no se guarda:
   sale del costo del perfume ÷ sus ml × los ml del decant + frasco + caja.
   ============================================================ */

const ANCHO_FIJO = "52px minmax(200px,1fr) 56px 84px 72px";
const ANCHO_TIPO = "40px 84px 104px 84px 96px 92px";
const columnasDe = (n) => [ANCHO_FIJO, ...Array.from({ length: n }, () => ANCHO_TIPO)].join(" ");

const colorGanancia = (g) => (g === null ? "var(--humo-claro)" : g >= 0 ? "var(--verde)" : "var(--oxido)");

// Con cuántas unidades queda cada decant al volver a tener frasco.
const STOCK_CON_FUENTE = 5;

// Tiendanube deja 2 pedidos por segundo: los de la fuente van de a uno.
const RESPIRO_MS = 600;
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

const nuevoId = () => crypto.randomUUID().slice(0, 8);

/* Cuánto tiene cada decant en Tiendanube, leído al entrar. Un decant es un
   "vendible" con su `publicacionTN`, así que la cuenta es la del catálogo
   (`stockPorPerfume`). Solo lectura: si la tienda no está conectada o falla,
   queda en `null`, que es "no se sabe" y nunca cero.

   Lo que la tienda acepta se anota encima en vez de releer todos los productos.
   -> { stockTN: Map(id del decant -> número | "inf" | null), mandar,
        ponerStock, envios: { id del decant -> "mandando" | { error } } } */
function useStockDeDecants(vendibles) {
  const [productos, setProductos] = useState(null);
  const [escrito, setEscrito] = useState({});
  const [envios, setEnvios] = useState({});
  const cola = useRef(Promise.resolve());

  useEffect(() => {
    let vigente = true;
    estadoTN()
      .then((c) => c?.conectado && leerProductosTN())
      .then((ps) => vigente && ps && setProductos(ps))
      .catch(() => {}); // sin conexión: la columna queda en "?"
    return () => {
      vigente = false;
    };
  }, []);

  const mapa = useMemo(() => {
    const leido = stockPorPerfume(vendibles, null, productos);
    return new Map(
      vendibles
        .filter((v) => vinculoTN(v))
        .map((v) => [v.id, escrito[vinculoTN(v).variantId] ?? leido.get(v.id)?.tn ?? null])
    );
  }, [vendibles, productos, escrito]);

  /* ESCRIBE EN TIENDANUBE. -> null si salió bien, o el texto del error. */
  const mandar = useCallback(async (vendible, stock) => {
    const v = vinculoTN(vendible);
    if (!v) return "Sin publicación vinculada";
    try {
      await actualizarVarianteTN(v.productId, v.variantId, { stock });
      setEscrito((e) => ({ ...e, [v.variantId]: stock }));
      setEnvios((b) => (b[vendible.id]?.error ? { ...b, [vendible.id]: undefined } : b));
      return null;
    } catch (e) {
      return e.message || "No se pudo";
    }
  }, []);

  /* ESCRIBE EN TIENDANUBE: el mismo stock a los decants de un perfume, al sacar
     o poner su fuente. Una sola cola para todos: tocar varios checks seguidos no junta pedidos. Uno que
     falla no frena a los demás, y su error queda en la celda. */
  const ponerStock = useCallback(
    (cuales, stock) => {
      if (!cuales.length) return;
      setEnvios((b) => ({ ...b, ...Object.fromEntries(cuales.map((v) => [v.id, "mandando"])) }));
      cola.current = cola.current.then(async () => {
        for (const v of cuales) {
          const error = await mandar(v, stock);
          setEnvios((b) => ({ ...b, [v.id]: error ? { error } : undefined }));
          await espera(RESPIRO_MS);
        }
      });
    },
    [mandar]
  );

  return { stockTN: mapa, mandar, ponerStock, envios };
}

export default function PestanaDecants({ perfumes, ajustes, onAjustes, onCambiar, onAsignar, onFijarObjetivo, onSoltarMargen, onConfirmar }) {
  const [consulta, setConsulta] = useState("");
  const [soloSinMl, setSoloSinMl] = useState(false);
  const [soloConDecant, setSoloConDecant] = useState(false);
  const [soloSinStock, setSoloSinStock] = useState(false);
  const [soloSinFuente, setSoloSinFuente] = useState(false);
  const tipos = tiposDeDecant(ajustes);
  const vendibles = useMemo(
    () =>
      perfumes.flatMap((p) =>
        (p.decants ?? []).flatMap((e) => {
          const t = tiposDeDecant(ajustes).find((x) => x.id === e.tipo);
          return t ? [vendibleDeDecant(p, e, t)] : [];
        })
      ),
    [perfumes, ajustes]
  );
  const { stockTN, mandar: mandarStock, ponerStock, envios } = useStockDeDecants(vendibles);

  /* Sacar la fuente guarda la marca y manda 0; volver a ponerla manda
     STOCK_CON_FUENTE. La marca queda aunque la tienda falle: que haya o no
     frasco es cierto igual, y la celda avisa cuál no se pudo cambiar.
     Pide confirmación en los dos sentidos; si no hay nada que mandar (ninguno
     publicado, o ya están en 0) sólo cambia la marca. */
  const cambiarFuente = (perfume, tiene) => {
    const suyos = vendibles.filter((v) => v.decantDe.id === perfume.id && vinculoTN(v) && stockTN.get(v.id) !== "inf");
    const cuales = tiene ? suyos : suyos.filter((v) => stockTN.get(v.id) !== 0);
    const stock = tiene ? STOCK_CON_FUENTE : 0;
    const aplicar = () => {
      onCambiar(perfume.id, { sinFuente: tiene ? undefined : true });
      ponerStock(cuales, stock);
    };
    if (!cuales.length) return aplicar();
    const tamanos = cuales.map((v) => nombreDeTipo(v.tipo)).join(", ");
    onConfirmar({
      titulo: tiene ? `¿Hay frasco para los decants de "${perfume.nombre}"?` : `¿"${perfume.nombre}" se quedó sin frasco para decants?`,
      texto:
        `Se cambia ahora en la tienda real: ${cuales.length === 1 ? "el decant" : "los decants"} de ${tamanos} ` +
        `${cuales.length === 1 ? "pasa" : "pasan"} a ${stock} unidades en Tiendanube` +
        (tiene ? "." : ` y no se ${cuales.length === 1 ? "puede" : "pueden"} comprar hasta que vuelvas a tildarlo.`),
      etiquetaOk: `Poner en ${stock}`,
      peligro: !tiene,
      onAceptar: aplicar,
    });
  };
  // Los que tienen algún decant en cero, y se sabe: "?" y "∞" no cuentan.
  const agotados = useMemo(() => vendibles.filter((v) => stockTN.get(v.id) === 0), [vendibles, stockTN]);
  const decants = ajustes.decants ?? {};
  const columnas = columnasDe(tipos.length);

  const guardarDecants = (cambios) => onAjustes({ decants: { ...decants, tipos, ...cambios } });
  const cambiarTipo = (id, campos) => guardarDecants({ tipos: tipos.map((t) => (t.id === id ? { ...t, ...campos } : t)) });

  const agregarTipo = () =>
    guardarDecants({ tipos: [...tipos, { id: nuevoId(), ml: 10, costoFrasco: 0, costoCaja: 0 }] });

  const usosDeTipo = (tipoId) => {
    const con = perfumes.filter((p) => (p.decants ?? []).some((e) => e.tipo === tipoId));
    const publicados = con.filter((p) => p.decants.find((e) => e.tipo === tipoId)?.publicacionTN).length;
    return { con, publicados };
  };

  const quitarTipo = (tipo) => {
    const { con, publicados } = usosDeTipo(tipo.id);
    onConfirmar({
      titulo: `¿Quitar el decant de ${nombreDeTipo(tipo)}?`,
      texto:
        con.length === 0
          ? "No está asignado a ningún perfume."
          : `Está asignado a ${con.length} perfume${con.length === 1 ? "" : "s"}: se le saca a todos, con sus precios.` +
            (publicados > 0
              ? ` ${publicados} ya ${publicados === 1 ? "está publicado" : "están publicados"} en Tiendanube: eso queda en la tienda y hay que sacarlo a mano.`
              : ""),
      etiquetaOk: "Quitar",
      peligro: con.length > 0,
      onAceptar: () => {
        if (con.length) onAsignar(con.map((p) => p.id), tipo.id, false);
        guardarDecants({ tipos: tipos.filter((t) => t.id !== tipo.id) });
      },
    });
  };

  /* Orden alfabético congelado por conjunto, como en el catálogo: acá se
     escriben precios y la lista no se mueve por eso. */
  const [orden, setOrden] = useState({ col: "nombre", dir: "asc" });
  const onOrdenar = useCallback((col) => setOrden((o) => siguienteOrden(o, col)), []);
  const alfabetico = useRef({ clave: null, dir: null, ids: [] });
  const visibles = useMemo(() => {
    let base = perfumes;
    if (soloSinMl) base = base.filter((p) => !(Number(p.ml) > 0));
    if (soloConDecant) base = base.filter((p) => (p.decants ?? []).length > 0);
    if (soloSinFuente) base = base.filter(faltaFuente);
    if (soloSinStock) {
      const ids = new Set(agotados.map((v) => v.decantDe.id));
      base = base.filter((p) => ids.has(p.id));
    }
    const filtrados = buscarPerfumes(base, consulta);

    if (orden.col !== "nombre") {
      const valorDe = {
        ml: (p) => (Number(p.ml) > 0 ? Number(p.ml) : null),
        porMl: (p) => costoPorMl(p) || null,
      }[orden.col];
      if (valorDe) return ordenar(filtrados, valorDe, orden.dir);
    }

    const porId = new Map(filtrados.map((p) => [p.id, p]));
    const clave = filtrados.map((p) => p.id).sort().join(",");
    if (alfabetico.current.clave !== clave || alfabetico.current.dir !== orden.dir)
      alfabetico.current = {
        clave,
        dir: orden.dir,
        ids: ordenar(filtrados, (p) => p.nombre, orden.dir).map((p) => p.id),
      };
    return alfabetico.current.ids.map((id) => porId.get(id)).filter(Boolean);
  }, [perfumes, consulta, soloSinMl, soloConDecant, soloSinStock, soloSinFuente, agotados, orden]);

  const sinMl = perfumes.filter((p) => !(Number(p.ml) > 0)).length;
  const sinFuente = perfumes.filter(faltaFuente).length;
  const conDecant = perfumes.filter((p) => (p.decants ?? []).length > 0).length;

  /* Ofrecer o sacar un tipo en todos los que se ven, con confirmación. Sacar
     avisa cuántas variantes de Tiendanube quedan publicadas. */
  const ofrecerEnVisibles = (tipo, ofrecer) => {
    const cuales = visibles.filter((p) => (p.decants ?? []).some((e) => e.tipo === tipo.id) !== ofrecer);
    if (!cuales.length) return;
    const publicados = ofrecer ? 0 : cuales.filter((p) => p.decants.find((e) => e.tipo === tipo.id)?.publicacionTN).length;
    onConfirmar({
      titulo: `${ofrecer ? "Ofrecer" : "Dejar de ofrecer"} el decant de ${nombreDeTipo(tipo)} en ${cuales.length} perfume${cuales.length === 1 ? "" : "s"}`,
      texto:
        (ofrecer
          ? "Toman el precio del tipo. Los que no tienen los ml del frasco quedan sin costo hasta que los cargues."
          : "Se pierden los precios propios de esos decants.") +
        (publicados > 0 ? ` ${publicados} están publicados en Tiendanube: quedan en la tienda y hay que sacarlos a mano.` : "") +
        (consulta.trim() || soloSinMl || soloConDecant || soloSinStock || soloSinFuente ? " Son solo los que se ven con la búsqueda o el filtro puestos." : ""),
      etiquetaOk: ofrecer ? "Ofrecer" : "Dejar de ofrecer",
      peligro: !ofrecer,
      onAceptar: () => onAsignar(cuales.map((p) => p.id), tipo.id, ofrecer),
    });
  };

  const quitarUno = (perfume, tipo) => {
    const e = (perfume.decants ?? []).find((x) => x.tipo === tipo.id);
    if (!e?.publicacionTN) return onAsignar([perfume.id], tipo.id, false);
    onConfirmar({
      titulo: `¿Dejar de ofrecer el decant de ${nombreDeTipo(tipo)} de "${perfume.nombre}"?`,
      texto: "Está publicado en Tiendanube: queda en la tienda y hay que sacarlo a mano.",
      etiquetaOk: "Dejar de ofrecer",
      peligro: true,
      onAceptar: () => onAsignar([perfume.id], tipo.id, false),
    });
  };

  return (
    <section className="mx-auto max-w-[1480px] px-6 py-8">
      <div className="mb-6">
        <h2 className="k-rotulo mb-1">Decants</h2>
        <p className="text-[12.5px]" style={{ color: "var(--humo)" }}>
          El costo de cada decant sale del costo del perfume por ml, más su frasco y su caja. Acá se
          arman los tipos y la venta directa; los precios de Tiendanube están en la pestaña
          Tiendanube, modo Decants.
        </p>
      </div>

      <CajaDeTipos
        tipos={tipos}
        decants={decants}
        formas={ajustes.tiendaNube?.formas ?? []}
        usosDeTipo={usosDeTipo}
        onCambiarTipo={cambiarTipo}
        onAgregar={agregarTipo}
        onQuitar={quitarTipo}
        onRedondeo={(campo, valor) => guardarDecants({ [campo]: valor })}
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--humo-claro)" }} />
          <input
            value={consulta}
            onChange={(e) => setConsulta(e.target.value)}
            placeholder="Buscar"
            className="w-[260px] rounded-[3px] border py-1.5 pl-8 pr-2 text-[12.5px]"
            style={{ background: "var(--papel)", borderColor: "var(--linea)", color: "var(--tinta)" }}
          />
        </div>
        {/* Misma regla que los filtros del catálogo: no desaparece con el filtro puesto. */}
        {(sinMl > 0 || soloSinMl) && (
          <button
            onClick={() => setSoloSinMl((v) => !v)}
            aria-pressed={soloSinMl}
            title="No tienen cargados los ml del frasco (se cargan en el catálogo): sus decants no tienen costo."
            className="k-col rounded-[3px] border px-3 py-[7px] transition"
            style={{
              borderColor: soloSinMl ? "var(--tinta)" : "var(--linea)",
              color: soloSinMl ? "var(--tinta)" : "var(--humo)",
              background: soloSinMl ? "var(--vidrio-hondo)" : "transparent",
            }}
          >
            {soloSinMl && sinMl === 0 ? "Ver todos" : `${sinMl} sin ml`}
          </button>
        )}
        {(conDecant > 0 || soloConDecant) && (
          <button
            onClick={() => setSoloConDecant((v) => !v)}
            aria-pressed={soloConDecant}
            className="k-col rounded-[3px] border px-3 py-[7px] transition"
            style={{
              borderColor: soloConDecant ? "var(--tinta)" : "var(--linea)",
              color: soloConDecant ? "var(--tinta)" : "var(--humo)",
              background: soloConDecant ? "var(--zona-decant)" : "transparent",
            }}
          >
            {soloConDecant && conDecant === 0 ? "Ver todos" : `${conDecant} con decants`}
          </button>
        )}
        {(sinFuente > 0 || soloSinFuente) && (
          <button
            onClick={() => setSoloSinFuente((v) => !v)}
            aria-pressed={soloSinFuente}
            title="Perfumes con decants y sin un frasco disponible para sacarlos."
            className="k-col rounded-[3px] border px-3 py-[7px] transition"
            style={{
              borderColor: soloSinFuente ? "var(--tinta)" : "var(--linea)",
              color: soloSinFuente ? "var(--tinta)" : "var(--humo)",
              background: soloSinFuente ? "var(--vidrio-hondo)" : "transparent",
            }}
          >
            {soloSinFuente && sinFuente === 0 ? "Ver todos" : `${sinFuente} sin fuente`}
          </button>
        )}
        {(agotados.length > 0 || soloSinStock) && (
          <button
            onClick={() => setSoloSinStock((v) => !v)}
            aria-pressed={soloSinStock}
            title="Decants publicados en Tiendanube con cero unidades: no se pueden comprar."
            className="k-col rounded-[3px] border px-3 py-[7px] transition"
            style={{
              borderColor: soloSinStock ? "var(--tinta)" : "var(--linea)",
              color: soloSinStock ? "var(--tinta)" : "var(--humo)",
              background: soloSinStock ? "var(--vidrio-hondo)" : "transparent",
            }}
          >
            {soloSinStock && agotados.length === 0 ? "Ver todos" : `${agotados.length} sin stock`}
          </button>
        )}
        {tipos.map((t) => {
          const faltan = visibles.filter((p) => !(p.decants ?? []).some((e) => e.tipo === t.id)).length;
          const tienen = visibles.length - faltan;
          return (
            <span key={t.id} className="flex items-center gap-1">
              {faltan > 0 && (
                <button
                  onClick={() => ofrecerEnVisibles(t, true)}
                  className="k-col rounded-[3px] border px-3 py-[7px]"
                  style={{ borderColor: "var(--linea)", color: "var(--tinta)" }}
                >
                  Ofrecer {nombreDeTipo(t)} en {faltan}
                </button>
              )}
              {tienen > 0 && (
                <button
                  onClick={() => ofrecerEnVisibles(t, false)}
                  className="k-col rounded-[3px] border px-2 py-[7px]"
                  style={{ borderColor: "var(--linea)", color: "var(--humo)" }}
                  title={`Dejar de ofrecer el de ${nombreDeTipo(t)} en los ${tienen} que se ven`}
                >
                  sacar {nombreDeTipo(t)}
                </button>
              )}
            </span>
          );
        })}
      </div>

      {/* Escrito y no en un `title`, como la explicación del stock del catálogo. */}
      {tipos.length > 0 && (
        <p className="mb-2 text-[12px] leading-relaxed" style={{ color: "var(--humo)" }}>
          <span style={{ color: "var(--tinta)" }}>Fuente</span> es si tenés un frasco disponible para
          sacar decants. Al destildarlo, todos los decants de ese perfume pasan a{" "}
          <span className="k-num">0</span> en Tiendanube y no se pueden comprar. Al
          volver a tildarlo pasan a <span className="k-num">{STOCK_CON_FUENTE}</span>. Las dos cosas piden confirmación. Para otro número,
          escribilo y tocá "mandar".{" "}
          <span style={{ color: "var(--tinta)" }}>En TN</span> son las unidades de ese decant en
          Tiendanube; no cambia el stock del perfume. Un <span className="k-num">?</span> quiere decir
          que no se sabe, nunca cero.
        </p>
      )}

      {tipos.length === 0 ? (
        <p className="py-12 text-center text-[13px]" style={{ color: "var(--humo-claro)" }}>
          Todavía no hay tipos de decant. Agregá uno arriba (por ejemplo, 10 ml con el costo de su frasco y su caja).
        </p>
      ) : visibles.length === 0 ? (
        <p className="py-12 text-center text-[13px]" style={{ color: "var(--humo-claro)" }}>
          Ningún perfume coincide.
        </p>
      ) : (
        <div className="overflow-auto pb-2" style={{ maxHeight: ALTO_TABLA }}>
          <div style={{ minWidth: anchoDeColumnas(columnas) }}>
            <Encabezado tipos={tipos} columnas={columnas} orden={orden} onOrdenar={onOrdenar} />
            <ul className="grid gap-1.5">
              {visibles.map((p) => (
                <FilaDecants
                  key={p.id}
                  perfume={p}
                  tipos={tipos}
                  columnas={columnas}
                  onAsignar={onAsignar}
                  onQuitar={quitarUno}
                  onCambiar={onCambiar}
                  onFijarObjetivo={onFijarObjetivo}
                  onSoltarMargen={onSoltarMargen}
                  stockTN={stockTN}
                  onMandarStock={mandarStock}
                  onFuente={cambiarFuente}
                  onPonerStock={ponerStock}
                  envios={envios}
                />
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}

// Sólo importa en los que ofrecen algún decant.
const faltaFuente = (p) => !!p.sinFuente && (p.decants ?? []).length > 0;

/* ---------- Tipos ---------- */

const rotulo = (t) => (
  <span className="k-col mb-1 block" style={{ color: "var(--humo)" }}>
    {t}
  </span>
);

const selectorEstilo = { background: "var(--papel)", borderColor: "var(--linea)", color: "var(--tinta)" };

function CajaDeTipos({ tipos, decants, formas, usosDeTipo, onCambiarTipo, onAgregar, onQuitar, onRedondeo }) {
  return (
    <div className="mb-6 rounded-[4px] border p-4" style={{ background: "var(--zona-decant)", borderColor: "var(--linea)" }}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h3 className="k-rotulo mb-1">Tipos de decant</h3>
          <p className="text-[12px]" style={{ color: "var(--humo)" }}>
            Cada tipo trae el precio de todos sus decants. En una fila podés pisarlo; la X vuelve al del tipo.
            Los números van con doble clic: cada uno reprecia todos los decants de ese tipo.
          </p>
        </div>
        <div className="flex items-end gap-4">
          <div>
            {rotulo("Venta directa")}
            <SelectorRedondeo valor={decants.redondeoDirecto ?? 1} onCambiar={(v) => onRedondeo("redondeoDirecto", v)} />
          </div>
          <div>
            {rotulo("Tiendanube")}
            <SelectorRedondeo valor={decants.redondeoTN ?? 1} onCambiar={(v) => onRedondeo("redondeoTN", v)} />
          </div>
          <button
            onClick={onAgregar}
            className="flex items-center gap-1.5 rounded-[3px] px-3 py-2 text-[12.5px] font-medium text-white"
            style={{ background: "var(--tinta)" }}
          >
            <Plus size={14} /> Agregar tipo
          </button>
        </div>
      </div>

      {tipos.length > 0 && (
        <div className="overflow-x-auto">
          <div className="grid min-w-[900px] gap-1.5">
            <div className="grid items-end gap-2 px-1" style={{ gridTemplateColumns: COLUMNAS_TIPO }}>
              {["ml", "Frasco", "Caja", "Venta directa", "Tiendanube", "Asignado", ""].map((t, i) => (
                <span key={i} className="k-col" style={{ color: "var(--humo)" }}>
                  {t}
                </span>
              ))}
            </div>
            {tipos.map((t) => (
              <FilaTipo key={t.id} tipo={t} formas={formas} usos={usosDeTipo(t.id)} onCambiar={(c) => onCambiarTipo(t.id, c)} onQuitar={() => onQuitar(t)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const COLUMNAS_TIPO = "72px 96px 96px 220px minmax(320px,1fr) 88px 32px";

/* El objetivo de un grupo en el tipo: modo + valor (+ forma en Tiendanube).
   Cambiar de modo borra las claves del otro: se excluyen igual que en un
   perfume (`fijarObjetivoTN` / `fijarObjetivoDirecto`). */
function modoDirecto(t) {
  if (t.gananciaObjetivo != null) return "ganancia";
  if (t.margenObjetivo != null) return "margen";
  return "";
}
function modoTN(t) {
  if (t.igualarDirectoTN) return "igualar";
  if (t.gananciaTN != null) return "ganancia";
  if (t.margenTN != null) return "margen";
  return "";
}

const borrar = (claves) => Object.fromEntries(claves.map((k) => [k, undefined]));

function FilaTipo({ tipo, formas, usos, onCambiar, onQuitar }) {
  const md = modoDirecto(tipo);
  const mt = modoTN(tipo);
  const cambiarModoDirecto = (modo) =>
    onCambiar({ ...borrar(CLAVES_DIRECTO), ...(modo === "margen" ? { margenObjetivo: 1 } : modo === "ganancia" ? { gananciaObjetivo: 5000 } : {}) });
  const cambiarModoTN = (modo) =>
    onCambiar({
      ...borrar(CLAVES_TN),
      ...(modo === "margen"
        ? { margenTN: 1 }
        : modo === "ganancia"
          ? { gananciaTN: 5000 }
          : modo === "igualar"
            ? { igualarDirectoTN: true, formaTN: formas[0]?.id }
            : {}),
      ...(modo && modo !== "igualar" && tipo.formaTN != null ? { formaTN: tipo.formaTN } : {}),
    });

  return (
    <div
      className="grid items-center gap-2 rounded-[4px] border px-1 py-1.5"
      style={{ gridTemplateColumns: COLUMNAS_TIPO, borderColor: "var(--linea)", background: "var(--papel)" }}
    >
      <CampoProtegido valor={tipo.ml} onCambiar={(v) => onCambiar({ ml: v })} mostrar={(v) => `${formatoMl(v || 0)} ml`} etiqueta="los ml del decant" suffix="ml" />
      <CampoProtegido valor={tipo.costoFrasco} onCambiar={(v) => onCambiar({ costoFrasco: v })} mostrar={(v) => pesos(v || 0)} etiqueta="el costo del frasco" />
      <CampoProtegido valor={tipo.costoCaja} onCambiar={(v) => onCambiar({ costoCaja: v })} mostrar={(v) => pesos(v || 0)} etiqueta="el costo de la caja" />

      <div className="flex items-center gap-1.5">
        <select value={md} onChange={(e) => cambiarModoDirecto(e.target.value)} className="rounded-[3px] border px-1.5 py-[5px] text-[12px]" style={selectorEstilo}>
          <option value="">a mano</option>
          <option value="margen">margen</option>
          <option value="ganancia">ganancia</option>
        </select>
        {md === "margen" && (
          <div className="w-[96px]">
            <CampoProtegido valor={+(tipo.margenObjetivo * 100).toFixed(1)} onCambiar={(v) => onCambiar({ margenObjetivo: v / 100 })} mostrar={(v) => pctSinMiles((v || 0) / 100, 1)} etiqueta="el margen del tipo" suffix="%" />
          </div>
        )}
        {md === "ganancia" && (
          <div className="w-[110px]">
            <CampoProtegido valor={tipo.gananciaObjetivo} onCambiar={(v) => onCambiar({ gananciaObjetivo: v })} mostrar={(v) => pesos(v || 0)} etiqueta="la ganancia del tipo" />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <select value={mt} onChange={(e) => cambiarModoTN(e.target.value)} className="rounded-[3px] border px-1.5 py-[5px] text-[12px]" style={selectorEstilo}>
          <option value="">a mano</option>
          <option value="margen">margen</option>
          <option value="ganancia">ganancia</option>
          <option value="igualar" disabled={!formas.length}>igualar a directo</option>
        </select>
        {mt === "margen" && (
          <div className="w-[96px]">
            <CampoProtegido valor={+(tipo.margenTN * 100).toFixed(1)} onCambiar={(v) => onCambiar({ margenTN: v / 100 })} mostrar={(v) => pctSinMiles((v || 0) / 100, 1)} etiqueta="el margen en Tiendanube" suffix="%" />
          </div>
        )}
        {mt === "ganancia" && (
          <div className="w-[110px]">
            <CampoProtegido valor={tipo.gananciaTN} onCambiar={(v) => onCambiar({ gananciaTN: v })} mostrar={(v) => pesos(v || 0)} etiqueta="la ganancia en Tiendanube" />
          </div>
        )}
        {mt && (
          <select
            value={tipo.formaTN ?? ""}
            onChange={(e) => onCambiar({ formaTN: e.target.value || undefined })}
            className="max-w-[170px] rounded-[3px] border px-1.5 py-[5px] text-[12px]"
            style={selectorEstilo}
            title={mt === "igualar" ? "La forma de pago que tiene que pagar lo mismo que la venta directa" : "Contra qué forma de pago se mide"}
          >
            {mt !== "igualar" && <option value="">la que menos deja</option>}
            {formas.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nombre}
              </option>
            ))}
          </select>
        )}
      </div>

      <span className="k-num text-right text-[12px]" style={{ color: "var(--humo)" }} title={usos.publicados ? `${usos.publicados} publicados en Tiendanube` : undefined}>
        {usos.con.length === 0 ? "en ninguno" : `en ${usos.con.length}`}
      </span>
      <button onClick={onQuitar} title="Quitar este tipo" className="rounded-[3px] p-1.5" style={{ color: "var(--humo)" }}>
        <Trash2 size={14} />
      </button>
    </div>
  );
}

/* ---------- Tabla ---------- */

function Encabezado({ tipos, columnas, orden, onOrdenar }) {
  const col = (texto, fondo, clave, alineado = "text-right") => (
    <ColumnaOrdenable
      texto={texto}
      clave={clave}
      orden={orden}
      onOrdenar={onOrdenar}
      fondo={fondo}
      alineado={alineado}
    />
  );
  return (
    <div className="sticky top-0 z-[5] pb-1.5 pt-1" style={{ background: "var(--vidrio)" }}>
      <div className="grid items-center border border-transparent" style={{ gridTemplateColumns: columnas }}>
        <span className="col-span-4 k-col px-2 py-1.5" style={{ color: "var(--humo)" }}>
          Perfume
        </span>
        {/* Piedra, como Stock en el catálogo: es dónde están los frascos. */}
        <span className="self-stretch" style={{ background: "var(--zona-stock-honda)" }} />
        {tipos.map((t) => (
          <span key={t.id} className="col-span-6 grid self-stretch" style={{ gridTemplateColumns: "subgrid" }}>
            <span className="col-span-5 k-col px-2 py-1.5" style={{ background: "var(--zona-decant-honda)", color: "var(--tinta)" }}>
              Decant {nombreDeTipo(t)} · venta directa
            </span>
            <span className="k-col px-2 py-1.5 text-right" style={{ background: "var(--zona-tn-honda)", color: "var(--tinta)" }}>
              Stock
            </span>
          </span>
        ))}
      </div>
      <div className="grid items-center border border-transparent" style={{ gridTemplateColumns: columnas }}>
        <span />
        {col("Perfume", "transparent", "nombre", "text-left")}
        {col("ml", "transparent", "ml")}
        {col("$ por ml", "transparent", "porMl")}
        {col("Fuente", "var(--zona-stock)", null, "text-center")}
        {tipos.map((t) => (
          <FragmentoEncabezado key={t.id} col={col} />
        ))}
      </div>
    </div>
  );
}

function FragmentoEncabezado({ col }) {
  return (
    <>
      {/* La casilla de ofrecer el decant: no es una cifra, no ordena. */}
      {col("", "var(--zona-decant)", null, "text-center")}
      {col("Costo", "var(--zona-decant)")}
      {col("Precio", "var(--zona-decant)")}
      {col("Margen", "var(--zona-decant)")}
      {col("Ganancia", "var(--zona-decant)")}
      {col("En TN", "var(--zona-tn)")}
    </>
  );
}

function FilaDecants({ perfume, tipos, columnas, onAsignar, onQuitar, onCambiar, onFijarObjetivo, onSoltarMargen, stockTN, onMandarStock, onFuente, onPonerStock, envios }) {
  const porMl = costoPorMl(perfume);
  const ml = Number(perfume.ml) > 0 ? Number(perfume.ml) : null;
  const ofrece = (perfume.decants ?? []).length > 0;
  const bajando = tipos.some((t) => envios[idDecant(perfume.id, t.id)] === "mandando");
  return (
    <li className="group grid items-center overflow-hidden rounded-[4px] border py-1.5" style={{ gridTemplateColumns: columnas, borderColor: "var(--linea)", background: "var(--papel)" }}>
      <div className="px-1.5">
        <ConVistaPrevia archivo={perfume.foto} nombre={perfume.nombre}>
          <div
            className="h-[46px] w-[46px] overflow-hidden rounded-[3px] border"
            style={{ borderColor: "var(--linea)", borderStyle: perfume.foto ? "solid" : "dashed", background: perfume.foto ? "var(--papel)" : "#F4F6F2" }}
          >
            {perfume.foto && <img src={urlFoto(perfume.foto)} alt={`Foto de ${perfume.nombre}`} className="h-full w-full object-cover" />}
          </div>
        </ConVistaPrevia>
      </div>
      <span className="truncate px-2 text-[13px]" style={{ color: "var(--tinta)" }} title={perfume.nombre}>
        {perfume.nombre}
      </span>
      <span className="k-num px-2 text-right text-[12.5px]" style={{ color: ml ? "var(--tinta)" : "var(--humo-claro)" }} title={ml ? undefined : "Cargá los ml del frasco en el catálogo"}>
        {ml ? formatoMl(ml) : "—"}
      </span>
      <span
        className="k-num px-2 text-right text-[12.5px]"
        style={{ color: porMl ? "var(--humo)" : "var(--humo-claro)" }}
        title={porMl ? `${pesos(perfume.costo)} ÷ ${formatoMl(ml)} ml` : !(Number(perfume.costo) > 0) ? "El perfume no tiene costo" : "Faltan los ml del frasco"}
      >
        {porMl ? pesos(Math.round(porMl)) : "—"}
      </span>
      <div className="flex items-center justify-center self-stretch px-1" style={{ background: "var(--zona-stock)" }}>
        {ofrece && (
          <input
            type="checkbox"
            checked={!perfume.sinFuente}
            disabled={bajando}
            onChange={(e) => onFuente(perfume, e.target.checked)}
            title={
              perfume.sinFuente
                ? `Sin frasco para sacar decants. Tildarlo pone sus decants en ${STOCK_CON_FUENTE} en la tienda real.`
                : "Hay un frasco para sacar decants. Destildarlo pone sus decants en 0 en la tienda real."
            }
            aria-label={`Hay frasco disponible para los decants de ${perfume.nombre}`}
          />
        )}
      </div>
      {tipos.map((t) => {
        const entrada = (perfume.decants ?? []).find((e) => e.tipo === t.id);
        const vendible = entrada ? vendibleDeDecant(perfume, entrada, t) : null;
        return entrada ? (
          <CeldasDecant
            key={t.id}
            vendible={vendible}
            stock={stockTN.get(vendible.id) ?? null}
            onMandarStock={onMandarStock}
            sinFuente={!!perfume.sinFuente}
            envio={envios[vendible.id]}
            onPonerStock={onPonerStock}
            onQuitar={() => onQuitar(perfume, t)}
            onCambiar={onCambiar}
            onFijarObjetivo={onFijarObjetivo}
            onSoltarMargen={onSoltarMargen}
          />
        ) : (
          <CeldasSinDecant key={t.id} tipo={t} onOfrecer={() => onAsignar([perfume.id], t.id, true)} />
        );
      })}
    </li>
  );
}

function CeldasSinDecant({ tipo, onOfrecer }) {
  return (
    <>
      <div className="flex justify-center px-1" style={{ background: "var(--zona-decant)" }}>
        <input type="checkbox" checked={false} onChange={onOfrecer} title={`Ofrecer el decant de ${nombreDeTipo(tipo)}`} aria-label={`Ofrecer el decant de ${nombreDeTipo(tipo)}`} />
      </div>
      <span className="col-span-4 self-stretch" style={{ background: "var(--zona-decant)" }} />
      <span className="self-stretch" style={{ background: "var(--zona-tn)" }} />
    </>
  );
}

/* Las cuatro cifras de un decant ofrecido: costo, y el par precio/margen de la
   venta directa con su ganancia. Mismo trato que el catálogo: escribir en
   margen o ganancia los fija (acá, como objetivo PROPIO que pisa al del tipo);
   la X de uno propio vuelve al del tipo, y la de uno heredado deja el precio a
   mano. */
function CeldasDecant({ vendible: v, stock, onMandarStock, sinFuente, envio, onPonerStock, onQuitar, onCambiar, onFijarObjetivo, onSoltarMargen }) {
  const objetivo = objetivoDirecto(v);
  const clavado = objetivo != null;
  const propio = !v.hereda.directo;
  const sinCosto = v.costo == null;
  const precio = Number(v.precioPublico) || 0;
  const ganancia = !sinCosto && precio > 0 ? precio - v.costo : null;
  const margen = ganancia != null ? ganancia / v.costo : null;
  const fondo = { background: "var(--zona-decant)" };
  const marcaPropia = { borderLeft: "3px solid var(--ambar)", background: "#FFFDF7" };
  const soltar = () => onSoltarMargen(v.id, precio);
  const tituloX = propio ? "Volver al precio del tipo" : "Dejar este precio a mano (deja de seguir al tipo)";

  const celdaObjetivo = ({ fijado, valor, onChange, suffix, que, color }) => (
    <div className="relative px-1.5" style={fondo}>
      {sinCosto ? (
        <div className="px-0.5 text-right">
          <span className="k-num text-[13px]" style={{ color: "var(--humo-claro)" }}>—</span>
        </div>
      ) : (
        <NumberCell
          value={valor}
          onChange={onChange}
          suffix={suffix}
          className={fijado ? "font-semibold" : ""}
          style={{ ...(color ? { color } : null), ...(fijado && propio ? marcaPropia : null) }}
        />
      )}
      {fijado && (
        <button
          type="button"
          onClick={soltar}
          title={tituloX}
          aria-label={`${tituloX}: ${que} de ${v.nombre}`}
          className="absolute -right-0.5 -top-1.5 rounded-full bg-white p-0.5"
          style={{ color: "var(--humo)", boxShadow: "0 0 0 1px var(--linea)" }}
        >
          <X size={10} />
        </button>
      )}
    </div>
  );

  return (
    <>
      <div className="flex justify-center px-1" style={fondo}>
        <input type="checkbox" checked onChange={onQuitar} title="Dejar de ofrecer este decant" aria-label={`Dejar de ofrecer ${v.nombre}`} />
      </div>
      <div className="px-2 text-right" style={fondo} title={sinCosto ? "Sin costo: falta el costo del perfume o sus ml" : `${pesos(Math.round(costoPorMl(v.decantDe) * v.tipo.ml))} de perfume + ${pesos(Number(v.tipo.costoFrasco) || 0)} de frasco + ${pesos(Number(v.tipo.costoCaja) || 0)} de caja`}>
        <span className="k-num text-[13px]" style={{ color: sinCosto ? "var(--humo-claro)" : "var(--tinta)" }}>
          {sinCosto ? "—" : pesos(v.costo)}
        </span>
      </div>
      <div className="px-1.5" style={fondo} title={clavado ? (propio ? "Precio propio de este decant" : `Del tipo ${nombreDeTipo(v.tipo)}`) : "Precio a mano"}>
        {clavado ? (
          <div className="px-0.5 text-right">
            <span className="k-num text-[13px] font-semibold" style={{ color: "var(--tinta)" }}>
              {precio > 0 ? pesos(precio) : "—"}
            </span>
            {!propio && (
              <small className="block text-[10px] leading-tight" style={{ color: "var(--humo)" }}>
                del tipo
              </small>
            )}
          </div>
        ) : (
          <NumberCell value={precio || 0} onChange={(x) => onCambiar(v.id, { precioPublico: x })} />
        )}
      </div>
      {celdaObjetivo({
        fijado: objetivo?.margen != null,
        valor: +(((objetivo?.margen ?? margen) || 0) * 100).toFixed(1),
        onChange: (x) => onFijarObjetivo([v.id], { margen: x / 100 }),
        suffix: "%",
        que: "el margen",
      })}
      {celdaObjetivo({
        fijado: objetivo?.ganancia != null,
        valor: Math.round(objetivo?.ganancia ?? ganancia ?? 0),
        onChange: (x) => onFijarObjetivo([v.id], { ganancia: x }),
        que: "la ganancia",
        color: colorGanancia(ganancia),
      })}
      {sinFuente && vinculoTN(v) ? (
        <CeldaSinFuente vendible={v} valor={stock} envio={envio} onPonerStock={onPonerStock} />
      ) : (
        <CeldaStockTN vendible={v} valor={stock} envio={envio} onMandar={onMandarStock} />
      )}
    </>
  );
}

/* El stock de un decant cuyo perfume no tiene fuente: no se escribe a mano,
   tiene que ser 0. Si la tienda todavía muestra otra cosa (falló el pedido, se
   publicó después o se cambió desde allá) lo dice en óxido y deja reintentar. */
function CeldaSinFuente({ vendible: v, valor, envio, onPonerStock }) {
  const mandando = envio === "mandando";
  const enCero = valor === 0;
  const color = enCero || mandando ? "var(--humo)" : "var(--oxido)";
  return (
    <div className="px-3 text-right" style={{ background: "var(--zona-tn)" }}>
      <span className="k-num text-[13px]" style={{ color }}>
        {valor === "inf" ? "∞" : valor ?? "?"}
      </span>
      <div className="mt-0.5 text-[10.5px] leading-tight" style={{ color }}>
        {mandando ? (
          "bajando a 0…"
        ) : enCero ? (
          "sin fuente"
        ) : valor === "inf" ? (
          "sin cuenta de stock: sacalo en la tienda"
        ) : (
          <>
            {envio?.error && <span className="block">{envio.error}</span>}
            <button onClick={() => onPonerStock([v], 0)} title={`Ponerle 0 unidades a ${v.nombre} en la tienda real`} className="underline">
              poner en 0
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/* Las unidades de un decant en Tiendanube. Escribir no manda nada: junta el
   número y recién el tilde escribe en la tienda, un solo pedido, igual que los
   +/− del catálogo. Si falla, lo escrito queda para reintentar. */
function CeldaStockTN({ vendible: v, valor, envio, onMandar }) {
  const [pendiente, setPendiente] = useState(null);
  const [mandando, setMandando] = useState(false);
  const [error, setError] = useState(null);
  const editable = typeof valor === "number";
  const hayCambio = pendiente != null && pendiente !== valor;

  const mandar = async () => {
    setMandando(true);
    setError(null);
    const e = await onMandar(v, pendiente);
    setMandando(false);
    setError(e);
    if (!e) setPendiente(null);
  };
  const cancelar = () => {
    setPendiente(null);
    setError(null);
  };

  // Lo que está haciendo el check de Fuente con este decant.
  const avisoFuente = envio && (
    <div className="mt-0.5 text-right text-[10.5px] leading-tight" style={{ color: envio.error ? "var(--oxido)" : "var(--humo)" }}>
      {envio.error ? `No quedó en ${STOCK_CON_FUENTE}: ${envio.error}` : `poniendo ${STOCK_CON_FUENTE}…`}
    </div>
  );

  if (!editable) {
    const vinculado = !!vinculoTN(v);
    return (
      <div
        className="px-3 text-right"
        style={{ background: "var(--zona-tn)" }}
        title={
          !vinculado
            ? "No está publicado en Tiendanube. Se publica o se vincula desde la pestaña Tiendanube, modo Decants."
            : valor === "inf"
              ? "En Tiendanube no lleva la cuenta del stock: se cambia desde la tienda."
              : "No se sabe cuánto hay: todavía no llegó la lectura, no hay conexión o la publicación ya no existe. No es cero."
        }
      >
        <span className="k-num text-[13px]" style={{ color: "var(--humo-claro)" }}>
          {!vinculado ? "—" : valor === "inf" ? "∞" : "?"}
        </span>
        {avisoFuente}
      </div>
    );
  }

  return (
    <div className="px-1.5" style={{ background: "var(--zona-tn)" }}>
      <NumberCell
        value={pendiente ?? valor}
        onChange={(n) => !mandando && envio !== "mandando" && setPendiente(Math.max(0, Math.trunc(n)))}
      />
      {hayCambio ? (
        <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-1.5 text-[10.5px] leading-tight">
          <span className="k-num" style={{ color: "var(--humo)" }}>
            era {valor}
          </span>
          <button
            onClick={mandar}
            disabled={mandando}
            title={`Ponerle ${pendiente} unidades a ${v.nombre} en la tienda real`}
            style={{ color: "var(--verde)" }}
          >
            {mandando ? "…" : "✓ mandar"}
          </button>
          {!mandando && (
            <button onClick={cancelar} title="Dejarlo como está" aria-label={`Cancelar el cambio de stock de ${v.nombre}`} style={{ color: "var(--humo)" }}>
              ✕
            </button>
          )}
        </div>
      ) : (
        valor === 0 && envio !== "mandando" && (
          <div className="mt-0.5 text-right text-[10.5px] leading-tight" style={{ color: "var(--oxido)" }}>
            sin stock
          </div>
        )
      )}
      {avisoFuente}
      {error && hayCambio && (
        <div className="mt-0.5 text-right text-[10.5px] leading-tight" style={{ color: "var(--oxido)" }}>
          {error}
        </div>
      )}
    </div>
  );
}

