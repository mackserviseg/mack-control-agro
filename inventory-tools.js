/* ==========================================================================
   Insumos: plantilla de Excel, carga masiva inteligente, inventario vigente
   y control de bultos de alimento. La lógica de fusión es pura y se puede
   probar con Node; la interfaz solo se activa en el navegador.
   ========================================================================== */
(function attach(root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const analytics = isNode ? require('./farm-analytics.js') : root.FarmAnalytics;
  const api = factory(analytics);
  if (isNode) module.exports = api;
  else root.InventoryTools = api;
})(typeof window !== 'undefined' ? window : globalThis, function buildInventoryTools(analytics) {
  const BAG_KG = analytics.BAG_KG;
  const CATEGORY_LABELS = {
    ALIMENTO: 'Alimento', VETERINARIO: 'Veterinario o medicina', VACUNA: 'Vacunas', LIMPIEZA: 'Limpieza',
    BIOSEGURIDAD: 'Bioseguridad', CAMA: 'Cama y material de piso', EQUIPO: 'Equipo', REPUESTO: 'Repuestos', OTRO: 'Otro'
  };
  const BASIC_CATEGORIES = ['ALIMENTO', 'VETERINARIO', 'EQUIPO', 'OTRO'];
  const UNIT_OPTIONS = ['kg', 'bultos', 'unidades', 'litros', 'ml', 'dosis', 'frascos', 'sobres', 'rollos', 'cajas', 'pares', 'galones', 'metros'];
  const UNIT_SYNONYMS = {
    unidad: 'unidad', unidades: 'unidad', und: 'unidad', unds: 'unidad', un: 'unidad', u: 'unidad',
    l: 'litro', lt: 'litro', lts: 'litro', litro: 'litro', litros: 'litro', ml: 'ml', mililitros: 'ml',
    dosis: 'dosis', frasco: 'frasco', frascos: 'frasco', sobre: 'sobre', sobres: 'sobre', rollo: 'rollo',
    rollos: 'rollo', caja: 'caja', cajas: 'caja', par: 'par', pares: 'par', galon: 'galon', galones: 'galon',
    metro: 'metro', metros: 'metro', m: 'metro'
  };
  const HEADERS = {
    name: ['nombre', 'nombre del insumo', 'nombre del producto', 'insumo', 'producto', 'articulo', 'item'],
    category: ['categoria', 'tipo'],
    unit: ['unidad', 'unidad de medida', 'und'],
    quantity: ['cantidad', 'cantidad a ingresar', 'entrada', 'cantidad recibida'],
    bags: ['bultos', 'bultos 40 kg', 'bultos de 40 kg', 'numero de bultos', 'cantidad de bultos', 'lonas', 'sacos'],
    minimum: ['stock minimo', 'minimo', 'alerta de stock minimo', 'alerta minima'],
    barcode: ['codigo de barras', 'codigo', 'ean', 'barcode'],
    supplier: ['proveedor'],
    description: ['descripcion', 'detalle'],
    notes: ['observaciones', 'notas', 'observacion'],
    stock: ['existencias', 'stock actual', 'existencia']
  };
  const STOP_WORDS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'para', 'en']);

  const plain = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const collapse = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const nameKey = value => plain(value).replace(/[^a-z0-9]+/g, ' ').split(' ')
    .filter(word => word && !STOP_WORDS.has(word)).join(' ');
  const headerKey = value => plain(value).replace(/[^a-z0-9]+/g, ' ').trim();
  const barcodeKey = value => String(value ?? '').replace(/\s+/g, '').toUpperCase();
  const round2 = value => Math.round(value * 100) / 100;

  const kgFactor = unit => analytics.unitKgFactor(unit);
  const unitKey = unit => {
    const key = plain(unit).replace(/\.$/, '').trim();
    return UNIT_SYNONYMS[key] || key;
  };
  const unitsCompatible = (a, b) => (kgFactor(a) !== null && kgFactor(b) !== null) || unitKey(a) === unitKey(b);
  const convert = (quantity, from, to) => {
    const source = kgFactor(from);
    const target = kgFactor(to);
    return source !== null && target !== null ? quantity * source / target : quantity;
  };

  function parseNumber(value) {
    if (typeof value === 'number') return value;
    let text = String(value ?? '').trim().replace(/\s|\$/g, '');
    if (!text) return null;
    const dot = text.lastIndexOf('.');
    const comma = text.lastIndexOf(',');
    if (dot >= 0 && comma >= 0) {
      text = comma > dot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
    } else if (comma >= 0) {
      text = text.replace(',', '.');
    } else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(text)) {
      text = text.replace(/\./g, '');
    }
    return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  }

  const CATEGORY_WORDS = [
    ['ALIMENTO', /alimento|concentrado|iniciador|finalizador|engorde|preinicio/],
    ['VACUNA', /vacuna/],
    ['VETERINARIO', /veterin|medicin|medicamento|vitamina|antibiot|desparas/],
    ['LIMPIEZA', /limpieza|aseo|detergente/],
    ['BIOSEGURIDAD', /bioseg|desinfect|epp|guante|tapaboca/],
    ['CAMA', /cama|viruta|cascarilla|aserrin/],
    ['REPUESTO', /repuesto/],
    ['EQUIPO', /equipo|herramienta|comedero|bebedero/]
  ];

  function parseCategory(value, name) {
    const text = plain(value).trim();
    if (text) {
      const exact = Object.keys(CATEGORY_LABELS).find(code =>
        plain(code) === text || plain(CATEGORY_LABELS[code]) === text);
      if (exact) return exact;
      const guess = CATEGORY_WORDS.find(([, pattern]) => pattern.test(text));
      return guess ? guess[0] : text === 'otro' || text === 'otros' ? 'OTRO' : null;
    }
    const guess = CATEGORY_WORDS.find(([, pattern]) => pattern.test(plain(name)));
    return guess ? guess[0] : 'OTRO';
  }

  /** El código de barras decide; sin él deben coincidir nombre, proveedor y unidad compatible. */
  function sameProduct(a, b) {
    const codeA = barcodeKey(a.barcode);
    const codeB = barcodeKey(b.barcode);
    if (codeA && codeB) return codeA === codeB;
    if (nameKey(a.name) !== nameKey(b.name)) return false;
    const supplierA = nameKey(a.supplier);
    const supplierB = nameKey(b.supplier);
    if (supplierA && supplierB && supplierA !== supplierB) return false;
    return unitsCompatible(a.unit, b.unit);
  }

  function findMatch(candidate, items) {
    const code = barcodeKey(candidate.barcode);
    if (code) {
      const byCode = items.find(item => barcodeKey(item.barcode) === code);
      if (byCode) return byCode;
    }
    const matches = items.filter(item => sameProduct(candidate, item));
    return matches.find(item => plain(item.name) === plain(candidate.name)) || matches[0] || null;
  }

  function normalizeRow(raw, flock) {
    const errors = [];
    const warnings = [];
    const name = collapse(raw.name);
    if (!name) errors.push('falta el nombre del insumo');
    else if (name.length > 120) errors.push('el nombre supera 120 caracteres');

    let category = parseCategory(raw.category, name);
    if (!category) {
      errors.push(`categoría no reconocida: “${collapse(raw.category)}”`);
      category = 'OTRO';
    }
    if (!flock && !BASIC_CATEGORIES.includes(category)) category = 'OTRO';
    const isFeed = category === 'ALIMENTO';
    let unit = collapse(raw.unit) || (isFeed ? 'kg' : 'unidades');
    if (unit.length > 30) errors.push('la unidad supera 30 caracteres');
    if (isFeed && kgFactor(unit) === null) errors.push('el alimento se registra en kg o bultos');

    const read = (field, label) => {
      const value = parseNumber(raw[field]);
      if (Number.isNaN(value)) { errors.push(`${label} no es un número: “${raw[field]}”`); return null; }
      if (value !== null && (value < 0 || value > 9999999)) { errors.push(`${label} fuera de rango`); return null; }
      return value;
    };
    let quantity = read('quantity', 'la cantidad');
    const bags = read('bags', 'los bultos');
    const minimum = read('minimum', 'el stock mínimo');

    if (isFeed && kgFactor(unit) !== null) {
      if (bags === null) {
        errors.push('es alimento: digita cuántos bultos de 40 kg estás ingresando');
      } else if (quantity === null) {
        quantity = convert(bags * BAG_KG, 'kg', unit);
      } else {
        const difference = Math.abs(convert(quantity, unit, 'kg') - bags * BAG_KG);
        if (difference > BAG_KG) {
          errors.push(`los bultos (${bags}) no coinciden con la cantidad (${quantity} ${unit}); un bulto son 40 kg`);
        }
      }
    } else if (bags !== null && bags > 0 && !isFeed) {
      warnings.push('la columna Bultos solo se usa para alimento; se ignoró');
    }

    const clip = (value, size, label) => {
      const text = collapse(value);
      if (text.length > size) errors.push(`${label} supera ${size} caracteres`);
      return text;
    };
    return {
      row: raw.row,
      errors,
      warnings,
      product: {
        name, category, unit,
        barcode: flock ? clip(raw.barcode, 80, 'el código de barras').replace(/\s+/g, '') : '',
        supplier: flock ? clip(raw.supplier, 120, 'el proveedor') : '',
        description: flock ? clip(raw.description, 500, 'la descripción') : ''
      },
      quantity: quantity || 0,
      bags: isFeed ? bags || 0 : 0,
      minimum,
      notes: collapse(raw.notes)
    };
  }

  /**
   * rows: [{ row, name, category, unit, quantity, bags, minimum, barcode, supplier, description, notes }]
   * existing: inventario actual [{ id, name, category, unit, barcode, supplier, description, minimum }]
   */
  function buildImportPlan(rows, existing = [], { flock = true } = {}) {
    const errors = [];
    const warnings = [];
    const groups = [];

    rows.forEach(raw => {
      const parsed = normalizeRow(raw, flock);
      parsed.warnings.forEach(message => warnings.push(`Fila ${parsed.row}: ${message}.`));
      if (parsed.errors.length) {
        errors.push({ row: parsed.row, message: parsed.errors.join('; ') });
        return;
      }
      const { product } = parsed;
      const group = groups.find(candidate => sameProduct(candidate.product, product));
      if (!group) {
        groups.push({ product: { ...product }, lines: [parsed] });
        return;
      }
      if (!unitsCompatible(group.product.unit, product.unit)) {
        errors.push({ row: parsed.row, message: `mismo código de barras que la fila ${group.lines[0].row} pero con una unidad incompatible` });
        return;
      }
      if (nameKey(group.product.name) !== nameKey(product.name)) {
        warnings.push(`Fila ${parsed.row}: tiene el mismo código de barras que la fila ${group.lines[0].row}; se sumó a “${group.product.name}”.`);
      }
      if (group.product.category !== product.category) {
        warnings.push(`Fila ${parsed.row}: categoría distinta a la fila ${group.lines[0].row}; se conserva ${CATEGORY_LABELS[group.product.category]}.`);
      }
      ['barcode', 'supplier', 'description'].forEach(field => { group.product[field] ||= product[field]; });
      group.lines.push(parsed);
    });

    const takenNames = new Set(existing.map(item => plain(collapse(item.name))));
    const entries = groups.map(group => {
      const match = findMatch(group.product, existing);
      const feed = (match?.category || group.product.category) === 'ALIMENTO';
      const unit = match ? match.unit
        : feed && group.lines.some(line => unitKey(line.product.unit) !== unitKey(group.product.unit)) ? 'kg'
          : group.product.unit;
      if (match && !unitsCompatible(match.unit, group.product.unit)) {
        errors.push({
          row: group.lines[0].row,
          message: `“${match.name}” ya existe en ${match.unit} y el archivo lo trae en ${group.product.unit}; usa la misma unidad`
        });
        return null;
      }
      const quantity = round2(group.lines.reduce((sum, line) => sum + convert(line.quantity, line.product.unit, unit), 0));
      const bags = round2(group.lines.reduce((sum, line) => sum + line.bags, 0));
      const minimum = group.lines.reduce((max, line) => line.minimum === null ? max : Math.max(max ?? 0, line.minimum), null);
      const item = { ...group.product, unit, minimum: minimum ?? 0 };
      const updates = {};
      if (match) {
        if (flock) {
          ['barcode', 'supplier', 'description'].forEach(field => {
            if (!match[field] && group.product[field]) updates[field] = group.product[field];
          });
        }
        if (minimum !== null && minimum !== Number(match.minimum)) updates.stock_minimo = minimum;
      } else {
        let name = group.product.name;
        if (takenNames.has(plain(name))) {
          const suffix = group.product.supplier || group.product.barcode || group.product.unit;
          let candidate = `${name} (${suffix})`.slice(0, 120);
          for (let index = 2; takenNames.has(plain(candidate)); index += 1) candidate = `${name.slice(0, 110)} (${index})`;
          warnings.push(`Ya existe “${name}” con otros datos; se creará como “${candidate}”.`);
          name = candidate;
        }
        takenNames.add(plain(name));
        item.name = name;
      }
      return {
        action: match ? 'add' : 'create',
        existingId: match?.id || null,
        displayName: match ? match.name : item.name,
        item,
        updates,
        quantity,
        bags,
        notes: [...new Set(group.lines.map(line => line.notes).filter(Boolean))].join(' / '),
        rows: group.lines.map(line => line.row),
        fingerprint: [barcodeKey(group.product.barcode) || `${nameKey(group.product.name)}~${nameKey(group.product.supplier)}`,
          unitKey(unit), quantity, bags].join('|')
      };
    }).filter(Boolean);

    return { entries, errors, warnings };
  }

  /** Convierte la matriz de celdas de la hoja en filas con nombre de campo. */
  function mapSheetRows(matrix) {
    let headerIndex = -1;
    let columns = {};
    for (let index = 0; index < Math.min(matrix.length, 10); index += 1) {
      const found = {};
      (matrix[index] || []).forEach((cell, column) => {
        const key = headerKey(cell);
        const field = Object.keys(HEADERS).find(name => HEADERS[name].includes(key));
        if (field && found[field] === undefined) found[field] = column;
      });
      if (found.name !== undefined) { headerIndex = index; columns = found; break; }
    }
    if (headerIndex < 0) throw new Error('No encontré la columna “Nombre”. Descarga la plantilla y llénala sin cambiar los encabezados.');
    if (columns.quantity === undefined && columns.bags === undefined) {
      throw new Error(columns.stock !== undefined
        ? 'Este archivo parece el inventario descargado. Para ingresar existencias usa la plantilla.'
        : 'Faltan las columnas “Cantidad” o “Bultos (40 kg)”. Usa la plantilla.');
    }
    return matrix.slice(headerIndex + 1).map((cells, offset) => {
      const record = { row: headerIndex + offset + 2 };
      Object.entries(columns).forEach(([field, column]) => { record[field] = cells?.[column] ?? ''; });
      return record;
    }).filter(record => Object.entries(record).some(([field, value]) => field !== 'row' && String(value).trim() !== ''));
  }

  const logic = { CATEGORY_LABELS, parseNumber, parseCategory, sameProduct, findMatch, buildImportPlan, mapSheetRows, unitsCompatible, convert };
  if (typeof document === 'undefined') return logic;

  /* -------------------------------- Interfaz ------------------------------ */
  const element = id => document.getElementById(id);
  const MAX_ROWS = 500;
  let pendingPlan = null;

  const cellText = value => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'object') {
      if (value.richText) return value.richText.map(part => part.text).join('');
      if ('result' in value) return cellText(value.result);
      if ('text' in value) return cellText(value.text);
      if (value instanceof Date) return value.toLocaleDateString('es-CO');
      return '';
    }
    return typeof value === 'number' ? value : String(value);
  };

  const farmItems = farmId => db.inventoryItems.filter(item => item.farmId === farmId);
  const farmName = farmId => db.farms.find(farm => farm.id === farmId)?.name || 'Granja';
  const fileSlug = text => plain(text).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'granja';

  async function downloadTemplate() {
    const flock = db.featureMigrationStatus.flock;
    const categories = (flock ? Object.keys(CATEGORY_LABELS) : BASIC_CATEGORIES).map(code => CATEGORY_LABELS[code]);
    const columns = [
      { header: 'Nombre', width: 34 }, { header: 'Categoría', width: 24 }, { header: 'Unidad', width: 11 },
      { header: 'Cantidad', width: 12, numFmt: '#,##0.##' }, { header: 'Bultos (40 kg)', width: 16, numFmt: '#,##0.##' },
      { header: 'Stock mínimo', width: 15 }, { header: 'Código de barras', width: 20, numFmt: '@' },
      { header: 'Proveedor', width: 24 }, { header: 'Descripción', width: 40 }, { header: 'Observaciones', width: 32 }
    ];
    try {
      await MackReports.excel({
        filename: 'plantilla-inventario-mack-control-agro.xlsx',
        sheets: [
          { name: 'Inventario', columns, rows: [], frozenColumns: 1 },
          {
            name: 'Instrucciones',
            columns: [{ header: 'Columna', width: 22 }, { header: 'Cómo llenarla', width: 90, wrap: true }, { header: 'Ejemplo', width: 28 }],
            rows: [
              ['Nombre', 'Obligatorio. Nombre del producto tal como lo usan en la granja.', 'Alimento de engorde'],
              ['Categoría', 'Elige de la lista desplegable.', 'Alimento'],
              ['Unidad', 'kg o bultos para alimento; para lo demás, unidades, litros, dosis, etc.', 'kg'],
              ['Cantidad', 'Cantidad que entra a la bodega en la unidad indicada. En alimento puede quedar vacía: se calcula como bultos × 40.', '800'],
              ['Bultos (40 kg)', 'OBLIGATORIO para alimento. Cuenta los bultos o lonas que llegaron.', '20'],
              ['Stock mínimo', 'Cuando las existencias lleguen a este número aparecerá una alerta.', '200'],
              ['Código de barras', 'Opcional, pero recomendado: identifica el producto sin importar cómo se escriba el nombre.', '7701234567890'],
              ['Proveedor', 'Opcional.', 'Italcol'],
              ['Descripción', 'Opcional.', 'Granulado, etapa final'],
              ['Observaciones', 'Opcional: factura, remisión o conductor.', 'Remisión 4521'],
              ['Filas repetidas', 'Si repites un producto (mismo código, o mismo nombre y proveedor) las cantidades se suman en un solo insumo. Nunca se duplica.', 'Filas 2 y 8'],
              ['Importante', 'Cada carga SUMA existencias. No cargues dos veces la misma remisión.', '']
            ]
          }
        ],
        decorate(workbook) {
          const sheet = workbook.getWorksheet('Inventario');
          for (let row = 2; row <= MAX_ROWS + 1; row += 1) {
            sheet.getCell(`B${row}`).dataValidation = { type: 'list', allowBlank: true, showErrorMessage: true, formulae: [`"${categories.join(',')}"`] };
            sheet.getCell(`C${row}`).dataValidation = { type: 'list', allowBlank: true, showErrorMessage: false, formulae: [`"${UNIT_OPTIONS.join(',')}"`] };
            ['D', 'E', 'F'].forEach(column => {
              sheet.getCell(`${column}${row}`).dataValidation = {
                type: 'decimal', operator: 'greaterThanOrEqual', allowBlank: true, showErrorMessage: true,
                formulae: [0], error: 'Escribe un número mayor o igual a cero.'
              };
            });
          }
          sheet.getCell('E1').note = 'Obligatorio cuando la categoría es Alimento.';
          sheet.addConditionalFormatting({
            ref: `E2:E${MAX_ROWS + 1}`,
            rules: [{
              type: 'expression', priority: 1, formulae: ['AND($B2="Alimento",$E2="")'],
              style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFD6D6' } } }
            }]
          });
        }
      });
      showToast('Plantilla descargada. Llénala y súbela con “Subir Excel”.');
    } catch (error) {
      showToast(error.message, 'alert');
    }
  }

  async function exportInventory() {
    const farmId = currentFarmDetailId;
    const items = farmItems(farmId);
    if (!items.length) {
      showToast('No hay insumos para descargar todavía.', 'alert');
      return;
    }
    const today = new Date();
    const feed = items.filter(item => item.category === 'ALIMENTO');
    const feedKg = analytics.summarizeFeed(feed.map(item => ({ quantity: item.stock, unit: item.unit })));
    try {
      await MackReports.excel({
        filename: `inventario-${fileSlug(farmName(farmId))}-${today.toISOString().slice(0, 10)}.xlsx`,
        sheets: [
          {
            name: 'Inventario vigente',
            frozenColumns: 1,
            columns: [
              { header: 'Nombre', width: 34 }, { header: 'Categoría', width: 24 }, { header: 'Unidad', width: 11 },
              { header: 'Existencias', width: 14, numFmt: '#,##0.##' }, { header: 'Bultos (40 kg)', width: 16, numFmt: '#,##0.##' },
              { header: 'Stock mínimo', width: 15, numFmt: '#,##0.##' }, { header: 'Estado', width: 16 },
              { header: 'Código de barras', width: 20 }, { header: 'Proveedor', width: 24 }, { header: 'Descripción', width: 40, wrap: true }
            ],
            rows: items.map(item => [
              item.name, CATEGORY_LABELS[item.category] || item.category, item.unit, item.stock,
              item.category === 'ALIMENTO' && kgFactor(item.unit) !== null ? round2(convert(item.stock, item.unit, 'kg') / BAG_KG) : null,
              item.minimum, item.stock <= item.minimum ? 'Bajo mínimo' : 'Disponible', item.barcode, item.supplier, item.description
            ])
          },
          {
            name: 'Resumen',
            columns: [{ header: 'Indicador', width: 36 }, { header: 'Valor', width: 30 }],
            rows: [
              ['Granja', farmName(farmId)],
              ['Fecha de corte', today.toLocaleString('es-CO')],
              ['Insumos registrados', items.length],
              ['Insumos en el mínimo', items.filter(item => item.stock <= item.minimum).length],
              ['Alimento en bodega (kg)', feedKg.kg],
              ['Alimento en bodega (bultos de 40 kg)', feedKg.bags]
            ]
          }
        ]
      });
      showToast('Inventario vigente descargado.');
    } catch (error) {
      showToast(error.message, 'alert');
    }
  }

  async function readWorkbook(file) {
    const ExcelJS = await MackReports.loadExcelJs();
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(await file.arrayBuffer());
    } catch {
      throw new Error('No pude leer el archivo. Guárdalo como libro de Excel (.xlsx).');
    }
    const sheet = workbook.getWorksheet('Inventario') || workbook.worksheets[0];
    if (!sheet) throw new Error('El archivo no tiene hojas.');
    const matrix = [];
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      const cells = [];
      row.eachCell({ includeEmpty: true }, (cell, column) => { cells[column - 1] = cellText(cell.value); });
      matrix[number - 1] = cells;
    });
    return Array.from(matrix, row => row || []);
  }

  async function handleUpload(input) {
    const file = input.files?.[0];
    input.value = '';
    const farmId = currentFarmDetailId;
    if (!file || !farmId) return;
    if (!canManageFarmInventory(farmId)) {
      showToast('No tienes permiso para cargar inventario en esta granja.', 'alert');
      return;
    }
    if (!/\.xlsx$/i.test(file.name) || file.size > 5 * 1024 * 1024) {
      showToast('Sube un archivo .xlsx de máximo 5 MB.', 'alert');
      return;
    }
    try {
      const rows = mapSheetRows(await readWorkbook(file));
      if (!rows.length) throw new Error('La plantilla está vacía.');
      if (rows.length > MAX_ROWS) throw new Error(`Máximo ${MAX_ROWS} filas por archivo.`);
      await loadFarmInventory(farmId);
      const plan = buildImportPlan(rows, farmItems(farmId), { flock: db.featureMigrationStatus.flock });
      pendingPlan = { ...plan, farmId, rowCount: rows.length, fileName: file.name };
      renderPreview(pendingPlan);
      openModal('modal-inventory-import');
    } catch (error) {
      showToast(error.message, 'alert');
    }
  }

  function renderPreview(plan) {
    const created = plan.entries.filter(entry => entry.action === 'create').length;
    const merged = plan.entries.reduce((sum, entry) => sum + entry.rows.length - 1, 0);
    const bags = round2(plan.entries.reduce((sum, entry) => sum + entry.bags, 0));
    element('inventory-import-file').textContent = `${plan.fileName} · ${plan.rowCount} filas leídas`;
    element('inventory-import-stats').innerHTML = [
      ['Insumos nuevos', created], ['Se suman a existentes', plan.entries.length - created],
      ['Filas repetidas unidas', merged], ['Bultos de alimento', bags.toLocaleString('es-CO')],
      ['Filas con error', plan.errors.length]
    ].map(([label, value]) => `<div class="rounded-xl border border-white/10 bg-white/5 p-3">
        <p class="text-[11px] text-slate-400">${label}</p><p class="font-display text-xl font-bold text-white">${value}</p></div>`).join('');
    element('inventory-import-rows').innerHTML = plan.entries.map(entry => `<tr class="border-t border-white/10">
        <td class="py-2 pr-3"><span class="rounded-full px-2 py-0.5 text-[10px] font-semibold ${entry.action === 'create' ? 'bg-klein text-white' : 'bg-emerald-600 text-white'}">${entry.action === 'create' ? 'Nuevo' : 'Suma'}</span></td>
        <td class="py-2 pr-3 text-white">${escapeHtml(entry.displayName)}${entry.item.supplier ? `<span class="block text-[10px] text-slate-400">${escapeHtml(entry.item.supplier)}</span>` : ''}</td>
        <td class="py-2 pr-3 text-right text-white">${entry.quantity.toLocaleString('es-CO')} ${escapeHtml(entry.item.unit)}${entry.bags ? `<span class="block text-[10px] text-slate-400">${entry.bags.toLocaleString('es-CO')} bultos</span>` : ''}</td>
        <td class="py-2 text-right text-slate-400">${entry.rows.join(', ')}</td>
      </tr>`).join('') || '<tr><td colspan="4" class="py-3 text-center text-slate-400">No hay filas válidas.</td></tr>';
    const messages = [
      ...plan.errors.map(error => `<li class="text-red-300"><strong>Fila ${error.row}:</strong> ${escapeHtml(error.message)}. No se cargará.</li>`),
      ...plan.warnings.map(warning => `<li class="text-amber-200">${escapeHtml(warning)}</li>`)
    ];
    element('inventory-import-messages').innerHTML = messages.join('');
    element('inventory-import-messages').classList.toggle('hidden', !messages.length);
    element('inventory-import-force').checked = false;
    element('inventory-import-progress').textContent = '';
    const confirm = element('inventory-import-confirm');
    confirm.disabled = !plan.entries.length;
    confirm.textContent = plan.errors.length ? 'Cargar solo las filas válidas' : 'Confirmar carga';
  }

  // Identificador estable: reintentar el mismo archivo el mismo día no duplica existencias.
  async function movementId(seed) {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed))).slice(0, 16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  async function applyImport() {
    const plan = pendingPlan;
    if (!plan || !canManageFarmInventory(plan.farmId)) return;
    const confirm = element('inventory-import-confirm');
    confirm.disabled = true;
    const day = new Date().toLocaleDateString('en-CA');
    const nonce = element('inventory-import-force').checked ? String(Date.now()) : '';
    const result = { created: 0, added: 0, skipped: 0, failed: [] };
    for (const [index, entry] of plan.entries.entries()) {
      element('inventory-import-progress').textContent = `Guardando ${index + 1} de ${plan.entries.length}…`;
      let itemId = entry.existingId;
      if (entry.action === 'create') {
        const payload = {
          farm_id: plan.farmId, name: entry.item.name, category: entry.item.category,
          unit: entry.item.unit, stock_minimo: entry.item.minimum
        };
        if (db.featureMigrationStatus.flock) {
          payload.barcode = entry.item.barcode || null;
          payload.description = entry.item.description;
          payload.supplier = entry.item.supplier;
        }
        const { data, error } = await supabaseClient.from('farm_inventory_items').insert(payload).select('id').single();
        if (error) { result.failed.push(`${entry.displayName}: ${error.message}`); continue; }
        itemId = data.id;
        result.created += 1;
      } else if (Object.keys(entry.updates).length) {
        const { error } = await supabaseClient.from('farm_inventory_items')
          .update(entry.updates).eq('id', itemId).eq('farm_id', plan.farmId);
        if (error) result.failed.push(`${entry.displayName} (datos): ${error.message}`);
      }
      if (entry.quantity <= 0) continue;
      const notes = [`Carga Excel`, entry.bags ? `Bultos: ${entry.bags}` : '', entry.notes].filter(Boolean).join(' · ').slice(0, 500);
      const { error } = await supabaseClient.from('farm_inventory_movements').insert({
        client_uuid: await movementId(`${plan.farmId}|${day}|${entry.fingerprint}|${nonce}`),
        farm_id: plan.farmId,
        item_id: itemId,
        shed_id: null,
        movement_type: 'ENTRADA_BODEGA',
        quantity: entry.quantity,
        notes,
        registered_by: currentUser.id
      });
      if (error?.code === '23505') result.skipped += 1;
      else if (error) result.failed.push(`${entry.displayName}: ${error.message}`);
      else result.added += 1;
    }
    pendingPlan = null;
    await loadFarmInventory(plan.farmId);
    const summary = `${result.created} insumos nuevos, ${result.added} entradas guardadas` +
      (result.skipped ? `, ${result.skipped} omitidas porque ya se habían cargado hoy` : '');
    if (result.failed.length) {
      element('inventory-import-progress').textContent = summary;
      element('inventory-import-messages').classList.remove('hidden');
      element('inventory-import-messages').innerHTML = result.failed.map(message => `<li class="text-red-300">${escapeHtml(message)}</li>`).join('');
      showToast('La carga terminó con errores. Revisa el detalle.', 'alert');
    } else {
      closeModal('modal-inventory-import');
      showToast(`Carga completa: ${summary}.`);
    }
  }

  /* ---------------------- Bultos en los formularios ----------------------- */
  function syncItemFormBags() {
    const feed = element('inventory-item-category').value === 'ALIMENTO';
    const unit = element('inventory-item-unit');
    if (feed && unit.value === 'unidades') unit.value = 'kg';
    if (!feed && unit.value === 'kg') unit.value = 'unidades';
    element('inventory-item-bags-field').classList.toggle('hidden', !feed);
    element('inventory-item-bags').required = feed;
  }

  function selectedMovementItem() {
    return db.inventoryItems.find(item => item.id === element('inventory-movement-item').value);
  }

  function syncMovementBags() {
    const item = selectedMovementItem();
    const feed = item?.category === 'ALIMENTO' && kgFactor(item.unit) !== null;
    element('inventory-movement-bags-field').classList.toggle('hidden', !feed);
    element('inventory-movement-bags').required = feed;
    if (!feed) element('inventory-movement-bags').value = '';
  }

  function fillQuantityFromBags() {
    const item = selectedMovementItem();
    const bags = Number(element('inventory-movement-bags').value);
    if (item && bags > 0) element('inventory-movement-quantity').value = String(round2(convert(bags * BAG_KG, 'kg', item.unit)));
  }

  function syncToolbar(farmId) {
    const canManage = canManageFarmInventory(farmId);
    element('inventory-excel-template').classList.toggle('hidden', !canManage);
    element('inventory-excel-upload').classList.toggle('hidden', !canManage);
    syncMovementBags();
  }

  function init() {
    element('inventory-item-category')?.addEventListener('change', syncItemFormBags);
    element('inventory-movement-item')?.addEventListener('change', () => { syncMovementBags(); fillQuantityFromBags(); });
    element('inventory-movement-bags')?.addEventListener('input', fillQuantityFromBags);
    element('inventory-item-form')?.addEventListener('reset', () => setTimeout(syncItemFormBags));
    if (element('inventory-item-category')) syncItemFormBags();
  }
  init();

  return { ...logic, downloadTemplate, exportInventory, handleUpload, applyImport, syncToolbar, syncItemFormBags };
});
