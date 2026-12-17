import { fileName, openRenderedPdf, ToolError } from './files.js';

const type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function xml(text) {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
}

function paragraph(text, heading = false) {
  // PDF text extraction can insert a layout space between a Bangla consonant and its vowel sign.
  text = text.replace(/([\u0980-\u09FF])[ \t]+(?=[\u0981-\u0983\u09BC\u09BE-\u09C4\u09C7\u09C8\u09CB-\u09CD\u09D7])/g, '$1')
    .replace(/\u09CD[ \t]+(?=[\u0995-\u09B9\u09DC-\u09DF])/g, '\u09CD')
    .normalize('NFC');
  if (!text.trim()) return '';
  const font = /[\u0980-\u09FF]/.test(text) ? 'Nirmala UI' : 'Calibri';
  const runs = text.split('\n').map(line => `<w:t xml:space="preserve">${xml(line)}</w:t>`).join('<w:br/>');
  return `<w:p><w:pPr><w:spacing w:after="90"/></w:pPr><w:r><w:rPr>
    <w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>${heading ? '<w:b/><w:sz w:val="28"/><w:szCs w:val="28"/>' : ''}
    </w:rPr>${runs}</w:r></w:p>`;
}

function textFromItems(items) {
  return items.map(item => `${item.str}${item.hasEOL ? '\n' : ''}`).join('').trim();
}

function collectMarkedText(items) {
  const parts = new Map();
  const stack = [];
  const loose = [];
  for (const item of items) {
    if (item.type === 'beginMarkedContentProps' || item.type === 'beginMarkedContent') {
      stack.push(item.id ?? null);
    } else if (item.type === 'endMarkedContent') {
      stack.pop();
    } else if (typeof item.str === 'string') {
      const id = stack.findLast(Boolean);
      if (!id) loose.push(item);
      else {
        if (!parts.has(id)) parts.set(id, []);
        parts.get(id).push(item);
      }
    }
  }
  return { parts, loose };
}

function tableRows(node) {
  if (node.role === 'TR') return [node];
  return (node.children ?? []).flatMap(tableRows);
}

function taggedContent(tree, items) {
  if (!tree) return '';
  const { parts, loose } = collectMarkedText(items);
  const used = new Set();
  function content(node) {
    if (node.type === 'content') {
      if (used.has(node.id)) return '';
      used.add(node.id);
      return textFromItems(parts.get(node.id) ?? []);
    }
    return (node.children ?? []).map(content).filter(Boolean).join(' ');
  }

  function blocks(node) {
    if (node.role === 'Table') {
      const rows = tableRows(node).map(row => (row.children ?? [])
        .filter(cell => cell.role === 'TD' || cell.role === 'TH')
        .map(cell => ({ text: content(cell), span: Math.max(1, Math.min(20, cell.colSpan ?? 1)), header: cell.role === 'TH' }))
      ).filter(row => row.length);
      if (!rows.some(row => row.some(cell => cell.text))) return '';
      const columnCount = Math.max(...rows.map(row => row.reduce((total, cell) => total + cell.span, 0)));
      const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
        .map(side => `<w:${side} w:val="single" w:sz="4" w:color="9AA79D"/>`).join('');
      return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>
        <w:tblGrid>${'<w:gridCol/>'.repeat(columnCount)}</w:tblGrid>
        ${rows.map(row => `<w:tr>${row.map(({ text, span, header }) =>
          `<w:tc><w:tcPr>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}</w:tcPr>${paragraph(text, header) || '<w:p/>'}</w:tc>`
        ).join('')}</w:tr>`).join('')}</w:tbl>`;
    }
    if (node.type === 'content' || /^(?:H[1-6]?|P|Lbl|Caption|LBody)$/.test(node.role ?? '')) {
      return paragraph(content(node), /^H/.test(node.role ?? ''));
    }
    return (node.children ?? []).map(blocks).join('');
  }
  const structured = blocks(tree);
  if (!used.size || !structured) return '';
  const untagged = [...loose, ...[...parts.entries()].filter(([id]) => !used.has(id)).flatMap(([, data]) => data)];
  return structured + textFromItems(untagged).split('\n').map(line => paragraph(line)).join('');
}

export async function pdfToDocx(file, onProgress) {
  const { document: pdf, close } = await openRenderedPdf(file);
  const pages = [];
  let textPages = 0;
  try {
    for (let number = 1; number <= pdf.numPages; number++) {
      onProgress(number, pdf.numPages);
      const page = await pdf.getPage(number);
      const [{ items }, structure] = await Promise.all([
        page.getTextContent({ includeMarkedContent: true }),
        page.getStructTree()
      ]);
      const plainText = textFromItems(items.filter(item => typeof item.str === 'string'));
      if (!plainText) {
        pages.push('<w:p/>');
        continue;
      }
      textPages++;
      pages.push(taggedContent(structure, items) || plainText.split('\n').map(line => paragraph(line)).join(''));
    }
  } finally {
    await close();
  }
  if (!textPages) throw new ToolError('wordPdfNeedsOcr');

  const { default: JSZip } = await import('../vendor/jszip.mjs');
  const zip = new JSZip();
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  zip.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  </Types>`);
  zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/>
  </Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="${wordNamespace}"><w:body>
      ${pages.join('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')}
      <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1200" w:bottom="1200" w:left="1200"
        w:header="700" w:footer="700" w:gutter="0"/></w:sectPr>
    </w:body></w:document>`);
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  return { name: `${fileName(file)}.docx`, blob: new Blob([bytes], { type }) };
}
