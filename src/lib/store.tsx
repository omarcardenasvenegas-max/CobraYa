// Estado de la app guardado en el teléfono (funciona sin internet).
// La capa de sincronización con Supabase se conecta aquí en la siguiente fase (ver supabase/schema.sql).
// Las reglas de cada acción están en acciones.ts (funciones puras); aquí solo se guardan y se cargan.
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Articulo, Categoria, Canal, Cliente, Cobro, ConfigRecordatorios, Datos, Negocio, Pago, PlanId, QrCobro, TipoRecordatorio,
} from './types';
import { CONFIG_INICIAL } from './mensajes';
import { compactarRecordatorios } from './logica';
import * as A from './acciones';
import { DATOS_VACIOS, type NuevoCobro, type NuevoPago, type Paso, type Resultado } from './acciones';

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

/** Lo que no es una colección grande: sesión, negocio, usuarios, QR y configuración. */
function base(d: Datos) {
  const { clientes, articulos, cobros, cuotas, pagos, recordatorios, ...resto } = d;
  return resto;
}


interface Store {
  datos: Datos;
  cargado: boolean;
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
  cerrarSesion(): void;
  cargarEjemplo(): void;
  borrarTodo(): void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [datos, setDatos] = useState<Datos>(DATOS_VACIOS);
  const [cargado, setCargado] = useState(false);
  const ref = useRef(datos);
  ref.current = datos;

  // Qué se guardó por última vez de cada parte (por referencia), para escribir solo lo que cambió.
  const guardado = useRef<Partial<Record<Coleccion | 'base', unknown>>>({});
  // Si la lectura falla, no se guarda nada: así un error al abrir nunca borra los datos que ya estaban.
  const puedeGuardar = useRef(false);
  // Datos que venían en la clave antigua (v1): se borra solo después de guardar bien en el formato nuevo.
  const borrarV1 = useRef(false);

  useEffect(() => {
    (async () => {
      const claves = [CLAVE_BASE, ...COLECCIONES.map((c) => PREFIJO + c)];
      const pares = await AsyncStorage.multiGet(claves);
      const v = Object.fromEntries(pares);
      let d: Datos | undefined;
      let migrar = false;
      if (v[CLAVE_BASE]) {
        d = { ...JSON.parse(v[CLAVE_BASE]!) } as Datos;
        for (const c of COLECCIONES) (d as any)[c] = v[PREFIJO + c] ? JSON.parse(v[PREFIJO + c]!) : [];
      } else {
        const t = await AsyncStorage.getItem(CLAVE_V1);
        if (t) { d = JSON.parse(t) as Datos; migrar = true; }
      }
      if (d) {
        const nuevo: Datos = { ...DATOS_VACIOS, ...d, config: { ...CONFIG_INICIAL, ...d.config } };
        nuevo.recordatorios = compactarRecordatorios(nuevo.recordatorios ?? []);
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
      for (const c of COLECCIONES) if (g[c] !== datos[c]) pares.push([PREFIJO + c, JSON.stringify(datos[c])]);
      if (!pares.length) return;
      AsyncStorage.multiSet(pares)
        .then(() => {
          g.base = bTexto;
          for (const c of COLECCIONES) g[c] = datos[c];
          if (borrarV1.current) {
            borrarV1.current = false;
            AsyncStorage.removeItem(CLAVE_V1).catch(() => {});
          }
        })
        .catch((e) => console.warn('CobroYa: no se pudieron guardar los datos', e));
    }, 250);
    return () => clearTimeout(t);
  }, [datos, cargado]);

  const act = useCallback((fn: (d: Datos) => Datos) => {
    const nuevo = fn(ref.current);
    ref.current = nuevo;
    setDatos(nuevo);
  }, []);


  /** Aplica una acción que puede fallar: si falla, no cambia nada. */
  const paso = useCallback(<T,>(fn: (d: Datos) => Paso<T>): Resultado<T> => {
    const { datos: nuevo, r } = fn(ref.current);
    if (r.ok) act(() => nuevo);
    return r;
  }, [act]);

  const store = useMemo<Store>(() => ({
    datos,
    cargado,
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
    cerrarSesion: () => act((d) => ({ ...d, sesion: undefined })),
    cargarEjemplo: () => act((d) => A.agregarEjemplo(d)),
    borrarTodo: () => act(() => DATOS_VACIOS),
  }), [datos, cargado, act, paso]);

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore fuera de StoreProvider');
  return s;
}
