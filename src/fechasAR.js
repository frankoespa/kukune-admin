/* Días en hora de Argentina, como texto AAAA-MM-DD. Puro: se prueba desde Node. */

export const ZONA = "America/Argentina/Buenos_Aires";

// en-CA formatea justo AAAA-MM-DD.
export const diaAR = (d) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: ZONA, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

const DIA = 864e5;
const aUTC = (dia) => Date.parse(`${dia}T00:00:00Z`);
const deUTC = (ms) => new Date(ms).toISOString().slice(0, 10);

export const sumarDias = (dia, n) => deUTC(aUTC(dia) + n * DIA);
export const diasEntre = (desde, hasta) => Math.round((aUTC(hasta) - aUTC(desde)) / DIA) + 1; // los dos incluidos

// El primer día del mes que está `n` meses después (o antes, negativo) del de `dia`.
export function primeroDelMes(dia, n = 0) {
  const [a, m] = dia.split("-").map(Number);
  return deUTC(Date.UTC(a, m - 1 + n, 1));
}
export const ultimoDelMes = (dia) => sumarDias(primeroDelMes(dia, 1), -1);
