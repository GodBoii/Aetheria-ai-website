import { useEffect, useState } from 'react';
import type { ApiRequest } from '../account-api';
import { isRecord } from '../onboarding/model';
import { previewUrl, type ToolPreview } from './tool-preview';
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
  return <a href={source} target="_blank" rel="noopener noreferrer">
    <img src={source} alt={preview.title} loading="lazy" referrerPolicy="no-referrer" onError={() => {
      if (needsRefresh || !preview.artifactId) setFailed(true);
      else { setSource(''); setNeedsRefresh(true); }
    }} />
  </a>;
}

export function ToolResultPreview({ preview, request }: { preview: ToolPreview; request: ApiRequest }) {
  const [showAll, setShowAll] = useState(false);
  if (preview.kind === 'sheets') return <>{preview.previews.map((item, index) =>
    <div key={index}><ToolResultPreview preview={item} request={request} /></div>)}</>;
  if (preview.kind === 'results') return <ul className="activity-results">
    {preview.rows.map((row, index) => <li key={index}>
      {row.thumbnail && <img src={row.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" />}
      <span>{row.href ? <a href={row.href} target="_blank" rel="noopener noreferrer">{row.title}</a> : row.title}
        {row.detail && <small>{row.detail}</small>}</span>
    </li>)}
  </ul>;
  if (preview.kind === 'presentation') return <PresentationCard presentation={preview.deck} />;
  if (preview.kind === 'image') return <ImagePreview preview={preview} request={request} />;
  if (preview.kind === 'search') {
    return <>
      <ul className="reasoning-preview-links">
        {(showAll ? preview.links : preview.links.slice(0, 5)).map(url =>
          <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{url}</a></li>)}
      </ul>
      {preview.links.length > 5 && <button type="button" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
        {showAll ? 'Show fewer links' : `Show all ${preview.links.length} links`}
      </button>}
    </>;
  }
  return <>
    {preview.title && <strong>{preview.title}</strong>}
    {preview.summary && <div>{preview.summary}</div>}
    {preview.lines.length > 0 && <div className="reasoning-text">{preview.lines.join('\n')}</div>}
    {preview.table && <div className="reasoning-preview-table"><table>
      {preview.table.columns.length > 0 && <thead><tr>{preview.table.columns.map((column, index) =>
        <th key={index} scope="col">{column}</th>)}</tr></thead>}
      <tbody>{preview.table.rows.map((row, index) => <tr key={index}>{row.map((cell, position) =>
        <td key={position}>{cell}</td>)}</tr>)}</tbody>
    </table></div>}
    {preview.link && <a href={preview.link.url} target="_blank" rel="noopener noreferrer">{preview.link.label}</a>}
  </>;
}
