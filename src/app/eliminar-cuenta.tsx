// Página web para pedir la eliminación de la cuenta sin la app (Google Play exige este enlace).
import { Linking, Text } from 'react-native';
import { CORREO_SOPORTE, SOPORTE_WHATSAPP } from '@/lib/empresa';
import { Boton, C, Pantalla, Tarjeta, s } from '@/ui/componentes';

export default function EliminarCuenta() {
  const asunto = encodeURIComponent('Eliminar mi cuenta de CobroYa');
  const cuerpo = encodeURIComponent('Hola, quiero eliminar mi cuenta de CobroYa y todos sus datos. Mi celular registrado es: ');
  return (
    <Pantalla>
      <Tarjeta>
        <Text style={s.titulo}>Eliminar tu cuenta de CobroYa</Text>
        <Text style={{ fontSize: 15, lineHeight: 22, color: C.texto, marginTop: 8 }}>
          Desde la app: Más › Eliminar mi cuenta. Se borra al instante.{'\n\n'}
          Sin la app: escríbenos desde el celular con el que te registraste. Confirmamos que eres el dueño y eliminamos la cuenta en un máximo de 7 días.{'\n\n'}
          Se borran para siempre: tu negocio, logo y QR, tus clientes, cobros, cuotas, pagos, recordatorios y comprobantes. No guardamos copias.
        </Text>
      </Tarjeta>
      <Boton tipo="whatsapp" titulo="Pedir por WhatsApp" onPress={() => Linking.openURL(`https://wa.me/${SOPORTE_WHATSAPP}?text=${cuerpo}`)} />
      <Boton tipo="secundario" titulo={`Pedir por correo (${CORREO_SOPORTE})`} onPress={() => Linking.openURL(`mailto:${CORREO_SOPORTE}?subject=${asunto}&body=${cuerpo}`)} />
    </Pantalla>
  );
}
