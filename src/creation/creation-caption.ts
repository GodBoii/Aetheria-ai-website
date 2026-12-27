import type { Turn } from '../workspace/useConversation';

function compactLine(text: string) {
  const clean = text.replace(/(?:https?:\/\/|www\.)\S+/gi, ' ').replace(/^[\s,;:|–—-]+|[\s,;:|–—-]+$/g, '').replace(/\s+/g, ' ');
  const chars = Array.from(clean);
  return chars.length > 48 ? chars.slice(0, 47).join('').replace(/\s+\S*$/, '') + '…' : clean;
}

export function creationTitle(title: string, first?: Turn) {
  return compactLine(title) || compactLine(first?.prompt ?? '') ||
    (first?.files.length ? 'Attached files' : first?.links?.length || /https?:\/\//i.test(first?.prompt ?? '') ? 'Reference links' : 'Creation');
}

export function resultCaption(turn: Turn) {
  if (turn.error) return turn.error === 'Response stopped.' ? 'Stopped' : 'Could not finish';
  const lead = turn.answer.split('```')[0].trim().split(/(?<=[.!?])\s|\n/)[0];
  return compactLine(lead.replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/[#*_~`>]/g, '')) || 'View result';
}

const creationActions = new Map([
    ['search_stock_video', 'Searching stock footage'],
    ['import_stock_video', 'Importing footage'],
    ['import_reference_video', 'Loading the reference video'],
    ['transcribe_recording', 'Transcribing audio'],
    ['generate_image_asset', 'Generating an image'],
    ['generate_video_asset', 'Generating video'],
    ['collect_video_asset', 'Checking video progress'],
    ['create_blender_shot', 'Rendering a 3D shot'],
    ['list_creation_assets', 'Checking available media'],
    ['inspect_asset', 'Inspecting media'],
    ['review_source', 'Reviewing source material'],
    ['view_source', 'Checking the source'],
    ['analyze_audio', 'Analyzing audio'],
    ['review_storyboard', 'Reviewing the storyboard'],
    ['compose_video', 'Arranging scenes'],
    ['cut_transcript', 'Editing the transcript'],
    ['read_timeline', 'Reviewing the timeline'],
    ['save_timeline', 'Saving the timeline'],
    ['patch_timeline', 'Updating the timeline'],
    ['replace_scene', 'Replacing a scene'],
    ['inspect_frame', 'Checking a frame'],
    ['review_video_feedback', 'Reviewing your notes'],
    ['review_motion', 'Checking motion'],
    ['preview_video', 'Preparing a preview'],
    ['export_video', 'Exporting video'],
]);

const labels: [RegExp, string][] = [
  [/click/, 'Clicking'], [/scroll/, 'Scrolling'],
  [/open_url|open_new_tab|visit_site|navigate|fetch_url|read_web|import_reference_video/, 'Visiting site'],
  [/analy[sz]|inspect_|review_|view_source/, 'Analyzing'],
  [/read_|open_file/, 'Reading file'], [/export_video/, 'Exporting video'],
  [/render_|preview_video|create_blender_shot|create_studio_shot/, 'Rendering'],
  [/compose_|patch_timeline|patch_composition|replace_scene|cut_transcript/, 'Editing video'],
  [/generate_(image|video)|create_image/, 'Generating media'], [/transcribe/, 'Transcribing'],
  [/plan_video/, 'Planning'], [/screenshot|observe_screen|screen_capture|get_current_view/, 'Viewing screen'],
  [/search/, 'Searching'], [/browser/, 'Browsing'], [/edit_file|write_file/, 'Editing file'],
];

export function liveCaption(turn: Turn, mobile: boolean) {
  if (turn.exportStage) return mobile ? compactLine(turn.exportStage.label) : 'Exporting video';
  let tool;
  for (let i = turn.activity.length - 1; i >= 0; i--) {
    const entry = turn.activity[i];
    if (entry.kind === 'tool' && entry.status === 'running') {
      tool = entry;
      break;
    }
  }
  if (!tool) return turn.answer ? 'Writing reply' : 'Thinking';
  const name = tool.action ?? tool.name.toLowerCase();
  return (mobile && creationActions.get(name)) || labels.find(([pattern]) => pattern.test(name))?.[1] || 'Working';
}
