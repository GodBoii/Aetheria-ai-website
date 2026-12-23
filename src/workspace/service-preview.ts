import { isRecord } from '../onboarding/model';

function compactText(value: unknown) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
}

type ServiceRow = { title: string; detail: string; href: string; thumbnail: string };
export type ServiceResult = { kind: 'results'; title: string; group: string; rows: ServiceRow[] };

function record(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

export function servicePreview(name: string, value: unknown, parameters: unknown,
  resultUrl: (value: unknown) => string): ServiceResult | undefined {
  const output = record(value);
  const args = record(parameters);
  if (typeof value === 'string' && /^[{[]/.test(value.trimStart())) return;
  const text = typeof value === 'string' ? value : '';
  const rows: ServiceRow[] = [];
  function add(title: unknown, detail: unknown = '', href: unknown = '', thumbnail: unknown = '') {
    const label = compactText(title);
    if (!label || rows.length >= 40) return;
    rows.push({ title: label, detail: compactText(detail), href: resultUrl(href), thumbnail: resultUrl(thumbnail) });
  }
  function list(title: string, group: string): ServiceResult | undefined {
    return rows.length ? { kind: 'results', title, group, rows } : undefined;
  }
  if (name === 'list_repositories' || name === 'get_repository_details') {
    const repos = name === 'list_repositories' ? text.split('\n') : [text.match(/\*\*Repository\*\*: ([^\n]+)/)?.[1]];
    for (const repo of repos) {
      if (repo && /^[\w.-]+\/[\w.-]+$/.test(repo)) add(repo, 'GitHub', 'https://github.com/' + repo);
    }
    return list('Reviewed repositories', 'repos');
  }
  if (name === 'list_pull_requests') {
    for (const line of text.split('\n')) {
      if (/^PR #\d+: /.test(line)) add(line, args.repo_full_name);
    }
    return list('Reviewed pull requests', 'pulls');
  }
  if (name === 'get_file_content' && args.repo_full_name && text && !/^(Error|GitHub account not connected)/.test(text)) {
    add(args.file_path, args.repo_full_name);
    return list('Read files', 'read-files');
  }
  if (['read_file', 'edit_file', 'write_file', 'get_file_content'].includes(name)
    && (output.ok === true || output.status === 'success')) {
    const changed = ['edit_file', 'write_file'].includes(name);
    add(output.path || args.path || args.file_path, output.hostname);
    return list(changed ? 'Updated files' : 'Read files', changed ? 'written-files' : 'read-files');
  }
  // Vercel and Supabase share native tool names after Arsenal resolves the capability.
  if (name === 'list_projects') {
    const [header, ...lines] = text.split(/\r?\n/);
    const provider = /^Here are your (Vercel|Supabase) projects:$/.exec(header)?.[1];
    if (!provider) return;
    const pattern = provider === 'Vercel'
      ? /^- \*\*(.+?)\*\* \(ID: `[^`]+`, Framework: ([\w./ -]+)\)$/
      : /^- \*\*(.+?)\*\* \(Ref: `[^`]+`, Region: ([\w-]+)\)$/;
    for (const line of lines) {
      const match = pattern.exec(line);
      if (match) add(match[1], provider + ' · ' + match[2]);
    }
    return list('Reviewed projects', 'projects');
  }
  if (name === 'get_project_details') {
    if (!/^Details for project '.+':\r?\n/.test(text)) return;
    const project = /^\*\*Name\*\*: (.+)$/m.exec(text)?.[1];
    const detail = /^\*\*(Framework|Region)\*\*: ([\w./ -]+)$/m.exec(text);
    if (detail) add(project, (detail[1] === 'Region' ? 'Supabase' : 'Vercel') + ' · ' + detail[2]);
    return list('Reviewed projects', 'projects');
  }
  if (name === 'list_deployments') {
    const project = /^Recent deployments for '(.+)':\r?\n/.exec(text)?.[1];
    if (!project) return;
    // Commit messages may span lines. Only render the state and formatted timestamp.
    for (const entry of text.split(/^- \*\*(?=(?:[A-Z_]+|N\/A)\*\*: )/m).slice(1)) {
      const state = /^([A-Z_]+|N\/A)\*\*: /.exec(entry)?.[1];
      const date = / \(Deployed on (\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2} UTC)?|N\/A)\)\s*$/.exec(entry)?.[1];
      if (state && date) add(project, state + ' · ' + date);
    }
    return list('Reviewed deployments', 'deployments');
  }
  if (['get_deployed_projects', 'get_deployment'].includes(name) && output.ok === true) {
    for (const project of Array.isArray(output.projects) ? output.projects : [output]) {
      const host = project?.hostname;
      if (typeof host === 'string' && /^[a-z0-9.-]+$/i.test(host)) {
        add(host, project.deployment?.status, 'https://' + host);
      }
    }
    return list('Reviewed deployments', 'deployments');
  }
  if (name === 'search_files') {
    for (const [, file, type, id] of text.matchAll(/^Name: (.+)\nType: (.+)\nFile ID: ([\w-]+)$/gm)) {
      add(file, type, 'https://drive.google.com/open?id=' + id);
    }
    return list('Found files in Drive', 'drive');
  }
  if (['list_user_files', 'get_file_details', 'read_user_file'].includes(name) && output.ok === true) {
    const files = Array.isArray(output.files) ? output.files : [output.file];
    for (const file of files) add(file?.filename || file?.name || file?.file_name, file?.mime_type);
    return list('Reviewed files', 'vault');
  }
  if (['read_latest_emails', 'search_emails'].includes(name)) {
    for (const [, sender, subject] of text.matchAll(/^From: (.+)\nSubject: (.+)\n(?:Snippet|Message ID):/gm)) {
      add(subject.replace(/\b\d{4,8}\b/g, '••••'), sender);
    }
    return list('Found emails', 'mail');
  }
  if (['navigate', 'open_new_tab', 'read_page_text', 'get_current_view'].includes(name)
    && (output.ok === true || output.success === true || output.url)) {
    const url = resultUrl(output.url || record(output.data).url || args.url);
    if (url) {
      const page = new URL(url);
      if (page.search || page.hash) add(page.hostname + ' · Homepage', '', page.origin);
      else add(page.hostname + page.pathname, '', page.href);
    }
    return list('Browsed websites', 'websites');
  }
  if (['search_images', 'import_image'].includes(name) && output.ok === true) {
    for (const image of Array.isArray(output.results) ? output.results : [output]) {
      const link = resultUrl(image?.source_page || image?.image_url);
      if (link) add(image.title || new URL(link).hostname, new URL(link).hostname, link, image.thumbnail_url);
    }
    return list(name === 'import_image' ? 'Selected images' : 'Found images', 'images');
  }
  const app = /^execute_(instagram|facebook|linkedin|reddit|youtube|slack|discord|whatsapp)_action$/.exec(name)?.[1];
  if (app && output.successful === true && output.data) {
    const data = record(output.data);
    const items: unknown[] = Array.isArray(output.data) ? output.data : [data.items, data.data, data.posts].find(Array.isArray) || [data];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const profile = item.username || item.name || item.title || record(item.snippet).title;
      if (profile) add(profile, item.username ? item.name : app, item.permalink || item.url, item.thumbnail_url);
    }
    const id = data.id || data.message_id;
    if (!rows.length && (typeof id === 'string' || typeof id === 'number') && /_(POST|SEND|PUBLISH|CREATE)_/.test(compactText(args.tool_slug))) {
      add('Confirmed by ' + app, String(id), data.permalink);
    }
    return list('Results from ' + app, app);
  }
  if (['send_email', 'reply_to_email', 'modify_email'].includes(name)) {
    const match = /^(Email|Reply) sent successfully to (.+)\. Message ID: /.exec(text);
    if (match) add(match[1] + ' sent', match[2]);
    if (/^Email with ID:?.+ was modified successfully\./.test(text)) add('Email updated');
    return list('Email activity', 'mail-actions');
  }
  if (['create_issue', 'add_comment', 'create_branch', 'create_or_update_file', 'commit_files',
    'create_file', 'manage_file', 'share_file'].includes(name) && /^(Successfully |Committed |Created (file|branch) |Updated file )/.test(text)) {
    const [summary, link] = text.split(/(?:URL|Link): /);
    add(summary, '', link);
    return list('Saved changes', 'changes');
  }
}
