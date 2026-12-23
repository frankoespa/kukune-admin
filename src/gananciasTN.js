import { costoDeCaja } from "./cuentasCaja.js";
import { costoDecant } from "./cuentasDecant.js";
import { repartir } from "./gananciasML.js";
import { costoEnFecha } from "./historialCostos.js";
import { tasaEnFecha } from "./historialTasas.js";
import { comisionRealTN, retencionDeForma } from "./precios.js";

/* ============================================================
   Ventas de Tiendanube: qué se vendió y cuánto dejó. Gemelo de gananciasML.js.

   Recibe las órdenes resumidas de GET /api/tn/ventas, los "vendibles" (frascos,
   decants y cajas: los tres se venden en la tienda) y los ajustes del canal.
   El cruce es por `publicacionTN`, nunca por nombre.

   Por orden:
   · envioCliente = total − (subtotal − descuento): lo que pagó por el envío.
   · ingreso  = total − envioCliente, repartido por precio × cantidad.
   · comisión y retención, sobre TODO lo cobrado (envío incluido):
       - reales, si Mercado Pago devolvió el cobro (`pagosMP`);
       - si no, calculadas con la forma de pago que Franco le asignó a esa
         combinación (`ajustesTN.formasDeOrden`), a la tasa que regía el día de
         la venta (`tasaEnFecha`). La orden no trae la comisión.
   · envío    = lo que cuesta menos lo que puso el cliente, nunca negativo.
   · costo    = el que regía cuando se vendió.

   Sin costo o sin forma de pago no hay ganancia: no se inventa. Sin el dato del
   envío se cuenta sin él y se marca, igual que en Mercado Libre.
   Pura y sin React: se prueba desde Node.
   ============================================================ */

const redondear = (n) => Math.round(n * 100) / 100;
const TOLERANCIA_COBRO = 1;

/* Qué hace la app con cada orden. -> "cuenta" | "canceladas" | "devueltas" | "sinPagar" | "meli" */
export function destinoDeOrden(o) {
  if (o.origen === "meli") return "meli"; // ya está en las ventas de Mercado Libre
  if (o.estado === "cancelled") return "canceladas";
  if (o.pago === "paid" || o.pago === "partially_refunded") return "cuenta";
  if (o.pago === "refunded") return "devueltas";
  return "sinPagar"; // pendientes, y las de pago anulado ("voided"): esa plata nunca entró
}

/* La combinación con la que se pagó: pasarela + medio + cuotas. Es la clave de
   `formasDeOrden`. La marca de la tarjeta no cambia la comisión: no entra. */
export const claveDePago = (o) =>
  [o.pasarela, o.pasarelaNombre, o.medio, o.cuotas || 1].map((x) => String(x ?? "").trim().toLowerCase()).join("|");

const MEDIOS = {
  credit_card: "crédito",
  debit_card: "débito",
  wire_transfer: "transferencia",
  bank_transfer: "transferencia",
  wallet: "billetera virtual",
  account_money: "dinero en cuenta",
  cash: "efectivo",
  ticket: "efectivo",
};
export function nombreDePago(o) {
  const medio = MEDIOS[o.medio] ?? (o.medio && o.medio !== "custom" ? String(o.medio).replace(/_/g, " ") : null);
  const cuotas = Number(o.cuotas) > 1 ? `${o.cuotas} cuotas` : null;
  return [o.pasarelaNombre || o.pasarela || "Sin medio de pago", medio, cuotas].filter(Boolean).join(" · ");
}

/* El id del cobro en Mercado Pago, si la orden se pagó por ahí. */
export const idDePagoMP = (o) =>
  /mercado[\s_-]*pago/i.test(`${o.pasarela ?? ""} ${o.pasarelaNombre ?? ""}`) && /^\d+$/.test(String(o.pasarelaId ?? ""))
    ? String(o.pasarelaId)
    : null;

/* Lo que Mercado Pago descontó de verdad. Solo se usa si el cobro es el de esta
   orden (mismo importe) y sin devoluciones, que dejan el neto a medias.
   -> { comision, retencion } o null. */
function descuentosReales(o, pagosMP) {
  const id = idDePagoMP(o);
  const p = id ? pagosMP?.[id] : null;
  if (!p || p.error != null || !(p.neto > 0) || p.devuelto > 0) return null;
  if (Math.abs((Number(p.cobrado) || 0) - o.total) > TOLERANCIA_COBRO) return null;
  const retencion = redondear((p.impuestos ?? []).reduce((s, x) => s + x.monto, 0));
  return { comision: redondear(p.cobrado - p.neto - retencion), retencion };
}

/* Lo que te costó el envío. -> número, o null si no se sabe.
   `costo` es lo que figura para el vendedor; lo que puso el cliente se
   descuenta. En 0 con el cliente pagando, lo cubrió él; en 0 y gratis, falta el
   dato (salvo el retiro, que de verdad no cuesta). */
export function envioDelVendedor(o, envioCliente) {
  if (!o.envio) return null;
  if (o.envio.retiro) return 0;
  const costo = Number(o.envio.costo) || 0;
  if (costo > 0) return redondear(Math.max(0, costo - envioCliente));
  return envioCliente > 0 ? 0 : null;
}

/* El costo por unidad de un vendible en la fecha de la venta. Decants y cajas
   llevan frasquitos y cajitas, que no tienen historial: van al valor de hoy y
   por eso siempre son aproximados. -> { costo, aproximado } */
export function costoDeVendible(v, fecha, perfumePorId) {
  const enFecha = (p) => ({ ...p, costo: costoEnFecha(p, fecha).costo });
  if (v.esCaja) {
    const historicos = new Map(
      (v.perfumes ?? []).filter((id) => perfumePorId.has(id)).map((id) => [id, enFecha(perfumePorId.get(id))])
    );
    return { costo: costoDeCaja(v, historicos, v.tipo).total ?? 0, aproximado: true };
  }
  if (v.decantDe) return { costo: costoDecant(enFecha(v.decantDe), v.tipo) ?? 0, aproximado: true };
  return costoEnFecha(v, fecha);
}

const claveVariante = (productId, variantId) => `${productId}/${variantId}`;

export function gananciasDeVentasTN(ordenes, vendibles, ajustesTN = {}, pagosMP = {}) {
  const porVariante = new Map();
  for (const v of vendibles ?? []) {
    const p = v.publicacionTN;
    if (!p) continue;
    const clave = claveVariante(p.productId, p.variantId);
    if (!porVariante.has(clave)) porVariante.set(clave, v);
  }
  const perfumePorId = new Map((vendibles ?? []).filter((v) => !v.esCaja && !v.decantDe).map((v) => [v.id, v]));
  const formas = new Map((ajustesTN.formas ?? []).map((f) => [f.id, f]));
  const asignadas = ajustesTN.formasDeOrden ?? {};

  const excluidas = { canceladas: 0, devueltas: 0, sinPagar: 0, meli: 0 };
  const pagos = new Map(); // combinación → { clave, nombre, ventas, formaId }
  const filas = [];

  for (const o of ordenes ?? []) {
    const destino = destinoDeOrden(o);
    if (destino !== "cuenta") {
      excluidas[destino]++;
      continue;
    }
    if (!o.items.length) continue;

    const clave = claveDePago(o);
    const forma = formas.get(asignadas[clave]) ?? null;
    const tasa = forma && tasaEnFecha(forma, ajustesTN, o.fecha);
    if (!pagos.has(clave)) pagos.set(clave, { clave, nombre: nombreDePago(o), ventas: 0, reales: 0, formaId: forma?.id ?? null });
    const combinacion = pagos.get(clave);
    combinacion.ventas++;

    const envioCliente = redondear(Math.max(0, o.total - (o.subtotal - o.descuento)));
    const reales = descuentosReales(o, pagosMP);
    if (reales) combinacion.reales++;
    const retencion = reales ? reales.retencion : tasa ? redondear(o.total * retencionDeForma(tasa)) : 0;
    const comision = reales
      ? reales.comision
      : tasa
      ? redondear(o.total * comisionRealTN(tasa) - retencion)
      : 0;
    const envio = envioDelVendedor(o, envioCliente);

    const grupo = o.items.map((x, i) => ({
      clave: `${o.id}-${i}`,
      ordenId: o.id,
      numero: o.numero,
      fecha: o.fecha,
      reintegroParcial: o.pago === "partially_refunded",
      titulo: x.nombre,
      cantidad: x.cantidad,
      bruto: x.precio * x.cantidad,
      ingreso: 0,
      comision: 0,
      retencion: 0,
      envio: 0,
      envioCliente,
      cobradoOrden: o.total,
      enCarrito: o.items.length > 1,
      pagoNombre: combinacion.nombre,
      formaNombre: forma?.nombre ?? null,
      comisionReal: !!reales,
      comisionTasa: tasa?.comision ?? null, // la publicada, sin IVA ni lo demás
      comisionDesconocida: !reales && !forma,
      envioDesconocido: envio === null,
      retiro: !!o.envio?.retiro,
      vendible: porVariante.get(claveVariante(x.productId, x.variantId)) ?? null,
    }));
    repartir(grupo, redondear(o.total - envioCliente), "ingreso", "bruto");
    repartir(grupo, comision, "comision");
    repartir(grupo, retencion, "retencion");
    repartir(grupo, envio ?? 0, "envio");
    filas.push(...grupo);
  }

  const vinculadas = [];
  const sinVincular = [];
  for (const { vendible: v, bruto, ...f } of filas) {
    const neto = f.comisionDesconocida ? null : redondear(f.ingreso - f.comision - f.retencion - f.envio);
    if (!v) {
      sinVincular.push({ ...f, neto, costo: null, ganancia: null, margen: null });
      continue;
    }
    const { costo: unitario, aproximado } = costoDeVendible(v, f.fecha, perfumePorId);
    const conCosto = unitario > 0;
    const costo = conCosto ? redondear(unitario * f.cantidad) : null;
    const ganancia = conCosto && neto !== null ? redondear(neto - costo) : null;
    vinculadas.push({
      ...f,
      vendibleId: v.id,
      nombre: v.nombre,
      foto: v.foto ?? null,
      esCompuesto: !!(v.esCaja || v.decantDe),
      neto,
      costoUnitario: conCosto ? unitario : null,
      costoAproximado: conCosto && aproximado,
      costo,
      ganancia,
      margen: ganancia === null ? null : ganancia / costo,
      // Lo que hay que completar para que la ganancia sea la de verdad.
      incompleta: !conCosto || f.comisionDesconocida || f.envioDesconocido,
    });
  }

  return {
    vinculadas,
    sinVincular,
    excluidas,
    pagos: [...pagos.values()],
    totales: totalesDe(vinculadas, sinVincular),
  };
}

/* Costo, ganancia y margen, solo de lo que tiene ganancia: mezclar bases daría
   un margen que no es de nadie. */
function totalesDe(vinculadas, sinVincular) {
  const todas = [...vinculadas, ...sinVincular];
  const suma = (lista, campo) => redondear(lista.reduce((s, f) => s + (f[campo] ?? 0), 0));
  const ordenesCon = (cond) => new Set(todas.filter(cond).map((f) => f.ordenId)).size;
  const conGanancia = vinculadas.filter((f) => f.ganancia !== null);
  const costo = suma(conGanancia, "costo");
  const ganancia = suma(conGanancia, "ganancia");
  return {
    ventas: ordenesCon(() => true),
    unidades: todas.reduce((s, f) => s + f.cantidad, 0),
    ingreso: suma(todas, "ingreso"),
    comision: suma(todas, "comision"),
    retencion: suma(todas, "retencion"),
    envio: suma(todas, "envio"),
    costo,
    ganancia,
    margen: costo > 0 ? ganancia / costo : null,
    conGanancia: conGanancia.length,
    sinCosto: vinculadas.filter((f) => f.costo === null).length,
    costoAproximado: conGanancia.filter((f) => f.costoAproximado).length,
    sinForma: ordenesCon((f) => f.comisionDesconocida),
    sinEnvio: ordenesCon((f) => f.envioDesconocido),
    reales: ordenesCon((f) => f.comisionReal),
    sinVincular: sinVincular.length,
    incompletas: vinculadas.filter((f) => f.incompleta).length,
  };
}
