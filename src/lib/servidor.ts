// Conexión con el servidor (Supabase): ingreso con código por SMS, subir y bajar cambios, imágenes
// y la página de pago pública. Las reglas de qué se sube y cómo se mezcla están en sync.ts (funciones puras).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import type { Datos } from './types';
import {
  TABLAS, aFila, cobrosFaltantes, esLocal, filaNegocio, rutaArchivo, separarClave,
  type Bucket, type EstadoSync, type Pendientes, type Remoto, type Tabla, PREFIJO_REMOTO,
} from './sync';

const URL_SB = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const CLAVE_SB = process.env.EXPO_PUBLIC_SUPABASE_KEY ?? '';

/** Sin URL ni clave la app funciona como antes: todo en el teléfono, sin servidor. */
export const hayServidor = !!(URL_SB && CLAVE_SB);

let cliente: SupabaseClient | null = null;
export function sb(): SupabaseClient {
  if (!cliente) {
    cliente = createClient(URL_SB, CLAVE_SB, {
      auth: {
        storage: Platform.OS === 'web' ? undefined : (AsyncStorage as any),
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    });
  }
  return cliente;
}

// ---------- Ingreso con el celular ----------

const e164 = (celular: string) => '+591' + celular.replace(/\D/g, '').replace(/^591/, '');

export async function enviarCodigo(celular: string): Promise<string | null> {
  const { error } = await sb().auth.signInWithOtp({ phone: e164(celular) });
  return error ? traducirError(error.message) : null;
}

export async function verificarCodigo(celular: string, codigo: string): Promise<{ error?: string; usuarioId?: string }> {
  const { data, error } = await sb().auth.verifyOtp({ phone: e164(celular), token: codigo, type: 'sms' });
  if (error || !data.user) return { error: traducirError(error?.message ?? 'No se pudo verificar') };
  return { usuarioId: data.user.id };
}

export async function usuarioActual(): Promise<string | undefined> {
  const { data } = await sb().auth.getSession();
  return data.session?.user.id;
}

/** Negocio que este celular ya tiene en el servidor (otro teléfono o reinstalación), si existe. */
export async function negocioDelServidor(usuarioId: string): Promise<string | undefined> {
  const { data } = await sb().from('usuarios').select('negocio_id').eq('id', usuarioId).maybeSingle();
  return data?.negocio_id ?? undefined;
}

export async function salir(): Promise<void> {
  await sb().auth.signOut({ scope: 'local' }).catch(() => {});
  // Sin internet signOut puede fallar y dejar la sesión guardada: se borra a mano.
  if (Platform.OS !== 'web') {
    const claves = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
    await AsyncStorage.multiRemove(claves.filter((k) => k.startsWith('sb-'))).catch(() => {});
  }
}

function traducirError(m: string): string {
  if (/rate|too many|seconds/i.test(m)) return 'Espera un momento antes de pedir otro código.';
  if (/expired|invalid|token/i.test(m)) return 'El código no es válido o ya venció. Pide uno nuevo.';
  if (/network|fetch/i.test(m)) return 'Sin conexión. Revisa tu internet e intenta de nuevo.';
  if (/sms|provider|phone/i.test(m)) return 'No se pudo enviar el SMS. Intenta en unos minutos.';
  return m;
}

// ---------- Imágenes ----------

async function subirArchivo(bucket: Bucket, ruta: string, uri: string): Promise<void> {
  const resp = await fetch(uri);
  const cuerpo = await resp.arrayBuffer();
  const ext = ruta.split('.').pop();
  const tipo = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  const { error } = await sb().storage.from(bucket).upload(ruta, cuerpo, { contentType: tipo, upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw error; // ya estaba subida: vale
}

/** Sube las imágenes locales de lo pendiente. Devuelve las rutas nuevas y las claves cuya imagen no se pudo subir. */
async function subirImagenes(d: Datos, s: EstadoSync, claves: string[]): Promise<{ s: EstadoSync; fallidas: string[] }> {
  const nid = d.negocio!.id;
  const archivos = { ...s.archivos };
  const tareas: { bucket: Bucket; id: string; uri: string; clave: string }[] = [];
  const fallidas: string[] = [];
  const pagos = new Map(d.pagos.map((p) => [p.id, p]));
  const qrs = new Map(d.qrs.map((q) => [q.id, q]));
  for (const k of claves) {
    const { tabla, id } = separarClave(k);
    if (tabla === 'negocio' && esLocal(d.negocio?.logo)) tareas.push({ bucket: 'logos', id: 'logo-' + Date.now().toString(36), uri: d.negocio!.logo!, clave: k });
    if (tabla === 'solicitud' && esLocal(d.negocio?.solicitudPlan?.comprobante)) tareas.push({ bucket: 'comprobantes', id: 'plan-' + Date.now().toString(36), uri: d.negocio!.solicitudPlan!.comprobante!, clave: k });
    if (tabla === 'qrs' && id && esLocal(qrs.get(id)?.imagen)) tareas.push({ bucket: 'qrs', id, uri: qrs.get(id)!.imagen, clave: k });
    if (tabla === 'pagos' && id && esLocal(pagos.get(id)?.comprobante)) tareas.push({ bucket: 'comprobantes', id, uri: pagos.get(id)!.comprobante!, clave: k });
  }
  for (const t of tareas) {
    if (archivos[t.uri]) continue;
    const ruta = rutaArchivo(nid, t.id, t.uri);
    try {
      await subirArchivo(t.bucket, ruta, t.uri);
      archivos[t.uri] = `${t.bucket}/${ruta}`;
    } catch (e) {
      console.warn('CobroYa: no se pudo subir una imagen', e); // la fila se sube igual y queda pendiente para reintentar la imagen
      fallidas.push(t.clave);
    }
  }
  return { s: { ...s, archivos }, fallidas };
}

const urlsFirmadas = new Map<string, { url: string; vence: number }>();

/** Convierte "sb:bucket/ruta" en una URL que se puede mostrar. Las de comprobantes son temporales (1 hora). */
export async function urlImagen(uri: string): Promise<string> {
  if (!uri.startsWith(PREFIJO_REMOTO) || !hayServidor) return uri;
  const [bucket, ...resto] = uri.slice(PREFIJO_REMOTO.length).split('/');
  const ruta = resto.join('/');
  if (bucket !== 'comprobantes') return sb().storage.from(bucket).getPublicUrl(ruta).data.publicUrl;
  const c = urlsFirmadas.get(uri);
  if (c && c.vence > Date.now()) return c.url;
  const { data } = await sb().storage.from(bucket).createSignedUrl(ruta, 3600);
  if (!data?.signedUrl) return '';
  urlsFirmadas.set(uri, { url: data.signedUrl, vence: Date.now() + 3500_000 });
  return data.signedUrl;
}

export function urlPublica(bucket: 'qrs' | 'logos', ruta: string | null | undefined): string | undefined {
  return ruta ? sb().storage.from(bucket).getPublicUrl(ruta).data.publicUrl : undefined;
}

// ---------- Subir cambios ----------

const LOTE = 500;
const ORDEN_BORRADO: Tabla[] = ['recordatorios', 'pagos', 'cuotas', 'cobros', 'articulos', 'clientes', 'qrs'];

/** Crea el negocio en el servidor si todavía no existe. Devuelve el id que tiene allá (puede ser otro si ya existía). */
export async function registrar(d: Datos): Promise<string> {
  const n = d.negocio!;
  const { data, error } = await sb().rpc('registrar_negocio', { p_id: n.id, p_nombre: n.nombre, p_rubro: n.rubro });
  if (error) throw error;
  return data as string;
}

/**
 * Sube todo lo pendiente. Devuelve las imágenes subidas y lo que se subió bien (para quitarlo de pendientes
 * con quitarSubidos sobre el estado de ese momento: mientras se subía pudo haber más cambios).
 */
export async function subir(d: Datos, s0: EstadoSync): Promise<{ archivos: Record<string, string>; subidos: Pendientes }> {
  const subidos: Pendientes = { ...s0.pendientes };
  const claves = Object.keys(subidos);
  if (!claves.length || !d.negocio) return { archivos: s0.archivos, subidos: {} };
  const { s, fallidas } = await subirImagenes(d, s0, claves);
  const nid = d.negocio.id;
  const porTabla = new Map<Tabla, { up: string[]; del: string[] }>();
  for (const k of claves) {
    const { tabla, id } = separarClave(k);
    if (!id) continue;
    const t = tabla as Tabla;
    if (!porTabla.has(t)) porTabla.set(t, { up: [], del: [] });
    porTabla.get(t)![subidos[k].op].push(id);
  }
  const fallidos = new Set<string>(fallidas);

  if (subidos.negocio) {
    const { error } = await sb().from('negocios').update(filaNegocio(d.negocio, d.config, s)).eq('id', nid);
    if (error) { fallidos.add('negocio'); console.warn('CobroYa: negocio', error.message); }
  }
  if (subidos.solicitud && d.negocio.solicitudPlan) {
    const sp = d.negocio.solicitudPlan;
    const comp = sp.comprobante ? s.archivos[sp.comprobante] : undefined;
    const { error } = await sb().from('solicitudes_plan').insert({
      negocio_id: nid, plan: sp.plan, periodo: sp.periodo, fecha: sp.fecha, comprobante_path: comp ? comp.split('/').slice(1).join('/') : null,
    });
    if (error) { fallidos.add('solicitud'); console.warn('CobroYa: solicitud de plan', error.message); }
  }

  // Altas y cambios: padres antes que hijos (QR y clientes antes que cobros; cobros antes que pagos).
  for (const t of TABLAS) {
    const ids = porTabla.get(t)?.up ?? [];
    if (!ids.length) continue;
    const objs = new Map((d[t] as { id: string }[]).map((x) => [x.id, x]));
    const filas = ids.map((id) => objs.get(id)).filter(Boolean).map((x) => aFila(t, x, nid, s));
    for (let i = 0; i < filas.length; i += LOTE) {
      const parte = filas.slice(i, i + LOTE);
      const { error } = await sb().from(t).upsert(parte, { onConflict: 'id' });
      if (error) {
        console.warn(`CobroYa: no se pudo subir ${t}`, error.message);
        for (const f of parte) fallidos.add(`${t}:${f.id}`);
      }
    }
    // Lo que se borró en el teléfono antes de subirse no está en objs: queda como subido (no hay nada que subir).
  }
  // Bajas: hijos antes que padres.
  for (const t of ORDEN_BORRADO) {
    const ids = porTabla.get(t)?.del ?? [];
    for (let i = 0; i < ids.length; i += LOTE) {
      const parte = ids.slice(i, i + LOTE);
      const { error } = await sb().from(t).delete().in('id', parte);
      if (error) { console.warn(`CobroYa: no se pudo borrar ${t}`, error.message); for (const id of parte) fallidos.add(`${t}:${id}`); }
    }
  }
  for (const k of fallidos) delete subidos[k];
  return { archivos: s.archivos, subidos };
}

// ---------- Bajar cambios ----------

const PAGINA = 1000;
/** Margen al pedir cambios: una transacción que empezó antes puede guardar con una hora anterior al cursor. */
const MARGEN_MS = 2 * 60_000;

async function todasLasFilas(t: string, desde: string | undefined, filtro?: (q: any) => any): Promise<any[]> {
  const out: any[] = [];
  for (let desdeFila = 0; ; desdeFila += PAGINA) {
    let q = sb().from(t).select('*').order('actualizado', { ascending: true }).order('id').range(desdeFila, desdeFila + PAGINA - 1);
    if (desde) q = q.gt('actualizado', desde);
    if (filtro) q = filtro(q);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < PAGINA) return out;
  }
}

/** Baja lo que cambió en el servidor desde el cursor. Sin cursor, baja todo (teléfono nuevo). */
export async function bajar(d: Datos, s: EstadoSync): Promise<{ remoto: Remoto; cursor?: string }> {
  const desde = s.cursor ? new Date(new Date(s.cursor).getTime() - MARGEN_MS).toISOString() : undefined;
  const remoto: Remoto = { filas: {}, borrados: [] };
  let max = s.cursor;
  const ver = (f: any) => { if (!max || f.actualizado > max) max = f.actualizado; };

  const { data: neg, error } = await sb().from('negocios').select('*').eq('id', d.negocio!.id).maybeSingle();
  if (error) throw error;
  if (neg) { remoto.negocio = neg; ver(neg); }
  for (const t of TABLAS) {
    const filas = await todasLasFilas(t, desde);
    filas.forEach(ver);
    remoto.filas[t] = filas;
  }
  if (desde) {
    const { data: b, error: e2 } = await sb().from('borrados').select('tabla,id,borrado').gt('borrado', desde);
    if (e2) throw e2;
    remoto.borrados = b ?? [];
  }
  // Pagos o recordatorios nuevos de cobros que este teléfono ya no guardaba: se baja el cobro completo.
  const faltan = cobrosFaltantes(d, remoto);
  for (let i = 0; i < faltan.length; i += 200) {
    const ids = faltan.slice(i, i + 200);
    const { data: cs } = await sb().from('cobros').select('*').in('id', ids);
    remoto.filas.cobros = [...(remoto.filas.cobros ?? []), ...(cs ?? [])];
    for (const t of ['cuotas', 'pagos', 'recordatorios'] as const) {
      const { data: hs } = await sb().from(t).select('*').in('cobro_id', ids);
      const ya = new Set((remoto.filas[t] ?? []).map((f) => f.id));
      remoto.filas[t] = [...(remoto.filas[t] ?? []), ...(hs ?? []).filter((f) => !ya.has(f.id))];
    }
  }
  return { remoto, cursor: max };
}

/** Todo el historial del negocio (para exportar o ver cobros antiguos que ya no están en el teléfono). */
export async function bajarHistorial(): Promise<Remoto> {
  const remoto: Remoto = { filas: {}, borrados: [] };
  for (const t of TABLAS) remoto.filas[t] = await todasLasFilas(t, undefined);
  return remoto;
}

// ---------- Página de pago pública (sin sesión) ----------

export interface PaginaPago {
  negocioId: string;
  negocio: string;
  logo?: string;
  concepto: string;
  monto: number;
  saldo: number;
  vencimiento: string;
  qr?: string;
  qrTipo: 'fijo' | 'por_monto';
  estado: 'abierto' | 'por_confirmar' | 'pagado' | 'anulado';
  ultimoRechazo?: string;
}

export async function leerPaginaPago(codigo: string): Promise<PaginaPago | 'reemplazado' | null> {
  const { data, error } = await sb().rpc('pagina_pago', { p_codigo: codigo });
  if (error) throw error;
  const f = (data as any[])?.[0];
  if (!f) return null;
  if (f.reemplazado) return 'reemplazado';
  return {
    negocioId: f.negocio_id, negocio: f.negocio, logo: urlPublica('logos', f.logo_path), concepto: f.concepto,
    monto: Number(f.monto), saldo: Number(f.saldo), vencimiento: f.vencimiento, qr: urlPublica('qrs', f.qr_path),
    qrTipo: f.qr_tipo, estado: f.estado, ultimoRechazo: f.ultimo_rechazo ?? undefined,
  };
}

export async function enviarComprobante(codigo: string, negocioId: string, uri: string, monto: number): Promise<string | null> {
  try {
    // La imagen va en la carpeta del enlace: el servidor solo la acepta si el enlace es de un cobro abierto.
    const ruta = `${negocioId}/cliente/${codigo.toUpperCase()}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    await subirArchivo('comprobantes', ruta, uri);
    const { error } = await sb().rpc('subir_comprobante', { p_codigo: codigo, p_monto: monto, p_comprobante_path: ruta });
    if (error) {
      if (/esperando revisión/.test(error.message)) return 'Ya hay comprobantes esperando que el negocio los revise. Te avisarán pronto.';
      if (/Demasiados/.test(error.message)) return 'Ya enviaste varios comprobantes hoy. El negocio los revisará pronto.';
      if (/ya pagado/.test(error.message)) return 'Este cobro ya está pagado.';
      return 'No se pudo enviar. Intenta de nuevo.';
    }
    return null;
  } catch {
    return 'No se pudo enviar. Revisa tu conexión e intenta de nuevo.';
  }
}

// ---------- Eliminar la cuenta (exigido por Google Play) ----------

/** Borra las imágenes del negocio, todos sus datos y el usuario. No se puede deshacer. */
export async function eliminarCuenta(negocioId: string): Promise<string | null> {
  try {
    for (const b of ['qrs', 'logos', 'comprobantes'] as const) {
      for (const carpeta of [negocioId, `${negocioId}/cliente`]) {
        const { data } = await sb().storage.from(b).list(carpeta, { limit: 1000 });
        const rutas = (data ?? []).filter((f) => f.id).map((f) => `${carpeta}/${f.name}`);
        if (rutas.length) await sb().storage.from(b).remove(rutas);
      }
    }
    const { error } = await sb().rpc('eliminar_cuenta');
    if (error) return 'No se pudo eliminar la cuenta. Revisa tu conexión e intenta de nuevo.';
    await salir();
    return null;
  } catch {
    return 'No se pudo eliminar la cuenta. Revisa tu conexión e intenta de nuevo.';
  }
}
