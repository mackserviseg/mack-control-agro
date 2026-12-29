const test = require('node:test');
const assert = require('node:assert/strict');
const inventory = require('../inventory-tools.js');

const header = ['Nombre', 'Categoría', 'Unidad', 'Cantidad', 'Bultos (40 kg)', 'Stock mínimo', 'Código de barras', 'Proveedor', 'Descripción', 'Observaciones'];
const rows = lines => inventory.mapSheetRows([header, ...lines]);

test('filas repetidas en 2 y 8 se unen en un solo insumo y suman bultos', () => {
  const data = rows([
    ['Alimento de engorde', 'Alimento', 'kg', '', 10, '', '', 'Italcol'],
    ['Vacuna Newcastle', 'Vacunas', 'dosis', 1000],
    [], [], [], [], [],
    ['alimento  engorde', 'Alimento', 'bultos', '', 5, '', '', 'ITALCOL']
  ]);
  const plan = inventory.buildImportPlan(data, []);
  assert.equal(plan.errors.length, 0);
  assert.equal(plan.entries.length, 2);
  const feed = plan.entries[0];
  assert.deepEqual(feed.rows, [2, 9]);
  assert.equal(feed.item.unit, 'kg');
  assert.equal(feed.quantity, 600);
  assert.equal(feed.bags, 15);
});

test('suma al insumo existente por código de barras aunque cambie el nombre', () => {
  const existing = [{ id: 'a', name: 'Concentrado final', category: 'ALIMENTO', unit: 'bultos', barcode: '770', supplier: '', minimum: 0 }];
  const plan = inventory.buildImportPlan(rows([['Engorde Italcol', 'Alimento', 'kg', 400, 10, '', '770', 'Italcol']]), existing);
  assert.equal(plan.entries[0].action, 'add');
  assert.equal(plan.entries[0].existingId, 'a');
  assert.equal(plan.entries[0].quantity, 10);
  assert.equal(plan.entries[0].updates.supplier, 'Italcol');
});

test('exige bultos en alimento y rechaza cantidades incoherentes', () => {
  const plan = inventory.buildImportPlan(rows([
    ['Alimento iniciador', 'Alimento', 'kg', 200],
    ['Alimento finalizador', 'Alimento', 'kg', 900, 2]
  ]), []);
  assert.equal(plan.entries.length, 0);
  assert.match(plan.errors[0].message, /bultos/);
  assert.match(plan.errors[1].message, /no coinciden/);
});

test('productos distintos con el mismo nombre no se mezclan ni chocan', () => {
  const plan = inventory.buildImportPlan(rows([
    ['Desinfectante', 'Bioseguridad', 'litros', 5, '', '', '111'],
    ['Desinfectante', 'Bioseguridad', 'litros', 3, '', '', '222']
  ]), []);
  assert.equal(plan.entries.length, 2);
  assert.notEqual(plan.entries[0].item.name, plan.entries[1].item.name);
});

test('números con formato colombiano y detección del inventario exportado', () => {
  assert.equal(inventory.parseNumber('1.250,5'), 1250.5);
  assert.equal(inventory.parseNumber('1.200'), 1200);
  assert.equal(inventory.parseNumber('0.125'), 0.125);
  assert.ok(Number.isNaN(inventory.parseNumber('diez')));
  assert.throws(() => inventory.mapSheetRows([['Nombre', 'Existencias']]), /plantilla/);
});
