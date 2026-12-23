import { useEffect, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';
import { previewUrl, type ToolPreview } from './tool-preview';
import { HomeIcon } from '../home/HomeIcon';
import { SourceLink } from './SourceLink';
import { PresentationCard } from './PresentationCard';

function ImagePreview({ preview, request }: { preview: Extract<ToolPreview, { kind: 'image' }>; request: ApiRequest }) {
  const [source, setSource] = useState(() => !preview.expiresAt || preview.expiresAt * 1000 > Date.now() ? preview.url : '');
  const [failed, setFailed] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(!source);
  useEffect(() => {
    if (!needsRefresh || !preview.artifactId) return;
    const controller = new AbortController();
    const { signal } = controller;
    void request(`/api/sandbox/artifacts/${encodeURIComponent(preview.artifactId)}`, { signal })
      .then(value => {
        if (signal.aborted) return;
        const artifact = isRecord(value) && isRecord(value.artifact) ? value.artifact : undefined;
        const url = previewUrl(artifact?.download_url ?? artifact?.signed_url, true);
        if (url) setSource(url);
        else setFailed(true);
      }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [needsRefresh, preview.artifactId, request]);

  if (failed || (!source && !preview.artifactId)) return <p role="status">Image preview unavailable.</p>;
  if (!source) return <p role="status">Loading image…</p>;
  return <a className="result-image" href={source} target="_blank" rel="noopener noreferrer">
    <img src={source} alt={preview.title} loading="lazy" referrerPolicy="no-referrer" onError={() => {
      if (needsRefresh || !preview.artifactId) setFailed(true);
      else { setSource(''); setNeedsRefresh(true); }
    }} />
  </a>;
}

export function ToolResultPreview({ preview, request }: { preview: ToolPreview; request: ApiRequest }) {
  const [showAll, setShowAll] = useState(false);
  if (preview.kind === 'sheets') return <div className="sheet-results">
    {preview.previews.map((item, index) => <section key={index}>
      <strong>{item.title}</strong>
      <ToolResultPreview preview={item} request={request} />
    </section>)}
  </div>;
  if (preview.kind === 'results') {
    const { group, rows } = preview;
    const icon = group === 'mail' ? 'send' : group === 'pulls' ? 'code'
      : group === 'projects' ? 'case' : group === 'deployments' ? 'rocket'
      : group === 'read-files' || group === 'vault' ? 'book' : group === 'written-files' ? 'pencil'
      : group === 'mail-actions' || group === 'changes' ? 'check' : 'list';
    return <ul className="activity-results">
      {rows.map((row, index) => <li key={index}>
        {row.href ? <SourceLink url={row.href} title={row.title} thumbnail={row.thumbnail} />
          : <div className="result-item">
            <span className="source-icon" aria-hidden="true"><HomeIcon name={icon} /></span>
            <div className="source-copy">{row.title}{row.detail && <small>{row.detail}</small>}</div>
          </div>}
      </li>)}
    </ul>;
  }
  if (preview.kind === 'presentation') return <PresentationCard presentation={preview.deck} />;
  if (preview.kind === 'image') return <ImagePreview preview={preview} request={request} />;
  if (preview.kind === 'search') {
    return <>
      <ul className="reasoning-preview-links">
        {(showAll ? preview.links : preview.links.slice(0, 5)).map(url =>
          <li key={url}><SourceLink url={url} /></li>)}
      </ul>
      {preview.links.length > 5 && <button className="source-more" type="button" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
        {showAll ? 'Show fewer links' : `Show all ${preview.links.length} links`}
      </button>}
    </>;
  }
  return <div className="result-summary">
    {preview.summary && <div>{preview.summary}</div>}
    {preview.lines.length > 0 && (preview.format === 'terminal'
      ? <pre className="terminal-result">{preview.lines.join('\n')}</pre>
      : preview.format === 'text' ? <div>{preview.lines.join('\n')}</div>
        : <ul className="result-lines">{preview.lines.map((line, index) => <li key={index}>{line}</li>)}</ul>)}
    {preview.tables?.map((table, position) => <div key={position} className="reasoning-preview-table" tabIndex={0} role="region" aria-label={preview.title + ' data'}><table>
      <caption>{table.range}{table.truncated && ' (partial preview)'}</caption>
      {table.columns.length > 0 && <thead><tr>{table.columns.map((column, index) =>
        <th key={index} scope="col">{column}</th>)}</tr></thead>}
      <tbody>{table.rows.map((row, index) => <tr key={index}>{row.map((cell, position) =>
        <td key={position}>{cell}</td>)}</tr>)}</tbody>
    </table>{!table.rows.length && !table.columns.length && 'No cells to preview.'}</div>)}
    {preview.link && <SourceLink url={preview.link.url} title={preview.link.label} />}
  </div>;
}
