// Pruebas de las reglas de negocio (sin teléfono): npm test
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

process.env.TZ = 'America/La_Paz'; // como el celular en Bolivia (UTC−4)

const out = mkdtempSync(join(tmpdir(), 'cobroya-test-'));
execSync(`npx tsc src/lib/formato.ts src/lib/logica.ts src/lib/planes.ts src/lib/mensajes.ts src/lib/acciones.ts src/lib/catalogo.ts src/lib/documentos.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreConfig --types node`, { stdio: 'inherit' });
writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');
const require = createRequire(join(out, 'x.js'));
const F = require('./formato.js');
const L = require('./logica.js');
const P = require('./planes.js');
const M = require('./mensajes.js');
const A = require('./acciones.js');
const K = require('./catalogo.js');
const D = require('./documentos.js');

let n = 0;
const t = (nombre, fn) => { fn(); n++; console.log('✓', nombre); };

const HOY = '2026-11-09';
const base = () => ({
  version: 1, usuarios: [], qrs: [], articulos: [], clientes: [{ id: 'cl1', negocioId: 'n', nombre: 'María Quispe', celular: '71234567', notas: '', creado: HOY }],
  cobros: [], cuotas: [], pagos: [], recordatorios: [], config: M.CONFIG_INICIAL,
});
const cobro = (o = {}) => ({ id: 'c1', negocioId: 'n', clienteId: 'cl1', concepto: 'Blusa', monto: 10000, canal: 'whatsapp',
  fechaEmision: HOY, vencimiento: '2026-11-15', enlace: 'ABC123', enlacesAnteriores: [], anulado: false, notas: '', ...o });
const pago = (o = {}) => ({ id: 'p' + Math.random(), cobroId: 'c1', monto: 1000, fecha: HOY, medio: 'qr', origen: 'comerciante', estado: 'confirmado', registrado: new Date().toISOString(), ...o });

t('formato de bolivianos', () => {
  assert.equal(F.bs(125000), 'Bs 1.250');
  assert.equal(F.bs(125050), 'Bs 1.250,50');
  assert.equal(F.aCentavos('1.250,50'), 125050);
  assert.equal(F.aCentavos('1250.5'), 125050);
  assert.equal(F.aCentavos('1.250'), 125000);
  assert.ok(Number.isNaN(F.aCentavos('abc')));
  assert.equal(F.celularWhatsApp('7123 4567'), '59171234567');
});

t('estados: pendiente, vencido, parcial, por confirmar, pagado, anulado', () => {
  const d = base();
  d.cobros = [cobro()];
  assert.equal(L.estadoCobro(d, d.cobros[0], HOY), 'pendiente');
  assert.equal(L.estadoCobro(d, d.cobros[0], '2026-11-16'), 'vencido');
  d.pagos = [pago({ monto: 4000 })];
  assert.equal(L.estadoCobro(d, d.cobros[0], HOY), 'parcial');
  assert.equal(L.saldo(d, d.cobros[0]), 6000);
  d.pagos.push(pago({ monto: 6000, origen: 'cliente', estado: 'por_confirmar' }));
  assert.equal(L.estadoCobro(d, d.cobros[0], HOY), 'por_confirmar');
  assert.equal(L.saldo(d, d.cobros[0]), 6000, 'un pago por confirmar no reduce el saldo');
  d.pagos[1].estado = 'confirmado';
  assert.equal(L.estadoCobro(d, d.cobros[0], HOY), 'pagado');
  d.cobros[0].anulado = true;
  assert.equal(L.estadoCobro(d, d.cobros[0], HOY), 'anulado');
});

t('rechazo devuelve el cobro a su estado anterior', () => {
  const d = base();
  d.cobros = [cobro()];
  d.pagos = [pago({ origen: 'cliente', estado: 'rechazado', monto: 10000 })];
  assert.equal(L.estadoCobro(d, d.cobros[0], HOY), 'pendiente');
});

t('cuotas: división exacta y aplicación a la más antigua', () => {
  let i = 0;
  const q = L.generarCuotas('c1', 10000, 3, 'semanal', '2026-11-10', () => 'q' + i++);
  assert.deepEqual(q.map((x) => x.monto), [3333, 3333, 3334]);
  assert.deepEqual(q.map((x) => x.vencimiento), ['2026-11-10', '2026-11-17', '2026-11-24']);
  const d = base();
  d.cobros = [cobro({ vencimiento: '2026-11-24' })];
  d.cuotas = q;
  d.pagos = [pago({ monto: 4000 })];
  const cc = L.cuotasCalculadas(d, 'c1', HOY);
  assert.deepEqual(cc.map((x) => x.estado), ['pagada', 'parcial', 'pendiente']);
  assert.equal(L.vencimientoEfectivo(d, d.cobros[0], HOY), '2026-11-17');
  assert.equal(L.estadoCobro(d, d.cobros[0], '2026-11-18'), 'vencido', 'cuota impaga vencida marca el cobro como vencido');
});

t('cuotas mensuales respetan fin de mes', () => {
  const q = L.generarCuotas('c', 300, 3, 'mensual', '2026-01-31', () => 'x');
  assert.deepEqual(q.map((x) => x.vencimiento), ['2026-01-31', '2026-02-28', '2026-03-31']);
});

t('detección de pagos duplicados', () => {
  const d = base();
  d.cobros = [cobro(), cobro({ id: 'c2' })];
  d.pagos = [pago({ nroTransaccion: '0048213', monto: 5000 })];
  assert.ok(L.buscarDuplicado(d, 'c2', { monto: 999, fecha: '2026-11-01', nroTransaccion: '0048213' }));
  assert.ok(L.buscarDuplicado(d, 'c2', { monto: 5000, fecha: HOY }));
  assert.equal(L.buscarDuplicado(d, 'c2', { monto: 5001, fecha: HOY }), undefined);
});

t('recordatorios según configuración (2 días antes, el día, cada 3 días)', () => {
  const d = base();
  d.cobros = [cobro({ vencimiento: '2026-11-11' })];
  const c = d.cobros[0];
  assert.equal(L.tocaRecordarHoy(d, c, d.config, '2026-11-09'), true);
  assert.equal(L.tocaRecordarHoy(d, c, d.config, '2026-11-10'), false);
  assert.equal(L.tocaRecordarHoy(d, c, d.config, '2026-11-11'), true);
  assert.equal(L.tocaRecordarHoy(d, c, d.config, '2026-11-13'), false);
  assert.equal(L.tocaRecordarHoy(d, c, d.config, '2026-11-14'), true);
  assert.equal(L.tipoRecordatorio('2026-11-11', '2026-11-14'), 'vencido');
});

t('resumen del panel', () => {
  const d = base();
  d.cobros = [cobro(), cobro({ id: 'c2', vencimiento: '2026-11-01', monto: 5000 }), cobro({ id: 'c3', monto: 2000 })];
  d.pagos = [pago({ cobroId: 'c3', monto: 2000 }), pago({ cobroId: 'c1', monto: 1000, fecha: '2026-10-30' })];
  const r = L.resumen(d, HOY);
  assert.equal(r.porCobrar, 9000 + 5000);
  assert.equal(r.vencido, 5000);
  assert.equal(r.cobradoMes, 2000);
  assert.equal(r.nActivos, 2);
});

t('planes y prueba Pro de 14 días', () => {
  const neg = { id: 'n', nombre: 'X', rubro: '', celular: '', plan: 'gratis', fechaAlta: HOY };
  assert.equal(P.planEfectivo(neg, HOY).id, 'pro');
  assert.equal(P.planEfectivo(neg, '2026-11-23').id, 'gratis');
  assert.equal(P.PLANES.gratis.cobrosActivos, 15);
  assert.equal(P.PLANES.basico.precioMensual, 20);
  assert.equal(P.PLANES.pro.precioAnual, 500);
});

t('plantillas de mensaje', () => {
  const txt = M.rellenar(M.PLANTILLAS.amable.dia, { cliente: 'María Quispe', negocio: 'Modas Carla', concepto: 'Blusa', monto: 18000, saldo: 18000, vencimiento: HOY, enlace: 'cobroya.bo/p/AB12CD' });
  assert.ok(txt.startsWith('Hola María'));
  assert.ok(txt.includes('Bs 180') && txt.includes('cobroya.bo/p/AB12CD') && txt.includes('Modas Carla'));
});

t('recordatorio enviado a las 21:00 en Bolivia cuenta como enviado hoy', () => {
  const d = base();
  d.cobros = [cobro()];
  // 21:30 del 9 de noviembre en La Paz = 01:30 del 10 de noviembre en UTC
  d.recordatorios = [{ id: 'r1', cobroId: 'c1', tipo: 'dia', fechaProgramada: HOY, fechaEnvio: new Date(2026, 10, 9, 21, 30).toISOString() }];
  assert.ok(d.recordatorios[0].fechaEnvio.startsWith('2026-11-10'));
  assert.equal(L.recordadoHoy(d, 'c1', HOY), true);
  assert.equal(L.recordadoHoy(d, 'c1', '2026-11-10'), false);
});

t('acciones: venta con anticipo y cuotas, pago y conciliación con reloj simulado', () => {
  let k = 0;
  const x = { hoy: () => HOY, ahora: () => new Date(2026, 10, 9, 10).toISOString(), uid: () => 'id' + k++, codigo: () => 'COD' + k };
  let d = { ...base(), negocio: { id: 'n', nombre: 'Tienda', rubro: '', celular: '', plan: 'basico', fechaAlta: '2026-01-01' } };
  const p = A.crearCobro(d, { clienteId: 'cl1', concepto: '2× Arroz 5 kg, 1× Aceite 900 ml', monto: 30000, canal: 'tienda', vencimiento: '2026-11-16',
    cuotas: { n: 2, frecuencia: 'semanal' }, anticipo: { monto: 10000, medio: 'efectivo' } }, x);
  assert.ok(p.r.ok);
  d = p.datos;
  const c = p.r.valor;
  assert.deepEqual(L.cuotasDe(d, c.id).map((q) => q.monto), [10000, 10000, 10000]);
  assert.equal(L.saldo(d, c), 20000);
  const pc = A.registrarPago(d, { cobroId: c.id, monto: 10000, fecha: HOY, medio: 'qr', origen: 'cliente', nroTransaccion: ' 123 ' }, x);
  d = pc.datos;
  assert.equal(pc.r.valor.estado, 'por_confirmar');
  assert.equal(pc.r.valor.nroTransaccion, '123');
  assert.equal(L.estadoCobro(d, c, HOY), 'por_confirmar');
  d = A.confirmarPago(d, pc.r.valor.id);
  assert.equal(L.saldo(d, c), 10000);
  assert.equal(L.vencimientoEfectivo(d, c, HOY), '2026-11-23');
  assert.ok(!A.borrarCobro(d, c.id).r.ok, 'con pagos confirmados solo se puede anular');
});

t('acciones: el plan Básico bloquea la venta 151 con cobros abiertos', () => {
  let k = 0;
  const x = { hoy: () => HOY, ahora: () => new Date().toISOString(), uid: () => 'id' + k++, codigo: () => 'C' + k };
  let d = { ...base(), negocio: { id: 'n', nombre: 'Tienda', rubro: '', celular: '', plan: 'basico', fechaAlta: '2026-01-01' } };
  for (let i = 0; i < 150; i++) {
    const p = A.crearCobro(d, { clienteId: 'cl1', concepto: 'Venta', monto: 1000, canal: 'tienda', vencimiento: '2026-11-20' }, x);
    assert.ok(p.r.ok);
    d = p.datos;
  }
  const p = A.crearCobro(d, { clienteId: 'cl1', concepto: 'Venta', monto: 1000, canal: 'tienda', vencimiento: '2026-11-20' }, x);
  assert.equal(p.r.ok, false);
  assert.equal(p.datos, d, 'si falla no cambia nada');
});

t('catálogo: lista pegada, precios actualizados, nombres repetidos y búsqueda sin tildes', () => {
  let k = 0;
  const x = { hoy: () => HOY, ahora: () => new Date().toISOString(), uid: () => 'a' + k++, codigo: () => 'C' };
  let d = base();
  const r = A.importarArticulos(d, 'Arroz 1 kg; 9,50; comida\nLavandina 1 L\t8\tlimpieza\nJabón de tocador; 4,5\nSin precio\nPolera; 35; zapatos', 'salud', x);
  d = r.datos;
  assert.equal(r.r.valor.nuevos, 3);
  assert.deepEqual(r.r.valor.errores.map((e) => e.linea), [4, 5]);
  assert.deepEqual(d.articulos.map((a) => [a.nombre, a.precio, a.categoria]), [['Arroz 1 kg', 950, 'comida'], ['Lavandina 1 L', 800, 'limpieza'], ['Jabón de tocador', 450, 'salud']]);
  const r2 = A.importarArticulos(d, 'arroz 1 KG; 10; comida', 'otros', x);
  assert.equal(r2.r.valor.actualizados, 1);
  assert.equal(r2.datos.articulos[0].precio, 1000);
  assert.equal(r2.datos.articulos.length, 3);
  assert.equal(A.guardarArticulo(d, { nombre: 'ARROZ 1 kg', categoria: 'comida', precio: 900 }, x).r.ok, false, 'nombre repetido');
  assert.equal(A.guardarArticulo(d, { nombre: 'Fideo', categoria: 'comida', precio: 0 }, x).r.ok, false, 'precio cero');
  assert.deepEqual(K.buscarArticulos(d.articulos, 'jabon toca').map((a) => a.nombre), ['Jabón de tocador']);
  assert.deepEqual(K.buscarArticulos(d.articulos, '', 'limpieza').map((a) => a.nombre), ['Lavandina 1 L']);
});

t('catálogo: venta con artículos guarda nombre y precio del momento y suma por categoría', () => {
  let k = 0;
  const x = { hoy: () => HOY, ahora: () => new Date().toISOString(), uid: () => 'i' + k++, codigo: () => 'C' + k };
  let d = { ...base(), negocio: { id: 'n', nombre: 'Tienda', rubro: '', celular: '', plan: 'pro', fechaAlta: '2026-01-01' } };
  d = A.importarArticulos(d, 'Arroz 1 kg; 9,50; comida\nLavandina 1 L; 8; limpieza', 'otros', x).datos;
  const [arroz, lav] = d.articulos;
  const items = [K.itemDe(arroz, 3), K.itemDe(lav, 2)];
  assert.equal(K.totalItems(items), 4450);
  assert.equal(K.conceptoDeItems(items, d.articulos), '3× Arroz 1 kg, 2× Lavandina 1 L');
  const p = A.crearCobro(d, { clienteId: 'cl1', concepto: K.conceptoDeItems(items, d.articulos), monto: K.totalItems(items), canal: 'tienda', vencimiento: '2026-11-20', items }, x);
  assert.ok(p.r.ok);
  d = p.datos;
  d = A.guardarArticulo(d, { id: arroz.id, nombre: arroz.nombre, categoria: 'comida', precio: 1200 }, x).datos;
  d = A.eliminarArticulo(d, lav.id);
  assert.equal(d.cobros[0].items[0].precio, 950, 'el cambio de precio no toca ventas hechas');
  assert.equal(d.articulos.find((a) => a.id === lav.id).archivado, true, 'vendido: se archiva, no se borra');
  assert.deepEqual(K.buscarArticulos(d.articulos, 'lavandina'), []);
  assert.equal(A.guardarArticulo(d, { nombre: 'Lavandina 1 L', categoria: 'limpieza', precio: 900 }, x).r.ok, true, 'se puede volver a crear');
  const vuelve = A.importarArticulos(d, 'Lavandina 1 L; 9; limpieza', 'otros', x);
  assert.equal(vuelve.r.valor.nuevos, 1);
  assert.equal(vuelve.datos.articulos.find((a) => a.id === lav.id).archivado, undefined, 'la lista lo devuelve al catálogo');
  const nuevoArt = A.guardarArticulo(d, { nombre: 'Fideo', categoria: 'comida', precio: 500 }, x);
  assert.equal(A.eliminarArticulo(nuevoArt.datos, nuevoArt.r.valor.id).articulos.length, 2, 'sin ventas: se borra');
  assert.deepEqual(K.ventasPorCategoria(d, '2026-11-01'), [{ categoria: 'comida', total: 2850, unidades: 3 }, { categoria: 'limpieza', total: 1600, unidades: 2 }]);
  assert.equal(A.crearCobro(d, { clienteId: 'cl1', concepto: 'x', monto: 100, canal: 'tienda', vencimiento: HOY, items: [K.itemDe(arroz, 0)] }, x).r.ok, false);
  d = A.anularCobro(d, d.cobros[0].id);
  assert.deepEqual(K.ventasPorCategoria(d), []);
});

t('QA: montos inválidos no entran aunque la pantalla falle; plantillas con $ y CSV con sobrepago', () => {
  const x = { hoy: () => HOY, ahora: () => HOY + 'T12:00:00.000Z', uid: (() => { let i = 0; return () => 'q' + ++i; })(), codigo: () => 'COD12345' };
  const nc = { clienteId: 'cl1', concepto: 'x', canal: 'tienda', vencimiento: HOY };
  assert.equal(A.crearCobro(base(), { ...nc, monto: 0 }, x).r.ok, false, 'monto 0');
  assert.equal(A.crearCobro(base(), { ...nc, monto: -500 }, x).r.ok, false, 'monto negativo');
  const pro = { ...base(), negocio: { id: 'n', nombre: 'T', rubro: '', celular: '', plan: 'pro', fechaAlta: HOY } };
  assert.equal(A.crearCobro(pro, { ...nc, monto: 10000, cuotas: { n: 3, frecuencia: 'semanal' }, anticipo: { monto: 10000, medio: 'efectivo' } }, x).r.ok, false, 'anticipo = monto');
  const d = A.crearCobro(base(), { ...nc, monto: 10000 }, x).datos;
  const id = d.cobros[0].id;
  assert.equal(A.registrarPago(d, { cobroId: id, monto: -100, fecha: HOY, medio: 'qr', origen: 'comerciante' }, x).r.ok, false, 'pago negativo');
  assert.equal(A.registrarPago(d, { cobroId: 'no-existe', monto: 100, fecha: HOY, medio: 'qr', origen: 'comerciante' }, x).r.ok, false, 'cobro inexistente');
  const v = { cliente: 'Ana', negocio: 'N', concepto: 'Pago $& y $1', monto: 100, saldo: 100, vencimiento: HOY, enlace: 'e' };
  assert.equal(M.rellenar('{concepto} {concepto}', v), 'Pago $& y $1 Pago $& y $1');
  const sobre = A.registrarPago(d, { cobroId: id, monto: 12000, fecha: HOY, medio: 'efectivo', origen: 'comerciante' }, x).datos;
  assert.match(D.csvCobros(sobre).split('\n')[1], /;100,00;120,00;0,00;/, 'Cobrado muestra lo recibido de verdad');
});

console.log(`\n${n} pruebas pasaron.`);
