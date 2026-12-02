import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, X, ChevronDown } from "lucide-react";
import { CampoProtegido } from "./CampoProtegido";
import { NumberCell } from "./NumberCell";
import {
  analisisTiendaNube,
  aQuienAplica,
  comisionRealTN,
  cuponDeTiendanube,
  estadoDeCupon,
  indiceFormaTN,
  IVA,
  objetivoTN,
  percepcionDeForma,
  precioOfertaTN,
  precioTiendaNubeDesdeObjetivo,
  resultadoDeCanal,
  retencionDeForma,
} from "./precios";
import { pctSinMiles } from "./numeros";

/* ============================================================
   Tiendanube en el catálogo: la caja de ajustes (con las formas de pago) y el
   panel con el detalle de un precio. Las cuentas viven en `precios.js`.
   ============================================================ */

export const pesos = (n) =>
  new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 0,
  }).format(Number.isFinite(n) ? n : 0);

/* Un cupón de Tiendanube dicho en palabras: qué descuenta, y sus condiciones. */
export const describirCupon = (c) =>
  c.type === "percentage" ? `−${Number(c.value)}%` : c.type === "absolute" ? `−${pesos(Number(c.value))}` : "envío gratis";

export function condicionesDeCupon(c) {
  const partes = [];
  if (Number(c.min_price) > 0) partes.push(`desde ${pesos(Number(c.min_price))}`);
  if (c.first_consumer_purchase) partes.push("solo primera compra");
  if (c.max_uses != null) partes.push(`${Number(c.used) || 0} de ${c.max_uses} usos`);
  if (c.products?.length) partes.push(`${c.products.length} producto${c.products.length === 1 ? "" : "s"}`);
  if (c.categories?.length) partes.push(`${c.categories.length} categoría${c.categories.length === 1 ? "" : "s"}`);
  if (c.end_date) partes.push(`hasta ${String(c.end_date).slice(0, 10).split("-").reverse().join("/")}`);
  partes.push(c.combines_with_other_discounts === false ? "no combina" : "combina");
  return partes.join(" · ");
}

const porcentaje = (fraccion) =>
  `${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2, useGrouping: false }).format(
    (fraccion || 0) * 100
  )}%`;

const REDONDEOS = [
  { valor: 1, texto: "Sin redondear" },
  { valor: 100, texto: "$100" },
  { valor: 500, texto: "$500" },
  { valor: 1000, texto: "$1.000" },
];

const rotulo = (texto) => (
  <span className="k-col mb-1 block" style={{ color: "var(--humo)" }}>
    {texto}
  </span>
);

/* "Redondear arriba a", el mismo en los tres canales. Solo toca los precios que
   salen de una cuenta (margen clavado y `=`); los puestos a mano, nunca. */
export function SelectorRedondeo({ valor, onCambiar }) {
  return (
    <label
      className="block"
      title="Solo redondea los precios calculados (margen clavado y =). Los que pusiste a mano no cambian."
    >
      {rotulo("Redondear arriba a")}
      <select
        value={valor || 1}
        onChange={(e) => onCambiar(Number(e.target.value))}
        className="k-num rounded-[3px] border px-1.5 py-[5px] text-[12.5px]"
        style={{ background: "var(--papel)", borderColor: "var(--linea)", color: "var(--tinta)" }}
      >
        {REDONDEOS.map((r) => (
          <option key={r.valor} value={r.valor}>
            {r.texto}
          </option>
        ))}
      </select>
    </label>
  );
}

/* La caja de ajustes del canal. Las formas de pago se despliegan aparte: son
   una lista de cuatro renglones y cerrada no le roba altura a la tabla.

   Todo lo que se tipea va detrás de un doble clic (`CampoProtegido`): cada uno
   de estos números mueve el precio de todos los perfumes con margen clavado.
   Quitar una forma de pago pide confirmación, por la misma razón. */
export function AjustesTiendaNube({ tn, onCambiar, onConfirmar, categorias = null }) {
  const [abierto, setAbierto] = useState(false);
  // La forma recién agregada nace con el nombre abierto para escribir.
  const [recienCreada, setRecienCreada] = useState(null);
  const formas = tn.formas ?? [];
  const cambiar = (campos) => onCambiar({ ...tn, ...campos });
  const cambiarForma = (id, campos) =>
    cambiar({ formas: formas.map((f) => (f.id === id ? { ...f, ...campos } : f)) });

  return (
    <div
      className="rounded-[4px] border px-3 py-2.5"
      style={{ background: "var(--zona-tn)", borderColor: "var(--zona-tn-honda)" }}
    >
      <span className="k-col mb-2 block" style={{ color: "var(--tinta)" }}>
        Tiendanube
      </span>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="block">
          {rotulo("Envio gratis")}
          <div className="w-[104px]">
            <CampoProtegido
              valor={tn.envioGratis || 0}
              onCambiar={(v) => cambiar({ envioGratis: v })}
              mostrar={pesos}
              etiqueta="el envio gratis"
            />
          </div>
        </div>
        {/* Desde qué compra lo paga el negocio. 0 = siempre, lo de siempre. El
            monto se elige con la banda "Elegir el monto del envio gratis", que
            lo tantea sin tocar este ajuste: acá cada tecla repreciaría todo. */}
        <div className="block">
          {rotulo("...a partir de")}
          <div className="w-[104px]">
            <CampoProtegido
              valor={tn.envioGratisDesde || 0}
              onCambiar={(v) => cambiar({ envioGratisDesde: Math.max(0, v) })}
              mostrar={(v) => (Number(v) > 0 ? pesos(v) : "siempre")}
              etiqueta="desde que monto el envio es gratis"
            />
          </div>
        </div>
        <div className="block" title="Costo por transaccion de Tiendanube para todas las formas de pago. No lleva IVA. Si depende de la forma (con Pago Nube esta bonificado), cargalo en la columna Costo TN de cada forma.">
          {rotulo("Comision TN")}
          <div className="w-[88px]">
            <CampoProtegido
              valor={+((tn.comision || 0) * 100).toFixed(2)}
              onCambiar={(v) => cambiar({ comision: v / 100 })}
              mostrar={(v) => porcentaje((v || 0) / 100)}
              suffix="%"
              etiqueta="la comision de Tiendanube"
            />
          </div>
        </div>
        {/* Va aparte de la comision de cada forma a proposito: en la forma se
            ve la tasa que publica la pasarela, que es la referencia, y esto lo
            agrega Tiendanube en la factura para todas por igual. */}
        <div className="block" title="Lo que Tiendanube suma a la factura de la comision ademas del IVA, porque actua como agente de percepcion. Se calcula sobre el mismo neto que el IVA. En una venta real de 6 cuotas con Pago Nube dio 3%: lo descontado sobre la tasa publicada daba 1,24 y no 1,21. Vale para las formas que no tengan la suya (Mercado Pago no la cobra: cargale 0 en su fila).">
          {rotulo("Percepciones")}
          <div className="w-[88px]">
            <CampoProtegido
              valor={+((tn.percepciones || 0) * 100).toFixed(2)}
              onCambiar={(v) => cambiar({ percepciones: Math.max(0, v) / 100 })}
              mostrar={(v) => porcentaje((v || 0) / 100)}
              suffix="%"
              etiqueta="las percepciones de Tiendanube"
            />
          </div>
        </div>
        <SelectorRedondeo valor={tn.redondeo} onCambiar={(redondeo) => cambiar({ redondeo })} />
        {/* Solo el que se PROPONE al mandar precios con promoción: no cambia
            ninguna cuenta ni ningún precio del catálogo. */}
        <div className="block" title="El que se propone al mandar precios a Tiendanube con precio promocional. No cambia ninguna cuenta.">
          {rotulo("Descuento a mostrar")}
          <div className="w-[88px]">
            <CampoProtegido
              valor={+((tn.descuentoMostrado ?? 0.2) * 100).toFixed(2)}
              onCambiar={(v) => cambiar({ descuentoMostrado: Math.min(Math.max(v, 0), 90) / 100 })}
              mostrar={(v) => porcentaje((v || 0) / 100)}
              suffix="%"
              etiqueta="el descuento a mostrar"
            />
          </div>
        </div>
        {/* La categoría que arma la sección Ofertas de la web: al mandar precios,
            los perfumes en oferta entran y los que dejaron de estarlo salen. No
            mueve ningún precio, así que va sin candado. Solo con la tienda
            conectada: la lista sale de ahí. */}
        {categorias && (
          <label className="block" title="Los perfumes en oferta entran a esta categoría al mandar los precios, y salen cuando les sacás la oferta. Creala en el panel de Tiendanube.">
            {rotulo("Categoria de ofertas")}
            <select
              value={tn.categoriaOfertas ?? ""}
              onChange={(e) => {
                const valor = e.target.value;
                const { categoriaOfertas, ...resto } = tn;
                onCambiar(valor ? { ...resto, categoriaOfertas: Number(valor) } : resto);
              }}
              className="max-w-[200px] rounded-[3px] border px-1.5 py-[5px] text-[12.5px]"
              style={{ background: "var(--papel)", borderColor: "var(--linea)", color: "var(--tinta)" }}
            >
              <option value="">Ninguna</option>
              {tn.categoriaOfertas != null && !categorias.some((c) => String(c.id) === String(tn.categoriaOfertas)) && (
                <option value={tn.categoriaOfertas}>(ya no existe)</option>
              )}
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          onClick={() => setAbierto((v) => !v)}
          aria-expanded={abierto}
          className="k-col flex items-center gap-1 rounded-[3px] border px-2.5 py-[7px] transition"
          style={{ borderColor: "var(--zona-tn-honda)", color: "var(--tinta)", background: "var(--papel)" }}
        >
          Formas de pago ({formas.length})
          <ChevronDown size={13} style={{ transform: abierto ? "rotate(180deg)" : undefined }} />
        </button>
      </div>
      <p className="mt-1.5 max-w-[460px] text-[11px]" style={{ color: "var(--humo)" }}>
        {Number(tn.envioGratisDesde) > 0 ? (
          <>
            Desde {pesos(tn.envioGratisDesde)} el envio lo pagas vos y entra en la cuenta; abajo de
            ese monto lo paga el cliente. Se mide contra el precio de lista por las unidades, antes
            del cupon y del descuento del medio de pago.
          </>
        ) : (
          <>El envio gratis lo pagas vos en toda venta: entra en la cuenta.</>
        )}{" "}
        El precio sale de la forma de pago que mas te cobra.
      </p>

      {abierto && (
        <div className="mt-3 border-t pt-2" style={{ borderColor: "var(--zona-tn-honda)" }}>
          <p className="mb-2 max-w-[560px] text-[11px]" style={{ color: "var(--humo)" }}>
            Comision como figura en la pantalla del medio de pago, <b>sin IVA ni percepciones</b>
            (se suman solas, con lo que cargues arriba).
            Si hay varias —comision + financiacion o CPT— sumalas. <b>Costo TN</b> es el costo por
            transaccion de Tiendanube con esa forma (2% en tu plan si no es Pago Nube, donde esta
            bonificado): <b>no lleva IVA</b>. <b>Perc. IIBB</b> va sobre la comision, como el IVA (vacia = la
            general de arriba; Mercado Pago no la cobra: 0). <b>Retencion</b> es la de Ingresos Brutos que
            la pasarela le descuenta a <b>todo el cobro</b> (Mercado Pago: 1,5% segun la provincia del
            comprador). "Desde" es la compra minima para que aplique (0 = siempre).
          </p>
          <div
            className="grid items-end gap-x-2 gap-y-2"
            style={{ gridTemplateColumns: "minmax(220px,1fr) 88px 80px 100px 80px 80px 104px 28px" }}
          >
            {rotulo("Forma de pago")}
            {rotulo("Comision")}
            {rotulo("Costo TN")}
            {rotulo("Perc. IIBB")}
            {rotulo("Retencion")}
            {rotulo("Descuento")}
            {rotulo("Desde")}
            <span />
            {formas.map((f) => (
              <FilaForma
                key={f.id}
                forma={f}
                tn={tn}
                nueva={f.id === recienCreada}
                onCambiar={(campos) => cambiarForma(f.id, campos)}
                onQuitar={() =>
                  onConfirmar({
                    titulo: `¿Quitar "${f.nombre}" de las formas de pago?`,
                    texto: "Los precios de Tiendanube con margen clavado se recalculan sin ella.",
                    etiquetaOk: "Quitar",
                    peligro: true,
                    onAceptar: () => cambiar({ formas: formas.filter((x) => x.id !== f.id) }),
                  })
                }
              />
            ))}
          </div>
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              onClick={() => {
                const id = crypto.randomUUID();
                setRecienCreada(id);
                cambiar({
                  formas: [...formas, { id, nombre: "Nueva forma de pago", comision: 0, descuento: 0, minimo: 0 }],
                });
              }}
              className="k-col flex items-center gap-1 rounded-[3px] border border-dashed px-2.5 py-[6px] transition"
              style={{ borderColor: "var(--humo-claro)", color: "var(--tinta)" }}
            >
              <Plus size={13} /> Agregar forma de pago
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function FilaForma({ forma, tn, nueva, onCambiar, onQuitar }) {
  const pct = (v) => porcentaje((v || 0) / 100);
  return (
    <>
      <CampoProtegido
        texto
        valor={forma.nombre}
        onCambiar={(v) => onCambiar({ nombre: v })}
        mostrar={(v) => v || "Sin nombre"}
        etiqueta="el nombre de la forma de pago"
        abiertoAlInicio={nueva}
      />
      <div title={`Con IVA, percepciones y el costo de Tiendanube: ${porcentaje(comisionRealTN(forma, tn))}`}>
        <CampoProtegido
          valor={+((forma.comision || 0) * 100).toFixed(2)}
          onCambiar={(v) => onCambiar({ comision: v / 100 })}
          mostrar={pct}
          suffix="%"
          etiqueta={`la comision de ${forma.nombre}`}
        />
      </div>
      {/* Sin IVA, a diferencia de la comisión de al lado. 0 o ausente = nada. */}
      <div title="Costo por transaccion de Tiendanube con esta forma de pago. No lleva IVA.">
        <CampoProtegido
          valor={+((forma.costoTN || 0) * 100).toFixed(2)}
          onCambiar={(v) => onCambiar({ costoTN: Math.max(0, v) / 100 })}
          mostrar={pct}
          suffix="%"
          etiqueta={`el costo de Tiendanube de ${forma.nombre}`}
        />
      </div>
      {/* Sin la clave, la general de la tienda (se ve en gris con "gral."). */}
      <div title="Percepcion de IIBB sobre la comision de esta forma, ademas del IVA. Sin cargar, usa la general de la tienda.">
        <CampoProtegido
          valor={+(percepcionDeForma(forma, tn) * 100).toFixed(2)}
          onCambiar={(v) => onCambiar({ percepcion: Math.max(0, v) / 100 })}
          mostrar={(v) => (forma.percepcion == null ? `${pct(v)} gral.` : pct(v))}
          suffix="%"
          etiqueta={`la percepcion de ${forma.nombre}`}
        />
      </div>
      <div title="Retencion de Ingresos Brutos que la pasarela descuenta sobre todo lo que paga el cliente. Sin IVA.">
        <CampoProtegido
          valor={+(retencionDeForma(forma) * 100).toFixed(2)}
          onCambiar={(v) => onCambiar({ retencion: Math.max(0, v) / 100 })}
          mostrar={pct}
          suffix="%"
          etiqueta={`la retencion de ${forma.nombre}`}
        />
      </div>
      <CampoProtegido
        valor={+((forma.descuento || 0) * 100).toFixed(2)}
        onCambiar={(v) => onCambiar({ descuento: v / 100 })}
        mostrar={pct}
        suffix="%"
        etiqueta={`el descuento de ${forma.nombre}`}
      />
      <CampoProtegido
        valor={forma.minimo || 0}
        onCambiar={(v) => onCambiar({ minimo: v })}
        mostrar={pesos}
        etiqueta={`el minimo de ${forma.nombre}`}
      />
      <button
        type="button"
        onClick={onQuitar}
        title={`Quitar "${forma.nombre}"`}
        aria-label={`Quitar ${forma.nombre}`}
        className="rounded-[3px] p-1 transition"
        style={{ color: "var(--humo)" }}
      >
        <X size={14} />
      </button>
      {/* Lo que de verdad se cobra, debajo de la comisión: con IVA y, si hay,
          con el costo de Tiendanube (que no lleva IVA). */}
      <span />
      <span className="k-num col-span-3 -mt-1.5 text-left text-[10.5px]" style={{ color: "var(--humo-claro)" }}>
        = {porcentaje(comisionRealTN(forma, tn))}{" "}
        {(() => {
          const perc = percepcionDeForma(forma, tn) > 0 ? " y perc." : "";
          const extras = [
            (Number(forma.costoTN) || 0) + (Number(tn.comision) || 0) > 0 && "TN",
            retencionDeForma(forma) > 0 && "ret.",
          ].filter(Boolean);
          return extras.length ? `total (c/IVA${perc} + ${extras.join(" + ")})` : `c/IVA${perc}`;
        })()}
      </span>
      <span className="col-span-4" />
    </>
  );
}

/* El detalle de un precio de Tiendanube: qué pasa con cada forma de pago.
   En un portal al body: la fila del catálogo tiene `overflow: hidden`.

   Con `onFijar`, el margen y la ganancia de cada forma se pueden escribir: eso
   fija el objetivo del perfume contra ESA forma (`formaTN`) y el precio se
   despeja solo. `precio` llega ya resuelto desde la lista, así que al tipear se
   ven el precio y todas las filas nuevas. */
export function DetalleTiendaNube({ perfume, precio, tn, onCerrar, onFijar, onSoltar, onOferta, cuponesTienda = [], productosTN = [] }) {
  /* Con percepción cargada, comisión + IVA ya no da el total: hay un tercer
     sumando. La columna lo dice en vez de parecer una suma mal hecha. */
  const hayPercepcion = (tn.formas ?? []).some((f) => percepcionDeForma(f, tn) > 0);
  const [copiado, setCopiado] = useState(false);
  /* Oferta REAL: el tachado es este precio y el cliente paga menos. El % se
     tantea acá (estado local, en número: 15 = 15%) y solo "Poner en oferta"
     escribe en el catálogo —cada tecla no reescribe el archivo—. Arranca con la
     guardada, así al abrir se ve lo que hoy deja. */
  const guardada = perfume.ofertaTN ? +(Number(perfume.ofertaTN.descuento) * 100).toFixed(1) : 0;
  const [pctOferta, setPctOferta] = useState(guardada);
  const precioOferta = precioOfertaTN(precio, pctOferta / 100, tn.redondeo ?? 1);
  const conOferta = precioOferta != null;
  // Lo que paga el frasco antes de cupones y medio de pago.
  const precioCompra = conOferta ? precioOferta : precio;
  /* Cupón simulado: vale para todas las formas de pago y se acumula con su
     descuento. Es una prueba —vive solo mientras el panel está abierto— y no
     toca ningún precio. Porcentaje en número entero (10 = 10%), monto en pesos.
     `minimo` viene de un cupón real (su `min_price`); `deLaTienda` es su id. */
  const [cupon, setCupon] = useState({ porcentaje: 0, monto: 0, combinable: true, minimo: 0, deLaTienda: "" });
  /* Promoción por cantidad simulada (las del panel no están en la API): llevá X
     pagá Y, o progresivo (N unidades con %). Mismo trato que el cupón. */
  const [promo, setPromo] = useState({ tipo: "ninguna", x: 2, y: 1, unidades: 2, pct: 10 });
  const carrito =
    promo.tipo === "xy" && promo.x > promo.y && promo.y >= 1
      ? { unidades: promo.x, descuento: 1 - promo.y / promo.x }
      : promo.tipo === "progresivo" && promo.unidades >= 1 && promo.pct > 0
        ? { unidades: promo.unidades, descuento: Math.min(promo.pct, 99) / 100 }
        : null;
  const conPromo = !!carrito;
  const conCupon = cupon.porcentaje > 0 || cupon.monto > 0;
  const cuponReal = cuponesTienda.find((c) => String(c.id) === String(cupon.deLaTienda)) ?? null;
  const vigentes = cuponesTienda.filter((c) => estadoDeCupon(c) === "vigente");
  const elegirCuponTienda = (id) => {
    const c = cuponesTienda.find((x) => String(x.id) === String(id));
    if (!c) return setCupon({ porcentaje: 0, monto: 0, combinable: true, minimo: 0, deLaTienda: "" });
    const s = cuponDeTiendanube(c);
    setCupon({ porcentaje: s.porcentaje * 100, monto: s.monto, combinable: s.combinable, minimo: s.minimo, deLaTienda: String(c.id) });
  };
  const alcance = cuponReal ? aQuienAplica(cuponReal, perfume, productosTN) : "si";
  const objetivo = objetivoTN(perfume);
  const formaId = objetivo?.formaId ?? null;
  // Sin cupón ni promo: lo que define el precio. Con ellos: lo que te queda si los usan.
  const base = analisisTiendaNube({ costo: perfume.costo, precio, ajustesTN: tn, formaId });
  // Un cupón de la tienda que es para otros productos no se aplica.
  const cuponEnCuenta = conCupon && alcance !== "no";
  const r =
    cuponEnCuenta || conPromo || conOferta
      ? analisisTiendaNube({
          costo: perfume.costo,
          precio: precioCompra,
          ajustesTN: tn,
          formaId,
          carrito,
          cupon: cuponEnCuenta
            ? { porcentaje: cupon.porcentaje / 100, monto: cupon.monto, combinable: cupon.combinable, minimo: cupon.minimo }
            : undefined,
        })
      : base;
  const costo = Number(perfume.costo) || 0;
  /* Lo que se descontó de verdad en esta compra, no lo que cuesta el envío: con
     monto mínimo puede ser cero porque lo paga el cliente. Sale del análisis que
     se está mostrando, así que al simular una promo por cantidad se ve aparecer
     el envío en el momento en que el carrito cruza el monto. */
  const envio = r.envioAplicado;
  const desdeEnvio = r.umbralEnvio;
  /* Igualar lo que paga una forma al precio de venta directa. El objetivo no es
     un margen ni una ganancia, así que la marca ámbar va en "Paga el cliente",
     que es el número que se iguala, y al lado se muestra contra qué. */
  const igualando = objetivo?.igualarDirecto === true;
  const precioDirecto = Number(perfume.precioPublico) || 0;
  const gananciaDirecta = resultadoDeCanal({ costo, precio: precioDirecto }).ganancia;
  const define = base.define >= 0 ? base.formas[base.define] : null;
  // La forma contra la que se mide el objetivo: la fijada, o la que menos deja.
  const indiceFija = indiceFormaTN(formaId, tn);
  const fijada = objetivo ? (indiceFija >= 0 ? indiceFija : base.define) : -1;
  // Si la fijada no aplica por mínimo con el precio que saldría, el precio no se movió.
  const despeje = objetivo
    ? precioTiendaNubeDesdeObjetivo({ costo, precioDirecto, ...objetivo, ajustesTN: tn })
    : null;
  // Con un cupón o una promo puestos los números son otros: se edita sin ellos.
  const editable = !!onFijar && !conCupon && !conPromo && !conOferta && costo > 0;
  const simulando = (conCupon && cuponEnCuenta) || conPromo || conOferta;

  useEffect(() => {
    const tecla = (e) => e.key === "Escape" && onCerrar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCerrar]);

  useEffect(() => {
    if (!copiado) return;
    const t = setTimeout(() => setCopiado(false), 1600);
    return () => clearTimeout(t);
  }, [copiado]);

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(String(Math.round(precio)));
      setCopiado(true);
    } catch {
      setCopiado(false);
    }
  };

  const th = "k-col px-2.5 py-2 text-right font-normal";
  const td = "k-num px-2.5 py-2 text-right text-[12.5px]";

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4"
      style={{ background: "rgba(34,32,28,0.35)" }}
      onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Tiendanube · ${perfume.nombre}`}
        className="max-h-[90vh] w-full max-w-4xl overflow-auto rounded-[6px] border shadow-xl"
        style={{ background: "var(--papel)", borderColor: "var(--linea)" }}
      >
        <div className="flex items-start justify-between gap-4 px-5 pb-3 pt-4" style={{ background: "var(--zona-tn)" }}>
          <div>
            <span className="k-col block" style={{ color: "var(--humo)" }}>
              Tiendanube · {perfume.nombre}
            </span>
            <span className="k-col mt-2 block" style={{ color: "var(--humo)" }}>
              Precio de venta
            </span>
            <div className="flex items-center gap-3">
              <span className="k-num text-[34px] font-semibold leading-tight" style={{ color: "var(--tinta)" }}>
                {pesos(precio)}
              </span>
              <button
                type="button"
                onClick={copiar}
                className="k-col rounded-[3px] px-3 py-[7px] text-white transition"
                style={{ background: "var(--tinta)" }}
              >
                {copiado ? "Copiado" : "Copiar número"}
              </button>
            </div>
            {r.ganancia !== null && (
              <p className="mt-1 text-[12.5px] font-semibold" style={{ color: r.ganancia >= 0 ? "var(--verde)" : "var(--oxido)" }}>
                {simulando
                  ? `Con ${[conOferta && "la oferta", conPromo && "la promo", cuponEnCuenta && r.cuponAplica && "el cupón"].filter(Boolean).join(" y ")} ganás al menos `
                  : "Vas a ganar al menos "}
                <span className="k-num">{pesos(r.ganancia)}</span> {r.unidades > 1 ? `por el carrito de ${r.unidades}` : "por venta"}
                {r.unidades > 1 && (
                  <>
                    {" "}
                    (<span className="k-num">{pesos(r.gananciaPorUnidad)}</span> por frasco)
                  </>
                )}
                {r.margen !== null && <span className="k-num"> ({pctSinMiles(r.margen, 1)})</span>}
                {simulando && base.ganancia !== null && (
                  <span className="font-normal" style={{ color: "var(--humo)" }}>
                    {" "}
                    · sin descuentos <span className="k-num">{pesos(base.ganancia)}</span> por frasco
                    <span className="k-num"> ({pctSinMiles(base.margen, 1)})</span>
                  </span>
                )}
              </p>
            )}
            {define && (indiceFija < 0 || indiceFija === base.define) && (
              <p className="mt-1 max-w-[640px] text-[12px]" style={{ color: "var(--humo)" }}>
                Lo define "{define.forma.nombre}", la que más te cobra. Con esa te quedan{" "}
                <span className="k-num">{pesos(define.llega)}</span> ({pesos(costo)} de costo
                {envio > 0 ? ` + ${pesos(envio)} de envío` : ""}
                {define.comisionEnvio > 0 ? ` + ${pesos(define.comisionEnvio)} de comisión sobre el envío del cliente` : ""} +{" "}
                {pesos(define.ganancia)} de ganancia).
              </p>
            )}
            {/* Quién paga el envío, en su propio renglón: vale para los dos
                casos de arriba (forma fijada o no) y es lo que cambia con el
                monto mínimo. Al simular una promo por cantidad se ve pasar de
                uno al otro en el momento en que el carrito cruza el monto. */}
            {desdeEnvio > 0 && (
              <p className="mt-1 max-w-[640px] text-[12px]" style={{ color: "var(--humo)" }}>
                {r.envioCalifica ? (
                  <>
                    Esta compra llega a <span className="k-num">{pesos(desdeEnvio)}</span>, así que el envío
                    lo pagás vos: ya está descontado arriba.
                  </>
                ) : (
                  <>
                    Acá el envío lo paga el cliente: es gratis desde{" "}
                    <span className="k-num">{pesos(desdeEnvio)}</span>
                    {r.unidades > 1 ? " de compra" : ", y un frasco solo no llega"}. Pero ese envío entra en
                    el total que se cobra, y la comisión de cada forma de pago sobre él (calculada con{" "}
                    <span className="k-num">{pesos(r.envioCliente)}</span>) sale de lo tuyo: ya está descontada.
                  </>
                )}
              </p>
            )}
            {indiceFija >= 0 && indiceFija !== base.define && define && (
              <p className="mt-1 max-w-[640px] text-[12px]" style={{ color: "var(--humo)" }}>
                El precio lo define "{base.formas[indiceFija].forma.nombre}", la que fijaste. Ojo: con "{define.forma.nombre}" te
                queda menos, <span className="k-num">{pesos(define.ganancia)}</span>.
              </p>
            )}
            {despeje?.noAplica && (
              <p className="mt-1 max-w-[640px] text-[12px]" style={{ color: "var(--oxido)" }}>
                "{tn.formas[despeje.define].nombre}" pide una compra de al menos {pesos(Number(tn.formas[despeje.define].minimo) || 0)} y
                con ese objetivo el precio sería {pesos(despeje.precio)}: no aplica, así que el precio quedó como estaba.
              </p>
            )}
            {onFijar && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {objetivo ? (
                  <>
                    {igualando ? (
                      <span className="max-w-[640px] text-[12px]" style={{ color: "var(--tinta)" }}>
                        Fijado: que {indiceFija >= 0 ? `"${tn.formas[indiceFija].nombre}"` : "esa forma de pago"} pague lo mismo
                        que la venta directa
                        {precioDirecto > 0 ? (
                          <>
                            {" "}
                            (<span className="k-num">{pesos(precioDirecto)}</span>)
                          </>
                        ) : (
                          ""
                        )}
                        {indiceFija >= 0 &&
                          base.formas[indiceFija].aplica &&
                          base.formas[indiceFija].valida &&
                          precioDirecto > 0 && (
                            <>
                              . Con este precio paga <span className="k-num">{pesos(base.formas[indiceFija].paga)}</span>
                              {(() => {
                                const dif = base.formas[indiceFija].paga - precioDirecto;
                                return Math.round(dif) === 0 ? (
                                  " (igual que directo)"
                                ) : (
                                  <>
                                    {" "}
                                    (<span className="k-num">
                                      {dif > 0 ? "+" : "−"}
                                      {pesos(Math.abs(dif))}
                                    </span>
                                    )
                                  </>
                                );
                              })()}
                              {base.formas[indiceFija].ganancia !== null && (
                                <>
                                  . Te quedan{" "}
                                  <b className="k-num" style={{ color: base.formas[indiceFija].ganancia >= 0 ? "var(--verde)" : "var(--oxido)" }}>
                                    {pesos(base.formas[indiceFija].ganancia)}
                                  </b>
                                  {gananciaDirecta !== null && (
                                    <span style={{ color: "var(--humo)" }}>
                                      {" "}
                                      · vendiendo directo <span className="k-num">{pesos(gananciaDirecta)}</span>
                                    </span>
                                  )}
                                </>
                              )}
                            </>
                          )}
                        {precioDirecto <= 0 && (
                          <span style={{ color: "var(--oxido)" }}>
                            : no hay precio de venta directa en el catálogo, así que el precio quedó como estaba.
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-[12px]" style={{ color: "var(--tinta)" }}>
                        Fijado:{" "}
                        <b className="k-num">
                          {objetivo.ganancia != null ? pesos(objetivo.ganancia) : pctSinMiles(objetivo.margen, 1)}
                        </b>{" "}
                        con {fijada >= 0 ? `"${tn.formas[fijada].nombre}"` : "la que menos deja"}
                        {indiceFija < 0 ? " (la que menos deja)" : ""}
                      </span>
                    )}
                    {indiceFija >= 0 && !igualando && (
                      <button
                        type="button"
                        onClick={() => onFijar({ ...objetivo, formaId: null })}
                        className="k-col rounded-[3px] border px-2.5 py-[5px] transition"
                        style={{ borderColor: "var(--linea)", color: "var(--humo)", background: "var(--papel)" }}
                        title="Mismo número, pero medido contra la forma de pago que menos te deja"
                      >
                        Medir contra la que menos deja
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onSoltar}
                      className="k-col rounded-[3px] border px-2.5 py-[5px] transition"
                      style={{ borderColor: "var(--linea)", color: "var(--humo)", background: "var(--papel)" }}
                      title="El precio queda donde está y pasa a ser a mano"
                    >
                      Soltar
                    </button>
                  </>
                ) : (
                  <span className="text-[12px]" style={{ color: "var(--humo)" }}>
                    Escribí el margen o la ganancia en una forma de pago y el precio se calcula para que esa forma deje eso. O
                    usá "igualar a directo" para que esa forma le cobre al cliente lo mismo que la venta directa.
                  </span>
                )}
              </div>
            )}
            {/* Oferta real. Va primero porque es lo primero que se aplica: el
                precio promocional es el precio del producto en el carrito, y
                la promo, el cupón y el medio de pago van encima. */}
            {onOferta && (
              <div className="mt-3 rounded-[4px] border px-3 py-2.5" style={{ borderColor: "var(--zona-tn-honda)", background: "var(--papel)" }}>
                <div className="flex flex-wrap items-end gap-2">
                  <span className="k-col pb-2" style={{ color: "var(--tinta)" }}>
                    Oferta
                  </span>
                  <label className="block w-[80px]" title="Descuento de la oferta sobre el precio de Tiendanube">
                    <NumberCell value={pctOferta} onChange={(v) => setPctOferta(Math.max(0, Math.min(90, v)))} suffix="%" />
                  </label>
                  {conOferta ? (
                    <span className="pb-2 text-[12.5px]" style={{ color: "var(--tinta)" }}>
                      se ve <span className="k-num line-through" style={{ color: "var(--humo)" }}>{pesos(precio)}</span>{" "}
                      y paga <b className="k-num">{pesos(precioOferta)}</b>
                      <span style={{ color: "var(--humo)" }}>
                        {" "}
                        · <span className="k-num">{pctSinMiles(1 - precioOferta / precio, 1)}</span> OFF en la tienda
                      </span>
                    </span>
                  ) : pctOferta > 0 ? (
                    <span className="pb-2 text-[12px]" style={{ color: "var(--oxido)" }}>
                      Con ese % el precio no baja.
                    </span>
                  ) : null}
                  {conOferta && pctOferta !== guardada && (
                    <button
                      type="button"
                      onClick={() => onOferta({ descuento: pctOferta / 100, desde: perfume.ofertaTN?.desde ?? new Date().toISOString() })}
                      className="k-col mb-1 rounded-[3px] px-2.5 py-[5px] text-white transition"
                      style={{ background: "var(--tinta)" }}
                    >
                      {perfume.ofertaTN ? "Cambiar la oferta" : "Poner en oferta"}
                    </button>
                  )}
                  {perfume.ofertaTN && (
                    <button
                      type="button"
                      onClick={() => {
                        onOferta(undefined);
                        setPctOferta(0);
                      }}
                      className="k-col mb-1 rounded-[3px] border px-2.5 py-[5px] transition"
                      style={{ borderColor: "var(--linea)", color: "var(--humo)", background: "var(--papel)" }}
                    >
                      Sacar de la oferta
                    </button>
                  )}
                </div>
                <span className="mt-1 block text-[11px]" style={{ color: "var(--humo)" }}>
                  {perfume.ofertaTN && pctOferta === guardada
                    ? `En oferta desde el ${new Date(perfume.ofertaTN.desde).toLocaleDateString("es-AR")}. `
                    : conOferta
                      ? "Todavía no está guardada: los números de abajo son una prueba. "
                      : ""}
                  El precio tachado es el de Tiendanube y el de oferta se redondea hacia abajo, así el % que se ve nunca es menor al
                  que pusiste. El descuento del medio de pago se suma encima. A la tienda va con "Actualizar precios en
                  Tiendanube", que también lo mete en la categoría de ofertas si la elegiste.
                </span>
              </div>
            )}

            {/* Promoción por cantidad: va antes del cupón, como en Tiendanube. */}
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <span className="k-col pb-2" style={{ color: "var(--tinta)" }}>
                Simular promoción por cantidad
              </span>
              <select
                value={promo.tipo}
                onChange={(e) => setPromo((p) => ({ ...p, tipo: e.target.value }))}
                aria-label="Tipo de promoción por cantidad"
                className="rounded-[3px] border px-2 py-[6px] text-[12.5px]"
                style={{ borderColor: "var(--linea)", background: "var(--papel)", color: "var(--tinta)" }}
              >
                <option value="ninguna">Ninguna</option>
                <option value="xy">Llevá X, pagá Y</option>
                <option value="progresivo">Progresivo (% por unidades)</option>
              </select>
              {promo.tipo === "xy" && (
                <>
                  <span className="k-col pb-2" style={{ color: "var(--humo)" }}>
                    llevá
                  </span>
                  <label className="block w-[64px]" title="Unidades que lleva">
                    <NumberCell value={promo.x} onChange={(v) => setPromo((p) => ({ ...p, x: Math.max(2, Math.round(v)) }))} />
                  </label>
                  <span className="k-col pb-2" style={{ color: "var(--humo)" }}>
                    pagá
                  </span>
                  <label className="block w-[64px]" title="Unidades que paga">
                    <NumberCell value={promo.y} onChange={(v) => setPromo((p) => ({ ...p, y: Math.max(1, Math.round(v)) }))} />
                  </label>
                </>
              )}
              {promo.tipo === "progresivo" && (
                <>
                  <label className="block w-[64px]" title="Unidades en el carrito">
                    <NumberCell value={promo.unidades} onChange={(v) => setPromo((p) => ({ ...p, unidades: Math.max(1, Math.round(v)) }))} suffix="u." />
                  </label>
                  <label className="block w-[72px]" title="Descuento por llevar esas unidades">
                    <NumberCell value={promo.pct} onChange={(v) => setPromo((p) => ({ ...p, pct: Math.max(0, Math.min(99, v)) }))} suffix="%" />
                  </label>
                </>
              )}
              {promo.tipo === "xy" && !(promo.x > promo.y) && (
                <span className="pb-2 text-[11.5px]" style={{ color: "var(--oxido)" }}>
                  Tiene que llevar más de lo que paga.
                </span>
              )}
              {conPromo && (
                <span className="w-full text-[11px]" style={{ color: "var(--humo)" }}>
                  Se cuenta el carrito entero: {carrito.unidades} frascos a {pesos(precioCompra)} con −{pctSinMiles(carrito.descuento, 1)}, un solo envío,
                  y después el cupón y el descuento del medio de pago (se supone que la promo se combina con ellos).
                </span>
              )}
            </div>

            {/* Cupones reales de la tienda: llenan la simulación con sus datos. */}
            {cuponesTienda.length > 0 && (
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <span className="k-col pb-2" style={{ color: "var(--tinta)" }}>
                  Cupón de la tienda
                </span>
                <select
                  value={cupon.deLaTienda}
                  onChange={(e) => elegirCuponTienda(e.target.value)}
                  aria-label="Cupón de la tienda"
                  className="rounded-[3px] border px-2 py-[6px] text-[12.5px]"
                  style={{ borderColor: "var(--linea)", background: "var(--papel)", color: "var(--tinta)" }}
                >
                  <option value="">A mano (abajo)</option>
                  {vigentes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {describirCupon(c)}
                    </option>
                  ))}
                </select>
                {cuponReal && (
                  <span className="pb-2 text-[11.5px]" style={{ color: alcance === "no" || !r.cuponAplica ? "var(--oxido)" : "var(--humo)" }}>
                    {cuponReal.type === "shipping"
                      ? "Es de envío gratis: no cambia la cuenta, la app ya supone que el envío lo pagás vos."
                      : alcance === "no"
                        ? "Este cupón es para otros productos: a este perfume no le aplica."
                        : alcance === "no se sabe"
                          ? "Está limitado a productos o categorías y este perfume no está vinculado: se simula igual."
                          : !r.cuponAplica
                            ? `Pide una compra de al menos ${pesos(cupon.minimo)}: con esta compra no aplica.`
                            : condicionesDeCupon(cuponReal)}
                  </span>
                )}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-end gap-2">
              <span className="k-col pb-2" style={{ color: "var(--tinta)" }}>
                Simular cupón
              </span>
              <label className="block w-[80px]" title="Porcentaje del cupón">
                <NumberCell
                  value={cupon.porcentaje}
                  onChange={(v) => setCupon((c) => ({ ...c, porcentaje: Math.max(0, Math.min(100, v)), deLaTienda: "", minimo: 0 }))}
                  suffix="%"
                />
              </label>
              <span className="k-col pb-2" style={{ color: "var(--humo)" }}>
                +
              </span>
              <label className="block w-[104px]" title="Monto fijo del cupón, en pesos">
                <NumberCell
                  value={cupon.monto}
                  onChange={(v) => setCupon((c) => ({ ...c, monto: Math.max(0, v), deLaTienda: "", minimo: 0 }))}
                  suffix="$"
                />
              </label>
              {conCupon && (
                <button
                  type="button"
                  onClick={() => setCupon({ porcentaje: 0, monto: 0, combinable: true, minimo: 0, deLaTienda: "" })}
                  className="k-col mb-1 rounded-[3px] border px-2.5 py-[5px] transition"
                  style={{ borderColor: "var(--linea)", color: "var(--humo)", background: "var(--papel)" }}
                >
                  Quitar cupón
                </button>
              )}
              <label
                className="flex w-full cursor-pointer items-center gap-1.5 text-[12px]"
                style={{ color: "var(--tinta)" }}
                title="Como la casilla 'Combinar con' de la promoción en Tiendanube"
              >
                <input
                  type="checkbox"
                  checked={cupon.combinable}
                  onChange={(e) => setCupon((c) => ({ ...c, combinable: e.target.checked, deLaTienda: "" }))}
                />
                Se combina con el descuento del medio de pago
              </label>
              <span className="w-full text-[11px]" style={{ color: "var(--humo)" }}>
                Vale para todas las formas de pago. Primero se aplica el cupón y después,
                si se combina, el descuento de la forma de pago sobre lo que quedó; si no se
                combina, la forma pierde su descuento. Es una prueba: no cambia el precio
                ni se guarda.
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar"
            className="rounded-[3px] p-1 transition"
            style={{ color: "var(--humo)" }}
          >
            <X size={18} />
          </button>
        </div>

        <table className="w-full min-w-[800px] border-collapse">
          <thead>
            <tr className="border-b" style={{ borderColor: "var(--linea)", color: "var(--humo)" }}>
              <th className={`${th} text-left`}>Si paga con</th>
              <th className={th}>{r.unidades > 1 ? `Paga el cliente (${r.unidades} u.)` : "Paga el cliente"}</th>
              <th className={th}>Comisión</th>
              <th className={th}>{hayPercepcion ? "IVA + perc." : "IVA"}</th>
              <th className={th}>Total comisión</th>
              <th className={th}>Te llega</th>
              <th className={th}>{envio > 0 ? "Ganás (ya sin envío)" : "Ganás"}</th>
              <th className={th}>Margen</th>
            </tr>
          </thead>
          <tbody>
            {r.formas.map((f, i) => {
              const nombre = (
                <td className="px-2.5 py-2 text-[12.5px]" style={{ color: "var(--tinta)" }}>
                  {f.forma.nombre}
                  {indiceFija >= 0 && i === indiceFija ? (
                    <span
                      className="k-col ml-1.5 whitespace-nowrap rounded-full px-1.5 py-px text-[9px]"
                      style={{ background: "var(--tinta)", color: "var(--papel)" }}
                    >
                      fijada
                    </span>
                  ) : indiceFija >= 0 && i === r.define ? (
                    <span
                      className="k-col ml-1.5 whitespace-nowrap rounded-full px-1.5 py-px text-[9px]"
                      style={{ background: "var(--oxido)", color: "var(--papel)" }}
                    >
                      deja menos
                    </span>
                  ) : (
                    i === r.define && (
                      <span
                        className="k-col ml-1.5 whitespace-nowrap rounded-full px-1.5 py-px text-[9px]"
                        style={{ background: "var(--tinta)", color: "var(--papel)" }}
                      >
                        {simulando ? "la que menos deja" : "define el precio"}
                      </span>
                    )
                  )}
                </td>
              );
              if (!f.valida)
                return (
                  <tr key={f.forma.id} className="border-b" style={{ borderColor: "var(--linea)" }}>
                    {nombre}
                    <td colSpan={7} className="px-2.5 py-2 text-[12px]" style={{ color: "var(--oxido)" }}>
                      Revisá los porcentajes: comisión más descuento no pueden llegar al 100%.
                    </td>
                  </tr>
                );
              if (!f.aplica)
                return (
                  <tr key={f.forma.id} className="border-b" style={{ borderColor: "var(--linea)" }}>
                    {nombre}
                    <td colSpan={7} className="px-2.5 py-2 text-[12px]" style={{ color: "var(--humo-claro)" }}>
                      No aplica: la compra es menor a {pesos(f.minimo)}
                    </td>
                  </tr>
                );
              return (
                <tr
                  key={f.forma.id}
                  className="group border-b"
                  style={{
                    borderColor: "var(--linea)",
                    background: i === r.define ? "var(--zona-tn)" : undefined,
                  }}
                >
                  {nombre}
                  <td
                    className={td}
                    style={{
                      color: "var(--tinta)",
                      ...(igualando && i === indiceFija ? { borderLeft: "3px solid var(--ambar)", background: "#FFFDF7" } : null),
                    }}
                  >
                    {pesos(f.paga)}
                    {(() => {
                      // Qué se descontó del precio: el de la forma y el del cupón.
                      // En el orden en que se aplican: primero el cupón.
                      const partes = [];
                      if (conOferta) partes.push(`−${pctSinMiles(1 - precioOferta / precio, 1)} oferta`);
                      if (conPromo) partes.push(`−${pctSinMiles(carrito.descuento, 1)} promo`);
                      const cuponVa = cuponEnCuenta && r.cuponAplica;
                      if (cuponVa && cupon.porcentaje > 0) partes.push(`−${porcentaje(cupon.porcentaje / 100)} cupón`);
                      if (cuponVa && cupon.monto > 0) partes.push(`−${pesos(cupon.monto)} cupón`);
                      if ((Number(f.forma.descuento) || 0) > 0)
                        partes.push(
                          f.conDescuento
                            ? `−${porcentaje(f.forma.descuento)} desc.`
                            : `sin su −${porcentaje(f.forma.descuento)} (no combina)`
                        );
                      return partes.length ? (
                        <small className="block text-[10.5px]" style={{ color: "var(--humo-claro)" }}>
                          {partes.join(" · ")}
                        </small>
                      ) : null;
                    })()}
                    {/* Contra qué se está igualando, en la celda del número que se
                        iguala. Con un cupón o una promo simulados la comparación
                        no diría nada: el cliente ya no paga esto. */}
                    {igualando && i === indiceFija && precioDirecto > 0 && !simulando && (
                      <small className="block text-[10.5px]" style={{ color: "var(--humo)" }}>
                        directo {pesos(precioDirecto)}
                        {(() => {
                          const dif = f.paga - precioDirecto;
                          return Math.round(dif) === 0 ? " · igual" : ` · ${dif > 0 ? "+" : "−"}${pesos(Math.abs(dif))}`;
                        })()}
                      </small>
                    )}
                    {/* El gesto para fijarlo va acá —en la celda del número que
                        se iguala— y aparece al pasar el mouse, como el atajo de
                        "pasar costo al catálogo" en la mesa del pedido. Debajo
                        del número y no encima: en una columna tan angosta lo
                        taparía. Con `opacity-0` sigue ocupando su lugar, así que
                        las filas no se corren al recorrerlas con el mouse. */}
                    {editable && precioDirecto > 0 && !(igualando && i === indiceFija) && (
                      <button
                        type="button"
                        onClick={() => onFijar({ igualarDirecto: true, formaId: f.forma.id })}
                        className="k-col mt-1 block w-full rounded-[3px] border px-1.5 py-[3px] text-center opacity-0 transition group-hover:opacity-100"
                        style={{ borderColor: "var(--linea)", color: "var(--humo)", background: "var(--papel)" }}
                        title={`Fijar el precio para que "${f.forma.nombre}" pague lo mismo que la venta directa (${pesos(precioDirecto)})`}
                      >
                        igualar a directo
                      </button>
                    )}
                  </td>
                  <td className={td} style={{ color: "var(--humo)" }}>
                    −{pesos(f.comision)}
                    <small className="block text-[10.5px]" style={{ color: "var(--humo-claro)" }}>
                      {porcentaje(f.tasaBase)}
                    </small>
                    {f.comisionEnvio > 0 && (
                      <small
                        className="block text-[10.5px]"
                        style={{ color: "var(--humo)" }}
                        title={`El envío que paga el cliente (${pesos(r.envioCliente)}) entra en el total cobrado: ${porcentaje(f.tasaReal)} de comisión sobre él.`}
                      >
                        −{pesos(f.comisionEnvio)} s/envío
                      </small>
                    )}
                  </td>
                  <td className={td} style={{ color: "var(--humo)" }}>
                    −{pesos(f.iva + (f.percepcion || 0))}
                    <small className="block text-[10.5px]" style={{ color: "var(--humo-claro)" }}>
                      {porcentaje(IVA + percepcionDeForma(f.forma, tn))}
                    </small>
                    {/* Desglosado porque son dos impuestos distintos sobre el mismo
                        neto, y porque si no la columna no cierra con la de al lado. */}
                    {f.percepcion > 0 && (
                      <small
                        className="block text-[10.5px]"
                        style={{ color: "var(--humo-claro)" }}
                        title={`IVA ${pesos(f.iva)} + percepción de IIBB ${pesos(f.percepcion)}, las dos sobre la comisión sin impuestos (${pesos(f.comision)}).`}
                      >
                        {pesos(f.iva)} + {pesos(f.percepcion)} IIBB
                      </small>
                    )}
                  </td>
                  <td className={td} style={{ color: "var(--tinta)" }}>
                    <b>−{pesos(f.total)}</b>
                    <small className="block text-[10.5px]" style={{ color: "var(--humo-claro)" }}>
                      {porcentaje(f.tasaReal)}
                    </small>
                    {/* La retención no es comisión ni impuesto sobre la comisión:
                        va sobre todo el cobro. Se dice acá porque está sumada al total. */}
                    {f.retencion > 0 && (
                      <small
                        className="block text-[10.5px]"
                        style={{ color: "var(--humo)" }}
                        title={`Retención de Ingresos Brutos: ${porcentaje(retencionDeForma(f.forma))} sobre lo que paga el cliente (${pesos(f.paga)}). Está sumada en este total.`}
                      >
                        incl. {pesos(f.retencion)} ret. IIBB
                      </small>
                    )}
                  </td>
                  <td className={td} style={{ color: "var(--tinta)" }}>
                    {pesos(f.llega)}
                  </td>
                  {(() => {
                    const colorGan =
                      f.ganancia === null ? "var(--humo-claro)" : f.ganancia >= 0 ? "var(--verde)" : "var(--oxido)";
                    const colorMargen =
                      f.ganancia === null ? "var(--humo-claro)" : f.ganancia >= 0 ? "var(--verde)" : "var(--oxido)";
                    // Sobre el costo de lo que se lleva: con un carrito de N, N costos.
                    const margenFila = f.ganancia === null || !(costo > 0) ? null : f.ganancia / (costo * r.unidades);
                    /* Lo que queda si el cliente retira en Rosario: la misma
                       ganancia sin el envío que se le restó. No es una cuenta
                       nueva ni un objetivo —es el mismo número mirado sin el
                       envío—, así que va de renglón chico al lado y no de
                       columna. Solo cuando esta compra paga envío: si no, los
                       dos números son el mismo y repetirlo es ruido. */
                    // Retirando no hay envío: ni el que pagás vos ni la comisión sobre el del cliente.
                    const sinEnvio = envio + (f.comisionEnvio || 0);
                    const siRetira = f.ganancia === null || sinEnvio <= 0 ? null : f.ganancia + sinEnvio;
                    if (!editable || f.ganancia === null)
                      return (
                        <>
                          <td className={`${td} font-semibold`} style={{ color: colorGan }}>
                            {f.ganancia === null ? "—" : pesos(f.ganancia)}
                            {r.unidades > 1 && f.ganancia !== null && (
                              <small className="block text-[10.5px] font-normal" style={{ color: "var(--humo)" }}>
                                {pesos(f.gananciaPorUnidad)} c/u
                              </small>
                            )}
                            {siRetira !== null && (
                              <small className="block text-[10.5px] font-normal" style={{ color: "var(--verde)" }}>
                                {pesos(siRetira)} si retira
                              </small>
                            )}
                          </td>
                          {/* Ganancia sobre el costo: la misma base que la columna Margen del
                              catálogo, así los números se comparan tal cual. */}
                          <td className={td} style={{ color: colorMargen }}>
                            {margenFila === null ? "—" : pctSinMiles(margenFila, 1)}
                          </td>
                        </>
                      );
                    /* Editables. En la forma fijada se muestra lo pedido (con el
                       redondeo hacia arriba queda igual o un poco más: lo dice el
                       title); en las demás, lo que dejan con este precio. */
                    const esFijada = i === fijada;
                    const porGanancia = esFijada && objetivo.ganancia != null;
                    const porMargen = esFijada && objetivo.margen != null;
                    const marca = { borderLeft: "3px solid var(--ambar)", background: "#FFFDF7" };
                    return (
                      <>
                        <td className={td}>
                          <div
                            className="ml-auto w-[112px]"
                            title={porGanancia ? `Pediste ${pesos(objetivo.ganancia)} · queda ${pesos(f.ganancia)}` : `Escribí cuánto querés ganar con "${f.forma.nombre}"`}
                          >
                            <NumberCell
                              value={porGanancia ? objetivo.ganancia : Math.round(f.ganancia)}
                              onChange={(v) => onFijar({ ganancia: v, formaId: f.forma.id })}
                              suffix="$"
                              className="font-semibold"
                              style={porGanancia ? marca : undefined}
                            />
                          </div>
                          {/* Debajo del campo: el que retira no es un objetivo
                              que se fije, es la consecuencia del que sí. */}
                          {siRetira !== null && (
                            <small className="mt-0.5 block text-[10.5px]" style={{ color: "var(--verde)" }}>
                              {pesos(siRetira)} si retira
                            </small>
                          )}
                        </td>
                        <td className={td}>
                          <div
                            className="ml-auto w-[84px]"
                            title={porMargen ? `Pediste ${pctSinMiles(objetivo.margen, 1)} · queda ${pctSinMiles(margenFila, 1)}` : `Escribí el margen que querés con "${f.forma.nombre}"`}
                          >
                            <NumberCell
                              value={+((porMargen ? objetivo.margen : margenFila) * 100).toFixed(1)}
                              onChange={(v) => onFijar({ margen: v / 100, formaId: f.forma.id })}
                              suffix="%"
                              style={porMargen ? marca : undefined}
                            />
                          </div>
                        </td>
                      </>
                    );
                  })()}
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="px-5 py-3 text-[11.5px]" style={{ color: "var(--humo)" }}>
          {igualando && indiceFija >= 0
            ? `El precio sale de igualar lo que paga "${tn.formas[indiceFija].nombre}" al precio de venta directa: si cambia ese precio, este se mueve solo.`
            : indiceFija >= 0
              ? `El precio sale de "${tn.formas[indiceFija].nombre}", la forma que fijaste. Las demás pueden dejar más o menos.`
              : "El precio sale de la forma de pago que más te cuesta: con todas las demás ganás igual o más."}
          {/* El segundo número de cada fila, explicado donde se lee. Va escrito
              y no en un `title`: un gesto que hay que descubrir pasando el mouse
              no existe (la lección del Stock del panel de publicar). */}
          {envio > 0 &&
            ` El segundo número de cada fila es lo que te queda si el cliente retira en mano: ahí no pagás los ${pesos(
              envio
            )} de envío.`}
          {r.envioCliente > 0 &&
            ` "s/envío" es la comisión de esa forma sobre el envío que paga el cliente (calculado con ${pesos(
              r.envioCliente
            )}): el cliente paga el envío justo, pero la comisión sobre ese monto la absorbés vos. Si retira en mano no hay envío y el segundo número de la ganancia lo suma de vuelta.`}
          {editable && " Escribí el margen o la ganancia en una forma de pago para fijar el precio contra esa forma."}
          {onFijar && (conCupon || conPromo || conOferta) &&
            " Con una oferta, un cupón o una promo puestos no se edita: poné la oferta en 0% (sin guardar) o sacalos para cambiar el margen o la ganancia del precio normal."}
        </p>
      </div>
    </div>,
    document.body
  );
}
