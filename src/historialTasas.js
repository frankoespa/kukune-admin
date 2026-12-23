import { costoTNDeForma, percepcionDeForma, retencionDeForma } from "./precios.js";
import { VENTANA_TECLEO_MS } from "./historialCostos.js";

/* ============================================================
   Las tasas que tuvo cada forma de pago de Tiendanube. Gemelo de
   historialCostos.js: una venta se mide con la tasa del día en que se hizo.

   `forma.tasasAnteriores: [{ hasta, comision, costoTN, percepcion, retencion }]`,
   en orden: esos valores rigieron hasta ese instante (ISO) inclusive. La de hoy
   es la forma misma. Sin la clave = siempre la de hoy, sin migración.
   Cada entrada guarda los valores EFECTIVOS (con el costo general de Tiendanube y
   la percepción general ya resueltos): cambiar un general también deja historia.
   Pura: se prueba desde Node.
   ============================================================ */

const CAMPOS = ["comision", "costoTN", "percepcion", "retencion"];
const iguales = (a, b) => CAMPOS.every((c) => Math.abs(a[c] - b[c]) < 1e-9);
const enOrden = (lista) => [...lista].sort((a, b) => Date.parse(a.hasta) - Date.parse(b.hasta));

const tasaDeHoy = (forma, ajustesTN) => ({
  comision: Number(forma.comision) || 0,
  costoTN: costoTNDeForma(forma, ajustesTN),
  percepcion: percepcionDeForma(forma, ajustesTN),
  retencion: retencionDeForma(forma),
});

/* La tasa que regía en `instante`. Se le pasa a comisionRealTN() como si fuera
   una forma, SIN ajustes: los generales ya están adentro. */
export function tasaEnFecha(forma, ajustesTN, instante) {
  const t = Date.parse(instante);
  const vieja = enOrden(forma.tasasAnteriores ?? []).find((e) => t <= Date.parse(e.hasta));
  const { hasta: _, ...tasa } = vieja ?? tasaDeHoy(forma, ajustesTN);
  return tasa;
}

/* Los ajustes nuevos, con la tasa que se deja anotada en cada forma que cambió.
   Los campos escriben en cada tecla: dentro de la ventana de tecleo queda la
   primera, y volver al valor original no deja rastro. */
export function conHistorialDeTasas(antes, despues, ahora = new Date().toISOString()) {
  const previas = new Map((antes?.formas ?? []).map((f) => [f.id, f]));
  return {
    ...despues,
    formas: (despues.formas ?? []).map((f) => {
      const previa = previas.get(f.id);
      if (!previa) return f;
      const vieja = tasaDeHoy(previa, antes);
      const nueva = tasaDeHoy(f, despues);
      if (iguales(vieja, nueva)) return f;
      const lista = enOrden(f.tasasAnteriores ?? []);
      const ultima = lista[lista.length - 1];
      const tecleando = ultima && Math.abs(Date.parse(ahora) - Date.parse(ultima.hasta)) < VENTANA_TECLEO_MS;
      if (!tecleando) lista.push({ hasta: ahora, ...vieja });
      else if (iguales(ultima, nueva)) lista.pop();
      return { ...f, tasasAnteriores: lista };
    }),
  };
}

/* Cargar a mano la comisión que hubo hasta el fin de un día (AAAA-MM-DD, hora de
   Argentina). Lo demás queda como regía entonces. */
export function conTasaAnterior(forma, ajustesTN, dia, comision) {
  const hasta = new Date(`${dia}T23:59:59.999-03:00`).toISOString();
  const lista = (forma.tasasAnteriores ?? []).filter((e) => e.hasta !== hasta);
  return { ...forma, tasasAnteriores: enOrden([...lista, { hasta, ...tasaEnFecha(forma, ajustesTN, hasta), comision }]) };
}

export const sinTasaAnterior = (forma, hasta) => ({
  ...forma,
  tasasAnteriores: (forma.tasasAnteriores ?? []).filter((e) => e.hasta !== hasta),
});
