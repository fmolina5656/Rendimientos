/* global ExcelJS, Chart, charts */
'use strict';

// Exportar la vista actual: Excel (KPIs, tablas y datos de los gráficos) o PDF (impresión del navegador).

function loadExcelJs() {
  if (window.ExcelJS) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/exceljs.min.js';
    s.onload = resolve;
    s.onerror = () => reject(new Error('No se pudo cargar el generador de Excel'));
    document.head.appendChild(s);
  });
}

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/[▲▼●✓!✕]/g, '').trim();

// Convierte un texto con formato es-AR ("1.234,5 h", "92%", "-40%") en número para Excel.
function toCell(text) {
  const t = clean(text);
  const m = t.match(/^([+-]?)\s*([\d.]+(?:,\d+)?)\s*(%|h|USD|COP|CLP|ARS|PEN|BRL|h\/sem|Tasks)?(?:\s.*)?$/);
  if (!m || /\d{4}-\d{2}-\d{2}/.test(t)) return { v: t || null };
  const n = Number(m[2].replace(/\./g, '').replace(',', '.')) * (m[1] === '-' ? -1 : 1);
  if (!Number.isFinite(n)) return { v: t };
  if (m[3] === '%') return { v: n / 100, fmt: '0%' };
  return { v: n, fmt: Number.isInteger(n) ? '#,##0' : '#,##0.00' };
}

const usedNames = new Set();
function sheetName(base) {
  let n = clean(base).replace(/[\\/?*[\]:]/g, ' ').slice(0, 28) || 'Hoja';
  let k = n;
  for (let i = 2; usedNames.has(k.toLowerCase()); i++) k = `${n.slice(0, 25)} ${i}`;
  usedNames.add(k.toLowerCase());
  return k;
}

function styleHeader(row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF257DE0' } }; });
}
function autoWidth(ws) {
  ws.columns.forEach((col) => {
    let w = 10;
    col.eachCell({ includeEmpty: false }, (c) => { w = Math.max(w, Math.min(60, String(c.value ?? '').length + 2)); });
    col.width = w;
  });
}

async function exportExcel() {
  await loadExcelJs();
  usedNames.clear();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Rendimientos';
  const title = clean(document.querySelector('#title')?.textContent);
  const subtitle = clean(document.querySelector('#subtitle')?.textContent);
  const controls = document.querySelector('.controls');
  const periodTxt = controls && !controls.hidden
    ? `${clean(document.querySelector('#period [aria-pressed="true"]')?.textContent)} · ${clean(document.querySelector('#billing')?.selectedOptions[0]?.textContent)}`
    : 'Toda la historia';

  const sum = wb.addWorksheet(sheetName('Resumen'));
  sum.addRow([title]).font = { bold: true, size: 14 };
  if (subtitle) sum.addRow([subtitle]);
  sum.addRow([`Período: ${periodTxt}`]);
  sum.addRow([`Generado: ${new Date().toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' })}`]);
  sum.addRow([]);
  const kpis = [...document.querySelectorAll('#view .kpi')];
  if (kpis.length) {
    styleHeader(sum.addRow(['Indicador', 'Valor', 'Detalle']));
    for (const k of kpis) {
      const val = toCell(k.querySelector('.value')?.textContent);
      const r = sum.addRow([clean(k.querySelector('.label')?.textContent), val.v, clean(k.querySelector('.hint')?.textContent)]);
      if (val.fmt) r.getCell(2).numFmt = val.fmt;
    }
  }
  autoWidth(sum);
  sum.getColumn(1).width = Math.max(sum.getColumn(1).width, 30);

  // Una hoja por tabla visible.
  for (const tbl of document.querySelectorAll('#view table')) {
    const card = tbl.closest('.card');
    const name = clean(card?.querySelector('.card-head h2')?.textContent) || 'Tabla';
    const ws = wb.addWorksheet(sheetName(name));
    const head = [...tbl.querySelectorAll('thead th')].map((th) => clean(th.textContent));
    styleHeader(ws.addRow(head));
    for (const tr of tbl.querySelectorAll('tbody tr')) {
      const cells = [...tr.children].map((td) => toCell(td.textContent));
      if (cells.length === 1 && head.length > 1) continue; // fila de "sin datos"
      const r = ws.addRow(cells.map((c) => c.v));
      cells.forEach((c, i) => { if (c.fmt) r.getCell(i + 1).numFmt = c.fmt; });
    }
    const foot = tbl.querySelector('tfoot tr');
    if (foot) {
      const cells = [...foot.children].map((td) => toCell(td.textContent));
      const r = ws.addRow(cells.map((c) => c.v));
      r.font = { bold: true };
      cells.forEach((c, i) => { if (c.fmt) r.getCell(i + 1).numFmt = c.fmt; });
    }
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    autoWidth(ws);
  }

  // Grillas de tarjetas (equipos, personas): cada tarjeta trae sus datos en data-row.
  for (const grid of document.querySelectorAll('#view .tiles')) {
    const rows = [...grid.querySelectorAll('[data-row]')].map((el) => JSON.parse(el.dataset.row));
    if (!rows.length) continue;
    const head = Object.keys(rows[0]);
    const ws = wb.addWorksheet(sheetName(head[0] === 'Equipo' ? 'Equipos' : 'Personas'));
    styleHeader(ws.addRow(head));
    const pctCols = new Set(['Facturable', 'Real vs. estimado']);
    for (const o of rows) {
      const r = ws.addRow(head.map((h) => o[h]));
      head.forEach((h, i) => { if (pctCols.has(h)) r.getCell(i + 1).numFmt = '0%'; });
    }
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    autoWidth(ws);
  }

  // Datos de los gráficos.
  for (const ch of charts) {
    const card = ch.canvas.closest('.card');
    const name = clean(card?.querySelector('.card-head h2')?.textContent) || 'Gráfico';
    const ws = wb.addWorksheet(sheetName(`Datos ${name}`));
    styleHeader(ws.addRow(['', ...ch.data.datasets.map((d) => d.label)]));
    ch.data.labels.forEach((l, i) => ws.addRow([l, ...ch.data.datasets.map((d) => d.data[i])]));
    autoWidth(ws);
  }

  const buf = await wb.xlsx.writeBuffer();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = `Rendimientos - ${title.replace(/[\\/:*?"<>|]/g, ' ')} - ${new Date().toISOString().slice(0, 10)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function exportPdf() {
  const controls = document.querySelector('.controls');
  const periodTxt = controls && !controls.hidden ? clean(document.querySelector('#period [aria-pressed="true"]')?.textContent) : 'toda la historia';
  document.querySelector('#print-meta').textContent = `Rendimientos · ${periodTxt} · generado el ${new Date().toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' })}`;
  // Los gráficos se redibujan al ancho de la hoja antes de imprimir.
  charts.forEach((c) => c.resize());
  window.print();
}

document.querySelector('#export-xlsx').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  try { await exportExcel(); } catch (err) { alert(err.message); } finally { b.disabled = false; }
});
document.querySelector('#export-pdf').addEventListener('click', exportPdf);
window.addEventListener('beforeprint', () => charts.forEach((c) => c.resize()));
window.addEventListener('afterprint', () => charts.forEach((c) => c.resize()));
