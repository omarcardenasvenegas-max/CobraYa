// Política de privacidad. Se ve dentro de la app (Más › Privacidad) y en la web (URL_WEB/privacidad),
// que es la dirección que pide Google Play.
import { Linking, Text } from 'react-native';
import { CORREO_SOPORTE, FECHA_POLITICA, RESPONSABLE, SOPORTE_WHATSAPP, URL_WEB } from '@/lib/empresa';
import { C, Pantalla, Tarjeta, s } from '@/ui/componentes';

const T = ({ children }: { children: React.ReactNode }) => <Text style={{ fontSize: 17, fontWeight: '800', color: C.texto, marginTop: 14, marginBottom: 4 }}>{children}</Text>;
const P = ({ children }: { children: React.ReactNode }) => <Text style={{ fontSize: 14, lineHeight: 21, color: C.texto, marginBottom: 6 }}>{children}</Text>;

export default function Privacidad() {
  return (
    <Pantalla>
      <Tarjeta>
        <Text style={s.titulo}>Política de privacidad de CobroYa</Text>
        <Text style={s.suave}>Vigente desde el {FECHA_POLITICA}. Responsable: {RESPONSABLE}.</Text>

        <T>Qué es CobroYa</T>
        <P>CobroYa es una app para que comerciantes y profesionales registren lo que les deben, envíen cobros con el QR de su propio banco y confirmen los pagos. CobroYa no recibe, guarda ni mueve dinero: el cliente paga directo a la cuenta del comerciante.</P>

        <T>Qué datos guardamos</T>
        <P>• Del comerciante: número de celular (para ingresar con un código por SMS), nombre y rubro del negocio, logo, imagen del QR de cobro de su banco, configuración de recordatorios y plan contratado.</P>
        <P>• De sus clientes, cargados por el comerciante: nombre, celular y notas; los cobros, cuotas, pagos, recordatorios enviados y las imágenes de comprobantes de pago. Si el comerciante elige un contacto de su teléfono, solo se copia el nombre y el número de ese contacto; la app no lee ni sube la agenda completa.</P>
        <P>• Del cliente que abre un enlace de pago: solo la imagen del comprobante y el monto que decida enviar. No pedimos registro ni datos personales.</P>
        <P>• Técnicos: los necesarios para que el servicio funcione (por ejemplo, fecha de cada cambio). No usamos publicidad ni rastreadores de terceros.</P>

        <T>Para qué los usamos</T>
        <P>Solo para prestar el servicio: mostrar al comerciante quién le debe, preparar los mensajes de cobro que él mismo envía por WhatsApp, mostrar la página de pago a su cliente, guardar una copia de seguridad, permitir usar la cuenta en otro teléfono y verificar el pago de la suscripción. No vendemos ni compartimos los datos con terceros para fines comerciales.</P>

        <T>Dónde se guardan</T>
        <P>En el teléfono del comerciante y en servidores de Supabase (Amazon Web Services, región São Paulo, Brasil), cifrados en tránsito. Cada negocio solo puede ver sus propios datos. Los códigos por SMS se envían a través de un proveedor de mensajería.</P>

        <T>Cuánto tiempo</T>
        <P>Mientras la cuenta esté activa. El teléfono guarda los cobros abiertos y los cerrados de los últimos 60 días; el historial completo queda en el servidor. Al eliminar la cuenta se borran todos los datos del negocio, de sus clientes y sus imágenes.</P>

        <T>Responsabilidad del comerciante</T>
        <P>El comerciante es quien carga los datos de sus clientes y decide enviarles mensajes; debe hacerlo solo con personas con las que tiene una relación comercial real y respetar sus derechos.</P>

        <T>Tus derechos y cómo eliminar tu cuenta</T>
        <P>Puedes ver y corregir tus datos en la app, exportarlos (Reportes › Exportar) y eliminar tu cuenta en Más › Eliminar mi cuenta. También puedes pedirlo sin la app en {URL_WEB}/eliminar-cuenta, o escribirnos.</P>

        <T>Menores de edad</T>
        <P>CobroYa está dirigido a personas mayores de 18 años que realizan una actividad comercial.</P>

        <T>Contacto</T>
        <Text style={{ fontSize: 14, color: C.primario, marginBottom: 6 }} onPress={() => Linking.openURL(`mailto:${CORREO_SOPORTE}`)}>{CORREO_SOPORTE}</Text>
        <Text style={{ fontSize: 14, color: C.primario }} onPress={() => Linking.openURL(`https://wa.me/${SOPORTE_WHATSAPP}`)}>WhatsApp +{SOPORTE_WHATSAPP}</Text>
        <P>{'\n'}Si cambiamos esta política, lo avisaremos en la app antes de que el cambio rija.</P>
      </Tarjeta>
    </Pantalla>
  );
}
