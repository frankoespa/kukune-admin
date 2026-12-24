import { useEffect, useId, useRef, useState } from "react";
import { pesos } from "./Catalogo";

/* ============================================================
   Los gráficos del Resumen, en SVG y sin librería.

   Los dos colores de canal (--canal-ml, --canal-tn) están elegidos para que se
   distingan también con daltonismo: no cambiarlos a ojo. Ningún número va en el
   color de su serie: el color lo lleva la marca que tiene al lado.
   ============================================================ */

export const CANALES = [
  { id: "ml", nombre: "Mercado Libre", color: "var(--canal-ml)" },
  { id: "tn", nombre: "Tiendanube", color: "var(--canal-tn)" },
];

// "$ 150 mil", "$ 1,2 M": solo para los ejes.
export function pesosCortos(n) {
  const abs = Math.abs(n);
  const f = (x, d) => new Intl.NumberFormat("es-AR", { maximumFractionDigits: d }).format(x);
  const signo = n < 0 ? "−" : "";
  if (abs >= 1e6) return `${signo}$ ${f(abs / 1e6, 1)} M`;
  if (abs >= 1e3) return `${signo}$ ${f(abs / 1e3, 1)} mil`;
  return `${signo}$ ${f(abs, 0)}`;
}

/* Marcas redondas que cubren de `min` a `max`, siempre con el cero. */
export function marcas(min, max, cuantas = 4) {
  const bajo = Math.min(0, min);
  const alto = Math.max(0, max);
  if (alto === bajo) return [0, 1];
  const crudo = (alto - bajo) / cuantas;
  const base = 10 ** Math.floor(Math.log10(crudo));
  const paso = [1, 2, 2.5, 5, 10].map((m) => m * base).find((p) => p >= crudo);
  const salida = [];
  for (let i = Math.floor(bajo / paso); i <= Math.ceil(alto / paso); i++) salida.push(i * paso);
  return salida;
}

// El ancho real: los textos quedan en su tamaño y no se estiran con el dibujo.
function useAncho() {
  const ref = useRef(null);
  const [ancho, setAncho] = useState(0);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setAncho(Math.floor(e.contentRect.width)));
    o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  return [ref, ancho];
}

function Globo({ x, ancho, children }) {
  const aLaIzquierda = x > ancho / 2;
  return (
    <div
      className="pointer-events-none absolute top-0 z-10 w-max rounded-[4px] border px-3 py-2 text-[12px] shadow-lg"
      style={{
        [aLaIzquierda ? "right" : "left"]: (aLaIzquierda ? ancho - x : x) + 12,
        background: "var(--papel)",
        borderColor: "var(--linea)",
        color: "var(--tinta)",
      }}
    >
      {children}
    </div>
  );
}

const RenglonGlobo = ({ color, valor, texto }) => (
  <div className="flex items-center gap-2 leading-[1.6]">
    <span className="h-[2px] w-3 shrink-0" style={{ background: color ?? "transparent" }} />
    <span className="k-num font-semibold">{valor}</span>
    <span style={{ color: "var(--humo)" }}>{texto}</span>
  </div>
);

/* La ganancia acumulada contra la del período anterior, sobre la banda oscura.
   `serie` y `antes` son los de `acumulado()`. El eje mide `dias` días. */
export function LineaAcumulada({ serie, antes, dias, rotulo, rotuloAntes, nombreDia }) {
  const [ref, ancho] = useAncho();
  const [foco, setFoco] = useState(null);
  const relleno = useId();
  const alto = 230;
  const m = { izq: 74, der: 14, arr: 14, aba: 26 };
  const valores = [...serie, ...antes].map((p) => p.total);
  const ejeY = marcas(Math.min(0, ...valores), Math.max(0, ...valores));
  const [y0, y1] = [ejeY[0], ejeY[ejeY.length - 1]];
  const n = Math.max(2, dias);
  const x = (i) => m.izq + (i * (ancho - m.izq - m.der)) / (n - 1);
  const y = (v) => m.arr + ((y1 - v) * (alto - m.arr - m.aba)) / (y1 - y0);
  // En escalones: la ganancia salta el día que vendés, no sube de a poco entre ventas.
  const camino = (s) => s.map((p, i) => (i ? `H${x(i).toFixed(1)}V${y(p.total).toFixed(1)}` : `M${x(0)},${y(p.total).toFixed(1)}`)).join("");
  const ultimo = serie.length - 1;

  const mover = (e) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const i = Math.round(((px - m.izq) * (n - 1)) / (ancho - m.izq - m.der));
    setFoco(Math.max(0, Math.min(n - 1, i)));
  };
  const tecla = (e) => {
    const paso = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!paso) return;
    e.preventDefault();
    setFoco((f) => Math.max(0, Math.min(n - 1, (f ?? ultimo) + paso)));
  };
  const actual = foco !== null ? serie[foco] : null;
  const previo = foco !== null ? antes[foco] : null;
  const gris = "#a9aea3";
  const cadaCuanto = ancho < 420 ? 10 : 5;

  return (
    <div>
      <div
        ref={ref}
        className="relative outline-offset-4"
        style={{ height: alto }}
        tabIndex={0}
        role="img"
        aria-label={`Ganancia acumulada: ${rotulo} ${pesos(serie[ultimo]?.total ?? 0)}; ${rotuloAntes} ${pesos(antes[antes.length - 1]?.total ?? 0)}. Con las flechas se recorre día por día.`}
        onPointerMove={mover}
        onPointerLeave={() => setFoco(null)}
        onKeyDown={tecla}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && setFoco(Math.max(0, ultimo))}
        onBlur={() => setFoco(null)}
      >
        {ancho > 0 && (
          <svg width={ancho} height={alto} aria-hidden="true" className="block">
            <defs>
              <linearGradient id={relleno} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--verde-vivo)" stopOpacity="0.28" />
                <stop offset="1" stopColor="var(--verde-vivo)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {ejeY.map((v) => (
              <g key={v}>
                <line x1={m.izq} x2={ancho - m.der} y1={y(v)} y2={y(v)} stroke={v === 0 ? "#6b6e64" : "#3d3b34"} />
                <text x={m.izq - 8} y={y(v) + 3.5} textAnchor="end" fontSize="10.5" fill={gris} fontFamily="var(--mono)">
                  {pesosCortos(v)}
                </text>
              </g>
            ))}
            {Array.from({ length: n }, (_, i) => i)
              .filter((i) => i === 0 || ((i + 1) % cadaCuanto === 0 && i < n))
              .map((i) => (
                <text key={i} x={x(i)} y={alto - 8} textAnchor="middle" fontSize="10.5" fill={gris} fontFamily="var(--mono)">
                  {nombreDia(i, true)}
                </text>
              ))}
            <path d={camino(antes)} fill="none" stroke={gris} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" opacity="0.75" />
            {serie.length > 0 && (
              <>
                {serie.length > 1 && (
                  <path d={`${camino(serie)}L${x(ultimo)},${y(0)}L${x(0)},${y(0)}Z`} fill={`url(#${relleno})`} />
                )}
                <path d={camino(serie)} fill="none" stroke="var(--verde-vivo)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
                <circle cx={x(ultimo)} cy={y(serie[ultimo].total)} r="5" fill="var(--verde-vivo)" stroke="var(--tinta)" strokeWidth="2" />
              </>
            )}
            {foco !== null && (
              <g>
                <line x1={x(foco)} x2={x(foco)} y1={m.arr} y2={alto - m.aba} stroke={gris} />
                {previo && <circle cx={x(foco)} cy={y(previo.total)} r="4" fill={gris} stroke="var(--tinta)" strokeWidth="2" />}
                {actual && <circle cx={x(foco)} cy={y(actual.total)} r="5" fill="var(--verde-vivo)" stroke="var(--tinta)" strokeWidth="2" />}
              </g>
            )}
          </svg>
        )}
        {foco !== null && (
          <Globo x={x(foco)} ancho={ancho}>
            <div className="mb-0.5" style={{ color: "var(--humo)" }}>
              {nombreDia(foco)}
            </div>
            {actual && <RenglonGlobo color="var(--verde)" valor={pesos(actual.total)} texto={rotulo} />}
            {previo && <RenglonGlobo color={gris} valor={pesos(previo.total)} texto={rotuloAntes} />}
            {actual && actual.delDia !== 0 && <RenglonGlobo valor={pesos(actual.delDia)} texto="ese día" />}
          </Globo>
        )}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-[11.5px]" style={{ color: "#d5d8d0" }}>
        {[
          ["var(--verde-vivo)", rotulo],
          [gris, rotuloAntes],
        ].map(([color, texto]) => (
          <span key={texto} className="flex items-center gap-2">
            <span className="h-[2px] w-4" style={{ background: color }} /> {texto}
          </span>
        ))}
      </div>
    </div>
  );
}

export const LeyendaCanales = () => (
  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px]" style={{ color: "var(--humo)" }}>
    {CANALES.map((c) => (
      <span key={c.id} className="flex items-center gap-1.5">
        <span className="h-[10px] w-[10px] rounded-[2px]" style={{ background: c.color }} /> {c.nombre}
      </span>
    ))}
  </div>
);

// Columna con la punta redondeada y la base recta; `v` negativo cuelga del cero.
function columna(x, ancho, yBase, yPunta, redonda) {
  const r = redonda ? Math.min(4, Math.abs(yBase - yPunta), ancho / 2) : 0;
  const s = yPunta < yBase ? 1 : -1;
  return `M${x},${yBase}V${yPunta + s * r}Q${x},${yPunta} ${x + r},${yPunta}H${x + ancho - r}Q${x + ancho},${yPunta} ${x + ancho},${yPunta + s * r}V${yBase}Z`;
}

/* La ganancia de cada mes, apilada por canal. Lo que perdió un canal cuelga del
   cero: apilarlo hacia arriba lo sumaría. `meses` son los de `porMes()`. */
export function ColumnasPorMes({ meses, nombreMes }) {
  const [ref, ancho] = useAncho();
  const [foco, setFoco] = useState(null);
  const alto = 230;
  const m = { izq: 74, der: 8, arr: 24, aba: 26 };
  const partes = (mes) => CANALES.map((c) => ({ ...c, valor: mes[c.id].ganancia }));
  const arriba = (mes) => partes(mes).reduce((s, p) => s + Math.max(0, p.valor), 0);
  const abajo = (mes) => partes(mes).reduce((s, p) => s + Math.min(0, p.valor), 0);
  const ejeY = marcas(Math.min(0, ...meses.map(abajo)), Math.max(0, ...meses.map(arriba)));
  const [y0, y1] = [ejeY[0], ejeY[ejeY.length - 1]];
  const y = (v) => m.arr + ((y1 - v) * (alto - m.arr - m.aba)) / (y1 - y0);
  const paso = (ancho - m.izq - m.der) / meses.length;
  const grosor = Math.min(24, paso * 0.5);
  const centro = (i) => m.izq + paso * (i + 0.5);

  return (
    <div ref={ref} className="relative" style={{ height: alto }}>
      {ancho > 0 && (
        <svg width={ancho} height={alto} className="block">
          {ejeY.map((v) => (
            <g key={v}>
              <line x1={m.izq} x2={ancho - m.der} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--humo-claro)" : "var(--linea)"} />
              <text x={m.izq - 8} y={y(v) + 3.5} textAnchor="end" fontSize="10.5" fill="var(--humo)" fontFamily="var(--mono)">
                {pesosCortos(v)}
              </text>
            </g>
          ))}
          {meses.map((mes, i) => {
            let sube = 0;
            let baja = 0;
            const visibles = partes(mes).filter((p) => p.valor !== 0);
            return (
              <g
                key={mes.desde}
                tabIndex={0}
                role="img"
                aria-label={`${nombreMes(mes.desde)}: ${partes(mes).map((p) => `${p.nombre} ${pesos(p.valor)}`).join(", ")}`}
                onPointerEnter={() => setFoco(i)}
                onPointerLeave={() => setFoco(null)}
                onFocus={() => setFoco(i)}
                onBlur={() => setFoco(null)}
                style={{ outline: "none" }}
              >
                <rect x={m.izq + paso * i} y={m.arr} width={paso} height={alto - m.arr - m.aba} fill={foco === i ? "var(--vidrio)" : "transparent"} opacity="0.6" />
                {visibles.map((p) => {
                  const positivo = p.valor > 0;
                  const desde = positivo ? sube : baja;
                  const hasta = desde + p.valor;
                  if (positivo) sube = hasta;
                  else baja = hasta;
                  const esPunta = visibles.filter((q) => q.valor > 0 === positivo).at(-1) === p;
                  // 2 px de aire entre los dos canales apilados.
                  const aire = desde !== 0 ? (positivo ? -2 : 2) : 0;
                  return <path key={p.id} d={columna(centro(i) - grosor / 2, grosor, y(desde) + aire, y(hasta), esPunta)} fill={p.color} />;
                })}
                {mes.total.ventas > 0 && (
                  <text x={centro(i)} y={y(arriba(mes)) - 7} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--tinta)" fontFamily="var(--mono)">
                    {pesosCortos(Math.round(mes.total.ganancia / 1000) * 1000)}
                  </text>
                )}
                <text x={centro(i)} y={alto - 8} textAnchor="middle" fontSize="11" fill="var(--humo)">
                  {nombreMes(mes.desde, true)}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {foco !== null && (
        <Globo x={centro(foco)} ancho={ancho}>
          <div className="mb-0.5" style={{ color: "var(--humo)" }}>
            {nombreMes(meses[foco].desde)}
            {meses[foco].enCurso ? " (hasta hoy)" : ""}
          </div>
          {partes(meses[foco]).map((p) => (
            <RenglonGlobo key={p.id} color={p.color} valor={pesos(p.valor)} texto={p.nombre} />
          ))}
          <RenglonGlobo valor={pesos(meses[foco].total.ganancia)} texto={`en ${meses[foco].total.ventas} ventas`} />
        </Globo>
      )}
    </div>
  );
}
