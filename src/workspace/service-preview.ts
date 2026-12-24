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
  function list(title: string, group = name): ServiceResult | undefined {
    return rows.length ? { kind: 'results', title, group, rows } : undefined;
  }
  if (output.status === 'ok' && isRecord(output.unverified_summary)) {
    return cyberDesktopPreview(name, output.unverified_summary, add, list);
  }
  if (name === 'list_repositories' || name === 'get_repository_details') {
    const repos = name === 'list_repositories' ? text.split('\n') : [text.match(/\*\*Repository\*\*: ([^\n]+)/)?.[1]];
    for (const repo of repos) {
      if (repo && /^[\w.-]+\/[\w.-]+$/.test(repo)) add(repo, 'GitHub', 'https://github.com/' + repo);
    }
    return list('Reviewed repositories', 'repos');
  }
  if (name === 'list_branches' && text.startsWith('Branches:\n')) {
    for (const [, branch] of text.matchAll(/^- (.+)$/gm)) add(branch, args.repo_full_name || 'GitHub');
    return list('Reviewed branches', 'branches');
  }
  if (name === 'list_pull_requests' || name === 'get_pull_request_details') {
    for (const line of text.split('\n', name === 'get_pull_request_details' ? 1 : undefined)) {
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
  if (['list_organizations','list_storage_buckets','list_edge_functions'].includes(name)) {
    const pattern = /^- \*\*(.+?)\*\* \((?:ID|Slug): `[^`\n]+`(?:, (Public|Status): ([\w-]+))?\)$/gm;
    for (const [, item, key, value] of text.matchAll(pattern)) {
      add(item, key ? key + ' · ' + value : 'Supabase');
    }
    const title = name === 'list_organizations' ? 'Reviewed organizations'
      : name === 'list_edge_functions' ? 'Reviewed edge functions' : 'Reviewed storage buckets';
    return list(title, name);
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
  if (['navigate', 'open_new_tab', 'read_page_text', 'get_current_view', 'list_tabs',
    'switch_to_tab', 'go_back', 'go_forward', 'refresh_page'].includes(name)
    && (output.status === 'success' || output.ok === true || output.success === true || output.url)) {
    const pages = name === 'list_tabs' ? output.tabs : name === 'read_page_text' ? output.frames : null;
    const urls = Array.isArray(pages) ? pages.map(page => page?.url) : [output.url || record(output.data).url || args.url];
    const seen = new Set<string>();
    for (const value of urls) {
      const url = resultUrl(value);
      if (!url) continue;
      const page = new URL(url);
      const homepage = page.search || page.hash;
      const href = homepage ? page.origin : page.href;
      if (seen.has(href)) continue;
      seen.add(href);
      add(homepage ? page.hostname + ' · Homepage' : page.hostname + page.pathname, '', href);
    }
    if (name === 'list_tabs') return list('Reviewed browser tabs', 'browser-tabs');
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
  if (name === 'prioritize_eye_checks' && Array.isArray(output.review_first) && Array.isArray(output.met)
    && output.coverage_gaps && typeof output.coverage_gaps === 'object' && !Array.isArray(output.coverage_gaps)) {
    add('Review first', countLabel(output.review_first.length, 'check'));
    add('Coverage gaps', countLabel(Object.keys(output.coverage_gaps).length, 'check'));
    add('Checks met', countLabel(output.met.length, 'check'));
    return list('Reviewed shared checks');
  }
  if (name === 'plan_security_review' && typeof output.check === 'string' && /^[a-z]{1,32}$/.test(output.check)
    && typeof output.reported_state === 'string' && ['pass','review','unknown','empty','stale','not shared'].includes(output.reported_state)) {
    add(output.check[0].toUpperCase() + output.check.slice(1), 'Reported state · ' + output.reported_state);
    return list('Planned security review', 'review-plan');
  }
  return coderPreview(name, output, text, add, list) || creationPreview(name, value, output, text, add, list, resultUrl);
}

type Data = Record<string, unknown>;
type Add = (title: unknown, detail?: unknown, href?: string) => void;
type List = (title: string, group?: string) => ServiceResult | undefined;

function countLabel(count: number, noun: string) {
  return count + ' ' + noun + (count === 1 ? '' : 's');
}

function coderPreview(name: string, output: Data, text: string, add: Add, list: List) {
  const local = output.status === 'success';
  if (name === 'get_workspace_overview' || name === 'list_files') {
    if (local && Array.isArray(output.files)) {
      for (const file of output.files) add(file);
    } else if (name === 'get_workspace_overview' && text.startsWith('Sandbox: ')) {
      for (const [, path, size] of text.matchAll(/^- (.+) \((\d+ bytes)\)$/gm)) add(path, size);
    }
    return list('Explored workspace', 'workspace');
  }
  if (name === 'search_code') {
    if (local && Array.isArray(output.matches)) {
      for (const match of output.matches) {
        if (Number.isSafeInteger(match?.line)) add(match.path, 'Line ' + match.line);
      }
    } else if (!text.startsWith('Error')) {
      for (const [, path, line] of text.matchAll(/^([^:\r\n]+):(\d+):/gm)) add(path, 'Line ' + line);
    }
    return list('Searched code', 'code-search');
  }
  if (name === 'read_file') {
    const header = /^File: (.+) \(lines (\d+)-(\d+) of (\d+)\)(?:\r?\n|$)/.exec(text);
    if (header) add(header[1], 'Lines ' + header[2] + '–' + header[3] + ' of ' + header[4]);
    else add(/^(.+) is empty\.$/.exec(text)?.[1], 'Empty file');
    return list('Read files', 'read-files');
  }
  if (name === 'move_path' && local) {
    add(output.to_path, output.from_path);
    return list('Moved files', 'moved-files');
  }
  if (name === 'delete_path' && local) {
    add(output.path);
    return list('Deleted paths', 'deleted-paths');
  }
  if (['write_file','edit_file','create_file','create_and_write','append_file_chunk'].includes(name)) {
    const write = /^(?:Wrote|Appended) (\d+ bytes) to (.+?)\.(?: For higher reliability.*)?$/.exec(text);
    const edit = /^Updated (.+)\. Replacements applied: (\d+)\.$/.exec(text);
    if (write) add(write[2], write[1]);
    else if (edit) add(edit[1], countLabel(Number(edit[2]), 'replacement'));
    else if (local) add(output.path);
    else add(/^(?:Created|Overwritten) file: (.+)$/.exec(text)?.[1]
      || /^Created missing file (.+) with provided replacement content\.$/.exec(text)?.[1]);
    return list('Updated files', 'written-files');
  }
  if (name.startsWith('git_') && local && typeof output.stdout === 'string' && output.exit_code === 0) {
    const lines = output.stdout.split('\n').filter(Boolean);
    switch (name) {
      case 'git_status': add('Working tree', countLabel(lines.filter(line => !line.startsWith('##')).length, 'change')); break;
      case 'git_diff': add('Diff', countLabel(lines.filter(line => line.startsWith('diff --git ')).length, 'file')); break;
      case 'git_log': add('History', countLabel(lines.length, 'commit')); break;
      case 'git_branches': add('Branches', String(lines.length)); break;
    }
    return list('Reviewed Git activity', 'git');
  }
}

function creationPreview(name: string, value: unknown, output: Data, text: string, add: Add, list: List, resultUrl: (value: unknown) => string) {
  function motionPreview(times: unknown) {
    if (Array.isArray(times) && times.length && times.every(Number.isFinite)) {
      add(countLabel(times.length, 'frame'), times[0] + '–' + times.at(-1) + ' s');
    }
    return list('Reviewed motion');
  }
  const frames = (total: unknown, fps: unknown) => typeof total === 'number' && typeof fps === 'number' && Number.isSafeInteger(total) && total > 0 && Number.isFinite(fps) && fps > 0
    ? countLabel(total, 'frame') + ' · ' + fps + ' fps' : '';
  switch (name) {
    case 'list_creation_assets':
    case 'search_library':
    case 'add_library_asset': {
      const assets = name === 'add_library_asset' ? [output] : value;
      if (!Array.isArray(assets)) return;
      for (const asset of assets) {
        add(typeof asset?.path === 'string' && asset.path.startsWith('generated:') ? 'Generated asset' : asset?.name, asset?.type);
      }
      return list('Reviewed media', 'media-assets');
    }
    case 'search_stock_video':
    case 'import_stock_video': {
      const clips = name === 'import_stock_video' ? [output] : output.results;
      if (!Array.isArray(clips)) return;
      for (const item of clips) {
        const link = resultUrl(item?.source);
        if (link) add(item.author || item.provider, Number.isFinite(item.seconds) ? item.seconds + ' s' : item.provider, link);
      }
      return list(name === 'import_stock_video' ? 'Imported footage' : 'Found footage', name);
    }
    case 'inspect_asset':
    case 'review_source': {
      if (Array.isArray(output.frame_seconds)) return motionPreview(output.frame_seconds);
      const info = record(output.source ?? output);
      if (!Array.isArray(info.streams)) return;
      for (const stream of info.streams) {
        if (!['video','audio'].includes(stream?.codec_type)) continue;
        const size = Number.isInteger(stream.width) && Number.isInteger(stream.height)
          ? stream.width + ' × ' + stream.height : 'Video';
        add(stream.codec_name, stream.codec_type === 'audio' ? 'Audio' : size);
      }
      return list('Inspected media', 'streams');
    }
    case 'transcribe_recording':
      if (Array.isArray(output.words) && output.words.length && Number.isFinite(output.seconds)) {
        add(countLabel(output.words.length, 'word'), output.seconds + ' s');
      }
      return list('Transcribed recording');
    case 'analyze_audio':
      if (Array.isArray(output.pauses) && typeof output.integrated_lufs === 'string'
        && /^-?\d+(\.\d+)?$/.test(output.integrated_lufs)) {
        add(output.integrated_lufs + ' LUFS', countLabel(output.pauses.length, 'pause'));
      }
      return list('Analyzed audio');
    case 'review_motion': return motionPreview(output.frame_seconds);
    case 'inspect_reference_frames': return motionPreview(output.seconds);
    case 'analyze_reference':
      add(frames(output.frames, output.fps));
      return list('Analyzed reference');
    case 'compare_reference':
      if (frames(output.source_frames, output.fps) && frames(output.output_frames, output.fps)) {
        add('Reference', frames(output.source_frames, output.fps));
        add('Draft', frames(output.output_frames, output.fps));
      }
      return list('Compared footage');
    case 'review_video_feedback':
      if (Number.isSafeInteger(output.frame) && Number.isFinite(output.seconds)) {
        add('Frame ' + output.frame, output.seconds + ' s');
      }
      return list('Reviewed video feedback');
    case 'plan_video':
    case 'read_video_plan':
    case 'read_timeline': {
      const plan = name !== 'read_timeline';
      const scenes = plan ? output.shots : output.scene_frames || output.scenes;
      if (!Array.isArray(scenes) || !scenes.length) return;
      const total = output.frames ?? scenes.reduce((sum, scene) => {
        const length = typeof scene === 'number' ? scene : scene?.frames;
        return Number.isSafeInteger(length) ? sum + length : NaN;
      }, 0);
      const detail = frames(total, output.fps);
      if (detail) add(countLabel(scenes.length, plan ? 'shot' : 'scene'), detail);
      return list(plan ? 'Reviewed video plan' : 'Reviewed timeline');
    }
    case 'create_studio_shot':
    case 'render_proof':
      add(frames(output.frames, output.fps));
      return list(name === 'render_proof' ? 'Rendered proof' : 'Rendered studio shot');
    case 'compose_plan':
    case 'compose_video':
    case 'preview_video_plan':
    case 'review_storyboard': {
      const board = /^(?:(?:Planning revision|Revision) [a-f0-9]{64}(?: from plan [a-f0-9]{64})?\. )?Frames at (\d+) fps: /.exec(text);
      if (board) add('Storyboard', board[1] + ' fps');
      return list(name.startsWith('compose') ? 'Composed video' : 'Reviewed storyboard');
    }
    case 'inspect_frame':
      add(/^Frame \d+$/.exec(text)?.[0]);
      return list('Inspected frames', 'video-frames');
    case 'list_revisions':
      if (Array.isArray(value) && value.length && value.every(id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id))) {
        add(countLabel(value.length, 'revision'));
      }
      return list('Reviewed versions');
    case 'patch_timeline':
    case 'patch_composition':
    case 'replace_scene':
    case 'cut_transcript':
    case 'apply_motion_preset':
      if (/^[a-f0-9]{64}$/.test(text)) add('Saved revision', text.slice(0, 8));
      return list('Updated timeline', 'revisions');
    case 'edit_project':
    case 'read_editor_project':
    case 'open_revision_in_editor':
      if (typeof output.editor_revision === 'string' && /^[a-f0-9]{64}$/.test(output.editor_revision)) {
        add('Editor revision ' + output.editor_revision.slice(0, 8),
          Number.isFinite(output.seconds) ? output.seconds + ' s' : '');
      }
      return list('Video editor', 'editor');
    case 'generate_image_asset':
      if (/^generated:[a-f0-9]{32}\.(png|jpg|webp|jpeg)$/.test(text)) add('Image', text.split('.').at(-1)?.toUpperCase());
      return list('Generated image');
    case 'collect_video_asset':
      if (output.status === 'completed' && typeof output.path === 'string' && /^generated:[a-f0-9]{32}\.mp4$/.test(output.path)) add('Video', 'MP4');
      return list('Generated video');
    case 'export_video': {
      const receipt = /^Verified (\d+ frames) at (\d+ fps)\./.exec(text);
      if (receipt) add(receipt[1], receipt[2]);
      return list('Verified video export');
    }
    default: return;
  }
}

function cyberDesktopPreview(name: string, summary: Data, add: Add, list: List) {
  const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  switch (name) {
    case 'inspect_codebase':
      if (count(summary.files) && count(summary.folders)) {
        add(summary.limited ? 'Partial top-level inventory' : 'Top-level inventory',
          countLabel(summary.files, 'file') + ' · ' + countLabel(summary.folders, 'folder'));
      }
      return list('Reviewed project inventory');
    case 'review_security_reports':
    case 'read_project_summary':
      if (count(summary.total)) add('Reported entries', String(summary.total));
      return list(name === 'read_project_summary' ? 'Read saved report' : 'Reviewed shared reports');
    case 'inspect_runtime_logs':
      if (count(summary.records)) add('Log records', String(summary.records));
      return list('Reviewed log export');
    case 'run_sandboxed_tests':
      if (typeof summary.outcome === 'string' && summary.runner === 'pytest' && ['passed','failed','interrupted or collection error',
        'internal error','usage error','no tests collected','timed out'].includes(summary.outcome)) {
        add('pytest exit status', summary.outcome);
      }
      return list('Checked standalone test');
    case 'propose_fix':
      if (summary.savedForReview === true && summary.applied === false && summary.verified === false) {
        add('Saved for review', 'Pending approval and verification');
      }
      return list('Saved fix proposal');
    default: return;
  }
}
