// Pantalla 10. Más.
import { router } from 'expo-router';
import { Alert, Linking, Pressable, Text, View } from 'react-native';
import { useStore, type InfoSync } from '@/lib/store';
import { diasPruebaRestantes, enPrueba, planEfectivo } from '@/lib/planes';
import { C, Pantalla, Tarjeta, s } from '@/ui/componentes';
import { confirmar } from '@/ui/dialogos';
import { SOPORTE_WHATSAPP } from '@/lib/empresa';
import Constants from 'expo-constants';


function Opcion({ icono, titulo, sub, onPress, color }: { icono: string; titulo: string; sub?: string; onPress: () => void; color?: string }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14, gap: 14, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }, pressed && { opacity: 0.6 }]}>
      <Text style={{ fontSize: 20, width: 28, textAlign: 'center' }}>{icono}</Text>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: color ?? C.texto }}>{titulo}</Text>
        {sub ? <Text style={s.suave}>{sub}</Text> : null}
      </View>
      <Text style={{ color: C.suave, fontSize: 18 }}>›</Text>
    </Pressable>
  );
}

function textoSync(i: InfoSync): string {
  const hace = i.ultima ? new Date(i.ultima).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' }) : '';
  if (i.estado === 'sincronizando') return 'Guardando en la nube…';
  if (i.estado === 'sin_sesion') return 'Ingresa con tu celular para guardar en la nube';
  if (i.pendientes) return `${i.pendientes} ${i.pendientes === 1 ? 'cambio' : 'cambios'} por subir${i.estado === 'sin_conexion' ? ' · sin conexión' : ''}`;
  if (i.estado === 'sin_conexion') return 'Sin conexión: tus datos están seguros en el teléfono';
  return `Todo guardado en la nube${hace ? ' · ' + hace : ''}`;
}

export default function Mas() {
  const st = useStore();
  const n = st.datos.negocio!;
  const plan = planEfectivo(n);
  const textoPlan = enPrueba(n) ? `Prueba Pro · ${diasPruebaRestantes(n)} días` : plan.nombre;

  return (
    <Pantalla>
      <Tarjeta estilo={{ paddingVertical: 4 }}>
        <Opcion icono="🏪" titulo="Mi negocio y QR" sub={`${n.nombre} · ${st.datos.qrs.length} QR`} onPress={() => router.push('/negocio')} />
        <Opcion icono="📦" titulo="Catálogo de artículos" sub={`${st.datos.articulos.filter((x) => !x.archivado).length} artículos · precios y categorías`} onPress={() => router.push('/catalogo')} />
        <Opcion icono="🔔" titulo="Recordatorios" sub="Cuándo recordar y mensajes" onPress={() => router.push('/recordatorios')} />
        <Opcion icono="📊" titulo="Reportes" sub="Panel, deudores y exportar" onPress={() => router.push('/reportes')} />
        <Opcion icono="⭐" titulo="Plan y suscripción" sub={textoPlan} onPress={() => router.push('/plan')} />
        <Opcion icono="🔒" titulo="Privacidad" sub="Qué datos guardamos y para qué" onPress={() => router.push('/privacidad')} />
        <Opcion icono="💬" titulo="Ayuda por WhatsApp" onPress={() => Linking.openURL(`https://wa.me/${SOPORTE_WHATSAPP}?text=${encodeURIComponent('Hola, necesito ayuda con CobroYa')}`)} />
      </Tarjeta>
      {st.conServidor && (
        <Tarjeta estilo={{ paddingVertical: 4 }}>
          <Opcion icono={st.sync.pendientes || st.sync.estado === 'sin_conexion' ? '⏳' : '☁️'} titulo="Copia en la nube" sub={textoSync(st.sync)} onPress={() => st.sincronizar()} />
        </Tarjeta>
      )}
      <Tarjeta estilo={{ paddingVertical: 4 }}>
        <Opcion
          icono="🧪"
          titulo="Cargar datos de ejemplo"
          sub="Para probar la app con clientes y cobros ficticios"
          onPress={() => confirmar('Cargar ejemplo', 'Se agregan 4 clientes y 5 cobros de prueba.', 'Cargar', () => st.cargarEjemplo())}
        />
        <Opcion
          icono="🚪"
          titulo="Cerrar sesión"
          onPress={() => confirmar(
            'Cerrar sesión',
            st.conServidor ? 'Tus datos quedan guardados en la nube y se borran de este teléfono. Para verlos, vuelve a ingresar con tu celular.' : 'Tus datos quedan guardados en este teléfono.',
            'Cerrar sesión',
            async () => {
              if (await st.cerrarSesion()) { router.replace('/bienvenida'); return; }
              // Sin internet quedan cambios sin subir: se avisa antes de borrarlos del teléfono.
              confirmar(
                'Hay cambios sin subir',
                `${st.sync.pendientes || 'Algunos'} cambios todavía no llegaron a la nube (¿sin internet?). Si cierras sesión ahora, se pierden. Conéctate y vuelve a intentar.`,
                'Cerrar sesión igual',
                async () => { await st.cerrarSesion(true); router.replace('/bienvenida'); },
                true,
              );
            },
          )}
        />
        {st.conServidor ? (
          <Opcion
            icono="🗑️"
            color={C.rojo}
            titulo="Eliminar mi cuenta"
            sub="Borra tu negocio, clientes, cobros e imágenes de la nube y de este teléfono"
            onPress={() => confirmar('¿Eliminar tu cuenta?', 'Se borran para siempre tu negocio, clientes, cobros, pagos y comprobantes, en la nube y en este teléfono. No se puede deshacer.', 'Eliminar cuenta', async () => {
              const e = await st.eliminarCuenta();
              if (e) Alert.alert('No se pudo eliminar', e);
              else router.replace('/bienvenida');
            }, true)}
          />
        ) : (
          <Opcion
            icono="🗑️"
            color={C.rojo}
            titulo="Borrar todos los datos"
            onPress={() => confirmar('¿Borrar todo?', 'Se eliminan el negocio, clientes, cobros y pagos de este teléfono. No se puede deshacer.', 'Borrar todo', () => { st.borrarTodo(); router.replace('/bienvenida'); }, true)}
          />
        )}
      </Tarjeta>
      <Text style={[s.suave, { textAlign: 'center', marginTop: 8 }]}>CobroYa no recibe ni mueve tu dinero: tus clientes te pagan directo a tu cuenta.</Text>
      <Text style={[s.suave, { textAlign: 'center', marginTop: 4 }]}>Versión {Constants.expoConfig?.version ?? '1.0.0'}</Text>
    </Pantalla>
  );
}
