// Guardar listas grandes en AsyncStorage sin chocar con los topes de Android.
// En Android cada valor se lee con un CursorWindow de ~2 MB: un valor más grande no se puede volver a leer
// (la app abriría vacía). Por eso una lista grande se guarda en partes de hasta ~512 KB.

/** Tamaño máximo de cada parte, en caracteres de JSON. */
export const TOPE_PARTE = 512 * 1024;

/** Divide una lista en textos JSON (cada uno es una lista válida) de hasta `tope` caracteres. */
export function partir(lista: unknown[], tope = TOPE_PARTE): string[] {
  const partes: string[] = [];
  let actual: string[] = [];
  let largo = 2;
  for (const x of lista) {
    const t = JSON.stringify(x);
    if (actual.length && largo + t.length + 1 > tope) {
      partes.push('[' + actual.join(',') + ']');
      actual = [];
      largo = 2;
    }
    actual.push(t);
    largo += t.length + 1;
  }
  partes.push('[' + actual.join(',') + ']');
  return partes;
}

/** Valor guardado en la clave principal cuando la lista va en varias partes. */
export interface Indice { partes: number }

export function esIndice(v: unknown): v is Indice {
  return !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as Indice).partes === 'number';
}

export const claveParte = (clave: string, i: number) => `${clave}#${i}`;
