import { isRecord } from '../onboarding/model';
import { parsePresentation, type Presentation } from './presentation';
import { servicePreview, type ServiceResult } from './service-preview';

export type ToolPreview =
  | ServiceResult
  | { kind: 'sheets'; id: string; previews: Extract<ToolPreview, { kind: 'summary' }>[] }
  | { kind: 'presentation'; deck: Presentation }
  | { kind: 'search'; links: string[] }
  | { kind: 'image'; title: string; url: string; artifactId: string; expiresAt?: number }
  | { kind: 'summary'; format?: 'terminal' | 'sheet' | 'slides' | 'text'; sheetId?: string; title: string; summary: string; lines: string[]; tables?: { range: string; columns: string[]; rows: string[][]; truncated: boolean }[]; link?: { url: string; label: string } };

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function parseToolOutput(value: unknown): unknown {
  if (typeof value !== 'string' || !/^[\[{]/.test(value.trimStart())) return value;
  try { return JSON.parse(value); } catch { /* Native toolkit result. */ }
  if (value.length > 512_000) return value;
  // Agno can serialize native lists and dictionaries as Python literals. Only accept data tokens.
  const tokens = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|True|False|None|[\s{}[\]:,0-9.eE+-]+/gy;
  const literals: Record<string, string> = { True:'true', False:'false', None:'null' };
  let json = '';
  while (tokens.lastIndex < value.length) {
    const match = tokens.exec(value);
    if (!match) return value;
    const token = match[0];
    if (token.startsWith("'")) {
      json += '"' + token.slice(1, -1).replace(/\\.|"/g, part =>
        part === "\\'" ? "'" : part === '"' ? '\\"' : part) + '"';
    } else json += literals[token] ?? token;
  }
  try { return JSON.parse(json); } catch { return value; }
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

function searchPreview(items: unknown): ToolPreview | undefined {
  const links = Array.isArray(items) ? [...new Set(items.flatMap((item: unknown) => {
    if (!isRecord(item)) return [];
    const url = previewUrl(item.href || item.url);
    return url ? [url] : [];
  }))] : [];
  return links.length ? { kind: 'search', links } : undefined;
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

export function readToolPreview(name: string, output: unknown, directMetadata: unknown, failed: boolean, args?: unknown): ToolPreview | undefined {
  if (failed || name.startsWith('arsenal_') || ['create_subagent', 'manage_subagents', 'read_conversation', 'search_conversations'].includes(name)) return;
  const metadata = parseToolOutput((isRecord(output) ? output.metadata : undefined) ?? directMetadata);
  if (!isRecord(metadata)) {
    if (!searchTools.has(name)) return servicePreview(name, output, args, previewUrl);
    return searchPreview(output);
  }

  if (metadata.status === 'error' || metadata.state === 'failed' || metadata.preview_type === 'none') return;
  const inline = isRecord(metadata.inline) ? metadata.inline : {};
  if (inline.redacted) return;
  const title = text(metadata.title);
  const summary = text(metadata.summary);
  const type = text(metadata.preview_type);
  switch (metadata.kind) {
    case 'web_search_tool_output':
      return searchPreview(inline.links);
    case 'generated_image_tool_output': {
      const url = previewUrl(metadata.media_url, true);
      const artifactId = text(metadata.artifact_id);
      if (!url && !artifactId) return;
      const expiresAt = Number(metadata.media_url_expires_at);
      return { kind: 'image', title: title || 'Generated image', url, artifactId, expiresAt: Number.isFinite(expiresAt) ? expiresAt : undefined };
    }
    case 'google_sheets_tool_output': {
      if (!title && !summary && !Object.keys(inline).length) return;
      const sheetId = text(metadata.spreadsheet_id);
      const url = previewUrl(metadata.spreadsheet_url);
      const link = url ? { url, label: 'Open in Google Sheets' } : undefined;
      if (type === 'sheet_table') {
        const ranges = Array.isArray(inline.tables) ? inline.tables.filter(isRecord) : [inline];
        const tables = ranges.map(range => ({
          range: text(range.range),
          columns: Array.isArray(range.columns) ? range.columns.slice(0, 40).map(text) : [],
          rows: Array.isArray(range.rows) ? range.rows.slice(0, 100).map((row: unknown) =>
            Array.isArray(row) ? row.slice(0, 40).map(text) : [text(row)]) : [],
          truncated: range.truncated === true || (Array.isArray(range.rows) && range.rows.length > 100),
        }));
        return { kind: 'summary', format: 'sheet', sheetId, title: title || 'Sheets update',
          summary, lines: [], link, tables };
      }
      return { kind: 'summary', format: 'sheet', sheetId, title: title || 'Sheets details', summary, link,
        lines: type === 'sheet_list' ? itemLabels(inline.items, 10) : fields(inline, 10) };
    }
    case 'presentation_tool_output': {
      if (type !== 'presentation' && !(type === 'presentation_templates' && Array.isArray(inline.templates) && inline.templates.length)) return;
      const deck = parsePresentation(metadata);
      if (deck && type !== 'presentation_templates') return { kind: 'presentation', deck };
      const url = previewUrl(metadata.download_url);
      return { kind: 'summary', format: 'slides', title: title || 'Presentation', summary,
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
      const lines = type === 'terminal' ? [text(inline.command), text(inline.status), text(inline.stdout_preview), text(inline.stderr_preview)].filter(Boolean)
        : type === 'list' ? itemLabels(inline.items, 8) : type === 'kv' ? fields(inline, 8)
          : type === 'text' ? [text(inline.text_preview) || summary].filter(Boolean) : [];
      if (lines.length) return { kind: 'summary', format: type === 'terminal' || type === 'text' ? type : undefined, title, summary: type === 'text' ? '' : summary, lines };
      return;
    }
    default: return servicePreview(name, output, args, previewUrl);
  }
}
