// Plan y pago de la suscripción (también por QR, conciliado igual que cualquier cobro).
import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { hayServidor, urlPublica } from '@/lib/servidor';
import type { PlanId } from '@/lib/types';
import { useStore } from '@/lib/store';
import { diasPruebaRestantes, enPrueba, limiteTexto, planEfectivo, PLANES } from '@/lib/planes';
import { elegirImagen } from '@/lib/dispositivo';
import { fechaLarga, hoy, sumarDias } from '@/lib/formato';
import { Aviso, Boton, C, Chips, Imagen, Pantalla, Tarjeta, s } from '@/ui/componentes';

const si = (b: boolean) => (b ? 'Sí' : 'No');

/** QR de la cuenta bancaria de CobroYa para cobrar las suscripciones. Se sube una vez al bucket público "qrs". */
const QR_COBROYA = hayServidor ? urlPublica('qrs', 'cobroya/suscripcion.png') : undefined;

function QrCobroYa() {
  const [falla, setFalla] = useState(!QR_COBROYA);
  if (falla) return <Aviso tipo="alerta" texto="El QR de cobro de CobroYa no está disponible ahora. Escríbenos por WhatsApp desde Más › Ayuda y te lo enviamos." />;
  return <Image source={{ uri: QR_COBROYA }} onError={() => setFalla(true)} style={{ width: '100%', height: 260, borderRadius: 10, marginBottom: 8 }} resizeMode="contain" />;
}

export default function Plan() {
  const st = useStore();
  const n = st.datos.negocio!;
  const [elegido, setElegido] = useState<PlanId>();
  const [periodo, setPeriodo] = useState<'mensual' | 'anual'>('mensual');
  const [comprobante, setComprobante] = useState<string>();
  const sol = n.solicitudPlan;

  return (
    <Pantalla>
      <Tarjeta>
        <Text style={s.suave}>Tu plan</Text>
        <Text style={s.grande}>{planEfectivo(n).id === n.plan ? PLANES[n.plan].nombre : enPrueba(n) ? PLANES.pro.nombre : PLANES.gratis.nombre}</Text>
        {enPrueba(n) && <Text style={{ color: C.primario, fontWeight: '700' }}>Prueba Pro activa: {diasPruebaRestantes(n)} días restantes</Text>}
        {n.plan !== 'gratis' && n.planVence && (n.planVence >= hoy()
          ? <Text style={s.suave}>Pagado hasta el {fechaLarga(n.planVence)}</Text>
          : <Text style={{ color: C.rojo, fontWeight: '700' }}>Tu plan {PLANES[n.plan].nombre} venció el {fechaLarga(n.planVence)}. Renueva para seguir usándolo.</Text>)}
      </Tarjeta>
      {sol && (
        <Aviso texto={`Pago del plan ${PLANES[sol.plan].nombre} (${sol.periodo}) enviado el ${fechaLarga(sol.fecha)}. Lo activamos cuando confirmemos el pago en nuestra cuenta.`} />
      )}

      {(['gratis', 'basico', 'pro'] as PlanId[]).map((id) => {
        const p = PLANES[id];
        const actual = planEfectivo(n).id === id && !enPrueba(n);
        return (
          <Tarjeta key={id} estilo={elegido === id ? { borderColor: C.primario, borderWidth: 2 } : undefined}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Text style={{ fontSize: 18, fontWeight: '800', color: C.texto }}>{p.nombre}</Text>
              <Text style={{ fontSize: 18, fontWeight: '800', color: C.primario }}>Bs {p.precioMensual}<Text style={s.suave}>/mes</Text></Text>
            </View>
            <Text style={s.suave}>Cobros activos: {limiteTexto(p.cobrosActivos)} · Clientes: {limiteTexto(p.clientes)} · QR: {p.qrs}</Text>
            <Text style={s.suave}>Recordatorios: {p.plantillasPropias ? 'programados, plantillas propias' : p.recordatoriosProgramados ? 'programados con plantillas' : 'manuales'}</Text>
            <Text style={s.suave}>Cuotas y abonos: {si(p.cuotas)} · Comprobante: {p.logoEnComprobante ? 'con tu logo' : 'marca CobroYa'}</Text>
            <Text style={s.suave}>Exportar Excel/PDF: {si(p.exportar)} · Usuarios: {p.usuarios}</Text>
            {id !== 'gratis' && (!actual || (n.planVence ?? '9999') <= sumarDias(hoy(), 7)) && (
              <Boton compacto tipo={elegido === id ? 'primario' : 'secundario'} estilo={{ marginTop: 10 }} titulo={`${actual ? 'Renovar' : 'Elegir'} ${p.nombre}`} onPress={() => setElegido(id)} />
            )}
            {actual && <Text style={{ color: C.verde, fontWeight: '700', marginTop: 8 }}>Plan actual</Text>}
          </Tarjeta>
        );
      })}

      {elegido && (
        <Tarjeta>
          <Text style={s.titulo}>Pagar plan {PLANES[elegido].nombre}</Text>
          <Chips<'mensual' | 'anual'>
            opciones={[
              { valor: 'mensual', texto: `Mensual · Bs ${PLANES[elegido].precioMensual}` },
              { valor: 'anual', texto: `Anual · Bs ${PLANES[elegido].precioAnual} (2 meses gratis)` },
            ]}
            valor={periodo}
            onChange={setPeriodo}
          />
          <Text style={[s.suave, { marginBottom: 8 }]}>
            1. Escanea el QR de CobroYa desde la app de tu banco y paga Bs {periodo === 'anual' ? PLANES[elegido].precioAnual : PLANES[elegido].precioMensual}.{'\n'}
            2. Sube la captura del comprobante.{'\n'}
            3. Activamos tu plan cuando confirmemos el pago.
          </Text>
          <QrCobroYa />
          <Imagen uri={comprobante} alto={180} />
          <Boton tipo="secundario" titulo={comprobante ? 'Cambiar comprobante' : 'Subir comprobante'} onPress={async () => setComprobante(await elegirImagen() ?? comprobante)} />
          <Boton titulo="Enviar comprobante" deshabilitado={!comprobante} onPress={() => { st.solicitarPlan(elegido, periodo, comprobante); setElegido(undefined); setComprobante(undefined); }} />
        </Tarjeta>
      )}
    </Pantalla>
  );
}
