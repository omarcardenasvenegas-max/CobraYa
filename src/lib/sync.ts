// Sincronización teléfono <-> servidor (Supabase). Solo funciones puras: no habla con la red.
// La parte que sí habla con Supabase está en servidor.ts.
//
// Cómo funciona:
// 1. Cada acción de la app produce datos nuevos. `anotarCambios` compara antes/después y anota en
//    "pendientes" qué filas hay que subir o borrar en el servidor (por id; siempre se sube la última versión).
// 2. Con internet, servidor.ts sube los pendientes, baja lo que cambió en el servidor desde la última vez
//    (otro teléfono del negocio, comprobantes que subió un cliente, el plan que activó CobroYa) y lo aplica
//    con `aplicarRemoto`, sin pisar lo que este teléfono todavía no subió.
// 3. `podar` quita del teléfono los cobros cerrados (pagados o anulados) hace más de 60 días y que ya están
//    en el servidor. Así el teléfono guarda lo reciente y el servidor todo el historial: el tamaño en el
//    teléfono deja de crecer con los meses (en Android AsyncStorage tiene un tope de ~6 MB).
import type { Articulo, Cliente, Cobro, ConfigRecordatorios, Cuota, Datos, Negocio, Pago, QrCobro, Recordatorio } from './types';
import { estadoCobro } from './logica';
import { esUuid, sumarDias, uid } from './formato';

export const TABLAS = ['qrs', 'clientes', 'articulos', 'cobros', 'cuotas', 'pagos', 'recordatorios'] as const;
export type Tabla = (typeof TABLAS)[number];
type Fila = Record<string, unknown>;

/** Días que un cobro cerrado se queda en el teléfono antes de vivir solo en el servidor. */
export const DIAS_EN_TELEFONO = 60;

/**
 * Cambios por subir. Clave "tabla:id" (o "negocio" / "solicitud"); valor: operación y número de cambio,
 * para saber, al terminar una subida, si la fila volvió a cambiar mientras se subía.
 */
export type Pendientes = Record<string, { op: 'up' | 'del'; n: number }>;

export interface EstadoSync {
  /** El negocio ya existe en el servidor (se creó con registrar_negocio). */
  registrado: boolean;
  /** Marca de tiempo del último cambio bajado del servidor. */
  cursor?: string;
  /** Imágenes ya subidas: uri local -> "bucket/ruta". */
  archivos: Record<string, string>;
  pendientes: Pendientes;
  contador: number;
  /** Usuario (de Supabase) dueño de los datos guardados en este teléfono. */
  usuarioId?: string;
}

export const SYNC_INICIAL: EstadoSync = { registrado: false, archivos: {}, pendientes: {}, contador: 0 };

const clave = (t: Tabla | 'negocio' | 'solicitud', id?: string) => (id ? `${t}:${id}` : t);

function anotar(p: Pendientes, k: string, op: 'up' | 'del', n: number) {
  p[k] = { op, n };
}

/** Compara los datos antes y después de una acción y anota lo que hay que subir o borrar. */
export function anotarCambios(antes: Datos, despues: Datos, s: EstadoSync): EstadoSync {
  if (antes === despues) return s;
  const p: Pendientes = { ...s.pendientes };
  let n = s.contador;
  for (const t of TABLAS) {
    const a = antes[t] as { id: string }[];
    const b = despues[t] as { id: string }[];
    if (a === b) continue;
    const previos = new Map(a.map((x) => [x.id, x]));
    for (const x of b) {
      if (previos.get(x.id) !== x) anotar(p, clave(t, x.id), 'up', ++n);
      previos.delete(x.id);
    }
    for (const id of previos.keys()) anotar(p, clave(t, id), 'del', ++n);
  }
  if (despues.negocio && (antes.negocio !== despues.negocio || antes.config !== despues.config)) {
    anotar(p, 'negocio', 'up', ++n);
    const sa = antes.negocio?.solicitudPlan;
    const sb = despues.negocio.solicitudPlan;
    if (sb && sb !== sa) anotar(p, 'solicitud', 'up', ++n);
  }
  return n === s.contador ? s : { ...s, pendientes: p, contador: n };
}

/** Marca todo para subir (primera vez que un teléfono con datos se conecta al servidor). */
export function todoPendiente(d: Datos, s: EstadoSync): EstadoSync {
  const p: Pendientes = { ...s.pendientes };
  let n = s.contador;
  if (d.negocio) anotar(p, 'negocio', 'up', ++n);
  for (const t of TABLAS) for (const x of d[t] as { id: string }[]) anotar(p, clave(t, x.id), 'up', ++n);
  return { ...s, pendientes: p, contador: n };
}

/** Quita de pendientes lo que se subió, salvo lo que volvió a cambiar durante la subida. */
export function quitarSubidos(s: EstadoSync, subidos: Pendientes): EstadoSync {
  const p: Pendientes = { ...s.pendientes };
  for (const [k, v] of Object.entries(subidos)) if (p[k]?.n === v.n) delete p[k];
  return { ...s, pendientes: p };
}

export function separarClave(k: string): { tabla: Tabla | 'negocio' | 'solicitud'; id?: string } {
  const i = k.indexOf(':');
  return i < 0 ? { tabla: k as 'negocio' } : { tabla: k.slice(0, i) as Tabla, id: k.slice(i + 1) };
}

// ---------- Ids: los datos viejos (antes del servidor) tenían ids cortos; el servidor usa UUID ----------

/** Cambia los ids que no son UUID por UUID nuevos, en todas las referencias. Devuelve los mismos datos si no hay nada que cambiar. */
export function asegurarUuids(d: Datos, nuevoId: () => string = uid): Datos {
  const mapa = new Map<string, string>();
  const m = (id: string | undefined) => {
    if (!id || esUuid(id)) return id;
    let v = mapa.get(id);
    if (!v) { v = nuevoId(); mapa.set(id, v); }
    return v;
  };
  const todos: (string | undefined)[] = [d.negocio?.id, d.sesion?.usuarioId, ...d.usuarios.map((x) => x.id)];
  for (const t of TABLAS) for (const x of d[t] as { id: string }[]) todos.push(x.id);
  if (todos.every((id) => !id || esUuid(id))) return d;
  const nid = m(d.negocio?.id) ?? '';
  return {
    ...d,
    sesion: d.sesion ? { usuarioId: m(d.sesion.usuarioId)! } : undefined,
    negocio: d.negocio ? { ...d.negocio, id: nid } : undefined,
    usuarios: d.usuarios.map((u) => ({ ...u, id: m(u.id)!, negocioId: nid })),
    qrs: d.qrs.map((q) => ({ ...q, id: m(q.id)!, negocioId: nid })),
    clientes: d.clientes.map((c) => ({ ...c, id: m(c.id)!, negocioId: nid })),
    articulos: d.articulos.map((a) => ({ ...a, id: m(a.id)!, negocioId: nid })),
    cobros: d.cobros.map((c) => ({
      ...c, id: m(c.id)!, negocioId: nid, clienteId: m(c.clienteId)!, qrId: m(c.qrId),
      items: c.items?.map((i) => ({ ...i, articuloId: m(i.articuloId)! })),
    })),
    cuotas: d.cuotas.map((c) => ({ ...c, id: m(c.id)!, cobroId: m(c.cobroId)! })),
    pagos: d.pagos.map((p) => ({ ...p, id: m(p.id)!, cobroId: m(p.cobroId)! })),
    recordatorios: d.recordatorios.map((r) => ({ ...r, id: m(r.id)!, cobroId: m(r.cobroId)! })),
  };
}

/** Cambia el id del negocio (si el servidor ya tenía uno para este celular). */
export function cambiarNegocioId(d: Datos, nid: string): Datos {
  if (!d.negocio || d.negocio.id === nid) return d;
  const f = <T extends { negocioId: string }>(x: T) => ({ ...x, negocioId: nid });
  return {
    ...d, negocio: { ...d.negocio, id: nid }, usuarios: d.usuarios.map(f), qrs: d.qrs.map(f),
    clientes: d.clientes.map(f), articulos: d.articulos.map(f), cobros: d.cobros.map(f),
  };
}

// ---------- Imágenes: en el teléfono una uri local; en el servidor una ruta de Storage ----------

/** Imagen que está solo en el servidor. Se guarda como "sb:bucket/ruta" y la pantalla la convierte en URL. */
export const PREFIJO_REMOTO = 'sb:';
export type Bucket = 'qrs' | 'logos' | 'comprobantes';

export function esLocal(uri: string | undefined): uri is string {
  return !!uri && !uri.startsWith(PREFIJO_REMOTO) && !/^https?:/.test(uri);
}

/** Ruta en el servidor para una imagen: siempre empieza por el id del negocio (así lo exige la seguridad). */
export function rutaArchivo(negocioId: string, id: string, uri: string): string {
  const ext = (uri.split('?')[0].split('.').pop() || 'jpg').toLowerCase();
  return `${negocioId}/${id}.${['jpg', 'jpeg', 'png', 'webp'].includes(ext) ? ext : 'jpg'}`;
}

/** "bucket/ruta" -> ruta sin bucket, para guardar en la columna *_path. */
function rutaDe(s: EstadoSync, uri: string | undefined): string | null | undefined {
  if (!uri) return null;
  if (uri.startsWith(PREFIJO_REMOTO)) return uri.slice(PREFIJO_REMOTO.length).split('/').slice(1).join('/');
  const r = s.archivos[uri];
  return r ? r.split('/').slice(1).join('/') : undefined; // undefined = todavía no se subió: no tocar la columna
}

function uriDe(s: EstadoSync, bucket: Bucket, ruta: string | null | undefined, actual: string | undefined): string | undefined {
  if (!ruta) return esLocal(actual) ? actual : undefined; // aún no se subió: se conserva la del teléfono
  const r = `${bucket}/${ruta}`;
  if (actual && (s.archivos[actual] === r || actual === PREFIJO_REMOTO + r)) return actual; // es la misma imagen
  return PREFIJO_REMOTO + r;
}

// ---------- Objeto <-> fila ----------

export function aFila(t: Tabla, x: any, negocioId: string, s: EstadoSync): Fila {
  switch (t) {
    case 'qrs': {
      const q = x as QrCobro;
      const f: Fila = { id: q.id, negocio_id: negocioId, banco: q.banco, tipo: q.tipo, activo: q.activo, por_defecto: q.porDefecto };
      const r = rutaDe(s, q.imagen);
      if (r !== undefined) f.imagen_path = r;
      return f;
    }
    case 'clientes': {
      const c = x as Cliente;
      return { id: c.id, negocio_id: negocioId, nombre: c.nombre, celular: c.celular, notas: c.notas, creado: c.creado.slice(0, 10) };
    }
    case 'articulos': {
      const a = x as Articulo;
      return { id: a.id, negocio_id: negocioId, nombre: a.nombre, categoria: a.categoria, precio: a.precio, creado: a.creado.slice(0, 10), archivado: !!a.archivado };
    }
    case 'cobros': {
      const c = x as Cobro;
      return {
        id: c.id, negocio_id: negocioId, cliente_id: c.clienteId, concepto: c.concepto, monto: c.monto, canal: c.canal,
        fecha_emision: c.fechaEmision, vencimiento: c.vencimiento, enlace: c.enlace, enlaces_anteriores: c.enlacesAnteriores,
        anulado: c.anulado, qr_id: c.qrId ?? null, notas: c.notas, items: c.items ?? null,
      };
    }
    case 'cuotas': {
      const c = x as Cuota;
      return { id: c.id, negocio_id: negocioId, cobro_id: c.cobroId, numero: c.numero, monto: c.monto, vencimiento: c.vencimiento };
    }
    case 'pagos': {
      const p = x as Pago;
      const f: Fila = {
        id: p.id, negocio_id: negocioId, cobro_id: p.cobroId, monto: p.monto, fecha: p.fecha, medio: p.medio,
        nro_transaccion: p.nroTransaccion ?? null, origen: p.origen, estado: p.estado, motivo_rechazo: p.motivoRechazo ?? null, registrado: p.registrado,
      };
      const r = rutaDe(s, p.comprobante);
      if (r !== undefined) f.comprobante_path = r;
      return f;
    }
    case 'recordatorios': {
      const r = x as Recordatorio;
      return { id: r.id, negocio_id: negocioId, cobro_id: r.cobroId, tipo: r.tipo, fecha_programada: r.fechaProgramada, fecha_envio: r.fechaEnvio ?? null };
    }
  }
}

/** Lo que la app puede cambiar del negocio (plan, vencimiento y fecha de alta solo los cambia CobroYa). */
export function filaNegocio(n: Negocio, config: ConfigRecordatorios, s: EstadoSync): Fila {
  const f: Fila = { nombre: n.nombre, rubro: n.rubro, config_recordatorios: config };
  const r = rutaDe(s, n.logo);
  if (r !== undefined) f.logo_path = r;
  return f;
}

const sinNulo = <T,>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);

export function deFila(t: Tabla, f: any, s: EstadoSync, actual?: any): any {
  switch (t) {
    case 'qrs':
      return { id: f.id, negocioId: f.negocio_id, banco: f.banco, imagen: uriDe(s, 'qrs', f.imagen_path, actual?.imagen) ?? '', tipo: f.tipo, activo: f.activo, porDefecto: f.por_defecto } as QrCobro;
    case 'clientes':
      return { id: f.id, negocioId: f.negocio_id, nombre: f.nombre, celular: f.celular, notas: f.notas, creado: f.creado } as Cliente;
    case 'articulos': {
      const a: Articulo = { id: f.id, negocioId: f.negocio_id, nombre: f.nombre, categoria: f.categoria, precio: Number(f.precio), creado: f.creado };
      if (f.archivado) a.archivado = true;
      return a;
    }
    case 'cobros': {
      const c: Cobro = {
        id: f.id, negocioId: f.negocio_id, clienteId: f.cliente_id, concepto: f.concepto, monto: Number(f.monto), canal: f.canal,
        fechaEmision: f.fecha_emision, vencimiento: f.vencimiento, enlace: f.enlace, enlacesAnteriores: f.enlaces_anteriores ?? [],
        anulado: f.anulado, notas: f.notas,
      };
      if (f.qr_id) c.qrId = f.qr_id;
      if (f.items) c.items = f.items;
      return c;
    }
    case 'cuotas':
      return { id: f.id, cobroId: f.cobro_id, numero: f.numero, monto: Number(f.monto), vencimiento: f.vencimiento } as Cuota;
    case 'pagos': {
      const p: Pago = {
        id: f.id, cobroId: f.cobro_id, monto: Number(f.monto), fecha: f.fecha, medio: f.medio, origen: f.origen, estado: f.estado,
        registrado: new Date(f.registrado).toISOString(),
      };
      const comp = uriDe(s, 'comprobantes', f.comprobante_path, actual?.comprobante);
      if (comp) p.comprobante = comp;
      if (f.nro_transaccion) p.nroTransaccion = f.nro_transaccion;
      if (f.motivo_rechazo) p.motivoRechazo = f.motivo_rechazo;
      return p;
    }
    case 'recordatorios': {
      const r: Recordatorio = { id: f.id, cobroId: f.cobro_id, tipo: f.tipo, fechaProgramada: f.fecha_programada };
      const e = sinNulo(f.fecha_envio);
      if (e) r.fechaEnvio = new Date(e as string).toISOString();
      return r;
    }
  }
}

// ---------- Aplicar lo que bajó del servidor ----------

/** Igualdad de contenido sin importar el orden de las propiedades ni las que valen undefined. */
function mismoContenido(a: unknown, b: unknown): boolean {
  const norm = (o: any) => JSON.stringify(o, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v));
  return norm(a) === norm(b);
}

export interface Remoto {
  negocio?: any;
  filas: Partial<Record<Tabla, any[]>>;
  borrados: { tabla: string; id: string }[];
}

/** Mezcla lo que bajó del servidor. Lo que este teléfono todavía no subió gana (se subirá después). */
export function aplicarRemoto(d: Datos, r: Remoto, s: EstadoSync): Datos {
  const p = s.pendientes;
  let out = d;
  if (r.negocio && d.negocio && !p.negocio) {
    const f = r.negocio;
    const n: Negocio = {
      ...d.negocio, nombre: f.nombre, rubro: f.rubro, plan: f.plan, fechaAlta: f.fecha_alta, celular: f.celular || d.negocio.celular,
      logo: uriDe(s, 'logos', f.logo_path, d.negocio.logo),
    };
    if (f.plan_vence) n.planVence = f.plan_vence; else delete n.planVence;
    if (n.solicitudPlan && f.plan === n.solicitudPlan.plan) delete n.solicitudPlan; // ya la aprobaron
    const config = f.config_recordatorios && Object.keys(f.config_recordatorios).length ? { ...d.config, ...f.config_recordatorios } : d.config;
    const igual = mismoContenido(n, d.negocio) && mismoContenido(config, d.config);
    if (!igual) out = { ...out, negocio: n, config };
  }
  const borrar = new Map<string, Set<string>>();
  for (const b of r.borrados) {
    if (p[clave(b.tabla as Tabla, b.id)]) continue;
    if (!borrar.has(b.tabla)) borrar.set(b.tabla, new Set());
    borrar.get(b.tabla)!.add(b.id);
  }
  for (const t of TABLAS) {
    const filas = r.filas[t] ?? [];
    const quitar = borrar.get(t);
    if (!filas.length && !quitar?.size) continue;
    const lista = out[t] as { id: string }[];
    const idx = new Map(lista.map((x, i) => [x.id, i]));
    const nueva = [...lista];
    let cambio = false;
    for (const f of filas) {
      if (p[clave(t, f.id)]) continue;
      const i = idx.get(f.id);
      const actual = i === undefined ? undefined : nueva[i];
      const obj = deFila(t, f, s, actual);
      if (actual && mismoContenido(actual, obj)) continue;
      cambio = true;
      if (i === undefined) { idx.set(f.id, nueva.length); nueva.push(obj); } else nueva[i] = obj;
    }
    let res = nueva;
    if (quitar?.size) {
      const antes = res.length;
      res = res.filter((x) => !quitar.has(x.id));
      if (res.length !== antes) cambio = true;
    }
    if (cambio) out = { ...out, [t]: res };
  }
  return out;
}

/** Cobros que llegaron hijos (pagos, cuotas, recordatorios) pero no están en el teléfono: hay que bajarlos. */
export function cobrosFaltantes(d: Datos, r: Remoto): string[] {
  const hay = new Set(d.cobros.map((c) => c.id));
  for (const f of r.filas.cobros ?? []) hay.add(f.id);
  const faltan = new Set<string>();
  for (const t of ['cuotas', 'pagos', 'recordatorios'] as const) for (const f of r.filas[t] ?? []) if (!hay.has(f.cobro_id)) faltan.add(f.cobro_id);
  return [...faltan];
}

// ---------- Guardar en el teléfono solo lo reciente ----------

/** Fecha del último movimiento de un cobro (emisión, pagos o recordatorios). */
function ultimaActividad(c: Cobro, pagos: Pago[] | undefined, recs: Recordatorio[] | undefined): string {
  let f = c.fechaEmision;
  for (const p of pagos ?? []) { if (p.fecha > f) f = p.fecha; const r = p.registrado.slice(0, 10); if (r > f) f = r; }
  for (const r of recs ?? []) { const e = (r.fechaEnvio ?? r.fechaProgramada).slice(0, 10); if (e > f) f = e; }
  return f;
}

/**
 * Quita del teléfono los cobros pagados o anulados sin movimiento en los últimos `dias` días, con sus cuotas,
 * pagos y recordatorios, siempre que ya estén en el servidor (nada pendiente de subir). Clientes, artículos y QR se quedan.
 */
export function podar(d: Datos, hoy: string, s: EstadoSync, dias = DIAS_EN_TELEFONO): Datos {
  if (!s.registrado) return d;
  const corte = sumarDias(hoy, -dias);
  const p = s.pendientes;
  const pagosPor = new Map<string, Pago[]>();
  for (const x of d.pagos) { const l = pagosPor.get(x.cobroId); if (l) l.push(x); else pagosPor.set(x.cobroId, [x]); }
  const recsPor = new Map<string, Recordatorio[]>();
  for (const x of d.recordatorios) { const l = recsPor.get(x.cobroId); if (l) l.push(x); else recsPor.set(x.cobroId, [x]); }
  const cuotasPor = new Map<string, Cuota[]>();
  for (const x of d.cuotas) { const l = cuotasPor.get(x.cobroId); if (l) l.push(x); else cuotasPor.set(x.cobroId, [x]); }

  const fuera = new Set<string>();
  for (const c of d.cobros) {
    if (c.fechaEmision >= corte) continue;
    const e = estadoCobro(d, c, hoy);
    if (e !== 'pagado' && e !== 'anulado') continue;
    const pg = pagosPor.get(c.id); const rc = recsPor.get(c.id); const cu = cuotasPor.get(c.id);
    if (ultimaActividad(c, pg, rc) >= corte) continue;
    if (pg?.some((x) => x.estado === 'por_confirmar')) continue;
    if (p[clave('cobros', c.id)] || pg?.some((x) => p[clave('pagos', x.id)]) || rc?.some((x) => p[clave('recordatorios', x.id)]) || cu?.some((x) => p[clave('cuotas', x.id)])) continue;
    fuera.add(c.id);
  }
  if (!fuera.size) return d;
  return {
    ...d,
    cobros: d.cobros.filter((c) => !fuera.has(c.id)),
    cuotas: d.cuotas.filter((x) => !fuera.has(x.cobroId)),
    pagos: d.pagos.filter((x) => !fuera.has(x.cobroId)),
    recordatorios: d.recordatorios.filter((x) => !fuera.has(x.cobroId)),
  };
}
