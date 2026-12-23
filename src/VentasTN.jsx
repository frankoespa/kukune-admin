import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlugZap, X } from "lucide-react";
import { aNumero, pctSinMiles as pctCorto } from "./numeros";
import { pesos } from "./Catalogo";
import { leerPagosMP } from "./clienteML";
import { leerVentasTN } from "./clienteTN";
import { destinoDeOrden, gananciasDeVentasTN, idDePagoMP } from "./gananciasTN";
import { conTasaAnterior, sinTasaAnterior } from "./historialTasas";
import { BarraPeriodo, BOTON, Cifra, CifraTotal, colorGanancia, diaAR, Encabezado, fechaCorta, fechaLarga, FotoChica, rangoDe } from "./piezasVentas";
import { ALTO_TABLA, anchoDeColumnas } from "./tabla";

/* ============================================================
   Ventas de Tiendanube y lo que dejaron. En la tienda es SOLO LECTURA. Lo único
   que guarda, y solo cuando Franco lo elige, es a qué forma de pago de la app
   corresponde cada combinación (`ajustes.tiendaNube.formasDeOrden`) y qué tasa
   tenía antes (`tasasAnteriores`): la orden no trae la comisión que se cobró.

   Las cuentas están en `gananciasDeVentasTN` (gananciasTN.js). `perfumes` son
   TODOS los vendibles: frascos, decants y cajas.
   ============================================================ */

// fecha · foto · producto · forma de pago · cant · ingreso · comisión · retención · envío · costo · ganancia · margen
const COLUMNAS = "116px 52px minmax(190px,1fr) 172px 52px 100px 104px 88px 88px 104px 104px 72px";
// fecha · producto · forma de pago · cant · ingreso · comisión · retención · envío · te queda
const COLUMNAS_SUELTAS = "116px minmax(240px,1fr) 172px 52px 100px 104px 88px 88px 104px";
const PAGOS_POR_PEDIDO = 100;

const s = (n) => (n === 1 ? "" : "s");

export default function VentasTN({ perfumes, cuenta, ajustesTN, onAjustes, onReconectar }) {
  const [datos, setDatos] = useState(null); // { ordenes, truncado, pagosMP }
  const [trayendo, setTrayendo] = useState(false);
  const [error, setError] = useState("");
  const [soloIncompletas, setSoloIncompletas] = useState(false);
  const conectado = !!cuenta?.conectado;
  const pedido = useRef(0); // descarta la respuesta de un período que ya no se mira
  const rango = useRef(null);

  const traer = useCallback(async (periodo) => {
    const mio = ++pedido.current;
    rango.current = periodo;
    setTrayendo(true);
    setError("");
    try {
      const { ordenes, truncado } = await leerVentasTN(periodo.desde, periodo.hasta);
      /* Lo que Mercado Pago descontó de verdad. Usa la conexión de ML: si no
         está o no contesta, esas ventas quedan con la comisión calculada. */
      const ids = [...new Set(ordenes.filter((o) => destinoDeOrden(o) === "cuenta").map(idDePagoMP).filter(Boolean))];
      const pagosMP = {};
      try {
        for (let i = 0; i < ids.length; i += PAGOS_POR_PEDIDO)
          Object.assign(pagosMP, await leerPagosMP(ids.slice(i, i + PAGOS_POR_PEDIDO)));
      } catch {
        /* calculadas */
      }
      if (mio === pedido.current) setDatos({ ordenes, truncado, pagosMP });
    } catch (e) {
      if (mio !== pedido.current) return;
      // Sin datos viejos en pantalla: serían los de otro período.
      setDatos(null);
      setError(e.message);
    } finally {
      if (mio === pedido.current) setTrayendo(false);
    }
  }, []);

  // Al entrar y al volver a conectar (llega una `cuenta` nueva). Después, a mano.
  useEffect(() => {
    if (conectado) traer(rango.current ?? rangoDe("mes"));
  }, [cuenta, conectado, traer]);

  const r = useMemo(
    () => (datos ? gananciasDeVentasTN(datos.ordenes, perfumes, ajustesTN, datos.pagosMP) : null),
    [datos, perfumes, ajustesTN]
  );

  const asignarForma = (clave, formaId) =>
    onAjustes((a) => {
      const { [clave]: _, ...resto } = a.tiendaNube?.formasDeOrden ?? {};
      return { tiendaNube: { ...a.tiendaNube, formasDeOrden: formaId ? { ...resto, [clave]: formaId } : resto } };
    });

  // `cambio(forma, tn)` -> la forma con otra historia de tasas. La de hoy no se toca.
  const cambiarForma = (id, cambio) =>
    onAjustes((a) => ({
      tiendaNube: { ...a.tiendaNube, formas: a.tiendaNube.formas.map((f) => (f.id === id ? cambio(f, a.tiendaNube) : f)) },
    }));

  if (!conectado)
    return (
      <p className="py-12 text-center text-[13px]" style={{ color: "var(--humo-claro)" }}>
        Conectá Tiendanube (arriba) para ver las ventas.
      </p>
    );

  const incompletas = r?.totales.incompletas ?? 0;
  const filas = r ? (soloIncompletas ? r.vinculadas.filter((f) => f.incompleta) : r.vinculadas) : [];

  return (
    <div>
      <BarraPeriodo onTraer={traer} trayendo={trayendo}>
        {/* No desaparece con el filtro puesto, aunque llegue a cero. */}
        {(incompletas > 0 || soloIncompletas) && (
          <button
            onClick={() => setSoloIncompletas((v) => !v)}
            aria-pressed={soloIncompletas}
            className={BOTON}
            style={{
              borderColor: soloIncompletas ? "var(--oxido)" : "var(--linea)",
              color: soloIncompletas ? "var(--oxido)" : "var(--humo)",
              background: soloIncompletas ? "#FDF6F4" : "transparent",
            }}
          >
            {soloIncompletas && incompletas === 0 ? "Ver todos" : `${incompletas} con datos que faltan`}
          </button>
        )}
      </BarraPeriodo>

      {error && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <p className="text-[12.5px]" style={{ color: "var(--oxido)" }}>
            No se pudieron traer las ventas. {error}.
          </p>
          {/permiso/i.test(error) && (
            <button onClick={onReconectar} className={BOTON} style={{ borderColor: "var(--tinta)", color: "var(--tinta)" }}>
              <PlugZap size={14} /> Volver a conectar
            </button>
          )}
        </div>
      )}

      {!r ? (
        !error && (
          <p className="py-12 text-center text-[13px]" style={{ color: "var(--humo-claro)" }}>
            {trayendo ? "Trayendo ventas de Tiendanube…" : "Elegí un período y tocá Traer."}
          </p>
        )
      ) : (
        <>
          <Totales r={r} truncado={datos.truncado} />
          <FormasDeOrden pagos={r.pagos} formas={ajustesTN.formas ?? []} onAsignar={asignarForma} onForma={cambiarForma} />
          <TablaVinculadas filas={filas} filtrada={soloIncompletas} />
          {!soloIncompletas && <TablaSueltas filas={r.sinVincular} />}
        </>
      )}
    </div>
  );
}

function Totales({ r, truncado }) {
  const t = r.totales;
  const x = r.excluidas;
  const calculadas = t.ventas - t.reales - t.sinForma;
  const afuera = [
    x.canceladas && `${x.canceladas} cancelada${s(x.canceladas)}`,
    x.devueltas && `${x.devueltas} devuelta${s(x.devueltas)}`,
    x.sinPagar && `${x.sinPagar} sin pagar o con el pago anulado`,
    x.meli && `${x.meli} de Mercado Libre (ya están en esa pestaña)`,
  ].filter(Boolean);
  const notas = [
    truncado && `Se muestran solo las ${t.ventas} más recientes: achicá el período para ver todas.`,
    calculadas > 0 &&
      `${calculadas} venta${s(calculadas)} con la comisión calculada con la tasa que tenía tu forma de pago el día de la venta: Tiendanube no informa lo que se cobró.`,
    t.reales > 0 && `${t.reales} con la comisión y la retención reales que descontó Mercado Pago.`,
    t.sinForma > 0 && `${t.sinForma} sin forma de pago asignada: no entra${t.sinForma === 1 ? "" : "n"} en la ganancia hasta que la elijas acá abajo.`,
    t.sinCosto > 0 && `${t.sinCosto} producto${s(t.sinCosto)} sin costo: no entra${t.sinCosto === 1 ? "" : "n"} en la ganancia.`,
    t.sinEnvio > 0 && `${t.sinEnvio} sin el costo del envío (?): se cuentan sin él, así que dejaron menos de lo que se ve.`,
    t.sinVincular > 0 && `${t.sinVincular} producto${s(t.sinVincular)} sin vincular: suma${t.sinVincular === 1 ? "" : "n"} al ingreso, no a la ganancia.`,
    t.costoAproximado > 0 &&
      `${t.costoAproximado} con costo aproximado (~): se vendieron antes del historial de costos, o son decants o cajas (el frasquito y la caja van al valor de hoy).`,
    afuera.length > 0 && `No se cuentan: ${afuera.join(", ")}.`,
  ].filter(Boolean);

  return (
    <div className="mb-5 rounded-[4px] border" style={{ borderColor: "var(--zona-tn-honda)", background: "var(--zona-tn)" }}>
      <div className="flex flex-wrap">
        <CifraTotal rotulo="Ventas" valor={t.ventas} />
        <CifraTotal rotulo="Unidades" valor={t.unidades} />
        <CifraTotal rotulo="Ingreso" valor={pesos(t.ingreso)} titulo="Lo cobrado, con cupones y descuentos, sin el envío que pagó el cliente" />
        <CifraTotal rotulo="Comisión" valor={pesos(t.comision)} titulo="Con IVA, percepción y el costo de Tiendanube" />
        <CifraTotal rotulo="Retención" valor={pesos(t.retencion)} />
        <CifraTotal rotulo="Envío a tu cargo" valor={pesos(t.envio)} />
        <CifraTotal rotulo="Costo" valor={pesos(t.costo)} titulo="El de los productos que entran en la ganancia, al momento de cada venta" />
        <CifraTotal rotulo="Ganancia" valor={t.conGanancia ? pesos(t.ganancia) : "—"} color={colorGanancia(t.conGanancia ? t.ganancia : null)} />
        <CifraTotal rotulo="Margen" valor={t.margen == null ? "—" : pctCorto(t.margen, 1)} />
      </div>
      {notas.length > 0 && (
        <ul className="border-t px-3 py-2 text-[11.5px]" style={{ borderColor: "var(--zona-tn-honda)", color: "var(--humo)" }}>
          {notas.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* A qué forma de pago de la app corresponde cada manera de pagar. No se adivina:
   una mal elegida da una ganancia que parece buena y no lo es. */
function FormasDeOrden({ pagos, formas, onAsignar, onForma }) {
  if (!pagos.length) return null;
  return (
    <div className="mb-6 rounded-[4px] border px-3 py-3" style={{ borderColor: "var(--linea)", background: "var(--papel)" }}>
      <h3 className="k-rotulo mb-1">Cómo te pagaron</h3>
      <p className="mb-3 text-[12px]" style={{ color: "var(--humo)" }}>
        Elegí a cuál de tus formas de pago corresponde cada una: de ahí sale la comisión. Queda guardado para las próximas
        ventas. Si falta alguna, agregala en Precios, en los ajustes de Tiendanube. Cada venta usa la tasa que había ese día:
        los cambios que hagas desde ahora se anotan solos, y los de antes se cargan con "Antes era otra".
      </p>
      <ul className="grid gap-2">
        {pagos.map((p) => {
          const todasReales = p.reales === p.ventas;
          const falta = !p.formaId && !todasReales;
          return (
            <li key={p.clave} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
              <span className="w-[300px] max-w-full" style={{ color: "var(--tinta)" }}>
                {p.nombre}{" "}
                <span style={{ color: "var(--humo)" }}>
                  ({p.ventas} venta{s(p.ventas)})
                </span>
              </span>
              <select
                value={p.formaId ?? ""}
                onChange={(e) => onAsignar(p.clave, e.target.value)}
                aria-label={`Forma de pago de ${p.nombre}`}
                className="w-[300px] max-w-full rounded-[3px] border px-2 py-1 text-[12.5px]"
                style={{ background: "var(--papel)", borderColor: falta ? "var(--oxido)" : "var(--linea)", color: "var(--tinta)" }}
              >
                <option value="">Sin asignar</option>
                {formas.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nombre}
                  </option>
                ))}
              </select>
              {p.reales > 0 ? (
                <span style={{ color: "var(--humo)" }}>
                  {todasReales ? "Se usa el cobro real de Mercado Pago" : `${p.reales} con el cobro real de Mercado Pago`}
                </span>
              ) : (
                falta && <span style={{ color: "var(--oxido)" }}>falta elegir</span>
              )}
              {p.formaId && !todasReales && <TasasDeForma forma={formas.find((f) => f.id === p.formaId)} onForma={onForma} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* La tasa de hoy y las anteriores de una forma de pago. */
function TasasDeForma({ forma, onForma }) {
  const [abierto, setAbierto] = useState(false);
  const [dia, setDia] = useState("");
  const [tasa, setTasa] = useState("");
  const [aviso, setAviso] = useState("");
  const hoy = diaAR(new Date());
  // Guardar siempre se puede tocar: si falta algo lo dice, en vez de quedar apagado.
  const guardar = () => {
    const valor = aNumero(tasa);
    const falta = !dia
      ? "Falta la fecha: no se guardó."
      : dia > hoy
      ? "La fecha no puede ser futura: no se guardó."
      : valor == null || valor < 0 || valor >= 100
      ? "Falta la comisión que cobraba: no se guardó."
      : "";
    setAviso(falta);
    if (falta) return;
    onForma(forma.id, (f, tn) => conTasaAnterior(f, tn, dia, valor / 100));
    setAbierto(false);
    setDia("");
    setTasa("");
  };
  const campo = "k-num rounded-[3px] border px-2 py-1 text-[12.5px]";
  const estiloCampo = { background: "var(--papel)", borderColor: "var(--linea)", color: "var(--tinta)" };
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1" style={{ color: "var(--humo)" }}>
      {(forma.tasasAnteriores ?? []).map((e) => (
        <span key={e.hasta} className="flex items-center gap-1 whitespace-nowrap">
          hasta el {diaAR(new Date(e.hasta)).split("-").reverse().join("/")}: <span className="k-num">{pctCorto(e.comision, 2)}</span>
          <button
            type="button"
            onClick={() => onForma(forma.id, (f) => sinTasaAnterior(f, e.hasta))}
            title="Quitar esta tasa anterior"
            aria-label={`Quitar la tasa anterior de ${forma.nombre}`}
            className="p-0.5"
          >
            <X size={11} />
          </button>
        </span>
      ))}
      <span className="whitespace-nowrap">
        hoy: <span className="k-num">{pctCorto(forma.comision, 2)}</span>
      </span>
      {abierto ? (
        <form
          className="flex flex-wrap items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            guardar();
          }}
        >
          <label className="flex items-center gap-1.5">
            Hasta el
            <input type="date" value={dia} max={hoy} onChange={(e) => setDia(e.target.value)} className={campo} style={estiloCampo} />
          </label>
          <label className="flex items-center gap-1.5">
            cobraba
            <input
              inputMode="decimal"
              value={tasa}
              onChange={(e) => setTasa(e.target.value)}
              className={`${campo} w-[70px] text-right`}
              style={estiloCampo}
            />
            % sin IVA
          </label>
          <button type="submit" className={BOTON} style={{ borderColor: "var(--tinta)", color: "var(--tinta)" }}>
            Guardar
          </button>
          <button type="button" onClick={() => (setAbierto(false), setAviso(""))} className={BOTON} style={{ borderColor: "var(--linea)", color: "var(--humo)" }}>
            Cancelar
          </button>
          {aviso && (
            <span role="alert" style={{ color: "var(--oxido)" }}>
              {aviso}
            </span>
          )}
        </form>
      ) : (
        <button type="button" onClick={() => setAbierto(true)} className="underline underline-offset-2">
          Antes era otra
        </button>
      )}
    </span>
  );
}

const Fecha = ({ f }) => (
  <span className="px-2 leading-tight" title={`Orden #${f.numero ?? f.ordenId}`}>
    <span className="k-num block whitespace-nowrap text-[12px]" style={{ color: "var(--humo)" }}>
      {fechaCorta(f.fecha)}
    </span>
    <span className="block text-[10.5px]" style={{ color: f.reintegroParcial ? "var(--oxido)" : "var(--humo)" }}>
      {f.reintegroParcial ? "reintegro parcial" : `#${f.numero ?? f.ordenId}${f.enCarrito ? " · carrito" : ""}`}
    </span>
  </span>
);

const Pago = ({ f }) => (
  <span
    className="px-2 text-[12px] leading-tight"
    style={{ color: f.comisionDesconocida ? "var(--oxido)" : "var(--humo)" }}
    title={`Pagó con: ${f.pagoNombre}`}
  >
    {f.formaNombre ?? f.pagoNombre}
  </span>
);

/* Comisión, retención y envío: iguales en las dos tablas. */
function Descuentos({ f }) {
  const sinForma = "Elegí arriba a qué forma de pago corresponde para calcularla";
  return (
    <>
      <div className="px-2 text-right leading-tight" title={f.comisionDesconocida ? sinForma : `Sobre los ${pesos(f.cobradoOrden)} que pagó el cliente, envío incluido${f.enCarrito ? " (esta es la parte de este producto)" : ""}`}>
        <span className="k-num block text-[13px]" style={{ color: f.comisionDesconocida ? "var(--oxido)" : "var(--humo)" }}>
          {f.comisionDesconocida ? "?" : pesos(f.comision)}
        </span>
        {!f.comisionDesconocida && (
          <span className="block text-[10.5px]" style={{ color: "var(--humo)" }}>
            {f.comisionReal ? "real" : `calc. al ${pctCorto(f.comisionTasa, 2)}`}
          </span>
        )}
      </div>
      <Cifra color={f.comisionDesconocida ? "var(--oxido)" : undefined} titulo={f.comisionDesconocida ? sinForma : undefined}>
        {f.comisionDesconocida ? "?" : pesos(f.retencion)}
      </Cifra>
      <div
        className="px-2 text-right leading-tight"
        title={
          f.envioDesconocido
            ? "Tiendanube no trajo el costo de este envío: la cuenta va sin él"
            : f.envioCliente > 0
            ? `El cliente pagó ${pesos(f.envioCliente)} de envío`
            : undefined
        }
      >
        <span className="k-num block text-[13px]" style={{ color: f.envioDesconocido ? "var(--oxido)" : "var(--humo)" }}>
          {f.envioDesconocido ? "?" : pesos(f.envio)}
        </span>
        {(f.retiro || f.envioCliente > 0) && (
          <span className="block text-[10.5px]" style={{ color: "var(--humo)" }}>
            {f.envioCliente > 0 ? "pagó cliente" : "retiro"}
          </span>
        )}
      </div>
    </>
  );
}

function TablaVinculadas({ filas, filtrada }) {
  if (!filas.length)
    return (
      <p className="mb-6 py-6 text-center text-[13px]" style={{ color: "var(--humo-claro)" }}>
        {filtrada ? "A ninguna venta le faltan datos." : "Ninguna venta de productos vinculados en este período."}
      </p>
    );
  return (
    <div className="mb-8 overflow-auto pb-2" style={{ maxHeight: ALTO_TABLA }}>
      <div style={{ minWidth: anchoDeColumnas(COLUMNAS) }}>
        <Encabezado
          columnas={COLUMNAS}
          titulos={[
            ["Fecha", "text-left"],
            [""],
            ["Producto", "text-left"],
            ["Forma de pago", "text-left"],
            ["Cant."],
            ["Ingreso"],
            ["Comisión"],
            ["Retención"],
            ["Envío"],
            ["Costo"],
            ["Ganancia"],
            ["Margen"],
          ]}
        />
        <ul className="grid gap-1.5">
          {filas.map((f) => (
            <li
              key={f.clave}
              className="grid items-center overflow-hidden rounded-[4px] border py-1.5"
              style={{ gridTemplateColumns: COLUMNAS, borderColor: "var(--linea)", background: "var(--zona-tn)" }}
            >
              <Fecha f={f} />
              <FotoChica foto={f.foto} nombre={f.nombre} />
              <span className="truncate px-2 text-[13px]" style={{ color: "var(--tinta)" }} title={`${f.nombre} · en la tienda: ${f.titulo}`}>
                {f.nombre}
              </span>
              <Pago f={f} />
              <Cifra color="var(--tinta)">{f.cantidad}</Cifra>
              <Cifra color="var(--tinta)">{pesos(f.ingreso)}</Cifra>
              <Descuentos f={f} />
              <Cifra
                color={f.costo == null ? "var(--oxido)" : f.costoAproximado ? "var(--humo)" : "var(--tinta)"}
                titulo={
                  f.costo == null
                    ? "Sin costo en el catálogo cuando se vendió: cargalo para ver la ganancia"
                    : f.costoAproximado
                    ? `${pesos(f.costoUnitario)} por unidad, aproximado: ${
                        f.esCompuesto
                          ? "el perfume va al costo de ese día; el frasquito y la caja, al de hoy"
                          : "es el costo que había antes de empezar el historial"
                      }`
                    : `${pesos(f.costoUnitario)} por unidad: el costo vigente el ${fechaLarga(f.fecha)}`
                }
              >
                {f.costo == null ? "?" : `${f.costoAproximado ? "~" : ""}${pesos(f.costo)}`}
              </Cifra>
              <Cifra
                color={colorGanancia(f.ganancia)}
                fuerte
                titulo={
                  f.ganancia == null
                    ? `Falta ${[f.costo == null && "el costo", f.comisionDesconocida && "la forma de pago"].filter(Boolean).join(" y ")}`
                    : `${pesos(f.ingreso)} − comisión ${pesos(f.comision)} − retención ${pesos(f.retencion)} − envío ${
                        f.envioDesconocido ? "?" : pesos(f.envio)
                      } − costo ${pesos(f.costo)}`
                }
              >
                {f.ganancia == null ? "?" : pesos(f.ganancia)}
              </Cifra>
              <Cifra>{f.margen == null ? "—" : pctCorto(f.margen, 1)}</Cifra>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function TablaSueltas({ filas }) {
  if (!filas.length) return null;
  return (
    <div className="mb-6">
      <h3 className="k-rotulo mb-1">Ventas de productos sin vincular</h3>
      <p className="mb-3 text-[12px]" style={{ color: "var(--humo)" }}>
        Sin vínculo no hay costo, así que no hay ganancia. Vinculá el producto en Precios, columna En Tiendanube.
      </p>
      <div className="overflow-x-auto pb-2">
        <div style={{ minWidth: anchoDeColumnas(COLUMNAS_SUELTAS) }}>
          <Encabezado
            columnas={COLUMNAS_SUELTAS}
            titulos={[
              ["Fecha", "text-left"],
              ["Producto", "text-left"],
              ["Forma de pago", "text-left"],
              ["Cant."],
              ["Ingreso"],
              ["Comisión"],
              ["Retención"],
              ["Envío"],
              ["Te queda"],
            ]}
          />
          <ul className="grid gap-1.5">
            {filas.map((f) => (
              <li
                key={f.clave}
                className="grid items-center overflow-hidden rounded-[4px] border py-1.5"
                style={{ gridTemplateColumns: COLUMNAS_SUELTAS, borderColor: "var(--linea)", background: "var(--papel)" }}
              >
                <Fecha f={f} />
                <span className="truncate px-2 text-[13px]" style={{ color: "var(--tinta)" }} title={f.titulo}>
                  {f.titulo}
                </span>
                <Pago f={f} />
                <Cifra color="var(--tinta)">{f.cantidad}</Cifra>
                <Cifra color="var(--tinta)">{pesos(f.ingreso)}</Cifra>
                <Descuentos f={f} />
                {/* No es ganancia (falta el costo): va en tinta. */}
                <Cifra color="var(--tinta)" titulo="Antes de restar el costo del producto">
                  {f.neto == null ? "?" : pesos(f.neto)}
                </Cifra>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
