import { leerPagosMP } from "./clienteML";
import { leerVentasTN } from "./clienteTN";
import { destinoDeOrden, idDePagoMP } from "./gananciasTN";

const PAGOS_POR_PEDIDO = 100;

/* Las órdenes de Tiendanube con lo que Mercado Pago descontó de verdad en las
   que se pagaron por ahí. Usa la conexión de ML: si no está o no contesta, esas
   ventas quedan con la comisión calculada. Solo lectura.
   -> { ordenes, truncado, pagosMP } (ver `gananciasDeVentasTN`) */
export async function leerVentasTNConCobros(desde, hasta) {
  const { ordenes, truncado } = await leerVentasTN(desde, hasta);
  const ids = [...new Set(ordenes.filter((o) => destinoDeOrden(o) === "cuenta").map(idDePagoMP).filter(Boolean))];
  const pagosMP = {};
  try {
    for (let i = 0; i < ids.length; i += PAGOS_POR_PEDIDO)
      Object.assign(pagosMP, await leerPagosMP(ids.slice(i, i + PAGOS_POR_PEDIDO)));
  } catch {
    /* calculadas */
  }
  return { ordenes, truncado, pagosMP };
}
