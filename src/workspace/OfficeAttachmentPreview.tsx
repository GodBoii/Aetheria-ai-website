import { useEffect, useState } from 'react';
import { unzipSync } from 'fflate';
import { PreviewTable } from './StructuredPreview';

type OfficeKind = 'docx' | 'xlsx' | 'pptx';
type Archive = Record<string, Uint8Array>;
type Section =
  | { kind: 'text'; title: string; paragraphs: string[] }
  | { kind: 'sheet'; title: string; rows: string[][] };

const maxFileSize = 20 * 1024 * 1024;
const maxXmlSize = 8 * 1024 * 1024;
const maxSections = 20;
const maxParagraphs = 200;
const maxRows = 100;
const maxColumns = 30;
const namespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const partPatterns: Record<OfficeKind, RegExp> = {
  docx: /^word\/document\.xml$/,
  xlsx: /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[\w.-]+\.xml)$/,
  pptx: /^ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|slides\/[\w.-]+\.xml)$/,
};

function xml(archive: Archive, path: string): Document {
  const part = archive[path];
  if (!part) throw new Error('A document part is missing.');
  const text = new TextDecoder().decode(part);
  if (/<!DOCTYPE/i.test(text)) throw new Error('Unexpected XML document type.');
  const value = new DOMParser().parseFromString(text, 'application/xml');
  if (value.querySelector('parsererror')) throw new Error('A document part is invalid.');
  return value;
}

function elements(node: Document | Element, name: string, limit?: number) {
  const matches = node.getElementsByTagNameNS('*', name);
  return Array.from({ length: Math.min(matches.length, limit ?? matches.length) }, (_, index) => matches[index]);
}

function textRuns(node: Element) {
  return elements(node, 't').filter(element => element.parentElement?.localName !== 'rPh').map(element => element.textContent ?? '').join('');
}

function paragraphs(node: Document) {
  return elements(node, 'p', maxParagraphs).map(paragraph =>
    elements(paragraph, '*').map(part => {
      let parent = part.parentElement;
      while (parent && parent.localName !== 'p') parent = parent.parentElement;
      if (parent !== paragraph) return '';
      if (part.localName === 't') return part.textContent;
      if (part.localName === 'br' || part.localName === 'cr') return '\n';
      if (part.localName === 'tab' && part.parentElement?.localName === 'r') return '\t';
      return '';
    }).join('')
  ).filter(text => text.trim());
}

function orderedParts(archive: Archive, manifestPath: string, relationshipPath: string, element: string, partPattern: RegExp) {
  const manifest = xml(archive, manifestPath);
  const relationships = xml(archive, relationshipPath);
  const origin = 'https://office.invalid';
  const targets = new Map<string, string>();
  for (const relation of elements(relationships, 'Relationship')) {
    const id = relation.getAttribute('Id');
    const target = relation.getAttribute('Target');
    if (!id || !target || relation.getAttribute('TargetMode') === 'External') continue;
    const resolved = new URL(target, `${origin}/${manifestPath}`);
    const path = resolved.pathname.slice(1);
    if (resolved.origin === origin && partPattern.test(path) && archive[path]) targets.set(id, path);
  }
  return elements(manifest, element, maxSections).flatMap(entry => {
    const id = entry.getAttributeNS(namespace, 'id') ?? entry.getAttribute('r:id');
    const path = id ? targets.get(id) : undefined;
    return path ? [{ path, name: entry.getAttribute('name') }] : [];
  });
}

function workbookFormatter(archive: Archive) {
  const styles = archive['xl/styles.xml'] && xml(archive, 'xl/styles.xml');
  const formats = new Map<number, string>();
  const cells = styles && elements(styles, 'cellXfs', 1)[0];
  const ids = cells ? elements(cells, 'xf').map(item => Number(item.getAttribute('numFmtId'))) : [];
  if (styles) for (const format of elements(styles, 'numFmt')) {
    formats.set(Number(format.getAttribute('numFmtId')), format.getAttribute('formatCode') ?? '');
  }
  const epoch = elements(xml(archive, 'xl/workbook.xml'), 'workbookPr', 1)[0]?.getAttribute('date1904');
  const mac = epoch === '1' || epoch === 'true';
  return (value: string, style: number) => {
    const serial = Number(value);
    if (!value || !Number.isFinite(serial) || serial < 0 || serial > 2958465) return value;
    const id = ids[style];
    const pattern = formats.get(id)?.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '') ?? '';
    const date = (id >= 14 && id <= 17) || id === 22 || /[yd]/i.test(pattern);
    const time = (id >= 18 && id <= 22) || id === 45 || id === 47 || /[hs]/i.test(pattern);
    if (!date && !time) return value;
    const origin = mac ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 60 ? 31 : 30);
    return new Date(origin + Math.round(serial * 86400) * 1000).toLocaleString('en-US', {
      timeZone: 'UTC', dateStyle: date ? 'medium' : undefined,
      timeStyle: time ? ([19, 21, 45, 47].includes(id) || /s/i.test(pattern) ? 'medium' : 'short') : undefined,
    });
  };
}

function sheetRows(sheet: Document, sharedStrings: string[], format: ReturnType<typeof workbookFormatter>) {
  const rows: string[][] = [];
  for (const row of elements(sheet, 'row', maxRows)) {
    const index = Number(row.getAttribute('r')) || rows.length + 1;
    if (index > maxRows) break;
    while (rows.length < index - 1) rows.push([]);
    const values: string[] = [];
    for (const cell of elements(row, 'c', maxColumns)) {
      const letters = /^[A-Z]{1,3}/.exec(cell.getAttribute('r') ?? '')?.[0];
      const column = letters ? [...letters].reduce((index, char) => index * 26 + char.charCodeAt(0) - 64, 0) - 1 : values.length;
      if (column >= maxColumns) continue;
      const value = elements(cell, 'v', 1)[0]?.textContent ?? '';
      const type = cell.getAttribute('t');
      const formula = elements(cell, 'f', 1)[0];
      if (!value && formula) values[column] = formula.textContent ? '=' + formula.textContent : 'Not calculated';
      else if (type === 'inlineStr') values[column] = textRuns(cell);
      else if (type === 's') values[column] = /^\d+$/.test(value) ? sharedStrings[Number(value)] ?? '' : '';
      else if (type === 'b') values[column] = value === '1' ? 'TRUE' : 'FALSE';
      else values[column] = !type || type === 'n' ? format(value, Number(cell.getAttribute('s'))) : value;
    }
    rows.push(values);
  }
  return rows;
}

async function readOffice(file: File, kind: OfficeKind): Promise<Section[]> {
  if (file.size > maxFileSize) throw new Error('This file exceeds the 20 MB document preview limit.');
  let size = 0;
  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter(part) {
      if (!partPatterns[kind].test(part.name)) return false;
      size += part.originalSize;
      if (size > maxXmlSize) throw new Error('This document is too large to preview.');
      return true;
    },
  });
  if (kind === 'docx') {
    return [{ kind: 'text', title: 'Document text', paragraphs: paragraphs(xml(archive, 'word/document.xml')) }];
  }
  if (kind === 'pptx') {
    const slides = orderedParts(archive, 'ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', 'sldId', /^ppt\/slides\/[\w.-]+\.xml$/);
    return slides.map(({ path }, index) => ({ kind: 'text', title: `Slide ${index + 1}`, paragraphs: paragraphs(xml(archive, path)) }));
  }
  const shared = archive['xl/sharedStrings.xml']
    ? elements(xml(archive, 'xl/sharedStrings.xml'), 'si').map(textRuns) : [];
  const format = workbookFormatter(archive);
  const sheets = orderedParts(archive, 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'sheet', /^xl\/worksheets\/[\w.-]+\.xml$/);
  return sheets.map(({ path, name }, index) => ({ kind: 'sheet', title: name || `Sheet ${index + 1}`, rows: sheetRows(xml(archive, path), shared, format) }));
}

export default function OfficeAttachmentPreview({ file, kind }: { file: File; kind: OfficeKind }) {
  const [result, setResult] = useState<{ sections: Section[] } | { error: string }>();
  useEffect(() => {
    let current = true;
    void readOffice(file, kind).then(
      sections => { if (current) setResult({ sections }); },
      () => { if (current) setResult({ error: 'This document could not be previewed. You can download it below.' }); },
    );
    return () => { current = false; };
  }, [file, kind]);

  if (!result) return <p role="status">Opening document…</p>;
  if ('error' in result) return <p role="alert">{result.error}</p>;
  if (!result.sections.length) return <p>No document content to preview.</p>;
  return <div className="output-document">
    <p>{kind === 'xlsx' ? 'Cell values · up to 20 sheets, 100 rows and 30 columns per sheet'
      : kind === 'pptx' ? 'Slide text · up to 20 slides' : 'Document text · up to 200 paragraphs'}</p>
    {result.sections.map((section, index) => <section key={index} className="output-office">
      <h3>{section.title}</h3>
      {section.kind === 'sheet' ? <PreviewTable rows={section.rows} title={section.title} />
        : section.paragraphs.length ? section.paragraphs.map((paragraph, position) => <p key={position}>{paragraph}</p>)
        : <p>No text to preview.</p>}
    </section>)}
  </div>;
}
