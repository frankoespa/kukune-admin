import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { urlFoto } from "./almacenamiento";
import { ConVistaPrevia } from "./Catalogo";

/* ============================================================
   Lo que comparten las dos pantallas de ventas (VentasML y VentasTN): fechas en
   hora de Argentina, la barra del período y las celdas de sus tablas.
   ============================================================ */

const ZONA = "America/Argentina/Buenos_Aires";

// AAAA-MM-DD en hora de Argentina (en-CA formatea justo así).
export const diaAR = (d) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

export const fechaCorta = (iso) =>
  iso
    ? new Intl.DateTimeFormat("es-AR", {
        timeZone: ZONA,
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(new Date(iso))
    : "—";

export const fechaLarga = (iso) =>
  new Intl.DateTimeFormat("es-AR", { timeZone: ZONA, dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

export function rangoDe(atajo) {
  const hoy = diaAR(new Date());
  const [a, m] = hoy.split("-").map(Number);
  const dd = (n) => String(n).padStart(2, "0");
  if (atajo === "mes") return { desde: `${a}-${dd(m)}-01`, hasta: hoy };
  if (atajo === "mesPasado") {
    const am = m === 1 ? a - 1 : a;
    const mm = m === 1 ? 12 : m - 1;
    const ultimo = new Date(Date.UTC(am, mm, 0)).getUTCDate();
    return { desde: `${am}-${dd(mm)}-01`, hasta: `${am}-${dd(mm)}-${dd(ultimo)}` };
  }
  return { desde: diaAR(new Date(Date.now() - 29 * 864e5)), hasta: hoy };
}

const ATAJOS = [
  ["mes", "Este mes"],
  ["mesPasado", "Mes pasado"],
  ["30", "Últimos 30 días"],
];

export const colorGanancia = (g) => (g == null ? "var(--humo-claro)" : g >= 0 ? "var(--verde)" : "var(--oxido)");

export const BOTON =
  "k-col flex items-center gap-1.5 whitespace-nowrap rounded-[3px] border px-3 py-[7px] transition disabled:cursor-not-allowed disabled:opacity-40";

/* Desde, hasta, atajos y Traer. Arranca en el mes en curso; los atajos traen
   solos, las fechas a mano recién con el botón. */
export function BarraPeriodo({ onTraer, trayendo, children }) {
  const [rango, setRango] = useState(() => rangoDe("mes"));
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      {[
        ["desde", "Desde"],
        ["hasta", "Hasta"],
      ].map(([campo, rotulo]) => (
        <label key={campo} className="block">
          <span className="k-col mb-1 block" style={{ color: "var(--humo)" }}>
            {rotulo}
          </span>
          <input
            type="date"
            value={rango[campo]}
            onChange={(e) => setRango((x) => ({ ...x, [campo]: e.target.value }))}
            className="k-num rounded-[3px] border px-2 py-1 text-[12.5px]"
            style={{ background: "var(--papel)", borderColor: "var(--linea)", color: "var(--tinta)" }}
          />
        </label>
      ))}
      <div className="flex items-center gap-1.5">
        {ATAJOS.map(([id, texto]) => (
          <button
            key={id}
            onClick={() => {
              const nuevo = rangoDe(id);
              setRango(nuevo);
              onTraer(nuevo);
            }}
            className={BOTON}
            style={{ borderColor: "var(--linea)", color: "var(--humo)" }}
          >
            {texto}
          </button>
        ))}
      </div>
      <button
        onClick={() => onTraer(rango)}
        disabled={trayendo || !rango.desde || !rango.hasta}
        className={BOTON}
        style={{ borderColor: "var(--tinta)", color: "var(--tinta)" }}
      >
        <RefreshCw size={14} className={trayendo ? "animate-spin" : ""} /> Traer
      </button>
      {children}
    </div>
  );
}

export const CifraTotal = ({ rotulo, valor, color, titulo }) => (
  <div className="px-3 py-2" title={titulo}>
    <span className="k-col mb-0.5 block" style={{ color: "var(--humo)" }}>
      {rotulo}
    </span>
    <span className="k-num text-[15px] font-semibold" style={{ color: color ?? "var(--tinta)" }}>
      {valor}
    </span>
  </div>
);

export function Encabezado({ columnas, titulos }) {
  return (
    <div
      className="sticky top-0 z-[5] grid items-center border border-transparent pb-1.5 pt-1"
      style={{ gridTemplateColumns: columnas, background: "var(--vidrio)" }}
    >
      {titulos.map(([texto, alineado], i) => (
        <span key={i} className={`k-col px-2 py-1.5 ${alineado ?? "text-right"}`} style={{ color: "var(--humo)" }}>
          {texto}
        </span>
      ))}
    </div>
  );
}

export const Cifra = ({ children, color, titulo, fuerte }) => (
  <div className="px-2 text-right" title={titulo}>
    <span className={`k-num text-[13px] ${fuerte ? "font-semibold" : ""}`} style={{ color: color ?? "var(--humo)" }}>
      {children}
    </span>
  </div>
);

export const FotoChica = ({ foto, nombre }) => (
  <div className="px-1.5">
    <ConVistaPrevia archivo={foto} nombre={nombre}>
      <div
        className="h-[40px] w-[40px] overflow-hidden rounded-[3px] border"
        style={{ borderColor: "var(--linea)", borderStyle: foto ? "solid" : "dashed", background: "var(--papel)" }}
      >
        {foto && <img src={urlFoto(foto)} alt={`Foto de ${nombre}`} className="h-full w-full object-cover" />}
      </div>
    </ConVistaPrevia>
  </div>
);
