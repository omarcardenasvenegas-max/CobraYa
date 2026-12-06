// Datos de la empresa que se muestran en la app y en las páginas web (privacidad, eliminar cuenta, pago).
// Los marcados con PENDIENTE los tiene que definir Omar antes de publicar en Play Store.

/** Dirección web donde se publica la página de pago (`npx expo export -p web`). Sin barra final. */
export const URL_WEB = (process.env.EXPO_PUBLIC_URL_WEB ?? 'https://cobroya.bo').replace(/\/$/, '');

/** PENDIENTE: WhatsApp de soporte, con código de país y sin "+" (ej. 59171234567). */
export const SOPORTE_WHATSAPP = process.env.EXPO_PUBLIC_SOPORTE_WHATSAPP ?? '59170000000';

/** PENDIENTE: correo de soporte y de pedidos de privacidad. */
export const CORREO_SOPORTE = process.env.EXPO_PUBLIC_CORREO_SOPORTE ?? 'soporte@cobroya.bo';

/** PENDIENTE: nombre legal del responsable (persona o empresa) y ciudad. */
export const RESPONSABLE = process.env.EXPO_PUBLIC_RESPONSABLE ?? 'CobroYa (Bolivia)';

export const FECHA_POLITICA = '1 de diciembre de 2026';
