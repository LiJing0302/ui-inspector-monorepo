(() => {
  'use strict';
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  function shiftReference(reference) {
    return reference.replace(/(\$?)([A-Z]+)(\$?\d+)/g, (_, fixed, column, row) => {
      let number = 0;
      for (const char of column) number = number * 26 + char.charCodeAt(0) - 64;
      number++;
      let shifted = '';
      while (number) { number--; shifted = String.fromCharCode(65 + number % 26) + shifted; number = Math.floor(number / 26); }
      return fixed + shifted + row;
    });
  }

  async function createWorkbook(template, entries) {
    if (entries.length > 1048574) throw new Error('导出数据超过 Excel 行数上限');
    const zip = await JSZip.loadAsync(template);
    const file = zip.file('xl/worksheets/sheet1.xml');
    if (!file) throw new Error('导出模板缺少线索导入工作表');
    const xml = new DOMParser().parseFromString(await file.async('string'), 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('导出模板格式错误');
    const sheetData = xml.getElementsByTagNameNS(NS, 'sheetData')[0];
    if (!sheetData) throw new Error('导出模板缺少表格数据');
    const rows = [...sheetData.getElementsByTagNameNS(NS, 'row')];
    const example = rows.find(row => row.getAttribute('r') === '3');
    if (!example) throw new Error('导出模板缺少数据行格式');
    const styles = {};
    for (const row of rows) {
      if (Number(row.getAttribute('r')) < 2) continue;
      for (const cell of row.getElementsByTagNameNS(NS, 'c')) cell.setAttribute('r', shiftReference(cell.getAttribute('r')));
    }
    for (const cell of example.getElementsByTagNameNS(NS, 'c')) {
      const column = cell.getAttribute('r').replace(/\d+$/, '');
      if (cell.hasAttribute('s')) styles[column] = cell.getAttribute('s');
    }
    const header = rows.find(row => row.getAttribute('r') === '2');
    if (!header) throw new Error('导出模板缺少表头');
    const label = xml.createElementNS(NS, 'c');
    label.setAttribute('r', 'A2'); label.setAttribute('t', 'inlineStr');
    const firstHeader = [...header.getElementsByTagNameNS(NS, 'c')].find(cell => cell.getAttribute('r') === 'B2');
    if (firstHeader?.hasAttribute('s')) label.setAttribute('s', firstHeader.getAttribute('s'));
    const inline = xml.createElementNS(NS, 'is');
    const title = xml.createElementNS(NS, 't'); title.textContent = 'mtShopId';
    inline.appendChild(title); label.appendChild(inline); header.insertBefore(label, header.firstChild);
    for (const validation of xml.getElementsByTagNameNS(NS, 'dataValidation')) {
      const range = validation.getAttribute('sqref');
      if (range) validation.setAttribute('sqref', shiftReference(range));
    }
    for (const merge of xml.getElementsByTagNameNS(NS, 'mergeCell')) {
      if (merge.getAttribute('ref') === 'A1:L1') merge.setAttribute('ref', 'A1:M1');
    }
    const cols = xml.getElementsByTagNameNS(NS, 'cols')[0];
    if (cols) {
      for (const col of cols.getElementsByTagNameNS(NS, 'col')) {
        const min = Number(col.getAttribute('min')), max = Number(col.getAttribute('max'));
        col.setAttribute('min', String(Math.min(min + 1, 16384)));
        col.setAttribute('max', String(Math.min(max + 1, 16384)));
      }
      const first = xml.createElementNS(NS, 'col');
      first.setAttribute('min', '1'); first.setAttribute('max', '1'); first.setAttribute('width', '38'); first.setAttribute('customWidth', '1');
      cols.insertBefore(first, cols.firstChild);
    }
    for (const row of rows) if (Number(row.getAttribute('r')) >= 3) row.remove();

    entries.forEach((entry, index) => {
      const number = index + 3;
      const row = xml.createElementNS(NS, 'row');
      row.setAttribute('r', String(number));
      for (const [column, value] of [['A', entry.mtShopId], ['B', 0], ['C', '其他'], ['D', '购券用户'], ['E', entry.phone]]) {
        const cell = xml.createElementNS(NS, 'c');
        cell.setAttribute('r', `${column}${number}`);
        if (styles[column] !== undefined) cell.setAttribute('s', styles[column]);
        if (typeof value === 'number') {
          const v = xml.createElementNS(NS, 'v'); v.textContent = String(value); cell.appendChild(v);
        } else {
          cell.setAttribute('t', 'inlineStr');
          const inline = xml.createElementNS(NS, 'is');
          const text = xml.createElementNS(NS, 't'); text.textContent = value;
          inline.appendChild(text); cell.appendChild(inline);
        }
        row.appendChild(cell);
      }
      sheetData.appendChild(row);
    });
    const dimension = xml.getElementsByTagNameNS(NS, 'dimension')[0];
    if (dimension) dimension.setAttribute('ref', `A1:M${Math.max(2, entries.length + 2)}`);
    zip.file('xl/worksheets/sheet1.xml', new XMLSerializer().serializeToString(xml));
    return zip.generateAsync({ type: 'blob', mimeType: XLSX_MIME, compression: 'DEFLATE' });
  }

  globalThis.DATA_PROCESSING_XLSX = { createWorkbook };
})();
