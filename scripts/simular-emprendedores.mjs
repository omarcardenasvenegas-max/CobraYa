// Prueba de carga y de escenario: emprendedores que venden a crédito todos los días durante 6 meses.
//   300 negocios (tiendas de barrio, farmacias, distribuidoras, ropa) con 150 a 220 artículos cada uno
//   de salud, limpieza, comida y ropa; 30 a 40 movimientos por turno de 8 horas; 1 de junio a 29 de noviembre.
// Cada movimiento pasa por las mismas acciones que usa la app (src/lib/acciones.ts) con un reloj simulado,
// y un libro contable propio de la simulación se compara con lo que muestra la app: saldos, estados,
// cuotas, panel, deudores, reportes, conciliación de comprobantes, límites de plan, tamaño guardado y tiempos.
//
// Uso: npm run simular:emprendedores
//   USUARIOS=300 DIAS=182 TURNOS=1 TX=30 SEMILLA=20261129 HILOS=4   (TURNOS=3: el negocio atiende 24 h)
//   GUARDAR=carpeta   guarda los datos finales de cada negocio (negocio-N.json) para medir otra versión de la app
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

process.env.TZ = 'America/La_Paz'; // el celular está en Bolivia (UTC−4)

const CFG = {
  usuarios: Number(process.env.USUARIOS ?? 300),
  dias: Number(process.env.DIAS ?? 182),
  turnos: Number(process.env.TURNOS ?? 1),
  tx: Number(process.env.TX ?? 30),
  semilla: Number(process.env.SEMILLA ?? 20261129),
  hilos: Number(process.env.HILOS ?? Math.min(8, availableParallelism())),
  inicio: '2026-06-01',
};

// =====================================================================================================
// Hilo principal: compila src/lib, reparte negocios entre hilos y junta los resultados.
// =====================================================================================================
async function principal() {
  const out = mkdtempSync(join(tmpdir(), 'cobroya-emp-'));
  const archivos = ['formato', 'logica', 'planes', 'mensajes', 'documentos', 'acciones', 'catalogo', 'sync'].map((f) => `src/lib/${f}.ts`).join(' ');
  execSync(`npx tsc ${archivos} --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreConfig --types node`, { stdio: 'inherit' });
  writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}');

  const fin = sumar(CFG.inicio, CFG.dias - 1);
  console.log(`Escenario: ${CFG.usuarios} emprendedores · ${CFG.dias} días (${CFG.inicio} a ${fin}) · ${CFG.turnos} turno(s) de 8 h · mínimo ${CFG.tx} movimientos por turno · ${CFG.hilos} hilos\n`);

  const t0 = performance.now();
  const ids = Array.from({ length: CFG.usuarios }, (_, i) => i);
  const partes = Array.from({ length: CFG.hilos }, (_, k) => ids.filter((i) => i % CFG.hilos === k)).filter((p) => p.length);
  let hechos = 0;
  const resultados = (await Promise.all(partes.map((usuarios) => new Promise((ok, mal) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { out, cfg: CFG, usuarios } });
    const res = [];
    w.on('message', (m) => {
      if (m.tipo === 'negocio') {
        res.push(m.r);
        if (++hechos % 25 === 0 || hechos === CFG.usuarios) process.stdout.write(`  ${hechos}/${CFG.usuarios} negocios simulados (${((performance.now() - t0) / 1000).toFixed(0)} s)\n`);
      }
    });
    w.on('error', mal);
    w.on('exit', (c) => (c === 0 ? ok(res) : mal(new Error('hilo terminó con código ' + c))));
  })))).flat();
  const tTotal = (performance.now() - t0) / 1000;
  informe(resultados, tTotal, fin);
}

function informe(rs, tTotal, fin) {
  const suma = (f) => rs.reduce((s, r) => s + f(r), 0);
  const pct = (xs, p) => { const o = [...xs].sort((a, b) => a - b); return o[Math.min(o.length - 1, Math.floor((p / 100) * o.length))]; };
  const bs = (c) => 'Bs ' + Math.round(c / 100).toLocaleString('es-BO');
  const fmt = (n) => n.toLocaleString('es-BO');

  const mov = {};
  for (const r of rs) for (const [k, v] of Object.entries(r.mov)) mov[k] = (mov[k] ?? 0) + v;
  const totalMov = Object.values(mov).reduce((a, b) => a + b, 0);
  const diasTurno = CFG.dias * CFG.turnos;

  console.log('\n1. Volumen');
  console.log(`   Movimientos: ${fmt(totalMov)} (${(totalMov / rs.length / diasTurno).toFixed(1)} por negocio y turno de 8 h; mínimo diario ${Math.min(...rs.map((r) => r.minDia))})`);
  for (const [k, v] of Object.entries(mov).sort((a, b) => b[1] - a[1])) console.log(`     ${k.padEnd(34)} ${fmt(v).padStart(11)}  ${(100 * v / totalMov).toFixed(1)}%`);
  console.log(`   Artículos por negocio: ${Math.min(...rs.map((r) => r.articulos))} a ${Math.max(...rs.map((r) => r.articulos))} · clientes: ${Math.min(...rs.map((r) => r.clientes))} a ${Math.max(...rs.map((r) => r.clientes))}`);
  console.log(`   Al final, por negocio: cobros p50 ${fmt(pct(rs.map((r) => r.n.cobros), 50))} / máx ${fmt(Math.max(...rs.map((r) => r.n.cobros)))} · pagos p50 ${fmt(pct(rs.map((r) => r.n.pagos), 50))} / máx ${fmt(Math.max(...rs.map((r) => r.n.pagos)))} · recordatorios máx ${fmt(Math.max(...rs.map((r) => r.n.recordatorios)))}`);
  console.log(`   Vendido a crédito: ${bs(suma((r) => r.vendido))} · cobrado: ${bs(suma((r) => r.cobradoTotal))} · por cobrar al ${fin}: ${bs(suma((r) => r.porCobrar))} (vencido ${bs(suma((r) => r.vencido))})`);

  console.log('\n2. Exactitud (libro de la simulación contra la app, cada fin de mes y el último día)');
  const fallas = rs.flatMap((r) => r.fallas.map((f) => `negocio ${r.i}: ${f}`));
  const revisiones = suma((r) => r.revisiones);
  console.log(`   ${fmt(revisiones)} comprobaciones · ${fallas.length} diferencias`);
  const tipos = {};
  for (const r of rs) for (const f of r.fallas) { const k = f.split(':')[0]; tipos[k] = (tipos[k] ?? 0) + 1; }
  for (const [k, v] of Object.entries(tipos)) console.log(`     ✗ ${k}: ${v}`);
  for (const f of fallas.slice(0, 12)) console.log('       ' + f);

  console.log('\n3. Conciliación de comprobantes');
  const c = (k) => suma((r) => r.conc[k] ?? 0);
  console.log(`   Comprobantes subidos por clientes: ${fmt(c('subidos'))} · confirmados ${fmt(c('confirmados'))} · rechazados ${fmt(c('rechazados'))} · pendientes al final ${fmt(c('pendientesFin'))}`);
  console.log(`   Comprobantes repetidos (mismo nº de transacción): ${fmt(c('repetidos'))} · la app avisó en ${fmt(c('repetidosDetectados'))} (${(100 * c('repetidosDetectados') / Math.max(1, c('repetidos'))).toFixed(1)}%)`);
  console.log(`   Avisos de "posible duplicado" en pagos legítimos (mismo monto y fecha): ${fmt(c('falsosDuplicados'))} de ${fmt(c('pagosRevisados'))} pagos (${(100 * c('falsosDuplicados') / Math.max(1, c('pagosRevisados'))).toFixed(2)}%)`);

  console.log('\n4. Planes');
  const basicos = rs.filter((r) => r.plan === 'basico');
  const bloq = basicos.filter((r) => r.bloqueos > 0);
  console.log(`   ${basicos.length} negocios en plan Básico (límite 150 cobros activos), ${rs.length - basicos.length} en Pro`);
  console.log(`   Básico: ${bloq.length} de ${basicos.length} llegaron al límite; ventas a crédito que la app no dejó registrar: ${fmt(suma((r) => r.bloqueos))} (${(100 * suma((r) => r.bloqueos) / Math.max(1, suma((r) => r.plan === 'basico' ? r.mov['venta a crédito'] + r.bloqueos : 0))).toFixed(1)}% de sus ventas a crédito)`);
  if (bloq.length) console.log(`   Primer bloqueo: día ${Math.min(...bloq.map((r) => r.diaPrimerBloqueo))} de uso (mediana día ${pct(bloq.map((r) => r.diaPrimerBloqueo), 50)})`);
  console.log(`   Cobros activos al mismo tiempo (Pro): p50 ${pct(rs.filter((r) => r.plan === 'pro').map((r) => r.maxActivos), 50)} · máx ${Math.max(...rs.map((r) => r.maxActivos))}`);

  console.log('\n5. Enlaces de pago (cobroya.bo/p/CODIGO)');
  const vistos = new Map();
  let total = 0, choques = 0, choquesMismo = 0;
  for (const r of rs) for (const e of r.enlaces) {
    total++;
    const prev = vistos.get(e);
    if (prev === undefined) vistos.set(e, r.i);
    else { choques++; if (prev === r.i) choquesMismo++; }
  }
  console.log(`   ${fmt(total)} códigos generados (incluye los que se cambian al editar el monto) · ${fmt(choques)} repetidos (${choquesMismo} dentro del mismo negocio)`);

  console.log('\n6. Tamaño guardado en el teléfono (AsyncStorage, JSON)');
  const mb = (x) => (x / 1048576).toFixed(2) + ' MB';
  const tam = rs.map((r) => r.tam);
  const totales = tam.map((t) => Object.values(t).reduce((a, b) => a + b, 0));
  console.log(`   Total por negocio: p50 ${mb(pct(totales, 50))} · p95 ${mb(pct(totales, 95))} · máx ${mb(Math.max(...totales))} (tope de Android: 6 MB en total, ~2 MB por clave)`);
  for (const k of Object.keys(tam[0])) console.log(`     ${k.padEnd(14)} máx ${mb(Math.max(...tam.map((t) => t[k])))}`);
  const finalMes = rs[0].tamMes.map((_, m) => pct(rs.map((r) => r.tamMes[m]), 50));
  console.log(`   Crecimiento (p50 por fin de mes): ${finalMes.map(mb).join(' → ')}`);
  const totNube = rs.map((r) => Object.values(r.tamNube).reduce((a, b) => a + b, 0));
  console.log(`   Con servidor (el teléfono guarda cobros abiertos y los cerrados de los últimos ${60} días):`);
  console.log(`     Total por negocio: p50 ${mb(pct(totNube, 50))} · p95 ${mb(pct(totNube, 95))} · máx ${mb(Math.max(...totNube))}`);
  for (const k of Object.keys(rs[0].tamNube)) console.log(`       ${k.padEnd(14)} máx ${mb(Math.max(...rs.map((r) => r.tamNube[k])))}`);
  const mesNube = rs[0].tamMesNube.map((_, m) => pct(rs.map((r) => r.tamMesNube[m]), 50));
  const maxMesNube = rs[0].tamMesNube.map((_, m) => Math.max(...rs.map((r) => r.tamMesNube[m])));
  console.log(`     Crecimiento (p50 por fin de mes): ${mesNube.map(mb).join(' → ')}`);
  console.log(`     Crecimiento (máx por fin de mes): ${maxMesNube.map(mb).join(' → ')}`);

  console.log('\n7. Tiempos con los datos del último día (esta computadora; en un celular de gama media, 5 a 10 veces más)');
  for (const k of Object.keys(rs[0].ms)) {
    const xs = rs.map((r) => r.ms[k]);
    console.log(`   ${k.padEnd(44)} p50 ${pct(xs, 50).toFixed(1).padStart(7)} ms · p95 ${pct(xs, 95).toFixed(1).padStart(7)} ms · máx ${Math.max(...xs).toFixed(1).padStart(7)} ms`);
  }
  const porMov = rs.map((r) => r.msPorMovimiento);
  console.log(`   ${'una acción de la app (promedio de los 6 meses)'.padEnd(44)} p50 ${pct(porMov, 50).toFixed(2).padStart(7)} ms · máx ${Math.max(...porMov).toFixed(2).padStart(7)} ms`);
  console.log(`\nSimulación completa en ${tTotal.toFixed(0)} s.`);
  if (fallas.length) { console.log(`\n✗ ${fallas.length} diferencias entre el libro y la app.`); process.exitCode = 1; }
  else console.log('\n✓ Sin diferencias entre el libro de la simulación y la app.');
}

// =====================================================================================================
// Hilo trabajador: simula negocios completos, uno por uno.
// =====================================================================================================
async function trabajador() {
  const { out, cfg, usuarios } = workerData;
  const require = createRequire(join(out, 'x.js'));
  const mod = {
    F: require('./formato.js'), L: require('./logica.js'), P: require('./planes.js'),
    D: require('./documentos.js'), A: require('./acciones.js'), K: require('./catalogo.js'), S: require('./sync.js'),
  };
  for (const i of usuarios) parentPort.postMessage({ tipo: 'negocio', r: simularNegocio(i, cfg, mod) });
}

function sumar(f, n) {
  const [a, m, d] = f.split('-').map(Number);
  const x = new Date(Date.UTC(a, m - 1, d + n));
  return x.toISOString().slice(0, 10);
}

// ---------- Azar reproducible por negocio ----------
function rng(semilla) {
  let s = semilla | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- Catálogo: 4 rubros, con presentaciones, tallas y marcas genéricas ----------
const RUBROS = {
  salud: {
    precio: [400, 18000],
    base: ['Paracetamol 500 mg', 'Ibuprofeno 400 mg', 'Amoxicilina 500 mg', 'Omeprazol 20 mg', 'Loratadina 10 mg', 'Diclofenaco gel',
      'Alcohol 70%', 'Alcohol en gel', 'Agua oxigenada', 'Gasas estériles', 'Curitas', 'Venda elástica', 'Barbijos', 'Guantes de látex',
      'Suero oral', 'Vitamina C', 'Complejo B', 'Jarabe para la tos', 'Termómetro digital', 'Tensiómetro', 'Pañales adulto', 'Toallas higiénicas',
      'Pasta dental', 'Cepillo dental', 'Shampoo', 'Jabón antibacterial', 'Protector solar', 'Crema humectante'],
    variante: ['caja x10', 'caja x20', 'frasco 120 ml', '250 ml', '500 ml', '1 L', 'unidad', 'paquete x50'],
  },
  limpieza: {
    precio: [500, 9000],
    base: ['Detergente en polvo', 'Detergente líquido', 'Lavandina', 'Desinfectante pino', 'Limpiavidrios', 'Lavavajilla', 'Esponja', 'Virulana',
      'Escoba', 'Trapeador', 'Bolsas de basura', 'Papel higiénico', 'Servilletas', 'Suavizante', 'Jabón de lavar', 'Cera para piso',
      'Ambientador', 'Insecticida', 'Guantes de goma', 'Balde'],
    variante: ['500 g', '1 kg', '2 kg', '5 kg', '1 L', '2 L', '5 L', 'paquete x4', 'paquete x12', 'unidad'],
  },
  comida: {
    precio: [200, 25000],
    base: ['Arroz', 'Fideo', 'Azúcar', 'Harina', 'Aceite', 'Sal yodada', 'Leche entera', 'Leche en polvo', 'Yogur', 'Queso fresco',
      'Huevos', 'Pan', 'Galletas', 'Café', 'Té', 'Api morado', 'Quinua', 'Chuño', 'Charque', 'Mantequilla', 'Mermelada', 'Atún en lata',
      'Sardina en lata', 'Gaseosa', 'Agua mineral', 'Refresco en polvo', 'Chocolate', 'Avena', 'Maíz pelado', 'Lenteja'],
    variante: ['250 g', '500 g', '1 kg', '5 kg', '46 kg (quintal)', '900 ml', '2 L', '3 L', 'maple x30', 'paquete x6', 'caja x24', 'unidad'],
  },
  ropa: {
    precio: [2500, 45000],
    base: ['Polera', 'Camisa', 'Blusa', 'Pantalón jean', 'Pantalón de tela', 'Buzo deportivo', 'Chompa de alpaca', 'Chamarra', 'Vestido',
      'Pollera', 'Falda', 'Short', 'Calcetines', 'Ropa interior', 'Pijama', 'Gorra', 'Chalina', 'Guantes de lana', 'Zapatos', 'Zapatillas',
      'Sandalias', 'Uniforme escolar', 'Mandil'],
    variante: ['talla S', 'talla M', 'talla L', 'talla XL', 'talla 6', 'talla 10', 'talla 14', 'talla 38', 'talla 40', 'talla 42'],
  },
};

const TIPOS_NEGOCIO = [
  { nombre: 'Tienda de barrio', rubros: { comida: 60, limpieza: 30, salud: 10 }, peso: 30 },
  { nombre: 'Farmacia y limpieza', rubros: { salud: 65, limpieza: 35 }, peso: 15 },
  { nombre: 'Distribuidora mayorista', rubros: { comida: 40, limpieza: 30, salud: 15, ropa: 15 }, peso: 20 },
  { nombre: 'Tienda de ropa', rubros: { ropa: 85, salud: 15 }, peso: 15 },
  { nombre: 'Minimarket', rubros: { comida: 40, limpieza: 25, salud: 20, ropa: 15 }, peso: 20 },
];

const NOMBRES = ['María', 'Juan', 'Lucía', 'Carlos', 'Ana', 'Jorge', 'Rosa', 'Luis', 'Carmen', 'Miguel', 'Elena', 'Pedro', 'Sofía', 'Diego',
  'Patricia', 'Fernando', 'Gabriela', 'Ricardo', 'Verónica', 'Marco', 'Wilma', 'Freddy', 'Ximena', 'René', 'Inés', 'Edwin', 'Roxana', 'Germán'];
const APELLIDOS = ['Quispe', 'Mamani', 'Choque', 'Flores', 'Rojas', 'Gutiérrez', 'Vargas', 'Fernández', 'Condori', 'López', 'Torrez', 'Cruz',
  'Mendoza', 'Arce', 'Salazar', 'Rivero', 'Paz', 'Suárez', 'Apaza', 'Huanca', 'Limachi', 'Ticona', 'Callisaya', 'Poma'];
const NEGOCIOS_CLIENTE = ['Tienda', 'Pensión', 'Kiosko', 'Puesto', 'Restaurante', 'Peluquería', 'Taller', 'Librería'];

// =====================================================================================================
// Un negocio durante 6 meses
// =====================================================================================================
function simularNegocio(i, cfg, { F, L, P, D, A, K, S }) {
  const azar = rng(cfg.semilla * 7919 + i * 104729);
  const entre = (a, b) => a + Math.floor(azar() * (b - a + 1));
  const elegir = (xs) => xs[Math.floor(azar() * xs.length)];
  const pesado = (o) => { let r = azar() * Object.values(o).reduce((a, b) => a + b, 0); for (const [k, w] of Object.entries(o)) if ((r -= w) < 0) return k; return Object.keys(o)[0]; };
  const ALF = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const LARGO_CODIGO = F.codigoEnlace().length; // mismo largo que la app, con azar reproducible

  // Reloj simulado: la app cree que "hoy" es el día de la simulación y "ahora" la hora del movimiento.
  let hoySim = cfg.inicio, horaSim = 8 * 60;
  let nId = 0;
  const ctx = {
    hoy: () => hoySim,
    ahora: () => { const [a, m, d] = hoySim.split('-').map(Number); return new Date(a, m - 1, d, Math.floor(horaSim / 60), horaSim % 60, entre(0, 59)).toISOString(); },
    uid: () => `n${i}-${(++nId).toString(36)}`,
    codigo: () => { let s = ''; for (let k = 0; k < LARGO_CODIGO; k++) s += ALF[Math.floor(azar() * ALF.length)]; return s; },
  };

  // ---------- Negocio, catálogo y clientes ----------
  const tipo = (() => { let r = azar() * 100; for (const t of TIPOS_NEGOCIO) if ((r -= t.peso) < 0) return t; return TIPOS_NEGOCIO[0]; })();
  const nArticulos = entre(150, 220);
  const catalogo = [];
  const usados = new Set();
  while (catalogo.length < nArticulos) {
    const rubro = pesado(tipo.rubros);
    const R = RUBROS[rubro];
    const nombre = `${elegir(R.base)} ${elegir(R.variante)}`;
    if (usados.has(nombre)) continue;
    usados.add(nombre);
    const [pmin, pmax] = R.precio;
    const precio = Math.round((pmin + azar() ** 3 * (pmax - pmin)) / 50) * 50; // múltiplos de 50 centavos, más baratos que caros
    catalogo.push({ nombre, rubro, precio, popularidad: azar() ** 3 });
  }
  catalogo.sort((a, b) => b.popularidad - a.popularidad);
  const articulo = () => catalogo[Math.min(catalogo.length - 1, Math.floor(azar() ** 2 * catalogo.length))]; // pocos artículos se venden mucho
  const mayorista = tipo.nombre === 'Distribuidora mayorista';

  const plan = azar() < 0.3 ? 'basico' : 'pro';
  let d = A.DATOS_VACIOS;
  d = A.iniciarSesion(d, String(entre(60000000, 79999999)), ctx);
  d = A.crearNegocio(d, { nombre: `${tipo.nombre} ${elegir(APELLIDOS)}`, rubro: tipo.nombre }, ctx);
  d = A.guardarQr(d, { banco: elegir(['BNB', 'BancoSol', 'Banco Unión', 'BCP', 'Banco Económico']), imagen: 'file:///qr.png', tipo: 'fijo' }, ctx).datos;
  d = A.actualizarNegocio(d, { plan }); // empieza con la prueba Pro de 14 días y después queda en su plan
  d = { ...d, negocio: { ...d.negocio, fechaAlta: cfg.inicio } };

  // El comerciante carga su catálogo pegando su lista de precios (una línea por artículo).
  const CAT = { salud: 'salud', limpieza: 'limpieza', comida: 'comida', ropa: 'ropa' };
  const texto = catalogo.map((a) => `${a.nombre}; ${F.centavosATexto(a.precio)}; ${CAT[a.rubro]}`).join('\n');
  const imp = A.importarArticulos(d, texto, 'otros', ctx);
  d = imp.datos;
  if (imp.r.valor.nuevos !== catalogo.length || imp.r.valor.errores.length) throw new Error(`catálogo: ${JSON.stringify(imp.r.valor).slice(0, 300)}`);
  const porNombre = new Map(d.articulos.map((a) => [a.nombre, a]));
  for (const a of catalogo) a.app = porNombre.get(a.nombre);
  const ventasMes = new Map(); // 'AAAA-MM' -> Map(categoria -> total) según el libro

  const PERFILES = { puntual: 50, tardio: 25, parcial: 15, moroso: 7, desaparece: 3 };
  const perfiles = new Map(); // clienteId -> perfil
  const nuevoCliente = () => {
    const nombre = azar() < 0.25 ? `${elegir(NEGOCIOS_CLIENTE)} ${elegir(NOMBRES)}` : `${elegir(NOMBRES)} ${elegir(APELLIDOS)}`;
    const p = A.crearCliente(d, { nombre, celular: String(entre(60000000, 79999999)) }, ctx);
    if (!p.r.ok) throw new Error(p.r.error);
    d = p.datos;
    perfiles.set(p.r.valor.id, pesado(PERFILES));
    return p.r.valor;
  };
  const nClientesIni = entre(40, mayorista ? 120 : 80);
  for (let k = 0; k < nClientesIni; k++) nuevoCliente();
  const clienteFrecuente = () => d.clientes[Math.min(d.clientes.length - 1, Math.floor(azar() ** 1.6 * d.clientes.length))];

  // ---------- Libro de la simulación (independiente de la app) ----------
  const libro = new Map(); // cobroId -> { monto, anulado, canal, clienteId, venc, cuotas: [monto, venc][], pagos: Map }
  const activos = []; // ids de cobros con saldo según el libro (para elegir a quién cobrar)
  const pendientes = []; // pagos de clientes por confirmar: { pagoId, cobroId, repetido }
  const nrosUsados = [];
  const confirmados = (e) => { let s = 0; for (const p of e.pagos.values()) if (p.estado === 'confirmado') s += p.monto; return s; };
  const saldoLibro = (e) => Math.max(0, e.monto - confirmados(e));

  const mov = { 'venta a crédito': 0, 'pago en tienda (efectivo/QR)': 0, 'comprobante subido por cliente': 0, 'confirmar comprobante': 0,
    'rechazar comprobante': 0, 'recordatorio por WhatsApp': 0, 'editar monto': 0, 'anular cobro': 0 };
  const conc = { subidos: 0, confirmados: 0, rechazados: 0, repetidos: 0, repetidosDetectados: 0, falsosDuplicados: 0, pagosRevisados: 0 };
  const fallas = [];
  let revisiones = 0;
  const falla = (tipoF, detalle) => { if (fallas.length < 40) fallas.push(`${tipoF}: ${detalle}`); };
  const igual = (tipoF, a, b, detalle = '') => { revisiones++; if (a !== b) falla(tipoF, `${detalle} app=${a} libro=${b} (${hoySim})`); };
  let bloqueos = 0, diaPrimerBloqueo = 0, maxActivos = 0, minDia = Infinity, nAcciones = 0, msAcciones = 0;
  const enlaces = [];
  const tamMes = [];
  const tamMesNube = []; // con servidor: el teléfono guarda solo lo reciente (sync.podar)
  const NUBE = { ...S.SYNC_INICIAL, registrado: true };

  const accion = (fn) => { const t = performance.now(); const r = fn(); msAcciones += performance.now() - t; nAcciones++; return r; };

  // Vencimiento efectivo según el libro: la cuota impaga más antigua, o la fecha del cobro.
  const vencLibro = (e) => {
    if (!e.cuotas.length) return e.venc;
    let disp = confirmados(e);
    for (const [m, v] of e.cuotas) { if (disp < m) return v; disp -= m; }
    return e.venc;
  };

  // ---------- Movimientos ----------
  function venta() {
    const cliente = azar() < 0.04 ? nuevoCliente() : clienteFrecuente();
    const lineas = new Map();
    const nLineas = mayorista ? entre(2, 8) : entre(1, 4);
    for (let k = 0; k < nLineas; k++) { const a = articulo(); lineas.set(a, (lineas.get(a) ?? 0) + (mayorista ? entre(2, 12) : entre(1, 3))); }
    // Como en la pantalla Nuevo cobro: los artículos salen del catálogo y la app arma monto y concepto.
    const items = [...lineas].map(([a, n]) => K.itemDe(a.app, n));
    const monto = K.totalItems(items);
    const concepto = K.conceptoDeItems(items, d.articulos);
    revisiones++;
    if (monto !== [...lineas].reduce((s, [a, n]) => s + a.precio * n, 0)) falla('total de artículos', concepto);
    const canal = pesado({ tienda: 40, whatsapp: 35, marketplace: 15, otro: 10 });
    const plazo = elegir(mayorista ? [7, 15, 15, 30, 30] : [1, 3, 7, 7, 15, 30]);
    const nc = { clienteId: cliente.id, concepto, monto, canal, vencimiento: F.sumarDias(hoySim, plazo), items };
    const planHoy = P.planEfectivo(d.negocio, hoySim);
    if (planHoy.cuotas && monto >= 30000 && azar() < 0.25) nc.cuotas = { n: entre(2, 4), frecuencia: elegir(['semanal', 'quincenal', 'mensual']) };
    if (planHoy.cuotas && azar() < 0.2) nc.anticipo = { monto: Math.round((monto * entre(20, 50)) / 100 / 50) * 50, medio: elegir(['efectivo', 'qr']) };
    const p = accion(() => A.crearCobro(d, nc, ctx));
    if (!p.r.ok) {
      if (p.r.error.includes('límite')) { bloqueos++; if (!diaPrimerBloqueo) diaPrimerBloqueo = F.diasEntre(cfg.inicio, hoySim) + 1; }
      else falla('venta rechazada', p.r.error);
      return;
    }
    d = p.datos;
    mov['venta a crédito']++;
    const c = p.r.valor;
    enlaces.push(c.enlace);
    const qs = L.cuotasDe(d, c.id);
    const e = { monto, anulado: false, canal, clienteId: cliente.id, venc: c.vencimiento, cuotas: qs.map((q) => [q.monto, q.vencimiento]), pagos: new Map() };
    if (nc.anticipo && nc.anticipo.monto > 0) {
      const pa = d.pagos[d.pagos.length - 1];
      e.pagos.set(pa.id, { monto: nc.anticipo.monto, estado: 'confirmado', fecha: hoySim });
    }
    e.ventas = [...lineas].map(([a, n]) => [CAT[a.rubro], a.precio * n]);
    e.mes = hoySim.slice(0, 7);
    libro.set(c.id, e);
    if (saldoLibro(e) > 0) activos.push(c.id);
  }

  /** Elige a quién cobrar: entre algunos cobros con saldo, el más antiguo o vencido, según el perfil del cliente. */
  function elegirCobro() {
    for (let intento = 0; intento < 8 && activos.length; intento++) {
      let mejor, puntaje = -Infinity;
      for (let k = 0; k < 6; k++) {
        const j = Math.floor(azar() * activos.length);
        const id = activos[j];
        const e = libro.get(id);
        if (!e || e.anulado || saldoLibro(e) === 0) { activos[j] = activos[activos.length - 1]; activos.pop(); continue; }
        const dias = F.diasEntre(hoySim, vencLibro(e));
        const pf = perfiles.get(e.clienteId);
        const ganas = { puntual: 1, tardio: 0.6, parcial: 0.8, moroso: 0.12, desaparece: 0 }[pf];
        const s = ganas * (pf === 'tardio' ? (dias < -3 ? 2 : 0.5) : dias <= 1 ? 2 : 1) + azar() * 0.3;
        if (s > puntaje) { puntaje = s; mejor = id; }
      }
      if (mejor && puntaje > 0.25) return mejor;
    }
    return undefined;
  }

  function montoPago(e) {
    const s = saldoLibro(e);
    const pf = perfiles.get(e.clienteId);
    if (azar() < 0.01) return s + entre(1, 20) * 100; // paga de más: saldo a favor
    if (e.cuotas.length) { // paga la cuota que toca
      let disp = confirmados(e);
      for (const [m] of e.cuotas) { if (disp < m) return Math.min(s, m - disp); disp -= m; }
    }
    if (pf === 'parcial' || azar() < 0.15) return Math.max(100, Math.round((s * entre(20, 70)) / 100 / 50) * 50);
    return s;
  }

  function pagoEnTienda() {
    const id = elegirCobro();
    if (!id) return false;
    const e = libro.get(id);
    const monto = montoPago(e);
    const np = { cobroId: id, monto, fecha: hoySim, medio: elegir(['efectivo', 'efectivo', 'qr', 'transferencia']), origen: 'comerciante' };
    conc.pagosRevisados++;
    if (L.buscarDuplicado(d, id, np)) conc.falsosDuplicados++; // la app avisa; el comerciante confirma que es otro pago
    const p = accion(() => A.registrarPago(d, np, ctx));
    d = p.datos;
    e.pagos.set(p.r.valor.id, { monto, estado: 'confirmado', fecha: hoySim });
    mov['pago en tienda (efectivo/QR)']++;
    return true;
  }

  function comprobanteCliente() {
    const repetido = nrosUsados.length > 0 && azar() < 0.04;
    let id, nro;
    if (repetido) { // el cliente vuelve a subir un comprobante que ya usó (por error o a propósito)
      const prev = elegir(nrosUsados);
      id = prev.cobroId; nro = prev.nro;
      // Si el comprobante original fue rechazado, volver a subirlo es legítimo: no cuenta como repetido.
      if (!libro.get(id) || libro.get(id).anulado || libro.get(id).pagos.get(prev.pagoId)?.estado === 'rechazado') return false;
    } else {
      id = elegirCobro();
      if (!id) return false;
      nro = String(entre(1000000, 9999999));
    }
    const e = libro.get(id);
    const monto = repetido ? Math.max(100, saldoLibro(e) || 100) : montoPago(e);
    const np = { cobroId: id, monto, fecha: hoySim, medio: 'qr', origen: 'cliente', nroTransaccion: nro, comprobante: 'file:///comprobante.jpg' };
    const dup = L.buscarDuplicado(d, id, np);
    const p = accion(() => A.registrarPago(d, np, ctx));
    d = p.datos;
    e.pagos.set(p.r.valor.id, { monto, estado: 'por_confirmar', fecha: hoySim });
    pendientes.push({ pagoId: p.r.valor.id, cobroId: id, repetido, avisado: !!dup });
    if (!repetido) nrosUsados.push({ cobroId: id, nro, pagoId: p.r.valor.id });
    else { conc.repetidos++; if (dup) conc.repetidosDetectados++; }
    conc.subidos++;
    mov['comprobante subido por cliente']++;
    return true;
  }

  function revisarComprobante() {
    if (!pendientes.length) return false;
    const k = Math.floor(azar() * Math.min(pendientes.length, 5)); // revisa los más antiguos primero
    const x = pendientes.splice(k, 1)[0];
    const e = libro.get(x.cobroId);
    const rechazar = x.repetido || x.avisado || azar() < 0.07; // repetidos, avisados o monto que no llegó al banco
    if (rechazar) {
      d = accion(() => A.rechazarPago(d, x.pagoId, x.repetido ? 'Comprobante repetido' : 'No llegó al banco'));
      e.pagos.get(x.pagoId).estado = 'rechazado';
      conc.rechazados++; mov['rechazar comprobante']++;
    } else {
      d = accion(() => A.confirmarPago(d, x.pagoId));
      e.pagos.get(x.pagoId).estado = 'confirmado';
      conc.confirmados++; mov['confirmar comprobante']++;
    }
    return true;
  }

  function recordatorio() {
    const h = L.paraHoy(d, hoySim);
    const lista = h.recordar.filter((c) => !L.recordadoHoy(d, c.id, hoySim));
    if (!lista.length) return false;
    const c = elegir(lista);
    d = accion(() => A.registrarRecordatorio(d, c.id, L.tipoRecordatorio(L.vencimientoEfectivo(d, c, hoySim), hoySim), ctx));
    revisiones++;
    if (!L.recordadoHoy(d, c.id, hoySim)) falla('recordatorio no marcado como enviado hoy', `${c.id} a las ${Math.floor(horaSim / 60)}:${String(horaSim % 60).padStart(2, '0')}`);
    mov['recordatorio por WhatsApp']++;
    return true;
  }

  function editarMonto() {
    const id = elegirCobro();
    if (!id) return false;
    const e = libro.get(id);
    const nuevo = Math.max(100, Math.round((e.monto * entre(85, 115)) / 100 / 50) * 50);
    // La pantalla de edición no deja poner un monto menor a lo ya cobrado.
    if (nuevo === e.monto || nuevo < confirmados(e)) return false;
    d = accion(() => A.editarCobro(d, id, { monto: nuevo }, ctx));
    e.monto = nuevo;
    const qs = L.cuotasDe(d, id);
    e.cuotas = qs.map((q) => [q.monto, q.vencimiento]);
    enlaces.push(d.cobros.find((c) => c.id === id).enlace);
    revisiones++;
    if (qs.length && qs.reduce((s, q) => s + q.monto, 0) !== nuevo) falla('cuotas no suman el monto editado', id);
    if (qs.some((q) => q.monto <= 0)) falla('cuota con monto cero o negativo después de editar', id);
    mov['editar monto']++;
    return true;
  }

  function anular() {
    const id = elegirCobro();
    if (!id) return false;
    const e = libro.get(id);
    const c = d.cobros.find((x) => x.id === id);
    if (!L.puedeAnular(d, c)) return false;
    d = accion(() => A.anularCobro(d, id));
    e.anulado = true;
    for (let k = pendientes.length - 1; k >= 0; k--) if (pendientes[k].cobroId === id) pendientes.splice(k, 1);
    mov['anular cobro']++;
    return true;
  }

  // ---------- Comprobación contra el libro ----------
  function comprobar() {
    const t = hoySim;
    const mes = t.slice(0, 7);
    let porCobrar = 0, vencido = 0, nActivos = 0, nVencidos = 0, cobradoMes = 0, pendientesLibro = 0;
    const porCliente = new Map(), porCanal = new Map();
    for (const c of d.cobros) {
      const e = libro.get(c.id);
      if (!e) { falla('cobro desconocido', c.id); continue; }
      const conf = confirmados(e);
      igual('saldo', L.saldo(d, c), Math.max(0, e.monto - conf), c.id);
      igual('monto', c.monto, e.monto, c.id);
      const pagado = conf >= e.monto;
      const porConf = [...e.pagos.values()].some((p) => p.estado === 'por_confirmar');
      if (!e.anulado) for (const p of e.pagos.values()) {
        if (p.estado === 'confirmado' && p.fecha.startsWith(mes)) cobradoMes += p.monto;
        if (p.estado === 'por_confirmar') pendientesLibro++;
      }
      let esperado;
      if (e.anulado) esperado = 'anulado';
      else if (pagado) esperado = 'pagado';
      else if (porConf) esperado = 'por_confirmar';
      else if (vencLibro(e) < t) esperado = 'vencido';
      else esperado = conf > 0 ? 'parcial' : 'pendiente';
      igual('estado', L.estadoCobro(d, c, t), esperado, c.id);
      if (e.cuotas.length) {
        const qs = L.cuotasCalculadas(d, c.id, t);
        igual('suma de cuotas', qs.reduce((s, q) => s + q.monto, 0), e.monto, c.id);
        igual('pagado aplicado a cuotas', qs.reduce((s, q) => s + q.pagado, 0), Math.min(e.monto, conf), c.id);
      }
      if (!e.anulado && !pagado) {
        const s = e.monto - conf;
        porCobrar += s; nActivos++;
        if (esperado === 'vencido') { vencido += s; nVencidos++; }
        porCliente.set(e.clienteId, (porCliente.get(e.clienteId) ?? 0) + s);
        porCanal.set(e.canal, (porCanal.get(e.canal) ?? 0) + s);
      }
    }
    igual('cantidad de cobros', d.cobros.length, libro.size);
    const r = L.resumen(d, t);
    igual('panel: por cobrar', r.porCobrar, porCobrar);
    igual('panel: vencido', r.vencido, vencido);
    igual('panel: cobros abiertos', r.nActivos, nActivos);
    igual('panel: cobros vencidos', r.nVencidos, nVencidos);
    igual('panel: cobrado este mes', r.cobradoMes, cobradoMes);
    igual('para hoy: comprobantes por confirmar', L.paraHoy(d, t).porConfirmar.length, pendientesLibro);
    const deud = D.deudoresResumen(d);
    igual('deudores: total', deud.reduce((s, x) => s + x.saldo, 0), porCobrar);
    igual('deudores: cantidad', deud.length, porCliente.size);
    for (const x of deud) igual('deudores: saldo por cliente', x.saldo, porCliente.get(x.cliente.id) ?? 0, x.cliente.nombre);
    for (const x of D.porCanalResumen(d)) igual('reporte por canal', x.porCobrar, porCanal.get(x.canal) ?? 0, x.canal);
    const csv = D.csvCobros(d).split('\n');
    igual('Excel: filas', csv.length - 1, d.cobros.length);
    const num = (s) => Math.round(parseFloat(s.replace(',', '.')) * 100);
    const saldoCsv = csv.slice(1).map((l) => l.split(';')).filter((f) => f[6] !== 'Anulado' && f[6] !== 'Pagado').reduce((s, f) => s + num(f[9]), 0);
    igual('Excel: saldo total', saldoCsv, porCobrar);
    // Reporte de ventas del mes por categoría (artículos del catálogo, sin anulados)
    const porCat = new Map();
    for (const e of libro.values()) if (!e.anulado && e.mes === mes) for (const [cat, v] of e.ventas) porCat.set(cat, (porCat.get(cat) ?? 0) + v);
    const rep = K.ventasPorCategoria(d, mes + '-01', t);
    igual('ventas por categoría: categorías', rep.length, porCat.size);
    for (const x of rep) igual('ventas por categoría', x.total, porCat.get(x.categoria) ?? 0, x.categoria);
    igual('catálogo: artículos', d.articulos.length, catalogo.length);
    return { porCobrar, vencido };
  }

  // ---------- Recorrido día por día ----------
  const fin = F.sumarDias(cfg.inicio, cfg.dias - 1);
  const pesosMov = [['venta', 36], ['pagoEnTienda', 37], ['comprobante', 10], ['revisar', 10], ['recordatorio', 5], ['editar', 1.5], ['anular', 0.5]];
  const hacer = { venta, pagoEnTienda, comprobante: comprobanteCliente, revisar: revisarComprobante, recordatorio, editar: editarMonto, anular };
  let ult = { porCobrar: 0, vencido: 0 };
  for (let dia = 0; dia < cfg.dias; dia++) {
    hoySim = F.sumarDias(cfg.inicio, dia);
    let delDia = 0;
    for (let turno = 0; turno < cfg.turnos; turno++) {
      // 1 turno: 8:00–16:00 · 3 turnos: las 24 horas
      const desde = cfg.turnos === 1 ? 8 * 60 : turno * 8 * 60;
      const n = cfg.tx + entre(0, Math.ceil(cfg.tx / 3)); // nunca menos que el mínimo pedido; promedio ≈ 1,17 × mínimo
      const horas = Array.from({ length: n }, () => desde + entre(0, 8 * 60 - 1)).sort((a, b) => a - b);
      for (const h of horas) {
        horaSim = h;
        let hecho = false;
        for (let intento = 0; intento < 30 && !hecho; intento++) { // si no hay a quién cobrar, hace otro movimiento
          let r = azar() * 100, k = 'venta';
          for (const [m, w] of pesosMov) if ((r -= w) < 0) { k = m; break; }
          if (k === 'venta') { const antes = mov['venta a crédito'] + bloqueos; venta(); hecho = mov['venta a crédito'] + bloqueos > antes; }
          else hecho = hacer[k]() !== false;
        }
        if (hecho) delDia++;
      }
    }
    minDia = Math.min(minDia, delDia);
    const act = L.cobrosActivos(d, hoySim).length;
    if (act > maxActivos) maxActivos = act;
    const finDeMes = F.sumarDias(hoySim, 1).slice(8) === '01';
    if (finDeMes || hoySim === fin) {
      ult = comprobar();
      tamMes.push(JSON.stringify(d).length);
      tamMesNube.push(JSON.stringify(S.podar(d, hoySim, NUBE)).length);
    }
  }

  // ---------- Tamaño y tiempos con los datos finales ----------
  const tam = {};
  for (const k of ['clientes', 'articulos', 'cobros', 'cuotas', 'pagos', 'recordatorios']) tam[k] = JSON.stringify(d[k]).length;
  const podado = S.podar(d, hoySim, NUBE);
  const tamNube = {};
  for (const k of ['clientes', 'articulos', 'cobros', 'cuotas', 'pagos', 'recordatorios']) tamNube[k] = JSON.stringify(podado[k]).length;
  // Lo que queda en el teléfono debe dar los mismos saldos y panel que todos los datos.
  const rTodo = L.resumen(d, hoySim), rPod = L.resumen(podado, hoySim);
  igual('nube: por cobrar', rPod.porCobrar, rTodo.porCobrar);
  igual('nube: vencido', rPod.vencido, rTodo.vencido);
  igual('nube: cobros abiertos', rPod.nActivos, rTodo.nActivos);
  igual('nube: cobrado del mes', rPod.cobradoMes, rTodo.cobradoMes);
  // Cada objeto pasa a fila del servidor y vuelve igual (traducción de sync.ts con datos reales).
  // (como si las imágenes ya se hubieran subido)
  NUBE.archivos = { 'file:///qr.png': `qrs/${d.negocio.id}/qr.png`, 'file:///comprobante.jpg': `comprobantes/${d.negocio.id}/c.jpg` };
  for (const t of S.TABLAS) for (const x of d[t]) {
    const vuelta = S.deFila(t, { ...S.aFila(t, x, d.negocio.id, NUBE), actualizado: '' }, NUBE, x);
    const norm = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && k !== 'negocioId').sort()));
    revisiones++;
    if (norm(vuelta) !== norm(x)) { falla('nube: traducción ' + t, `${norm(x).slice(0, 160)} -> ${norm(vuelta).slice(0, 160)}`); break; }
  }
  const ms = (fn, veces = 3) => { fn(); const t0 = performance.now(); for (let k = 0; k < veces; k++) fn(); return (performance.now() - t0) / veces; };
  const t = hoySim;
  const nuevoDatos = () => ({ ...d, pagos: [...d.pagos] }); // como después de cualquier cambio: los índices se rehacen
  const tiempos = {
    'Inicio (panel + Para hoy), tras un cambio': () => { const x = nuevoDatos(); L.resumen(x, t); L.paraHoy(x, t); },
    'Cobros: conteo de pestañas + lista ordenada': () => {
      const x = nuevoDatos();
      for (const c of x.cobros) L.estadoCobro(x, c, t);
      x.cobros.filter((c) => ['pendiente', 'parcial'].includes(L.estadoCobro(x, c, t)))
        .sort((a, b) => (L.vencimientoEfectivo(x, a, t) < L.vencimientoEfectivo(x, b, t) ? -1 : 1));
    },
    'Cobros: buscar por texto ("arroz")': () => {
      const x = nuevoDatos();
      x.cobros.filter((c) => { const cl = x.clientes.find((y) => y.id === c.clienteId); return c.concepto.toLowerCase().includes('arroz') || (cl?.nombre.toLowerCase().includes('arroz') ?? false); });
    },
    'Clientes: lista ordenada por saldo': () => { const x = nuevoDatos(); x.clientes.map((c) => L.saldoCliente(x, c.id, t)); },
    'Reportes: deudores + por canal': () => { const x = nuevoDatos(); D.deudoresResumen(x); D.porCanalResumen(x); },
    'Exportar Excel (CSV)': () => D.csvCobros(nuevoDatos()),
    'Exportar PDF (HTML del reporte)': () => D.htmlReporte(nuevoDatos(), d.negocio),
    'Catálogo: buscar "arroz 1"': () => K.buscarArticulos(d.articulos, 'arroz 1'),
    'Reporte: ventas del mes por categoría': () => K.ventasPorCategoria(d, t.slice(0, 7) + '-01'),
    'Nueva venta (crearCobro, revisa límite)': () => A.crearCobro(nuevoDatos(), { clienteId: d.clientes[0].id, concepto: 'x', monto: 1000, canal: 'tienda', vencimiento: t }, ctx),
    'Guardar pagos (JSON.stringify)': () => JSON.stringify(d.pagos),
    'Abrir la app (JSON.parse de todo)': (() => { const s = JSON.stringify(d); return () => JSON.parse(s); })(),
  };
  const msR = {};
  for (const [k, fn] of Object.entries(tiempos)) msR[k] = ms(fn);

  if (process.env.GUARDAR) writeFileSync(join(process.env.GUARDAR, `negocio-${i}.json`), JSON.stringify(d));
  const pendFin = pendientes.length;
  let vendido = 0, cobradoTotal = 0;
  for (const e of libro.values()) { if (!e.anulado) vendido += e.monto; cobradoTotal += confirmados(e); }
  return {
    i, plan, tipo: tipo.nombre, articulos: catalogo.length, clientes: d.clientes.length, mov,
    n: { cobros: d.cobros.length, pagos: d.pagos.length, cuotas: d.cuotas.length, recordatorios: d.recordatorios.length },
    conc: { ...conc, pendientesFin: pendFin }, fallas, revisiones, bloqueos, diaPrimerBloqueo, maxActivos, minDia,
    porCobrar: ult.porCobrar, vencido: ult.vencido, vendido, cobradoTotal, enlaces, tam, tamMes, tamNube, tamMesNube, ms: msR,
    msPorMovimiento: msAcciones / Math.max(1, nAcciones),
  };
}

// Al final del archivo: así todas las constantes de arriba ya existen.
if (isMainThread) await principal();
else await trabajador();
