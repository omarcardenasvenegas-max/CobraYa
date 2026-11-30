// Catálogo de artículos: lista con buscador y categorías, crear, editar, borrar y cargar una lista pegada.
import { useMemo, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import type { Articulo, Categoria } from '@/lib/types';
import { useStore } from '@/lib/store';
import { aCentavos, bs, centavosATexto } from '@/lib/formato';
import { articulosActivos, buscarArticulos, CATEGORIAS, NOMBRE_CATEGORIA } from '@/lib/catalogo';
import { Aviso, Boton, C, Campo, Chips, Tarjeta, Vacio, s } from '@/ui/componentes';
import { avisar, confirmar } from '@/ui/dialogos';

type Filtro = Categoria | 'todas';
type Modo = 'lista' | 'formulario' | 'importar';

export default function Catalogo() {
  const st = useStore();
  const todos = st.datos.articulos;
  const arts = useMemo(() => articulosActivos(todos), [todos]);
  const [q, setQ] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [modo, setModo] = useState<Modo>('lista');

  // Formulario de un artículo (nuevo o editado)
  const [editando, setEditando] = useState<Articulo | undefined>();
  const [nombre, setNombre] = useState('');
  const [precioTxt, setPrecioTxt] = useState('');
  const [categoria, setCategoria] = useState<Categoria>('comida');
  const [error, setError] = useState('');

  // Cargar lista
  const [lista, setLista] = useState('');
  const [catLista, setCatLista] = useState<Categoria>('comida');

  const visibles = useMemo(
    () => buscarArticulos(arts, q, filtro === 'todas' ? undefined : filtro).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    [arts, q, filtro],
  );

  function abrirFormulario(a?: Articulo) {
    setEditando(a);
    setNombre(a?.nombre ?? '');
    setPrecioTxt(a ? centavosATexto(a.precio) : '');
    setCategoria(a?.categoria ?? (filtro === 'todas' ? 'comida' : filtro));
    setError('');
    setModo('formulario');
  }

  function guardar(otro: boolean) {
    const r = st.guardarArticulo({ id: editando?.id, nombre, categoria, precio: aCentavos(precioTxt) });
    if (!r.ok) return setError(r.error);
    if (otro) { setNombre(''); setPrecioTxt(''); setError(''); setEditando(undefined); }
    else setModo('lista');
  }

  function borrar(a: Articulo) {
    confirmar('Borrar artículo', `"${a.nombre}" sale del catálogo. Las ventas que ya lo tienen lo siguen mostrando.`, 'Borrar', () => {
      st.eliminarArticulo(a.id);
      setModo('lista');
    }, true);
  }

  function importar() {
    const r = st.importarArticulos(lista, catLista);
    if (!r.ok) return avisar('No se pudo cargar', r.error);
    const { nuevos, actualizados, errores } = r.valor;
    const partes = [`${nuevos} nuevos`, `${actualizados} con precio o categoría actualizados`];
    const detalle = errores.slice(0, 5).map((e) => `Línea ${e.linea}: ${e.error}`).join('\n');
    avisar('Lista cargada', partes.join(', ') + (errores.length ? `.\n\n${errores.length} líneas no se cargaron:\n${detalle}` : '.'));
    if (!errores.length) { setLista(''); setModo('lista'); }
  }

  const cabecera = (
    <View>
      {modo === 'formulario' && (
        <Tarjeta>
          <Text style={[s.etiqueta, { fontSize: 15 }]}>{editando ? 'Editar artículo' : 'Nuevo artículo'}</Text>
          <Campo etiqueta="Nombre" placeholder="Ej. Arroz 1 kg" value={nombre} onChangeText={setNombre} autoFocus={!editando} />
          <Campo etiqueta="Precio (Bs)" placeholder="0" keyboardType="decimal-pad" value={precioTxt} onChangeText={setPrecioTxt} error={error || undefined} />
          <Chips etiqueta="Categoría" opciones={CATEGORIAS} valor={categoria} onChange={setCategoria} />
          <Boton titulo="Guardar" onPress={() => guardar(false)} />
          {!editando && <Boton tipo="secundario" titulo="Guardar y agregar otro" onPress={() => guardar(true)} estilo={{ marginTop: 8 }} />}
          {editando && <Boton tipo="peligro" titulo="Borrar del catálogo" onPress={() => borrar(editando)} estilo={{ marginTop: 8 }} />}
          <Boton tipo="texto" titulo="Cancelar" onPress={() => setModo('lista')} />
        </Tarjeta>
      )}

      {modo === 'importar' && (
        <Tarjeta>
          <Text style={[s.etiqueta, { fontSize: 15 }]}>Cargar una lista</Text>
          <Text style={[s.suave, { marginBottom: 10 }]}>
            Pega una línea por artículo: nombre; precio; categoría. La categoría es opcional. Sirve copiar desde Excel. Si un artículo ya existe, se actualiza su precio.
          </Text>
          <Campo
            etiqueta="Lista"
            multiline
            placeholder={'Arroz 1 kg; 9,50; comida\nLavandina 1 L; 8; limpieza\nParacetamol 500 mg caja x10; 5; salud'}
            value={lista}
            onChangeText={setLista}
            autoCapitalize="none"
          />
          <Chips etiqueta="Categoría si la línea no dice" opciones={CATEGORIAS} valor={catLista} onChange={setCatLista} />
          <Boton titulo="Cargar" onPress={importar} deshabilitado={!lista.trim()} />
          <Boton tipo="texto" titulo="Cancelar" onPress={() => setModo('lista')} />
        </Tarjeta>
      )}

      {modo === 'lista' && (
        <View style={s.fila2}>
          <Boton estilo={{ flex: 1 }} titulo="+ Nuevo artículo" onPress={() => abrirFormulario()} />
          <Boton estilo={{ flex: 1 }} tipo="secundario" titulo="Cargar lista" onPress={() => setModo('importar')} />
        </View>
      )}

      <View style={{ height: 12 }} />
      <Campo etiqueta={`Buscar en ${arts.length} artículos`} placeholder="Nombre, ej. aceite 900" value={q} onChangeText={setQ} />
      <Chips<Filtro> opciones={[{ valor: 'todas', texto: 'Todas' }, ...CATEGORIAS]} valor={filtro} onChange={setFiltro} />
      {arts.length === 0 && modo === 'lista' && (
        <Aviso texto="Con el catálogo eliges los artículos al crear un cobro y la app suma el monto y escribe el concepto por ti." />
      )}
    </View>
  );

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: C.fondo }}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      keyboardShouldPersistTaps="handled"
      data={visibles}
      keyExtractor={(a) => a.id}
      ListHeaderComponent={cabecera}
      ListEmptyComponent={arts.length ? <Vacio texto="Ningún artículo coincide." /> : undefined}
      initialNumToRender={30}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => abrirFormulario(item)}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }, pressed && { opacity: 0.6 }]}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '600', color: C.texto }}>{item.nombre}</Text>
            <Text style={s.suave}>{NOMBRE_CATEGORIA[item.categoria]}</Text>
          </View>
          <Text style={{ fontSize: 15, fontWeight: '700', color: C.texto }}>{bs(item.precio)}</Text>
        </Pressable>
      )}
    />
  );
}
