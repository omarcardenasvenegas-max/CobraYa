// Catálogo de artículos: búsqueda, total de una venta, concepto automático, carga de una lista y ventas por artículo.
// Funciones puras, sin React ni APIs del teléfono.
import type { Articulo, Categoria, Datos, ItemCobro } from './types';
import { aCentavos } from './formato';

export const CATEGORIAS: { valor: Categoria; texto: string }[] = [
  { valor: 'comida', texto: 'Comida' },
  { valor: 'limpieza', texto: 'Limpieza' },
  { valor: 'salud', texto: 'Salud' },
  { valor: 'ropa', texto: 'Ropa' },
  { valor: 'otros', texto: 'Otros' },
];

export const NOMBRE_CATEGORIA: Record<Categoria, string> = {
  comida: 'Comida', limpieza: 'Limpieza', salud: 'Salud', ropa: 'Ropa', otros: 'Otros',
};

/** Quita tildes y mayúsculas para comparar ("Jabón" = "jabon"). */
export function normalizar(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

export function totalItems(items: ItemCobro[]): number {
  return items.reduce((s, i) => s + i.precio * i.cantidad, 0);
}

/** "2× Arroz 1 kg, 1× Aceite 900 ml" */
export function conceptoDeItems(items: ItemCobro[], arts: Articulo[]): string {
  const m = new Map(arts.map((a) => [a.id, a]));
  return items.map((i) => `${i.cantidad}× ${m.get(i.articuloId)?.nombre ?? 'Artículo'}`).join(', ');
}

export function itemDe(a: Articulo, cantidad: number): ItemCobro {
  return { articuloId: a.id, cantidad, precio: a.precio };
}

/** Artículos visibles en el catálogo (sin los archivados). */
export function articulosActivos(arts: Articulo[]): Articulo[] {
  return arts.filter((a) => !a.archivado);
}

/** Busca por palabras en cualquier orden ("aceite 900" encuentra "Aceite vegetal 900 ml"), sin importar tildes. */
export function buscarArticulos(arts: Articulo[], texto: string, categoria?: Categoria): Articulo[] {
  const palabras = normalizar(texto).split(' ').filter(Boolean);
  return arts.filter((a) => {
    if (a.archivado) return false;
    if (categoria && a.categoria !== categoria) return false;
    if (!palabras.length) return true;
    const n = normalizar(a.nombre);
    return palabras.every((p) => n.includes(p));
  });
}

export function nombreRepetido(arts: Articulo[], nombre: string, ignorarId?: string): boolean {
  const n = normalizar(nombre);
  return arts.some((a) => a.id !== ignorarId && !a.archivado && normalizar(a.nombre) === n);
}

const CATEGORIA_POR_TEXTO: Record<string, Categoria> = {
  comida: 'comida', alimentos: 'comida', abarrotes: 'comida', limpieza: 'limpieza', salud: 'salud', farmacia: 'salud',
  ropa: 'ropa', vestimenta: 'ropa', otros: 'otros', otro: 'otros',
};

export interface LineaImportada {
  linea: number;
  nombre: string;
  precio: number;
  categoria: Categoria;
  error?: string;
}

/**
 * Lee una lista pegada desde Excel, WhatsApp o una nota: una línea por artículo con
 * "nombre; precio; categoría" (también con tabulaciones o barras). La categoría es opcional.
 * Ej.: "Arroz 1 kg; 9,50; comida"   "Lavandina 1 L	8	limpieza"
 */
export function leerLista(texto: string, categoriaPorDefecto: Categoria = 'otros'): LineaImportada[] {
  return texto.split(/\r?\n/).map((l, i) => ({ l: l.trim(), i })).filter((x) => x.l).map(({ l, i }) => {
    const partes = l.split(/\t|;|\|/).map((p) => p.trim()).filter((p) => p !== '');
    const nombre = partes[0] ?? '';
    const precio = partes[1] !== undefined ? aCentavos(partes[1]) : NaN;
    const cat = partes[2] ? CATEGORIA_POR_TEXTO[normalizar(partes[2])] : categoriaPorDefecto;
    let error: string | undefined;
    if (!nombre) error = 'Falta el nombre';
    else if (!(precio > 0)) error = 'Falta el precio o no es válido';
    else if (!cat) error = `Categoría desconocida: ${partes[2]}`;
    return { linea: i + 1, nombre, precio, categoria: cat ?? categoriaPorDefecto, error };
  });
}

// ---------- Ventas por artículo y categoría (cobros no anulados) ----------

export interface VentaArticulo { nombre: string; categoria: Categoria; cantidad: number; total: number }

export function ventasPorArticulo(d: Datos, desde?: string, hasta?: string): VentaArticulo[] {
  const arts = new Map((d.articulos ?? []).map((a) => [a.id, a]));
  const m = new Map<string, VentaArticulo>();
  for (const c of d.cobros) {
    if (c.anulado || !c.items || (desde && c.fechaEmision < desde) || (hasta && c.fechaEmision > hasta)) continue;
    for (const i of c.items) {
      const a = arts.get(i.articuloId);
      const v = m.get(i.articuloId) ?? { nombre: a?.nombre ?? 'Artículo borrado', categoria: a?.categoria ?? 'otros', cantidad: 0, total: 0 };
      v.cantidad += i.cantidad;
      v.total += i.cantidad * i.precio;
      m.set(i.articuloId, v);
    }
  }
  return [...m.values()].sort((a, b) => b.total - a.total);
}

export function ventasPorCategoria(d: Datos, desde?: string, hasta?: string): { categoria: Categoria; total: number; unidades: number }[] {
  const m = new Map<Categoria, { total: number; unidades: number }>();
  for (const v of ventasPorArticulo(d, desde, hasta)) {
    const x = m.get(v.categoria) ?? { total: 0, unidades: 0 };
    x.total += v.total;
    x.unidades += v.cantidad;
    m.set(v.categoria, x);
  }
  return [...m].map(([categoria, x]) => ({ categoria, ...x })).sort((a, b) => b.total - a.total);
}
