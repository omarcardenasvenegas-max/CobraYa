// Estado de la app. Funciona sin internet: todo se guarda primero en el teléfono.
// Con servidor (Supabase configurado e ingreso con código SMS), cada cambio queda anotado y se sube cuando
// hay conexión; lo que cambió en el servidor se baja y se mezcla, y el teléfono guarda solo lo reciente
// (ver sync.ts y servidor.ts). Las reglas de cada acción están en acciones.ts (funciones puras).
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type {
  Articulo, Categoria, Canal, Cliente, Cobro, ConfigRecordatorios, Datos, Negocio, Pago, PlanId, QrCobro, TipoRecordatorio,
} from './types';
import { CONFIG_INICIAL } from './mensajes';
import { compactarRecordatorios } from './logica';
import * as A from './acciones';
import { DATOS_VACIOS, type NuevoCobro, type NuevoPago, type Paso, type Resultado } from './acciones';
import { hoy } from './formato';
import { claveParte, esIndice, partir } from './almacen';
import { avisarComprobantes } from './notificaciones';
import * as Srv from './servidor';
import { borrarArchivosLocales } from './dispositivo';
import {
  SYNC_INICIAL, anotarCambios, aplicarRemoto, asegurarUuids, cambiarNegocioId, podar, quitarSubidos, todoPendiente,
  type EstadoSync,
} from './sync';

export { DATOS_VACIOS };
export type { NuevoCobro, NuevoPago };

// Los datos se guardan en varias claves (una por colección grande) y solo se reescribe lo que cambió.
// Antes todo iba en una sola clave: con 425 unidades y 6 meses de expensas eran ~3 MB que se reescribían
// enteros en cada pago, y en Android AsyncStorage tiene un tope de 6 MB en total.
const CLAVE_V1 = 'cobroya:datos:v1';
const PREFIJO = 'cobroya:v2:';
const COLECCIONES = ['clientes', 'articulos', 'cobros', 'cuotas', 'pagos', 'recordatorios'] as const;
type Coleccion = (typeof COLECCIONES)[number];
const CLAVE_BASE = PREFIJO + 'base';
const CLAVE_SYNC = PREFIJO + 'sync';
/** Cada cuánto se sincroniza con la app abierta (además de al abrirla y después de cada cambio). */
const CADA_MS = 60_000;

export type EstadoConexion = 'local' | 'sin_sesion' | 'sincronizando' | 'al_dia' | 'sin_conexion';
export interface InfoSync {
  estado: EstadoConexion;
  pendientes: number;
  ultima?: string; // ISO de la última sincronización completa
  error?: string;
}

/** Lo que no es una colección grande: sesión, negocio, usuarios, QR y configuración. */
function base(d: Datos) {
  const { clientes, articulos, cobros, cuotas, pagos, recordatorios, ...resto } = d;
  return resto;
}


interface Store {
  datos: Datos;
  cargado: boolean;
  /** Hay servidor configurado (si no, la app funciona solo en el teléfono). */
  conServidor: boolean;
  sync: InfoSync;
  sincronizar(): Promise<void>;
  /**
   * Después de verificar el código SMS: 'existente' si ya tenía negocio (aquí o en el servidor), 'nuevo' si hay que crearlo.
   * 'otro_negocio': en el teléfono hay un negocio de otro celular que nunca se subió; para entrar hay que llamar
   * otra vez con borrarOtro = true (se borra) o salir.
   */
  entrar(celular: string, usuarioId: string, borrarOtro?: boolean): Promise<'existente' | 'nuevo' | 'otro_negocio'>;
  /** Todo el historial (también lo que ya no se guarda en el teléfono), para exportar. */
  historialCompleto(): Promise<Datos>;
  eliminarCuenta(): Promise<string | null>;
  iniciarSesion(celular: string): void;
  crearNegocio(n: { nombre: string; rubro: string; logo?: string }): void;
  actualizarNegocio(c: Partial<Negocio>): void;
  guardarQr(q: Omit<QrCobro, 'id' | 'negocioId' | 'activo' | 'porDefecto'> & { id?: string }): Resultado<QrCobro>;
  qrPorDefecto(id: string): void;
  eliminarQr(id: string): void;
  crearCliente(c: { nombre: string; celular: string; notas?: string }): Resultado<Cliente>;
  actualizarCliente(id: string, c: Partial<Cliente>): void;
  eliminarCliente(id: string): Resultado<true>;
  guardarArticulo(a: { id?: string; nombre: string; categoria: Categoria; precio: number }): Resultado<Articulo>;
  eliminarArticulo(id: string): void;
  importarArticulos(texto: string, categoriaPorDefecto?: Categoria): Resultado<{ nuevos: number; actualizados: number; errores: { linea: number; error: string }[] }>;
  crearCobro(c: NuevoCobro): Resultado<Cobro>;
  editarCobro(id: string, c: { concepto?: string; monto?: number; canal?: Canal; vencimiento?: string; notas?: string }): void;
  anularCobro(id: string): void;
  borrarCobro(id: string): Resultado<true>;
  registrarPago(p: NuevoPago): Pago;
  confirmarPago(id: string, cambios?: { monto?: number; nroTransaccion?: string }): void;
  rechazarPago(id: string, motivo: string): void;
  registrarRecordatorio(cobroId: string, tipo: TipoRecordatorio): void;
  guardarConfig(c: Partial<ConfigRecordatorios>): void;
  solicitarPlan(plan: PlanId, periodo: 'mensual' | 'anual', comprobante?: string): void;
  /** Sube lo pendiente y borra los datos del teléfono. Si quedan cambios sin subir, no cierra (false) salvo con forzar. */
  cerrarSesion(forzar?: boolean): Promise<boolean>;
  cargarEjemplo(): void;
  borrarTodo(): void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [datos, setDatos] = useState<Datos>(DATOS_VACIOS);
  const [cargado, setCargado] = useState(false);
  const ref = useRef(datos);
  ref.current = datos;
  const syncRef = useRef<EstadoSync>(SYNC_INICIAL);
  const [info, setInfo] = useState<InfoSync>({ estado: Srv.hayServidor ? 'sin_sesion' : 'local', pendientes: 0 });
  const enCurso = useRef<Promise<void> | null>(null);
  const otraVez = useRef(false);

  // Qué se guardó por última vez de cada parte (por referencia), para escribir solo lo que cambió.
  const guardado = useRef<Partial<Record<Coleccion | 'base' | 'sync', unknown>>>({});
  // Si la lectura falla, no se guarda nada: así un error al abrir nunca borra los datos que ya estaban.
  const puedeGuardar = useRef(false);
  // Datos que venían en la clave antigua (v1): se borra solo después de guardar bien en el formato nuevo.
  const borrarV1 = useRef(false);
  // En cuántas partes está guardada cada lista grande (para borrar las que sobran al achicarse).
  const nPartes = useRef<Partial<Record<Coleccion, number>>>({});

  useEffect(() => {
    (async () => {
      const claves = [CLAVE_BASE, CLAVE_SYNC, ...COLECCIONES.map((c) => PREFIJO + c)];
      const pares = await AsyncStorage.multiGet(claves);
      const v = Object.fromEntries(pares);
      let d: Datos | undefined;
      let migrar = false;
      if (v[CLAVE_BASE]) {
        d = { ...JSON.parse(v[CLAVE_BASE]!) } as Datos;
        for (const c of COLECCIONES) {
          const crudo = v[PREFIJO + c] ? JSON.parse(v[PREFIJO + c]!) : [];
          if (esIndice(crudo)) {
            // Lista guardada en partes (ver almacen.ts)
            const claves = Array.from({ length: crudo.partes }, (_, i) => claveParte(PREFIJO + c, i));
            const partes = await AsyncStorage.multiGet(claves);
            (d as any)[c] = partes.flatMap(([, t]) => (t ? JSON.parse(t) : []));
            nPartes.current[c] = crudo.partes;
          } else (d as any)[c] = crudo;
        }
      } else {
        const t = await AsyncStorage.getItem(CLAVE_V1);
        if (t) { d = JSON.parse(t) as Datos; migrar = true; }
      }
      if (v[CLAVE_SYNC]) syncRef.current = { ...SYNC_INICIAL, ...JSON.parse(v[CLAVE_SYNC]!) };
      if (d) {
        let nuevo: Datos = { ...DATOS_VACIOS, ...d, config: { ...CONFIG_INICIAL, ...d.config } };
        nuevo.recordatorios = compactarRecordatorios(nuevo.recordatorios ?? []);
        // Datos de antes del servidor: ids cortos -> UUID (el servidor los exige). Todo queda por subir.
        const conUuid = asegurarUuids(nuevo);
        if (conUuid !== nuevo) {
          nuevo = conUuid;
          migrar = true;
          if (Srv.hayServidor) syncRef.current = todoPendiente(nuevo, { ...syncRef.current, pendientes: {} });
        }
        if (!migrar) {
          // Lo leído ya está guardado tal cual (salvo que se haya compactado algo).
          for (const c of COLECCIONES) if (nuevo[c] === (d as any)[c]) guardado.current[c] = nuevo[c];
        }
        ref.current = nuevo;
        setDatos(nuevo);
      }
      puedeGuardar.current = true;
      borrarV1.current = migrar;
    })()
      .catch((e) => { console.warn('CobroYa: no se pudieron leer los datos guardados', e); })
      .finally(() => setCargado(true));
  }, []);

  useEffect(() => {
    if (!cargado || !puedeGuardar.current) return;
    const t = setTimeout(() => {
      const g = guardado.current;
      const pares: [string, string][] = [];
      const b = base(datos);
      const bTexto = JSON.stringify(b);
      if (g.base !== bTexto) pares.push([CLAVE_BASE, bTexto]);
      const sobran: string[] = [];
      const nuevasPartes: Partial<Record<Coleccion, number>> = {};
      for (const c of COLECCIONES) {
        if (g[c] === datos[c]) continue;
        const partes = partir(datos[c]);
        const antes = nPartes.current[c] ?? 1;
        if (partes.length === 1) pares.push([PREFIJO + c, partes[0]]);
        else {
          pares.push([PREFIJO + c, JSON.stringify({ partes: partes.length })]);
          partes.forEach((t, i) => pares.push([claveParte(PREFIJO + c, i), t]));
        }
        for (let i = partes.length === 1 ? 0 : partes.length; i < antes; i++) sobran.push(claveParte(PREFIJO + c, i));
        nuevasPartes[c] = partes.length;
      }
      const sTexto = JSON.stringify(syncRef.current);
      if (g.sync !== sTexto) pares.push([CLAVE_SYNC, sTexto]);
      if (!pares.length) return;
      AsyncStorage.multiSet(pares)
        .then(() => {
          g.base = bTexto;
          g.sync = sTexto;
          for (const c of COLECCIONES) g[c] = datos[c];
          Object.assign(nPartes.current, nuevasPartes);
          if (sobran.length) AsyncStorage.multiRemove(sobran).catch(() => {});
          if (borrarV1.current) {
            borrarV1.current = false;
            AsyncStorage.removeItem(CLAVE_V1).catch(() => {});
          }
        })
        .catch((e) => console.warn('CobroYa: no se pudieron guardar los datos', e));
    }, 250);
    return () => clearTimeout(t);
  }, [datos, cargado, info]);

  /** Cambia los datos sin anotar nada para subir (lo que viene del servidor, o la poda). */
  const fijar = useCallback((nuevo: Datos) => {
    ref.current = nuevo;
    setDatos(nuevo);
  }, []);

  const act = useCallback((fn: (d: Datos) => Datos) => {
    const antes = ref.current;
    const nuevo = fn(antes);
    if (Srv.hayServidor && nuevo !== antes) syncRef.current = anotarCambios(antes, nuevo, syncRef.current);
    fijar(nuevo);
  }, [fijar]);

  const actualizarInfo = useCallback((cambios: Partial<InfoSync>) => {
    setInfo((i) => ({ ...i, ...cambios, pendientes: Object.keys(syncRef.current.pendientes).length }));
  }, []);

  // ---------- Sincronización ----------
  const unaVez = useCallback(async () => {
    const d0 = ref.current;
    if (!d0.negocio || !d0.sesion) return;
    const uid = await Srv.usuarioActual();
    if (!uid) { actualizarInfo({ estado: 'sin_sesion' }); return; }
    actualizarInfo({ estado: 'sincronizando', error: undefined });
    try {
      if (!syncRef.current.registrado) {
        const nid = await Srv.registrar(d0);
        if (nid !== ref.current.negocio!.id) fijar(cambiarNegocioId(ref.current, nid));
        syncRef.current = todoPendiente(ref.current, { ...syncRef.current, registrado: true });
      }
      const r = await Srv.subir(ref.current, syncRef.current);
      syncRef.current = quitarSubidos({ ...syncRef.current, archivos: { ...syncRef.current.archivos, ...r.archivos } }, r.subidos);

      const primera = !syncRef.current.cursor;
      const { remoto, cursor } = await Srv.bajar(ref.current, syncRef.current);
      const antes = ref.current;
      const yaEstaban = new Set(antes.pagos.map((p) => p.id));
      let d = aplicarRemoto(antes, remoto, syncRef.current);
      const nuevosComprobantes = (remoto.filas.pagos ?? []).filter((f) => f.origen === 'cliente' && f.estado === 'por_confirmar' && !yaEstaban.has(f.id)).length;
      syncRef.current = { ...syncRef.current, cursor };
      d = podar(d, hoy(), syncRef.current);
      if (d !== antes) fijar(d);
      if (nuevosComprobantes && !primera) avisarComprobantes(nuevosComprobantes);
      actualizarInfo({ estado: 'al_dia', ultima: new Date().toISOString() });
    } catch (e: any) {
      console.warn('CobroYa: sincronización', e?.message ?? e);
      actualizarInfo({ estado: 'sin_conexion', error: e?.message ?? String(e) });
    }
  }, [actualizarInfo, fijar]);

  /** Sincroniza ya. Si hay una en curso, la repite al terminar (para no perder cambios nuevos). */
  const sincronizar = useCallback(async () => {
    if (!Srv.hayServidor) return;
    if (enCurso.current) { otraVez.current = true; return enCurso.current; }
    enCurso.current = (async () => {
      do { otraVez.current = false; await unaVez(); } while (otraVez.current);
    })().finally(() => { enCurso.current = null; });
    return enCurso.current;
  }, [unaVez]);

  // Al abrir, al volver a la app, cada minuto, y 2 segundos después de cada cambio.
  useEffect(() => {
    if (!cargado || !Srv.hayServidor) return;
    sincronizar();
    const t = setInterval(sincronizar, CADA_MS);
    const sub = AppState.addEventListener('change', (e) => { if (e === 'active') sincronizar(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [cargado, sincronizar]);
  useEffect(() => {
    if (!cargado || !Srv.hayServidor || !Object.keys(syncRef.current.pendientes).length) return;
    actualizarInfo({});
    const t = setTimeout(sincronizar, 2000);
    return () => clearTimeout(t);
  }, [datos, cargado, sincronizar, actualizarInfo]);

  const borrarLocal = useCallback(async () => {
    syncRef.current = SYNC_INICIAL;
    fijar(DATOS_VACIOS);
    const todas = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
    await AsyncStorage.multiRemove(todas.filter((k) => k.startsWith(PREFIJO))).catch(() => {});
    nPartes.current = {};
    guardado.current = {};
    borrarArchivosLocales();
  }, [fijar]);

  const entrar = useCallback(async (celular: string, usuarioId: string, borrarOtro = false): Promise<'existente' | 'nuevo' | 'otro_negocio'> => {
    const nidServidor = await Srv.negocioDelServidor(usuarioId);
    const local = ref.current;
    const s0 = syncRef.current;
    if (local.negocio) {
      // Datos de otra cuenta en este teléfono (por ejemplo, un teléfono compartido): no se deben mostrar.
      const deOtro = s0.usuarioId
        ? s0.usuarioId !== usuarioId
        : s0.registrado
          ? local.negocio.id !== nidServidor // ya están en el servidor, en la cuenta de otro
          : !!local.negocio.celular && local.negocio.celular.replace(/\D/g, '') !== celular;
      if (deOtro) {
        // Si nunca se subieron, son la única copia: se pregunta antes de borrar.
        if (!s0.usuarioId && !s0.registrado && !borrarOtro) return 'otro_negocio';
        await borrarLocal();
      }
    }
    const marcar = () => { syncRef.current = { ...syncRef.current, usuarioId }; };
    if (nidServidor) {
      if (ref.current.negocio?.id !== nidServidor) {
        // Teléfono nuevo o reinstalado: se baja todo del servidor.
        const n = { id: nidServidor, nombre: '', rubro: '', celular, plan: 'gratis' as const, fechaAlta: hoy() };
        syncRef.current = { ...SYNC_INICIAL, registrado: true };
        fijar({ ...DATOS_VACIOS, negocio: n });
      }
      marcar();
      act((d) => A.iniciarSesion(d, celular));
      await sincronizar();
      return 'existente';
    }
    // Sin negocio en el servidor: si este teléfono ya tenía datos de este celular, se suben; si no, hay que crear el negocio.
    syncRef.current = { ...syncRef.current, registrado: false };
    marcar();
    act((d) => A.iniciarSesion(d, celular));
    if (ref.current.negocio) { sincronizar(); return 'existente'; }
    return 'nuevo';
  }, [act, fijar, sincronizar, borrarLocal]);

  const historialCompleto = useCallback(async (): Promise<Datos> => {
    const d = ref.current;
    if (!Srv.hayServidor || !syncRef.current.registrado) return d;
    await sincronizar();
    const remoto = await Srv.bajarHistorial();
    const vacio: Datos = { ...ref.current, cobros: [], cuotas: [], pagos: [], recordatorios: [] };
    const sinPendientes = { ...syncRef.current, pendientes: {} };
    const todo = aplicarRemoto(vacio, { filas: { cobros: remoto.filas.cobros, cuotas: remoto.filas.cuotas, pagos: remoto.filas.pagos, recordatorios: remoto.filas.recordatorios }, borrados: [] }, sinPendientes);
    // Lo que todavía no se subió, se toma del teléfono.
    const mezcla = (a: { id: string }[], b: { id: string }[]) => { const ids = new Set(a.map((x) => x.id)); return [...a, ...b.filter((x) => !ids.has(x.id))]; };
    return { ...todo, cobros: mezcla(ref.current.cobros, todo.cobros), cuotas: mezcla(ref.current.cuotas, todo.cuotas), pagos: mezcla(ref.current.pagos, todo.pagos), recordatorios: mezcla(ref.current.recordatorios, todo.recordatorios) } as Datos;
  }, [sincronizar]);



  /** Aplica una acción que puede fallar: si falla, no cambia nada. */
  const paso = useCallback(<T,>(fn: (d: Datos) => Paso<T>): Resultado<T> => {
    const { datos: nuevo, r } = fn(ref.current);
    if (r.ok) act(() => nuevo);
    return r;
  }, [act]);

  const store = useMemo<Store>(() => ({
    datos,
    cargado,
    conServidor: Srv.hayServidor,
    sync: info,
    sincronizar,
    entrar,
    historialCompleto,
    async eliminarCuenta() {
      if (Srv.hayServidor && syncRef.current.registrado && ref.current.negocio) {
        const e = await Srv.eliminarCuenta(ref.current.negocio.id);
        if (e) return e;
      }
      await borrarLocal();
      return null;
    },
    iniciarSesion: (celular) => act((d) => A.iniciarSesion(d, celular)),
    crearNegocio: (n) => act((d) => A.crearNegocio(d, n)),
    actualizarNegocio: (c) => act((d) => A.actualizarNegocio(d, c)),
    guardarQr: (q) => paso((d) => A.guardarQr(d, q)),
    qrPorDefecto: (id) => act((d) => A.qrPorDefecto(d, id)),
    eliminarQr: (id) => act((d) => A.eliminarQr(d, id)),
    crearCliente: (c) => paso((d) => A.crearCliente(d, c)),
    actualizarCliente: (id, c) => act((d) => A.actualizarCliente(d, id, c)),
    eliminarCliente: (id) => paso((d) => A.eliminarCliente(d, id)),
    guardarArticulo: (a) => paso((d) => A.guardarArticulo(d, a)),
    eliminarArticulo: (id) => act((d) => A.eliminarArticulo(d, id)),
    importarArticulos: (texto, cat) => paso((d) => A.importarArticulos(d, texto, cat)),
    crearCobro: (c) => paso((d) => A.crearCobro(d, c)),
    editarCobro: (id, c) => act((d) => A.editarCobro(d, id, c)),
    anularCobro: (id) => act((d) => A.anularCobro(d, id)),
    borrarCobro: (id) => paso((d) => A.borrarCobro(d, id)),
    registrarPago(np) {
      const r = paso((d) => A.registrarPago(d, np));
      return (r as { ok: true; valor: Pago }).valor;
    },
    confirmarPago: (id, cambios) => act((d) => A.confirmarPago(d, id, cambios)),
    rechazarPago: (id, motivo) => act((d) => A.rechazarPago(d, id, motivo)),
    registrarRecordatorio: (cobroId, tipo) => act((d) => A.registrarRecordatorio(d, cobroId, tipo)),
    guardarConfig: (c) => act((d) => A.guardarConfig(d, c)),
    solicitarPlan: (plan, periodo, comprobante) => act((d) => A.solicitarPlan(d, plan, periodo, comprobante)),
    async cerrarSesion(forzar = false) {
      if (!Srv.hayServidor) { act((d) => ({ ...d, sesion: undefined })); return true; }
      // Con servidor: se sube lo pendiente y se borran los datos de este teléfono (quedan en el servidor).
      // Nunca se dejan datos en el teléfono: otra persona podría entrar después con otro número.
      await sincronizar().catch(() => {});
      if (Object.keys(syncRef.current.pendientes).length && !forzar) return false;
      await Srv.salir();
      await borrarLocal();
      return true;
    },
    cargarEjemplo: () => act((d) => A.agregarEjemplo(d)),
    borrarTodo: () => { if (Srv.hayServidor) Srv.salir(); borrarLocal(); },
  }), [datos, cargado, act, paso, info, sincronizar, entrar, historialCompleto, borrarLocal]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore fuera de StoreProvider');
  return s;
}
