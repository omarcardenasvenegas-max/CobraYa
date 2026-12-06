// Prueba de carga y de escenario: administración de edificios y condominios con 6 meses de expensas.
//   5 edificios × 65 departamentos + 4 condominios × 25 casas = 425 unidades (clientes)
//   Junio a noviembre de 2026: expensas mensuales, cuotas extraordinarias en cuotas, pagos completos,
//   parciales, atrasados, adelantados, comprobantes por confirmar y rechazados, morosos.
// Revisa saldos, estados, cuotas, panel, reportes, recordatorios, límites de plan, tamaño guardado y tiempos.
// Uso: npm run simular            (COBROYA_SRC=otra/carpeta para medir otra versión de src/lib)
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const SRC = process.env.COBROYA_SRC ?? 'src/lib';
const out = mkdtempSync(join(tmpdir(), 'cobroya-sim-'));
execSync(`npx tsc ${['formato', 'logica', 'planes', 'mensajes', 'documentos'].map((f) => join(SRC, f + '.ts')).join(' ')} --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreConfig --types node`, { stdio: 'inherit' });
writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');
const require = createRequire(join(out, 'x.js'));
const F = require('./formato.js');
const L = require('./logica.js');
const P = require('./planes.js');
const M = require('./mensajes.js');
const D = require('./documentos.js');

// ---------- Azar reproducible ----------
let semilla = Number(process.env.SEMILLA ?? 20261129);
const azar = () => { semilla |= 0; semilla = (semilla + 0x6d2b79f5) | 0; let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const entre = (a, b) => a + Math.floor(azar() * (b - a + 1));
const elegir = (xs) => xs[Math.floor(azar() * xs.length)];
let nId = 0;
const id = (p) => `${p}${(++nId).toString(36)}`;
let nTx = 100000;

const REF = '2026-11-29'; // "hoy" de la simulación
const MESES = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
const NOMBRE_MES = { '06': 'junio', '07': 'julio', '08': 'agosto', '09': 'septiembre', '10': 'octubre', '11': 'noviembre' };
const NOMBRES = ['María', 'Juan', 'Lucía', 'Carlos', 'Ana', 'Jorge', 'Rosa', 'Luis', 'Carmen', 'Miguel', 'Elena', 'Pedro', 'Sofía', 'Diego', 'Patricia', 'Fernando', 'Gabriela', 'Ricardo', 'Verónica', 'Marco'];
const APELLIDOS = ['Quispe', 'Mamani', 'Choque', 'Flores', 'Rojas', 'Gutiérrez', 'Vargas', 'Fernández', 'Condori', 'López', 'Torrez', 'Cruz', 'Mendoza', 'Arce', 'Salazar', 'Rivero', 'Paz', 'Suárez'];

// ---------- Unidades ----------
const EDIFICIOS = ['Torre Los Pinos', 'Edificio Illimani', 'Edificio Sopocachi', 'Torre Equipetrol', 'Edificio Calacoto'];
const CONDOMINIOS = ['Condominio Las Palmas', 'Condominio Urubó', 'Condominio Achumani', 'Condominio El Bosque'];
const unidades = [];
for (const e of EDIFICIOS) for (let piso = 1; piso <= 13; piso++) for (let k = 1; k <= 5; k++) {
  unidades.push({ grupo: e, tipo: 'depto', nombre: `Dpto ${piso}${String(k).padStart(2, '0')}`, expensa: [38000, 45000, 52000, 45000, 38000][k - 1] });
}
for (const c of CONDOMINIOS) for (let k = 1; k <= 25; k++) {
  unidades.push({ grupo: c, tipo: 'casa', nombre: `Casa ${k}`, expensa: k <= 10 ? 90000 : 110000 });
}
assert.equal(unidades.length, 425);

// Perfil de pago de cada unidad
const PERFILES = [['puntual', 50], ['tardio', 18], ['parcial', 12], ['moroso', 7], ['adelantado', 5], ['comprobante', 8]];
const perfil = () => { let r = azar() * 100; for (const [p, w] of PERFILES) { if ((r -= w) < 0) return p; } return 'puntual'; };

const negocio = { id: 'n1', nombre: 'Administradora Andina', rubro: 'Administración de edificios', celular: '70000000', plan: 'pro', fechaAlta: '2026-05-15' };
const clientes = unidades.map((u) => {
  const c = { id: id('cl'), negocioId: 'n1', nombre: `${elegir(NOMBRES)} ${elegir(APELLIDOS)} · ${u.grupo} ${u.nombre}`, celular: String(entre(60000000, 79999999)), notas: '', creado: '2026-05-25' };
  u.cliente = c; u.perfil = perfil();
  return c;
});

// ---------- Cobros y cuotas ----------
const cobros = [];
const cuotas = [];
const pagos = []; // cada pago con fechas de confirmación/rechazo para poder ver el estado de cualquier día
const anulaciones = new Map(); // cobroId -> fecha de anulación

function crearCobro(u, concepto, monto, emision, venc, cuotasCfg) {
  const c = { id: id('c'), negocioId: 'n1', clienteId: u.cliente.id, concepto, monto, canal: 'whatsapp', fechaEmision: emision, vencimiento: venc, enlace: F.codigoEnlace(), enlacesAnteriores: [], anulado: false, notas: '' };
  if (cuotasCfg) {
    const qs = L.generarCuotas(c.id, monto, cuotasCfg.n, 'mensual', venc, () => id('q'));
    c.vencimiento = qs[qs.length - 1].vencimiento;
    cuotas.push(...qs);
    c._cuotas = qs;
  }
  cobros.push(c);
  return c;
}

function pagar(c, monto, fecha, o = {}) {
  if (fecha > REF) return; // todavía no ocurrió
  const medio = o.medio ?? elegir(['qr', 'qr', 'qr', 'transferencia', 'efectivo']);
  const p = { id: id('p'), cobroId: c.id, monto, fecha, medio, origen: o.origen ?? 'comerciante', estado: 'confirmado', registrado: `${fecha}T${String(entre(8, 20)).padStart(2, '0')}:00:00.000Z`, nroTransaccion: medio === 'efectivo' ? undefined : String(++nTx) };
  p._confirma = o.origen === 'cliente' ? F.sumarDias(fecha, o.demora ?? entre(0, 3)) : fecha;
  if (o.rechazo) { p._rechaza = p._confirma; p._confirma = undefined; p.motivoRechazo = o.rechazo; }
  pagos.push(p);
  return p;
}

const dia = (mes, d) => `${mes}-${String(d).padStart(2, '0')}`;

for (const [i, mes] of MESES.entries()) {
  for (const u of unidades) {
    const c = crearCobro(u, `Expensas ${NOMBRE_MES[mes.slice(5)]} 2026 · ${u.nombre}`, u.expensa, dia(mes, 1), dia(mes, 10));
    const venc = c.vencimiento;
    switch (u.perfil) {
      case 'puntual': pagar(c, c.monto, dia(mes, entre(1, 10))); break;
      case 'tardio': pagar(c, c.monto, F.sumarDias(venc, entre(3, 35))); break;
      case 'parcial': {
        const a = Math.round(c.monto * entre(40, 70) / 100 / 100) * 100;
        pagar(c, a, dia(mes, entre(2, 10)));
        if (azar() < 0.8) pagar(c, c.monto - a, F.sumarDias(venc, entre(10, 45)));
        break;
      }
      case 'moroso': if (i < (u._mesesPaga ??= entre(1, 2))) pagar(c, c.monto, F.sumarDias(venc, entre(0, 20))); break;
      case 'adelantado':
        // Paga dos meses juntos en los meses pares; el administrador lo registra en el cobro del mes (queda saldo a favor).
        if (i % 2 === 0) pagar(c, c.monto * 2, dia(mes, entre(1, 8)));
        break;
      case 'comprobante': {
        const f = dia(mes, entre(3, 14));
        if (azar() < 0.15) { // comprobante rechazado y vuelto a enviar
          pagar(c, c.monto - 5000, f, { origen: 'cliente', rechazo: 'El monto no coincide' });
          pagar(c, c.monto, F.sumarDias(f, entre(1, 4)), { origen: 'cliente' });
        } else pagar(c, c.monto, f, { origen: 'cliente' });
        break;
      }
    }
  }
}

// Morosos que se ponen al día en noviembre: pagan dos expensas atrasadas el mismo día (mismo monto, misma fecha)
const morosos = unidades.filter((u) => u.perfil === 'moroso');
const alDia = morosos.slice(0, Math.ceil(morosos.length / 3));
for (const u of alDia) {
  const deuda = cobros.filter((c) => c.clienteId === u.cliente.id && !pagos.some((p) => p.cobroId === c.id)).slice(0, 2);
  for (const c of deuda) pagar(c, c.monto, '2026-11-20');
}

// Cuota extraordinaria en 3 cuotas mensuales: condominios (portón, Bs 600) y Edificio Sopocachi (fachada, Bs 900)
const extra = [];
for (const u of unidades) {
  let c;
  if (u.tipo === 'casa') c = crearCobro(u, `Cuota extraordinaria portón · ${u.nombre}`, 60000, '2026-08-01', '2026-08-10', { n: 3 });
  else if (u.grupo === 'Edificio Sopocachi') c = crearCobro(u, `Cuota extraordinaria fachada · ${u.nombre}`, 90000, '2026-09-01', '2026-09-10', { n: 3 });
  if (!c) continue;
  extra.push(c);
  for (const q of c._cuotas) {
    if (u.perfil === 'puntual' || u.perfil === 'comprobante') pagar(c, q.monto, F.sumarDias(q.vencimiento, -entre(0, 5)));
    else if (u.perfil === 'tardio') pagar(c, q.monto, F.sumarDias(q.vencimiento, entre(5, 30)));
    else if (u.perfil === 'parcial') pagar(c, Math.round(q.monto / 2), F.sumarDias(q.vencimiento, entre(0, 10)));
    else if (u.perfil === 'adelantado' && q.numero === 1) pagar(c, c.monto, F.sumarDias(q.vencimiento, -3)); // paga todo de una vez
  }
}

// Errores de emisión: 6 cobros de julio del Edificio Calacoto con monto equivocado; se anulan y se emiten de nuevo
const malos = cobros.filter((c) => c.concepto.startsWith('Expensas julio') && clientes.find((x) => x.id === c.clienteId).nombre.includes('Calacoto')).slice(0, 6);
for (const c of malos) {
  anulaciones.set(c.id, '2026-07-03');
  for (const p of pagos.filter((p) => p.cobroId === c.id)) p.cobroId = 'perdido';
  const u = unidades.find((x) => x.cliente.id === c.clienteId);
  const nuevo = crearCobro(u, c.concepto + ' (corregido)', c.monto, '2026-07-03', '2026-07-10');
  pagar(nuevo, nuevo.monto, '2026-07-08');
}
const pagosValidos = pagos.filter((p) => p.cobroId !== 'perdido');
pagos.length = 0; pagos.push(...pagosValidos);

// ---------- Vista de los datos en un día ----------
function estadoPago(p, f) {
  if (p._rechaza && p._rechaza <= f) return 'rechazado';
  if (p._confirma && p._confirma <= f) return 'confirmado';
  return 'por_confirmar';
}
function datosAl(f, recordatorios = []) {
  const cs = cobros.filter((c) => c.fechaEmision <= f).map(({ _cuotas, ...c }) => ({ ...c, anulado: (anulaciones.get(c.id) ?? '9999') <= f }));
  const ids = new Set(cs.map((c) => c.id));
  return {
    version: 1, negocio, usuarios: [], qrs: [], clientes, cobros: cs,
    cuotas: cuotas.filter((q) => ids.has(q.cobroId)),
    pagos: pagos.filter((p) => p.fecha <= f && ids.has(p.cobroId)).map(({ _confirma, _rechaza, ...p }) => ({ ...p, estado: estadoPago({ _confirma, _rechaza }, f), motivoRechazo: estadoPago({ _confirma, _rechaza }, f) === 'rechazado' ? p.motivoRechazo : undefined })),
    recordatorios, config: M.CONFIG_INICIAL,
  };
}

// ---------- Pruebas ----------
const hallazgos = [];
let n = 0;
const t = (nombre, fn) => { fn(); n++; console.log('✓', nombre); };
const ms = (fn, veces = 3) => { fn(); const t0 = performance.now(); for (let i = 0; i < veces; i++) fn(); return (performance.now() - t0) / veces; };

console.log(`\nEscenario: ${unidades.length} unidades, ${cobros.length} cobros, ${cuotas.length} cuotas, ${pagos.length} pagos (junio–noviembre 2026, hoy = ${REF})`);
console.log('Perfiles:', Object.fromEntries(PERFILES.map(([p]) => [p, unidades.filter((u) => u.perfil === p).length])));

// 1. Día por día: recordatorios que pide la app, pagos por confirmar y cobros activos (límite de plan)
const recordatorios = [];
const porDia = [];
let maxActivos = 0, diaMaxActivos = '';
const t0 = performance.now();
for (let f = '2026-06-01'; f <= REF; f = F.sumarDias(f, 1)) {
  const d = datosAl(f, recordatorios);
  const h = L.paraHoy(d, f);
  const activos = L.cobrosActivos(d, f).length;
  if (activos > maxActivos) { maxActivos = activos; diaMaxActivos = f; }
  const recordados = h.recordar.filter((c) => !L.recordadoHoy(d, c.id, f));
  // El administrador envía todos los recordatorios del día (uno por uno por WhatsApp)
  for (const c of recordados) recordatorios.push({ id: id('r'), cobroId: c.id, tipo: L.tipoRecordatorio(L.vencimientoEfectivo(d, c, f), f), fechaProgramada: f, fechaEnvio: `${f}T12:00:00.000Z` });
  porDia.push({ f, recordar: h.recordar.length, porConfirmar: h.porConfirmar.length, activos });
}
const tDias = performance.now() - t0;
const final = datosAl(REF, recordatorios);

t('día por día (182 días): la app calcula "Para hoy" sin errores', () => {
  assert.equal(porDia.length, 182);
  const pico = porDia.reduce((a, b) => (b.recordar > a.recordar ? b : a));
  const prom = porDia.reduce((s, x) => s + x.recordar, 0) / porDia.length;
  console.log(`   recordatorios: ${recordatorios.length} en 6 meses · promedio ${prom.toFixed(0)}/día · pico ${pico.recordar} el ${pico.f}`);
  console.log(`   pagos por confirmar en un día: máx ${Math.max(...porDia.map((x) => x.porConfirmar))}`);
  console.log(`   cobros activos: máx ${maxActivos} (${diaMaxActivos}) · tiempo total del recorrido ${(tDias / 1000).toFixed(1)} s`);
  hallazgos.push(`Recordatorios: ${recordatorios.length} envíos manuales por WhatsApp en 6 meses; pico de ${pico.recordar} el ${pico.f}.`);
});

// 2. Saldos: cada cobro contra el libro de la simulación
const libro = new Map();
for (const p of final.pagos) if (p.estado === 'confirmado') libro.set(p.cobroId, (libro.get(p.cobroId) ?? 0) + p.monto);
t('saldo de cada cobro = monto − pagos confirmados (por confirmar y rechazados no restan)', () => {
  for (const c of final.cobros) {
    const pagado = libro.get(c.id) ?? 0;
    assert.equal(L.cobrado(final, c.id), pagado, c.concepto);
    assert.equal(L.saldo(final, c), Math.max(0, c.monto - pagado), c.concepto);
    assert.equal(L.excedente(final, c), Math.max(0, pagado - c.monto), c.concepto);
  }
});

t('estados de los cobros coherentes con pagos y fechas', () => {
  const cuenta = {};
  for (const c of final.cobros) {
    const e = L.estadoCobro(final, c, REF);
    cuenta[e] = (cuenta[e] ?? 0) + 1;
    const pagado = libro.get(c.id) ?? 0;
    if (c.anulado) assert.equal(e, 'anulado');
    else if (pagado >= c.monto) assert.equal(e, 'pagado');
    else if (final.pagos.some((p) => p.cobroId === c.id && p.estado === 'por_confirmar')) assert.equal(e, 'por_confirmar');
    else if (L.vencimientoEfectivo(final, c, REF) < REF) assert.equal(e, 'vencido');
    else assert.equal(e, pagado > 0 ? 'parcial' : 'pendiente');
  }
  console.log('   ', cuenta);
});

t('cuotas extraordinarias: pagos aplicados a la cuota más antigua y suma exacta', () => {
  let vencidas = 0;
  for (const c of extra) {
    const qs = L.cuotasCalculadas(final, c.id, REF);
    assert.equal(qs.reduce((s, q) => s + q.monto, 0), c.monto);
    assert.equal(qs.reduce((s, q) => s + q.pagado, 0), Math.min(c.monto, libro.get(c.id) ?? 0));
    for (let i = 1; i < qs.length; i++) if (qs[i].pagado > 0) assert.equal(qs[i - 1].saldo, 0, 'se pagó una cuota posterior antes que la anterior');
    vencidas += qs.filter((q) => q.estado === 'vencida').length;
  }
  console.log(`    ${extra.length} cobros en cuotas · ${vencidas} cuotas vencidas`);
});

t('recordatorio de un cobro en cuotas pide lo que toca, no todo el saldo', () => {
  if (!L.montoExigible) { console.log('    (esta versión no tiene montoExigible)'); return; }
  const f = '2026-10-08'; // dos días antes de la 3.ª cuota del portón
  const d = datosAl(f);
  let alDia = 0, atrasados = 0;
  for (const c of d.cobros.filter((x) => x.concepto.startsWith('Cuota extraordinaria portón'))) {
    const qs = L.cuotasCalculadas(d, c.id, f);
    if (!L.saldo(d, c)) continue;
    const vencidas = qs.filter((q) => q.estado === 'vencida');
    // Al día: lo que vence el 10 de octubre. Atrasado: el mensaje es "venció el ...", y pide las cuotas vencidas.
    const debe = vencidas.length ? vencidas.reduce((s, q) => s + q.saldo, 0) : qs.find((q) => q.saldo > 0).saldo;
    assert.equal(L.montoExigible(d, c, f), debe, c.concepto);
    assert.ok(L.montoExigible(d, c, f) <= L.saldo(d, c));
    if (vencidas.length) atrasados++; else alDia++;
  }
  console.log(`    ${f}: ${alDia} casas al día reciben "vence tu pago de Bs 200" (antes el mensaje decía el saldo total); ${atrasados} atrasadas reciben la suma de sus cuotas vencidas`);
});

// 3. Panel y reportes
const r = L.resumen(final, REF);
t('panel: Por cobrar = suma de saldos de deudores = reporte', () => {
  const esperado = final.cobros.filter((c) => !c.anulado).reduce((s, c) => s + Math.max(0, c.monto - (libro.get(c.id) ?? 0)), 0);
  assert.equal(r.porCobrar, esperado);
  const deudores = D.deudoresResumen(final);
  assert.equal(deudores.reduce((s, x) => s + x.saldo, 0), r.porCobrar);
  assert.ok(r.vencido <= r.porCobrar);
  const porCanal = D.porCanalResumen(final);
  assert.equal(porCanal.reduce((s, x) => s + x.porCobrar, 0), r.porCobrar);
  console.log(`    Por cobrar ${F.bs(r.porCobrar)} · Vencido ${F.bs(r.vencido)} (${r.nVencidos}) · ${deudores.length} deudores de ${clientes.length}`);
});

t('"Cobrado este mes" de cada mes = pagos confirmados con fecha de ese mes', () => {
  const linea = [];
  for (const mes of MESES) {
    const fin = mes === '2026-11' ? REF : F.sumarDias(`${MESES[MESES.indexOf(mes) + 1]}-01`, -1);
    const d = datosAl(fin);
    const esperado = d.pagos.filter((p) => p.estado === 'confirmado' && p.fecha.startsWith(mes)).reduce((s, p) => s + p.monto, 0);
    assert.equal(L.resumen(d, fin).cobradoMes, esperado, mes);
    linea.push(`${NOMBRE_MES[mes.slice(5)].slice(0, 3)} ${F.bs(esperado)}`);
  }
  console.log('    ' + linea.join(' · '));
});

t('Excel (CSV) y PDF: una fila por cobro y totales iguales al panel', () => {
  const csv = D.csvCobros(final).split('\n');
  assert.equal(csv.length, final.cobros.length + 1);
  const num = (s) => Math.round(parseFloat(s.replace(',', '.')) * 100);
  const saldoCsv = csv.slice(1).map((l) => l.split(';')).filter((f) => f[6] !== 'Anulado').reduce((s, f) => s + num(f[9]), 0);
  assert.equal(saldoCsv, r.porCobrar);
  const html = D.htmlReporte(final, negocio);
  const filas = (html.match(/<tr>/g) ?? []).length;
  console.log(`    CSV ${(csv.join('\n').length / 1024).toFixed(0)} KB · PDF ${(html.length / 1024).toFixed(0)} KB de HTML con ${filas} filas`);
});

// 4. Hallazgos de negocio (no fallan la prueba; se informan)
t('saldo a favor de quien paga por adelantado', () => {
  const adel = unidades.filter((u) => u.perfil === 'adelantado');
  let favor = 0, debeIgual = 0;
  for (const u of adel) {
    const cs = final.cobros.filter((c) => c.clienteId === u.cliente.id);
    const f = cs.reduce((s, c) => s + L.excedente(final, c), 0);
    favor += f;
    if (f > 0 && L.saldoCliente(final, u.cliente.id, REF) > 0) debeIgual++;
  }
  console.log(`    ${adel.length} unidades pagan 2 meses juntos: ${F.bs(favor)} de saldo a favor que no se descuenta; ${debeIgual} aparecen como deudoras igual`);
  if (debeIgual) hallazgos.push(`Saldo a favor: ${debeIgual} unidades que pagaron por adelantado (${F.bs(favor)}) aparecen como deudoras del mes siguiente, porque el excedente no se aplica a otros cobros.`);
});

t('aviso de pago duplicado en pagos legítimos', () => {
  let falsos = 0, revisados = 0;
  const vistos = { ...final, pagos: [] };
  for (const p of [...final.pagos].sort((a, b) => (a.registrado < b.registrado ? -1 : 1))) {
    if (p.estado === 'rechazado') { vistos.pagos.push(p); continue; }
    revisados++;
    if (L.buscarDuplicado(vistos, p.cobroId, { monto: p.monto, fecha: p.fecha })) falsos++;
    vistos.pagos = [...vistos.pagos, p];
  }
  console.log(`    ${falsos} de ${revisados} pagos reales dispararían el aviso "posible pago duplicado"`);
  if (falsos) hallazgos.push(`Duplicados: ${falsos} pagos reales disparan el aviso de duplicado (mismo cliente, mismo monto y fecha en otro cobro, p. ej. quien paga dos expensas atrasadas el mismo día).`);
});

t('límites de plan con 425 unidades', () => {
  for (const id of ['gratis', 'basico', 'pro']) {
    const p = P.PLANES[id];
    const ok = maxActivos <= p.cobrosActivos && clientes.length <= p.clientes;
    console.log(`    ${p.nombre}: ${ok ? 'alcanza' : `NO alcanza (cobros activos ${P.limiteTexto(p.cobrosActivos)}, clientes ${P.limiteTexto(p.clientes)})`}`);
  }
});

// 5. Tamaño guardado y tiempos
t('tamaño de los datos guardados en el teléfono', () => {
  const mb = (x) => JSON.stringify(x).length / 1048576;
  const total = mb(final);
  if (!L.compactarRecordatorios) {
    console.log(`    ${total.toFixed(2)} MB en una sola clave de AsyncStorage (${final.recordatorios.length} recordatorios), reescrita entera en cada cambio`);
    return;
  }
  const rs = L.compactarRecordatorios(final.recordatorios, REF);
  const partes = { clientes: mb(final.clientes), cobros: mb(final.cobros), cuotas: mb(final.cuotas), pagos: mb(final.pagos), recordatorios: mb(rs) };
  const suma = Object.values(partes).reduce((s, x) => s + x, 0);
  console.log(`    sin compactar ${total.toFixed(2)} MB · guardado ${suma.toFixed(2)} MB (recordatorios ${final.recordatorios.length} → ${rs.length})`);
  console.log('    por clave: ' + Object.entries(partes).map(([k, v]) => `${k} ${v.toFixed(2)} MB`).join(' · '));
  for (const c of final.cobros) assert.ok(rs.some((r) => r.cobroId === c.id) === final.recordatorios.some((r) => r.cobroId === c.id), 'se perdió el último recordatorio de un cobro');
  hallazgos.push(`Almacenamiento: ${suma.toFixed(2)} MB tras 6 meses (cobros + pagos crecen ~${((partes.cobros + partes.pagos + partes.cuotas) / 6).toFixed(2)} MB/mes); Android limita AsyncStorage a 6 MB en total.`);
});

const tiempos = {
  'Inicio (panel + Para hoy)': () => { L.resumen(final, REF); L.paraHoy(final, REF); },
  'Lista de cobros (conteo + orden)': () => {
    for (const c of final.cobros) L.estadoCobro(final, c, REF);
    final.cobros.filter((c) => L.esActivo(L.estadoCobro(final, c, REF))).sort((a, b) => (L.vencimientoEfectivo(final, a, REF) < L.vencimientoEfectivo(final, b, REF) ? -1 : 1));
  },
  'Lista de clientes (saldo de cada uno)': () => clientes.map((c) => L.saldoCliente(final, c.id, REF)),
  'Reportes (deudores + canales)': () => { D.deudoresResumen(final); D.porCanalResumen(final); },
  'Exportar Excel': () => D.csvCobros(final),
  'Exportar PDF (HTML)': () => D.htmlReporte(final, negocio),
  'Aviso diario (14 días)': () => { for (let i = 0; i < 14; i++) L.proyeccionRecordatorios(final, F.sumarDias(REF, i)); },
};
t('tiempos en esta computadora (en un celular de gama media, contar 5 a 10 veces más)', () => {
  for (const [k, fn] of Object.entries(tiempos)) console.log(`    ${k.padEnd(40)} ${ms(fn, 2).toFixed(1).padStart(8)} ms`);
});

console.log(`\n${n} pruebas pasaron.\n\nHallazgos:\n- ${hallazgos.join('\n- ')}`);
