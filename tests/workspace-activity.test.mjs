import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, hmr: false, watch: null } });
after(() => server.close());
const { readActivity, createActivityStream } = await server.ssrLoadModule('/src/workspace/conversation-activity.ts');
const { visibleActivity } = await server.ssrLoadModule('/src/workspace/visible-activity.ts');

const { parseHistoryTranscript } = await server.ssrLoadModule('/src/history/history-data.ts');

test('workspace metadata preserves desktop targets and direct Cyber sessions', () => {
  const direct = parseHistoryTranscript({ workspace_metadata: { workspace_kind: 'normal' }, metadata: { workspace_mode: 'cyber' } });
  assert.equal(direct.workspace, 'cyber');
  for (const role of ['coder', 'computer', 'creation', 'cyber', 'presentation']) {
    const delegation = { member_id: 'aetheria-' + role, parent_session_id: 'original' };
    const child = parseHistoryTranscript({ runs: [{ delegation, status: 'RUNNING' }] });
    assert.equal(child.workspace, role === 'presentation' ? null : role);
    assert.equal(child.parentId, 'original');
    assert.equal(child.pending, 'RUNNING');
  }
  for (const execution_target of ['cloud', 'local']) {
    const child = parseHistoryTranscript({ workspace_metadata: { workspace_kind: 'coder', snapshot: { execution_target } },
      metadata: { delegation: { parent_session_id: '../invalid' } }, runs: [{ status: 'RUNNING' }] });
    assert.equal(child.parentId, undefined);
    assert.equal(child.pending, undefined);
    assert.equal(child.localCoder, execution_target === 'local');
  }
});

test('distinct Creation runs survive replay and never expose arguments in labels', () => {
  const first = { worker_role: 'Creation', worker_run_id: 'a' };
  const second = { worker_role: 'Creation', worker_run_id: 'b' };
  const events = [
    { ...first, type: 'worker_start' },
    { ...first, type: 'worker_end', worker_status: 'completed', worker_result: 'Ready' },
    { ...second, type: 'tool_start', name: 'render_preview', tool: { tool_args: { prompt: 'PRIVATE' } } },
    { ...second, type: 'worker_start' },
  ];
  const { rows } = visibleActivity(readActivity(events));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].report, 'Ready');
  assert.equal(rows[1].action, 'Rendering');
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/);
});

function result(name, output) {
  return { channel: 'agent_step', step_type: 'tool_end', tool: { tool_name: name, tool_output: output } };
}

test('live and replayed workspace results show only selected fields', () => {
  const events = [
    result('list_branches', 'Branches:\n- main'),
    result('search_code', "{'status': 'success', 'matches': [{'path': 'main.ts', 'line': 7, 'text': 'PRIVATE'}], 'more': False}"),
    result('list_tabs', { status: 'success', tabs: [{ url: 'https://example.org/docs?key=PRIVATE' }, { url: 'https://example.org/docs#PRIVATE' }] }),
    result('read_timeline', { scene_frames: [12, 18], fps: 30, script: 'PRIVATE' }),
    result('inspect_runtime_logs', { status: 'ok', unverified_summary: { records: 3, raw: 'PRIVATE' } }),
  ];
  const stream = createActivityStream();
  const live = visibleActivity(events.map(stream.append).at(-1));
  assert.deepEqual(live, visibleActivity(readActivity(events)));
  assert.deepEqual(live.rows.map(row => row.preview.title), [
    'Reviewed branches', 'Searched code', 'Reviewed browser tabs', 'Reviewed timeline', 'Reviewed log export',
  ]);
  assert.equal(live.rows[2].preview.rows.length, 1);
  assert.doesNotMatch(JSON.stringify(live), /PRIVATE/);
});

test('native Arsenal history recovers grouped results and hides internal and failed calls', () => {
  function native(capability, result) {
    return { event: 'TeamToolCallCompleted', tool: { tool_name: 'arsenal_execute', tool_args: { capability }, result } };
  }
  const { rows } = visibleActivity(readActivity([
    native('coder.read_file', "{'data': 'File: a.ts (lines 1-3 of 3)\\nPRIVATE', 'next_offset': None}"),
    native('coder.read_file', 'File: b.ts (lines 1-2 of 2)\nPRIVATE'),
    native('history.read_conversation', 'PRIVATE'),
    result('arsenal_search', { metadata: { kind: 'computer_tool_output', preview_type: 'text', summary: 'PRIVATE' } }),
    result('navigate', { status: 'denied', url: 'https://PRIVATE.example' }),
    result('list_files', "{'files':['PRIVATE'], 'status':'success', 'bad':func()}"),
  ]));
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].preview.rows.map(row => row.title), ['a.ts', 'b.ts']);
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/i);
});

test('workspace previews omit private fields from native results', () => {
  const samples = [
    ['git_diff', {status:'success',exit_code:0,stdout:'diff --git a/a b/a\n+private-code'}, '1 file'],
    ['list_files', {status:'success',files:['app.js'],root_path:'private-root'}, 'app.js'],
    ['write_file', 'Appended 30 bytes to index.html.', '30 bytes'],
    ['search_code', 'app.js:123:private-source', 'Line 123'],
    ['list_storage_buckets', '- **Media** (ID: `private-id`, Public: False)', 'Public · False'],
    ['list_edge_functions', '- **Thumbnail** (Slug: `private-slug`, Status: ACTIVE)', 'Status · ACTIVE'],
    ['list_organizations', '- **Studio** (ID: `private-id`)', 'Studio'],
    ['list_creation_assets', "[{'name': \"Sam's film\", 'type': None, 'path': 'private-path'}]", 'Sam'],
    ['review_source', {frame_seconds:[0,1,2],peak_dbfs_equal_windows:[]}, '3 frames'],
    ['compose_video', 'Revision ' + 'a'.repeat(64) + '. Frames at 30 fps: private-samples', '30 fps'],
    ['transcribe_recording', {seconds:10,words:[{text:'private-transcript'}]}, '1 word'],
    ['inspect_runtime_logs', {status:'ok',unverified_summary:{records:23,body:'private-log'}}, '23'],
    ['run_sandboxed_tests', {status:'ok',unverified_summary:{runner:'pytest',outcome:'failed'}}, 'failed'],
    ['propose_fix', {status:'ok',unverified_summary:{savedForReview:true,applied:false,verified:false}}, 'Saved for review'],
  ];
  for (const [name, output, expected] of samples) {
    const { rows } = visibleActivity(readActivity([result(name, output)]));
    assert.ok(JSON.stringify(rows).includes(expected), name);
    assert.doesNotMatch(JSON.stringify(rows), /private-/);
  }
});
