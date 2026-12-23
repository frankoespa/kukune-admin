/* ============================================================
   Precio sugerido a partir de un margen objetivo.

   El motor (`calcular`) va del precio al margen. Acá está el camino inverso:
   dado un margen deseado, cuál es el Precio Final que lo produce.

   No hay circularidad: el Factor de Gasto y el Precio sin Ganancia salen de las
   cantidades, los costos base y los globales — ninguno mira el precio de venta.
   Por eso se resuelve en una sola pasada, sin iterar.

   Este módulo es puro y no toca React ni el DOM, así que se puede probar desde
   Node contra el JSON de datos sin abrir el navegador.
   ============================================================ */

/* Las mismas cuentas que hace `calcular()` antes de mirar los precios.
   Vive acá para que el motor y la inversa no puedan quedar desincronizados. */
export function baseDeCostos(globals, productos) {
  const inversionUsdt = productos.reduce(
    (s, p) => s + (p.cantidad || 0) * (p.costoBase || 0),
    0
  );
  const costosExtras = globals.comisionRedUsdt * globals.precioUsdt + globals.envioCorreo;
  const factorGasto = inversionUsdt === 0 ? 0 : costosExtras / inversionUsdt;
  return { inversionUsdt, costosExtras, factorGasto };
}

export function precioSinGanancia(globals, producto, factorGasto) {
  return (producto.costoBase || 0) * globals.precioUsdt + (producto.costoBase || 0) * factorGasto;
}

/* Despeje de `margen = (gananciaBruta − precioSinGan) / precioSinGan`:

     precioFinal = ( precioSinGan × (1 + margen) + envíoML ) ÷ k
     con k = 1 − comisiónML − otrasComisiones   (vendiendo por ML)
         k = 1  y  envíoML = 0                  (si no)

   Devuelve null cuando no hay solución posible: sin costo no hay margen que
   fijar, y con comisiones que se comen todo el precio la cuenta no cierra. */
export function precioDesdeMargen(globals, producto, factorGasto, margen) {
  const sinGan = precioSinGanancia(globals, producto, factorGasto);
  if (!(sinGan > 0)) return null;

  const k = producto.vendeML ? 1 - globals.comisionML - (producto.otrasComis || 0) : 1;
  if (!(k > 0)) return null;

  const envio = producto.vendeML ? producto.envioML || 0 : 0;
  const precio = (sinGan * (1 + margen) + envio) / k;

  // Redondeo: un peso de más o de menos corre el margen en k/sinGan. En un
  // perfume normal eso es 0,001 pp y el peso entero es gratis, pero con un costo
  // base muy chico la sensibilidad se dispara y redondear mentiría — pedís 30%
  // y la pantalla te muestra 32%. Cuando pasa eso se guardan centavos.
  const desvioMaximoPP = 0.5 * (k / sinGan) * 100;
  const redondeado =
    desvioMaximoPP <= 0.05 ? Math.round(precio) : Math.round(precio * 100) / 100;
  return Math.max(0, redondeado);
}

/* Devuelve la lista con el Precio Final ya resuelto en las filas que están
   clavadas a un margen objetivo. Las demás pasan intactas. */
export function resolverPrecios(globals, productos) {
  const { factorGasto } = baseDeCostos(globals, productos);
  let hubo = false;
  const resueltos = productos.map((p) => {
    if (p.margenObjetivo == null) return p;
    const precio = precioDesdeMargen(globals, p, factorGasto, p.margenObjetivo);
    if (precio === null || precio === p.precioFinal) return p;
    hubo = true;
    return { ...p, precioFinal: precio };
  });
  // Si nada cambió se devuelve el mismo array: así los `useMemo` de más arriba
  // no se invalidan y no se dispara un guardado por abrir la pantalla.
  return hubo ? resueltos : productos;
}

/* ============================================================
   Precios del catálogo (no de un pedido).

   Un perfume se vende por dos canales y en cada uno la plata sale distinta:

   · **Directo**: el cliente paga el precio y listo. Si hay que llevárselo, el
     envío se le suma AL PRECIO que se le cotiza — no es un costo del negocio,
     así que no toca ni la ganancia ni el margen.
   · **Mercado Libre**: ML se queda una comisión sobre el precio publicado, más
     el envío, más —si se publica en cuotas— otra comisión encima. Por eso el
     precio de ML es un dato propio y no el precio directo disfrazado.

   Todo esto es aritmética pura: se prueba desde Node sin abrir el navegador.
   ============================================================ */

/* Qué queda de un precio después de que el canal se lleve lo suyo.
   Tener esto suelto es lo que va a hacer barato sumar Tienda Nube: es otro
   canal con su comisión y su envío, no otra fórmula.

   `recibe` es para las promociones de ML, donde lo que llega NO es lo que paga
   el comprador: en una campaña co-fondeada ML pone una parte, así que la
   comisión se calcula sobre lo que paga y el resto sale de lo que llega (ver
   `resumirPromo` en vite-plugin-ml.js). Sin promo se omite, los dos son el
   mismo precio y la cuenta queda exactamente la de siempre. */
export function resultadoDeCanal({ costo, precio, comision = 0, envio = 0, recibe }) {
  const c = Number(costo) || 0;
  const p = Number(precio) || 0;
  const k = 1 - (Number(comision) || 0);
  if (!(c > 0) || !(p > 0) || !(k > 0)) return { ganancia: null, margen: null };
  const llega = recibe == null ? p : Number(recibe) || 0;
  const ganancia = llega - p * (1 - k) - (Number(envio) || 0) - c;
  return { ganancia, margen: ganancia / c };
}

/* El único redondeo de los precios calculados del catálogo, para los tres canales.

   · `redondeo <= 1` ("Sin redondear"): peso más cercano. Un peso corre el margen
     en `k/costo`, que en un perfume normal no se nota, pero con un costo chico se
     dispara y redondear mentiría — pedís 45% y ves 47%. Cuando el desvío pasaría
     de 0,05 pp se guardan centavos.
   · $100 / $500 / $1.000: precio de vidriera, redondeado HACIA ARRIBA para que el
     margen quede igual o un poco por encima del pedido, nunca debajo. La
     tolerancia evita que un 123000.0000001 de coma flotante suba un escalón.

   `k` es lo que queda de cada peso después de las comisiones (1 si no hay). */
export function redondearPrecio(precio, { redondeo = 1, k = 1, costo } = {}) {
  const r = Number(redondeo) > 1 ? Number(redondeo) : 1;
  if (r > 1) return Math.ceil(precio / r - 1e-9) * r;
  const desvioMaximoPP = 0.5 * (k / costo) * 100;
  return desvioMaximoPP <= 0.05 ? Math.round(precio) : Math.round(precio * 100) / 100;
}

/* Precio promocional de Tiendanube: el precio de la app (el que deja la
   ganancia) es lo que paga el cliente, y el normal se infla para mostrarse
   tachado. `precio / (1 − descuento)` redondeado SIEMPRE hacia arriba ("Sin
   redondear" = al peso siguiente), así el descuento que se ve queda igual o un
   poco mayor al pedido. No entra en ninguna cuenta de ganancia.
   -> el precio tachado, o null si no hay precio o el descuento no tiene sentido. */
export function precioTachadoTN(precio, descuento, redondeo = 1) {
  const p = Number(precio) || 0;
  const d = Number(descuento) || 0;
  if (!(p > 0) || !(d > 0) || !(d < 1)) return null;
  const r = Number(redondeo) > 1 ? Number(redondeo) : 1;
  return Math.ceil(p / (1 - d) / r - 1e-9) * r;
}

/* Oferta REAL de Tiendanube (`perfume.ofertaTN = { descuento, desde }`): al
   revés que la promoción inflada de arriba, el tachado es el precio de
   Tiendanube de siempre (`precioTN`) y el cliente paga menos. El precio de
   oferta se redondea HACIA ABAJO al redondeo del canal, así el % que se ve en la
   tienda es igual o un poco mayor al anunciado, nunca menor.
   -> el precio de oferta, o null si no hay precio, el % no tiene sentido o no
   queda por debajo del normal. */
export function precioOfertaTN(precio, descuento, redondeo = 1) {
  const p = Number(precio) || 0;
  const d = Number(descuento) || 0;
  if (!(p > 0) || !(d > 0) || !(d < 1)) return null;
  const r = Number(redondeo) > 1 ? Number(redondeo) : 1;
  const oferta = Math.floor((p * (1 - d)) / r + 1e-9) * r;
  return oferta > 0 && oferta < p ? oferta : null;
}

/* El precio de oferta de un perfume, o null si no está en oferta. */
export const ofertaDeTN = (perfume, ajustesTN = {}) =>
  perfume?.ofertaTN ? precioOfertaTN(perfume.precioTN, perfume.ofertaTN.descuento, ajustesTN.redondeo ?? 1) : null;

/* Lo que paga de verdad el cliente en Tiendanube por un frasco (antes del
   descuento del medio de pago y de cupones): el de oferta si hay, si no el
   normal. Es la base para todo lo que se aplica DESPUÉS, como un cupón real. */
export const pagaEnTN = (perfume, ajustesTN = {}) => ofertaDeTN(perfume, ajustesTN) ?? (Number(perfume?.precioTN) || 0);

/* El descuento que se ve en la tienda con un precio tachado: 1 − precio ÷ tachado. */
export const descuentoVisto = (precio, tachado) =>
  Number(tachado) > 0 && Number(precio) > 0 ? 1 - Number(precio) / Number(tachado) : null;

/* El precio a publicar en un canal para que quede la MISMA ganancia que se
   hace vendiendo directo. Despeje de `precio·k − envío − costo = ganancia`. */
export function precioParaIgualar({ costo, ganancia, comision = 0, envio = 0, redondeo = 1 }) {
  const c = Number(costo) || 0;
  const k = 1 - (Number(comision) || 0);
  if (!(c > 0) || ganancia == null || !(k > 0)) return null;
  const precio = (c + ganancia + (Number(envio) || 0)) / k;
  return redondearPrecio(precio, { redondeo, k, costo: c });
}

/* El camino inverso de la venta directa: dado un margen, qué precio lo produce.

   Acá no hace falta el despeje de los pedidos: vender directo no tiene comisión
   ni envío a cargo del negocio, así que `margen = (precio − costo) / costo` se
   da vuelta solo.

   Redondea con `redondearPrecio` (sin comisión: k = 1). */
export function precioPublicoDesdeMargen(costo, margen, redondeo = 1) {
  const c = Number(costo) || 0;
  // `margen == null` va aparte: `Number(null)` es 0, y devolver el costo como
  // precio sería poner el margen en cero sin que nadie lo haya pedido.
  if (margen == null) return null;
  const m = Number(margen);
  if (!(c > 0) || !Number.isFinite(m)) return null;
  return Math.max(0, redondearPrecio(c * (1 + m), { redondeo, k: 1, costo: c }));
}

/* Lo mismo con una ganancia fija en pesos: `costo + ganancia`. La ganancia
   queda fija aunque cambie el costo (también si lo mueve el dólar): sube el
   costo, sube el precio. Mismo redondeo que el margen. */
export function precioPublicoDesdeGanancia(costo, ganancia, redondeo = 1) {
  const c = Number(costo) || 0;
  if (ganancia == null) return null;
  const g = Number(ganancia);
  if (!(c > 0) || !Number.isFinite(g)) return null;
  return Math.max(0, redondearPrecio(c + g, { redondeo, k: 1, costo: c }));
}

/* La banda de ganancia de la venta directa: `piso` y `techo` en pesos y
   `margen` en fracción. La ganancia es el margen sobre el costo, pero nunca
   menos que el piso ni más que el techo.

   Existe porque una ganancia fija sola deja el margen desparramado —con
   $30.000 parejos, un costo de $21.803 da 138% y uno de $69.831 da 43%— y un
   margen solo le deja demasiado poco a los baratos, que dan el mismo trabajo
   de empaquetar y despachar que los caros. El piso cubre eso y el techo evita
   que un perfume caro se vaya de precio.

   **No es un tipo de objetivo nuevo**: es la cuenta con la que se calcula la
   `gananciaObjetivo` que se le guarda a cada perfume al aplicar la banda. Por
   eso no la lee `objetivoDirecto()` ni el resolver. Una banda incompleta vale:
   sin piso no hay mínimo, sin techo no hay máximo.
   -> ganancia en pesos, o null si no hay costo o margen con qué contar. */
export function gananciaDeBanda(costo, banda) {
  const c = Number(costo) || 0;
  const m = Number(banda?.margen);
  if (!(c > 0) || !Number.isFinite(m)) return null;
  let g = c * m;
  const piso = Number(banda?.piso);
  const techo = Number(banda?.techo);
  if (Number.isFinite(piso) && piso > 0 && g < piso) g = piso;
  if (Number.isFinite(techo) && techo > 0 && g > techo) g = techo;
  return g;
}

/* El objetivo de la venta directa: ganancia fija en pesos (`gananciaObjetivo`)
   o margen (`margenObjetivo`). Si aparecieran los dos, manda la ganancia, igual
   que al resolver. `null` = precio a mano. Gemelo de `objetivoTN`. */
export function objetivoDirecto(perfume) {
  if (perfume?.gananciaObjetivo != null) return { ganancia: Number(perfume.gananciaObjetivo) };
  if (perfume?.margenObjetivo != null) return { margen: Number(perfume.margenObjetivo) };
  return null;
}

/* Qué precio hay que publicar en un canal para que quede ESE margen sobre el
   costo, después de la comisión y el envío. Es `precioParaIgualar` con la
   ganancia objetivo escrita como fracción del costo — la misma cuenta que
   alimenta el botón "=", con otro objetivo. */
export function precioDesdeMargenEnCanal({ costo, margen, comision = 0, envio = 0, redondeo = 1 }) {
  const c = Number(costo) || 0;
  if (!(c > 0) || margen == null || !Number.isFinite(Number(margen))) return null;
  return precioParaIgualar({ costo: c, ganancia: c * Number(margen), comision, envio, redondeo });
}

/* La lista del catálogo con el precio de venta ya despejado en los perfumes que
   tienen un margen clavado. Es el gemelo de `resolverPrecios()` para los pedidos,
   y existe por la misma razón: lo que se guarda, se exporta y va al PDF tiene que
   ser la lista resuelta, no el estado crudo.

   Devuelve **el mismo array** si no cambió ningún precio, así los `useMemo` de
   arriba no se invalidan y abrir la pantalla no dispara un guardado. */
export function resolverPreciosDelCatalogo(perfumes, ajustes = {}) {
  const comisionML = Number(ajustes.comisionML) || 0;
  const envioML = Number(ajustes.envioML) || 0;
  const cuotasML = ajustes.cuotasML ?? {};
  // Solo redondean los precios calculados: los puestos a mano no pasan por acá.
  const redondeoDirecto = ajustes.redondeoDirecto ?? 1;
  const redondeoML = ajustes.redondeoML ?? 1;
  let hubo = false;

  const resueltos = (perfumes ?? []).map((p) => {
    let salida = p;

    // Venta directa: margen o ganancia fija
    const directo = objetivoDirecto(p);
    if (directo) {
      const precio =
        directo.ganancia != null
          ? precioPublicoDesdeGanancia(p.costo, directo.ganancia, redondeoDirecto)
          : precioPublicoDesdeMargen(p.costo, directo.margen, redondeoDirecto);
      if (precio !== null && precio !== p.precioPublico) salida = { ...salida, precioPublico: precio };
    }

    // Un precio por plan clavado: cada publicación de ML se despeja sola.
    const objetivos = objetivosML(p);
    const planes = Object.keys(objetivos);
    if (planes.length) {
      const precios = preciosDePlanes(p);
      let nuevos = null;
      for (const clave of planes) {
        const plan = Number(clave);
        const comision = comisionML + (plan === 1 ? 0 : Number(cuotasML[plan]) || 0);
        const { ganancia, margen } = objetivos[clave];
        const canal = { costo: p.costo, comision, envio: envioML, redondeo: redondeoML };
        const precio =
          ganancia != null
            ? precioParaIgualar({ ...canal, ganancia })
            : precioDesdeMargenEnCanal({ ...canal, margen });
        if (precio === null || precio === (Number(precios[clave]) || 0)) continue;
        nuevos = { ...(nuevos ?? precios), [clave]: precio };
      }
      if (nuevos) salida = { ...salida, preciosML: nuevos };
    }

    /* Tiendanube: un solo precio, que deja el objetivo con la forma fijada o, sin
       ella, con la más cara. Si la fijada no aplica por mínimo, el precio queda.

       `precioDirecto` sale de `salida`, no de `p`: el objetivo de la venta directa
       se resolvió unas líneas arriba en este mismo `map`, y el precio que iguala
       tiene que encadenarse con ese, no con el que quedó en el estado crudo. */
    const objetivo = objetivoTN(p);
    if (objetivo && ajustes.tiendaNube) {
      const r = precioTiendaNubeDesdeObjetivo({
        costo: p.costo,
        precioDirecto: salida.precioPublico,
        ...objetivo,
        ajustesTN: ajustes.tiendaNube,
      });
      if (r && !r.noAplica && r.precio !== (Number(p.precioTN) || 0)) salida = { ...salida, precioTN: r.precio };
    }

    if (salida !== p) hubo = true;
    return salida;
  });

  return hubo ? resueltos : perfumes;
}

/* ============================================================
   Tiendanube.

   En Tiendanube hay UN precio de venta, pero el cliente elige cómo pagar y cada
   forma de pago se lleva una comisión distinta (y alguna, como la transferencia,
   viene con descuento). El precio tiene que dejar la ganancia pedida con la
   forma de pago que MÁS cuesta: con las demás se gana igual o más.

   · La comisión que se carga es la que muestra la pantalla del medio de pago,
     SIN IVA. El IVA (21%) va sobre la comisión: `real = comisión × 1,21`.
   · El costo por transacción de TIENDANUBE (2/1/0,7% según el plan, bonificado
     con Pago Nube) NO lleva IVA: el Centro de Ayuda ("¿Cómo se calculan los
     costos por transacción?") da 1% de $100 = $1, al lado de Mercado Pago
     "4,15% + IVA". Va por forma de pago (`forma.costoTN`, fracción) porque
     depende de la pasarela, más el general de `ajustesTN.comision`. Los dos se
     suman a la comisión sin IVA: `real = comisión × 1,21 + costo TN`.
   · Una forma con monto mínimo (6 cuotas desde $70.000) solo aplica si la
     compra —el precio con su descuento— llega a ese monto.
   · El envío gratis lo paga el negocio: entra en la cuenta, a diferencia del
     envío de Rosario de la venta directa.
   · El precio se redondea HACIA ARRIBA (a $1.000 por defecto): redondear para
     abajo dejaría la forma más cara apenas debajo de la ganancia pedida.
   ============================================================ */

export const IVA = 0.21;

/* Lo que cobra Tiendanube por transacción con esa forma: el general más el
   propio de la forma. Sin IVA. */
export const costoTNDeForma = (forma, ajustesTN = {}) =>
  (Number(ajustesTN.comision) || 0) + (Number(forma?.costoTN) || 0);

/* La percepción de INGRESOS BRUTOS que la pasarela suma a la factura de la
   comisión: actúa como agente de percepción, así que a la comisión le agrega el
   IVA Y un porcentaje más, calculado sobre el MISMO neto que el IVA (no sobre
   el neto con IVA). Es sobre la comisión que te cobran, NO sobre lo que
   vendiste: 3% de la comisión, no del precio.

   Medido en la venta real del Rayhaan Tropical Vibe (18/11/2026, 6 cuotas con
   Pago Nube): lo descontado dividido por la tasa publicada dio **1,24000 exacto
   en las dos líneas por separado** —procesamiento 3,49% y financiación 21,00%—,
   o sea IVA 21% + 3% de percepción, y el detalle de Tiendanube lo confirma al
   pie de la letra ("Incluye IVA + percepción IIBB" en las dos). Va aparte de la
   comisión a propósito: en cada forma se sigue viendo la tasa que publica la
   pasarela, que es la referencia, y la percepción vale para todas.

   Se cuenta como costo porque Franco es MONOTRIBUTISTA: no descuenta crédito
   fiscal de IVA. Para un responsable inscripto esto estaría mal —el IVA y la
   percepción vuelven— y habría que revisar también el 1,21 de siempre.

   Ausente o 0 = como antes: abrir la app no reprecia nada. */
export const percepcionesTN = (ajustesTN = {}) => Number(ajustesTN.percepciones) || 0;

/* La percepción de UNA forma de pago: la suya si la tiene (`forma.percepcion`,
   fracción, 0 incluido), si no la general de la tienda. No es pareja entre
   pasarelas: la venta del Lattafa Mayar (01/12/2026, Billetera Virtual con
   Mercado Pago) cobró 3,46% × 1,21 —solo IVA—, mientras las dos de Pago Nube
   dieron 1,24. Sin la clave = la general, así que abrir no reprecia nada. */
export function percepcionDeForma(forma, ajustesTN = {}) {
  const propia = forma?.percepcion;
  return propia === undefined || propia === null ? percepcionesTN(ajustesTN) : Number(propia) || 0;
}

/* La RETENCIÓN de Ingresos Brutos que la pasarela le descuenta al cobro
   (`forma.retencion`, fracción). Al revés que la percepción, va sobre TODO lo
   que paga el cliente, no sobre la comisión, y no lleva IVA. Medida en la misma
   venta del Mayar: Mercado Pago retuvo $919,20 sobre $61.280 = 1,5% ("Retención
   Impuesto Ingresos Brutos por falta de alta Santiago del Estero"). Depende de
   la provincia del comprador, así que es una estimación: el número que se carga
   es el lado seguro. Se cuenta como costo porque, sin alta en esa provincia, no
   se recupera. Ausente o 0 = nada. */
export const retencionDeForma = (forma) => Math.max(0, Number(forma?.retencion) || 0);

/* La comisión real de una forma de pago: la suya con IVA y percepción, más el
   costo por transacción de Tiendanube (sin IVA), más la retención sobre el
   cobro. Es una tasa sobre lo que paga el cliente: todo lo que la pasarela y
   Tiendanube descuentan de cada peso cobrado. */
export function comisionRealTN(forma, ajustesTN = {}) {
  return (
    (Number(forma.comision) || 0) * (1 + IVA + percepcionDeForma(forma, ajustesTN)) +
    costoTNDeForma(forma, ajustesTN) +
    retencionDeForma(forma)
  );
}

const aplicaTN = (forma, precio) => {
  const minimo = Number(forma.minimo) || 0;
  return minimo <= 0 || precio * (1 - (Number(forma.descuento) || 0)) >= minimo;
};

/* Si el envío gratis sale gratis en esta compra. `envioGratisDesde` es la compra
   mínima para que lo pague el negocio; 0 o ausente = siempre gratis, que es lo
   de siempre. Es la ÚNICA definición de "¿califica?" de toda la app.

   Se mide contra el SUBTOTAL: el precio publicado por las unidades, con la promo
   por cantidad aplicada, ANTES del cupón y ANTES del descuento del medio de
   pago. El descuento del medio de pago no puede ser la base — en el orden de
   prioridad del Centro de Ayuda el envío gratis va 4° y ese descuento 5°, y se
   elige en el checkout después de calcular el envío—; así que el que paga por
   transferencia mira el mismo monto que los demás. Del cupón (3°) la ayuda no
   dice nada, así que se toma la base MÁS ALTA, que es la pesimista: el carrito
   califica más seguido, el envío lo paga el negocio más seguido y el monto que
   sugiere la calculadora queda del lado seguro. Si algún día se confirma que
   Tiendanube mide con el cupón ya restado, se cambia acá y en ningún otro lado.
   -> { envio, desde, califica, aplicado } */
export function envioDelCarrito(ajustesTN = {}, subtotal = 0) {
  const envio = Number(ajustesTN.envioGratis) || 0;
  const desde = Number(ajustesTN.envioGratisDesde) || 0;
  const califica = desde <= 0 || subtotal >= desde;
  return { envio, desde, califica, aplicado: califica ? envio : 0 };
}

/* Qué deja un precio con cada forma de pago.
   `define` es la forma que aplica y deja MENOS: la que manda en el precio.
   El margen es esa ganancia sobre el costo, así se compara de igual a igual con
   el de la venta directa y el de cada plan de ML.

   `cupon` simula un cupón de Tiendanube (`{ porcentaje, monto, combinable }`,
   fracción, pesos y si se combina con el descuento del medio de pago). Vale para
   TODAS las formas de pago. Sigue el orden de la ayuda de Tiendanube ("reglas
   para combinar descuentos"): el cupón va 3° y se aplica sobre el subtotal; el
   descuento por medio de pago va 5°, "el último en la cadena":
   · primero el cupón (% y $) sobre el precio;
   · después, si es combinable, el descuento de la forma sobre lo que quedó. Así
     los % se acumulan multiplicando (10% y después 25% = 32,5%);
   · si NO es combinable, el medio de pago pierde su descuento: según esa misma
     ayuda, el de medio de pago "solo aplica si los anteriores son combinables".
   El mínimo de una forma se mide contra la compra ya con el cupón. Sin cupón el
   resultado es el de siempre: el cupón no toca ningún precio.

   `cupon.minimo` es el `min_price` de un cupón real: si la compra no llega, el
   cupón no aplica (`cuponAplica: false`) y todo sigue como sin cupón.

   `carrito` simula una promoción por cantidad (`{ unidades, descuento }`: 2x1 =
   2 unidades al 0,5; 3x2 = 3 al 1/3; progresivo = N al %). Va 2° en el orden de
   la ayuda ("¿Cómo funcionan las promociones…?"), sobre el precio y antes del
   cupón. Se cuenta el carrito ENTERO: el envío gratis se paga una vez y los
   mínimos se miden contra el total. `ganancia` es la del carrito y
   `gananciaPorUnidad` la parte de cada frasco; con una unidad son lo mismo. */
export function analisisTiendaNube({ costo, precio, ajustesTN = {}, cupon, formaId, carrito }) {
  const unidades = Math.max(1, Math.floor(Number(carrito?.unidades) || 1));
  const dCantidad = Math.min(0.99, Math.max(0, Number(carrito?.descuento) || 0));
  const c = (Number(costo) || 0) * unidades;
  const p = Number(precio) || 0;
  const tn = Number(ajustesTN.comision) || 0;
  // La promo por cantidad va primero, sobre el precio de cada unidad.
  const subtotal = p * unidades * (1 - dCantidad);
  /* El envío solo lo paga el negocio si la compra llega al monto mínimo; abajo
     lo paga el cliente y no entra en la cuenta. Queda fuera de `paga` y `llega`:
     el cliente no lo paga, sale de lo que llega. */
  const { envio, desde: umbralEnvio, califica: envioCalifica, aplicado: envioAplicado } =
    envioDelCarrito(ajustesTN, subtotal);
  /* Cuando el envío lo paga el CLIENTE, entra en el total que se cobra, y la
     pasarela y el costo por transacción de Tiendanube se calculan sobre todo
     ese total (Centro de Ayuda: "sobre el total de la orden, incluyendo el
     envío"). El envío en sí es plata del correo, pero la comisión sobre él sale
     de lo tuyo. Se estima con el mismo `envioGratis` (el envío más caro: queda
     del lado seguro) y una vez por carrito. Con envío gratis no hay: el envío no
     figura en la orden. */
  const envioCliente = envioCalifica ? 0 : envio;
  const cuponPct = Math.min(1, Math.max(0, Number(cupon?.porcentaje) || 0));
  const cuponMonto = Math.max(0, Number(cupon?.monto) || 0);
  const cuponMinimo = Math.max(0, Number(cupon?.minimo) || 0);
  const cuponAplica = subtotal >= cuponMinimo;
  const conCupon = cuponAplica && (cuponPct > 0 || cuponMonto > 0);
  const combinable = cupon?.combinable !== false;
  // Después el cupón, sobre el subtotal.
  const conElCupon = conCupon ? Math.max(0, subtotal * (1 - cuponPct) - cuponMonto) : subtotal;

  const formas = (ajustesTN.formas ?? []).map((forma) => {
    const descuento = Number(forma.descuento) || 0;
    // La comisión de la pasarela lleva IVA y percepción; el costo de Tiendanube, no.
    const pasarela = Number(forma.comision) || 0;
    const base = pasarela + tn + (Number(forma.costoTN) || 0);
    const real = comisionRealTN(forma, ajustesTN);
    // Después, el descuento del medio de pago —si se combina con el cupón—.
    const aplicaDescuento = !conCupon || combinable;
    const paga = conElCupon * (1 - (aplicaDescuento ? descuento : 0));
    const valida = descuento < 1 && real < 1;
    const minimo = Number(forma.minimo) || 0;
    const aplica = minimo <= 0 || paga >= minimo;
    const comision = paga * base;
    const iva = paga * pasarela * IVA;
    /* La percepción de IIBB va sobre el MISMO neto que el IVA. Se desglosa
       aparte para que el detalle la muestre, pero el total tiene que dar
       `paga * real`: si acá se olvida un sumando, `tasaReal` dice una cosa y
       lo que descuenta dice otra. Ya pasó. */
    const percepcion = paga * pasarela * percepcionDeForma(forma, ajustesTN);
    // La retención de IIBB va sobre todo el cobro, sin IVA.
    const retencion = paga * retencionDeForma(forma);
    const llega = paga - comision - iva - percepcion - retencion;
    // La comisión total de la forma, con IVA y costo TN, sobre el envío del cliente.
    const comisionEnvio = envioCliente * real;
    return {
      forma,
      valida,
      aplica,
      // false cuando un cupón no combinable le saca su descuento a la forma.
      conDescuento: aplicaDescuento && descuento > 0,
      minimo: Number(forma.minimo) || 0,
      paga,
      comision,
      iva,
      percepcion,
      retencion,
      total: comision + iva + percepcion + retencion,
      tasaBase: base,
      tasaReal: real,
      llega,
      comisionEnvio,
      ganancia: c > 0 && p > 0 ? llega - c - envioAplicado - comisionEnvio : null,
      gananciaPorUnidad: c > 0 && p > 0 ? (llega - c - envioAplicado - comisionEnvio) / unidades : null,
    };
  });

  let define = -1;
  formas.forEach((f, i) => {
    if (!f.valida || !f.aplica || f.ganancia === null) return;
    if (define < 0 || f.ganancia < formas[define].ganancia) define = i;
  });
  const ganancia = define < 0 ? null : formas[define].ganancia;
  /* `manda`: la forma contra la que se mide el objetivo — la fijada si existe y
     aplica, si no la que menos deja. `define` sigue siendo la que menos deja. */
  const fija = indiceFormaTN(formaId, ajustesTN);
  const manda = fija >= 0 && formas[fija].valida && formas[fija].aplica && formas[fija].ganancia !== null ? fija : define;
  const gananciaManda = manda < 0 ? null : formas[manda].ganancia;
  return {
    formas,
    define,
    ganancia,
    margen: ganancia === null ? null : ganancia / c,
    manda,
    gananciaManda,
    margenManda: gananciaManda === null ? null : gananciaManda / c,
    unidades,
    gananciaPorUnidad: ganancia === null ? null : ganancia / unidades,
    subtotal,
    cuponAplica,
    /* `envio` es lo que cuesta el envío y `envioAplicado` lo que se descontó: la
       pantalla necesita los dos para poder decir "acá lo paga el cliente". */
    envio,
    umbralEnvio,
    envioAplicado,
    envioCliente,
    envioCalifica,
  };
}

/* ---------- Cupones reales de Tiendanube (API "Coupons" 2025-03) ---------- */

/* Un cupón de la API, en lo que entiende `analisisTiendaNube`. El de envío
   gratis no cambia la cuenta: la app ya supone que el envío lo paga el negocio.
   -> { porcentaje, monto, combinable, minimo } */
export function cuponDeTiendanube(c) {
  const valor = Number(c?.value) || 0;
  return {
    porcentaje: c?.type === "percentage" ? Math.min(1, valor / 100) : 0,
    monto: c?.type === "absolute" ? valor : 0,
    combinable: c?.combines_with_other_discounts !== false,
    minimo: Number(c?.min_price) || 0,
  };
}

/* ¿Vale hoy? -> "vigente" | "desactivado" | "por empezar" | "vencido" | "agotado" */
export function estadoDeCupon(c, hoy = new Date()) {
  if (c?.valid === false || c?.deleted_at) return "desactivado";
  const t = hoy.getTime();
  /* Una fecha sin hora ("2026-10-23") es un día en hora local: `new Date()` la
     leería como medianoche UTC, que en Argentina es el día anterior a la noche.
     El inicio vale desde las 0:00 y el fin hasta las 23:59 de ese día. */
  const fecha = (v, finDelDia) => {
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return new Date(v).getTime();
    return finDelDia ? new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59, 999).getTime() : new Date(+m[1], +m[2] - 1, +m[3]).getTime();
  };
  if (c?.start_date && fecha(c.start_date, false) > t) return "por empezar";
  if (c?.end_date && fecha(c.end_date, true) < t) return "vencido";
  if (c?.max_uses != null && Number(c.used) >= Number(c.max_uses)) return "agotado";
  return "vigente";
}

/* ¿Le aplica el cupón a este perfume? Por producto vinculado o por sus
   categorías. -> "si" | "no" | "no se sabe" (restringido y sin vincular, o el
   producto no vino en la lista). */
export function aQuienAplica(c, perfume, productosTN = []) {
  const ids = (lista) => (lista ?? []).map((x) => String(typeof x === "object" ? x.id : x));
  const productos = ids(c?.products);
  const categorias = ids(c?.categories);
  if (!productos.length && !categorias.length) return "si";
  const pid = perfume?.publicacionTN?.productId;
  if (pid == null) return "no se sabe";
  if (productos.length) return productos.includes(String(pid)) ? "si" : "no";
  const producto = productosTN.find((p) => String(p.id) === String(pid));
  if (!producto) return "no se sabe";
  return (producto.categorias ?? []).some((cat) => categorias.includes(String(cat))) ? "si" : "no";
}

/* Qué pasa con cada perfume si usan el cupón, pagando con la forma que menos
   deja. Solo los que tienen precio y costo. -> { filas, pierden, peor, noSeSabe }
   · filas: [{ perfume, ganancia, sinCupon, aplicaMinimo, formas, define }] de
     peor a mejor; `formas` es la ganancia con y sin el cupón en cada forma de
     pago (null si no aplica), y `define` el índice de la que menos deja. */
export function impactoDeCupon(c, perfumes, ajustesTN, productosTN = []) {
  const cupon = cuponDeTiendanube(c);
  const filas = [];
  const noSeSabe = [];
  for (const p of perfumes ?? []) {
    // Un cupón real se aplica sobre lo que paga: con oferta, sobre el promocional.
    const precio = pagaEnTN(p, ajustesTN);
    if (!(Number(p.costo) > 0) || !(precio > 0)) continue;
    const alcance = aQuienAplica(c, p, productosTN);
    if (alcance === "no") continue;
    if (alcance === "no se sabe") {
      noSeSabe.push(p);
      continue;
    }
    const con = analisisTiendaNube({ costo: p.costo, precio, ajustesTN, cupon });
    const sin = analisisTiendaNube({ costo: p.costo, precio, ajustesTN });
    if (con.ganancia === null) continue;
    // Cada forma por separado: un cupón no combinable le saca el descuento a
    // algunas y se lo deja a otras, así que no se mueven todas igual.
    const ganDe = (f) => (f.valida && f.aplica ? f.ganancia : null);
    const formas = con.formas.map((f, i) => ({ nombre: f.forma.nombre, ganancia: ganDe(f), sinCupon: ganDe(sin.formas[i]) }));
    filas.push({ perfume: p, ganancia: con.ganancia, sinCupon: sin.ganancia, aplicaMinimo: con.cuponAplica, formas, define: con.define });
  }
  filas.sort((a, b) => a.ganancia - b.ganancia);
  return { filas, pierden: filas.filter((f) => f.ganancia < 0).length, peor: filas[0] ?? null, noSeSabe };
}

/* El precio que deja `margen` sobre el costo con la forma de pago más cara.

     necesario = (costo + envío + ganancia) ÷ ((1 − descuento) × (1 − comisión real))

   y el precio es el mayor de las formas que aplican, redondeado hacia arriba.
   Los mínimos se resuelven iterando: primero sin las formas con mínimo, después
   se suman las que lo cumplen con ese precio y se recalcula hasta que no cambie.
   Devuelve `{ precio, define }` o null si no hay cuenta posible. */
export function precioTiendaNubeDesdeMargen({ costo, margen, ajustesTN = {} }) {
  return precioTiendaNubeDesdeObjetivo({ costo, margen, ajustesTN });
}

/* El objetivo de un perfume en Tiendanube: margen (fracción del costo), ganancia
   fija en pesos, o igualar lo que paga una forma al precio de venta directa,
   medido contra una forma de pago (`formaTN`) o, sin ella, contra la que menos
   deja. `null` si el perfume tiene el precio a mano.

   Igualar va primero porque los tres se excluyen: al fijar uno se borran los
   otros. Necesita la forma sí o sí —igualar "la que menos deja" no significa
   nada—, así que sin `formaTN` no hay objetivo y el precio queda a mano. */
export function objetivoTN(perfume) {
  if (perfume?.igualarDirectoTN && perfume?.formaTN != null)
    return { igualarDirecto: true, formaId: perfume.formaTN };
  if (perfume?.gananciaTN != null) return { ganancia: Number(perfume.gananciaTN), formaId: perfume.formaTN ?? null };
  if (perfume?.margenTN != null) return { margen: Number(perfume.margenTN), formaId: perfume.formaTN ?? null };
  return null;
}

/* La forma fijada, si todavía existe en los ajustes: borrada, se vuelve sola a
   medir contra la que menos deja. -> índice o -1. */
export const indiceFormaTN = (formaId, ajustesTN = {}) =>
  formaId == null ? -1 : (ajustesTN.formas ?? []).findIndex((f) => f.id === formaId);

/* El precio a publicar para que UNA forma de pago le cobre al cliente lo mismo
   que la venta directa.

   Nace de un problema concreto: el precio de Tiendanube se publica inflado para
   absorber la comisión y el envío gratis, así que el que mira la tienda y elige
   transferencia ve un número más alto que el precio directo, pregunta por fuera
   y compra directo. La tienda queda como la opción cara.

     precio = precioPublico ÷ (1 − descuento de la forma)

   La comisión NO entra en el despeje: no la paga el cliente, sale de lo que
   llega. Por eso este precio es más bajo que el del margen clavado y la ganancia
   también: la comisión y el envío gratis se comen la diferencia. Es la decisión
   que se está tomando, y la pantalla la muestra al lado de la ganancia directa.

   Redondea HACIA ARRIBA como todo el resto de la app, así que el cliente de esa
   forma paga lo mismo o unos pesos más que comprando directo — nunca menos.
   Devuelve `{ precio, define }`, `{ ..., noAplica: true }` si la forma tiene
   monto mínimo y el precio no llega, o null si no hay cuenta posible (sin precio
   directo, forma inexistente, o descuento/comisión al 100%). */
export function precioTNParaIgualarPago({ precioDirecto, costo, formaId, ajustesTN = {} }) {
  const objetivo = Number(precioDirecto) || 0;
  const i = indiceFormaTN(formaId, ajustesTN);
  if (!(objetivo > 0) || i < 0) return null;
  const forma = (ajustesTN.formas ?? [])[i];
  const d = Number(forma.descuento) || 0;
  const real = comisionRealTN(forma, ajustesTN);
  if (!(d < 1) || !(real < 1)) return null;
  const redondeo = Number(ajustesTN.redondeo) > 0 ? Number(ajustesTN.redondeo) : 1;
  const base = Number(costo) > 0 ? Number(costo) : objetivo;
  const precio = redondearPrecio(objetivo / (1 - d), { redondeo, k: (1 - d) * (1 - real), costo: base });
  return aplicaTN(forma, precio) ? { precio, define: i } : { precio, define: i, noAplica: true };
}

/* Como `precioTiendaNubeDesdeMargen`, con la ganancia en pesos como alternativa
   al margen y una forma de pago opcional contra la que medir:

     objetivo = costo + envío + (ganancia ?? costo × margen)

   · Sin forma (o con una que ya no existe): la de siempre, la forma que más
     cuesta manda.
   · Con forma: `precio = objetivo ÷ k` de ESA forma, mismo redondeo hacia
     arriba. Si tiene mínimo y el precio no llega, esa forma no aplica: devuelve
     `{ precio, define, noAplica: true }` y el precio no se usa.
   · Con `igualarDirecto`: no hay margen ni ganancia que despejar, el objetivo es
     lo que paga el cliente. Delega en `precioTNParaIgualarPago`, así el resolver
     y el popup siguen entrando por una sola puerta.

   Con envío gratis A PARTIR DE UN MONTO el despeje es a DOS TRAMOS. La ganancia
   como función del precio crece, da un salto hacia abajo de `envio` justo en el
   monto, y vuelve a crecer; así que hasta dos precios cumplen el objetivo y se
   quiere el más chico. `sin` es el precio que lo cumple suponiendo que el
   cliente paga el envío: si no llega al monto, la suposición se cumple sola y
   es el mínimo posible. Si llega, el envío lo paga el negocio y hay que sumarlo
   (`con`, que también llega al monto porque el redondeo es monótono). No hay
   caso imposible. El test va contra el precio YA REDONDEADO: el redondeo es
   HACIA ARRIBA y un precio crudo de $99.600 con redondeo $1.000 se publica en
   $100.000 y cruzaría un monto de $100.000 sin que nada lo avise.
   Devuelve `{ precio, define }` o null si no hay cuenta posible. */
export function precioTiendaNubeDesdeObjetivo({
  costo,
  margen,
  ganancia,
  igualarDirecto,
  precioDirecto,
  formaId,
  ajustesTN = {},
}) {
  if (igualarDirecto) return precioTNParaIgualarPago({ precioDirecto, costo, formaId, ajustesTN });
  const c = Number(costo) || 0;
  const extra = ganancia != null ? Number(ganancia) : margen != null ? c * Number(margen) : NaN;
  if (!(c > 0) || !Number.isFinite(extra)) return null;
  const formas = ajustesTN.formas ?? [];
  if (!formas.length) return null;

  const redondeo = Number(ajustesTN.redondeo) > 0 ? Number(ajustesTN.redondeo) : 1;
  const k = formas.map(
    (f) => (1 - (Number(f.descuento) || 0)) * (1 - comisionRealTN(f, ajustesTN))
  );
  if (k.some((x) => !(x > 0))) return null;

  const fija = indiceFormaTN(formaId, ajustesTN);

  /* Abajo del monto el envío lo paga el cliente y cada forma deja además su
     comisión sobre ese envío: el objetivo de cada forma suma eso. */
  const { envio: envioTN } = envioDelCarrito(ajustesTN);
  const despejar = (objetivoBase, conComisionEnvio = false) => {
    const objetivoDe = (i) => objetivoBase + (conComisionEnvio ? envioTN * comisionRealTN(formas[i], ajustesTN) : 0);
    if (fija >= 0) {
      const precio = redondearPrecio(objetivoDe(fija) / k[fija], { redondeo, k: k[fija], costo: c });
      return aplicaTN(formas[fija], precio) ? { precio, define: fija } : { precio, define: fija, noAplica: true };
    }

    const precioCon = (activas) => {
      let necesario = 0;
      let define = -1;
      k.forEach((x, i) => {
        if (!activas[i]) return;
        const p = objetivoDe(i) / x;
        if (p > necesario) {
          necesario = p;
          define = i;
        }
      });
      if (define < 0) return { precio: 0, define };
      // El mismo redondeo que directo y ML, con el `k` de la forma que manda.
      return { precio: redondearPrecio(necesario, { redondeo, k: k[define], costo: c }), define };
    };

    let activas = formas.map((f) => !((Number(f.minimo) || 0) > 0));
    let r = precioCon(activas);
    for (let vuelta = 0; vuelta < 10; vuelta++) {
      const siguientes = formas.map((f) => aplicaTN(f, r.precio));
      if (siguientes.every((v, i) => v === activas[i])) break;
      activas = siguientes;
      r = precioCon(activas);
    }
    if (r.define < 0) return null;
    return r;
  };

  const { envio, desde } = envioDelCarrito(ajustesTN);
  // Sin monto mínimo (o sin envío) el camino es el de siempre, bit por bit.
  if (!(desde > 0) || !(envio > 0)) return despejar(c + envio + extra);

  const sin = despejar(c + extra, true);
  // `envioAlCliente`: este precio no llega al monto, así que el envío lo paga el
  // cliente y la ganancia pedida queda entera.
  if (sin && !sin.noAplica && sin.precio < desde) return { ...sin, envioAlCliente: true };
  return despejar(c + envio + extra);
}

/* Qué planes de pago se publican: un pago siempre, más los que tengan comisión
   cargada. Un plan en 0% no es una opción de publicación, así que no ocupa
   columna; cargarle la comisión a 3 cuotas hace aparecer su bloque solo. */
export function planesPublicables(cuotas = {}) {
  const conComision = Object.entries(cuotas)
    .filter(([, comision]) => (Number(comision) || 0) > 0)
    .map(([plan]) => Number(plan))
    .filter((plan) => plan > 1)
    .sort((a, b) => a - b);
  return [1, ...conComision];
}

/* Los márgenes clavados por plan. Campo nuevo y sin historia: lo que no esté
   acá es un plan con el precio puesto a mano. */
export function margenesDePlanes(perfume) {
  return perfume?.margenesML ?? {};
}

/* El objetivo de cada plan fijado: `{ plan: {ganancia} | {margen} }`. La
   ganancia en pesos vive en `gananciasML`, mapa gemelo de `margenesML`, y si
   aparecieran los dos manda ella, igual que en `objetivoDirecto`. Un plan que
   no está acá tiene el precio a mano. */
export function objetivosML(perfume) {
  const salida = {};
  for (const [plan, margen] of Object.entries(margenesDePlanes(perfume)))
    if (margen != null) salida[plan] = { margen: Number(margen) };
  for (const [plan, ganancia] of Object.entries(perfume?.gananciasML ?? {}))
    if (ganancia != null) salida[plan] = { ganancia: Number(ganancia) };
  return salida;
}

/* El precio guardado de un plan. Los perfumes de antes tenían un único
   `precioML`: se lee como el precio de un pago. La conversión es en memoria —
   el archivo recién cambia de forma cuando el usuario toca algo del catálogo. */
export function preciosDePlanes(perfume) {
  if (perfume?.preciosML) return perfume.preciosML;
  return perfume?.precioML > 0 ? { 1: perfume.precioML } : {};
}

/* Los canales de un perfume del catálogo.

   En Mercado Libre no hay "un" precio: hay una publicación por opción de pago y
   cada una con la suya, porque ML cobra una comisión extra por cuotas sobre el
   precio publicado. Por eso `ml` es una lista, una entrada por plan, y no un
   resultado solo.

   `envioLocal` sale por un lado aparte a propósito: `precioConEnvio` es lo que se
   le cotiza al cliente con entrega, y no entra en ninguna cuenta. */
export function analisisDePrecio({
  costo,
  precioPublico,
  perfume,
  comisionML,
  envioML,
  envioLocal = 0,
  cuotasML = {},
  planes,
  redondeoML = 1,
  promosPorPlan = {},
}) {
  const c = Number(costo) || 0;
  const p = Number(precioPublico) || 0;
  const envioDirecto = Number(envioLocal) || 0;

  // Vender directo no tiene comisión ni envío a cargo del negocio: es la misma
  // cuenta de siempre.
  const directo = resultadoDeCanal({ costo: c, precio: p });

  const precios = preciosDePlanes(perfume);
  const objetivos = objetivosML(perfume);
  const ml = (planes ?? planesPublicables(cuotasML)).map((plan) => {
    const comision = (Number(comisionML) || 0) + (plan === 1 ? 0 : Number(cuotasML[plan]) || 0);
    const precio = Number(precios[plan]) || 0;
    /* La promo que ML tiene puesta hoy en la publicación de este plan, si la hay,
       con su propia ganancia. Va como un dato más y no reemplaza nada: la
       `ganancia`, el `margen` y el `sugerido` del plan siguen siendo los del
       precio de lista, que es lo que compara planes y lo que usan el `=` y los
       márgenes clavados. */
    const puesta = promosPorPlan[plan] ?? null;
    const promo =
      puesta && puesta.paga > 0
        ? {
            ...puesta,
            ...resultadoDeCanal({
              costo: c,
              precio: puesta.paga,
              comision,
              envio: envioML,
              recibe: puesta.recibe,
            }),
          }
        : null;
    return {
      plan,
      precio,
      comision,
      promo,
      // Fijado = el precio de este plan lo manda el margen o la ganancia, no la mano.
      margenObjetivo: objetivos[plan]?.margen ?? null,
      gananciaObjetivo: objetivos[plan]?.ganancia ?? null,
      ...resultadoDeCanal({ costo: c, precio, comision, envio: envioML }),
      // A cuánto publicar EN ESTE PLAN para ganar lo mismo que vendiendo directo.
      sugerido: precioParaIgualar({
        costo: c,
        ganancia: directo.ganancia,
        comision,
        envio: envioML,
        redondeo: redondeoML,
      }),
    };
  });

  return {
    directo: {
      ...directo,
      // Una suma, no una cuenta. Vale solo si hay precio y hay envío cargado.
      precioConEnvio: p > 0 && envioDirecto > 0 ? p + envioDirecto : null,
    },
    ml,
  };
}
