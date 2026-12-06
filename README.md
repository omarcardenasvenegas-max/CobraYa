# CobroYa · App móvil (MVP)

App para que comerciantes, talleres, profesionales y distribuidores de Bolivia registren quién les debe, envíen cobros con el QR de su banco por WhatsApp, recuerden a sus clientes y concilien los pagos.

**CobroYa no recibe ni mueve dinero.** El cliente paga directo a la cuenta del comerciante escaneando el QR interoperable de su banco; el comerciante confirma el pago a mano.

Hecha con **Expo (React Native) + TypeScript + Expo Router**. Android primero; también corre en iOS y en web.

## Probarla en 5 minutos

Requisitos: [Node.js 20 o superior](https://nodejs.org) y la app **Expo Go** en tu celular Android (Play Store).

```bash
cd cobroya
npm install
npx expo start
```

Escanea el QR que aparece en la terminal con Expo Go. Para probar rápido: regístrate (el código de 6 dígitos aparece en pantalla en esta versión) y luego en **Más › Cargar datos de ejemplo**.

Para verla en el navegador: `npx expo start --web`.

## Instalar en un celular Android (APK)

Cada vez que se suben cambios a `main`, GitHub compila un APK automáticamente (también se puede lanzar a mano en **Actions › Compilar APK Android › Run workflow**).

1. Desde el celular, abre la sección **Releases** del repositorio y entra a la versión más reciente.
2. Toca el archivo `CobroYa-….apk` para descargarlo.
3. Ábrelo desde Descargas y toca **Instalar**. Si Android lo pide, permite instalar apps de este origen.

Es un APK de prueba firmado con la llave de desarrollo; para Play Store se usa el perfil `production` de EAS (abajo).

## Generar el APK con EAS (alternativa)

```bash
npm install -g eas-cli
eas login            # cuenta gratuita de expo.dev
eas build -p android --profile preview
```

Al terminar, EAS da un enlace para descargar el `.apk`. Para publicar en Play Store: `eas build -p android --profile production` y luego `eas submit -p android`.

## Qué incluye (según el diseño del MVP)

| # | Pantalla | Archivo |
|---|----------|---------|
| 1 | Bienvenida y registro (celular, código, negocio, QR, logo, ejemplo) | `src/app/bienvenida.tsx` |
| 2 | Inicio: Por cobrar, Vencido, Cobrado este mes, Para hoy, movimientos | `src/app/(tabs)/index.tsx` |
| 3 | Nuevo cobro (cliente al vuelo, canal, vencimiento, cuotas y anticipo) | `src/app/nuevo-cobro.tsx` |
| 4 | Compartir cobro (WhatsApp, copiar texto, imagen del QR, otra app) | `src/app/cobro/[id]/compartir.tsx` |
| 5 | Lista de cobros con pestañas por estado, buscador y filtros | `src/app/(tabs)/cobros.tsx` |
| 6 | Detalle del cobro (pagos, cuotas, recordar, editar, anular) | `src/app/cobro/[id]/index.tsx` |
| 7 | Registrar pago / conciliar (confirmar o rechazar con motivo) | `src/app/cobro/[id]/pago.tsx` |
| 8 | Clientes y ficha del cliente ("Recordar todo") | `src/app/(tabs)/clientes.tsx`, `src/app/cliente/` |
| 9 | Recordatorios (cuándo, tono, plantillas, aviso diario 8:00) | `src/app/recordatorios.tsx` |
| 10 | Más: Mi negocio y QR, Reportes, Plan, Ayuda, Cerrar sesión | `src/app/(tabs)/mas.tsx`, `negocio.tsx`, `reportes.tsx`, `plan.tsx` |
| 12 | Catálogo de artículos (nombre, categoría, precio; cargar una lista pegada). En Nuevo cobro se eligen con cantidades y la app suma el monto | `src/app/catalogo.tsx`, `src/lib/catalogo.ts` |
| 11 | Página de pago del cliente (QR, "Ya pagué, subir comprobante") | `src/app/p/[codigo].tsx` |

Flujos A–F, los 6 estados (Pendiente, Por confirmar, Pago parcial, Vencido, Pagado, Anulado) y las reglas de negocio están en `src/lib/logica.ts`. Planes Gratis / Básico Bs 20 / Pro Bs 50 con prueba Pro de 14 días en `src/lib/planes.ts`.

Reglas implementadas: Vencido se calcula solo; el saldo solo baja con pagos confirmados; pagos parciales y "saldo a favor"; un cobro con pagos confirmados no se borra, solo se anula; editar el monto genera un enlace nuevo; los comprobantes rechazados se guardan; aviso de pagos duplicados (mismo nº de transacción o mismo monto y fecha); cuotas aplicadas a la más antigua; moneda Bs con dos decimales.

## Cómo está organizado

```
src/app/        pantallas (cada archivo es una ruta de Expo Router)
src/lib/        modelo de datos, reglas de negocio, mensajes, planes, PDF/Excel, notificaciones
src/ui/         componentes visuales comunes
supabase/       migraciones de la base de datos (Supabase) y pruebas de seguridad
scripts/        pruebas de las reglas de negocio
```

Comandos útiles: `npm run typecheck` (revisa tipos), `npm test` (15 pruebas de reglas de negocio), `npm run simular` (prueba de carga: 5 edificios × 65 departamentos y 4 condominios × 25 casas con 6 meses de expensas, pagos y deudas) y `npm run simular:emprendedores` (300 emprendedores con 150 a 220 artículos cada uno y 30+ movimientos por turno durante 6 meses; `TURNOS=3` para negocios que atienden 24 h).

## Servidor (Supabase) y sincronización

La app sigue funcionando sin internet: cada cambio se guarda primero en el teléfono y se sube cuando hay conexión
(al abrir la app, al volver a ella, cada minuto y 2 segundos después de cada cambio). Lo que cambió en el servidor
(otro teléfono del negocio, comprobantes que subió un cliente, el plan que activó CobroYa) se baja y se mezcla.
El teléfono guarda los cobros abiertos y los cerrados de los últimos 60 días; el historial completo vive en el
servidor y se usa al exportar. Así el tamaño en el teléfono deja de crecer (Android limita AsyncStorage a ~6 MB).

| Archivo | Qué hace |
|---------|----------|
| `supabase/migrations/` | Base de datos: tablas, seguridad por negocio (RLS), página de pago pública, imágenes, planes, eliminar cuenta |
| `supabase/pruebas/seguridad.sql` | Pruebas de seguridad (`npm run test:sql`, necesita PostgreSQL local) |
| `src/lib/sync.ts` | Reglas de sincronización (funciones puras, `npm run test:sync`) |
| `src/lib/servidor.ts` | Conexión con Supabase: código SMS, subir/bajar, imágenes, página de pago |
| `src/lib/empresa.ts` | Datos de la empresa: dominio web, WhatsApp y correo de soporte |

Sin las variables `EXPO_PUBLIC_SUPABASE_URL` y `EXPO_PUBLIC_SUPABASE_KEY` la app funciona como antes, solo en el
teléfono. Para desarrollar con servidor: `cp .env.example .env.local`. Los builds de EAS ya las traen (`eas.json`).

**Activar un plan pagado:** el comerciante paga con el QR de CobroYa y sube el comprobante en Más › Plan. En el editor
SQL de Supabase: `select * from solicitudes_pendientes;` y luego `select aprobar_solicitud('<id>');`
(o `rechazar_solicitud`). La app recibe el plan en su siguiente sincronización. El QR de CobroYa se sube una vez al
bucket público `qrs` con el nombre `cobroya/suscripcion.png`.

**Página web (pago, privacidad, eliminar cuenta):** `npx expo export -p web` genera `dist/`; se publica con
`npx eas-cli@latest deploy --prod` (o cualquier hosting estático que devuelva `index.html` para toda ruta). La dirección
va en `EXPO_PUBLIC_URL_WEB` (eas.json).

## Lo que falta para producción

Ver el checklist de lanzamiento. En resumen, lo que necesita cuentas de Omar: proveedor de SMS en Supabase,
dominio y hosting de la página web, cuenta de Google Play, QR bancario de CobroYa y número de WhatsApp de soporte.

Fase 2 (después del MVP, según el diseño): QR dinámico y conciliación automática con bancos, API de WhatsApp Business, push en segundo plano, iOS y facturación electrónica.
