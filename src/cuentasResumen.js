import { diaAR, diasEntre, primeroDelMes, sumarDias, ultimoDelMes } from "./fechasAR.js";
import { totalEnMano } from "./stock.js";

/* ============================================================
   El Resumen: las ventas de Mercado Libre y Tiendanube juntas.

   No calcula ninguna ganancia: junta las filas que ya devuelven
   `gananciasDeVentas` (gananciasML.js) y `gananciasDeVentasTN` (gananciasTN.js)
   y las suma por período, canal, día, mes y producto. Si un número no coincide
   con el de la sección Ventas del canal, el error está acá.

   No entran las ventas en mano, la publicidad ni los costos fijos: la app no
   los registra. La pantalla lo dice.
   Pura y sin React: se prueba desde Node.
   ============================================================ */

export const MESES = 6; // cuántos meses se traen, con el que está en curso
export const DIAS_DE_RITMO = 30;

const redondear = (n) => Math.round(n * 100) / 100;
const suma = (lista, campo) => redondear(lista.reduce((s, f) => s + (f[campo] ?? 0), 0));
const porcion = (parte, todo) => (todo > 0 ? parte / todo : null);

/* Los dos resultados, como una sola lista de productos vendidos. `r` null = ese
   canal no se pudo leer. `perfumeId` es el FRASCO vendido (null en decants,
   cajas y lo que no está vinculado): es el que se cruza con el stock. */
export function unirVentas(rML, rTN) {
  const comun = (f, canal) => ({
    canal,
    ordenId: `${canal}:${f.ordenId}`,
    dia: diaAR(new Date(f.fecha)),
    cantidad: f.cantidad,
    ingreso: f.ingreso,
    comision: f.comision,
    envio: f.envio,
    costo: f.costo,
    ganancia: f.ganancia,
    nombre: f.nombre ?? f.titulo,
    foto: f.foto ?? null,
  });
  const ml = (f, vinculada) => ({
    ...comun(f, "ml"),
    impuestos: f.impuestos,
    productoId: vinculada ? f.perfumeId : `ml:${f.itemId}`,
    perfumeId: vinculada ? f.perfumeId : null,
    vinculada,
    aMedias: f.envioDesconocido || f.impuestosDesconocidos,
  });
  const tn = (f, vinculada) => ({
    ...comun(f, "tn"),
    impuestos: f.retencion,
    productoId: vinculada ? f.vendibleId : `tn:${f.titulo}`,
    perfumeId: vinculada && !f.esCompuesto ? f.vendibleId : null,
    vinculada,
    aMedias: f.envioDesconocido,
  });
  return [
    ...(rML?.vinculadas ?? []).map((f) => ml(f, true)),
    ...(rML?.sinVincular ?? []).map((f) => ml(f, false)),
    ...(rTN?.vinculadas ?? []).map((f) => tn(f, true)),
    ...(rTN?.sinVincular ?? []).map((f) => tn(f, false)),
  ];
}

/* El período y con qué se compara. El mes en curso se compara contra los mismos
   días del anterior: contra el mes entero, hasta el 31 daría siempre "peor".
   -> { desde, hasta, fin, antesDesde, antesHasta }; `fin` es hasta dónde llega
   el eje del gráfico (el mes en curso se dibuja entero). */
export function periodoDe(id, hoy) {
  if (id === "30") {
    const desde = sumarDias(hoy, -29);
    return { desde, hasta: hoy, fin: hoy, antesDesde: sumarDias(desde, -30), antesHasta: sumarDias(desde, -1) };
  }
  const enCurso = id !== "mesPasado";
  const desde = primeroDelMes(hoy, enCurso ? 0 : -1);
  const fin = ultimoDelMes(desde);
  const antesDesde = primeroDelMes(desde, -1);
  const finAntes = ultimoDelMes(antesDesde);
  const mismoDia = sumarDias(antesDesde, diasEntre(desde, hoy) - 1);
  return {
    desde,
    hasta: enCurso ? hoy : fin,
    fin,
    antesDesde,
    antesHasta: enCurso && mismoDia < finAntes ? mismoDia : finAntes,
  };
}

export const entre = (filas, desde, hasta) => filas.filter((f) => f.dia >= desde && f.dia <= hasta);

/* Totales. `ingreso` es todo lo vendido; costo, ganancia y el reparto
   (`adonde`) salen solo de lo que tiene ganancia, para que las partes sumen. */
export function totales(filas) {
  const con = filas.filter((f) => f.ganancia !== null);
  const costo = suma(con, "costo");
  const ganancia = suma(con, "ganancia");
  const ingreso = suma(filas, "ingreso");
  const ventas = new Set(filas.map((f) => f.ordenId)).size;
  return {
    ventas,
    unidades: filas.reduce((s, f) => s + f.cantidad, 0),
    ingreso,
    ganancia,
    margen: porcion(ganancia, costo),
    porVenta: ventas ? redondear(ingreso / ventas) : null,
    adonde: {
      ingreso: suma(con, "ingreso"),
      costo,
      comision: suma(con, "comision"),
      impuestos: suma(con, "impuestos"),
      envio: suma(con, "envio"),
      ganancia,
    },
    // Lo que le falta a la ganancia para ser la de verdad.
    sinGanancia: con.length === filas.length ? 0 : filas.length - con.length,
    ingresoSinGanancia: redondear(ingreso - suma(con, "ingreso")),
    aMedias: con.filter((f) => f.aMedias).length,
  };
}

/* La ganancia acumulada, un punto por día. Pasado `hasta` no hay punto: el mes
   en curso no se dibuja plano hasta el 31, como si no fueras a vender más. */
export function acumulado(filas, desde, hasta) {
  const porDia = new Map();
  for (const f of filas) porDia.set(f.dia, (porDia.get(f.dia) ?? 0) + (f.ganancia ?? 0));
  let total = 0;
  return Array.from({ length: Math.max(0, diasEntre(desde, hasta)) }, (_, i) => {
    const dia = sumarDias(desde, i);
    const delDia = redondear(porDia.get(dia) ?? 0);
    total = redondear(total + delDia);
    return { dia, delDia, total };
  });
}

// Un renglón por mes, del más viejo al que está en curso.
export function porMes(filas, hoy) {
  return Array.from({ length: MESES }, (_, i) => {
    const desde = primeroDelMes(hoy, i - MESES + 1);
    const delMes = entre(filas, desde, ultimoDelMes(desde));
    const canal = (c) => totales(delMes.filter((f) => f.canal === c));
    return { desde, enCurso: i === MESES - 1, ml: canal("ml"), tn: canal("tn"), total: totales(delMes) };
  });
}

/* Qué dejó cada producto. Lo que no tiene ganancia va al final: no es que no
   haya dejado nada, es que no se sabe. */
export function porProducto(filas, orden = "ganancia") {
  const grupos = new Map();
  for (const f of filas) {
    if (!grupos.has(f.productoId)) grupos.set(f.productoId, []);
    grupos.get(f.productoId).push(f);
  }
  return [...grupos]
    .map(([id, g]) => {
      const t = totales(g);
      const sabe = g.some((f) => f.ganancia !== null);
      return {
        id,
        nombre: g[0].nombre,
        foto: g[0].foto,
        unidades: t.unidades,
        ingreso: t.ingreso,
        ganancia: sabe ? t.ganancia : null,
        margen: sabe ? t.margen : null,
      };
    })
    .sort((a, b) => (b[orden] ?? -Infinity) - (a[orden] ?? -Infinity) || b.ingreso - a.ingreso);
}

/* Para cuántos días alcanza lo que hay, al ritmo de los últimos 30. Solo lo que
   se vendió: sin ventas no hay ritmo. `enCanales` es el de `stockPorPerfume`.
   `dias` null = no se sabe (falta leer un canal, o uno no lleva la cuenta).
   `sinCargar` = no se cargó lo que hay sin publicar: cuenta solo lo publicado. */
export function diasDeStock(filas, perfumes, enCanales, hoy) {
  const vendidas = new Map();
  for (const f of entre(filas, sumarDias(hoy, 1 - DIAS_DE_RITMO), hoy))
    if (f.perfumeId) vendidas.set(f.perfumeId, (vendidas.get(f.perfumeId) ?? 0) + f.cantidad);
  return (perfumes ?? [])
    .filter((p) => vendidas.has(p.id))
    .map((p) => {
      const c = enCanales?.get(p.id) ?? { ml: null, tn: null };
      const { total, parcial, infinito } = totalEnMano(p.stock, c.ml, c.tn);
      const enMano = parcial || infinito ? null : total;
      const vendio = vendidas.get(p.id);
      return {
        id: p.id,
        nombre: p.nombre,
        foto: p.foto ?? null,
        vendio,
        enMano,
        dias: enMano === null ? null : Math.max(0, Math.floor((enMano * DIAS_DE_RITMO) / vendio)),
        sinCargar: p.stock == null,
      };
    })
    .sort((a, b) => (a.dias ?? Infinity) - (b.dias ?? Infinity) || b.vendio - a.vendio);
}
