import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export type StructuredKind = 'markdown' | 'json' | 'csv' | 'tsv';
const maxRows = 100;
const maxColumns = 30;

function delimitedRows(source: string, delimiter: ',' | '\t') {
  // Match one cell plus its separator. Quoted cells may contain delimiters or newlines.
  const cell = new RegExp(`(?:"((?:[^"]|"")*)"|([^"${delimiter}\\r\\n]*))(${delimiter}|\\r\\n|[\\r\\n]|$)`, 'y');
  const rows: string[][] = [];
  const text = source.replace(/^\uFEFF/, '');
  let row: string[] = [];
  let truncated = false;
  let index = 0;
  while (index < text.length) {
    cell.lastIndex = index;
    const match = cell.exec(text);
    if (!match) throw new Error('A quoted field is malformed.');
    index = cell.lastIndex;
    if (row.length < maxColumns) row.push(match[1]?.replaceAll('""', '"') ?? match[2] ?? '');
    else truncated = true;
    if (match[3] !== delimiter) {
      rows.push(row);
      row = [];
      if (rows.length === maxRows && index < text.length) {
        truncated = true;
        break;
      }
    } else if (index === text.length) {
      if (row.length < maxColumns) row.push('');
      else truncated = true;
      rows.push(row);
    }
  }
  return { rows, truncated };
}

export function PreviewTable({ rows, title, header = false }: { rows: readonly string[][]; title: string; header?: boolean }) {
  const columnCount = rows.reduce((width, row) => Math.max(width, row.length), 0);
  if (!columnCount) return <p>No cells to preview.</p>;
  function cells(row: string[], heading = false) {
    return Array.from({ length: columnCount }, (_, index) => heading
      ? <th key={index} scope="col">{row[index]}</th>
      : <td key={index}>{row[index]}</td>);
  }
  return <div className="output-data-table" tabIndex={0} role="region" aria-label={title}>
    <table>
      {header && <thead><tr>{cells(rows[0], true)}</tr></thead>}
      <tbody>{rows.slice(header ? 1 : 0).map((row, index) => <tr key={index}>{cells(row)}</tr>)}</tbody>
    </table>
  </div>;
}

export function StructuredPreview({ kind, source, title, renderDiagram }: {
  kind: StructuredKind; source: string; title: string; renderDiagram?: (text: string) => React.ReactNode;
}) {
  if (kind === 'markdown') return <div className="output-document">
    <Markdown skipHtml remarkPlugins={[remarkGfm]} components={{
      pre: ({ children, node }) => {
        const code = node?.children[0];
        if (renderDiagram && code?.type === 'element' && code.tagName === 'code'
          && String(code.properties.className) === 'language-mermaid') {
          const text = code.children[0];
          if (text?.type === 'text') return renderDiagram(text.value);
        }
        return <pre>{children}</pre>;
      },
      a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
      img: ({ alt, src }) => {
        if (!src?.startsWith('https://')) return <span>{alt}</span>;
        return <img src={src} alt={alt ?? ''} loading="lazy" referrerPolicy="no-referrer" />;
      },
      table: ({ children }) => <div className="output-data-table" tabIndex={0} role="region" aria-label="Table"><table>{children}</table></div>,
    }}>{source}</Markdown>
  </div>;
  if (kind === 'json') {
    try {
      const raw = source.replace(/^\uFEFF/, '');
      // Preserve numeric tokens that cannot survive a JavaScript number round trip.
      const data: unknown = JSON.parse(raw);
      for (const token of raw.matchAll(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
        if (!token[0].startsWith('"') && String(Number(token[0])) !== token[0]) {
          return <pre tabIndex={0}>{raw}</pre>;
        }
      }
      return <pre tabIndex={0}>{JSON.stringify(data, null, 2)}</pre>;
    } catch {
      return <p role="status">This JSON could not be parsed. Open Code to view its source.</p>;
    }
  }
  try {
    const { rows, truncated } = delimitedRows(source, kind === 'csv' ? ',' : '\t');
    return <div className="output-document">
      <PreviewTable rows={rows} title={title} header />
      {truncated && <p>Showing up to {maxRows} rows and {maxColumns} columns.</p>}
    </div>;
  } catch {
    return <p role="status">This table could not be parsed. Open Code to view its source.</p>;
  }
}
