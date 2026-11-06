/*
 * xlsx-lite — minimalny zapis i odczyt plików .xlsx bez zewnętrznych bibliotek.
 *  - zapis: ZIP (metoda STORE) + SpreadsheetML z formułami, stylami, szerokością kolumn
 *  - odczyt: ZIP (STORE / DEFLATE przez DecompressionStream), shared strings, inline strings
 */
(function (global) {
  'use strict';

  // ---------- CRC32 ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // ---------- ZIP writer (STORE) ----------
  function zipStore(files) {
    const enc = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

    for (const f of files) {
      const name = enc.encode(f.name);
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true); // UTF-8
      lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);
      chunks.push(new Uint8Array(lh.buffer), name, data);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((s, a) => s + a.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
  }

  // ---------- ZIP reader ----------
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Ta przeglądarka nie obsługuje dekompresji (DecompressionStream). Użyj aktualnej wersji Chrome, Firefox, Edge lub Safari.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function unzip(buffer) {
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('To nie jest prawidłowy plik .xlsx (brak struktury ZIP).');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    const out = {};
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Uszkodzony plik ZIP.');
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true);
      const elen = dv.getUint16(p + 30, true);
      const clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + elen + clen;
      const lnlen = dv.getUint16(lho + 26, true);
      const lelen = dv.getUint16(lho + 28, true);
      const start = lho + 30 + lnlen + lelen;
      const raw = u8.subarray(start, start + csize);
      out[name] = { method, raw };
    }
    return {
      has: (n) => n in out,
      async text(n) {
        const e = out[n];
        if (!e) return null;
        const data = e.method === 0 ? e.raw : e.method === 8 ? await inflateRaw(e.raw) : null;
        if (!data) throw new Error('Nieobsługiwana metoda kompresji w pliku: ' + e.method);
        return dec.decode(data);
      },
    };
  }

  // ---------- helpers ----------
  const esc = (s) => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // usuń znaki niedozwolone w XML 1.0
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

  function colName(i) { // 0 -> A
    let s = '';
    i++;
    while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }
  function colIndex(letters) {
    let n = 0;
    for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }
  function dateToSerial(d) {
    // Excel (system 1900): 1899-12-30 = 0. Używamy daty lokalnej bez czasu.
    const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    return utc / 86400000 + 25569;
  }
  function serialToISO(n) {
    const ms = Math.round((n - 25569) * 86400000);
    const d = new Date(ms);
    return d.toISOString().slice(0, 10);
  }

  // ---------- styles ----------
  // indeksy cellXfs
  const STYLE = { default: 0, header: 1, money: 2, date: 3, bold: 4, moneyBold: 5, title: 6, int: 7, pct: 8, muted: 9, input: 10, moneyInput: 11 };
  const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3">
<numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;zł&quot;"/>
<numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/>
<numFmt numFmtId="166" formatCode="0.0"/>
</numFmts>
<fonts count="4">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="14"/><color rgb="FF7A3B4E"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="4">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF7A3B4E"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF6E5"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/>
<xf numFmtId="164" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  function cellXml(ref, cell) {
    if (cell === null || cell === undefined || cell === '') return '';
    if (typeof cell !== 'object' || cell instanceof Date) cell = { v: cell };
    const s = cell.s != null ? (typeof cell.s === 'string' ? STYLE[cell.s] : cell.s) : null;
    let v = cell.v;
    const sAttr = s ? ` s="${s}"` : '';
    if (cell.f) {
      const f = `<f>${esc(String(cell.f).replace(/^=/, ''))}</f>`;
      if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${sAttr}>${f}<v>${v}</v></c>`;
      if (typeof v === 'string') return `<c r="${ref}"${sAttr} t="str">${f}<v>${esc(v)}</v></c>`;
      return `<c r="${ref}"${sAttr}>${f}</c>`;
    }
    if (v instanceof Date) v = dateToSerial(v);
    if (typeof v === 'boolean') return `<c r="${ref}"${sAttr} t="b"><v>${v ? 1 : 0}</v></c>`;
    if (typeof v === 'number') return isFinite(v) ? `<c r="${ref}"${sAttr}><v>${v}</v></c>` : '';
    if (v == null || v === '') return s ? `<c r="${ref}"${sAttr}/>` : '';
    return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }

  function sheetXml(sheet) {
    const rows = sheet.rows || [];
    let maxCol = 0;
    rows.forEach((r) => { if (r && r.length > maxCol) maxCol = r.length; });
    const dim = rows.length && maxCol ? `A1:${colName(maxCol - 1)}${rows.length}` : 'A1';
    let pane = '';
    if (sheet.freezeRows) {
      const tl = `A${sheet.freezeRows + 1}`;
      pane = `<pane ySplit="${sheet.freezeRows}" topLeftCell="${tl}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="${tl}" sqref="${tl}"/>`;
    }
    const cols = (sheet.cols || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    const body = rows.map((r, ri) => {
      if (!r) return '';
      const cells = r.map((c, ci) => cellXml(colName(ci) + (ri + 1), c)).join('');
      return cells ? `<row r="${ri + 1}">${cells}</row>` : '';
    }).join('');
    const af = sheet.autoFilter ? `<autoFilter ref="${sheet.autoFilter}"/>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="${dim}"/>
<sheetViews><sheetView workbookViewId="0"${sheet.tabSelected ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
${cols ? `<cols>${cols}</cols>` : ''}
<sheetData>${body}</sheetData>${af}
<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;
  }

  /**
   * sheets: [{ name, rows: [[cell]], cols: [width], freezeRows, hidden, autoFilter }]
   * cell: wartość | { v, f, s }
   */
  function write(sheets, props = {}) {
    const files = [];
    const n = sheets.length;
    files.push({ name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>` });
    files.push({ name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>` });
    const iso = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    files.push({ name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${esc(props.title || 'Budżet wesela')}</dc:title>
<dc:creator>Budżet wesela</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified>
</cp:coreProperties>` });
    files.push({ name: 'docProps/app.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Budzet wesela</Application></Properties>` });
    files.push({ name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>
<calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>` });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>` });
    files.push({ name: 'xl/styles.xml', data: STYLES_XML });
    sheets.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml({ ...s, tabSelected: i === 0 }) }));
    return zipStore(files);
  }

  // ---------- reader ----------
  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Nie udało się odczytać XML w pliku.');
    return doc;
  }
  const byTag = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
  const textOf = (node) => byTag(node, 't').map((t) => t.textContent).join('');

  function resolvePath(target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = ('xl/' + target).split('/');
    const out = [];
    for (const p of parts) { if (p === '..') out.pop(); else if (p !== '.') out.push(p); }
    return out.join('/');
  }

  /** Zwraca { sheetNames: [], sheets: { nazwa: [[wartość]] } } */
  async function read(arrayBuffer) {
    const zip = await unzip(arrayBuffer);
    const wbText = await zip.text('xl/workbook.xml');
    if (!wbText) throw new Error('Plik nie zawiera skoroszytu Excel (xl/workbook.xml).');
    const wb = parseXml(wbText);
    const relsText = await zip.text('xl/_rels/workbook.xml.rels');
    const rels = {};
    if (relsText) byTag(parseXml(relsText), 'Relationship').forEach((r) => { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });

    let shared = [];
    const ssPath = Object.values(rels).find((t) => /sharedStrings\.xml$/i.test(t));
    const ssText = await zip.text(ssPath ? resolvePath(ssPath) : 'xl/sharedStrings.xml');
    if (ssText) shared = byTag(parseXml(ssText), 'si').map((si) => {
      // pomijamy fonetykę (rPh)
      return Array.from(si.childNodes).filter((n) => n.localName === 't' || n.localName === 'r')
        .map((n) => (n.localName === 't' ? n.textContent : textOf(n))).join('');
    });

    const result = { sheetNames: [], sheets: {} };
    for (const sh of byTag(wb, 'sheet')) {
      const name = sh.getAttribute('name');
      const rid = sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || sh.getAttribute('r:id');
      const target = rels[rid];
      if (!target) continue;
      const xml = await zip.text(resolvePath(target));
      if (!xml) continue;
      const doc = parseXml(xml);
      const grid = [];
      let rowAuto = 0;
      for (const row of byTag(doc, 'row')) {
        const rAttr = row.getAttribute('r');
        const ri = rAttr ? parseInt(rAttr, 10) - 1 : rowAuto;
        rowAuto = ri + 1;
        const arr = grid[ri] || (grid[ri] = []);
        let colAuto = 0;
        for (const c of Array.from(row.childNodes).filter((n) => n.localName === 'c')) {
          const ref = c.getAttribute('r');
          const ci = ref ? colIndex(ref.replace(/\d+/g, '')) : colAuto;
          colAuto = ci + 1;
          const t = c.getAttribute('t');
          const vNode = Array.from(c.childNodes).find((n) => n.localName === 'v');
          const raw = vNode ? vNode.textContent : null;
          let val = null;
          if (t === 's') val = raw != null ? shared[parseInt(raw, 10)] ?? '' : '';
          else if (t === 'inlineStr') { const is = Array.from(c.childNodes).find((n) => n.localName === 'is'); val = is ? textOf(is) : ''; }
          else if (t === 'str') val = raw ?? '';
          else if (t === 'b') val = raw === '1';
          else if (t === 'e') val = null;
          else if (t === 'd') val = raw; // ISO data
          else val = raw != null && raw !== '' ? Number(raw) : null;
          arr[ci] = val;
        }
      }
      for (let i = 0; i < grid.length; i++) if (!grid[i]) grid[i] = [];
      result.sheetNames.push(name);
      result.sheets[name] = grid;
    }
    return result;
  }

  global.XLSXLite = { write, read, colName, colIndex, dateToSerial, serialToISO, STYLE };
})(typeof window !== 'undefined' ? window : globalThis);
