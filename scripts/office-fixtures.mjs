import JSZip from 'jszip';

export async function makeWordFixture({ font = 'Nirmala UI', extraRows = 0 } = {}) {
  const zip = new JSZip();
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`);
  zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/>
  </Relationships>`);
  const line = text => `<w:p><w:pPr><w:spacing w:after="100"/></w:pPr>
    <w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>
    <w:sz w:val="30"/><w:szCs w:val="30"/><w:lang w:val="en-US" w:bidi="bn-BD"/></w:rPr>
    <w:t>${text}</w:t></w:r></w:p>`;
  const row = cells => `<w:tr>${cells.map(text => `<w:tc><w:tcPr><w:tcW w:w="3300" w:type="dxa"/></w:tcPr>${line(text)}</w:tc>`).join('')}</w:tr>`;
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map(side => `<w:${side} w:val="single" w:sz="8" w:color="334455"/>`).join('');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
      ${line('বাংলা পরীক্ষার প্রতিবেদন')}
      ${line('Monthly office report')}
      ${line('This is a book. The school is open.')}
      <w:tbl><w:tblPr><w:tblW w:w="6600" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders>
      <w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr>
      <w:tblGrid><w:gridCol w:w="3300"/><w:gridCol w:w="3300"/></w:tblGrid>
      ${row(['পণ্যের নাম', 'Quantity'])}
      ${row(['কলম', '24'])}
      ${row(['খাতা', '12'])}
      ${Array.from({ length: extraRows }, (_, index) => row(['অতিরিক্ত নথি', String(index + 1)])).join('')}
      </w:tbl>
      ${line('Total items: 36')}
      <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1250" w:right="1250" w:bottom="1250" w:left="1250"/></w:sectPr>
      </w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}
