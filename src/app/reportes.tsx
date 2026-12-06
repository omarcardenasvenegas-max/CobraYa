// Panel y reportes: total por cobrar, vencido, cobrado del mes, deudores; exportar a Excel o PDF.
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import type { Datos } from '@/lib/types';
import { useStore } from '@/lib/store';
import { resumen } from '@/lib/logica';
import { bs, hoy } from '@/lib/formato';
import { CANAL_NOMBRE, csvCobros, deudoresResumen, htmlReporte, porCanalResumen } from '@/lib/documentos';
import { compartirCsv, compartirPdf } from '@/lib/dispositivo';
import { planEfectivo } from '@/lib/planes';
import { NOMBRE_CATEGORIA, ventasPorArticulo, ventasPorCategoria } from '@/lib/catalogo';
import { Aviso, Boton, C, Dato, Pantalla, Tarjeta, Titulo, Vacio, s } from '@/ui/componentes';

export default function Reportes() {
  const st = useStore();
  const { datos } = st;
  const [ocupado, setOcupado] = useState(false);
  /** Exporta con todo el historial (el teléfono guarda solo lo reciente; lo antiguo está en la nube). */
  async function conHistorial(fn: (d: Datos) => Promise<void>) {
    setOcupado(true);
    let d = datos;
    try { d = await st.historialCompleto(); } catch { Alert.alert('Sin conexión', 'Se exporta solo lo guardado en este teléfono (últimos 60 días de cobros cerrados).'); }
    try { await fn(d); } finally { setOcupado(false); }
  }
  const r = resumen(datos);
  const plan = planEfectivo(datos.negocio);
  const canales = porCanalResumen(datos);
  const deudores = deudoresResumen(datos);
  const desde = hoy().slice(0, 7) + '-01';
  const categorias = ventasPorCategoria(datos, desde);
  const top = ventasPorArticulo(datos, desde).slice(0, 10);

  return (
    <Pantalla>
      <Tarjeta>
        <Dato etiqueta="Por cobrar" valor={bs(r.porCobrar)} />
        <Dato etiqueta="Vencido" valor={bs(r.vencido)} color={C.rojo} />
        <Dato etiqueta="Cobrado este mes" valor={bs(r.cobradoMes)} color={C.verde} />
        <Dato etiqueta="Cobros abiertos" valor={String(r.nActivos)} />
      </Tarjeta>

      {plan.exportar ? (
        <View style={s.fila2}>
          <Boton estilo={{ flex: 1 }} tipo="secundario" titulo={ocupado ? 'Preparando…' : 'Exportar Excel'} deshabilitado={ocupado} onPress={() => conHistorial((d) => compartirCsv(`cobroya-${hoy()}.csv`, csvCobros(d)))} />
          <Boton estilo={{ flex: 1 }} tipo="secundario" titulo="Exportar PDF" deshabilitado={ocupado} onPress={() => conHistorial((d) => compartirPdf(htmlReporte(d, d.negocio!), 'Reporte de cobros'))} />
        </View>
      ) : (
        <Aviso tipo="alerta" texto="Exportar a Excel y PDF está disponible desde el plan Básico." />
      )}

      <Titulo>Por canal de venta</Titulo>
      {canales.length === 0 ? <Vacio texto="Sin datos todavía." /> : (
        <Tarjeta>
          {canales.map((c) => (
            <View key={c.canal} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }}>
              <Text style={{ fontWeight: '700', color: C.texto }}>{CANAL_NOMBRE[c.canal]} · {c.cantidad} {c.cantidad === 1 ? 'cobro' : 'cobros'}</Text>
              <Text style={s.suave}>Por cobrar {bs(c.porCobrar)} · Cobrado {bs(c.cobrado)}</Text>
            </View>
          ))}
        </Tarjeta>
      )}

      {(categorias.length > 0 || datos.articulos.length > 0) && (
        <>
          <Titulo>Ventas del mes por categoría</Titulo>
          {categorias.length === 0 ? <Vacio texto="Todavía no hay ventas con artículos del catálogo este mes." /> : (
            <Tarjeta>
              {categorias.map((c) => (
                <View key={c.categoria} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F3F4F6', flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontWeight: '700', color: C.texto }}>{NOMBRE_CATEGORIA[c.categoria]} · {c.unidades} u.</Text>
                  <Text style={{ fontWeight: '700', color: C.texto }}>{bs(c.total)}</Text>
                </View>
              ))}
            </Tarjeta>
          )}
          {top.length > 0 && (
            <>
              <Titulo>Más vendidos del mes</Titulo>
              <Tarjeta>
                {top.map((a, i) => (
                  <View key={a.nombre + i} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F3F4F6', flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <Text style={{ color: C.texto, flex: 1 }}>{i + 1}. {a.nombre} · {a.cantidad} u.</Text>
                    <Text style={{ fontWeight: '700', color: C.texto }}>{bs(a.total)}</Text>
                  </View>
                ))}
              </Tarjeta>
            </>
          )}
        </>
      )}

      <Titulo>Deudores</Titulo>
      {deudores.length === 0 ? <Vacio texto="Nadie te debe. 🎉" /> : (
        <Tarjeta estilo={{ paddingVertical: 4 }}>
          {deudores.map((x) => (
            <Text
              key={x.cliente.id}
              onPress={() => router.push({ pathname: '/cliente/[id]', params: { id: x.cliente.id } })}
              style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#F3F4F6', color: C.texto, fontSize: 15 }}
            >
              {x.cliente.nombre} · <Text style={{ fontWeight: '800' }}>{bs(x.saldo)}</Text>
            </Text>
          ))}
        </Tarjeta>
      )}
    </Pantalla>
  );
}
