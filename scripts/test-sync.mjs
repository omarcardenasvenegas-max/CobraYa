// Pruebas de la sincronización con el servidor (sin red): npm run test:sync
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

process.env.TZ = 'America/La_Paz';
const out = mkdtempSync(join(tmpdir(), 'cobroya-sync-'));
execSync(`npx tsc src/lib/sync.ts src/lib/acciones.ts src/lib/almacen.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreConfig --types node`, { stdio: 'inherit' });
writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');
const require = createRequire(join(out, 'x.js'));
const S = require('./sync.js');
const A = require('./acciones.js');
const F = require('./formato.js');
const G = require('./almacen.js');

let n = 0;
const t = (nombre, fn) => { fn(); n++; console.log('✓', nombre); };
const HOY = '2026-12-01';
let k = 0;
const x = { hoy: () => HOY, ahora: () => HOY + 'T12:00:00.000Z', uid: F.uid, codigo: () => 'COD' + (++k).toString().padStart(5, '0') };

function negocioConDatos() {
  let d = A.DATOS_VACIOS;
  d = A.iniciarSesion(d, '71234567', x);
  d = A.crearNegocio(d, { nombre: 'Tienda Rosa', rubro: 'Tienda' }, x);
  d = A.guardarQr(d, { banco: 'BNB', imagen: 'file:///qr.jpg', tipo: 'fijo' }, x).datos;
  const cl = A.crearCliente(d, { nombre: 'Ana', celular: '70000001' }, x); d = cl.datos;
  const c = A.crearCobro(d, { clienteId: cl.r.valor.id, concepto: 'Arroz', monto: 10000, canal: 'tienda', vencimiento: '2026-12-10' }, x); d = c.datos;
  return { d, clienteId: cl.r.valor.id, cobroId: c.r.valor.id };
}

t('uid genera UUID v4', () => {
  for (let i = 0; i < 50; i++) assert.ok(F.esUuid(F.uid()));
});

t('anotarCambios: altas, cambios y bajas por id; el negocio y la config', () => {
  const { d, cobroId } = negocioConDatos();
  let s = S.anotarCambios(A.DATOS_VACIOS, d, S.SYNC_INICIAL);
  assert.ok(s.pendientes.negocio && s.pendientes[`cobros:${cobroId}`]?.op === 'up');
  assert.equal(Object.keys(s.pendientes).filter((k) => k.startsWith('qrs:')).length, 1);
  const s0 = { ...S.SYNC_INICIAL };
  const d2 = A.registrarPago(d, { cobroId, monto: 4000, fecha: HOY, medio: 'efectivo', origen: 'comerciante' }, x).datos;
  s = S.anotarCambios(d, d2, s0);
  assert.deepEqual(Object.keys(s.pendientes).map((k) => k.split(':')[0]), ['pagos']);
  const d3 = A.borrarCobro(d, cobroId).datos;
  s = S.anotarCambios(d, d3, s0);
  assert.equal(s.pendientes[`cobros:${cobroId}`].op, 'del');
  s = S.anotarCambios(d, A.guardarConfig(d, { tono: 'firme' }), s0);
  assert.ok(s.pendientes.negocio);
  assert.equal(S.anotarCambios(d, d, s0), s0);
});

t('quitarSubidos no quita lo que volvió a cambiar mientras se subía', () => {
  const { d, cobroId } = negocioConDatos();
  const s = S.anotarCambios(A.DATOS_VACIOS, d, S.SYNC_INICIAL);
  const enviado = { ...s.pendientes };
  const d2 = A.editarCobro(d, cobroId, { concepto: 'Arroz 5 kg' }, x);
  const s2 = S.anotarCambios(d, d2, s);
  const s3 = S.quitarSubidos(s2, enviado);
  assert.deepEqual(Object.keys(s3.pendientes), [`cobros:${cobroId}`]);
});

t('asegurarUuids cambia ids viejos y mantiene las referencias', () => {
  const viejo = { ...A.DATOS_VACIOS, negocio: { id: 'n1', nombre: 'X', rubro: '', celular: '7', plan: 'gratis', fechaAlta: HOY },
    usuarios: [{ id: 'u1', negocioId: 'n1', celular: '7', nombre: '', rol: 'dueno' }], sesion: { usuarioId: 'u1' },
    qrs: [{ id: 'q1', negocioId: 'n1', banco: 'BNB', imagen: 'a', tipo: 'fijo', activo: true, porDefecto: true }],
    clientes: [{ id: 'c1', negocioId: 'n1', nombre: 'A', celular: '', notas: '', creado: HOY }],
    articulos: [{ id: 'a1', negocioId: 'n1', nombre: 'Arroz', categoria: 'comida', precio: 100, creado: HOY }],
    cobros: [{ id: 'k1', negocioId: 'n1', clienteId: 'c1', concepto: 'x', monto: 100, canal: 'otro', fechaEmision: HOY, vencimiento: HOY, enlace: 'AAAA2222', enlacesAnteriores: [], anulado: false, qrId: 'q1', notas: '', items: [{ articuloId: 'a1', cantidad: 1, precio: 100 }] }],
    cuotas: [{ id: 'z1', cobroId: 'k1', numero: 1, monto: 100, vencimiento: HOY }],
    pagos: [{ id: 'p1', cobroId: 'k1', monto: 50, fecha: HOY, medio: 'qr', origen: 'cliente', estado: 'por_confirmar', registrado: HOY }],
    recordatorios: [{ id: 'r1', cobroId: 'k1', tipo: 'dia', fechaProgramada: HOY }] };
  const d = S.asegurarUuids(viejo);
  const c = d.cobros[0];
  assert.ok(F.esUuid(d.negocio.id) && F.esUuid(c.id) && F.esUuid(d.sesion.usuarioId));
  assert.equal(c.clienteId, d.clientes[0].id);
  assert.equal(c.qrId, d.qrs[0].id);
  assert.equal(c.items[0].articuloId, d.articulos[0].id);
  assert.equal(d.pagos[0].cobroId, c.id);
  assert.equal(d.cuotas[0].cobroId, c.id);
  assert.equal(d.recordatorios[0].cobroId, c.id);
  assert.equal(c.negocioId, d.negocio.id);
  assert.equal(S.asegurarUuids(d), d); // ya está: no cambia nada
});

t('aplicarRemoto: entra lo nuevo del servidor y lo pendiente del teléfono gana', () => {
  const { d, cobroId } = negocioConDatos();
  const s = { ...S.SYNC_INICIAL, registrado: true, pendientes: {} };
  const nid = d.negocio.id;
  const filaCobro = S.aFila('cobros', d.cobros[0], nid, s);
  const pagoCliente = { id: F.uid(), negocio_id: nid, cobro_id: cobroId, monto: 10000, fecha: HOY, medio: 'qr', comprobante_path: `${nid}/cliente/x.jpg`,
    nro_transaccion: null, origen: 'cliente', estado: 'por_confirmar', motivo_rechazo: null, registrado: HOY + 'T15:00:00Z' };
  let r = S.aplicarRemoto(d, { filas: { pagos: [pagoCliente], cobros: [{ ...filaCobro, concepto: 'Cambiado en otro teléfono' }] }, borrados: [] }, s);
  assert.equal(r.pagos.length, 1);
  assert.equal(r.pagos[0].comprobante, `sb:comprobantes/${nid}/cliente/x.jpg`);
  assert.equal(r.cobros[0].concepto, 'Cambiado en otro teléfono');
  const conPend = { ...s, pendientes: { [`cobros:${cobroId}`]: { op: 'up', n: 1 } } };
  r = S.aplicarRemoto(d, { filas: { cobros: [{ ...filaCobro, concepto: 'Otro' }] }, borrados: [{ tabla: 'cobros', id: cobroId }] }, conPend);
  assert.equal(r, d);
  r = S.aplicarRemoto(d, { filas: {}, borrados: [{ tabla: 'cobros', id: cobroId }] }, s);
  assert.equal(r.cobros.length, 0);
  // Mismo contenido: no cambia la referencia (no se reescribe el almacenamiento)
  assert.equal(S.aplicarRemoto(d, { filas: { cobros: [filaCobro] }, borrados: [] }, s), d);
});

t('aplicarRemoto: el plan lo pone el servidor y la solicitud aprobada se quita', () => {
  const { d } = negocioConDatos();
  const d2 = A.solicitarPlan(d, 'basico', 'mensual', undefined, x);
  const s = { ...S.SYNC_INICIAL, registrado: true };
  const fila = { id: d.negocio.id, nombre: 'Tienda Rosa', rubro: 'Tienda', celular: '71234567', plan: 'basico', plan_vence: '2027-01-01', fecha_alta: HOY, logo_path: null, config_recordatorios: {} };
  const r = S.aplicarRemoto(d2, { negocio: fila, filas: {}, borrados: [] }, s);
  assert.equal(r.negocio.plan, 'basico');
  assert.equal(r.negocio.planVence, '2027-01-01');
  assert.equal(r.negocio.solicitudPlan, undefined);
});

t('imágenes: la uri local se conserva si es la misma que se subió; sin subir no se pisa', () => {
  const { d } = negocioConDatos();
  const q = d.qrs[0];
  const s = { ...S.SYNC_INICIAL, archivos: {} };
  assert.equal('imagen_path' in S.aFila('qrs', q, d.negocio.id, s), false); // no subida: no se manda la columna
  const s2 = { ...s, archivos: { [q.imagen]: `qrs/${d.negocio.id}/${q.id}.jpg` } };
  const f = S.aFila('qrs', q, d.negocio.id, s2);
  assert.equal(f.imagen_path, `${d.negocio.id}/${q.id}.jpg`);
  assert.equal(S.deFila('qrs', f, s2, q).imagen, q.imagen);
  assert.equal(S.deFila('qrs', { ...f, imagen_path: null }, s, q).imagen, q.imagen);
  assert.equal(S.deFila('qrs', f, s, undefined).imagen, `sb:qrs/${d.negocio.id}/${q.id}.jpg`);
});

t('podar: quita cobros cerrados hace más de 60 días y ya subidos; nunca abiertos ni pendientes', () => {
  let { d, cobroId } = negocioConDatos();
  const viejo = (f) => ({ hoy: () => f, ahora: () => f + 'T12:00:00.000Z', uid: F.uid, codigo: () => 'V' + (++k).toString().padStart(7, '0') });
  const cl = d.clientes[0].id;
  const a = A.crearCobro(d, { clienteId: cl, concepto: 'Viejo pagado', monto: 5000, canal: 'tienda', vencimiento: '2026-08-10' }, viejo('2026-08-01')); d = a.datos;
  d = A.registrarPago(d, { cobroId: a.r.valor.id, monto: 5000, fecha: '2026-08-02', medio: 'efectivo', origen: 'comerciante' }, viejo('2026-08-02')).datos;
  const b = A.crearCobro(d, { clienteId: cl, concepto: 'Viejo abierto', monto: 5000, canal: 'tienda', vencimiento: '2026-08-10' }, viejo('2026-08-01')); d = b.datos;
  const c = A.crearCobro(d, { clienteId: cl, concepto: 'Pagado hace poco', monto: 5000, canal: 'tienda', vencimiento: '2026-08-10' }, viejo('2026-08-01')); d = c.datos;
  d = A.registrarPago(d, { cobroId: c.r.valor.id, monto: 5000, fecha: '2026-11-20', medio: 'efectivo', origen: 'comerciante' }, viejo('2026-11-20')).datos;
  const s = { ...S.SYNC_INICIAL, registrado: true };
  const p = S.podar(d, HOY, s);
  assert.deepEqual(p.cobros.map((x) => x.concepto).sort(), ['Arroz', 'Pagado hace poco', 'Viejo abierto']);
  assert.equal(p.pagos.some((x) => x.cobroId === a.r.valor.id), false);
  assert.equal(S.podar(d, HOY, { ...s, pendientes: { [`cobros:${a.r.valor.id}`]: { op: 'up', n: 1 } } }).cobros.length, 4);
  assert.equal(S.podar(d, HOY, S.SYNC_INICIAL), d); // sin servidor no se quita nada
  assert.ok(cobroId);
});

t('cobrosFaltantes: un pago nuevo de un cobro que ya no está en el teléfono pide bajar el cobro', () => {
  const { d } = negocioConDatos();
  const ajeno = F.uid();
  assert.deepEqual(S.cobrosFaltantes(d, { filas: { pagos: [{ id: 'p', cobro_id: ajeno }, { id: 'q', cobro_id: d.cobros[0].id }] }, borrados: [] }), [ajeno]);
});

t('partir: listas grandes en partes de hasta 512 KB que se vuelven a unir igual', () => {
  const lista = Array.from({ length: 20000 }, (_, i) => ({ id: F.uid(), concepto: 'Venta de arroz y aceite ' + i, monto: i * 100 }));
  const partes = G.partir(lista);
  assert.ok(partes.length > 1);
  for (const p of partes) assert.ok(p.length <= G.TOPE_PARTE);
  assert.deepEqual(partes.flatMap((p) => JSON.parse(p)), lista);
  assert.deepEqual(G.partir([]), ['[]']);
  assert.ok(G.esIndice({ partes: 3 }) && !G.esIndice([]));
});

console.log(`\n${n} pruebas de sincronización OK`);
