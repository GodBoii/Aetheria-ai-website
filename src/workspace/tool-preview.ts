import { isRecord } from '../onboarding/model';
import { parsePresentation, type Presentation } from './presentation';

export type ToolPreview =
  | { kind: 'presentation'; deck: Presentation }
  | { kind: 'search'; links: string[]; message?: string }
  | { kind: 'image'; title: string; url: string; artifactId: string; expiresAt?: number }
  | { kind: 'summary'; title: string; summary: string; lines: string[]; table?: { columns: string[]; rows: string[][] }; link?: { url: string; label: string } };

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function parseToolOutput(value: unknown): unknown {
  if (typeof value !== 'string' || !/^[\[{]/.test(value.trimStart())) return value;
  try { return JSON.parse(value); } catch { return value; }
}

export function previewUrl(value: unknown, httpsOnly = false): string {
  if (typeof value !== 'string') return '';
  const raw = value.trim();
  if (!raw || raw.length > 8192 || /[\x00-\x20\x7f\\]/.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && (httpsOnly || url.protocol !== 'http:')) return '';
    return url.username || url.password ? '' : url.href;
  } catch { return ''; }
}

const searchTools = new Set(['web_search', 'search_news', 'duckduckgo_search', 'duckduckgo_news']);

function searchPreview(items: unknown, state: string): ToolPreview {
  const links = Array.isArray(items) ? [...new Set(items.flatMap((item: unknown) => {
    if (!isRecord(item)) return [];
    const url = previewUrl(item.href || item.url);
    return url ? [url] : [];
  }))] : [];
  if (state === 'failed') return { kind: 'search', links: [], message: 'Search failed.' };
  if (links.length) return { kind: 'search', links };
  return { kind: 'search', links, message: state === 'empty' ? 'No results found.' : 'Search results unavailable.' };
}

function itemLabels(items: unknown, limit: number): string[] {
  return Array.isArray(items) ? items.slice(0, limit).map((item: unknown) => isRecord(item)
    ? [text(item.title || item.name || item.path || item.id), text(item.description)].filter(Boolean).join(' · ')
    : text(item)).filter(Boolean) : [];
}

function fields(inline: Record<string, unknown>, limit: number): string[] {
  return Object.entries(inline).flatMap(([key, value]) => {
    const label = text(value);
    return label ? [`${key.replaceAll('_', ' ')}: ${label}`] : [];
  }).slice(0, limit);
}

// Desktop previews are driven by explicit metadata. Legacy search is the sole raw-output fallback.
export function readToolPreview(name: string, output: unknown, directMetadata: unknown, failed: boolean): ToolPreview | undefined {
  const metadata = parseToolOutput((isRecord(output) ? output.metadata : undefined) ?? directMetadata);
  if (!isRecord(metadata)) {
    if (!searchTools.has(name) || (!Array.isArray(output) && typeof output !== 'string')) return;
    return searchPreview(output, failed ? 'failed' : Array.isArray(output) && !output.length ? 'empty' : '');
  }

  const inline = isRecord(metadata.inline) ? metadata.inline : {};
  const title = text(metadata.title);
  const summary = text(metadata.summary);
  const type = text(metadata.preview_type);
  switch (metadata.kind) {
    case 'web_search_tool_output':
      return searchPreview(inline.links, failed ? 'failed' : text(metadata.state));
    case 'generated_image_tool_output': {
      const url = previewUrl(metadata.media_url, true);
      const artifactId = text(metadata.artifact_id);
      if (!url && !artifactId) return;
      const expiresAt = Number(metadata.media_url_expires_at);
      return { kind: 'image', title: title || 'Generated image', url, artifactId, expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined };
    }
    case 'google_sheets_tool_output': {
      const url = previewUrl(metadata.spreadsheet_url);
      const link = url ? { url, label: 'Open in Google Sheets' } : undefined;
      if (type === 'sheet_table') {
        const columns = Array.isArray(inline.columns) ? inline.columns.slice(0, 40).map(text) : [];
        const rows = Array.isArray(inline.rows) ? inline.rows.slice(0, 8).map((row: unknown) =>
          Array.isArray(row) ? row.slice(0, 40).map(text) : [text(row)]) : [];
        return { kind: 'summary', title: title || 'Sheets update', summary, lines: [], link, table: { columns, rows } };
      }
      return { kind: 'summary', title: title || 'Sheets details', summary, link,
        lines: type === 'sheet_list' ? itemLabels(inline.items, 10) : fields(inline, 10) };
    }
    case 'presentation_tool_output': {
      const deck = parsePresentation(metadata);
      if (deck && type !== 'presentation_templates') return { kind: 'presentation', deck };
      const url = previewUrl(metadata.download_url);
      return { kind: 'summary', title: title || 'Presentation', summary,
        lines: type === 'presentation_templates' ? itemLabels(inline.templates, 12) : itemLabels(inline.slides, 12),
        link: url ? { url, label: 'Download PowerPoint' } : undefined };
    }
    case 'computer_tool_output': {
      if (type === 'image') {
        const url = previewUrl(metadata.media_url, true);
        const artifactId = text(metadata.artifact_id);
        if (url || artifactId) return { kind: 'image', title: title || 'Screenshot', url, artifactId };
        if (metadata.relativePath) return { kind: 'summary', title: title || 'Screenshot',
          summary: 'This screenshot is available in the desktop app.', lines: [] };
        return;
      }
      if (type === 'text' && inline.redacted) return { kind: 'summary', title, summary: 'Preview hidden for privacy.', lines: [] };
      const lines = type === 'terminal' ? [text(inline.command), text(inline.status), text(inline.stdout_preview), text(inline.stderr_preview)].filter(Boolean)
        : type === 'list' ? itemLabels(inline.items, 8) : type === 'kv' ? fields(inline, 8)
          : type === 'text' ? [text(inline.text_preview) || summary].filter(Boolean) : [];
      if (lines.length) return { kind: 'summary', title, summary: type === 'text' ? '' : summary, lines };
    }
  }
}
