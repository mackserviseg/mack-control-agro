/* ==========================================================================
   Exportadores de reportes.
   PDF: estilo de extracto bancario (A4 horizontal, franjas #B5B5B5, filas #E6E6E6).
   Excel: encabezado en negrita, centrado y fila inmovilizada (guía "Estilo Excel.xlsx").
   ========================================================================== */
(function attachReports() {
  const BAND = [181, 181, 181];
  const STRIPE = [230, 230, 230];
  const INK = [17, 17, 17];
  const TEXT = [51, 51, 51];
  const PAGE = { width: 297, height: 210, margin: 12 };
  const LOGO_URL = 'img/logo-mackserviseg.png';
  const DEFAULT_FOOTNOTE = 'Documento generado por MACK CONTROL AGRO (Mackserviseg SAS) a partir de los registros de la plataforma. ' +
    'Los valores dependen de la información ingresada por los usuarios autorizados. Documento confidencial.';
  let logoPromise = null;
  let excelPromise = null;

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Recorta el margen blanco/transparente del logo y lo reduce para el PDF.
  function loadLogo() {
    logoPromise ||= new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const scale = Math.min(1, 900 / image.naturalWidth);
        const source = document.createElement('canvas');
        source.width = Math.round(image.naturalWidth * scale);
        source.height = Math.round(image.naturalHeight * scale);
        const context = source.getContext('2d', { willReadFrequently: true });
        context.drawImage(image, 0, 0, source.width, source.height);
        const { data } = context.getImageData(0, 0, source.width, source.height);
        let top = source.height, left = source.width, right = 0, bottom = 0;
        for (let y = 0; y < source.height; y += 1) {
          for (let x = 0; x < source.width; x += 1) {
            const i = (y * source.width + x) * 4;
            if (data[i + 3] > 20 && (data[i] < 235 || data[i + 1] < 235 || data[i + 2] < 235)) {
              top = Math.min(top, y); bottom = Math.max(bottom, y);
              left = Math.min(left, x); right = Math.max(right, x);
            }
          }
        }
        if (right <= left || bottom <= top) { top = 0; left = 0; right = source.width - 1; bottom = source.height - 1; }
        const trimmed = document.createElement('canvas');
        trimmed.width = right - left + 1;
        trimmed.height = bottom - top + 1;
        const target = trimmed.getContext('2d');
        target.fillStyle = '#ffffff';
        target.fillRect(0, 0, trimmed.width, trimmed.height);
        target.drawImage(source, left, top, trimmed.width, trimmed.height, 0, 0, trimmed.width, trimmed.height);
        resolve({ data: trimmed.toDataURL('image/png'), ratio: trimmed.width / trimmed.height });
      };
      image.onerror = () => reject(new Error('No se encontró el logotipo.'));
      image.src = LOGO_URL;
    }).catch(error => { logoPromise = null; throw error; });
    return logoPromise;
  }

  // Las fuentes estándar de PDF solo cubren Windows-1252.
  function pdfText(value) {
    return String(value ?? '')
      .replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/−/g, '-')
      .replace(/→/g, '->').replace(/≈/g, 'aprox.').replace(/[\u2007\u202f]/g, ' ')
      .replace(/[^\u0000-\u00ff€–—‘’“”•…]/g, '');
  }

  function drawBlock(doc, y, headers, values, widths) {
    const contentWidth = PAGE.width - PAGE.margin * 2;
    const total = widths.reduce((sum, value) => sum + value, 0);
    const columns = widths.map(value => value / total * contentWidth);
    doc.autoTable({
      startY: y,
      margin: { left: PAGE.margin, right: PAGE.margin },
      theme: 'plain',
      head: [headers.map(header => pdfText(header).toUpperCase())],
      body: [values.map(pdfText)],
      styles: { font: 'helvetica', fontSize: 8, textColor: TEXT, cellPadding: { top: 1.6, bottom: 1.6, left: 2.2, right: 2.2 }, overflow: 'linebreak', valign: 'top' },
      headStyles: { fillColor: BAND, textColor: INK, fontStyle: 'bold', fontSize: 7.5, valign: 'middle' },
      bodyStyles: { cellPadding: { top: 2.4, bottom: 4, left: 2.2, right: 2.2 } },
      columnStyles: Object.fromEntries(columns.map((width, index) => [index, { cellWidth: width }]))
    });
    return doc.lastAutoTable.finalY;
  }

  function ensureAutoTable(doc) {
    if (typeof doc.autoTable === 'function') return;
    const plugin = window.autoTable;
    if (typeof plugin !== 'function') throw new Error('No se cargó el componente de tablas PDF.');
    doc.autoTable = options => plugin(doc, options);
  }

  /**
   * options: { title, filename, info: [{ headers, values, widths? }],
   *            tables: [{ title?, columns, rows, columnStyles? }], footnote? }
   */
  async function buildPdf({ title, filename, info = [], tables = [], footnote = DEFAULT_FOOTNOTE }) {
    if (!window.jspdf?.jsPDF) throw new Error('No se pudo cargar el generador de PDF.');
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true });
    ensureAutoTable(doc);
    let logo = null;
    try { logo = await loadLogo(); } catch (error) { console.warn(error.message); }

    const logoHeight = 17;
    if (logo) doc.addImage(logo.data, 'PNG', PAGE.margin, 8, logoHeight * logo.ratio, logoHeight, 'logo', 'FAST');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(0, 47, 108);
    doc.text(pdfText(title).toUpperCase(), PAGE.width - PAGE.margin, 15, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...TEXT);
    doc.text('MACK CONTROL AGRO · Mackserviseg SAS', PAGE.width - PAGE.margin, 20.5, { align: 'right' });

    let y = 30;
    info.forEach(block => {
      y = drawBlock(doc, y, block.headers, block.values, block.widths || block.headers.map(() => 1));
    });

    tables.forEach(table => {
      if (table.title) {
        if (y > PAGE.height - 40) { doc.addPage(); y = 18; }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(0, 47, 108);
        doc.text(pdfText(table.title).toUpperCase(), PAGE.margin, y + 6);
        y += 7.5;
      } else {
        y += 2;
      }
      doc.autoTable({
        startY: y,
        margin: { left: PAGE.margin, right: PAGE.margin, top: 16, bottom: 16 },
        theme: 'plain',
        head: [table.columns.map(column => pdfText(column).toUpperCase())],
        body: table.rows.length
          ? table.rows.map(row => row.map(pdfText))
          : [[{ content: 'Sin registros para este periodo.', colSpan: table.columns.length, styles: { halign: 'center' } }]],
        styles: { font: 'helvetica', fontSize: 7.6, textColor: TEXT, cellPadding: { top: 2.6, bottom: 2.6, left: 2.2, right: 2.2 }, overflow: 'linebreak', valign: 'middle' },
        headStyles: { fillColor: BAND, textColor: INK, fontStyle: 'bold', fontSize: 7.4, cellPadding: { top: 2, bottom: 2, left: 2.2, right: 2.2 } },
        alternateRowStyles: { fillColor: STRIPE },
        columnStyles: table.columnStyles || {},
        showHead: 'everyPage',
        rowPageBreak: 'avoid'
      });
      y = doc.lastAutoTable.finalY;
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(34, 34, 34);
    const note = doc.splitTextToSize(pdfText(footnote), PAGE.width - PAGE.margin * 2);
    if (y + 8 + note.length * 3.6 > PAGE.height - 14) { doc.addPage(); y = 16; }
    doc.text(note, PAGE.margin, y + 8);

    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page += 1) {
      doc.setPage(page);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(110, 110, 110);
      if (page > 1) doc.text(pdfText(title), PAGE.margin, 10);
      doc.text(`Página ${page} de ${pages}`, PAGE.width - PAGE.margin, PAGE.height - 6, { align: 'right' });
    }
    doc.save(filename);
    return doc;
  }

  function loadExcelJs() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    excelPromise ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'vendor/exceljs.min.js';
      script.onload = () => window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error('No se pudo iniciar el módulo de Excel.'));
      script.onerror = () => {
        excelPromise = null;
        script.remove();
        reject(new Error('No se pudo cargar el módulo de Excel. Revisa tu conexión.'));
      };
      document.head.appendChild(script);
    });
    return excelPromise;
  }

  const sheetName = name => String(name).replace(/[\\/?*:[\]]/g, '-').slice(0, 31) || 'Hoja';

  function addSheet(workbook, { name, columns, rows, frozenColumns = 0 }) {
    const sheet = workbook.addWorksheet(sheetName(name), {
      views: [{ state: 'frozen', ySplit: 1, xSplit: frozenColumns }]
    });
    sheet.columns = columns.map(column => ({ header: column.header, width: column.width || 16 }));
    rows.forEach(row => sheet.addRow(row));
    const header = sheet.getRow(1);
    header.height = 20;
    header.eachCell({ includeEmpty: true }, cell => {
      cell.font = { name: 'Arial', size: 11, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
    for (let index = 2; index <= sheet.rowCount; index += 1) {
      sheet.getRow(index).eachCell({ includeEmpty: true }, (cell, column) => {
        const format = columns[column - 1]?.numFmt;
        cell.font = { name: 'Arial', size: 10 };
        cell.alignment = { vertical: 'middle', wrapText: Boolean(columns[column - 1]?.wrap) };
        if (format) cell.numFmt = format;
      });
    }
    return sheet;
  }

  /** options: { filename, sheets: [{ name, columns: [{ header, width, numFmt?, wrap? }], rows, frozenColumns? }], decorate? } */
  async function buildExcel({ filename, sheets, decorate }) {
    const ExcelJS = await loadExcelJs();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'MACK CONTROL AGRO';
    workbook.created = new Date();
    sheets.forEach(sheet => addSheet(workbook, sheet));
    if (decorate) decorate(workbook);
    const buffer = await workbook.xlsx.writeBuffer();
    saveBlob(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
  }

  window.MackReports = { pdf: buildPdf, excel: buildExcel, loadExcelJs, loadLogo };
})();
