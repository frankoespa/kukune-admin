import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { pesos, useStockDeCanales } from "./Catalogo";
import { estadoML, leerVentasML } from "./clienteML";
import { estadoTN } from "./clienteTN";
import { cajasComoVendibles } from "./cuentasCaja";
import { decantsComoVendibles } from "./cuentasDecant";
import { acumulado, diasDeStock, DIAS_DE_RITMO, entre, MESES, periodoDe, porMes, porProducto, totales, unirVentas } from "./cuentasResumen";
import { diaAR, diasEntre, primeroDelMes, sumarDias, ultimoDelMes } from "./fechasAR";
import { gananciasDeVentas } from "./gananciasML";
import { gananciasDeVentasTN } from "./gananciasTN";
import { CANALES, ColumnasPorMes, LeyendaCanales, LineaAcumulada } from "./graficos";
import { pctSinMiles } from "./numeros";
import { BOTON, colorGanancia, FotoChica } from "./piezasVentas";
import { leerVentasTNConCobros } from "./ventasConCobros";

/* ============================================================
   El tablero: qué dejó el negocio en el período, los dos canales juntos.
   SOLO LECTURA, no escribe en ningún lado. Las cuentas son las de las secciones
   Ventas de cada canal; acá se juntan (cuentasResumen.js) y se dibujan.

   Se traen los últimos meses de una vez y cambiar de período no pide nada. Lo
   leído se recuerda mientras la app esté abierta: volver a la pestaña no espera.
   ============================================================ */

const PERIODOS = [
  ["mes", "Este mes"],
  ["mesPasado", "Mes pasado"],
  ["30", "Últimos 30 días"],
];
const VIGENCIA = 10 * 60 * 1000;
const PRODUCTOS_A_LA_VISTA = 8;
const REPONER_YA = 7;
const REPONER_PRONTO = 15;

let recordado = null; // { ml, tn, hoy, cuando }

const s = (n) => (n === 1 ? "" : "s");
const pct = (n) => (n == null ? "—" : pctSinMiles(n, 1));
const mesLargo = (dia, corto) => {
  const texto = new Intl.DateTimeFormat("es-AR", { month: corto ? "short" : "long", timeZone: "UTC" }).format(new Date(`${dia}T00:00:00Z`));
  return texto.charAt(0).toUpperCase() + texto.slice(1).replace(".", "");
};
const diaCorto = (dia) => dia.slice(5).split("-").reverse().join("/");

/* Un canal: si no está conectado o falla, el tablero sigue con el otro y lo dice. */
async function leerCanal(estado, leer) {
  try {
    const cuenta = await estado();
    if (!cuenta?.conectado) return { error: "no está conectado" };
    return { datos: await leer() };
  } catch (e) {
    return { error: e.message };
  }
}

export default function PestanaResumen({ perfumes, ajustes }) {
  const [leido, setLeido] = useState(recordado);
  const [trayendo, setTrayendo] = useState(false);
  const [periodo, setPeriodo] = useState("mes");
  const pedido = useRef(0);

  const traer = useCallback(async () => {
    const mio = ++pedido.current;
    setTrayendo(true);
    const hoy = diaAR(new Date());
    const desde = primeroDelMes(hoy, 1 - MESES);
    const [ml, tn] = await Promise.all([
      leerCanal(estadoML, () => leerVentasML(desde, hoy)),
      leerCanal(estadoTN, () => leerVentasTNConCobros(desde, hoy)),
    ]);
    if (mio !== pedido.current) return;
    recordado = { ml, tn, hoy, cuando: Date.now() };
    setLeido(recordado);
    setTrayendo(false);
  }, []);

  useEffect(() => {
    if (!recordado || Date.now() - recordado.cuando > VIGENCIA || recordado.hoy !== diaAR(new Date())) traer();
  }, [traer]);

  const filas = useMemo(() => {
    if (!leido) return null;
    const { ml, tn } = leido;
    const vendibles = [...perfumes, ...decantsComoVendibles(perfumes, ajustes), ...cajasComoVendibles(perfumes, ajustes)];
    return unirVentas(
      ml.datos && gananciasDeVentas(ml.datos.ordenes, ml.datos.envios, perfumes, ml.datos.pagos),
      tn.datos && gananciasDeVentasTN(tn.datos.ordenes, vendibles, ajustes.tiendaNube ?? {}, tn.datos.pagosMP)
    );
  }, [leido, perfumes, ajustes]);

  if (!filas)
    return (
      <main className="mx-auto max-w-[1400px] px-6 py-24 text-center text-[13px]" style={{ color: "var(--humo)" }}>
        Trayendo las ventas de los últimos {MESES} meses…
      </main>
    );

  const sinLeer = [
    leido.ml.error && ["Mercado Libre", leido.ml.error],
    leido.tn.error && ["Tiendanube", leido.tn.error],
  ].filter(Boolean);
  const cortado = [leido.ml.datos?.truncado && "Mercado Libre", leido.tn.datos?.truncado && "Tiendanube"].filter(Boolean);

  return (
    <main className="mx-auto max-w-[1400px] px-6 py-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h1 className="mr-3 text-[22px] font-semibold" style={{ color: "var(--tinta)" }}>
          Resumen
        </h1>
        {PERIODOS.map(([id, texto]) => (
          <button
            key={id}
            onClick={() => setPeriodo(id)}
            aria-pressed={periodo === id}
            className={BOTON}
            style={
              periodo === id
                ? { background: "var(--tinta)", borderColor: "var(--tinta)", color: "#fff" }
                : { borderColor: "var(--linea)", color: "var(--humo)" }
            }
          >
            {texto}
          </button>
        ))}
        <button onClick={traer} disabled={trayendo} className={`${BOTON} ml-auto`} style={{ borderColor: "var(--linea)", color: "var(--humo)" }}>
          <RefreshCw size={14} className={trayendo ? "animate-spin" : ""} />
          {trayendo ? "Trayendo…" : `Leído ${new Date(leido.cuando).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}`}
        </button>
      </div>

      {sinLeer.map(([canal, error]) => (
        <p key={canal} role="alert" className="mb-3 rounded-[4px] border px-3 py-2 text-[12.5px]" style={{ borderColor: "var(--oxido)", color: "var(--oxido)", background: "#FDF6F4" }}>
          <strong>Falta {canal}</strong>: {error}. Los números de abajo no lo incluyen.
        </p>
      ))}
      {cortado.length > 0 && (
        <p role="alert" className="mb-3 text-[12.5px]" style={{ color: "var(--oxido)" }}>
          {cortado.join(" y ")} tiene más ventas de las que se pueden traer juntas: los meses más viejos están incompletos.
        </p>
      )}

      {sinLeer.length < 2 && (
        <div className="transition-opacity" style={{ opacity: trayendo ? 0.55 : 1 }}>
          <Tablero filas={filas} id={periodo} hoy={leido.hoy} perfumes={perfumes} canales={{ ml: !leido.ml.error, tn: !leido.tn.error }} />
        </div>
      )}
    </main>
  );
}

function Tablero({ filas, id, hoy, perfumes, canales }) {
  const r = useMemo(() => {
    const p = periodoDe(id, hoy);
    const delPeriodo = entre(filas, p.desde, p.hasta);
    /* La línea de antes se dibuja entera, para ver cómo siguió ese mes. La
       comparación en números es contra los mismos días (`antesHasta`). */
    const finAntes = id === "30" ? p.antesHasta : ultimoDelMes(p.antesDesde);
    return {
      p,
      finAntes,
      delPeriodo,
      ahora: totales(delPeriodo),
      antes: totales(entre(filas, p.antesDesde, p.antesHasta)),
      serie: acumulado(delPeriodo, p.desde, p.hasta),
      serieAntes: acumulado(entre(filas, p.antesDesde, finAntes), p.antesDesde, finAntes),
      porCanal: CANALES.map((c) => ({ ...c, leido: canales[c.id], ...totales(delPeriodo.filter((f) => f.canal === c.id)) })),
    };
  }, [filas, id, hoy, canales.ml, canales.tn]);
  const { p, ahora, antes } = r;

  const nombre = id === "30" ? "Últimos 30 días" : mesLargo(p.desde);
  const nombreAntes = id === "30" ? "Los 30 anteriores" : mesLargo(p.antesDesde);
  const parcial = id === "mes" && p.antesHasta !== r.finAntes;
  const contra = id === "30" ? "los 30 días anteriores" : parcial ? `del 1 al ${Number(p.antesHasta.slice(8))} de ${nombreAntes.toLowerCase()}` : nombreAntes.toLowerCase();

  return (
    <div className="grid grid-cols-1 gap-4">
      <section className="grid grid-cols-1 items-center gap-x-10 gap-y-6 rounded-[6px] px-6 py-6 lg:grid-cols-[minmax(270px,1fr)_2.2fr]" style={{ background: "var(--tinta)" }}>
        <div>
          <h2 className="text-[14px]" style={{ color: "#d5d8d0" }}>
            {ahora.ganancia < 0 ? "Perdiste" : "Te quedó"} {id === "30" ? "en los últimos 30 días" : `en ${nombre.toLowerCase()}`}
          </h2>
          <p
            className="k-num my-1 whitespace-nowrap font-semibold leading-none"
            style={{ fontSize: "clamp(40px, 4.4vw, 58px)", letterSpacing: "-0.05em", color: ahora.ganancia < 0 ? "#f08a78" : "var(--verde-vivo)" }}
          >
            {pesos(ahora.ganancia)}
          </p>
          <div className="mt-3 text-[13px]" style={{ color: "#fff" }}>
            <Variacion ahora={ahora.ganancia} antes={antes.ganancia} oscuro />
          </div>
          <p className="mt-1 text-[12px]" style={{ color: "#a9aea3" }}>
            contra {contra}: {pesos(antes.ganancia)}
          </p>
        </div>
        <LineaAcumulada
          serie={r.serie}
          antes={r.serieAntes}
          dias={Math.max(diasEntre(p.desde, p.fin), r.serieAntes.length)}
          rotulo={nombre}
          rotuloAntes={nombreAntes}
          nombreDia={(i, corto) => (id === "30" ? diaCorto(sumarDias(p.desde, i)) : corto ? String(i + 1) : `Día ${i + 1}`)}
        />
      </section>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Ficha rotulo="Ingreso" valor={pesos(ahora.ingreso)} ahora={ahora.ingreso} antes={antes.ingreso} previo={pesos(antes.ingreso)} />
        <Ficha
          rotulo="Ventas"
          valor={ahora.ventas}
          nota={ahora.unidades !== ahora.ventas ? `${ahora.unidades} unidades` : null}
          ahora={ahora.ventas}
          antes={antes.ventas}
          previo={antes.ventas}
          enteros
        />
        <Ficha rotulo="Margen sobre el costo" valor={pct(ahora.margen)} ahora={ahora.margen} antes={antes.margen} previo={pct(antes.margen)} puntos />
        <Ficha rotulo="Ingreso por venta" valor={ahora.porVenta === null ? "—" : pesos(ahora.porVenta)} ahora={ahora.porVenta} antes={antes.porVenta} previo={antes.porVenta === null ? "—" : pesos(antes.porVenta)} />
      </section>

      {ahora.ventas === 0 ? (
        <Tarjeta>
          <p className="py-8 text-center text-[13px]" style={{ color: "var(--humo)" }}>
            Todavía no hay ventas en este período.
          </p>
        </Tarjeta>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.35fr_1fr]">
            <ADonde t={ahora} />
            <PorCanal canales={r.porCanal} total={ahora.ganancia} />
          </div>
        </>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {ahora.ventas > 0 && <Ranking filas={r.delPeriodo} />}
        <Reponer filas={filas} perfumes={perfumes} hoy={hoy} />
      </div>

      <MesAMes filas={filas} hoy={hoy} />

      <Notas t={ahora} />
    </div>
  );
}

const Tarjeta = ({ titulo, extra, bajada, children }) => (
  <section className="min-w-0 rounded-[6px] border px-5 py-4" style={{ background: "var(--papel)", borderColor: "var(--linea)" }}>
    {titulo && (
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold" style={{ color: "var(--tinta)" }}>
          {titulo}
        </h2>
        {extra}
      </div>
    )}
    {bajada && (
      <p className="-mt-1.5 mb-3 text-[12px]" style={{ color: "var(--humo)" }}>
        {bajada}
      </p>
    )}
    {children}
  </section>
);

/* Cuánto cambió. En % si hay contra qué; si antes fue cero o pérdida, un
   porcentaje no significa nada y va la diferencia. */
function Variacion({ ahora, antes, oscuro, puntos, enteros }) {
  if (ahora == null || antes == null) return <span style={{ color: oscuro ? "#a9aea3" : "var(--humo)" }}>Sin comparación</span>;
  const d = ahora - antes;
  const igual = Math.abs(d) < (puntos ? 0.0005 : 0.5);
  const color = igual ? (oscuro ? "#a9aea3" : "var(--humo)") : d > 0 ? (oscuro ? "var(--verde-vivo)" : "var(--verde)") : oscuro ? "#f08a78" : "var(--oxido)";
  const abs = Math.abs(d);
  const texto = igual
    ? "Igual"
    : puntos
    ? `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 1 }).format(abs * 100)} puntos ${d > 0 ? "más" : "menos"}`
    : antes > 0 && ahora >= 0
    ? `${pctSinMiles(abs / antes)} ${d > 0 ? "más" : "menos"}`
    : `${enteros ? abs : pesos(abs)} ${d > 0 ? "más" : "menos"}`;
  return (
    <span className="whitespace-nowrap font-semibold" style={{ color }}>
      {!igual && <span aria-hidden="true">{d > 0 ? "▲ " : "▼ "}</span>}
      {texto}
    </span>
  );
}

const Ficha = ({ rotulo, valor, nota, previo, ...cambio }) => (
  <div className="min-w-0 rounded-[6px] border px-4 py-4 sm:px-5" style={{ background: "var(--papel)", borderColor: "var(--linea)" }}>
    <h2 className="text-[12.5px]" style={{ color: "var(--humo)" }}>
      {rotulo}
    </h2>
    <p className="k-num mt-1 whitespace-nowrap text-[21px] font-semibold leading-tight sm:text-[26px]" style={{ color: "var(--tinta)", letterSpacing: "-0.04em" }}>
      {valor}
      {nota && (
        <span className="ml-2 text-[12px] font-normal" style={{ color: "var(--humo)", letterSpacing: 0 }}>
          {nota}
        </span>
      )}
    </p>
    <p className="mt-1.5 flex flex-wrap gap-x-2 text-[12px]" style={{ color: "var(--humo)" }}>
      <Variacion {...cambio} />
      <span>antes {previo}</span>
    </p>
  </div>
);

/* La cascada: arranca en lo cobrado y cada descuento empieza donde terminó el
   anterior. Con pérdida, lo que falta sigue más allá del ingreso. */
function ADonde({ t }) {
  const a = t.adonde;
  const base = Math.max(a.ingreso, a.ingreso - a.ganancia, 1);
  let desde = a.ingreso;
  const descuentos = [
    ["Costo de los perfumes", a.costo],
    ["Comisiones", a.comision],
    ["Impuestos y retenciones", a.impuestos],
    ["Envíos a tu cargo", a.envio],
  ].map(([texto, valor]) => {
    desde -= valor;
    return { texto, valor, inicio: desde, color: "#b9beb2" };
  });
  const piso = Math.min(0, a.ganancia);
  const renglones = [
    { texto: "Ingreso", valor: a.ingreso, inicio: 0, color: "var(--tinta)", fuerte: true },
    ...descuentos,
    { texto: a.ganancia < 0 ? "Perdiste" : "Te quedó", valor: a.ganancia, inicio: piso, color: a.ganancia < 0 ? "var(--oxido)" : "var(--verde)", fuerte: true },
  ];
  return (
    <Tarjeta titulo="A dónde fue la plata" bajada="De cada $ 100 que entraron, cuánto se llevó cada cosa.">
      <ul className="grid gap-[14px]">
        {renglones.map((f) => (
          <li key={f.texto} className="grid grid-cols-[1fr_auto_64px] items-center gap-3 sm:grid-cols-[minmax(110px,170px)_1fr_104px_64px] text-[13px]" style={{ color: "var(--tinta)" }}>
            <span className={f.fuerte ? "font-semibold" : ""}>{f.texto}</span>
            <span className="relative hidden h-[22px] sm:block" aria-hidden="true">
              <span
                className="absolute inset-y-0 rounded-[3px]"
                style={{ left: `${((f.inicio - piso) / base) * 100}%`, width: `${(Math.abs(f.valor) / base) * 100}%`, minWidth: f.valor ? 2 : 0, background: f.color }}
              />
            </span>
            <span className={`k-num text-right ${f.fuerte ? "font-semibold" : ""}`} style={{ color: f.texto === "Ingreso" || !f.fuerte ? "var(--tinta)" : f.color }}>
              {pesos(f.valor)}
            </span>
            <span className="k-num text-right" style={{ color: "var(--humo)" }}>
              {a.ingreso > 0 ? `$ ${new Intl.NumberFormat("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format((f.valor / a.ingreso) * 100)}` : "—"}
            </span>
          </li>
        ))}
      </ul>
      {t.ingresoSinGanancia > 0 && (
        <p className="mt-3 text-[12px]" style={{ color: "var(--humo)" }}>
          No incluye {pesos(t.ingresoSinGanancia)} de ventas a las que les falta un dato para saber la ganancia.
        </p>
      )}
    </Tarjeta>
  );
}

function PorCanal({ canales, total }) {
  // La barra reparte la ganancia: con un canal en pérdida o sin leer no hay un todo que partir.
  const repartible = total > 0 && canales.every((c) => c.leido) && canales.every((c) => c.ganancia >= 0);
  return (
    <Tarjeta titulo="Por canal">
      {repartible && (
        <div className="mb-4 flex h-[28px] gap-[2px]" role="img" aria-label={canales.map((c) => `${c.nombre}: ${pctSinMiles(c.ganancia / total)} de la ganancia`).join(", ")}>
          {canales
            .filter((c) => c.ganancia > 0)
            .map((c) => (
              <span
                key={c.id}
                className="k-num flex items-center rounded-[4px] pl-2 text-[12px] font-semibold"
                style={{ flexGrow: (c.ganancia / total).toFixed(6), flexBasis: 0, background: c.color, color: c.id === "ml" ? "#fff" : "var(--tinta)" }}
              >
                {c.ganancia / total > 0.12 ? pctSinMiles(c.ganancia / total) : ""}
              </span>
            ))}
        </div>
      )}
      <table className="w-full text-[13px]">
        <thead>
          <tr style={{ color: "var(--humo)" }}>
            <th className="pb-2" aria-label="Dato" />
            {canales.map((c) => (
              <th key={c.id} className="pb-2 text-right text-[12px] font-medium">
                <span className="mr-1.5 inline-block h-[10px] w-[10px] rounded-[2px]" style={{ background: c.color }} />
                {c.nombre}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[
            ["Ganancia", (c) => pesos(c.ganancia), (c) => colorGanancia(c.ganancia)],
            ["Ingreso", (c) => pesos(c.ingreso)],
            ["Ventas", (c) => c.ventas],
            ["Margen", (c) => pct(c.margen)],
            ["Te queda por venta", (c) => (c.ventas ? pesos(c.ganancia / c.ventas) : "—")],
          ].map(([texto, valor, color]) => (
            <tr key={texto} className="border-t" style={{ borderColor: "var(--linea)" }}>
              <td className="py-[7px]" style={{ color: "var(--humo)" }}>
                {texto}
              </td>
              {canales.map((c) => (
                <td key={c.id} className={`k-num py-[7px] text-right ${color ? "font-semibold" : ""}`} style={{ color: (c.leido && color?.(c)) || "var(--tinta)" }}>
                  {c.leido ? valor(c) : "?"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Tarjeta>
  );
}

const ORDENES = [
  ["ganancia", "Ganancia"],
  ["unidades", "Unidades"],
  ["margen", "Margen"],
];

function Ranking({ filas }) {
  const [orden, setOrden] = useState("ganancia");
  const [todos, setTodos] = useState(false);
  const lista = useMemo(() => porProducto(filas, orden), [filas, orden]);
  const tope = Math.max(...lista.map((x) => Math.abs(x[orden] ?? 0)), 0) || 1;
  const texto = (x) => (x[orden] === null ? "—" : orden === "ganancia" ? pesos(x.ganancia) : orden === "margen" ? pct(x.margen) : `${x.unidades} u.`);
  return (
    <Tarjeta
      titulo="Qué te dejó más"
      extra={
        <div className="flex gap-1" role="group" aria-label="Ordenar por">
          {ORDENES.map(([id, rotulo]) => (
            <button
              key={id}
              onClick={() => setOrden(id)}
              aria-pressed={orden === id}
              className="rounded-[3px] px-2 py-1 text-[12px]"
              style={orden === id ? { background: "var(--tinta)", color: "#fff" } : { color: "var(--humo)" }}
            >
              {rotulo}
            </button>
          ))}
        </div>
      }
    >
      <ol className="grid grid-cols-1 gap-2">
        {(todos ? lista : lista.slice(0, PRODUCTOS_A_LA_VISTA)).map((x) => (
          <li key={x.id} className="flex items-center gap-1.5">
            <FotoChica foto={x.foto} nombre={x.nombre} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3 text-[13px]">
                <span className="truncate" style={{ color: "var(--tinta)" }} title={x.nombre}>
                  {x.nombre}
                </span>
                <span className="k-num shrink-0 font-semibold" style={{ color: orden === "unidades" ? "var(--tinta)" : colorGanancia(x.ganancia) }}>
                  {texto(x)}
                </span>
              </div>
              <div className="mt-1 h-[8px]" aria-hidden="true">
                <div
                  className="h-full rounded-r-[4px]"
                  style={{ width: `${(Math.abs(x[orden] ?? 0) / tope) * 100}%`, background: (x[orden] ?? 0) < 0 ? "var(--oxido)" : orden === "unidades" ? "#8b9085" : "var(--verde)" }}
                />
              </div>
              <div className="k-num mt-0.5 text-[11px]" style={{ color: "var(--humo)" }}>
                {[
                  orden !== "unidades" && `${x.unidades} u.`,
                  orden !== "ganancia" && (x.ganancia === null ? "sin ganancia conocida" : `${pesos(x.ganancia)} de ganancia`),
                  orden !== "margen" && x.margen !== null && `${pct(x.margen)} de margen`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </div>
          </li>
        ))}
      </ol>
      {lista.length > PRODUCTOS_A_LA_VISTA && (
        <button onClick={() => setTodos((v) => !v)} className="mt-3 text-[12.5px] underline underline-offset-2" style={{ color: "var(--humo)" }}>
          {todos ? "Ver menos" : `Ver los ${lista.length}`}
        </button>
      )}
    </Tarjeta>
  );
}

/* Se monta recién con las ventas en pantalla: lee las publicaciones de los dos
   canales, y hacerlo a la vez que las ventas pasa el tope de Tiendanube. */
function Reponer({ filas, perfumes, hoy }) {
  const [enCanales] = useStockDeCanales(perfumes);
  const [todos, setTodos] = useState(false);
  const lista = useMemo(() => diasDeStock(filas, perfumes, enCanales, hoy), [filas, perfumes, enCanales, hoy]);
  const sinCargar = lista.filter((x) => x.sinCargar && x.enMano !== null).length;
  const estado = (x) =>
    x.dias === null
      ? ["?", "var(--humo)", 0]
      : x.enMano <= 0
      ? ["Sin stock", "var(--oxido)", 0]
      : [`${x.dias} día${s(x.dias)}`, x.dias <= REPONER_YA ? "var(--oxido)" : x.dias <= REPONER_PRONTO ? "#8a6116" : "var(--tinta)", Math.min(1, x.dias / 60)];
  return (
    <Tarjeta titulo="Para cuánto te alcanza" bajada={`Lo que tenés, al ritmo que vendiste en los últimos ${DIAS_DE_RITMO} días en los dos canales. La barra llena son 60 días o más. Con una sola venta es una estimación floja.`}>
      {lista.length === 0 ? (
        <p className="py-6 text-center text-[13px]" style={{ color: "var(--humo)" }}>
          Sin ventas en los últimos {DIAS_DE_RITMO} días.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-2">
          {(todos ? lista : lista.slice(0, PRODUCTOS_A_LA_VISTA)).map((x) => {
            const [texto, color, lleno] = estado(x);
            return (
              <li key={x.id} className="flex items-center gap-1.5">
                <FotoChica foto={x.foto} nombre={x.nombre} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3 text-[13px]">
                    <span className="truncate" style={{ color: "var(--tinta)" }} title={x.nombre}>
                      {x.nombre}
                    </span>
                    <span className="k-num shrink-0 font-semibold" style={{ color }}>
                      {texto}
                    </span>
                  </div>
                  <div className="mt-1 h-[8px] overflow-hidden rounded-[4px]" style={{ background: "var(--vidrio)" }} aria-hidden="true">
                    <div className="h-full rounded-[4px]" style={{ width: `${lleno * 100}%`, background: color }} />
                  </div>
                  <div className="k-num mt-0.5 text-[11px]" style={{ color: "var(--humo)" }}>
                    {x.enMano === null ? "no se sabe cuántos quedan" : `${x.enMano} en mano${x.sinCargar ? " *" : ""}`} · {x.vendio} vendido{s(x.vendio)}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {lista.length > PRODUCTOS_A_LA_VISTA && (
        <button onClick={() => setTodos((v) => !v)} className="mt-3 text-[12.5px] underline underline-offset-2" style={{ color: "var(--humo)" }}>
          {todos ? "Ver menos" : `Ver los ${lista.length}`}
        </button>
      )}
      {sinCargar > 0 && (
        <p className="mt-3 text-[12px]" style={{ color: "var(--humo)" }}>
          * Cuenta solo lo publicado: no cargaste el total en el catálogo.
        </p>
      )}
    </Tarjeta>
  );
}

function MesAMes({ filas, hoy }) {
  const meses = useMemo(() => {
    const todos = porMes(filas, hoy);
    // Los meses vacíos del principio no dicen nada; quedan tres como mínimo.
    const primero = todos.findIndex((m) => m.total.ventas > 0);
    return todos.slice(Math.min(primero < 0 ? MESES : primero, MESES - 3));
  }, [filas, hoy]);
  return (
    <Tarjeta titulo="Mes a mes" extra={<LeyendaCanales />} bajada="La ganancia de cada mes, por canal. El mes en curso va hasta hoy.">
      <div className="grid grid-cols-1 items-center gap-x-8 gap-y-4 lg:grid-cols-[1.2fr_1fr]">
        <ColumnasPorMes meses={meses} nombreMes={mesLargo} />
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-[12.5px]">
            <thead>
              <tr style={{ color: "var(--humo)" }}>
                {["Mes", "Ventas", "Ingreso", "Ganancia", "Margen"].map((t, i) => (
                  <th key={t} className={`pb-2 pl-3 font-medium ${i ? "text-right" : "text-left"}`}>
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...meses].reverse().map(({ desde, total: t }) => (
                <tr key={desde} className="border-t" style={{ borderColor: "var(--linea)", color: "var(--tinta)" }}>
                  <td className="py-[7px] pl-3">{mesLargo(desde)}</td>
                  <td className="k-num py-[7px] pl-3 text-right">{t.ventas}</td>
                  <td className="k-num py-[7px] pl-3 text-right">{pesos(t.ingreso)}</td>
                  <td className="k-num py-[7px] pl-3 text-right font-semibold" style={{ color: t.ventas ? colorGanancia(t.ganancia) : "var(--humo)" }}>
                    {pesos(t.ganancia)}
                  </td>
                  <td className="k-num py-[7px] pl-3 text-right">{pct(t.margen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Tarjeta>
  );
}

function Notas({ t }) {
  const notas = [
    "No entran las ventas en mano, la publicidad ni los costos fijos: la app todavía no los registra.",
    t.sinGanancia > 0 &&
      `${t.sinGanancia} producto${s(t.sinGanancia)} vendido${s(t.sinGanancia)} sin costo, sin vincular o sin forma de pago: suma${t.sinGanancia === 1 ? "" : "n"} al ingreso, no a la ganancia. Se completan en Ventas de cada canal.`,
    t.aMedias > 0 && `${t.aMedias} sin el costo del envío o sin los impuestos: se cuentan sin ellos.`,
  ].filter(Boolean);
  return (
    <ul className="px-1 pb-4 text-[12px]" style={{ color: "var(--humo)" }}>
      {notas.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}
