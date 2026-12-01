// Acciones sobre los datos de la app: funciones puras (sin React ni APIs del teléfono).
// store.tsx las usa para modificar el estado, y scripts/simular-emprendedores.mjs las usa
// para simular meses de uso con un reloj simulado.
import type {
  Articulo, Canal, Categoria, Cliente, Cobro, ItemCobro, ConfigRecordatorios, Datos, MedioPago, Negocio, OrigenPago, Pago, PlanId, QrCobro,
  TipoRecordatorio,
} from './types';
import { codigoEnlace, hoy, sumarDias, uid } from './formato';
import { CONFIG_INICIAL } from './mensajes';
import { cobrosActivos, Frecuencia, generarCuotas, puedeBorrar } from './logica';
import { planEfectivo } from './planes';
import { leerLista, nombreRepetido, normalizar } from './catalogo';

export const DATOS_VACIOS: Datos = {
  version: 1,
  usuarios: [],
  qrs: [],
  clientes: [],
  articulos: [],
  cobros: [],
  cuotas: [],
  pagos: [],
  recordatorios: [],
  config: CONFIG_INICIAL,
};

export interface NuevoCobro {
  clienteId: string;
  concepto: string;
  monto: number;
  canal: Canal;
  vencimiento: string;
  cuotas?: { n: number; frecuencia: Frecuencia };
  anticipo?: { monto: number; medio: MedioPago };
  /** Artículos del catálogo. El monto y el concepto los arma la pantalla; aquí se guardan tal cual. */
  items?: ItemCobro[];
}

export interface NuevoPago {
  cobroId: string;
  monto: number;
  fecha: string;
  medio: MedioPago;
  comprobante?: string;
  nroTransaccion?: string;
  origen: OrigenPago;
}

export type Resultado<T> = { ok: true; valor: T } | { ok: false; error: string };

/** Fecha y hora "de ahora" y generadores de ids. En la app son los reales; en simulaciones, simulados. */
export interface Contexto {
  hoy(): string; // 'AAAA-MM-DD' local
  ahora(): string; // ISO
  uid(): string;
  codigo(): string; // código corto del enlace de pago
}

export const CONTEXTO_REAL: Contexto = {
  hoy: () => hoy(),
  ahora: () => new Date().toISOString(),
  uid,
  codigo: codigoEnlace,
};

/** Resultado de una acción: los datos nuevos (iguales a los anteriores si falló) y el resultado. */
export interface Paso<T> {
  datos: Datos;
  r: Resultado<T>;
}

const ok = <T>(datos: Datos, valor: T): Paso<T> => ({ datos, r: { ok: true, valor } });
const falla = <T>(datos: Datos, error: string): Paso<T> => ({ datos, r: { ok: false, error } });

export function iniciarSesion(d: Datos, celular: string, x: Contexto = CONTEXTO_REAL): Datos {
  const existente = d.usuarios.find((u) => u.celular === celular);
  if (existente) return { ...d, sesion: { usuarioId: existente.id } };
  const u = { id: x.uid(), negocioId: d.negocio?.id ?? '', celular, nombre: '', rol: 'dueno' as const };
  return { ...d, usuarios: [...d.usuarios, u], sesion: { usuarioId: u.id } };
}

export function crearNegocio(
  d: Datos, { nombre, rubro, logo }: { nombre: string; rubro: string; logo?: string }, x: Contexto = CONTEXTO_REAL,
): Datos {
  const u = d.usuarios.find((y) => y.id === d.sesion?.usuarioId);
  const n: Negocio = { id: x.uid(), nombre, rubro, logo, celular: u?.celular ?? '', plan: 'gratis', fechaAlta: x.hoy() };
  return {
    ...d,
    negocio: n,
    usuarios: d.usuarios.map((y) => (y.id === u?.id ? { ...y, negocioId: n.id } : y)),
    qrs: d.qrs.map((q) => ({ ...q, negocioId: n.id })),
  };
}

export function actualizarNegocio(d: Datos, c: Partial<Negocio>): Datos {
  return d.negocio ? { ...d, negocio: { ...d.negocio, ...c } } : d;
}

export function guardarQr(
  d: Datos, q: Omit<QrCobro, 'id' | 'negocioId' | 'activo' | 'porDefecto'> & { id?: string }, x: Contexto = CONTEXTO_REAL,
): Paso<QrCobro> {
  if (q.id) {
    const actual = d.qrs.find((y) => y.id === q.id)!;
    const nuevo = { ...actual, ...q } as QrCobro;
    return ok({ ...d, qrs: d.qrs.map((y) => (y.id === q.id ? nuevo : y)) }, nuevo);
  }
  const limite = planEfectivo(d.negocio, x.hoy()).qrs;
  if (d.qrs.length >= limite) return falla(d, `Tu plan permite ${limite} QR. Cambia de plan para agregar más.`);
  const nuevo: QrCobro = {
    id: x.uid(), negocioId: d.negocio?.id ?? '', banco: q.banco, imagen: q.imagen, tipo: q.tipo,
    activo: true, porDefecto: d.qrs.length === 0,
  };
  return ok({ ...d, qrs: [...d.qrs, nuevo] }, nuevo);
}

export function qrPorDefecto(d: Datos, id: string): Datos {
  return { ...d, qrs: d.qrs.map((q) => ({ ...q, porDefecto: q.id === id })) };
}

export function eliminarQr(d: Datos, id: string): Datos {
  const qrs = d.qrs.filter((q) => q.id !== id);
  if (qrs.length && !qrs.some((q) => q.porDefecto)) qrs[0] = { ...qrs[0], porDefecto: true };
  return { ...d, qrs };
}

export function crearCliente(
  d: Datos, { nombre, celular, notas }: { nombre: string; celular: string; notas?: string }, x: Contexto = CONTEXTO_REAL,
): Paso<Cliente> {
  const limite = planEfectivo(d.negocio, x.hoy()).clientes;
  if (d.clientes.length >= limite) {
    return falla(d, `El plan Gratis permite ${limite} clientes. Pasa al plan Básico para tener clientes ilimitados.`);
  }
  const c: Cliente = {
    id: x.uid(), negocioId: d.negocio?.id ?? '', nombre: nombre.trim(), celular: celular.trim(), notas: notas ?? '', creado: x.hoy(),
  };
  return ok({ ...d, clientes: [...d.clientes, c] }, c);
}

export function actualizarCliente(d: Datos, id: string, c: Partial<Cliente>): Datos {
  return { ...d, clientes: d.clientes.map((y) => (y.id === id ? { ...y, ...c } : y)) };
}

export function eliminarCliente(d: Datos, id: string): Paso<true> {
  if (d.cobros.some((c) => c.clienteId === id)) return falla(d, 'Este cliente tiene cobros registrados. No se puede eliminar.');
  return ok({ ...d, clientes: d.clientes.filter((y) => y.id !== id) }, true);
}

// ---------- Catálogo ----------

export function guardarArticulo(
  d: Datos, a: { id?: string; nombre: string; categoria: Categoria; precio: number }, x: Contexto = CONTEXTO_REAL,
): Paso<Articulo> {
  const nombre = a.nombre.trim().replace(/\s+/g, ' ');
  if (!nombre) return falla(d, 'Escribe el nombre del artículo.');
  if (!(a.precio > 0) || !Number.isInteger(a.precio)) return falla(d, 'Escribe un precio válido, por ejemplo 9,50.');
  if (nombreRepetido(d.articulos, nombre, a.id)) return falla(d, `Ya tienes un artículo llamado "${nombre}".`);
  if (a.id) {
    const actual = d.articulos.find((y) => y.id === a.id);
    if (!actual) return falla(d, 'No existe el artículo.');
    const nuevo: Articulo = { ...actual, nombre, categoria: a.categoria, precio: a.precio };
    return ok({ ...d, articulos: d.articulos.map((y) => (y.id === a.id ? nuevo : y)) }, nuevo);
  }
  const nuevo: Articulo = { id: x.uid(), negocioId: d.negocio?.id ?? '', nombre, categoria: a.categoria, precio: a.precio, creado: x.hoy() };
  return ok({ ...d, articulos: [...d.articulos, nuevo] }, nuevo);
}

/** Borra un artículo del catálogo. Si ya se vendió, se archiva: deja de verse pero sus ventas conservan nombre y categoría. */
export function eliminarArticulo(d: Datos, id: string): Datos {
  const usado = d.cobros.some((c) => c.items?.some((i) => i.articuloId === id));
  if (usado) return { ...d, articulos: d.articulos.map((y) => (y.id === id ? { ...y, archivado: true } : y)) };
  return { ...d, articulos: d.articulos.filter((y) => y.id !== id) };
}

/**
 * Carga una lista pegada ("nombre; precio; categoría" por línea). Si el artículo ya existe (mismo nombre),
 * actualiza su precio y categoría: así sirve también para subir precios en lote.
 */
export function importarArticulos(
  d: Datos, texto: string, categoriaPorDefecto: Categoria = 'otros', x: Contexto = CONTEXTO_REAL,
): Paso<{ nuevos: number; actualizados: number; errores: { linea: number; error: string }[] }> {
  const lineas = leerLista(texto, categoriaPorDefecto);
  const errores = lineas.filter((l) => l.error).map((l) => ({ linea: l.linea, error: l.error! }));
  // Se busca por nombre: primero entre los activos; si solo hay uno archivado, vuelve al catálogo con el precio nuevo.
  const lista = [...d.articulos];
  const porNombre = new Map<string, number>(); // nombre normalizado -> posición en lista
  lista.forEach((a, k) => {
    const n = normalizar(a.nombre);
    const prev = porNombre.get(n);
    if (prev === undefined || (lista[prev].archivado && !a.archivado)) porNombre.set(n, k);
  });
  let nuevos = 0, actualizados = 0;
  for (const l of lineas) {
    if (l.error) continue;
    const nombre = l.nombre.replace(/\s+/g, ' ');
    const k = normalizar(nombre);
    const pos = porNombre.get(k);
    if (pos !== undefined) {
      const prev = lista[pos];
      if (prev.precio !== l.precio || prev.categoria !== l.categoria || prev.archivado) {
        lista[pos] = { ...prev, precio: l.precio, categoria: l.categoria, archivado: undefined };
        if (prev.archivado) nuevos++; else actualizados++;
      }
    } else {
      porNombre.set(k, lista.length);
      lista.push({ id: x.uid(), negocioId: d.negocio?.id ?? '', nombre, categoria: l.categoria, precio: l.precio, creado: x.hoy() });
      nuevos++;
    }
  }
  const valor = { nuevos, actualizados, errores };
  if (!nuevos && !actualizados) return ok(d, valor);
  return ok({ ...d, articulos: lista }, valor);
}

// ---------- Cobros ----------

export function crearCobro(d: Datos, nc: NuevoCobro, x: Contexto = CONTEXTO_REAL): Paso<Cobro> {
  const t = x.hoy();
  if (!(nc.monto > 0) || !Number.isInteger(nc.monto)) return falla(d, 'Escribe un monto válido, por ejemplo 150 o 150,50.');
  if (nc.anticipo && (!Number.isInteger(nc.anticipo.monto) || nc.anticipo.monto < 0 || nc.anticipo.monto >= nc.monto)) {
    return falla(d, 'El anticipo debe ser menor al monto.');
  }
  if (nc.items?.some((i) => !(i.cantidad > 0) || !Number.isInteger(i.cantidad))) {
    return falla(d, 'Las cantidades deben ser números enteros mayores a cero.');
  }
  const plan = planEfectivo(d.negocio, t);
  if (cobrosActivos(d, t).length >= plan.cobrosActivos) {
    return falla(d, `Llegaste al límite de ${plan.cobrosActivos} cobros activos de tu plan ${plan.nombre}. Cambia de plan para seguir creando cobros.`);
  }
  if ((nc.cuotas || nc.anticipo) && !plan.cuotas) {
    return falla(d, 'Las cuotas y abonos están disponibles desde el plan Básico.');
  }
  const qr = d.qrs.find((q) => q.porDefecto) ?? d.qrs[0];
  const cobro: Cobro = {
    id: x.uid(), negocioId: d.negocio?.id ?? '', clienteId: nc.clienteId, concepto: nc.concepto.trim(),
    monto: nc.monto, canal: nc.canal, fechaEmision: t, vencimiento: nc.vencimiento,
    enlace: x.codigo(), enlacesAnteriores: [], anulado: false, qrId: qr?.id, notas: '',
  };
  if (nc.items?.length) cobro.items = nc.items.map((i) => ({ ...i }));
  const anticipo = nc.anticipo && nc.anticipo.monto > 0 ? nc.anticipo : undefined;
  const restante = cobro.monto - (anticipo?.monto ?? 0);
  const cuotas = nc.cuotas && nc.cuotas.n > 1
    ? generarCuotas(cobro.id, restante, nc.cuotas.n, nc.cuotas.frecuencia, nc.vencimiento, x.uid)
    : [];
  if (cuotas.length) cobro.vencimiento = cuotas[cuotas.length - 1].vencimiento;
  // Con anticipo y cuotas, el anticipo se registra como cuota 0 ya pagada para que se aplique primero.
  if (anticipo && cuotas.length) {
    cuotas.unshift({ id: x.uid(), cobroId: cobro.id, numero: 0, monto: anticipo.monto, vencimiento: t });
  }
  const pagos: Pago[] = anticipo
    ? [{
        id: x.uid(), cobroId: cobro.id, monto: anticipo.monto, fecha: t, medio: anticipo.medio,
        origen: 'comerciante', estado: 'confirmado', registrado: x.ahora(),
      }]
    : [];
  return ok({ ...d, cobros: [cobro, ...d.cobros], cuotas: [...d.cuotas, ...cuotas], pagos: [...d.pagos, ...pagos] }, cobro);
}

export function editarCobro(
  d: Datos, id: string, cambios: { concepto?: string; monto?: number; canal?: Canal; vencimiento?: string; notas?: string },
  x: Contexto = CONTEXTO_REAL,
): Datos {
  const c = d.cobros.find((y) => y.id === id);
  if (!c) return d;
  const nuevo: Cobro = { ...c, ...cambios };
  let cuotas = d.cuotas;
  if (cambios.monto !== undefined && cambios.monto !== c.monto) {
    // Regla: editar el monto genera un enlace nuevo y desactiva el anterior.
    nuevo.enlacesAnteriores = [...c.enlacesAnteriores, c.enlace];
    nuevo.enlace = x.codigo();
    const propias = d.cuotas.filter((q) => q.cobroId === id).sort((a, b) => a.numero - b.numero);
    if (propias.length) {
      const fijas = propias.filter((q) => q.numero === 0);
      const variables = propias.filter((q) => q.numero > 0);
      const resto = nuevo.monto - fijas.reduce((s, q) => s + q.monto, 0);
      const base = Math.floor(resto / variables.length);
      const recalculadas = variables.map((q, i) => ({
        ...q, monto: i === variables.length - 1 ? resto - base * (variables.length - 1) : base,
      }));
      cuotas = [...d.cuotas.filter((q) => q.cobroId !== id), ...fijas, ...recalculadas];
    }
  }
  return { ...d, cobros: d.cobros.map((y) => (y.id === id ? nuevo : y)), cuotas };
}

export function anularCobro(d: Datos, id: string): Datos {
  return { ...d, cobros: d.cobros.map((y) => (y.id === id ? { ...y, anulado: true } : y)) };
}

export function borrarCobro(d: Datos, id: string): Paso<true> {
  const c = d.cobros.find((y) => y.id === id);
  if (!c) return falla(d, 'No existe el cobro.');
  if (!puedeBorrar(d, c)) return falla(d, 'Este cobro tiene pagos confirmados: solo se puede anular.');
  return ok({
    ...d,
    cobros: d.cobros.filter((y) => y.id !== id),
    cuotas: d.cuotas.filter((y) => y.cobroId !== id),
    recordatorios: d.recordatorios.filter((y) => y.cobroId !== id),
    // Los comprobantes de clientes (aunque rechazados) se conservan como respaldo.
    pagos: d.pagos.filter((y) => y.cobroId !== id || y.origen === 'cliente'),
  }, true);
}

export function registrarPago(d: Datos, np: NuevoPago, x: Contexto = CONTEXTO_REAL): Paso<Pago> {
  if (!(np.monto > 0) || !Number.isInteger(np.monto)) return falla(d, 'Monto no válido.');
  if (!d.cobros.some((c) => c.id === np.cobroId)) return falla(d, 'No existe el cobro.');
  const p: Pago = {
    id: x.uid(), ...np,
    nroTransaccion: np.nroTransaccion?.trim() || undefined,
    estado: np.origen === 'comerciante' ? 'confirmado' : 'por_confirmar',
    registrado: x.ahora(),
  };
  return ok({ ...d, pagos: [...d.pagos, p] }, p);
}

export function confirmarPago(d: Datos, id: string, cambios?: { monto?: number; nroTransaccion?: string }): Datos {
  return {
    ...d,
    pagos: d.pagos.map((p) => (p.id === id ? { ...p, ...cambios, estado: 'confirmado', motivoRechazo: undefined } : p)),
  };
}

export function rechazarPago(d: Datos, id: string, motivo: string): Datos {
  return { ...d, pagos: d.pagos.map((p) => (p.id === id ? { ...p, estado: 'rechazado', motivoRechazo: motivo } : p)) };
}

export function registrarRecordatorio(d: Datos, cobroId: string, tipo: TipoRecordatorio, x: Contexto = CONTEXTO_REAL): Datos {
  return {
    ...d,
    recordatorios: [...d.recordatorios, { id: x.uid(), cobroId, tipo, fechaProgramada: x.hoy(), fechaEnvio: x.ahora() }],
  };
}

export function guardarConfig(d: Datos, c: Partial<ConfigRecordatorios>): Datos {
  return { ...d, config: { ...d.config, ...c } };
}

export function solicitarPlan(
  d: Datos, plan: PlanId, periodo: 'mensual' | 'anual', comprobante?: string, x: Contexto = CONTEXTO_REAL,
): Datos {
  return d.negocio ? { ...d, negocio: { ...d.negocio, solicitudPlan: { plan, periodo, comprobante, fecha: x.hoy() } } } : d;
}

/** Datos de demostración para probar la app rápidamente. */
export function agregarEjemplo(d: Datos, x: Contexto = CONTEXTO_REAL): Datos {
  const nid = d.negocio?.id ?? '';
  const t = x.hoy();
  const cl = (nombre: string, celular: string): Cliente => ({ id: x.uid(), negocioId: nid, nombre, celular, notas: '', creado: t });
  const clientes = [cl('María Quispe', '71234567'), cl('Taller Don Jorge', '76543210'), cl('Lucía Fernández', '68811223'), cl('Tienda El Prado', '70011122')];
  const cob = (i: number, concepto: string, monto: number, canal: Canal, venc: string): Cobro => ({
    id: x.uid(), negocioId: nid, clienteId: clientes[i].id, concepto, monto, canal, fechaEmision: sumarDias(t, -10),
    vencimiento: venc, enlace: x.codigo(), enlacesAnteriores: [], anulado: false, qrId: d.qrs[0]?.id, notas: '',
  });
  const cobros = [
    cob(0, 'Blusa bordada talla M', 18000, 'marketplace', t),
    cob(1, 'Repuestos de frenos', 65000, 'tienda', sumarDias(t, -4)),
    cob(2, 'Clases de matemática – noviembre', 40000, 'whatsapp', sumarDias(t, 2)),
    cob(3, 'Pedido 24 cajas de galletas', 125000, 'otro', sumarDias(t, 12)),
    cob(0, 'Zapatos deportivos', 32000, 'whatsapp', sumarDias(t, -20)),
  ];
  const ahora = x.ahora();
  const pagos: Pago[] = [
    { id: x.uid(), cobroId: cobros[1].id, monto: 30000, fecha: sumarDias(t, -6), medio: 'efectivo', origen: 'comerciante', estado: 'confirmado', registrado: ahora },
    { id: x.uid(), cobroId: cobros[3].id, monto: 50000, fecha: t, medio: 'qr', origen: 'cliente', estado: 'por_confirmar', nroTransaccion: '0048213', registrado: ahora },
    { id: x.uid(), cobroId: cobros[4].id, monto: 32000, fecha: sumarDias(t, -18), medio: 'qr', origen: 'comerciante', estado: 'confirmado', registrado: ahora },
  ];
  return {
    ...d,
    clientes: [...d.clientes, ...clientes],
    cobros: [...cobros, ...d.cobros],
    pagos: [...d.pagos, ...pagos],
  };
}
