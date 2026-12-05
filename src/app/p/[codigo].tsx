// Pantalla 11. Página de pago del cliente (Flujo B).
// Es una ruta web (cobroya.bo/p/CODIGO) que no pide registro: se publica con `npx expo export -p web`.
// Para el cliente lee el cobro del servidor (función pública pagina_pago) y sube el comprobante con
// subir_comprobante. Dentro de la app del comerciante, si el cobro está en el teléfono, se muestra como vista previa.
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Text, View } from 'react-native';
import { enviarComprobante, hayServidor, leerPaginaPago, type PaginaPago as Modelo } from '@/lib/servidor';
import { useStore } from '@/lib/store';
import { estadoCobro, pagosDe, saldo, vencimientoEfectivo } from '@/lib/logica';
import { aCentavos, bs, fechaLarga, hoy } from '@/lib/formato';
import { compartirArchivo, elegirImagen } from '@/lib/dispositivo';
import { Aviso, Boton, C, Campo, Imagen, Pantalla, Tarjeta, Vacio, s, useUriVisible } from '@/ui/componentes';

function Logo({ uri }: { uri: string }) {
  const v = useUriVisible(uri);
  return v ? <Image source={{ uri: v }} style={{ width: 64, height: 64, borderRadius: 12, marginBottom: 6 }} /> : null;
}

export default function PaginaPago() {
  const { codigo } = useLocalSearchParams<{ codigo: string }>();
  const { datos } = useStore();
  const local = datos.negocio && datos.cobros.some((x) => x.enlace === codigo?.toUpperCase());
  if (!local && hayServidor) return <PaginaDelServidor codigo={(codigo ?? '').toUpperCase()} />;
  return <VistaPrevia codigo={codigo} />;
}

/** Lo que ve el cliente que abre el enlace: datos del servidor, sin sesión. */
function PaginaDelServidor({ codigo }: { codigo: string }) {
  const [m, setM] = useState<Modelo | 'reemplazado' | null | undefined>();
  const [errorCarga, setErrorCarga] = useState(false);
  const [subiendo, setSubiendo] = useState(false);
  const [comprobante, setComprobante] = useState<string>();
  const [montoTxt, setMontoTxt] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const [error, setError] = useState('');

  const cargar = () => {
    setErrorCarga(false);
    leerPaginaPago(codigo).then(setM).catch(() => setErrorCarga(true));
  };
  useEffect(cargar, [codigo]); // eslint-disable-line react-hooks/exhaustive-deps

  if (errorCarga) return <Pantalla><Vacio texto="No se pudo cargar el cobro. Revisa tu conexión." /><Boton titulo="Reintentar" onPress={cargar} /></Pantalla>;
  if (m === undefined) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.primario} size="large" /></View>;
  if (m === null) return <Vacio texto="Enlace de pago no encontrado. Revisa que esté completo." />;
  if (m === 'reemplazado') return <Vacio texto="Este enlace fue reemplazado por uno nuevo. Pide al negocio el enlace actualizado." />;

  async function enviar() {
    if (!comprobante || m === null || m === undefined || m === 'reemplazado') return;
    setEnviando(true);
    setError('');
    const monto = aCentavos(montoTxt);
    const e = await enviarComprobante(codigo, m.negocioId, comprobante, monto > 0 ? monto : 0);
    setEnviando(false);
    if (e) { setError(e); return; }
    setEnviado(true);
    setSubiendo(false);
  }

  const pendienteConfirmar = m.estado === 'por_confirmar';
  const vencido = m.vencimiento < hoy();
  return (
    <Pantalla>
      <View style={{ alignItems: 'center', marginBottom: 12, marginTop: 8 }}>
        {m.logo ? <Image source={{ uri: m.logo }} style={{ width: 64, height: 64, borderRadius: 12, marginBottom: 6 }} /> : null}
        <Text style={{ fontSize: 20, fontWeight: '800', color: C.texto }}>{m.negocio}</Text>
      </View>
      {m.estado === 'anulado' ? (
        <Tarjeta><Text style={s.titulo}>Este cobro fue anulado.</Text></Tarjeta>
      ) : m.estado === 'pagado' ? (
        <Tarjeta estilo={{ borderColor: C.verde }}>
          <Text style={[s.titulo, { color: C.verde }]}>✓ Pagado. ¡Gracias!</Text>
          <Text style={s.suave}>{m.concepto} · {bs(m.monto)}</Text>
        </Tarjeta>
      ) : (
        <>
          <Tarjeta>
            <Text style={s.suave}>{m.concepto}</Text>
            <Text style={{ fontSize: 40, fontWeight: '900', color: C.texto }}>{bs(m.saldo)}</Text>
            <Text style={[s.suave, vencido && { color: C.rojo }]}>Vence el {fechaLarga(m.vencimiento)}</Text>
          </Tarjeta>
          {m.ultimoRechazo && !pendienteConfirmar && !enviado && (
            <Aviso tipo="error" texto={`Tu comprobante anterior no pudo confirmarse: ${m.ultimoRechazo}. Puedes subir otro.`} />
          )}
          {(enviado || pendienteConfirmar) && <Aviso texto="Recibimos tu comprobante. El negocio lo confirmará cuando vea el pago en su banco." />}
          {m.qr ? (
            <Tarjeta>
              <Text style={[s.etiqueta, { textAlign: 'center' }]}>Escanea con la app de tu banco</Text>
              <Imagen uri={m.qr} alto={300} />
              {m.qrTipo === 'fijo' && (
                <Text style={[s.suave, { textAlign: 'center', marginTop: 6 }]}>Escribe el monto exacto: <Text style={{ fontWeight: '800', color: C.texto }}>{bs(m.saldo)}</Text></Text>
              )}
              <Boton tipo="secundario" titulo="Guardar QR" onPress={() => compartirArchivo(m.qr!, 'Guardar QR', 'image/jpeg')} />
            </Tarjeta>
          ) : (
            <Aviso tipo="alerta" texto="El negocio aún no cargó su QR." />
          )}
          {!enviado && !pendienteConfirmar && !subiendo && <Boton titulo="Ya pagué, subir comprobante" onPress={() => setSubiendo(true)} />}
          {subiendo && (
            <Tarjeta>
              <Imagen uri={comprobante} alto={220} />
              <Boton tipo="secundario" titulo={comprobante ? 'Cambiar captura' : 'Elegir captura del comprobante'} onPress={async () => setComprobante(await elegirImagen() ?? comprobante)} />
              <Campo etiqueta="Monto pagado (opcional)" keyboardType="decimal-pad" placeholder={String(m.saldo / 100)} value={montoTxt} onChangeText={setMontoTxt} error={error || undefined} />
              <Boton titulo={enviando ? 'Enviando…' : 'Enviar comprobante'} deshabilitado={!comprobante || enviando} onPress={enviar} />
            </Tarjeta>
          )}
        </>
      )}
      <Text style={[s.suave, { textAlign: 'center', marginTop: 16 }]}>Pagas directo a la cuenta de {m.negocio}. CobroYa no recibe tu dinero.</Text>
    </Pantalla>
  );
}

/** Vista previa dentro de la app del comerciante, con los datos del teléfono. */
function VistaPrevia({ codigo }: { codigo?: string }) {
  const st = useStore();
  const { datos } = st;
  const [subiendo, setSubiendo] = useState(false);
  const [comprobante, setComprobante] = useState<string>();
  const [montoTxt, setMontoTxt] = useState('');
  const [enviado, setEnviado] = useState(false);

  const c = datos.cobros.find((x) => x.enlace === codigo?.toUpperCase());
  const viejo = datos.cobros.some((x) => x.enlacesAnteriores.includes(codigo?.toUpperCase() ?? ''));
  const n = datos.negocio;

  if (!c || !n) {
    return <Vacio texto={viejo ? 'Este enlace fue reemplazado por uno nuevo. Pide al negocio el enlace actualizado.' : 'Enlace de pago no encontrado.'} />;
  }
  const e = estadoCobro(datos, c);
  const qr = datos.qrs.find((q) => q.id === c.qrId) ?? datos.qrs.find((q) => q.porDefecto) ?? datos.qrs[0];
  const sal = saldo(datos, c);
  const ultimoRechazo = pagosDe(datos, c.id).find((p) => p.origen === 'cliente' && p.estado === 'rechazado');
  const pendienteConfirmar = pagosDe(datos, c.id).some((p) => p.origen === 'cliente' && p.estado === 'por_confirmar');

  function enviar() {
    if (!c || !comprobante) return;
    const m = aCentavos(montoTxt);
    st.registrarPago({ cobroId: c.id, monto: m > 0 ? m : sal, fecha: hoy(), medio: 'qr', comprobante, origen: 'cliente' });
    setEnviado(true);
    setSubiendo(false);
  }

  return (
    <Pantalla>
      <Aviso texto="Vista previa: así ve tu cliente la página de pago. No necesita instalar nada ni registrarse." />
      <View style={{ alignItems: 'center', marginBottom: 12 }}>
        {n.logo ? <Logo uri={n.logo} /> : null}
        <Text style={{ fontSize: 20, fontWeight: '800', color: C.texto }}>{n.nombre}</Text>
      </View>

      {e === 'anulado' ? (
        <Tarjeta><Text style={s.titulo}>Este cobro fue anulado.</Text></Tarjeta>
      ) : e === 'pagado' ? (
        <Tarjeta estilo={{ borderColor: C.verde }}>
          <Text style={[s.titulo, { color: C.verde }]}>✓ Pagado. ¡Gracias!</Text>
          <Text style={s.suave}>{c.concepto} · {bs(c.monto)}</Text>
        </Tarjeta>
      ) : (
        <>
          <Tarjeta>
            <Text style={s.suave}>{c.concepto}</Text>
            <Text style={{ fontSize: 40, fontWeight: '900', color: C.texto }}>{bs(sal)}</Text>
            <Text style={[s.suave, e === 'vencido' && { color: C.rojo }]}>Vence el {fechaLarga(vencimientoEfectivo(datos, c))}</Text>
          </Tarjeta>

          {ultimoRechazo && !pendienteConfirmar && !enviado && (
            <Aviso tipo="error" texto={`Tu comprobante anterior no pudo confirmarse: ${ultimoRechazo.motivoRechazo}. Puedes subir otro.`} />
          )}
          {(enviado || pendienteConfirmar) && (
            <Aviso texto="Recibimos tu comprobante. El negocio lo confirmará cuando vea el pago en su banco." />
          )}

          {qr ? (
            <Tarjeta>
              <Text style={[s.etiqueta, { textAlign: 'center' }]}>Escanea con la app de tu banco</Text>
              <Imagen uri={qr.imagen} alto={300} />
              {qr.tipo === 'fijo' && (
                <Text style={[s.suave, { textAlign: 'center', marginTop: 6 }]}>Escribe el monto exacto: <Text style={{ fontWeight: '800', color: C.texto }}>{bs(sal)}</Text></Text>
              )}
              <Boton tipo="secundario" titulo="Guardar QR" onPress={() => compartirArchivo(qr.imagen, 'Guardar QR', 'image/jpeg')} />
            </Tarjeta>
          ) : (
            <Aviso tipo="alerta" texto="El negocio aún no cargó su QR." />
          )}

          {!enviado && !pendienteConfirmar && !subiendo && (
            <Boton titulo="Ya pagué, subir comprobante" onPress={() => setSubiendo(true)} />
          )}
          {subiendo && (
            <Tarjeta>
              <Imagen uri={comprobante} alto={220} />
              <Boton tipo="secundario" titulo={comprobante ? 'Cambiar captura' : 'Elegir captura del comprobante'} onPress={async () => setComprobante(await elegirImagen() ?? comprobante)} />
              <Campo etiqueta="Monto pagado (opcional)" keyboardType="decimal-pad" placeholder={String(sal / 100)} value={montoTxt} onChangeText={setMontoTxt} />
              <Boton titulo="Enviar comprobante" deshabilitado={!comprobante} onPress={enviar} />
            </Tarjeta>
          )}
        </>
      )}
      <Text style={[s.suave, { textAlign: 'center', marginTop: 16 }]}>Pagas directo a la cuenta de {n.nombre}. CobroYa no recibe tu dinero.</Text>
    </Pantalla>
  );
}
