const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { unzipSync } = require('fflate');

const root = path.join(__dirname, '..');
const config = fs.readFileSync(path.join(root, 'src/runtime-config.ts'), 'utf8');
const supabaseOrigin = JSON.parse(config.match(/supabaseSettings = (\{[^\n]+\});/)[1]).url;
const backendOrigin = JSON.parse(config.match(/backendUrl = ("[^"]+");/)[1]);
const screenshots = path.join(os.tmpdir(), 'aetheria-desktop-flow');
const user = {
    id: '00000000-0000-4000-8000-000000000001',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'robin@example.test',
    app_metadata: { provider: 'email' },
    user_metadata: { name: 'Robin' },
};
const token = [
    Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'),
    Buffer.from(JSON.stringify({ sub: user.id, role: 'authenticated' })).toString('base64url'),
    'fixture',
].join('.');
const authSession = { access_token: token, refresh_token: 'fixture-refresh-token', expires_in: 3600, token_type: 'bearer', user };
const mediaId = '06bae805-0556-49e3-aece-494a54a0b403';
const mediaUrl = 'https://preview.example.test/generated-image.png';
const creationVideoId = '04cda7e6-5f00-4718-96eb-3a617a263dfa';
const creationSecondVideoId = 'b0584e3c-1531-4d20-a652-7391d5182dae';
const creationVideoUrl = 'https://preview.example.test/creation-review.webm';
const mediaReference = ['Generated image description', '', '```image', mediaId, '```'].join('\n');
const reasoningBeforeTool = ['<thi', 'nk>', '\n', 'Move', ' ', 'files in ', 'index', '.html', '.', '\r', '\n', 'Next: ', 'a', 'and', ' go', ' go', '.', '</think>'];
const reasoningAfterTool = ['\n', '\n', 'Check again.'];
const reasoningText = ['\nMove files in index.html.\nNext: aand go go.', '\n\nCheck again.'];
const reasoningJournal = [
    ...reasoningBeforeTool.map(step => ({ channel: 'reasoning_step', step })),
    { channel: 'agent_step', type: 'tool_start', name: 'inspect_report', tool_call_id: 'reasoning-tool' },
    { channel: 'agent_step', type: 'tool_end', name: 'inspect_report', tool_call_id: 'reasoning-tool' },
    ...reasoningAfterTool.map(step => ({ channel: 'reasoning_step', step })),
].map((entry, index) => ({ ...entry, event_id: `activity-${index}`, sequence: index + 1 }));
const reasoningReplay = [...reasoningJournal].reverse().concat(reasoningJournal[3]);
let origin = process.env.TEST_DESKTOP_FLOW_URL ? new URL(process.env.TEST_DESKTOP_FLOW_URL).origin : undefined;
let server;
let browser;

before(async () => {
    fs.mkdirSync(screenshots, { recursive: true });
    if (!origin) {
        const { createServer } = await import('vite');
        server = await createServer({ root, server: { host: '127.0.0.1', port: 0, watch: null } });
        await server.listen();
        origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    }
    browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || 'msedge' });
});

after(async () => {
    await browser?.close();
    await server?.close();
});

async function fixture(t, { width = 1440, height = 900, finished = false, failedSetup = false, reducedMotion = 'reduce', hasTouch = false,
    performance = 'standard', deviceScaleFactor = 1, tours = false,
    reportGate = Promise.resolve(), socketGate = Promise.resolve(), historyStream, reasoningReconnect, serviceWorkers = 'block',
    onHandshake, timezoneId, start = 'chat', savedMedia = false, savedArtifact = false, retryAnswer = false, creation = false, onChat, onJoin } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers, reducedMotion, hasTouch, deviceScaleFactor, timezoneId });
    t.after(() => context.close());
    if (performance) await context.addCookies([{ name: 'aetheria_performance', value: performance, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    const errors = [];
    const calls = [];
    const tasks = [];
    const tourRows = new Map();
    if (!tours && finished) {
        for (const id of ['tips-enabled', 'news-enabled']) {
            tourRows.set(id, { id, version: 1, status: 'off', step: 0, updated: new Date().toISOString() });
        }
    }
    const backendHost = new URL(backendOrigin).host;
    let reasoningResult;
    const videoSkills = [{ id: 'editing', name: 'Editing', instructions: 'Review cuts and pacing.' }];
    const videoSkillChoices = new Map();
    if (creation) await context.route(creationVideoUrl, route => route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        path: path.join(root, 'tests', 'fixtures', 'creation-review.webm'),
        contentType: 'video/webm',
    }));
    await context.routeWebSocket(url => url.host === backendHost && url.pathname === '/socket.io/', socket => {
        socket.send('0{"sid":"fixture","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}');
        const emit = (name, data) => socket.send('42' + JSON.stringify([name, data]));
        socket.onMessage(async message => {
            if (typeof message !== 'string') return;
            if (message.startsWith('40')) {
                onHandshake?.();
                await socketGate;
                socket.send('40{"sid":"fixture-socket"}');
                return;
            }
            if (!message.startsWith('42')) return;
            const packet = message.indexOf('[');
            const acknowledgement = message.slice(2, packet);
            const [event, data] = JSON.parse(message.slice(packet));
            const body = typeof data === 'string' ? JSON.parse(data) : data;
            if (!body) return;
            calls.push({ type: 'socket', event, body });
            if (event === 'join_conversation') onJoin?.({ body, emit });
            if (event === 'send_message' && onChat && await onChat({ body, emit, receipt: fields => {
                socket.send('43' + acknowledgement + JSON.stringify([{ conversationId: body.conversationId,
                    messageId: body.id, accepted: true, ...fields }]));
            } })) return;
            if (acknowledgement) {
                assert.equal(body.supports_send_ack, true);
                socket.send('43' + acknowledgement + JSON.stringify([{ accepted: true,
                    conversationId: body.conversationId, messageId: body.id, replayed: false }]));
            }
            if (event === 'submit_user_answers') {
                const valid = typeof body.submissionId === 'string'
                    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.submissionId);
                const error = !valid ? 'Invalid answer submission ID.' : retryAnswer ? 'Please retry submitting your answer.' : undefined;
                retryAnswer = false;
                emit('user_question_ack', { requestId: body.requestId, success: !error, error });
            }
            if (event === 'join_conversation' && body.conversationId === 'saved-chat') {
                emit('run_catchup', { conversationId: 'saved-chat', messageId: 'old-wire-message', content: 'Saved answer' });
            }
            if (event === 'join_conversation' && reasoningResult && reasoningResult.conversationId === body.conversationId) {
                const { conversationId, messageId } = reasoningResult;
                if (reasoningReconnect.status === 'completed') {
                    emit('run_catchup', reasoningResult);
                } else if (reasoningReconnect.status === 'failed') {
                    emit('run_status', { conversationId, messageId, status: 'failed', error: 'Internal browser diagnostic' });
                } else {
                    emit('run_status', { conversationId, messageId, status: 'running' });
                    emit('reasoning_step', { id: messageId, ...reasoningJournal.at(-1) });
                    emit('response', { id: messageId, done: true, content: 'Partial answer.' });
                    emit('run_completed', { conversationId, messageId });
                }
            }
            if (event === 'plan_request') {
                const plan = { success: true, requestId: body.requestId, messageId: body.messageId };
                if (reasoningReconnect) {
                    emit('plan_response', { ...plan, requestId: 'different-request', reasoning_content: 'Other run' });
                    for (const [index, step] of ['Review', ' ', 'review', '\n\n', 'Finish.'].entries()) {
                        if (reasoningReconnect.status === 'completed') {
                            emit('plan_response', { ...plan, reasoning_content: step, event_id: `plan-${index}` });
                        } else {
                            emit('reasoning_step', { id: body.messageId, step, event_id: `plan-${index}` });
                        }
                    }
                }
                emit('plan_response', { ...plan, done: true, plan: 'Draft plan' });
            }
            if (event === 'send_message' && body.type !== 'terminate_session') {
                if (creation && body.message === 'Make a vertical launch trailer') {
                    emit('media_generated', { id: body.id, conversationId: body.conversationId, artifactId: creationVideoId,
                        mediaType: 'video', mediaUrl: creationVideoUrl, creationRevision: 'v1' });
                    emit('response', { id: body.id, content: `Trailer ready.\n\n\`\`\`video\n${creationVideoId}\n\`\`\``, streaming: true });
                    emit('response', { id: body.id, done: true });
                    return;
                }
                if (reasoningReconnect && body.message === 'Verify reasoning reconnect') {
                    for (const step of reasoningJournal.slice(0, reasoningBeforeTool.length)) {
                        emit(step.channel, { id: body.id, ...step });
                        emit('response', { id: body.id, reasoning_content: step.step, reasoning_emitted: true });
                    }
                    emit('reasoning_step', { id: body.id, ...reasoningJournal[3] });
                    await reasoningReconnect.disconnect;
                    reasoningResult = { conversationId: body.conversationId, messageId: body.id, status: 'completed',
                        content: 'Complete answer.', events: reasoningReplay };
                    await socket.close({ code: 1012 });
                    return;
                }
                if (reasoningReconnect && body.message === 'Verify older socket stream') {
                    for (const [step, reasoning_content] of [['a', 'a'], ['nd', 'and'], ['', ' '], ['go', 'go'], ['', 'go']]) {
                        if (step) emit('reasoning_step', { id: body.id, step });
                        emit('response', { id: body.id, reasoning_content });
                    }
                    emit('response', { id: body.id, done: true, content: 'Legacy answer.' });
                    return;
                }
                if (body.conversationId === 'saved-chat' && historyStream) {
                    await historyStream.reasoning;
                    emit('reasoning_step', { id: body.id, step: 'Comparing the saved posts.' });
                    emit('response', { id: body.id, content: 'The posts ', streaming: true });
                    await historyStream.finish;
                    emit('response', { id: body.id, content: 'performed well.', streaming: true });
                    emit('response', { id: body.id, done: true });
                    return;
                }
                if (body.message.startsWith('Inspect the report')) {
                    emit('conversation_title', { conversationId: body.conversationId, title: 'Report inspection' });
                    await reportGate;
                    emit('reasoning_step', { id: body.id, step: 'Checking the report.' });
                    emit('agent_step', { id: body.id, type: 'tool_start', name: 'inspect_report', tool_call_id: 'inspect-1' });
                    emit('agent_step', { id: body.id, type: 'tool_end', name: 'inspect_report', tool_call_id: 'inspect-1', tool: { result: 'Report checked.' } });
                    emit('browser_screenshot', { session_id: body.conversationId, message_id: body.id, screenshot_url: 'https://preview.example.test/report.png' });
                    emit('sandbox-artifacts-created', { id: body.id, artifacts: [{ artifact_id: 'fixture-artifact', file_path: '/output/report.md' }] });
                }
                if (body.message === 'Generate a raster image') {
                    emit('media_generated', { id: body.id, conversationId: body.conversationId, artifactId: mediaId, mediaType: 'image', mediaUrl });
                    emit('response', { id: body.id, content: mediaReference, streaming: true });
                    emit('response', { id: body.id, done: true });
                    return;
                }
                if (body.message === 'Build preview examples') {
                    const content = [
                        '```html', '<h1>Generated site</h1>',
                        '<script>try { parent.document.body.dataset.previewEscaped = "yes"; } catch { document.body.dataset.isolated = "yes"; }</script>',
                        '```', '', '```svg', '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="blue"/></svg>',
                        '```', '', '```mermaid', 'invalid diagram source', '```', '', '![Missing image](https://preview.example.test/missing.png)',
                        '', '```csv', 'Name,Notes', 'CPU,"Fast, ""efficient"""', 'GPU,"First line', 'Second line"', '```',
                        '', '```tsv', 'Signal\tStatus', 'Clock\tReady', '```',
                        '', '```json', '{"cores":4}', '```',
                        '', '```md', '## System notes', '**Ready** for launch.', '```',
                    ].join('\n');
                    emit('response', { id: body.id, content, streaming: true });
                    emit('response', { id: body.id, done: true });
                    return;
                }
                if (body.message === 'Draw a diagram') {
                    emit('response', { id: body.id, content: '```mermaid\ngraph TD\n A[Start] --> B[Finish]\n CU["Control Unit (CU)<br/>– decodes & orchestrates –"] --> A\n```', streaming: true });
                    emit('response', { id: body.id, done: true });
                    return;
                }
                if (body.message === 'Create a printable report') {
                    const lines = [
                        '## Export report', '', 'Text in **bold** with [reference material](https://example.com/reference).', '',
                        'The quote is ₹1,250 for São Paulo.', '',
                        '> Review the export before sharing.', '', '- [x] Ready for print', '',
                        '```js', `const identifier = '${'wide'.repeat(65)}';`, '```', '',
                        '| Item | Notes |', '| --- | --- |',
                        ...Array.from({ length: 65 }, (_, index) => `| Row ${index + 1} | A readable line of sample data |`), '',
                        'End of report.', '', '![Missing sample](https://preview.example.test/pdf-missing.png)',
                    ];
                    emit('response', { id: body.id, content: lines.join('\n'), streaming: true });
                    emit('response', { id: body.id, done: true });
                    return;
                }
                emit('response', { id: body.id, content: 'Fixture ', streaming: true });
                emit('response', { id: body.id, content: '**answer**.', streaming: true });
                emit('response', { id: body.id, done: true });
            }
        });
    });
    const setup = {
        preferences: { goals: [], start, responseStyle: 'default' },
        terms: { version: '1.0.0', url: 'https://aetheriaai.online/terms', privacyUrl: 'https://aetheriaai.online/privacy-policy', acceptedAt: finished ? '2026-10-01T00:00:00Z' : null },
        finished,
        plans: [
            { type: 'free', name: 'Core', price_inr: 0, token_limit_label: '50,000 tokens/day' },
            { type: 'pro', name: 'Pro', price_inr: 820, token_limit_label: '5,000,000 tokens/month' },
            { type: 'elite', name: 'Elite', price_inr: 8820, token_limit_label: '50,000,000 tokens/month' },
            { type: 'max', name: 'Max', price_inr: 60000, token_limit_label: '100,000,000 tokens/month' },
        ].map(plan => ({ ...plan, available: true, billing_interval: plan.type === 'max' ? 'year' : 'month' })),
    };
    page.on('pageerror', error => errors.push(error.message));
    await context.route(`${supabaseOrigin}/**`, async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.pathname === '/auth/v1/authorize') {
            calls.push({ type: 'oauth', url });
            return route.fulfill({ contentType: 'text/html', body: '<h1>Google authorization reached</h1>' });
        }
        if (url.pathname === '/auth/v1/token') {
            calls.push({ type: 'sign-in', body: request.postDataJSON() });
            return route.fulfill({ json: authSession });
        }
        if (url.pathname === '/auth/v1/signup') {
            calls.push({ type: 'sign-up', body: request.postDataJSON(), url });
            return route.fulfill({ json: user });
        }
        if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204 });
        if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
        if (url.pathname === '/rest/v1/tasks') {
            if (request.method() === 'POST') {
                const task = request.postDataJSON();
                tasks.push(task);
                calls.push({ type: 'create-task', body: task });
            }
            return route.fulfill({ json: tasks });
        }
        if (url.pathname === '/rest/v1/profiles') return route.fulfill({ json: { id: user.id, full_name: 'Robin' } });
        return route.fulfill({ json: [] });
    });
    await context.route(`${backendOrigin}/**`, async route => {
        const request = route.request();
        const { pathname } = new URL(request.url());
        if (creation && pathname.startsWith('/api/creation/skills/')) {
            const chat = pathname.split('/').at(-1);
            const method = request.method();
            if (method === 'POST') {
                const { name, instructions } = request.postDataJSON();
                videoSkills.push({ id: 'custom', name, instructions });
                if (request.postDataJSON().apply !== false) videoSkillChoices.set(chat, 'custom');
            }
            if (method === 'PUT') videoSkillChoices.set(chat, request.postDataJSON().selected);
            calls.push({ type: 'creation-skill', method, chat });
            return route.fulfill({ json: { skills: videoSkills, selected: videoSkillChoices.get(chat) || '' } });
        }
        if (creation && pathname === '/api/sessions/saved-creation/history') {
            return route.fulfill({ json: { agent_id: 'creation-workflow', runs: [{ run_id: 'video',
                content: `\`\`\`video\n${creationVideoId}\n\`\`\`` }] } });
        }
        if (creation && pathname === '/api/sessions/saved-creation/content') {
            return route.fulfill({ json: { content: [[creationVideoId, 'First cut.webm'], [creationSecondVideoId, 'Final cut.webm']]
                .map(([reference_id, filename]) => ({ content_type: 'upload', reference_id, signed_url: creationVideoUrl,
                    metadata: { filename, mime_type: 'video/webm', is_generated: true } })) } });
        }
        if (pathname === '/api/product-tours') return route.fulfill({ json: { tours: [...tourRows.values()] } });
        if (pathname.startsWith('/api/product-tours/')) {
            const id = pathname.split('/').at(-1);
            const updated = new Date().toISOString();
            const row = { id, updated, ...request.postDataJSON() };
            if (!['skipped', 'completed'].includes(tourRows.get(id)?.status)) tourRows.set(id, row);
            calls.push({ type: 'tours', row, authorization: request.headers().authorization });
            return route.fulfill({ json: { updated } });
        }
        if (pathname === '/api/onboarding') {
            const body = request.postDataJSON();
            calls.push({ type: 'onboarding', body, authorization: request.headers().authorization });
            if (failedSetup) {
                failedSetup = false;
                return route.fulfill({ status: 503, json: { error: 'Workspace is temporarily unavailable' } });
            }
            if (body?.action === 'accept' || body?.action === 'preferences') {
                setup.preferences = body.preferences;
            }
            if (body?.action === 'accept') {
                setup.terms.acceptedAt = '2026-10-01T00:00:00Z';
            }
            if (body?.action === 'finish') setup.finished = true;
            return route.fulfill({ json: setup });
        }
        if (pathname === '/api/user-files') {
            const search = new URL(request.url()).searchParams.get('search') || '';
            const files = ['report.csv', 'notes.txt'].filter(name => name.includes(search))
                .map(name => ({ id: name, file_name: name, mime_type: 'text/plain', size_bytes: 256 }));
            return route.fulfill({ json: { files, storage: { used_bytes: 512, quota_bytes: 524288000 } } });
        }
        if (pathname === '/api/sandbox/artifacts/fixture-artifact') return route.fulfill({ json: { artifact: { download_url: 'https://preview.example.test/report.md' } } });
        if (pathname === '/api/sandbox/artifacts/fixture-saved-artifact') return route.fulfill({ json: { artifact: { download_url: 'https://preview.example.test/table.csv' } } });
        if (pathname === '/api/subscription/status') return route.fulfill({ json: { ok: true, summary: {
            plan_type: 'free', plan_name: 'Core', can_create_subscription: true, status_label: 'Free', limit_label: '50,000 tokens/day', plans: setup.plans,
            lifetime_usage: { input_tokens: 25, output_tokens: 100, total_tokens: 125 }, usage: {},
        } } });
        const sessionRows = [{ session_id: 'saved-chat', session_title: 'Saved conversation', created_at: 1780000000 }];
        if (creation) sessionRows.push({ session_id: 'saved-creation', session_title: 'Saved trailer', agent_id: 'creation-workflow' });
        if (pathname === '/api/sessions') return route.fulfill({ json: sessionRows });
        if (pathname === '/api/conversations/active') return route.fulfill({ json: { runs: [] } });
        if (pathname === '/api/sessions/page') return route.fulfill({ json: { sessions: sessionRows, next_cursor: null } });
        if (pathname === '/api/sessions/saved-chat/content') return route.fulfill({ json: { content: [
            ...(savedMedia ? [{ content_type: 'upload', reference_id: mediaId, signed_url: mediaUrl, metadata: { filename: 'generated-image.png' } }] : []),
            ...(savedArtifact ? [{ content_type: 'artifact', reference_id: 'fixture-saved-artifact', metadata: { filename: 'table.csv' } }] : []),
        ] } });
        if (reasoningResult && pathname === `/api/conversations/${reasoningResult.conversationId}/result`) {
            calls.push({ type: 'run-result' });
            if (calls.filter(call => call.type === 'run-result').length === 1) {
                return route.fulfill({ status: 503, json: { error: 'Result not ready' } });
            }
            return route.fulfill({ json: reasoningResult });
        }
        if (reasoningReconnect && pathname === '/api/sessions/saved-chat/history') return route.fulfill({ json: { runs: [
            { run_id: 'saved-run', content: 'Complete answer.', metadata: { activity_events: reasoningReplay } },
            { run_id: 'native-run', content: 'Native answer.', events: [
                { event: 'TeamRunContent', run_id: 'native-run', reasoning_content: 'Go' },
                { event: 'TeamReasoningContentDelta', run_id: 'native-run', reasoning_content: 'Go' },
                { event: 'TeamToolCallStarted', run_id: 'native-run', tool: { tool_name: 'inspect_native' } },
                { event: 'TeamRunCompleted', run_id: 'native-run', reasoning_content: 'GoGo' },
                { event: 'ReasoningStep', run_id: 'other-agent-run', reasoning_content: 'Read.' },
                { event: 'ReasoningStep', run_id: 'other-agent-run', reasoning_content: 'Read. Then check.' },
                { event: 'RunCompleted', run_id: 'other-agent-run', reasoning_content: 'Read. Then check.' },
                { event: 'RunCompleted', run_id: 'snapshot-only-run', agent_name: 'Other agent', reasoning_content: 'Completion only.' },
            ] },
        ] } });
        if (pathname === '/api/sessions/saved-chat/history') return route.fulfill({ json: { runs: [
            { run_id: 'saved-run', user_message: 'hello', input: { input_content: 'hello' }, content: savedMedia ? mediaReference : 'Saved answer', metadata: { activity_events: [
                { channel: 'agent_step', type: 'tool_start', name: 'web_search', invocation_id: 'saved-search', sequence: 2 },
                { channel: 'reasoning_step', step: '<think>Checking saved posts.</think>', sequence: 1 },
                { channel: 'agent_step', type: 'tool_end', name: 'web_search', invocation_id: 'saved-search', sequence: 3, tool: {
                    tool_output: JSON.stringify({ metadata: { kind: 'web_search_tool_output', state: 'ready',
                        inline: { links: [{ href: 'https://example.test/posts' }, { href: 'javascript:alert(1)' }] } } }),
                } },
                { channel: 'reasoning_step', step: 'Reviewing search results.', sequence: 4 },
            ] } },
            { run_id: 'legacy-run', content: 'Older answer', events: [
                { event: 'TeamToolCallStarted', tool: { tool_name: 'inspect_profile' } },
                { event: 'TeamToolCallCompleted', tool: { tool_name: 'inspect_profile', result: 'Profile checked.' } },
                { event: 'TeamReasoningStep', reasoning_content: 'Reading the older profile.\n' + 'Checking the saved profile details.\n'.repeat(24) },
            ] },
            { run_id: 'plain-run', user_message: 'Please keep the phrase Current message: exactly as written.', content: 'Plain answer' },
        ] } });
        if (pathname === '/api/deploy/projects') return route.fulfill({ json: { projects: [
            { site_id: 'site-fixture', project_name: 'Demo project', hostname: 'demo.example.test', deployment_id: 'v1' },
        ] } });
        if (pathname === '/api/deploy/files') return route.fulfill({ json: { files: [{ path: 'index.html', size: 220 }] } });
        if (pathname === '/api/deploy/file-content') return route.fulfill({ json: { content:
            '<h1 id="heading">Project preview</h1><script>parent.__previewExecuted = true</script>', is_binary: false } });
        return route.fulfill({ json: { ok: true } });
    });
    return { page, calls, errors, plans: setup.plans };
}

async function signIn(page) {
    const form = page.locator('#auth-panel-login');
    await form.getByLabel('Email', { exact: true }).fill(user.email);
    await form.getByLabel('Password', { exact: true }).fill('fixture-password');
    await form.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function clickComposerAction(scope, name) {
    const tools = scope.getByRole('button', { name: 'Compose tools', exact: true });
    if (await tools.isVisible() && await tools.getAttribute('aria-expanded') === 'false') await tools.click();
    await scope.getByRole('button', { name, exact: true }).click();
}

async function capture(page, name) {
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
    await page.screenshot({ path: path.join(screenshots, `${name}.png`), animations: 'disabled' });
}

test('layered export preserves key transparency, camera cuts, motion paths and timed captions', { timeout: 45000 }, async t => {
    const { page, errors } = await fixture(t, { finished: true, creation: true, reducedMotion: 'no-preference' });
    const mediaPage = await page.context().newPage();
    await mediaPage.route(origin + '/test-media.mjs', route => route.fulfill({
        path: path.join(root, 'node_modules/mediabunny/dist/bundles/mediabunny.min.mjs'), contentType: 'text/javascript',
    }));
    await mediaPage.route(origin + '/video-fixture', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await mediaPage.goto(origin + '/video-fixture');
    const samples = await mediaPage.evaluate(async () => {
        const media = await import('/test-media.mjs');
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 180;
        const ctx = canvas.getContext('2d');
        async function fixture(kind) {
            const output = new media.Output({ format: new media.WebMOutputFormat(), target: new media.BufferTarget() });
            const video = new media.CanvasSource(canvas, { codec: 'vp9', bitrate: 600000 });
            const audio = new media.AudioBufferSource({ codec: 'opus', bitrate: 64000 });
            output.addVideoTrack(video);
            output.addAudioTrack(audio);
            await output.start();
            const sound = new AudioBuffer({ length: 96000, sampleRate: 48000 });
            const samples = sound.getChannelData(0);
            for (let i = 0; i < samples.length; i++) {
                const t = i + (kind === 'angle' ? 9600 : 0);
                samples[i] = (.02 + .3 * Math.abs(Math.sin(t*t*.000000006)) ** 5) * Math.sin(t/10);
            }
            await audio.add(sound);
            audio.close();
            for (let i = 0; i < 30; i++) {
                ctx.fillStyle = { main: '#1111cc', angle: '#eeee22', overlay: '#00ff00' }[kind];
                ctx.fillRect(0, 0, 320, 180);
                if (kind === 'main') {
                    ctx.fillStyle = 'white';
                    ctx.fillRect(156 + 2*i, 86, 9, 9);
                    ctx.fillRect(254 - 2*i, 34, 14, 14);
                }
                if (kind === 'overlay') {
                    ctx.fillStyle = 'red';
                    ctx.fillRect(0, 0, 40, 40);
                }
                await video.add(i/15, 1/15);
            }
            video.close();
            await output.finalize();
            return new File([output.target.buffer], kind + '.webm', { type: 'video/webm' });
        }
        const files = {};
        for (const name of ['main','overlay','angle']) files[name] = Array.from(new Uint8Array(await (await fixture(name)).arrayBuffer()));
        return files;
    });
    await page.bringToFront();
    await page.goto(origin);
    await signIn(page);
    const body = Buffer.from(samples.main);
    await page.route(creationVideoUrl, route => route.fulfill({ body, contentType: 'video/webm', headers: { 'access-control-allow-origin': '*' } }));
    await page.route(backendOrigin + '/api/mic/dictate', route => {
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 });
        const payload = route.request().postDataJSON();
        assert.equal(route.request().headers().authorization, 'Bearer ' + token);
        assert.ok(payload.timed && payload.format === 'wav' && Buffer.from(payload.audio, 'base64').toString('ascii', 0, 4) === 'RIFF');
        return route.fulfill({ json: { segments: [{ start: .1, end: .6, text: 'Sample speech' }] } });
    });
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByText('Saved trailer', { exact: true }).click();
    await page.getByRole('button', { name: 'Content', exact: true }).click();
    const launch = page.getByRole('complementary', { name: 'Conversation content' }).getByRole('button', { name: 'Edit video' }).first();
    const click = key => page.click('[data-action="' + key + '"]');
    const tool = key => page.click('[data-tool="' + key + '"]');
    const job = async () => {
        await page.waitForFunction(() => document.querySelector('.ve-progress').hidden);
        return page.$eval('.ve-message', el => el.textContent);
    };
    const seek = time => page.$eval('.ve-track input', (el, value) => {
        el.value = value;
        el.dispatchEvent(new Event('input'));
    }, time);
    const add = async (kind, name) => {
        const [picker] = await Promise.all([page.waitForEvent('filechooser'), tool(kind)]);
        await picker.setFiles({ name: name + '.webm', mimeType: 'video/webm', buffer: Buffer.from(samples[name]) });
        await page.waitForFunction(() => !document.querySelector('.ve-head input[aria-busy]'));
        assert.equal(await page.$eval('.ve-message', el => el.textContent), '');
    };
    const open = async () => {
        await launch.click();
        await page.getByLabel('Edited video preview').waitFor();
    };
    await open();
    await click('Motion');
    const bounds = await (await page.$('.ve-stage canvas')).boundingBox();
    const scale = Math.min(bounds.width/320,bounds.height/180);
    const point = (x,y) => [bounds.x+bounds.width/2+(x-160)*scale,bounds.y+bounds.height/2+(y-90)*scale];
    await page.mouse.click(...point(160,90));
    await tool('boxMode');
    await page.mouse.move(...point(249,29));
    await page.mouse.down();
    await page.mouse.move(...point(274,54), { steps: 5 });
    await page.waitForSelector('.ve-lens', { state: 'visible' });
    await page.mouse.up();
    assert.equal(await page.locator('.ve-markers span').count(), 2);
    await tool('follow');
    assert.match(await job(), /2 attached/);
    await click('Text');
    await tool('transcribe');
    assert.match(await job(), /captions added/);
    assert.equal(await page.$eval('.ve-fields textarea', el => el.value), 'Sample speech');
    await click('Tracks');
    await add('sound', 'main');
    await add('overlay', 'overlay');
    assert.ok(await page.$('[data-tool="key"]'), JSON.stringify([errors, await page.$eval('.video-editor', el => el.innerText)]));
    await tool('key');
    assert.equal(await page.locator('.ve-layers button').count(), 2);
    await seek(.5);
    await click('split');
    assert.equal(await page.locator('.ve-layers button').count(), 3);
    assert.equal(await page.locator('.ve-clips button').count(), 1);
    await click('undo');
    await click('Cameras');
    await add('angle', 'angle');
    assert.match(await page.$eval('.ve-alignment', el => el.textContent), /Synced/);
    await tool('sync');
    assert.match(await job(), /1 of 1 cameras aligned/);
    assert.ok(Math.abs(await page.$eval('[aria-label="Camera 2 offset (s)"]', el => el.valueAsNumber) - .2) < .02);
    await seek(1);
    await page.focus('.video-editor');
    await page.keyboard.press('2');
    await page.waitForSelector('[data-angle="1"][aria-pressed=true]');
    await seek(1.7);
    await page.focus('.video-editor');
    await page.keyboard.press('1');
    await page.waitForSelector('[data-angle="0"][aria-pressed=true]');
    await capture(page, 'video-editor-angles');
    await page.keyboard.press('Escape');
    await open();
    assert.equal(await page.locator('.ve-layers button').count(), 4);
    assert.equal(await page.locator('.ve-layers [data-kind=camera]').count(), 2);
    assert.equal(await page.locator('.ve-cues button').count(), 3);
    const [download] = await Promise.all([page.waitForEvent('download'), click('export')]);
    await mediaPage.bringToFront();
    const frames = await mediaPage.evaluate(async bytes => {
        const media = await import('/test-media.mjs');
        const input = new media.Input({ source: new media.BlobSource(new Blob([new Uint8Array(bytes)])), formats: media.ALL_FORMATS });
        const sink = new media.CanvasSink(await input.getPrimaryVideoTrack());
        const pixels = [];
        for (const time of [.25, 1.5, 1.85]) {
            const ctx = (await sink.getCanvas(time)).canvas.getContext('2d');
            const pixel = (x,y) => Array.from(ctx.getImageData(x,y,1,1).data);
            // The tracked white title should move with the square even after a camera cut.
            const strip = ctx.getImageData(0, 65, 320, 20).data;
            const letters = [];
            for (let i = 0; i < strip.length; i += 4) {
                if (Math.min(strip[i], strip[i + 1], strip[i + 2]) > 175) letters.push(i / 4 % 320);
            }
            const second = ctx.getImageData(0, 13, 320, 20).data;
            const object = [];
            for (let i = 0; i < second.length; i += 4) {
                if (Math.min(second[i], second[i+1], second[i+2]) > 175) object.push(i / 4 % 320);
            }
            const center = xs => xs.reduce((sum, x) => sum+x, 0) / xs.length;
            pixels.push([pixel(10,10), pixel(240,130), center(letters), center(object)]);
        }
        input.dispose();
        return pixels;
    }, Array.from(fs.readFileSync(await download.path())));
    assert.ok(frames.every(([red]) => red[0] > 210 && red[1] < 45), JSON.stringify(frames));
    assert.ok(frames[0][1][2] > 150 && frames[1][1][1] > 185, JSON.stringify(frames));
    assert.ok(frames[2][1][2] > 150 && frames[2][1][1] < 100, JSON.stringify(frames));
    assert.ok(frames[1][2] - frames[0][2] > 25, JSON.stringify(frames));
    assert.ok(frames[0][3] - frames[1][3] > 25, JSON.stringify(frames));
    assert.deepEqual(errors, []);
});

test('offline audio keeps its level through fade cuts and seeks', async t => {
    const { page } = await fixture(t, { finished: true });
    await page.goto(origin);
    const levels = await page.evaluate(async () => {
        const { newClip, split } = await import('/src/creation/editor/video-timeline.mjs');
        const { mix } = await import('/src/creation/editor/video-render.mjs');
        const clips = [{ ...newClip('a', 8), fadeIn: 4, fadeOut: 4 }];
        for (const time of [2, 3, 6, 7]) split(clips, time);
        async function render(offset) {
            const context = new OfflineAudioContext(1, 8000 * (8 - offset), 8000);
            const audio = context.createBuffer(1, 64000, 8000);
            audio.getChannelData(0).fill(1);
            mix(context, { clips, tracks: [] }, new Map([['a', { audio }]]), offset);
            const samples = (await context.startRendering()).getChannelData(0);
            return Array.from({ length: 8 - offset }, (_, i) => samples[8000 * i]);
        }
        return [await render(0), await render(1)];
    });
    const expected = [0, .25, .5, .75, 1, .75, .5, .25];
    levels.forEach((samples, offset) => {
        assert.equal(samples.length, expected.length - offset);
        samples.forEach((sample, i) => assert.ok(Math.abs(sample - expected[i + offset]) < 1e-6));
    });
});

test('Video editor shares cuts between saved Content and AI review and exports a playable file', async t => {
    const { page, errors } = await fixture(t, { finished: true, creation: true });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByText('Saved trailer', { exact: true }).click();
    await page.getByRole('button', { name: 'Open in Creation Workspace' }).click();
    const review = page.locator('.creation-review');
    await review.getByLabel('Frame note').fill('Keep this note');
    const editorScripts = [];
    page.on('response', response => {
        const url = new URL(response.url());
        if (url.origin === origin && url.pathname.endsWith('.js')) editorScripts.push(response);
    });
    await review.getByRole('button', { name: 'Edit video' }).click();
    const editor = page.getByRole('dialog', { name: 'Video editor' });
    const clips = editor.locator('.ve-clips button');
    await editor.getByLabel('Edited video preview').waitFor();
    if (process.env.TEST_DESKTOP_FLOW_URL) {
        const scripts = await Promise.all(editorScripts.map(script => script.body()));
        const bytes = scripts.reduce((sum, body) => sum + body.length, 0);
        t.diagnostic(`Video editor opened with ${bytes} additional JS bytes`);
        assert.ok(bytes > 0 && bytes < 550_000, 'Keep optional video tools out of editor startup');
        assert.ok(!editorScripts.some(script => /video-(export|analysis|sync)-/.test(script.url())));
    }
    await editor.locator('[data-action=grid]').click();
    await editor.locator('.ve-guides').waitFor();
    await editor.locator('[data-action=focus]').click();
    assert.equal(await editor.locator('.ve-settings').isVisible(), false);
    await editor.locator('[data-action=focus]').click();
    await editor.locator('[data-action=snap]').click();
    assert.equal(await editor.locator('[data-action=snap]').getAttribute('aria-pressed'), 'false');
    await editor.locator('[data-action=fit]').click();
    await editor.getByRole('button', { name: 'Duplicate clip' }).click();
    assert.equal(await clips.count(), 2);
    await page.keyboard.press('Control+z');
    assert.equal(await clips.count(), 1);
    await page.keyboard.press('Control+Shift+z');
    assert.equal(await clips.count(), 2);
    await capture(page, 'video-editor-wide');
    await page.setViewportSize({ width: 820, height: 900 });
    await capture(page, 'video-editor-tablet');
    assert.equal(await editor.evaluate(el => el.scrollWidth > el.clientWidth), false);
    await page.setViewportSize({ width: 1440, height: 900 });
    const [download] = await Promise.all([page.waitForEvent('download'), editor.getByLabel('Export video').click()]);
    const bytes = fs.readFileSync(await download.path());
    const duration = await page.evaluate(async encoded => {
        const video = document.createElement('video');
        video.src = 'data:video/' + (encoded.mp4 ? 'mp4' : 'webm') + ';base64,' + encoded.data;
        await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = reject; });
        return video.duration;
    }, { data: bytes.toString('base64'), mp4: download.suggestedFilename().endsWith('.mp4') });
    assert.ok(duration > 1.5 * await review.locator('video').evaluate(video => video.duration));
    await page.keyboard.press('Escape');
    await editor.waitFor({ state: 'detached' });
    assert.equal(await review.getByLabel('Frame note').inputValue(), 'Keep this note');
    await page.getByRole('button', { name: 'Content', exact: true }).click();
    await page.getByRole('dialog', { name: 'Content', exact: true }).getByText('Final cut.webm', { exact: true }).locator('..').getByRole('button', { name: 'Edit video' }).click();
    await editor.getByLabel('Edited video preview').waitFor();
    assert.equal(await clips.count(), 2);
    await editor.getByRole('button', { name: /Back$/ }).click();
    assert.deepEqual(errors, []);
});

async function checkPendingSkill(page, form) {
    const gate = Promise.withResolvers();
    const path = backendOrigin + '/api/creation/skills/*';
    const failSave = async route => {
        await gate.promise;
        await route.fulfill({ status: 503, json: { error: 'Save unavailable' } });
    };
    await page.route(path, failSave);
    const fields = form.locator('input[name=name], textarea[name=instructions]');
    const values = () => fields.evaluateAll(nodes => nodes.map(node => node.value));
    const before = await values();
    const save = form.getByRole('button', { name: 'Save skill' });
    await save.click();
    try {
        assert.deepEqual(await fields.evaluateAll(nodes => nodes.map(node => node.disabled)), [true, true]);
    } finally {
        gate.resolve();
    }
    await form.locator('input[name=name]:enabled').waitFor();
    assert.deepEqual(await values(), before);
    await page.unroute(path, failSave);
}

test('Account and workspaces open without distortion overlays', async t => {
    const { page } = await fixture(t, { finished: true, creation: true, reducedMotion: 'no-preference' });
    await page.goto(origin);
    await signIn(page);
    await page.evaluate(() => {
        window.openingWaveSeen = false;
        new MutationObserver(records => {
            for (const record of records) {
                if ([...record.addedNodes].some(node => node instanceof Element && node.matches('.surface-wave'))) {
                    window.openingWaveSeen = true;
                }
            }
        }).observe(document.body, { childList: true, subtree: true });
    });
    for (const name of ['Account', 'Coder Workspace', 'Creation Workspace']) {
        const creation = name === 'Creation Workspace';
        await page.getByRole('button', { name: name === 'Account' ? 'Profile' : name, exact: true }).click();
        const panel = page.getByRole(creation ? 'main' : 'dialog', { name, exact: true });
        await panel.waitFor();
        await page.evaluate(async () => {
            for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
        });
        assert.equal(await page.evaluate(() => window.openingWaveSeen), false, name);
        if (!creation) {
            await page.keyboard.press('Escape');
            await panel.waitFor({ state: 'hidden' });
        }
    }
});

test('Creation Workspace sends video jobs and reviews frames on desktop', async t => {
    const { page, calls, errors } = await fixture(t, { width: 1536, height: 864, finished: true, creation: true, reducedMotion: 'no-preference' });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    const launch = home.getByRole('button', { name: 'Creation Workspace', exact: true });
    const studio = page.getByRole('main', { name: 'Creation Workspace' });
    await page.evaluate(() => {
        const supported = !!document.createElement('canvas').getContext('webgl2');
        window.creationWaveSeen = !supported;
        window.resetCreationWave = () => { window.creationWaveSeen = !supported; };
        if (!supported) return;
        const { drawArrays } = WebGL2RenderingContext.prototype;
        WebGL2RenderingContext.prototype.drawArrays = function (...args) {
            drawArrays.apply(this, args);
            if (window.creationWaveSeen || !this.canvas.closest('.creation-wave') || this.getParameter(this.FRAMEBUFFER_BINDING)) return;
            const pixels = new Uint8Array(this.drawingBufferWidth * this.drawingBufferHeight * 4);
            this.readPixels(0, 0, this.drawingBufferWidth, this.drawingBufferHeight, this.RGBA, this.UNSIGNED_BYTE, pixels);
            window.creationWaveSeen = pixels.some((channel, index) => index % 4 === 3 && channel > 0);
        };
    });
    const homeComposer = home.getByRole('textbox', { name: 'Message', exact: true });
    await homeComposer.fill('An unfinished brief');
    assert.ok((await launch.boundingBox()).y > (await home.getByRole('button', { name: 'Computer Workspace' }).boundingBox()).y);
    await launch.focus();
    await page.keyboard.press('Enter');
    await studio.getByRole('heading', { name: 'Creation Workspace' }).waitFor();
    await page.locator('.creation-wave').waitFor({ state: 'detached' });
    assert.equal(await home.isVisible(), false);
    const composer = studio.getByRole('textbox', { name: 'Message', exact: true });
    const preview = studio.locator('.creation-desktop-viewer');
    const composerBounds = await studio.getByRole('form', { name: 'Conversation composer' }).boundingBox();
    assert.ok(Math.abs(composerBounds.x + composerBounds.width / 2 - 768) < 2);
    assert.ok(Math.abs(composerBounds.y + composerBounds.height / 2 - 432) < 2);
    await studio.getByText('What shall we').waitFor();
    assert.equal(await studio.getByRole('button', { name: 'Creation Workspace', exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await composer.inputValue(), 'An unfinished brief');
    await studio.getByRole('button', { name: 'Close viewer' }).click();
    await launch.waitFor();
    assert.equal(await homeComposer.inputValue(), 'An unfinished brief');
    await launch.click();
    await composer.fill('');
    await page.locator('.creation-wave').waitFor({ state: 'detached' });
    await capture(page, 'creation-desktop-empty');
    assert.equal(await composer.getAttribute('placeholder'), 'Describe a video or edit…');
    await studio.getByRole('button', { name: 'Add canvas note' }).click();
    await studio.getByLabel('Canvas note', { exact: true }).fill('Private reminder');
    assert.ok(await composer.isVisible());
    const handle = studio.getByRole('button', { name: 'Move note', exact: true });
    const before = await handle.boundingBox();
    await handle.press('ArrowRight');
    assert.equal((await handle.boundingBox()).x, before.x + 12);
    await studio.getByRole('button', { name: 'Remove note' }).click();
    await studio.getByRole('button', { name: 'Configure memory and plugins' }).click();
    await studio.getByRole('switch', { name: 'Memory' }).waitFor();
    await page.keyboard.press('Escape');
    await composer.fill('My first shot');
    await preview.getByRole('button', { name: 'Ideas' }).click();
    const opening = preview.getByRole('button', { name: /Cinematic opening/ });
    await opening.focus();
    await page.keyboard.press('Enter');
    assert.match(await composer.inputValue(), /^My first shot\nCreate a 15-second cinematic opening/);
    assert.ok(await composer.evaluate(input => input === document.activeElement && input.selectionStart === input.value.length));
    assert.equal(calls.some(call => call.event === 'send_message'), false);

    const skillsButton = preview.getByRole('button', { name: 'Video skills' });
    const reader = preview.getByRole('region', { name: 'Video skill' });
    await skillsButton.click();
    const skillSearch = preview.getByRole('searchbox', { name: 'Find a skill' });
    await skillSearch.fill('edit');
    await preview.getByRole('button', { name: 'Editing', exact: true }).click();
    await reader.getByText('Review cuts and pacing.').waitFor();
    await reader.getByRole('button', { name: 'Use in this chat' }).click();
    await reader.getByRole('button', { name: 'In use' }).waitFor();
    await reader.getByRole('button', { name: '← Back' }).click();
    await skillsButton.click();
    await preview.getByRole('button', { name: '+ New skill' }).click();
    await reader.getByLabel('Name', { exact: true }).fill('Brand pacing');
    await reader.getByLabel(/Instructions/).fill('Use long holds on product shots.');
    await reader.getByRole('button', { name: '← Back' }).click();
    await skillsButton.click();
    await preview.getByRole('button', { name: '+ New skill' }).click();
    assert.equal(await reader.getByLabel('Name', { exact: true }).inputValue(), 'Brand pacing');
    assert.equal(await reader.getByLabel(/Instructions/).inputValue(), 'Use long holds on product shots.');
    await checkPendingSkill(page, reader);
    await reader.getByRole('button', { name: 'Save skill' }).click();
    await reader.getByRole('heading', { name: 'Brand pacing' }).waitFor();
    await reader.getByRole('button', { name: 'Use in this chat' }).click();
    await reader.getByRole('button', { name: 'In use' }).waitFor();
    await reader.getByRole('button', { name: '← Back' }).click();
    await preview.getByRole('button', { name: 'Ideas' }).click();
    await preview.getByRole('button', { name: 'Expand viewer' }).click();
    await studio.getByRole('dialog', { name: 'Creation Workspace' }).waitFor();
    await page.waitForFunction(() => document.querySelector('.creation-desktop-viewer').getBoundingClientRect().width > 1400);
    assert.equal(await studio.locator('.conversation-composer-slot').getAttribute('inert'), '');
    await preview.getByRole('button', { name: /Product reveal/ }).click();
    assert.match(await composer.inputValue(), /The product is $/);
    assert.ok(await composer.evaluate(input => input === document.activeElement));
    await preview.getByRole('button', { name: 'Ideas' }).click();
    await preview.getByRole('button', { name: 'Expand viewer' }).click();
    await page.keyboard.press('Escape');
    await preview.getByRole('button', { name: 'Expand viewer' }).waitFor();

    await composer.fill('Make a vertical launch trailer');
    await composer.press('Enter');
    const cloud = studio.locator('.thought');
    await cloud.waitFor();
    assert.equal(await composer.isVisible(), false);
    assert.ok(await cloud.evaluate(node => node.getAnimations().length > 0));
    await page.screenshot({ path: path.join(screenshots, 'creation-morph.png'), animations: 'allow' });
    await cloud.evaluate(node => Promise.allSettled(node.getAnimations().map(animation => animation.finished)));
    await capture(page, 'creation-thought');
    await preview.getByRole('button', { name: 'Content', exact: true }).click();
    const folder = studio.getByRole('dialog', { name: 'Content', exact: true });
    await folder.getByText('Generated Video', { exact: true }).waitFor();
    assert.equal(await folder.getByRole('link', { name: 'Open file' }).getAttribute('href'), creationVideoUrl);
    await page.keyboard.press('Escape');
    await preview.getByRole('button', { name: 'Video Canvas' }).click();
    const draw = preview.getByRole('button', { name: 'Draw' });
    await draw.waitFor();
    const sent = calls.find(call => call.event === 'send_message' && call.body.message === 'Make a vertical launch trailer').body;
    assert.equal(sent.agent_mode, 'creation');
    assert.ok(calls.some(call => call.type === 'creation-skill' && call.chat === sent.conversationId && call.method === 'POST'));
    await draw.click();
    const overlay = await preview.locator('.creation-video-frame svg').boundingBox();
    await page.mouse.move(overlay.x + overlay.width * .25, overlay.y + overlay.height * .35);
    await page.mouse.down();
    await page.mouse.move(overlay.x + overlay.width * .6, overlay.y + overlay.height * .65, { steps: 4 });
    await page.mouse.up();
    await preview.locator('polyline[points*=","]').waitFor();
    await preview.getByLabel('Frame note').fill('Move the title up');
    await preview.getByRole('button', { name: 'Add to message' }).click();
    assert.equal(await composer.inputValue(), '');
    await studio.getByTitle('At 0.000 s: Move the title up').click();
    await preview.locator('polyline[points*=","]').waitFor();
    await preview.getByLabel('Frame note').fill('Move the title up slightly');
    await preview.getByRole('button', { name: 'Update note' }).click();
    assert.equal(await studio.locator('.canvas-chip').count(), 1);
    await composer.fill('Keep the font size');
    await composer.press('Enter');
    await studio.getByRole('button', { name: 'Activity', exact: true }).click();
    await studio.locator('.conversation-response').getByText('Fixture', { exact: false }).waitFor();
    const revision = calls.findLast(call => call.event === 'send_message');
    assert.equal(revision.body.displayMessage, 'Keep the font size');
    const [note] = JSON.parse(revision.body.message.split('):\n').at(-1));
    assert.equal(note.artifactId, creationVideoId);
    assert.equal(note.comment, 'Move the title up slightly');
    assert.ok(note.strokes[0].length > 1 && note.strokes[0].every(point => point.every(axis => axis >= 0 && axis <= 1)));
    await capture(page, 'creation-desktop-review');
    await studio.getByRole('button', { name: 'Activity', exact: true }).click();
    await studio.getByRole('button', { name: 'Ask Aetheria' }).click();
    await composer.fill('Preserve this draft');
    await page.evaluate(() => window.resetCreationWave());
    await studio.getByRole('button', { name: 'Close viewer' }).click();
    const conversation = page.getByRole('main', { name: 'Aetheria conversation' });
    const reopen = conversation.getByRole('button', { name: 'Creation Workspace', exact: true });
    await reopen.waitFor();
    await page.waitForFunction(() => window.creationWaveSeen);
    await page.locator('.creation-wave').waitFor({ state: 'detached' });
    assert.equal(await reopen.evaluate(button => button === document.activeElement), true);
    await reopen.click();
    assert.equal(await composer.inputValue(), 'Preserve this draft');
    await studio.getByRole('button', { name: 'Creation Workspace', exact: true }).click();
    await conversation.getByRole('button', { name: 'Video Canvas', exact: true }).click();
    await preview.getByRole('button', { name: 'Draw' }).waitFor();
    assert.deepEqual(errors, []);
});

test('Creation restores rejected prompts and lets the user stop from the thought cloud', async t => {
    let run, publish;
    const ready = Promise.withResolvers();
    let cancelled = false;
    const { page, errors } = await fixture(t, { finished: true, creation: true, onChat({ body, receipt, emit }) {
        publish = emit;
        if (run) ready.resolve();
        if (!run) receipt({ accepted: false, message: 'Already running' });
        else receipt({});
        run = { conversationId: body.conversationId, messageId: body.id };
        return true;
    } });
    await page.route(backendOrigin + '/api/conversations/*/cancel', route => {
        assert.deepEqual(route.request().postDataJSON(), { messageId: run.messageId });
        cancelled = true;
        return route.fulfill({ status: 202, json: { ...run, accepted: true } });
    });
    await page.route(backendOrigin + '/api/conversations/*/view?*', route => route.fulfill({
        json: { ...run, status: cancelled ? 'cancelled' : 'running', content: 'Draft answer' },
    }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Creation Workspace', exact: true }).click();
    const studio = page.getByRole('main', { name: 'Creation Workspace' });
    const input = studio.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('Sketch a scene');
    await input.press('Enter');
    await studio.getByText('Already running', { exact: true }).waitFor();
    assert.equal(await input.inputValue(), 'Sketch a scene');
    await input.press('Enter');
    await studio.locator('.thought-dots').waitFor();
    await ready.promise;
    const { messageId: id, conversationId } = run;
    publish('conversation_title', { conversationId, title: 'Sunrise over Kyoto' });
    publish('agent_step', { id, type: 'tool_start', tool: { tool_name: 'browser_control', tool_args: { action: 'scroll' } } });
    const cloud = studio.locator('.thought');
    await cloud.getByText('Sunrise over Kyoto').waitFor();
    await cloud.getByText('Scrolling').waitFor();
    publish('agent_step', { id: 'old-turn', type: 'tool_start', name: 'export_video' });
    await capture(page, 'creation-thinking');
    assert.equal(await cloud.locator('small').innerText(), 'Scrolling');
    await studio.locator('.thought').click();
    await studio.locator('.conversation-scroll').waitFor();
    await studio.getByRole('button', { name: 'Stop', exact: true }).click();
    await studio.getByText('Response stopped.', { exact: true }).waitFor();
    assert.equal(await studio.locator('.thought-dots').isVisible(), false);
    assert.deepEqual(errors, []);
});

test('Creation keeps local files, notes and all chat types accessible in reduced motion', async t => {
    const { page, errors } = await fixture(t, { width: 920, height: 700, finished: true, creation: true });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    await home.getByRole('button', { name: 'Window controls' }).click();
    await home.getByRole('button', { name: 'Toggle Theme' }).click();
    await home.getByRole('button', { name: 'Creation Workspace', exact: true }).click();
    const studio = page.getByRole('main', { name: 'Creation Workspace' });
    await studio.locator('.creation-board').dblclick({ position: { x: 40, y: 40 } });
    const note = studio.getByLabel('Canvas note', { exact: true });
    await note.fill('Local only');
    await studio.getByRole('button', { name: 'View chat history' }).click();
    await page.getByText('Saved trailer', { exact: true }).waitFor();
    assert.deepEqual(await page.locator('.history-session:visible').evaluateAll(nodes => nodes.map(n => n.dataset.historyId)),
        ['saved-creation', 'saved-chat']);
    await page.getByRole('button', { name: 'Close Chats' }).click();
    assert.equal(await note.inputValue(), 'Local only');
    await studio.locator('input[type=file]').setInputFiles(path.join(__dirname, 'fixtures', 'creation-review.webm'));
    await studio.getByRole('button', { name: 'Content', exact: true }).click();
    await studio.getByRole('dialog', { name: 'Content', exact: true }).getByText('creation-review.webm', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await studio.getByRole('button', { name: 'Remove creation-review.webm' }).click();
    await capture(page, 'creation-light-note');
    const input = studio.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('Make a vertical launch trailer');
    await input.press('Enter');
    const thought = studio.locator('.thought');
    await thought.waitFor();
    assert.equal(await thought.evaluate(node => node.getAnimations().length), 0);
    await capture(page, 'creation-light-cloud');
    await thought.click();
    await input.waitFor();
    assert.deepEqual(errors, []);
});

test('Creation mobile canvas expands live activity into normal chat and reverses on pet taps', async t => {
    let finish;
    const searching = Promise.withResolvers();
    const { page, errors } = await fixture(t, { width: 390, height: 844, hasTouch: true, finished: true,
        creation: true, reducedMotion: 'no-preference', onChat({ body, receipt, emit }) {
            receipt({});
            const { id, conversationId } = body;
            emit('reasoning_step', { id, step: 'Planning a slow push toward the ridge. The first light will reveal the valley below.' });
            searching.resolve(() => emit('agent_step', { id, type: 'tool_start', tool_call_id: 'stock',
                tool: { tool_name: 'search_stock_video', tool_args: { query: 'private argument' } } }));
            finish = () => {
                emit('agent_step', { id, type: 'tool_end', name: 'search_stock_video', tool_call_id: 'stock' });
                emit('media_generated', { id, conversationId, artifactId: creationVideoId, mediaType: 'video',
                    mediaUrl: creationVideoUrl, creationRevision: 'v1' });
                emit('response', { id, content: 'Your sunrise sequence is ready. The camera glides over the ridge as the mist clears.\n\n```video\n' + creationVideoId + '\n```', streaming: true });
                emit('response', { id, done: true });
            };
            return true;
        } });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    await home.getByRole('button', { name: 'Workspace sidebar' }).tap();
    await home.getByRole('button', { name: 'Creation Workspace', exact: true }).tap();
    const studio = page.getByRole('main', { name: 'Creation Workspace' });
    const input = studio.getByRole('textbox', { name: 'Message', exact: true });
    await input.waitFor();
    await page.locator('.creation-wave').waitFor({ state: 'detached' });
    await capture(page, 'creation-phone-start');
    const pet = studio.locator('.creation-pet');
    const pos = await pet.boundingBox();
    assert.ok(Math.abs(pos.x + pos.width / 2 - 195) < 2);
    await studio.getByRole('button', { name: 'Add canvas note' }).tap();
    await studio.getByLabel('Canvas note', { exact: true }).fill('Use natural light');
    await capture(page, 'creation-phone-notes');
    assert.ok(await input.isVisible());
    await input.fill('Film a sunrise over misty mountains');
    await studio.getByRole('button', { name: 'Send message' }).tap();
    const pill = studio.locator('.creation-progress');
    const pane = studio.locator('.conversation-scroll');
    await pill.getByText('Thinking').waitFor();
    const search = await searching.promise;
    search();
    await pill.getByText('Searching stock footage').waitFor();
    assert.ok(!(await pill.innerText()).includes('private argument'));
    assert.ok((await pet.boundingBox()).y < (await pill.boundingBox()).y);
    assert.equal(await pane.isVisible(), false);
    await capture(page, 'creation-phone-thinking');
    await pill.tap();
    await page.waitForFunction(() => document.querySelector('.conversation-scroll[data-spreading]'));
    await page.screenshot({ path: path.join(screenshots, 'creation-phone-wave.png'), animations: 'allow' });
    await pet.tap();
    await studio.locator('.creation-progress:not([data-spreading])').waitFor();
    await pill.tap();
    await studio.locator('.conversation-scroll:not([data-spreading])').waitFor();
    assert.equal(await pill.isVisible(), false);
    await studio.locator('.reasoning-summary').tap();
    await studio.getByText(/Planning a slow push/).waitFor();
    finish();
    await pane.getByText(/Your sunrise sequence/).waitFor();
    await capture(page, 'creation-phone-reasoning');
    await studio.locator('.reasoning-summary').tap();
    await studio.locator('.reasoning-disclosure').evaluate(el => Promise.allSettled(el.getAnimations({ subtree: true })
        .filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished)));
    await capture(page, 'creation-phone-output');
    await pet.tap();
    await pill.getByText('Your sunrise sequence is ready.').waitFor();
    await studio.locator('.creation-progress:not([data-spreading])').waitFor();
    await capture(page, 'creation-phone-result');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const [width, height] of [[320, 568], [430, 932], [844, 390], [768, 1024]]) {
        await page.setViewportSize({ width, height });
        await pill.tap();
        await pane.waitFor();
        assert.equal(await pane.getAttribute('data-spreading'), null);
        await capture(page, 'creation-output-' + width);
        assert.ok(await studio.evaluate(el => el.scrollWidth <= el.clientWidth));
        assert.ok(await pane.evaluate(el => el.clientHeight > 100 && el.scrollWidth <= el.clientWidth));
        await pet.tap();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await studio.getByRole('button', { name: 'Content', exact: true }).tap();
    await studio.getByText('Generated Video', { exact: true }).waitFor();
    await studio.getByRole('button', { name: 'Close Content' }).tap();
    await pill.tap();
    await input.fill('Change the framing');
    await studio.getByRole('button', { name: 'Send message' }).tap();
    await studio.locator('.conversation-user-message').getByText('Change the framing').waitFor();
    assert.equal(await pill.isVisible(), false);
    await pet.tap();
    await pill.getByText('Thinking').waitFor();
    assert.deepEqual(errors, []);
});

test('Creation Workspace adds a mobile Work menu and expanding Skills sheet', async t => {
    const { page, calls, errors } = await fixture(t, { width: 320, height: 568, finished: true, creation: true, hasTouch: true });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    await home.getByRole('button', { name: 'Window controls' }).click();
    await home.getByRole('button', { name: 'Toggle Theme' }).click();
    await home.getByRole('button', { name: 'Workspace sidebar' }).tap();
    const shortcut = home.getByRole('button', { name: 'Creation Workspace', exact: true });
    assert.equal(await shortcut.locator('[data-home-icon="creation"]').count(), 1);
    await shortcut.tap();
    const studio = page.getByRole('main', { name: 'Creation Workspace' });
    assert.equal(await studio.getAttribute('data-theme'), 'light');
    assert.equal(await page.locator('.creation-wave canvas').count(), 0);
    const composer = studio.getByRole('textbox', { name: 'Message', exact: true });
    const opener = studio.getByRole('button', { name: 'Work', exact: true });
    const menu = studio.getByRole('group', { name: 'Creation work' });
    const viewer = page.getByRole('dialog', { name: 'Video Canvas', exact: true });
    const sheet = page.locator('.mobile-creation-viewer[data-view="skills"]');
    const preview = viewer.getByRole('region', { name: 'Preview' });
    await composer.fill('Keep this draft');
    const launchBounds = await opener.boundingBox();
    const sendBounds = await studio.getByRole('button', { name: 'Send message' }).boundingBox();
    assert.ok(launchBounds.y + launchBounds.height < sendBounds.y);
    assert.ok(launchBounds.x + launchBounds.width <= 320);
    const pill = await studio.getByRole('button', { name: 'Close Creation Workspace' }).boundingBox();
    assert.ok(Math.abs(pill.x + pill.width / 2 - 160) < 2);
    assert.equal(await composer.getAttribute('placeholder'), 'Describe a video…');
    assert.equal(await viewer.count(), 0);
    await capture(page, 'creation-mobile-composer');
    const kinetic = studio.getByRole('button', { name: /Kinetic typography/ });
    assert.equal(await kinetic.evaluate(button => button.parentElement.getAnimations({ subtree: true }).length), 0);
    await kinetic.tap();
    assert.match(await composer.inputValue(), /^Keep this draft\nAnimate the words/);
    await composer.fill('Keep this draft');
    await opener.tap();
    assert.equal(await menu.getByRole('button', { name: 'Video Canvas', exact: true }).count(), 0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await menu.getByRole('button', { name: 'Skills', exact: true }).tap();
    await sheet.getByRole('button', { name: 'Editing', exact: true }).waitFor();
    await page.waitForFunction(() => {
        const dialog = document.querySelector('dialog[data-view="skills"]');
        return dialog && getComputedStyle(dialog).transform === 'matrix(1, 0, 0, 1, 0, 0)';
    });
    const compact = await sheet.boundingBox();
    assert.ok(compact.height < 450 && compact.y + compact.height === 568);
    assert.equal(await sheet.evaluate(dialog => getComputedStyle(dialog).borderRadius), '0px');
    const addSkill = sheet.getByRole('button', { name: 'Add skill', exact: true });
    const titleBounds = await sheet.getByRole('heading', { name: 'Skills', exact: true }).boundingBox();
    const addBounds = await addSkill.boundingBox();
    assert.ok(addBounds.x >= titleBounds.x + titleBounds.width && addBounds.x - titleBounds.x - titleBounds.width <= 10);
    await capture(page, 'creation-mobile-skills');
    await addSkill.tap();
    await sheet.getByRole('heading', { name: 'New skill' }).waitFor();
    await sheet.getByLabel('Name', { exact: true }).fill('Draft skill');
    await sheet.getByLabel('Instructions').fill('Keep these instructions.');
    await sheet.getByRole('button', { name: 'Back to skills' }).tap();
    await addSkill.tap();
    assert.equal(await sheet.getByLabel('Name', { exact: true }).inputValue(), 'Draft skill');
    assert.equal(await sheet.getByLabel('Instructions').inputValue(), 'Keep these instructions.');
    await checkPendingSkill(page, sheet);
    await sheet.getByRole('button', { name: 'Back to skills' }).tap();
    assert.equal(await addSkill.evaluate(button => button === document.activeElement), true);
    await sheet.getByRole('button', { name: 'Editing', exact: true }).tap();
    await sheet.getByText('Review cuts and pacing.', { exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('dialog[data-view="skills"]')?.getBoundingClientRect().top < 2);
    const full = await sheet.boundingBox();
    assert.ok(full.y < 2 && full.height >= 566);
    assert.equal(calls.some(call => call.type === 'creation-skill' && call.method === 'PUT'), false);
    await sheet.getByRole('button', { name: 'Use in this chat' }).tap();
    await sheet.getByRole('button', { name: 'In use' }).waitFor();
    await capture(page, 'creation-mobile-skill-detail');
    await sheet.getByRole('button', { name: 'Back to skills' }).tap();
    await sheet.getByRole('button', { name: 'Editing In use' }).waitFor();
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'hidden' });
    assert.equal(await opener.evaluate(button => button === document.activeElement), true);
    assert.equal(await composer.inputValue(), 'Keep this draft');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await studio.locator('input[type="file"]').setInputFiles(path.join(__dirname, 'fixtures', 'creation-review.webm'));
    await opener.tap();
    await menu.getByRole('button', { name: 'Video Canvas', exact: true }).tap();
    await viewer.getByLabel('creation-review.webm', { exact: true }).waitFor();
    const localEditor = page.getByRole('dialog', { name: 'Video editor' });
    const closeEditor = localEditor.getByRole('button', { name: '← Preview', exact: true });
    await viewer.getByRole('button', { name: 'Edit video' }).tap();
    await localEditor.getByRole('button', { name: 'Duplicate clip' }).tap();
    await localEditor.getByText('Saved locally', { exact: true }).waitFor();
    await closeEditor.tap();
    await viewer.getByRole('button', { name: 'Close viewer' }).tap();
    await studio.getByRole('button', { name: 'Remove creation-review.webm' }).tap();
    await studio.locator('input[type="file"]').setInputFiles(path.join(__dirname, 'fixtures', 'creation-review.webm'));
    await opener.tap();
    await menu.getByRole('button', { name: 'Video Canvas', exact: true }).tap();
    await viewer.getByRole('button', { name: 'Edit video' }).tap();
    await localEditor.getByLabel('Edited video preview').waitFor();
    assert.equal(await localEditor.locator('.ve-clips button').count(), 2);
    await closeEditor.tap();
    // Simulate the prior release's per-attachment key with the same user and file hash.
    await page.evaluate(() => new Promise((resolve, reject) => {
        const open = indexedDB.open('creation-video-drafts');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('cuts', 'readwrite');
            const store = tx.objectStore('cuts');
            const cursor = store.openCursor();
            cursor.onsuccess = () => {
                const { key, value } = cursor.result;
                const [scope, ...hash] = JSON.parse(key);
                store.put(value, JSON.stringify([JSON.stringify([JSON.parse(scope)[0], 'local', crypto.randomUUID()]), ...hash]));
                store.delete(key);
            };
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onabort = () => reject(tx.error);
        };
    }));
    await viewer.getByRole('button', { name: 'Edit video' }).tap();
    await localEditor.getByLabel('Edited video preview').waitFor();
    assert.equal(await localEditor.locator('.ve-clips button').count(), 2);
    await closeEditor.tap();
    await page.waitForFunction(() => document.querySelector('.creation-video-frame video')?.videoWidth === 96);
    assert.equal(await viewer.getByRole('button', { name: 'Draw' }).count(), 0);
    await viewer.getByRole('button', { name: 'Close viewer' }).tap();
    await studio.getByRole('button', { name: 'Remove creation-review.webm' }).tap();
    await opener.tap();
    assert.equal(await menu.getByRole('button', { name: 'Video Canvas', exact: true }).count(), 0);
    await page.keyboard.press('Escape');
    await clickComposerAction(studio, 'View chat history');
    await page.getByText('Saved trailer', { exact: true }).click();
    await page.getByRole('button', { name: 'Open in Creation Workspace' }).click();
    await studio.locator('.creation-progress').waitFor();
    await opener.tap();
    await menu.getByRole('button', { name: 'Video Canvas', exact: true }).tap();
    const library = viewer.getByRole('list', { name: 'Videos in this chat' });
    await library.getByRole('button', { name: 'First cut.webm' }).tap();
    await library.getByRole('button', { name: 'Final cut.webm' }).waitFor();
    await preview.getByRole('button', { name: 'Draw' }).waitFor();
    await preview.getByRole('button', { name: 'Edit video' }).tap();
    const editor = page.getByRole('dialog', { name: 'Video editor' });
    await editor.getByLabel('Edited video preview').waitFor();
    await editor.getByRole('button', { name: 'Motion', exact: true }).tap();
    await capture(page, 'video-editor-phone');
    assert.equal(await editor.evaluate(el => el.scrollWidth > el.clientWidth), false);
    await editor.getByRole('button', { name: /AI review/ }).tap();
    const savedVideo = preview.getByLabel('First cut.webm', { exact: true });
    assert.equal(await savedVideo.evaluate(video => video.videoWidth), 96);
    assert.equal(await viewer.locator('.mobile-creation-panel').evaluate(panel => panel.scrollWidth > panel.clientWidth + 1), false);
    await savedVideo.evaluate(video => { void video.play(); });
    await page.waitForFunction(() => document.querySelector('.creation-video-frame video')?.currentTime > .1);
    await capture(page, 'creation-mobile-review');
    await preview.getByLabel('Frame note').fill('Hold the final title');
    await preview.getByRole('button', { name: 'Add to message' }).tap();
    await viewer.waitFor({ state: 'hidden' });
    assert.equal(await composer.inputValue(), '');
    await studio.getByTitle(/Hold the final title/).waitFor();
    assert.equal(calls.some(call => call.event === 'send_message'), false);
    await studio.getByRole('button', { name: 'Send message' }).tap();
    await studio.locator('.creation-progress').tap();
    await studio.locator('.conversation-response').getByText('Fixture', { exact: false }).waitFor();
    const revision = calls.find(call => call.event === 'send_message');
    assert.equal(revision.body.agent_mode, 'creation');
    assert.equal(JSON.parse(revision.body.message.split('):\n').at(-1))[0].artifactId, creationVideoId);
    const bounds = await studio.locator('.conversation-composer-slot').boundingBox();
    assert.ok(bounds.y + bounds.height <= 568);
    await page.setViewportSize({ width: 900, height: 430 });
    await opener.tap();
    await menu.getByRole('button', { name: 'Video Canvas', exact: true }).tap();
    const landscape = await viewer.boundingBox();
    assert.ok(landscape.y >= 0 && landscape.y + landscape.height <= 430);
    await viewer.getByRole('button', { name: 'Close viewer' }).tap();
    await studio.getByRole('button', { name: 'Close Creation Workspace' }).tap();
    assert.deepEqual(errors, []);
});

async function capturePrintDocument(page, button) {
    await page.evaluate(() => {
        const listener = new AbortController();
        document.addEventListener('load', event => {
            const frame = event.target;
            if (!(frame instanceof HTMLIFrameElement) || !frame.hasAttribute('data-conversation-pdf')) return;
            listener.abort();
            frame.contentWindow.print = () => {
                window.printedConversation = frame.srcdoc;
                frame.contentWindow.dispatchEvent(new Event('afterprint'));
            };
        }, { capture: true, signal: listener.signal });
        delete window.printedConversation;
    });
    await button.click();
    const printed = await page.waitForFunction(() => window.printedConversation);
    assert.equal(await page.locator('iframe[data-conversation-pdf]').count(), 0);
    return printed.jsonValue();
}

test('product tours respect a blocking cookie prompt, resize and keep offline dismissals per account', async t => {
    const { page, errors } = await fixture(t, { finished: true, tours: true, performance: null, reducedMotion: 'no-preference' });
    await page.goto(origin);
    await page.evaluate(() => {
        localStorage.setItem('theme-preference', 'light');
        localStorage.setItem('aetheria.tours.other', JSON.stringify([
            { id: 'creation-news', step: 0, status: 'skipped', version: 1, updated: new Date().toISOString() },
        ]));
    });
    await page.route(backendOrigin + '/api/product-tours**', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }));
    await signIn(page);
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    const tour = page.locator('.tour-layer');
    await page.waitForTimeout(1800);
    assert.equal(await tour.count(), 0);
    await page.locator('.performance-cookies').getByRole('button', { name: /Standard/i }).click();
    await tour.getByRole('button', { name: 'Show me' }).waitFor();
    await capture(page, 'tour-light');
    await page.setViewportSize({ width: 390, height: 700 });
    await page.waitForFunction(() => {
        const card = document.querySelector('.tour-card')?.getBoundingClientRect();
        const ring = document.querySelector('.tour-ring')?.getBoundingClientRect();
        return card && ring && card.right <= innerWidth && card.bottom <= innerHeight && ring.bottom < card.top;
    });
    await tour.getByRole('button', { name: 'Skip', exact: true }).click();
    await page.reload();
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    await page.waitForTimeout(1800);
    assert.equal(await tour.count(), 0);
    assert.deepEqual(errors, []);
});

test('product tours pause for typing and follow the first file attachment', async t => {
    const { page, errors } = await fixture(t, { finished: true, tours: true });
    await page.goto(origin);
    await signIn(page);
    const composer = page.locator('[data-surface="home"]');
    const input = composer.locator('textarea');
    await input.fill('Compare these notes');
    const tour = page.locator('.tour-layer');
    await page.waitForTimeout(1700);
    assert.equal(await tour.count(), 0);
    await composer.locator('input[type="file"]').setInputFiles({
        name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Sample notes'),
    });
    await tour.getByText(/Open an attachment/).waitFor();
    await tour.getByRole('button', { name: 'Finish', exact: true }).click();
    assert.equal(await input.inputValue(), 'Compare these notes');
    assert.deepEqual(errors, []);
});

test('product tours introduce the editor after the video has loaded', async t => {
    const { page, errors } = await fixture(t, { finished: true, creation: true, tours: true });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByText('Saved trailer', { exact: true }).click();
    await page.getByRole('button', { name: 'Open in Creation Workspace' }).click();
    await page.locator('.creation-review').getByRole('button', { name: 'Edit video' }).click();
    const tour = page.locator('.tour-layer');
    await tour.getByText(/Select a clip/).waitFor();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await tour.getByText(/Ready to share/).waitFor();
    await tour.getByRole('button', { name: 'Finish', exact: true }).click();
    await page.getByLabel('Edited video preview').waitFor();
    assert.deepEqual(errors, []);
});

test('product tours adapt to phones, defer releases and replay from Profile', async t => {
    const { page, calls, errors } = await fixture(t, { finished: true, tours: true, width: 390, height: 844, hasTouch: true });
    await page.goto(origin);
    await page.getByLabel('Dismiss introduction').click();
    await page.reload();
    await signIn(page);
    const tour = page.locator('.tour-layer');
    await tour.getByRole('button', { name: 'Maybe later', exact: true }).waitFor();
    await capture(page, 'tour-phone-news');
    await tour.getByRole('button', { name: 'Maybe later', exact: true }).click();
    await page.reload();
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    await page.waitForTimeout(1800);
    assert.equal(await tour.count(), 0);
    await page.getByRole('button', { name: 'Workspace sidebar' }).click();
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await page.getByText('Help & tutorials').click();
    await page.getByLabel('Show contextual tips').uncheck();
    await page.getByRole('button', { name: 'Welcome tour' }).click();
    await tour.getByText('1 / 3').waitFor();
    await capture(page, 'tour-phone');
    await tour.getByRole('button', { name: 'Next' }).click();
    await tour.getByRole('button', { name: 'Next' }).click();
    const synced = page.waitForResponse(response => response.url().endsWith('/api/product-tours/welcome') &&
        response.request().postDataJSON()?.status === 'completed');
    await tour.getByRole('button', { name: 'Finish', exact: true }).click();
    await synced;
    await tour.waitFor({ state: 'hidden' });
    assert.ok(calls.some(call => call.row?.id === 'welcome' && call.row.status === 'completed'));
    assert.ok(calls.some(call => call.row?.id === 'tips-enabled' && call.row.status === 'off'));
    assert.deepEqual(errors, []);
});

test('product tours spotlight Tasks first and respect keyboard dismissal', async t => {
    const { page, errors } = await fixture(t, { finished: true, tours: true, start: 'tasks', reducedMotion: 'no-preference' });
    await page.goto(origin);
    await signIn(page);
    const tour = page.locator('.tour-layer');
    await tour.getByText('1 / 2').waitFor();
    await capture(page, 'tour-tasks');
    await page.keyboard.press('ArrowRight');
    await tour.getByText('2 / 2').waitFor();
    await page.keyboard.press('Escape');
    await tour.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'New task' }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'New task' }).waitFor();
    await page.waitForTimeout(1100);
    assert.equal(await tour.count(), 0);
    assert.deepEqual(errors, []);
});

test('product tours open Creation from the announcement and introduce Coder', async t => {
    const { page, errors } = await fixture(t, { finished: true, tours: true, creation: true });
    await page.goto(origin);
    await signIn(page);
    const tour = page.locator('.tour-layer');
    await tour.getByRole('button', { name: 'Show me', exact: true }).click();
    await tour.getByText(/Describe the video/).waitFor();
    await capture(page, 'tour-creation');
    await tour.getByRole('button', { name: 'Skip', exact: true }).click();
    await page.getByRole('button', { name: 'Coder Workspace', exact: true }).click();
    await tour.getByText(/open a project/).waitFor();
    await tour.getByRole('button', { name: 'Skip', exact: true }).click();
    assert.deepEqual(errors, []);
});

test('first sign-in shows web settings and persists the account setup', async t => {
    const { page, calls, errors } = await fixture(t, { failedSetup: true });
    await page.goto(origin);
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    await capture(page, 'sign-in-desktop');
    await signIn(page);

    await page.getByRole('heading', { name: 'Your workspace couldn’t load' }).waitFor();
    await page.getByRole('button', { name: 'Try again' }).click();
    await page.getByRole('heading', { name: 'What brings you to Aetheria?' }).waitFor();
    await capture(page, 'onboarding-goals-desktop');
    await page.locator('.setup-current').getByText('Build with code', { exact: true }).click();
    assert.equal(await page.getByRole('checkbox', { name: /Build with code/ }).isChecked(), true);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();

    await page.getByRole('heading', { name: 'Where should we start?' }).waitFor();
    await capture(page, 'onboarding-workspace-desktop');
    await page.getByRole('radio', { name: /Presentations/ }).press('Space');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('heading', { name: 'How should Aetheria respond?' }).waitFor();
    await capture(page, 'onboarding-response-desktop');
    await page.getByRole('radio', { name: /Keep it concise/ }).press('Space');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();

    await page.getByRole('heading', { name: 'Set up this browser' }).waitFor();
    assert.equal(await page.getByRole('switch', { name: 'Launch at startup' }).count(), 0);
    assert.equal(await page.getByRole('switch', { name: 'Keep running in the background' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'More desktop settings' }).count(), 0);
    assert.equal(await page.getByRole('switch', { name: 'Automatic web app updates' }).isChecked(), true);
    await capture(page, 'onboarding-device-desktop');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('heading', { name: 'Review the terms' }).waitFor();
    const agree = page.getByRole('button', { name: 'Agree and continue' });
    assert.equal(await agree.isDisabled(), true);
    await capture(page, 'onboarding-terms-desktop');
    await page.getByRole('checkbox', { name: 'I agree to the Terms of Service.' }).check();
    await agree.click();

    await page.getByRole('heading', { name: 'Choose your plan' }).waitFor();
    await page.getByRole('button', { name: 'Choose Max' }).waitFor();
    await page.getByText('₹60,000 / year').waitFor();
    await page.getByRole('button', { name: 'Continue with Core' }).waitFor();
    await capture(page, 'onboarding-plan-desktop');
    await page.clock.install();
    await page.route('https://checkout.razorpay.com/**', () => {});
    const loading = page.waitForRequest('https://checkout.razorpay.com/**');
    await page.getByRole('button', { name: 'Choose Max' }).click();
    await loading;
    await page.clock.fastForward(16_000);
    await page.getByText(/Checkout failed to load/).waitFor();
    assert.ok(await page.getByRole('button', { name: 'Sign out' }).isEnabled());
    await page.getByRole('button', { name: 'Continue with Core' }).click();
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    await capture(page, 'home-desktop');
    const welcome = page.getByRole('dialog', { name: 'Welcome tour' });
    await welcome.waitFor();
    await capture(page, 'welcome-spotlight');
    await welcome.getByRole('button', { name: 'Next', exact: true }).click();
    await welcome.getByText('2 / 5').waitFor();
    await page.reload();
    await welcome.getByText('2 / 5').waitFor();
    await welcome.getByRole('button', { name: 'Back', exact: true }).click();
    await page.keyboard.press('Escape');
    await welcome.waitFor({ state: 'hidden' });
    assert.ok(calls.filter(c => c.type === 'tours').every(c => c.authorization === 'Bearer ' + token));
    assert.equal(await page.getByTitle('Aetheria workspace').count(), 0);

    const setupCalls = calls.filter(call => call.type === 'onboarding');
    assert.ok(setupCalls.every(call => call.authorization === `Bearer ${token}`));
    assert.deepEqual(setupCalls.filter(call => call.body).map(call => call.body), [
        { action: 'accept', accepted: true, version: '1.0.0', preferences: { goals: ['coding'], start: 'slides', responseStyle: 'concise' } },
        { action: 'finish' },
    ]);
    await page.reload();
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    assert.deepEqual(errors, []);
});

test('the performance cookie applies a higher rendering budget and can be switched back', async t => {
    const { page, errors } = await fixture(t, { finished: true, performance: null, deviceScaleFactor: 2 });
    const context = page.context();
    await page.goto(origin);
    const prompt = page.getByRole('complementary', { name: 'Performance cookie' });
    const canvas = page.locator('.auth-constellation');
    const scale = expected => page.waitForFunction(value => {
        const element = document.querySelector('.auth-constellation');
        return element?.width === Math.round(element?.getBoundingClientRect().width * value);
    }, expected);
    await prompt.waitFor();
    await scale(1.75);
    assert.equal((await context.cookies()).some(cookie => cookie.name === 'aetheria_performance'), false);
    await capture(page, 'performance-cookie-desktop');
    await prompt.getByRole('button', { name: 'High performance' }).press('Enter');
    await prompt.waitFor({ state: 'hidden' });
    await scale(2);
    assert.equal(await page.getByRole('button', { name: 'Pause particle animation' }).isVisible(), false);
    const frame = await canvas.evaluate(element => element.toDataURL());
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await canvas.evaluate(element => element.toDataURL()), frame);

    const cookie = (await context.cookies()).find(item => item.name === 'aetheria_performance');
    assert.equal(cookie?.value, 'high');
    assert.equal(cookie.sameSite, 'Lax');
    assert.equal(cookie.path, '/');
    assert.ok(cookie.expires > Date.now() / 1000);
    await page.reload();
    await scale(2);
    assert.equal(await prompt.count(), 0);

    await signIn(page);
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const account = page.getByRole('dialog', { name: 'Account', exact: true });
    await account.getByText('Settings', { exact: true }).click();
    await account.getByRole('button', { name: 'General', exact: true }).click();
    const mode = account.getByRole('combobox', { name: 'Performance mode' });
    assert.equal(await mode.inputValue(), 'high');
    await mode.selectOption('standard');
    assert.equal((await context.cookies()).find(item => item.name === 'aetheria_performance')?.value, 'standard');
    assert.deepEqual(errors, []);
});

test('the performance cookie prompt fits a narrow phone and remembers Standard', async t => {
    const { page, errors } = await fixture(t, { width: 320, height: 568, hasTouch: true, performance: 'unknown' });
    const context = page.context();
    await page.goto(origin);
    const prompt = page.getByRole('complementary', { name: 'Performance cookie' });
    await prompt.waitFor();
    const bounds = await prompt.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320 && bounds.y >= 0 && bounds.y + bounds.height <= 568);
    assert.equal(await prompt.evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await capture(page, 'performance-cookie-phone');
    await prompt.getByRole('button', { name: 'Keep Standard' }).tap();
    assert.equal((await context.cookies()).find(item => item.name === 'aetheria_performance')?.value, 'standard');
    await page.reload();
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(await prompt.count(), 0);
    assert.deepEqual(errors, []);
});

test('phone signup validates mobile numbers and requests email confirmation', async t => {
    const { page, calls, errors } = await fixture(t, { width: 390, height: 844 });
    await page.goto(origin);
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    await capture(page, 'sign-in-phone');
    await page.getByRole('button', { name: 'Create an account' }).click();
    await capture(page, 'sign-up-phone');
    const form = page.locator('#auth-panel-signup');
    await form.getByLabel('Full name', { exact: true }).fill('Robin');
    await form.getByLabel('Email', { exact: true }).fill(user.email);
    await form.getByLabel('Password', { exact: true }).fill('fixture-password');
    await form.getByLabel('Mobile number', { exact: true }).fill('9876543210');
    await form.getByRole('button', { name: 'Sign up', exact: true }).click();
    await page.getByText(/Enter a valid mobile number/).waitFor();
    assert.equal(calls.some(call => call.type === 'sign-up'), false);

    await form.getByLabel('Mobile number', { exact: true }).fill('+91 98765 43210');
    await form.getByRole('button', { name: 'Sign up', exact: true }).click();
    await page.getByText('Check your email to verify your account.').waitFor();
    const signup = calls.find(call => call.type === 'sign-up');
    assert.deepEqual(signup.body.data, { name: 'Robin', phone_number: '+919876543210' });
    assert.equal(signup.url.searchParams.get('redirect_to'), `${origin}/`);
    assert.equal(calls.some(call => call.type === 'onboarding'), false);
    assert.deepEqual(errors, []);
});

// WebGL discards the drawing buffer after presentation. Sample before compositing.
async function particleFrame(canvas) {
    return canvas.evaluate(element => new Promise(resolve => requestAnimationFrame(() => {
        const sample = document.createElement('canvas');
        sample.width = sample.height = 192;
        const ctx = sample.getContext('2d');
        ctx.drawImage(element, 0, 0, 192, 192);
        const pixels = ctx.getImageData(0, 0, 192, 192).data;
        resolve(pixels.some(channel => channel > 0) ? sample.toDataURL() : null);
    })));
}

test('particles keep moving without WebGL', async t => {
    const { page, errors } = await fixture(t, { reducedMotion: 'no-preference', width: 390, height: 844 });
    await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
            return type === 'webgl2' ? null : getContext.call(this, type, ...args);
        };
    });
    await page.goto(origin);
    const canvas = page.locator('[data-particles="active"] .auth-constellation');
    const first = await particleFrame(canvas);
    assert.ok(first);
    assert.notEqual(await particleFrame(canvas), first);
    assert.deepEqual(errors, []);
});

test('signup fits short windows and keeps animating after returning to sign-in', async t => {
    const { page, errors } = await fixture(t, { width: 390, height: 600, reducedMotion: 'no-preference' });
    await page.goto(origin);
    await page.getByRole('button', { name: 'Create an account' }).click();
    const back = page.getByRole('button', { name: 'Back to sign in' });
    const box = await back.boundingBox();
    assert.ok(box && box.y >= 0 && box.y + box.height <= 600, JSON.stringify(box));
    await page.locator('[data-particles="active"] canvas').waitFor();
    const canvas = page.locator('.auth-constellation');
    const initialFrame = await particleFrame(canvas);
    assert.ok(initialFrame);
    await page.waitForTimeout(4200);
    const signupFrame = await particleFrame(canvas);
    assert.ok(signupFrame);
    assert.notEqual(signupFrame, initialFrame);
    assert.notEqual(await particleFrame(canvas), signupFrame);
    await back.click();
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    const loginFrame = await particleFrame(canvas);
    assert.ok(loginFrame);
    assert.notEqual(await particleFrame(canvas), loginFrame);
    assert.equal(await page.locator('#auth-login-email').evaluate(input => document.activeElement === input), true);
    assert.deepEqual(errors, []);
});

test('Google OAuth starts at the configured Supabase project with PKCE', async t => {
    const { page, calls, errors } = await fixture(t);
    await page.goto(origin);
    await page.getByRole('button', { name: 'Continue with Google' }).click();
    await page.getByRole('heading', { name: 'Google authorization reached' }).waitFor();
    const { url } = calls.find(call => call.type === 'oauth');
    assert.equal(url.origin, supabaseOrigin);
    assert.equal(url.searchParams.get('provider'), 'google');
    assert.equal(url.searchParams.get('redirect_to'), `${origin}/`);
    assert.equal(url.searchParams.get('code_challenge_method'), 's256');
    assert.ok(url.searchParams.get('code_challenge').length > 20);
    assert.deepEqual(errors, []);
});

test('onboarding keeps one starfield across forward and back transitions', async t => {
    const { page, errors } = await fixture(t, { width: 1366, height: 820, reducedMotion: 'no-preference' });
    await page.goto(origin);
    await signIn(page);
    const sky = page.locator('.setup-shell[data-particles="active"] canvas');
    await sky.waitFor();
    const canvas = await sky.elementHandle();
    assert.ok(canvas);
    const goals = page.getByRole('heading', { name: 'What brings you to Aetheria?' });
    await goals.waitFor();
    await capture(page, 'onboarding-goals-reference-size');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('heading', { name: 'Where should we start?' }).waitFor();
    const pages = page.locator('.setup-pages');
    assert.equal(await pages.getAttribute('data-direction'), 'forward');
    assert.equal(await canvas.evaluate(element => element === document.querySelector('.setup-starfield')), true);
    await page.getByRole('button', { name: 'Pause particle animation' }).click();
    await page.getByRole('button', { name: 'Back' }).click();
    await goals.waitFor();
    assert.equal(await pages.getAttribute('data-direction'), 'back');
    assert.equal(await goals.evaluate(heading => heading === document.activeElement), true);
    await pages.locator('.setup-previous').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Resume particle animation' }).click();
    const resumed = await particleFrame(canvas);
    assert.ok(resumed);
    assert.notEqual(await particleFrame(canvas), resumed);
    await page.setViewportSize({ width: 390, height: 600 });
    await capture(page, 'onboarding-goals-phone');
    assert.equal(await canvas.evaluate(element => element === document.querySelector('.setup-starfield')), true);
    assert.deepEqual(errors, []);
});

test('the home dock, voice waveform and composer edges follow desktop motion and reduced motion', async t => {
    const { page, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference' });
    await page.addInitScript(() => localStorage.setItem('aetheria-web-device-settings', JSON.stringify({ animatedIcons: true })));
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    const dock = home.getByRole('navigation', { name: 'Workspace shortcuts' });
    const profile = dock.getByRole('button', { name: 'Profile' });
    const tasks = dock.getByRole('button', { name: 'Tasks' });
    assert.equal(await home.getByRole('button', { name: 'Workspace sidebar' }).count(), 0);
    assert.equal(await home.getAttribute('data-animated-icons'), 'true');
    await home.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    assert.equal(await home.getByRole('button', { name: 'Create slides' }).count(), 0);
    assert.equal(await home.getByRole('region', { name: 'Aetheria features' }).count(), 0);
    await capture(page, 'home-desktop-default');

    const item = await tasks.boundingBox();
    const before = await profile.boundingBox();
    assert.ok(item && before);
    await page.mouse.move(item.x + item.width / 2, item.y + item.height / 2);
    await page.waitForFunction(() => {
        const dock = document.querySelector('.home-dock');
        const profile = dock.querySelector('[data-label="Profile"]');
        const tasks = dock.querySelector('[data-label="Tasks"]');
        return parseFloat(profile.style.getPropertyValue('--dock-scale')) > 1.05
            && parseFloat(tasks.style.getPropertyValue('--dock-scale')) > 1.4
            && dock.querySelector('.home-dock-tooltip[data-visible]')?.textContent === 'Tasks';
    });
    assert.ok((await profile.boundingBox()).width > before.width);
    assert.equal(await tasks.evaluate((button, point) => document.elementFromPoint(point.x, point.y)?.closest('button') === button, {
        x: item.x + 2, y: item.y + item.height / 2,
    }), true);
    await capture(page, 'home-desktop-dock');
    await page.mouse.move(400, 130);
    await dock.locator('.home-dock-tooltip').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.querySelector('[data-label="Profile"]').style.getPropertyValue('--dock-scale') === '1.0000');
    await profile.focus();
    await page.keyboard.press('Tab');
    assert.equal(await tasks.evaluate(button => button === document.activeElement), true);
    await page.waitForFunction(() => document.querySelector('.home-dock-tooltip[data-visible]')?.textContent === 'Tasks');

    const composer = home.getByRole('form', { name: 'New conversation' });
    const edge = composer.locator('.composer-border-beam');
    const message = composer.getByRole('textbox', { name: 'Message' });
    await edge.locator('[data-beam-bloom]').waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('.composer-border-beam')?.hasAttribute('data-active'));
    assert.notEqual(await edge.evaluate(beam => getComputedStyle(beam).animationName), 'none');
    const border = await composer.evaluate(form => getComputedStyle(form).borderColor);
    await message.click();
    assert.equal(await message.evaluate(input => getComputedStyle(input).outlineStyle), 'none');
    assert.equal(await composer.evaluate(form => getComputedStyle(form).borderColor), border);
    const voice = composer.getByRole('button', { name: 'Start intelligent voice input' }).locator('.home-voice-wave rect').first();
    assert.equal(await voice.evaluate(bar => getComputedStyle(bar).animationName), 'aetheria-voice-wave');
    const plan = composer.getByRole('button', { name: 'Plan Mode' });
    const ultra = composer.getByRole('button', { name: 'Ultra Think' });
    const effects = () => composer.evaluate(form => ['::before', '::after'].map(layer => getComputedStyle(form, layer).animationName));
    await plan.click();
    assert.equal(await composer.getAttribute('data-mode'), 'plan');
    assert.deepEqual(await effects(), ['aetheria-plan-orbit', 'aetheria-plan-breathe']);
    assert.equal(await edge.count(), 0);
    await capture(page, 'home-desktop-plan');
    await ultra.click();
    assert.equal(await composer.getAttribute('data-mode'), 'plan-ultra');
    assert.deepEqual(await effects(), ['aetheria-ultra-orbit', 'aetheria-ultra-breathe']);
    await plan.click();
    assert.equal(await composer.getAttribute('data-mode'), 'ultra');
    assert.deepEqual(await effects(), ['aetheria-ultra-orbit', 'aetheria-ultra-breathe']);
    assert.equal(await composer.evaluate(form => getComputedStyle(form).backgroundColor), 'rgb(0, 0, 0)');
    assert.equal(await composer.evaluate(form => getComputedStyle(form).backgroundImage), 'none');
    await message.fill('Preview the active composer');
    await capture(page, 'home-desktop-composer');

    await home.getByRole('button', { name: 'Window controls' }).focus();
    await page.keyboard.press('Enter');
    const themeToggle = home.getByRole('button', { name: 'Toggle Theme' });
    await themeToggle.click();
    await page.waitForFunction(() => document.querySelector('.aetheria-home')?.dataset.theme === 'light');
    await page.waitForFunction(() => document.getAnimations().some(animation => animation.animationName === 'theme-reveal'));
    await page.locator('html[data-theme-transition]').waitFor({ state: 'detached' });
    await capture(page, 'home-desktop-light');
    await themeToggle.click();
    await page.waitForFunction(() => document.querySelector('.aetheria-home')?.dataset.theme === 'dark');
    await page.waitForFunction(() => document.getAnimations().some(animation => animation.animationName === 'theme-reveal'));
    await page.locator('html[data-theme-transition]').waitFor({ state: 'detached' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await themeToggle.click();
    assert.equal(await home.getAttribute('data-theme'), 'light');
    assert.equal(await page.locator('html[data-theme-transition]').count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('theme-preference')), 'light');
    assert.deepEqual(await effects(), ['none', 'none']);
    await ultra.click();
    await edge.waitFor({ state: 'hidden' });
    await composer.getByRole('textbox', { name: 'Message' }).fill('');
    assert.equal(await voice.evaluate(bar => getComputedStyle(bar).animationName), 'none');
    await page.mouse.move(item.x + item.width / 2, item.y + item.height / 2);
    assert.equal(await tasks.evaluate(button => getComputedStyle(button).transform), 'none');
    assert.deepEqual(errors, []);
});

test('Computer Workspace opens a desktop download card on hover, keyboard, and touch', async t => {
    const { page, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference' });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    const trigger = home.getByRole('button', { name: 'Computer Workspace' });
    const card = home.locator('.home-computer-card');
    const download = card.getByRole('link', { name: 'Computer Workspace Get app' });
    assert.equal(await download.count(), 0);
    await trigger.hover();
    await page.waitForFunction(() => document.querySelector('.home-computer-card')?.dataset.open === 'true');
    await card.locator('.home-computer-artwork').waitFor();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(await download.getAttribute('href'), 'https://aetheriaai.online/download');
    const start = await trigger.boundingBox();
    const end = await card.boundingBox();
    assert.ok(start && end);
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.move(end.x + 8, start.y + start.height / 2, { steps: 12 });
    await download.hover();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');

    assert.equal(await card.locator('canvas').count(), 0);
    await capture(page, 'computer-workspace-dark');
    await page.mouse.move(400, 130);
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');

    await trigger.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    assert.equal(await download.evaluate(link => link === document.activeElement), true);
    await page.keyboard.press('Escape');
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(await trigger.evaluate(button => button === document.activeElement), true);
    await page.context().route('https://aetheriaai.online/download', route => route.fulfill({ body: 'Desktop download' }));
    await page.keyboard.press('Enter');
    const opened = page.waitForEvent('popup');
    await download.click();
    const popup = await opened;
    await popup.waitForURL('https://aetheriaai.online/download');
    await popup.close();
    assert.deepEqual(errors, []);

    const touch = await fixture(t, { width: 320, height: 640, finished: true, hasTouch: true });
    await touch.page.goto(origin);
    await signIn(touch.page);
    const mobileHome = touch.page.getByRole('main', { name: 'Aetheria home' });
    await mobileHome.getByRole('button', { name: 'Window controls' }).click();
    await mobileHome.getByRole('button', { name: 'Toggle Theme' }).click();
    const sidebar = mobileHome.getByRole('button', { name: 'Workspace sidebar' });
    await sidebar.tap();
    await sidebar.waitFor({ state: 'hidden' });
    const mobileTrigger = mobileHome.getByRole('button', { name: 'Computer Workspace' });
    const mobileCard = mobileHome.locator('.home-computer-card');
    await mobileTrigger.tap();
    await mobileCard.getByRole('link', { name: 'Computer Workspace Get app' }).waitFor();
    assert.equal(await mobileTrigger.getAttribute('aria-expanded'), 'true');
    await mobileCard.locator('.home-computer-artwork').waitFor();

    const bounds = await mobileCard.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320);
    assert.equal(await mobileCard.locator('canvas').count(), 0);
    await capture(touch.page, 'computer-workspace-light-mobile');
    await touch.page.touchscreen.tap(315, 400);
    assert.equal(await mobileCard.getAttribute('data-open'), 'false');
    await sidebar.waitFor();
    assert.equal(await sidebar.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(touch.errors, []);
});

test('the home greeting sits above a centered particle logo only on phones', async t => {
    const { page, errors } = await fixture(t, { finished: true, hasTouch: true });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    const space = page.locator('.home-space[data-particles="active"]');
    const mark = space.locator('.home-particle-mark');
    const welcome = page.locator('.home-welcome');
    const composer = page.getByRole('form', { name: 'New conversation' });

    for (const [name, width, height, phone] of [
        ['phone', 390, 844, true],
        ['narrow-phone', 320, 568, true],
        ['landscape-phone', 844, 390, true],
        ['tablet', 768, 1024, false],
        ['desktop', 1440, 900, false],
    ]) {
        await page.setViewportSize({ width, height });
        await page.locator(`.home-composer[data-surface="home"]${phone ? '[data-phone-composer]' : ':not([data-phone-composer])'}`).waitFor();
        const logo = await mark.boundingBox();
        const greeting = await welcome.boundingBox();
        if (phone) {
            const input = await composer.boundingBox();
            assert.ok(Math.abs(logo.x + logo.width / 2 - width / 2) < 1, name);
            assert.ok(Math.abs(logo.y + logo.height / 2 - height / 2) < height / 8, name);
            assert.ok(greeting.y > 44 && greeting.y + greeting.height < logo.y, name);
            assert.ok(logo.y + logo.height < input.y, name);
        } else {
            const canvas = await space.boundingBox();
            assert.equal(logo.x - canvas.x, 10, name);
            assert.equal(logo.y, 10, name);
            assert.equal(logo.width, 112, name);
            assert.ok(Math.abs(greeting.y + greeting.height / 2 - height / 4) < 1, name);
        }
        await capture(page, `home-greeting-${name}`);
    }
    assert.deepEqual(errors, []);
});

test('the mobile home sidebar slides over the composer and returns focus when dismissed', async t => {
    const { page, errors } = await fixture(t, { width: 390, height: 844, finished: true, reducedMotion: 'no-preference' });
    await page.goto(origin);
    await signIn(page);
    const toggle = page.getByRole('button', { name: 'Workspace sidebar' });
    const dock = page.getByRole('navigation', { name: 'Workspace shortcuts' });
    const rail = page.locator('.home-dock');
    const composer = page.getByRole('form', { name: 'New conversation' });
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.equal(await toggle.evaluate(element => getComputedStyle(element).borderTopWidth), '0px');
    assert.equal(await dock.count(), 0);
    assert.equal(await rail.evaluate(element => element.inert), true);
    const closedBounds = await composer.boundingBox();
    assert.equal(closedBounds.x, 11);
    await capture(page, 'home-sidebar-closed');

    await toggle.focus();
    await page.keyboard.press('Enter');
    await toggle.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.querySelector('.home-dock').getBoundingClientRect().left === 0);
    assert.deepEqual(await composer.boundingBox(), closedBounds);
    assert.equal(await rail.evaluate(element => getComputedStyle(element).transitionProperty.includes('transform')), true);
    await capture(page, 'home-sidebar-open');
    const profile = dock.getByRole('button', { name: 'Profile' });
    assert.equal(await profile.evaluate(element => element === document.activeElement), true);
    await page.keyboard.press('Tab');
    assert.equal(await dock.getByRole('button', { name: 'Tasks' }).evaluate(element => element === document.activeElement), true);
    await page.keyboard.press('Escape');
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await toggle.evaluate(element => element === document.activeElement), true);

    await toggle.click();
    const message = composer.getByRole('textbox', { name: 'Message' });
    await message.click();
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await message.evaluate(element => element === document.activeElement), true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await toggle.click();
    const railStyle = await rail.evaluate(element => getComputedStyle(element).transitionProperty);
    assert.equal(railStyle, 'none');
    await profile.click();
    const account = page.getByRole('dialog', { name: 'Account', exact: true });
    await account.waitFor();
    await page.keyboard.press('Escape');
    await account.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.matches('.home-dock-toggle'));
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(errors, []);
});

test('the phone account sections preserve focus, form input, and the tablet layout', async t => {
    const { page, errors } = await fixture(t, {
        width: 320, height: 568, hasTouch: true, finished: true, reducedMotion: 'no-preference',
    });
    await page.goto(origin);
    await signIn(page);
    const workspace = page.getByRole('button', { name: 'Workspace sidebar' });
    await workspace.click();
    await page.getByRole('button', { name: 'Profile', exact: true }).click();

    const account = page.getByRole('dialog', { name: 'Account', exact: true });
    const sections = account.getByRole('button', { name: 'Sections', exact: true });
    const navigation = account.getByRole('navigation', { name: 'Account sections' });
    const content = account.locator('.account-content');
    const rail = account.locator('.account-sidebar');
    await sections.waitFor();
    assert.equal(await rail.evaluate(element => element.inert), true);
    await sections.press('Enter');
    await navigation.waitFor();
    assert.equal(await navigation.getByRole('button', { name: 'Account', exact: true })
        .evaluate(element => element === document.activeElement), true);
    assert.equal(await content.evaluate(element => element.inert), true);
    assert.match(await rail.evaluate(element => getComputedStyle(element).transitionProperty), /transform/);
    await capture(page, 'account-sections-320');

    await navigation.getByText('Settings', { exact: true }).tap();
    await navigation.getByRole('button', { name: 'Appearance' }).tap();
    const theme = account.getByRole('combobox', { name: 'Theme' });
    await theme.selectOption('light');
    await account.locator('xpath=self::*[@data-theme="light"]').waitFor();
    await page.waitForFunction(() => document.getAnimations().some(animation => animation.animationName === 'theme-reveal'));
    await page.locator('html[data-theme-transition]').waitFor({ state: 'detached' });
    assert.equal(await account.getAttribute('data-theme'), 'light');
    assert.equal(await rail.evaluate(element => element.inert), true);
    await sections.tap();
    assert.equal(await navigation.getByRole('button', { name: 'Appearance' }).getAttribute('aria-current'), 'page');
    await navigation.getByRole('button', { name: 'Support' }).tap();
    assert.equal(await content.evaluate(element => element === document.activeElement), true);

    const title = account.getByLabel('Give it a title');
    await title.fill('Account help');
    await sections.tap();
    await page.keyboard.press('Escape');
    await sections.waitFor();
    assert.equal(await sections.evaluate(element => element === document.activeElement), true);
    assert.equal(await title.inputValue(), 'Account help');
    assert.equal(await content.evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await capture(page, 'account-support-320');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 844, height: 390 });
    assert.equal(await sections.isVisible(), true);
    assert.deepEqual(await account.boundingBox(), { x: 0, y: 0, width: 844, height: 390 });
    assert.equal(await rail.evaluate(element => getComputedStyle(element).transitionProperty), 'none');
    await page.setViewportSize({ width: 768, height: 1024 });
    await sections.waitFor({ state: 'hidden' });
    await navigation.waitFor();
    assert.equal(await account.getAttribute('data-phone'), null);
    assert.equal(await title.inputValue(), 'Account help');
    assert.deepEqual(errors, []);
});

test('the phone composer fits at the bottom and opens its tools without changing the tablet toolbar', async t => {
    const { page, calls, errors } = await fixture(t, { width: 390, height: 844, finished: true, hasTouch: true });
    await page.goto(origin);
    await signIn(page);
    const composer = page.getByRole('form', { name: 'New conversation' });
    const trigger = composer.getByRole('button', { name: 'Compose tools', exact: true });
    const message = composer.getByRole('textbox', { name: 'Message' });
    const dictation = composer.getByRole('button', { name: 'Normal voice dictation' });
    const voice = composer.getByRole('button', { name: 'Start intelligent voice input' });
    const menu = composer.getByRole('group', { name: 'Compose tools' });
    const desktopTools = composer.getByRole('button', { name: 'Configure memory and plugins' });
    for (const [width, height] of [[320, 650], [844, 390], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await trigger.waitFor();
        await voice.waitFor();
        const [form, plus, input, mic, primary] = await Promise.all(
            [composer, trigger, message, dictation, voice].map(control => control.boundingBox())
        );
        assert.ok(form.height <= 60 && form.y + form.height >= height - 12);
        assert.ok(plus.x + plus.width <= input.x && input.x + input.width <= mic.x && mic.x + mic.width <= primary.x);
        assert.ok([plus, mic, primary].every(button => button.width >= 44 && button.height >= 44));
        assert.equal(await desktopTools.count(), 0);
        await capture(page, `phone-composer-${width}`);
        await trigger.tap();
        await menu.waitFor();
        await trigger.tap();
        await menu.waitFor({ state: 'hidden' });
    }

    await trigger.press('Enter');
    await menu.waitFor();
    await page.keyboard.press('Tab');
    assert.equal(await menu.getByRole('button', { name: 'Attach files' }).evaluate(button => button === document.activeElement), true);
    await capture(page, 'phone-composer-tools');
    const memory = menu.getByRole('switch', { name: 'Memory' });
    await memory.click();
    assert.equal(await memory.getAttribute('aria-checked'), 'false');
    const plugins = menu.getByRole('button', { name: 'Plugins', exact: true });
    await plugins.click();
    const back = menu.getByRole('button', { name: 'Back to compose tools' });
    assert.equal(await back.evaluate(button => button === document.activeElement), true);

    const panel = await menu.elementHandle();
    const panelBounds = await menu.boundingBox();
    const cdp = await page.context().newCDPSession(page);
    async function swipePlugins(direction) {
        const x = Math.round(panelBounds.x + panelBounds.width / 2);
        const y = Math.round(panelBounds.y + panelBounds.height * (direction < 0 ? 0.7 : 0.3));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (const distance of [10, 25, 45, 75, 110, 150, 190, 220]) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + direction * distance }] });
            await page.evaluate(() => new Promise(requestAnimationFrame));
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    try {
        await swipePlugins(-1);
        await page.waitForFunction(node => node.scrollTop > 100, panel, { timeout: 3000 });
        await swipePlugins(1);
        await page.waitForFunction(node => node.scrollTop === 0, panel, { timeout: 3000 });
    } finally {
        await cdp.detach();
    }

    const google = menu.getByRole('switch', { name: 'Google', exact: true });
    await google.click();
    assert.equal(await google.getAttribute('aria-checked'), 'false');
    await capture(page, 'phone-composer-plugins');
    await page.keyboard.press('Escape');
    assert.equal(await plugins.evaluate(button => button === document.activeElement), true);
    await page.keyboard.press('Escape');
    assert.equal(await trigger.evaluate(button => button === document.activeElement), true);
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');

    await trigger.tap();
    const fileChooser = page.waitForEvent('filechooser');
    await menu.getByRole('button', { name: 'Attach files' }).tap();
    await (await fileChooser).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Phone attachment') });
    await composer.getByRole('button', { name: 'Preview notes.txt' }).waitFor();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    await composer.getByRole('button', { name: 'Remove notes.txt' }).click();

    for (const width of [600, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await desktopTools.waitFor();
        assert.equal(await trigger.count(), 0);
        const form = await composer.boundingBox();
        assert.ok(form.height > 100 && form.y + form.height < 700);
        await capture(page, `wide-composer-${width}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await trigger.tap();
    await message.tap();
    await menu.waitFor({ state: 'hidden' });
    await message.fill('Check the compact composer');
    await composer.getByRole('button', { name: 'Send message' }).tap();

    const conversation = page.getByRole('main', { name: 'Aetheria conversation' });
    await conversation.getByText('Fixture answer.', { exact: true }).waitFor();
    const chat = conversation.getByRole('form', { name: 'Conversation composer' });
    assert.equal(calls.find(call => call.event === 'send_message').body.config.use_memory, false);
    const liveBounds = await chat.boundingBox();
    assert.ok(liveBounds.height <= 60);
    assert.equal(liveBounds.x, 11);
    await capture(page, 'phone-live-composer');
    await clickComposerAction(chat, 'View session content');
    await page.getByRole('dialog', { name: 'Conversation content' }).waitFor();
    assert.deepEqual(errors, []);
});

test('a follow-up clears and shows reasoning before delivery, preserving newer edits on rejection', async t => {
    let reject;
    const { page, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference', onChat({ body, emit, receipt }) {
        if (body.message === 'Start') {
            receipt({});
            emit('response', { id: body.id, content: 'Ready', done: true });
        } else reject = () => receipt({ accepted: false, message: 'Already running' });
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('Start');
    await input.press('Enter');
    await page.getByRole('button', { name: 'Copy response', exact: true }).waitFor();
    await input.fill('Check this again');
    await input.press('Enter');
    const row = page.locator('.conversation-turn').last().locator('.reasoning-summary');
    await row.getByText('Confirming delivery…').waitFor();
    await row.screenshot({ path: path.join(screenshots, 'pending-row.png') });
    assert.equal(await input.inputValue(), '');
    assert.equal((await row.locator('canvas').boundingBox()).width, 64);
    await input.fill('Another draft');
    reject();
    await page.getByText('Already running', { exact: true }).waitFor();
    assert.equal(await input.inputValue(), 'Another draft');
    assert.equal(await page.locator('.conversation-turn').count(), 1);
    assert.deepEqual(errors, []);
});

test('a burst of streamed tokens is ordered and complete before reply actions appear', async t => {
    const chunks = Array.from({ length: 120 }, (_, index) => 'part' + index + ' ');
    const { page, errors } = await fixture(t, { finished: true, onChat({ body, emit, receipt }) {
        receipt({});
        for (const content of chunks) emit('response', { id: body.id, content, streaming: true });
        emit('response', { id: body.id, content: 'finished', done: true });
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Stream the list');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByRole('button', { name: 'Copy response', exact: true }).waitFor();
    assert.equal(await page.locator('.conversation-markdown').textContent(), chunks.join('') + 'finished');
    assert.deepEqual(errors, []);
});

test('long conversations follow new replies until the reader scrolls back', async t => {
    const { page, errors } = await fixture(t, { finished: true });
    const chat = { conversationId: 'long-chat', messageId: 'active', title: 'Long thread', status: 'running' };
    let content = 'Latest reply';
    await page.route(backendOrigin + '/api/conversations/active', route => route.fulfill({ json: { runs: [chat] } }));
    await page.route(backendOrigin + '/api/sessions/long-chat/history', route => route.fulfill({ json: {
        runs: Array.from({ length: 60 }, (_, index) => ({
            run_id: 'turn-' + index, user_message: 'Question ' + index,
            content: '## Answer ' + index + '\n\n' + 'Some **formatted** text. '.repeat(index % 10 + 1),
        })),
    } }));
    await page.route(backendOrigin + '/api/conversations/long-chat/view?*', route => route.fulfill({ json: {
        ...chat, runId: 'latest', prompt: 'Final question', content,
    } }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Running chats', exact: true }).hover();
    await page.getByRole('button', { name: 'Long thread Thinking' }).click();
    await page.getByText(content, { exact: true }).waitFor();
    await page.waitForFunction(() => {
        const area = document.querySelector('.conversation-scroll');
        return area.scrollHeight > 3 * area.clientHeight && area.scrollHeight - area.clientHeight - area.scrollTop < 3;
    });
    const area = page.locator('.conversation-scroll');
    await area.evaluate(node => { node.scrollTop = 0; });
    await page.getByText('Question 0', { exact: true }).waitFor();
    content = 'Updated reply while reading';
    await page.getByText(content, { exact: true }).waitFor();
    assert.equal(await area.evaluate(node => node.scrollTop), 0);
    assert.deepEqual(errors, []);
});

test('running chats follow live activity without exposing tool inputs or reasoning', async t => {
    let row, send;
    const { page, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference', onChat({ body, receipt, emit }) {
        row = { conversationId: body.conversationId, messageId: body.id, title: 'Research trip', status: 'running' };
        send = (channel, data) => emit(channel, { id: body.id, conversationId: body.conversationId, ...data });
        receipt({});
        return true;
    } });
    await page.route(backendOrigin + '/api/conversations/active', route => route.fulfill({ json: { runs: row ? [row] : [] } }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Research trip');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByRole('button', { name: 'Running chats', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Running chats' });
    const expectStep = label => panel.getByRole('button', { name: 'Research trip ' + label, exact: true }).waitFor();
    await expectStep('Thinking');
    send('agent_step', { type: 'tool_start', name: 'web_search', args: 'private query' });
    await expectStep('Searching the web');
    send('browser_screenshot', { message_id: row.messageId, screenshot_url: 'https://preview.example.test/report.png' });
    await expectStep('Looking at the screen');
    await panel.screenshot({ path: path.join(screenshots, 'running-chats-live.png'), animations: 'allow' });
    send('reasoning_step', { step: 'private reasoning' });
    await expectStep('Thinking');
    send('response', { content: 'Trip details', streaming: true });
    await expectStep('Writing a reply');
    assert.deepEqual(errors, []);
});

test('running chats distinguish prompts and keep a pinned list accessible with reduced motion', async t => {
    const { page, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference' });
    const runs = [
        { conversationId: 'report', messageId: 'one', title: 'Quarterly report', status: 'running' },
        { conversationId: 'trip', messageId: 'two', title: 'Plan a weekend in Kyoto', status: 'waiting_for_input' },
        { conversationId: 'site', messageId: 'three', title: 'Review the accessibility of the new checkout page', status: 'running' },
    ];
    await page.route(`${backendOrigin}/api/conversations/active`, route => route.fulfill({ json: { runs } }));
    await page.goto(origin);
    await signIn(page);
    const toggle = page.getByRole('button', { name: 'Running chats', exact: true });
    const panel = page.getByRole('region', { name: 'Running chats' });
    const report = panel.getByRole('button', { name: 'Quarterly report Thinking' });
    const trip = panel.getByRole('button', { name: 'Plan a weekend in Kyoto Needs your answer' });
    await toggle.hover();
    await report.waitFor();
    await toggle.click();
    await trip.hover();
    await trip.locator('small svg').waitFor();
    const activity = report.locator('.running-chat-activity');
    assert.equal(await activity.evaluate(node => node.getAnimations({ subtree: true }).length), 1);
    await capture(page, 'running-chats-mixed');
    await page.mouse.move(600, 400);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await activity.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
    await page.keyboard.press('Tab');
    assert.equal(await report.evaluate(node => node === document.activeElement), true);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Window controls' }).click();
    await page.getByRole('button', { name: 'Toggle Theme' }).click();
    await page.locator('.aetheria-home[data-theme="light"]').waitFor();
    await toggle.hover();
    await trip.waitFor();
    await capture(page, 'running-chats-light');
    await page.mouse.click(600, 400);
    await panel.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
});

test('running chats reopen an account response after reload and replace its live snapshot', async t => {
    const { page, calls, errors } = await fixture(t, { finished: true, hasTouch: true, retryAnswer: true });
    const chat = { conversationId: 'remote-chat', messageId: 'remote-message', title: 'Quarterly report', status: 'running' };
    const questionRequestId = randomUUID();
    let discoveryFailed = true;
    let phase = 'running';
    await page.route(`${backendOrigin}/api/conversations/active`, route => {
        assert.equal(route.request().headers().authorization, `Bearer ${token}`);
        if (discoveryFailed) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
        return route.fulfill({ json: { runs: phase === 'completed' ? [] : [{ ...chat, status: phase }] } });
    });
    await page.route(`${backendOrigin}/api/sessions/remote-chat/history`, route => route.fulfill({ json: { runs: [
        { run_id: 'earlier-run', user_message: 'Earlier prompt', content: 'Earlier answer.' },
        { run_id: 'remote-run', user_message: 'Review quarterly results', content: 'Saved checkpoint.' },
    ] } }));
    await page.route(`${backendOrigin}/api/conversations/remote-chat/view?*`, route => {
        assert.equal(new URL(route.request().url()).searchParams.get('messageId'), chat.messageId);
        return route.fulfill({ json: {
            events: [
                { sequence: 2, channel: 'agent_step', type: 'tool_start', name: 'read_file', args: 'private filename' },
                { sequence: 1, channel: 'reasoning_step', step: 'private reasoning' },
            ],
            ...chat, runId: 'remote-run', status: phase, prompt: 'Review quarterly results',
            content: phase === 'completed' ? 'Full report is ready.' : 'Reading the quarterly report.',
            requests: phase === 'waiting_for_input' ? [{
                requestId: questionRequestId, id: chat.messageId,
                questions: [{ id: 'currency', question: 'Which currency should I use?', options: [{ label: 'USD' }] }],
            }] : [],
        } });
    });
    await page.goto(origin);
    await signIn(page);
    const homeToggle = page.getByRole('button', { name: 'Running chats', exact: true });
    const panel = page.getByRole('region', { name: 'Running chats', exact: true });
    await homeToggle.hover();
    await panel.getByText('Could not refresh running chats.').waitFor();
    discoveryFailed = false;
    await panel.getByRole('button', { name: 'Retry' }).click();
    await panel.getByRole('button', { name: 'Quarterly report Thinking' }).waitFor();
    await capture(page, 'running-chats-desktop');
    await page.keyboard.press('Escape');
    assert.equal(await homeToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await homeToggle.evaluate(button => button === document.activeElement), true);
    await page.keyboard.press('Enter');
    await panel.getByRole('button', { name: 'Quarterly report Thinking' }).click();

    const conversation = page.getByRole('main', { name: 'Aetheria conversation' });
    await conversation.getByText('Reading the quarterly report.', { exact: true }).waitFor();
    await conversation.getByText('Earlier answer.', { exact: true }).waitFor();
    assert.equal(await conversation.getByText('Review quarterly results', { exact: true }).count(), 1);
    assert.equal(await conversation.getByText('Saved checkpoint.', { exact: true }).count(), 0);

    await homeToggle.hover();
    await panel.getByRole('button', { name: 'Quarterly report Reading a file', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    phase = 'waiting_for_input';
    await homeToggle.click();
    await panel.getByRole('button', { name: 'Quarterly report Needs your answer' }).waitFor();
    assert.equal(await panel.locator('button').getAttribute('aria-current'), 'true');
    await capture(page, 'running-chats-current');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 660 });
    await page.reload();
    await page.getByRole('button', { name: 'Workspace sidebar' }).tap();
    await homeToggle.tap();
    await panel.getByRole('button', { name: 'Quarterly report Needs your answer' }).waitFor();
    await capture(page, 'running-chats-phone');
    await panel.getByRole('button', { name: 'Quarterly report Needs your answer' }).tap();
    await conversation.getByText('Which currency should I use?').waitFor();
    await conversation.getByRole('radio', { name: 'USD' }).check();
    await conversation.getByRole('button', { name: 'Submit answers' }).tap();
    await conversation.getByText('Please retry submitting your answer.').waitFor();
    await conversation.getByRole('button', { name: 'Submit answers' }).tap();
    await conversation.getByText('Which currency should I use?').waitFor({ state: 'hidden' });
    const submissions = calls.filter(call => call.event === 'submit_user_answers').map(call => call.body);
    assert.equal(submissions.length, 2);
    assert.equal(submissions[0].requestId, questionRequestId);
    assert.notEqual(submissions[0].submissionId, questionRequestId);
    assert.deepEqual(submissions[0].answers, { currency: { selected: ['USD'] } });
    assert.deepEqual(submissions[1], submissions[0]);
    phase = 'completed';
    await conversation.getByText('Full report is ready.', { exact: true }).waitFor();
    assert.equal(await conversation.getByText('Full report is ready.', { exact: true }).count(), 1);
    assert.equal(await conversation.getByText('Reading the quarterly report.', { exact: true }).count(), 0);
    await conversation.getByRole('button', { name: 'Workspace sidebar' }).tap();
    await conversation.getByRole('button', { name: 'Running chats', exact: true }).tap();
    await panel.getByText('No background task is running.').waitFor();
    assert.deepEqual(errors, []);
});

test('phone chats align replies and keep the sidebar icon above the full-width header blur', async t => {
    const { promise: reportGate, resolve: finishReport } = Promise.withResolvers();
    t.after(finishReport);
    const { page, errors } = await fixture(t, { width: 390, height: 844, finished: true, hasTouch: true, reportGate });
    await page.goto(origin);
    await signIn(page);
    const composer = page.getByRole('form', { name: 'New conversation' });
    await composer.getByRole('textbox', { name: 'Message' }).fill('Inspect the report\n' + 'Check the latest results.\n'.repeat(20));
    await composer.getByRole('button', { name: 'Send message' }).tap();

    const conversation = page.getByRole('main', { name: 'Aetheria conversation' });
    const reasoning = conversation.locator('.reasoning-summary');
    const sidebar = conversation.getByRole('button', { name: 'Workspace sidebar' });
    const header = conversation.locator('.conversation-topbar');
    const scroll = conversation.locator('.conversation-scroll');
    await reasoning.getByText('Reasoning', { exact: true }).waitFor();
    assert.equal((await reasoning.boundingBox()).x, 12);
    const buttonStyle = await sidebar.evaluate(button => {
        const css = getComputedStyle(button);
        return [css.backgroundColor, css.borderTopWidth, Number(css.zIndex)];
    });
    assert.deepEqual(buttonStyle.slice(0, 2), ['rgba(0, 0, 0, 0)', '0px']);
    assert.ok(buttonStyle[2] > await header.evaluate(element => Number(getComputedStyle(element).zIndex)));

    await sidebar.tap();
    await conversation.getByRole('navigation', { name: 'Workspace shortcuts' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await sidebar.evaluate(button => button === document.activeElement), true);

    finishReport();
    const answer = conversation.locator('.conversation-markdown').getByText('Fixture answer.', { exact: true });
    await answer.waitFor();
    assert.equal((await answer.boundingBox()).x, 12);
    await reasoning.tap();
    const thought = conversation.locator('.reasoning-thought').filter({ hasText: 'Deep reasoning' });
    assert.equal((await thought.boundingBox()).x, 12);

    for (const [width, height] of [[320, 650], [390, 844], [844, 390], [600, 900], [768, 900], [1440, 900]]) {
        const phone = width < 600 || height < 480;
        await page.setViewportSize({ width, height });
        await conversation.locator(`.chat-composer${phone ? '[data-phone-composer]' : ':not([data-phone-composer])'}`).waitFor();
        const bounds = await header.boundingBox();
        const blur = await header.evaluate(element => {
            const css = getComputedStyle(element, '::before');
            return { left: parseFloat(css.left), right: parseFloat(css.right), filter: css.backdropFilter };
        });
        assert.equal(blur.filter, 'blur(10px)');
        if (phone) {
            assert.equal(bounds.x + blur.left, 0);
            assert.equal(bounds.x + bounds.width - blur.right, width);
            assert.equal((await answer.boundingBox()).x - (await scroll.boundingBox()).x, 12);
        } else {
            assert.equal((await scroll.boundingBox()).x, 40);
            assert.ok(bounds.x > 40 && blur.left > 0 && blur.right > 0);
        }
        await scroll.evaluate(element => { element.scrollTop = 150; });
        await capture(page, `chat-header-${width}`);
    }
    assert.deepEqual(errors, []);
});

test('normal dictation stays in the composer and uses no Aetheria transcription request', async t => {
    const { page, errors } = await fixture(t, { width: 390, height: 680, finished: true, reducedMotion: 'no-preference' });
    let smartRequests = 0;
    await page.route(`${backendOrigin}/api/mic/transcribe`, async route => {
        smartRequests++;
        await route.abort();
    });
    await page.addInitScript(() => {
        const createStreamSource = AudioContext.prototype.createMediaStreamSource;
        AudioContext.prototype.createMediaStreamSource = function (stream) {
            if (stream === window.dictationAudio?.stream) window.dictationAudio.metering = true;
            return createStreamSource.call(this, stream);
        };
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
            const context = new AudioContext();
            const oscillator = context.createOscillator();
            const output = context.createMediaStreamDestination();
            oscillator.connect(output);
            oscillator.start();
            window.dictationAudio = { context, stream: output.stream };
            return output.stream;
        } });
        class BrowserSpeech {
            start() {
                window.recognizer = this;
                this.onstart();
                this.onspeechstart();
            }
            preview(transcript) {
                this.onresult({ resultIndex: 0, results: [{ 0: { transcript }, isFinal: false }] });
            }
            stop() {
                this.onresult({ resultIndex: 0, results: [{ 0: { transcript: 'dictated words' }, isFinal: true }] });
                this.onend();
            }
            abort() { this.onend(); }
        }
        window.SpeechRecognition = BrowserSpeech;
    });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    const message = home.getByRole('textbox', { name: 'Message' });
    await message.fill('A draft with');
    const composer = home.getByRole('form', { name: 'New conversation' });
    await clickComposerAction(composer, 'Plan Mode');
    await page.keyboard.press('Escape');
    await page.screenshot({ path: path.join(screenshots, 'home-mobile-plan.png') });
    await home.getByRole('button', { name: 'Normal voice dictation' }).click();
    const stop = home.getByRole('button', { name: 'Stop normal voice dictation' });
    await stop.waitFor();
    assert.equal(await page.evaluate(() => window.recognizer.interimResults), true);
    await page.evaluate(() => window.recognizer.preview('dictate'));
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]').value === 'A draft with dictate');
    await page.evaluate(() => window.recognizer.preview('dictated word'));
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]').value === 'A draft with dictated word');
    const glow = home.locator('.composer-voice-beam canvas').first();
    await glow.waitFor();
    assert.equal(await composer.evaluate(form => getComputedStyle(form, '::before').display), 'none');
    await page.waitForFunction(() => window.dictationAudio.metering);
    const glowFrame = await glow.evaluate(canvas => canvas.toDataURL());
    await page.waitForFunction(previous => document.querySelector('.composer-voice-beam canvas').toDataURL() !== previous, glowFrame);
    assert.equal(await stop.locator('.composer-dictation-wave i').count(), 5);
    assert.equal(await stop.locator('i').first().evaluate(bar => getComputedStyle(bar).animationName), 'aetheria-dictation-meter');
    assert.equal(await home.getByRole('button', { name: 'Send message' }).isDisabled(), true);
    const meter = stop.locator('i').nth(2);
    const frame = await meter.evaluate(bar => getComputedStyle(bar).transform);
    await page.waitForFunction(previous => getComputedStyle(document.querySelector('.composer-dictation-wave i:nth-child(3)')).transform !== previous, frame);
    await page.screenshot({ path: path.join(screenshots, 'normal-mic-mobile.png') });
    await stop.click();
    await glow.waitFor({ state: 'detached' });
    assert.notEqual(await composer.evaluate(form => getComputedStyle(form, '::before').display), 'none');
    assert.equal(await page.evaluate(() => window.dictationAudio.stream.getAudioTracks()[0].readyState), 'ended');
    await page.evaluate(() => window.dictationAudio.context.close());
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]').value === 'A draft with dictated words');
    assert.equal(await message.isEditable(), true);
    await home.getByRole('button', { name: 'Normal voice dictation' }).click();
    await page.evaluate(() => window.recognizer.preview('unfinished'));
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]').value === 'A draft with dictated words unfinished');
    await page.evaluate(() => window.recognizer.onerror({ error: 'not-allowed' }));
    await home.getByRole('alert').getByText(/Allow microphone access/).waitFor();
    assert.equal(await message.inputValue(), 'A draft with dictated words');
    await page.evaluate(() => window.dictationAudio.context.close());
    await page.evaluate(() => {
        window.SpeechRecognition = undefined;
        window.webkitSpeechRecognition = undefined;
    });
    await home.getByRole('button', { name: 'Normal voice dictation' }).click();
    await home.getByRole('alert').getByText(/doesn’t support speech dictation/).waitFor();
    assert.equal(smartRequests, 0);
    assert.equal(await page.getByRole('main', { name: 'Aetheria conversation' }).count(), 0);
    assert.deepEqual(errors, []);
});

test('touch dictation uses only the recognizer and recovers from empty or stalled sessions', async t => {
    const { page, errors } = await fixture(t, { width: 390, height: 680, finished: true, hasTouch: true });
    await page.addInitScript(() => {
        window.meterRequests = 0;
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
            window.meterRequests++;
            throw new Error('The recognizer already owns the microphone');
        } });
        window.SpeechRecognition = class {
            start() {
                window.recognizer = this;
                this.onstart();
            }
            stop() {
                if (!this.stall) this.onend();
            }
            abort() { this.onend(); }
            result(transcript, isFinal) {
                this.onresult({ resultIndex: 0, results: [{ 0: { transcript }, isFinal }] });
            }
        };
    });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    const start = home.getByRole('button', { name: 'Normal voice dictation', exact: true });
    const stop = home.getByRole('button', { name: 'Stop normal voice dictation' });
    const message = home.getByRole('textbox', { name: 'Message' });
    assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true);

    await start.click();
    await stop.waitFor();
    assert.equal(await page.evaluate(() => window.meterRequests), 0);
    await page.evaluate(() => window.recognizer.result('dictating', false));
    assert.equal(await message.inputValue(), 'dictating');
    await page.evaluate(() => window.recognizer.result('Dictating live.', true));
    await stop.click();
    assert.equal(await message.inputValue(), 'Dictating live.');

    await start.click();
    await stop.click();
    await home.getByRole('alert').getByText(/No speech was transcribed/).waitFor();
    assert.equal(await message.inputValue(), 'Dictating live.');

    await page.clock.install();
    await start.click();
    await page.evaluate(() => { window.recognizer.stall = true; });
    await stop.click();
    await page.clock.fastForward(5_000);
    await home.getByRole('alert').getByText(/speech service did not finish/).waitFor();
    assert.equal(await start.isEnabled(), true);
    assert.deepEqual(errors, []);
});

test('smart mic renders the live ring and processing glow before returning a draft', async t => {
    const { page, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference' });
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'language', { value: 'mr-IN' });
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
            const context = new AudioContext();
            const oscillator = context.createOscillator();
            const out = context.createMediaStreamDestination();
            oscillator.connect(out);
            oscillator.start();
            await context.resume();
            window.smartStream = out.stream;
            window.audioContext = context;
            return out.stream;
        } });
    });
    let approveTranscription;
    const waitToTranscribe = new Promise(resolve => { approveTranscription = resolve; });
    t.after(() => approveTranscription());
    let requestBody;
    await page.route(`${backendOrigin}/api/mic/transcribe`, async route => {
        requestBody = route.request().postDataJSON();
        await waitToTranscribe;
        await route.fulfill({ json: { text: 'Edited smart transcript' } });
    });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    await home.getByRole('button', { name: 'Start intelligent voice input' }).click();
    const stop = home.getByRole('button', { name: 'Stop intelligent voice input' });
    const ring = stop.locator('canvas');
    await ring.waitFor();
    await home.locator('.composer-voice-beam canvas').first().waitFor();
    const frame = await ring.evaluate(canvas => canvas.toDataURL());
    await page.waitForFunction(previous => document.querySelector('.composer-smart-ring canvas').toDataURL() !== previous, frame);
    assert.equal(await home.getByRole('button', { name: 'Normal voice dictation' }).isDisabled(), true);
    await capture(page, 'smart-mic-desktop');
    await stop.click();
    await home.getByRole('button', { name: 'Transcribing smart voice input' }).locator('canvas').waitFor();
    assert.equal(await page.evaluate(() => window.smartStream.getAudioTracks()[0].readyState), 'ended');
    await capture(page, 'smart-mic-processing-desktop');
    approveTranscription();
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]').value === 'Edited smart transcript');
    assert.equal(requestBody.format, 'wav');
    assert.equal(requestBody.language, 'mr');
    assert.match(requestBody.audio, /^UklGR/);
    assert.equal(await page.getByRole('main', { name: 'Aetheria conversation' }).count(), 0);
    await page.evaluate(() => window.audioContext.close());
    assert.deepEqual(errors, []);
});

test('attachments have desktop cards, preview locally, and stay viewable after send', async t => {
    const { page, calls, errors } = await fixture(t, { width: 390, height: 680, finished: true });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    const picker = home.locator('input[type=file]');
    const { jsPDF } = require('jspdf');
    const document = new jsPDF();
    document.text('Attachment preview page one', 10, 20);
    document.addPage();
    document.text('Attachment preview page two', 10, 20);
    await picker.setInputFiles([
        { name: 'icon.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(root, 'assets', 'icon.png')) },
        { name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from(document.output('arraybuffer')) },
        { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('\ufeffPreview before sending मुंबई ₹500', 'utf16le') },
    ]);
    const image = home.getByRole('button', { name: 'Preview icon.png' });
    assert.equal(Math.round((await image.boundingBox()).width), 112);
    await page.waitForFunction(() => document.querySelector('.composer-attachment-card img')?.naturalWidth > 0);
    await capture(page, 'attachment-cards-mobile');
    await page.setViewportSize({ width: 1440, height: 900 });
    await capture(page, 'attachment-cards-desktop');
    await page.setViewportSize({ width: 390, height: 680 });
    await image.click();
    await page.getByRole('dialog', { name: 'icon.png' }).getByRole('img', { name: 'icon.png' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await image.evaluate(button => button === document.activeElement), true);
    await home.getByRole('button', { name: 'Preview report.pdf' }).click();
    const pdf = page.getByRole('dialog', { name: 'report.pdf' });
    const firstPage = pdf.getByRole('img', { name: 'Page 1 of report.pdf' });
    await firstPage.waitFor();
    const containsInk = await firstPage.evaluate(canvas => {
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        return pixels.some((channel, index) => index % 4 === 0 && channel < 100 && pixels[index + 3] > 200);
    });
    assert.equal(containsInk, true);
    await pdf.getByRole('button', { name: 'Next page' }).click();
    await pdf.getByRole('img', { name: 'Page 2 of report.pdf' }).waitFor();
    await capture(page, 'attachment-pdf-mobile');
    await pdf.getByRole('button', { name: 'Close attachment preview' }).click();
    await home.getByRole('button', { name: 'Remove report.pdf' }).click();
    await home.getByRole('button', { name: 'Remove icon.png' }).click();
    await home.getByRole('button', { name: 'Preview notes.txt' }).click();
    await page.getByRole('dialog', { name: 'notes.txt' }).getByText('Preview before sending').waitFor();
    await page.keyboard.press('Escape');
    await home.getByRole('button', { name: 'Send message' }).click();
    const conversation = page.getByRole('main', { name: 'Aetheria conversation' });
    await conversation.getByRole('button', { name: 'Preview notes.txt' }).click();
    await page.getByRole('dialog', { name: 'notes.txt' }).getByText('Preview before sending').waitFor();
    await page.keyboard.press('Escape');
    const sent = calls.find(call => call.event === 'send_message').body.files[0];
    assert.equal(sent.name, 'notes.txt');
    assert.equal(sent.content, 'Preview before sending मुंबई ₹500');
    assert.deepEqual(errors, []);
});

test('a failed first upload returns the file to the chat composer for retry', async t => {
    const { page, calls } = await fixture(t, { finished: true, start: 'slides' });
    let attempts = 0;
    await page.route(`${backendOrigin}/api/generate-upload-url`, async route => {
        attempts++;
        if (attempts === 1) return route.fulfill({ status: 503, json: { error: 'Upload is temporarily unavailable.' } });
        return route.fulfill({ json: { signedURL: 'https://uploads.example.test/diagram.png', path: 'diagram.png' } });
    });
    await page.route('https://uploads.example.test/diagram.png', route => route.fulfill({ status: 200 }));
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    const form = home.getByRole('form', { name: 'New conversation' });
    await home.getByText('Venture Blueprint', { exact: true }).click();
    await form.evaluate(async el => {
        const image = await fetch('/assets/icon.png').then(response => response.blob());
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([image], 'diagram.png', { type: 'image/png' }));
        el.dispatchEvent(new DragEvent('dragenter', { dataTransfer, bubbles: true, cancelable: true }));
        el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    });
    await home.getByRole('button', { name: 'Preview diagram.png' }).waitFor();
    assert.equal(await form.getAttribute('data-drag-over'), 'false');
    await home.getByRole('button', { name: 'Send message' }).click();
    const conversation = page.getByRole('main', { name: 'Aetheria conversation' });
    await conversation.getByRole('alert').getByText('Upload is temporarily unavailable.').waitFor();
    const composer = conversation.getByRole('form', { name: 'Conversation composer' });
    await composer.getByRole('button', { name: 'Preview diagram.png' }).waitFor();
    await composer.getByRole('button', { name: 'Send message' }).click();
    await conversation.getByText('Fixture answer.', { exact: true }).waitFor();
    assert.equal(attempts, 2);
    assert.match(calls.find(call => call.event === 'send_message').body.message, /template="venture_blueprint"/);
    assert.equal(calls.find(call => call.event === 'send_message').body.files[0].path, 'diagram.png');
});

test('returning accounts send an attachment, review a plan and open saved chats in React', async t => {
    const { page, calls, errors } = await fixture(t, { width: 390, height: 844, finished: true });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    await capture(page, 'home-phone');
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Explain this file');
    await page.locator('.home-composer input[type=file]').setInputFiles({
        name: 'notes.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Fixture notes'),
    });
    await clickComposerAction(page, 'Ultra Think');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();

    const conversation = page.getByRole('main', { name: 'Aetheria conversation' });
    await conversation.getByText('Fixture answer.', { exact: true }).waitFor();
    const sent = calls.find(call => call.event === 'send_message').body;
    assert.equal(sent.accessToken, token);
    assert.equal(sent.thinking_mode, 'ultra');
    assert.equal(sent.files[0].name, 'notes.txt');
    await clickComposerAction(conversation, 'Plan Mode');
    await conversation.locator('input[type=file]').setInputFiles({
        name: 'brief.md', mimeType: 'text/markdown', buffer: Buffer.from('Preserve source context'),
    });
    await conversation.getByRole('textbox', { name: 'Message' }).fill('Plan a review');
    await conversation.getByRole('button', { name: 'Send message', exact: true }).click();
    await conversation.getByRole('textbox', { name: 'Edit plan' }).fill('Edited plan');
    await conversation.getByRole('button', { name: 'Submit plan' }).click();
    await conversation.getByText('Fixture answer.', { exact: true }).nth(1).waitFor();
    const execution = calls.filter(call => call.event === 'send_message').at(-1).body.message;
    assert.match(execution, /^Edited plan/);
    assert.match(execution, /Attached file: brief\.md[\s\S]*Preserve source context/);
    await clickComposerAction(conversation, 'Start new conversation');
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Message', exact: true }).inputValue(), '');
    await clickComposerAction(page, 'View chat history');
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    await page.getByText('Saved answer', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Close Chats', exact: true }).click();
    await page.getByRole('button', { name: 'Workspace sidebar' }).click();
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const account = page.getByRole('dialog', { name: 'Account', exact: true });
    await account.getByText('Lifetime Usage', { exact: true }).waitFor();
    page.once('dialog', dialog => dialog.accept());
    await account.getByRole('button', { name: 'Sign out', exact: true }).click();
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(await page.getByRole('main', { name: 'Aetheria conversation' }).count(), 0);
    assert.equal(await page.getByTitle('Aetheria workspace').count(), 0);
    assert.deepEqual(errors, []);
});

for (const width of [1440, 390]) {
    test(`shared turn recovery and retry at ${width}px`, async t => {
        let writes = 0;
        const sent = [];
        const { page, errors } = await fixture(t, { width, finished: true, creation: true, onChat({ body, emit, receipt }) {
            sent.push(body);
            receipt({});
            const ids = { conversationId: body.conversationId, messageId: body.id };
            if (sent.length === 1) {
                writes++;
                emit('agent_step', { ...ids, id: body.id, type: 'tool_end', tool_call_id: 'saved',
                    name: 'update_user_memory', tool: { result: 'Saved' } });
                emit('response', { ...ids, id: body.id, content: 'Partial answer.', streaming: true });
                emit('run_status', { ...ids, status: 'failed', error: 'Private provider details',
                    failure: { code: 'provider_rate_limited', retryable: true } });
            } else {
                for (let index = 0; index < 100; index++) {
                    emit('error', { conversationId: 'other', messageId: body.id, message: 'Wrong conversation' });
                    emit('run_status', { ...ids, messageId: sent[0].id, status: 'failed' });
                }
                emit('media_generated', { id: sent[0].id, conversationId: body.conversationId,
                    artifactId: creationVideoId, mediaType: 'video', mediaUrl: creationVideoUrl });
                emit('response', { ...ids, id: body.id, content: 'Waiting for final', streaming: true });
            }
            return true;
        } });
        await page.route(backendOrigin + '/api/conversations/*/view?*', route => {
            const last = sent.at(-1);
            return route.fulfill({ json: { conversationId: last.conversationId, messageId: last.id,
                status: 'completed', content: 'Recovered final answer.' } });
        });
        await page.goto(origin);
        await signIn(page);
        await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Test partial delivery');
        await page.getByRole('button', { name: 'Send message', exact: true }).click();
        await page.getByText('Partial answer.', { exact: true }).waitFor();
        await page.getByText('Something went wrong.').waitFor();
        const pill = page.locator('.conversation-response .turn-failure');
        const action = pill.getByRole('button', { name: 'Retry', exact: true });
        await action.focus();
        assert.ok(await action.evaluate(button => {
            const style = getComputedStyle(button);
            const card = button.parentElement;
            return parseFloat(style.borderRadius) >= button.offsetHeight / 2
                && getComputedStyle(card, '::before').maskImage !== 'none'
                && getComputedStyle(button, '::before').maskImage !== 'none'
                && card.scrollWidth <= card.clientWidth;
        }));
        await pill.screenshot({ path: path.join(screenshots, 'retry-' + width + '.png') });
        await page.getByRole('button', { name: 'Retry', exact: true }).click();
        await page.getByText('Waiting for final', { exact: true }).waitFor();
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await page.getByText('Recovered final answer.', { exact: true }).waitFor();
        assert.equal(await page.locator('.conversation-turn').count(), 2);
        assert.equal(await page.locator('.conversation-turn .conversation-error').count(), 1);
        assert.equal(await page.locator('.conversation-turn').last().locator('video').count(), 0);
        assert.equal(await page.locator('.conversation-turn').first().locator('video').count(), 1);
        assert.equal(await page.getByText('Private provider details').count(), 0);
        assert.equal(sent.length, 2);
        assert.equal(writes, 1);
        assert.notEqual(sent[0].id, sent[1].id);
        assert.equal(sent[1].retryOf, sent[0].id);
        assert.equal(sent[1].message, undefined);
        assert.equal(sent[1].files, undefined);
        assert.equal(sent[0].conversationId, sent[1].conversationId);
        assert.ok(sent.every(body => body.supports_send_ack && body.deviceType === 'web'));
        await page.route(backendOrigin + '/api/sessions/saved-chat/history*', route => route.fulfill({ json: { runs: [
            { run_id: 'first', content: 'Partial answer.', outcome: 'failed', failure: { code: 'provider_rate_limited' } },
            { run_id: 'second', content: 'Recovered final answer.', outcome: 'completed' },
        ] } }));
        await page.reload();
        await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
        await clickComposerAction(page, 'View chat history');
        await page.getByRole('button', { name: /^Saved conversation/ }).click();
        await page.locator('.history-turn').getByText('Something went wrong.').waitFor();
        assert.equal(await page.locator('.history-turn').count(), 2);
        assert.deepEqual(errors, []);
    });
}

test('Creation refreshes an expired cut once and keeps its identity across desktop and phone layouts', async t => {
    const { page, errors } = await fixture(t, { width: 1440, height: 900, finished: true, creation: true });
    let expired = 0;
    let renewalReads = 0;
    const expiredUrl = 'https://preview.example.test/expired.webm';
    await page.route(expiredUrl, route => {
        expired++;
        return route.fulfill({ status: 403 });
    });
    await page.route(backendOrigin + '/api/sessions/saved-creation/content', route => {
        if (expired) renewalReads++;
        return route.fulfill({ json: { content: [
            { content_type: 'upload', reference_id: creationVideoId, signed_url: creationVideoUrl,
                metadata: { filename: 'Upload.webm', mime_type: 'video/webm' } },
            { content_type: 'upload', reference_id: creationSecondVideoId, signed_url: expired ? creationVideoUrl : expiredUrl,
                metadata: { filename: 'Selected cut.webm', mime_type: 'video/webm', creation_revision: 'revision-2' } },
        ] } });
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByText('Saved trailer', { exact: true }).click();
    await page.getByRole('button', { name: 'Open in Creation Workspace' }).click();
    const select = page.getByRole('combobox', { name: 'Video to review' });
    await select.waitFor();
    await page.waitForFunction(() => document.querySelector('video[data-revision="revision-2"]')?.videoWidth === 96);
    assert.equal(expired, 1);
    assert.equal(renewalReads, 1);
    await select.selectOption(creationVideoId);
    await page.locator('video[aria-label="Upload.webm"]').waitFor();
    assert.equal(await page.locator('form.creation-note').count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Work', exact: true }).click();
    await page.getByRole('group', { name: 'Creation work' }).getByRole('button', { name: 'Video Canvas', exact: true }).click();
    const viewer = page.getByRole('dialog', { name: 'Video Canvas', exact: true });
    await viewer.locator('video[data-artifact-id="' + creationVideoId + '"]').waitFor();
    await viewer.getByRole('button', { name: 'Selected cut.webm' }).click();
    await viewer.getByLabel('Frame note').waitFor();
    await page.setViewportSize({ width: 1440, height: 900 });
    await select.waitFor();
    assert.equal(await select.inputValue(), creationSecondVideoId);
    assert.deepEqual(errors, []);
});

test('two tabs retain stale discovery and converge after stopping a turn from the phone', async t => {
    let row;
    let offline = false;
    let stopped = false;
    let stops = 0;
    const { page, errors } = await fixture(t, { finished: true, onChat({ body, receipt, emit }) {
        row = { conversationId: body.conversationId, messageId: body.id, title: 'Shared job', status: 'running' };
        receipt({});
        emit('response', { id: body.id, content: 'Work in progress', streaming: true });
        return true;
    } });
    const context = page.context();
    await context.route(backendOrigin + '/api/conversations/active', route => offline
        ? route.fulfill({ status: 503, json: { error: 'offline' } })
        : route.fulfill({ json: { runs: row && !stopped ? [row] : [] } }));
    await context.route(backendOrigin + '/api/conversations/*/view?*', route => {
        assert.equal(new URL(route.request().url()).searchParams.get('messageId'), row.messageId);
        return route.fulfill({ json: { ...row, prompt: 'Run in both tabs', status: stopped ? 'cancelled' : 'running',
            sequence: 1, content: 'Work in progress' } });
    });
    await context.route(backendOrigin + '/api/conversations/*/cancel', route => {
        assert.deepEqual(route.request().postDataJSON(), { messageId: row.messageId });
        stops++;
        stopped = true;
        return route.fulfill({ status: 202, json: { accepted: true, messageId: row.messageId } });
    });
    await context.route(backendOrigin + '/api/sessions/*/history', route => route.fulfill({ json: { runs: [] } }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Run in both tabs');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByText('Work in progress', { exact: true }).waitFor();
    const phone = await context.newPage();
    phone.setDefaultTimeout(12_000);
    await phone.setViewportSize({ width: 390, height: 844 });
    await phone.goto(origin);
    await phone.getByRole('button', { name: 'Workspace sidebar' }).click();
    await phone.getByRole('button', { name: 'Running chats', exact: true }).click();
    const job = phone.getByRole('button', { name: 'Shared job Thinking' });
    await job.waitFor();
    offline = true;
    await phone.evaluate(() => window.dispatchEvent(new Event('online')));
    await phone.getByText(/Showing the last known status/).waitFor();
    offline = false;
    await job.click();
    await phone.getByText('Work in progress', { exact: true }).waitFor();
    await phone.getByRole('button', { name: 'Stop response', exact: true }).click();
    await phone.getByText('Response stopped.', { exact: true }).waitFor();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.getByText('Response stopped.', { exact: true }).waitFor();
    assert.equal(stops, 1);
    assert.deepEqual(errors, []);
});

test('a hidden tab reconciles a lost final event on return without another send', async t => {
    let sent;
    let sends = 0;
    const { page, errors } = await fixture(t, { finished: true, onChat({ body, receipt, emit }) {
        sends++;
        sent = body;
        receipt({});
        emit('response', { id: body.id, content: 'Before hiding', streaming: true });
        return true;
    } });
    let completed = false;
    await page.route(backendOrigin + '/api/conversations/*/view?*', route => route.fulfill({ json: {
        conversationId: sent.conversationId, messageId: sent.id, status: completed ? 'completed' : 'running',
        content: completed ? 'Finished in background' : 'Before hiding',
    } }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Continue in background');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByText('Before hiding', { exact: true }).waitFor();
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    completed = true;
    await page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.getByText('Finished in background', { exact: true }).waitFor();
    assert.equal(sends, 1);
    assert.equal(await page.locator('.conversation-turn').count(), 1);
    assert.deepEqual(errors, []);
});

test('live and replayed tool boundaries preserve both answer segments exactly once', async t => {
    const { page, errors } = await fixture(t, { width: 1280, finished: true, onChat({ body, emit, receipt }) {
        receipt({});
        const events = [
            { channel: 'response', content: 'Checking the draft.' },
            { channel: 'assistant_response_reset' },
            { channel: 'response', content: 'Draft verified.' },
        ].map((event, i) => ({ ...event, id: body.id, sequence: i + 1, event_id: 'segment-' + i }));
        for (const event of events) emit(event.channel, event);
        emit('run_catchup', { conversationId: body.conversationId, messageId: body.id,
            content: 'Draft verified.', status: 'completed', events });
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Review draft');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByText('Draft verified.', { exact: true }).waitFor();
    assert.equal(await page.getByText('Checking the draft.', { exact: true }).count(), 1);
    assert.deepEqual(errors, []);
});

for (const stopped of [true, false]) {
    test(stopped ? 'live stopped reply keeps partial text without success' : 'lost checkpoint does not offer a blind retry', async t => {
        const { page, errors } = await fixture(t, { width: 390, finished: true, onChat({ body, emit, receipt }) {
            receipt({});
            const ids = { conversationId: body.conversationId, messageId: body.id };
            emit('response', { id: body.id, content: 'Saved partial answer', streaming: true });
            if (stopped) {
                emit('response', { id: body.id, done: true, stopped: true });
                emit('run_stopped', ids);
            } else {
                emit('run_status', { ...ids, status: 'failed', failure: { code: 'worker_interrupted', retryable: false } });
            }
            return true;
        } });
        await page.goto(origin);
        await signIn(page);
        await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Prepare a draft');
        await page.getByRole('button', { name: 'Send message', exact: true }).click();
        await page.getByText(stopped ? 'Response stopped.' : 'Run interrupted. Check saved work before continuing in this chat.', { exact: true }).waitFor();
        await page.getByText('Saved partial answer', { exact: true }).waitFor();
        await capture(page, stopped ? 'live-stopped' : 'lost-checkpoint');
        assert.equal(await page.getByRole('button', { name: 'Retry', exact: true }).count(), 0);
        assert.equal(await page.getByText('Your response is ready.', { exact: true }).count(), 0);
        assert.deepEqual(errors, []);
    });
}

test('local Stop keeps the composer busy until the server confirms cancellation', async t => {
    let run;
    let cancelled = false;
    const received = Promise.withResolvers();
    const { page, errors } = await fixture(t, { width: 390, finished: true, onChat({ body, receipt }) {
        run = { conversationId: body.conversationId, messageId: body.id };
        receipt({});
        received.resolve();
        return true;
    } });
    await page.route(backendOrigin + '/api/conversations/*/cancel', route => {
        assert.deepEqual(route.request().postDataJSON(), { messageId: run.messageId });
        return route.fulfill({ status: 202, json: { ...run, accepted: true } });
    });
    await page.route(backendOrigin + '/api/conversations/*/view?*', route => route.fulfill({
        json: { ...run, status: cancelled ? 'cancelled' : 'running', content: 'Draft answer' },
    }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Cancel my request');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    // A queued prompt can be stopped locally before it reaches the server.
    await received.promise;
    await page.getByRole('button', { name: 'Stop response', exact: true }).click();
    const stopping = page.getByRole('button', { name: 'Stopping response', exact: true });
    await stopping.waitFor();
    assert.equal(await stopping.isDisabled(), true);
    cancelled = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.getByText('Response stopped.', { exact: true }).waitFor();
    await page.getByText('Draft answer', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
});

for (const plan of [false, true]) {
    test(`a reopened failure retries by checkpoint ID for ${plan ? 'a plan' : 'a reply'}`, async t => {
        const sent = [];
        const { page, errors } = await fixture(t, { finished: true, onChat({ body, emit, receipt }) {
            sent.push(body);
            receipt({});
            if (plan && body.retryOf) emit('plan_response', { conversationId: body.conversationId, requestId: body.requestId,
                messageId: body.id, success: true, done: true, plan: 'Resumed plan' });
            else emit('response', { conversationId: body.conversationId, id: body.id, content: 'Resumed answer', streaming: true });
            return true;
        } });
        await page.route(backendOrigin + '/api/sessions/saved-chat/history*', route => route.fulfill({ json: { runs: [
            { run_id: 'history-row', user_message: 'Original request', content: 'Partial answer.', outcome: 'failed',
                failure: { code: 'agent_failed', retryable: false, retryId: 'failed-turn', plan } },
        ] } }));
        await page.goto(origin);
        await signIn(page);
        await clickComposerAction(page, 'View chat history');
        await page.getByRole('button', { name: /^Saved conversation/ }).click();
        await page.locator('.history-turn').getByRole('button', { name: 'Retry', exact: true }).click();
        await page.getByText(plan ? 'Resumed plan' : 'Resumed answer', { exact: true }).waitFor();
        assert.equal(sent.length, 1);
        assert.equal(sent[0].retryOf, 'failed-turn');
        assert.equal(sent[0].message, undefined);
        if (plan) {
            await page.getByRole('textbox', { name: 'Edit plan' }).fill('Edited in History');
            await page.getByRole('button', { name: 'Submit plan' }).click();
            await page.getByText('Resumed answer', { exact: true }).waitFor();
            assert.equal(sent[1].message, 'Edited in History');
        }
        assert.deepEqual(errors, []);
    });
}

test('uncertain delivery retries the same ID and a refused send restores the composer', async t => {
    const attempts = [];
    const { page, errors } = await fixture(t, { finished: true, onChat({ body, receipt }) {
        attempts.push(body);
        if (attempts.length === 1) receipt({ messageId: 'wrong' });
        if (attempts.length === 2) receipt({ replayed: true });
        if (attempts.length === 3) receipt({ accepted: false, message: 'Already running' });
        return true;
    } });
    await page.route(backendOrigin + '/api/conversations/*/view?*', route => attempts.length === 1
        ? route.fulfill({ status: 404, json: { error: 'Unavailable' } })
        : route.fulfill({ json: { conversationId: attempts[0].conversationId, messageId: attempts[0].id,
            status: 'completed', content: 'Already delivered' } }));
    await page.goto(origin);
    await signIn(page);
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('Confirm this request');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await page.getByText('Already delivered', { exact: true }).waitFor();
    assert.deepEqual(attempts[0], attempts[1]);
    assert.equal(await page.locator('.conversation-turn').count(), 1);
    await input.fill('Keep this draft');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByText('Already running', { exact: true }).waitFor();
    assert.equal(await input.inputValue(), 'Keep this draft');
    assert.deepEqual(errors, []);
});

test('an interrupted chat shows a plain retry message and reopens the composer', async t => {
    const disconnect = Promise.withResolvers();
    t.after(() => disconnect.resolve());
    const { page } = await fixture(t, { finished: true, width: 390, height: 900,
        reasoningReconnect: { status: 'failed', disconnect: disconnect.promise } });
    await page.goto(origin);
    await signIn(page);
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    await composer.fill('Verify reasoning reconnect');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    const turn = page.locator('.conversation-turn').filter({ hasText: 'Verify reasoning reconnect' });
    await turn.locator('.reasoning-summary').waitFor();
    disconnect.resolve();

    await turn.getByText('Something went wrong.', { exact: true }).waitFor();
    assert.equal(await page.getByText('Internal browser diagnostic').count(), 0);
    await composer.fill('Try another request');
    assert.equal(await page.getByRole('button', { name: 'Send message', exact: true }).isEnabled(), true);
});

for (const { width, status } of [{ width: 1440, status: 'running' }, { width: 390, status: 'completed' }]) {
    test(`reasoning survives live chat, Plan Mode and replay when reconnecting to a ${status} run`, async t => {
        const disconnect = Promise.withResolvers();
        t.after(() => disconnect.resolve());
        const { page, calls, errors } = await fixture(t, { finished: true, width, height: 900,
            reasoningReconnect: { status, disconnect: disconnect.promise } });
        await page.goto(origin);
        await signIn(page);
        await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
        await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Verify reasoning reconnect');
        await page.getByRole('button', { name: 'Send message', exact: true }).click();

        const conversation = page.getByRole('main', { name: 'Aetheria conversation' });
        const live = conversation.locator('.conversation-turn').filter({ hasText: 'Verify reasoning reconnect' });
        const liveSummary = live.locator('.reasoning-summary');
        const liveThoughts = live.getByRole('region', { name: 'Deep reasoning text' });
        await liveSummary.getByText('1 thought · 1 agent', { exact: true }).waitFor();
        await liveSummary.click();
        await liveThoughts.filter({ hasText: 'Next: aand go go.' }).waitFor();
        assert.equal(await liveThoughts.textContent(), reasoningText[0]);
        await page.evaluate(() => {
            window.alerts = [];
            Object.defineProperty(document, 'hidden', { configurable: true, value: true });
            Object.defineProperty(window, 'Notification', { value: { permission: 'granted' } });
            Object.defineProperty(navigator, 'serviceWorker', { value: { getRegistration: async () => ({
                showNotification: (_, options) => window.alerts.push(options.body),
            }) } });
        });
        disconnect.resolve();

        await live.getByText('Complete answer.', { exact: true }).waitFor();
        assert.deepEqual(await page.evaluate(() => { delete document.hidden; return window.alerts; }), ['Your response is ready.']);
        assert.deepEqual(await liveThoughts.allTextContents(), reasoningText);
        assert.equal(await liveThoughts.first().evaluate(node => getComputedStyle(node).whiteSpace), 'pre-wrap');
        const timeline = await live.locator('.reasoning-entries > *').allTextContents();
        assert.equal(timeline.length, 2);
        assert.doesNotMatch(timeline.join(''), /inspect report/i);
        assert.equal(calls.filter(call => call.type === 'run-result').length, status === 'running' ? 2 : 0);

        const send = async message => {
            await conversation.getByRole('textbox', { name: 'Message', exact: true }).fill(message);
            await conversation.getByRole('button', { name: 'Send message', exact: true }).click();
        };
        await send('Verify older socket stream');
        const legacy = conversation.locator('.conversation-turn').filter({ hasText: 'Verify older socket stream' });
        await legacy.getByText('Legacy answer.', { exact: true }).waitFor();
        await legacy.locator('.reasoning-summary').click();
        assert.equal(await legacy.getByRole('region', { name: 'Deep reasoning text' }).textContent(), 'aand gogo');

        await clickComposerAction(conversation, 'Plan Mode');
        await send('Prepare a reasoning plan');
        const draft = conversation.getByRole('textbox', { name: 'Edit plan' });
        await draft.waitFor();
        assert.equal(await draft.inputValue(), 'Draft plan');
        const plan = conversation.locator('.conversation-turn').filter({ hasText: 'Prepare a reasoning plan' });
        await plan.locator('.reasoning-summary').click();
        assert.equal(await plan.getByRole('region', { name: 'Deep reasoning text' }).textContent(), 'Review review\n\nFinish.');

        await clickComposerAction(conversation, 'Start new conversation');
        await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
        await clickComposerAction(page, 'View chat history');
        await page.getByRole('button', { name: /^Saved conversation/ }).click();
        const saved = page.locator('.history-turn').filter({ hasText: 'Complete answer.' });
        await saved.locator('.reasoning-summary').click();
        assert.deepEqual(await saved.getByRole('region', { name: 'Deep reasoning text' }).allTextContents(), reasoningText);
        const native = page.locator('.history-turn').filter({ hasText: 'Native answer.' });
        await native.locator('.reasoning-summary').click();
        assert.deepEqual(await native.getByRole('region', { name: 'Deep reasoning text' }).allTextContents(),
            ['GoGo', 'Read. Then check.', 'Completion only.']);
        assert.deepEqual(errors, []);
    });
}

test('saved history requests earlier turns only when opened', async t => {
    const { page } = await fixture(t, { finished: true });
    const cursors = [];
    await page.route(`${backendOrigin}/api/sessions/saved-chat/history?*`, route => {
        const params = new URL(route.request().url()).searchParams;
        assert.equal(params.get('turn_limit'), '16');
        const before = params.get('before_turn');
        cursors.push(before);
        return route.fulfill({ json: { before_turn: before === '1' ? null : before ? 1 : 2, runs: [{
            run_id: before || 'newer', content: before === '1' ? 'Oldest reply' : before ? 'Older reply' : 'Newer reply',
        }] } });
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    await page.getByText('Newer reply', { exact: true }).waitFor();
    assert.deepEqual(cursors, [null]);
    await page.getByRole('button', { name: 'Load earlier messages' }).press('Enter');
    await page.getByText('Older reply', { exact: true }).waitFor();
    await page.keyboard.press('Enter');
    await page.getByText('Oldest reply', { exact: true }).waitFor();
    assert.deepEqual(cursors, [null, '2', '1']);
    assert.equal(await page.getByRole('button', { name: 'Load earlier messages' }).count(), 0);
});

test('saved chat replies clear before acknowledgement and recover on rejection', async t => {
    const delivery = Promise.withResolvers();
    const { page, errors } = await fixture(t, { finished: true, onChat({ receipt }) {
        delivery.resolve(receipt);
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    const history = page.getByRole('dialog', { name: 'Conversation history' });
    await history.getByRole('button', { name: 'Ask anything' }).click();
    const draft = history.getByRole('textbox', { name: 'Ask anything' });
    await draft.fill('Continue this thread');
    await draft.press('Enter');
    const pending = history.locator('.history-turn').filter({ hasText: 'Continue this thread' });
    await pending.getByText('Reasoning', { exact: true }).waitFor();
    assert.equal(await draft.inputValue(), '');
    assert.equal((await pending.locator('canvas').boundingBox()).width, 64);
    const receipt = await delivery.promise;
    receipt({ accepted: false, message: 'Already running' });
    await history.getByText('Already running', { exact: true }).waitFor();
    assert.equal(await draft.inputValue(), 'Continue this thread');
    assert.equal(await pending.count(), 0);
    assert.deepEqual(errors, []);
});

test('saved chats show selected tool previews and can continue from the reply pill', async t => {
    const reasoning = Promise.withResolvers();
    const finish = Promise.withResolvers();
    t.after(() => { reasoning.resolve(); finish.resolve(); });
    const { page, errors, calls } = await fixture(t, { finished: true, historyStream: { reasoning: reasoning.promise, finish: finish.promise } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    const history = page.getByRole('dialog', { name: 'Conversation history' });
    const question = history.getByRole('region', { name: 'Your message' }).getByText('hello', { exact: true });
    await question.waitFor();
    assert.equal(await history.getByText(/ACCOUNT RESPONSE PREFERENCE|CURRENT QUESTION:/).count(), 0);
    await history.getByText('Please keep the phrase Current message: exactly as written.', { exact: true }).waitFor();
    assert.equal(await question.evaluate(node => getComputedStyle(node).fontWeight), '700');
    assert.equal(await question.evaluate(node => {
        const bubble = node.closest('.history-user-message');
        const style = getComputedStyle(bubble);
        return style.justifySelf === 'end' && style.color === 'rgb(240, 240, 240)' && style.borderTopWidth === '1px';
    }), true);
    const toolbar = history.locator('.history-reader-actions');
    assert.deepEqual(await toolbar.getByRole('button').evaluateAll(items => items.map(item => item.getAttribute('aria-label'))),
        ['More options for Saved conversation', 'Rename', 'Delete', 'Content']);
    await capture(page, 'history-reader-desktop');
    const rename = toolbar.getByRole('button', { name: 'Rename' });
    await rename.press('Enter');
    const renameDialog = page.getByRole('dialog', { name: 'Rename chat' });
    assert.equal(await renameDialog.getByRole('textbox', { name: 'Chat title' }).inputValue(), 'Saved conversation');
    await page.keyboard.press('Escape');
    await renameDialog.waitFor({ state: 'hidden' });
    await toolbar.getByRole('button', { name: 'Delete' }).click();
    const deleteDialog = page.getByRole('dialog', { name: 'Delete chat?' });
    await deleteDialog.getByRole('button', { name: 'Cancel' }).click();
    await deleteDialog.waitFor({ state: 'hidden' });
    const content = toolbar.getByRole('button', { name: 'Content' });
    await content.press('Enter');
    const contentSidebar = history.getByRole('complementary', { name: 'Conversation content' });
    await contentSidebar.getByText('No files or terminal outputs in this conversation.').waitFor();
    await page.keyboard.press('Escape');
    await contentSidebar.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Content');

    async function checkTimeline(container) {
        const disclosures = container.locator('.reasoning-disclosure');
        assert.equal(await disclosures.count(), 2);
        const journal = disclosures.first();
        const summary = journal.locator(':scope > summary');
        assert.equal(await journal.evaluate(node => node.open), false);
        assert.equal(await summary.locator('canvas').evaluate(canvas =>
            canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((alpha, i) => i % 4 === 3 && alpha > 0)), true);
        await summary.press('Enter');
        const entries = await journal.locator('.reasoning-entries > *').allTextContents();
        assert.equal(entries.length, 3);
        assert.match(entries[0], /Deep reasoning.*Checking saved posts\./);
        assert.match(entries[1], /Searched the web/);
        assert.match(entries[2], /Deep reasoning.*Reviewing search results\./);
        await journal.locator('[data-tool-icon="search"]').waitFor();
        await journal.getByText('Searched the web', { exact: true }).click();
        const preview = journal.getByRole('region', { name: 'Searched the web preview' });
        await preview.getByRole('link', { name: 'https://example.test/posts' }).waitFor();
        assert.equal(await preview.getByRole('link').count(), 1);
        await disclosures.nth(1).locator(':scope > summary').click();
        await disclosures.nth(1).getByText('Reading the older profile.').waitFor();
        assert.equal(await disclosures.nth(1).getByText('inspect profile', { exact: true }).count(), 0);
        assert.equal(await disclosures.nth(1).locator('.reasoning-tool').count(), 0);
        assert.equal(await disclosures.nth(1).getByText('Profile checked.', { exact: true }).count(), 0);
    }

    await checkTimeline(history);
    const savedTurn = history.locator('.history-turn').filter({ has: page.getByText('hello', { exact: true }) });
    const savedActions = savedTurn.getByRole('group', { name: 'Response actions' });
    assert.deepEqual(await savedActions.getByRole('button').allTextContents(), ['', '', '']);
    assert.equal(await savedActions.getByRole('button').evaluateAll(buttons => buttons.every(button => {
        const style = getComputedStyle(button);
        return style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.borderTopWidth === '0px';
    })), true);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await savedTurn.getByRole('button', { name: 'Copy prompt' }).press('Enter');
    await savedTurn.getByText('Copied', { exact: true }).waitFor();
    await history.getByText('Prompt copied.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'hello');
    await savedActions.getByRole('button', { name: 'Copy response' }).click();
    await history.getByText('Response copied.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Saved answer');
    const share = savedActions.getByRole('button', { name: 'Share response' });
    await share.click();
    const sharing = page.getByRole('dialog', { name: 'Share response' });
    const markdown = page.waitForEvent('download');
    await sharing.getByRole('button', { name: 'Save as Markdown' }).click();
    assert.equal((await markdown).suggestedFilename(), 'Aetheria-response.md');
    await page.keyboard.press('Escape');
    await sharing.waitFor({ state: 'hidden' });
    assert.equal(await share.evaluate(node => document.activeElement === node), true);
    await page.route(backendOrigin + '/api/sessions/saved-chat/content*', route => route.fulfill({ json: { content: [
        { content_type: 'upload', reference_id: 'file', message_id: 'saved-run', metadata: { filename: 'original.txt' } },
        { content_type: 'upload', reference_id: 'old', metadata: { filename: 'earlier.csv' } },
        { content_type: 'upload', reference_id: 'generated', metadata: { filename: 'generated.png', is_generated: true } },
    ] } }));
    const pdf = await capturePrintDocument(page, savedActions.getByRole('button', { name: 'Export conversation PDF' }));
    assert.ok(pdf.includes('<title>Saved conversation</title>'));
    assert.ok(pdf.includes('original.txt') && pdf.includes('earlier.csv'));
    assert.ok(!pdf.includes('generated.png'));
    assert.ok(pdf.includes('<div class="user-body" dir="auto">hello</div>'));
    assert.ok(pdf.includes('<p>Saved answer</p>'));
    assert.ok(!pdf.includes('Reading the older profile.'));
    await capture(page, 'history-reasoning');
    const scrollport = history.locator('.history-reader-body');
    const wheelTarget = await scrollport.boundingBox();
    const thought = history.getByRole('region', { name: 'Deep reasoning text' }).filter({ hasText: 'Reading the older profile.' });
    assert.equal(await thought.evaluate(node => node.scrollHeight > node.clientHeight), true);
    const start = await scrollport.evaluate(node => { node.scrollTop = 0; return node.scrollTop; });
    const wheelY = wheelTarget.y + wheelTarget.height / 2;
    const scroller = await scrollport.elementHandle();
    await page.mouse.move(52, wheelY);
    await page.mouse.wheel(0, 240);
    await page.waitForFunction(({ scroller, start }) => scroller.scrollTop > start, { scroller, start });
    const afterLeftWheel = await scrollport.evaluate(node => node.scrollTop);
    await page.mouse.move(1388, wheelY);
    await page.mouse.wheel(0, -240);
    await page.waitForFunction(({ scroller, afterLeftWheel }) => scroller.scrollTop < afterLeftWheel, { scroller, afterLeftWheel });
    assert.equal(await thought.evaluate(node => node.scrollTop), 0);
    const pill = history.getByRole('form', { name: 'Continue conversation' });
    const particles = pill.locator('.history-reply-particles');
    const particleLayer = await particles.elementHandle();
    assert.equal(await particles.evaluate(node => getComputedStyle(node, '::before').animationName), 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const particleFrame = await particles.evaluate(node => {
        const style = getComputedStyle(node, '::before');
        return { transform: style.transform, repeats: style.animationIterationCount };
    });
    assert.equal(particleFrame.repeats, 'infinite, infinite');
    await page.waitForFunction(({ layer, previous }) => getComputedStyle(layer, '::before').transform !== previous,
        { layer: particleLayer, previous: particleFrame.transform });
    await capture(page, 'history-reply-particles');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const collapsed = (await pill.boundingBox()).width;
    await pill.getByRole('button', { name: 'Ask anything' }).press('Enter');
    const draft = pill.getByRole('textbox', { name: 'Ask anything' });
    await draft.waitFor();
    assert.equal(await particles.evaluate((node, initial) => node === initial, particleLayer), true);
    assert.equal(await draft.evaluate(node => document.activeElement === node), true);
    assert.ok((await pill.boundingBox()).width > collapsed);
    assert.equal(await pill.getByRole('button', { name: 'Send message' }).isDisabled(), true);
    await capture(page, 'history-reply');
    await page.setViewportSize({ width: 390, height: 760 });
    assert.equal(await history.locator('.history-reader-body').evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await capture(page, 'history-reader-mobile');
    await history.locator('.reasoning-disclosure').first().scrollIntoViewIfNeeded();
    await capture(page, 'history-reasoning-mobile');
    await draft.fill('How did those posts perform?');
    await draft.press('Escape');
    await pill.getByRole('button', { name: 'Continue your draft' }).click();
    assert.equal(await draft.inputValue(), 'How did those posts perform?');
    const fileChooser = page.waitForEvent('filechooser');
    await pill.getByRole('button', { name: 'Attach files' }).click();
    await (await fileChooser).setFiles({ name: 'posts.txt', mimeType: 'text/plain', buffer: Buffer.from('post notes') });
    await pill.getByText('posts.txt', { exact: true }).waitFor();
    page.once('dialog', dialog => dialog.dismiss());
    await history.getByRole('button', { name: /Back to chats from/ }).click();
    assert.equal(await draft.inputValue(), 'How did those posts perform?');
    assert.ok(await pill.getByText('posts.txt', { exact: true }).isVisible());
    await draft.press('Enter');
    const newTurn = history.locator('.history-turn').filter({ hasText: 'How did those posts perform?' });
    await newTurn.getByText('Reasoning', { exact: true }).waitFor();
    const orb = await newTurn.locator('canvas').elementHandle();
    assert.equal(await history.getByText('Saved answer', { exact: true }).count(), 1);
    assert.equal(await page.getByRole('main', { name: 'Aetheria conversation' }).count(), 0);
    await pill.getByRole('button', { name: 'Stop response' }).waitFor();
    reasoning.resolve();
    await newTurn.getByText('The posts', { exact: true }).waitFor();
    assert.equal(await newTurn.getByRole('group', { name: 'Response actions' }).count(), 0);
    const summary = newTurn.locator('.reasoning-summary');
    assert.equal(await summary.locator('canvas').evaluate((node, initial) => node === initial, orb), true);
    await summary.press('Enter');
    await newTurn.getByText('Comparing the saved posts.', { exact: true }).waitFor();
    await capture(page, 'history-stream-mobile');
    finish.resolve();
    await newTurn.getByText('The posts performed well.', { exact: true }).waitFor();
    await newTurn.getByRole('button', { name: 'Copy response' }).waitFor();
    await pill.getByRole('button', { name: 'Send message' }).waitFor();
    assert.equal(await draft.inputValue(), '');
    const sent = calls.filter(call => call.event === 'send_message');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body.conversationId, 'saved-chat');
    assert.equal(sent[0].body.message, 'How did those posts perform?');
    assert.equal(sent[0].body.files[0].name, 'posts.txt');
    await page.setViewportSize({ width: 1440, height: 900 });
    await capture(page, 'history-stream-desktop');
    assert.equal(await history.isVisible(), true);
    assert.deepEqual(errors, []);
});

test('performance audit: returning users skip onboarding UI and stay within the home JS budget', {
    skip: !process.env.TEST_DESKTOP_FLOW_URL && 'Measures production chunks',
}, async t => {
    const { gzipSync } = require('node:zlib');
    const { page, calls, errors } = await fixture(t, { finished: true });
    const scripts = [];
    page.on('response', response => {
        const url = new URL(response.url());
        if (url.origin === origin && url.pathname.endsWith('.js')) scripts.push(response);
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Profile', exact: true }).waitFor();
    assert.equal(calls.filter(call => call.type === 'onboarding').length, 1);
    assert.ok(scripts.length && !scripts.some(script => script.url().includes('OnboardingScreen')));
    const bodies = await Promise.all(scripts.map(script => script.body()));
    const bytes = bodies.reduce((total, body) => total + gzipSync(body).length, 0);
    t.diagnostic(`${scripts.length} scripts, ${bytes} gzip bytes through home`);
    assert.ok(bytes < 265_000, 'Check for new eager dependencies in the signed-in home bundle');
    assert.deepEqual(errors, []);
});

test('performance audit: typing in a hundred-turn conversation preserves the draft and transcript', async t => {
    const { page, errors } = await fixture(t, { finished: true });
    const runs = Array.from({ length: 100 }, (_, i) => ({
        run_id: 'turn-' + i, user_message: 'Question ' + i, content: '## Answer ' + i + '\n\nSome **formatted** text.',
    }));
    await page.route(backendOrigin + '/api/sessions/saved-chat/history', route => route.fulfill({ json: { runs } }));
    await page.goto(origin + '/?conversation=saved-chat');
    await signIn(page);
    const turns = page.locator('.conversation-turn');
    await turns.nth(99).waitFor();
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    await input.click();
    const session = await page.context().newCDPSession(page);
    await session.send('Performance.enable');
    async function scriptTime() {
        const { metrics } = await session.send('Performance.getMetrics');
        return metrics.find(metric => metric.name === 'ScriptDuration').value;
    }
    // Timings vary across machines. Keep the samples diagnostic and assert behavior.
    const alphabet = 'abcdefghijklmnopqrstuvwxyz';
    const samples = [];
    for (let i = 0; i < 4; i++) {
        const start = await scriptTime();
        await input.pressSequentially(alphabet);
        samples.push(Math.round(((await scriptTime()) - start) * 1000));
    }
    t.diagnostic(`Script milliseconds per 26 keys: ${samples.join(', ')}`);
    assert.equal(await input.inputValue(), alphabet.repeat(4));
    assert.equal(await turns.count(), 100);
    assert.equal(await turns.getByRole('heading').count(), 100);
    assert.deepEqual(errors, []);
});

test('performance audit: the service worker persists cache misses and reloads offline', {
    skip: !process.env.TEST_DESKTOP_FLOW_URL && 'Requires the production service worker',
}, async t => {
    const { page, errors } = await fixture(t, { serviceWorkers: 'allow', width: 390 });
    await page.goto(origin);
    await page.locator('#auth-panel-login').waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    // A fresh query exercises the runtime cache separately from installation.
    const asset = await page.locator('script[type=module][src]').first().evaluate(script => script.src + '?runtime-cache');
    const read = () => page.evaluate(async url => {
        const response = await fetch(url);
        if (!response.ok) throw new Error('Failed to read cached script');
        return (await response.arrayBuffer()).byteLength;
    }, asset);
    const size = await read();
    assert.ok(size > 0);
    await page.waitForFunction(async url => Boolean(await caches.match(url)), asset);
    await page.context().setOffline(true);
    assert.equal(await read(), size);
    await page.reload();
    await page.locator('#auth-panel-login').waitFor();
    assert.deepEqual(errors, []);
});

test('automatic updates wait for both prompt and attachment to clear', {
    skip: !process.env.TEST_DESKTOP_FLOW_URL && 'Service worker registration requires the production build',
}, async t => {
    const { page } = await fixture(t, { finished: true });
    await page.addInitScript(() => {
        const workers = Object.assign(new EventTarget(), { controller: {}, register: async () => {} });
        Object.defineProperty(navigator, 'serviceWorker', { value: workers });
    });
    await page.goto(origin);
    await signIn(page);
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('Keep this draft');
    await page.locator('.home-composer input[type=file]').setInputFiles({
        name: 'draft.txt', mimeType: 'text/plain', buffer: Buffer.from('Keep this file'),
    });
    await page.evaluate(() => {
        navigator.serviceWorker.controller = {};
        navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
    });
    assert.equal(await input.inputValue(), 'Keep this draft');
    await input.fill('');
    const reload = page.waitForEvent('framenavigated', frame => frame === page.mainFrame());
    await page.getByRole('button', { name: 'Remove draft.txt' }).click();
    await reload;
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
});

test('device changes from two open tabs preserve both preferences', async t => {
    const { page } = await fixture(t, { finished: true });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const other = await page.context().newPage();
    await other.goto(origin);
    await other.getByRole('button', { name: 'Profile', exact: true }).click();
    for (const tab of [page, other]) await tab.getByText('Settings', { exact: true }).click();
    await other.getByRole('button', { name: 'Appearance', exact: true }).click();
    await page.getByRole('button', { name: 'General', exact: true }).click();
    await page.getByRole('switch', { name: /Automatic web app updates/ }).click();
    const animatedIcons = other.getByRole('switch', { name: /Animated icons/ });
    assert.equal(await animatedIcons.isChecked(), false);
    await animatedIcons.click();
    const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('aetheria-web-device-settings')));
    assert.equal(settings.autoCheckUpdates, false);
    assert.equal(settings.animatedIcons, true);
});

test('Account opens over home and saves desktop personalization without loading the workspace', async t => {
    const { page, calls, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference' });
    await page.goto(origin);
    await signIn(page);
    const profile = page.getByRole('button', { name: 'Profile', exact: true });
    await profile.click();
    const account = page.getByRole('dialog', { name: 'Account', exact: true });
    assert.equal(await account.evaluate(element => getComputedStyle(element).animationName), 'account-window-enter');
    await account.getByText('125', { exact: true }).waitFor();
    assert.equal(await account.getByRole('button', { name: 'Desktop Integration' }).count(), 0);
    assert.equal(await account.getByRole('button', { name: 'Computer Use' }).count(), 0);
    assert.equal(await account.getByText('Qwen2.5-Omni 3B').count(), 0);
    await capture(page, 'account-desktop');
    await account.getByRole('button', { name: 'Personalization', exact: true }).click();
    const panel = account.getByRole('main');
    async function assertPersonalizationFits() {
        assert.equal(await panel.evaluate(element => element.scrollWidth <= element.clientWidth), true,
            'Personalization should fit without horizontal scrolling');
        const [content, heading] = await Promise.all([
            panel.boundingBox(), panel.getByRole('heading', { name: 'Personalization' }).boundingBox(),
        ]);
        assert.ok(heading.x > content.x, 'The heading should stay clear of the sidebar');
    }
    await assertPersonalizationFits();
    const shortcut = account.getByRole('switch', { name: 'Build with code' });
    await shortcut.focus();
    await page.keyboard.press('Space');
    assert.equal(await shortcut.isChecked(), true);
    await assertPersonalizationFits();
    await capture(page, 'personalization-desktop');
    await account.getByRole('button', { name: 'Save preferences', exact: true }).click();
    await account.getByText('Preferences saved.', { exact: true }).waitFor();
    const saved = calls.find(call => call.body?.action === 'preferences');
    assert.equal(saved.authorization, `Bearer ${token}`);
    assert.deepEqual(saved.body.preferences, { goals: ['coding'], start: 'chat', responseStyle: 'default' });

    await page.setViewportSize({ width: 390, height: 650 });
    await assertPersonalizationFits();
    await capture(page, 'personalization-phone');

    await account.getByRole('button', { name: 'Sections', exact: true }).click();
    await account.getByText('Settings', { exact: true }).click();
    await account.getByRole('button', { name: 'Appearance', exact: true }).click();
    await account.getByRole('combobox', { name: 'Theme', exact: true }).selectOption('light');
    await account.locator('xpath=self::*[@data-theme="light"]').waitFor();
    await page.locator('html[data-theme-transition]').waitFor({ state: 'detached' });
    assert.equal(await account.getAttribute('data-theme'), 'light');
    await capture(page, 'account-phone');
    await page.keyboard.press('Escape');
    await account.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.matches('.home-dock-toggle'));
    assert.equal(await page.getByTitle('Aetheria workspace').count(), 0);
    assert.deepEqual(errors, []);
});

test('weekday tasks created on Friday evening start Monday at local time', async t => {
    const { page, calls } = await fixture(t, { finished: true, timezoneId: 'America/New_York' });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Tasks', exact: true }).click();
    await page.clock.setFixedTime(new Date('2026-03-06T23:00:00Z'));
    await page.getByRole('button', { name: 'New task' }).click();
    await page.getByLabel('Task Name', { exact: true }).fill('Weekday report');
    await page.getByLabel('Repeat', { exact: true }).selectOption('weekdays');
    await page.getByRole('button', { name: 'Create Task', exact: true }).click();
    await page.getByRole('button', { name: 'Open Weekday report' }).waitFor();
    const created = calls.find(call => call.type === 'create-task').body;
    assert.equal(created.metadata.schedule_date, '2026-03-09');
    assert.equal(created.deadline, '2026-03-09T13:00:00.000Z');
    assert.equal(created.metadata.next_run_at, created.deadline);
});

test('Tasks creates a scheduled task and returns to home', async t => {
    const { page, calls, errors } = await fixture(t, { finished: true, width: 390, height: 680, reducedMotion: 'no-preference' });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Workspace sidebar' }).click();
    await page.getByRole('navigation', { name: 'Workspace shortcuts' }).getByRole('button', { name: 'Tasks', exact: true }).click();
    const taskWindow = page.getByRole('dialog', { name: 'Tasks', exact: true });
    await taskWindow.getByText('Create your first task', { exact: true }).waitFor();
    await capture(page, 'tasks-phone');
    await taskWindow.getByRole('button', { name: 'New task' }).click();
    await page.getByLabel('Task Name', { exact: true }).fill('Review project notes');
    await page.getByLabel('Repeat', { exact: true }).selectOption('daily');
    await page.getByRole('button', { name: 'Create Task', exact: true }).click();
    await taskWindow.getByRole('button', { name: 'Open Review project notes' }).waitFor();
    const created = calls.find(call => call.type === 'create-task').body;
    assert.equal(created.user_id, user.id);
    assert.equal(created.metadata.repeat, 'daily');
    assert.ok(created.metadata.next_run_at);
    await taskWindow.getByRole('button', { name: 'Close tasks' }).click();
    await page.getByRole('heading', { name: 'Hello Robin' }).waitFor();
    assert.deepEqual(errors, []);
});

test('Coder merges cloud deltas without overwriting an open editor', async t => {
    const joined = Promise.withResolvers();
    const { page, errors } = await fixture(t, { finished: true, onJoin: joined.resolve });
    const cursors = [];
    const reads = [];
    const snapshots = [
        { files: [{ path: 'a.txt' }, { path: 'old.txt' }, { path: 'keep.txt' }] },
        { delta: true, removed: ['old.txt'], files: [{ path: 'a.txt' }, { path: 'new.txt' }] },
        { delta: true, removed: [], files: [{ path: 'a.txt' }] },
        { delta: true, removed: [], files: [], sandbox_id: 'replacement' },
        { sandbox_id: 'replacement', files: [{ path: 'other.txt' }] },
    ];
    await page.route(`${backendOrigin}/api/**`, route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/github/clone')) return route.fulfill({ json: { folder: 'demo' } });
        if (path.endsWith('/workspace/tree')) {
            cursors.push(route.request().postDataJSON().cursor);
            return route.fulfill({ json: { sandbox_id: 'first', cursor: String(cursors.length), ...snapshots.shift() } });
        }
        if (path.endsWith('/workspace/file-content')) {
            reads.push(route.request().postDataJSON().path);
            return route.fulfill({ json: { editable: true, content_revision: String(reads.length), content: 'Version ' + reads.length } });
        }
        if (path.endsWith('/workspace/save-file')) {
            assert.equal(route.request().postDataJSON().expected_revision, '2');
            return route.fulfill({ status: 409, json: { error: 'Remote conflict' } });
        }
        return route.fallback();
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Coder Workspace', exact: true }).click();
    const coder = page.getByRole('dialog', { name: 'Coder Workspace' });
    const button = name => coder.getByRole('button', { name, exact: true });
    await button('GitHub').click();
    await coder.getByRole('textbox', { name: 'GitHub URL' }).fill('https://github.com/example/demo');
    await button('Clone').click();
    await button('a.txt').click();
    await coder.getByText('Version 1').waitFor();
    const { body, emit } = await joined.promise;
    const change = () => emit('sandbox-command-update', { conversationId: body.conversationId, filesChanged: true });
    change();
    change();
    await coder.getByText('Version 2').waitFor();
    await button('new.txt').waitFor();
    await button('keep.txt').waitFor();
    assert.equal(await button('old.txt').count(), 0);
    await button('Edit file').click();
    const editor = coder.getByLabel('Edit a.txt');
    await editor.fill('draft');
    change();
    await coder.getByText(/Your edits are preserved/).waitFor();
    await button('Save').click();
    await coder.getByText(/Remote conflict/).waitFor();
    await capture(page, 'coder-cloud-conflict');
    assert.equal(await editor.inputValue(), 'draft');
    change();
    await button('other.txt').waitFor();
    assert.equal(await editor.inputValue(), 'draft');
    page.once('dialog', dialog => dialog.accept());
    await button('Close editor').click();
    await coder.getByText('This file was removed from the cloud workspace.').waitFor();
    assert.deepEqual(cursors, [undefined, '1', '2', '3', undefined]);
    assert.deepEqual(reads, ['a.txt', 'a.txt']);
    assert.deepEqual(errors, []);
});

test('Arsenal workspace projects and deployments survive live, catchup and history views', async t => {
    const sent = Promise.withResolvers();
    const { page, errors } = await fixture(t, { finished: true, onChat: packet => {
        packet.receipt({});
        sent.resolve(packet);
        return true;
    } });
    const events = [];
    const project = 'studio-' + 'launch'.repeat(9);
    function result(agent_name, name, tool_output, tool_call_error = false) {
        const tool_call_id = String(events.length);
        for (const type of ['tool_start', 'tool_end']) {
            const tool = { tool_name: name, tool_call_id };
            if (type === 'tool_end') Object.assign(tool, { tool_output, tool_call_error });
            events.push({ channel: 'agent_step', type, name, agent_name, tool_call_id, tool, sequence: events.length });
        }
    }
    result('Aetheria_Coder', 'arsenal_search', 'private-catalog');
    result('Aetheria_Coder', 'list_projects', 'Here are your Vercel projects:\n- **' + project + '** (ID: `private-id`, Framework: nextjs)');
    result('Aetheria_Coder', 'list_projects', 'Here are your Supabase projects:\n- **media** (Ref: `private-ref`, Region: us-east-1)');
    result('Aetheria_Computer', 'get_project_details', "Details for project 'web':\n**Name**: web\n**ID**: `private-id`\n**Framework**: vite\n**Domains**: private-domain");
    result('Creation workflow', 'get_project_details', "Details for project 'clips':\n**Name**: clips\n**ID/Ref**: `private-ref`\n**Region**: eu-west-1\n**Database Host**: private-host");
    result('Creation workflow', 'list_projects', 'Here are your Vercel projects:\n- **private-failed** (ID: `id`, Framework: vite)', true);
    result('Creation workflow', 'get_project_details', 'Error:\n**Name**: private-name\n**Framework**: vite');
    result('Aetheria_Coder', 'search_code', "{'status': 'success', 'matches': [{'path': 'app.ts', 'line': 7, 'text': 'private-source'}]}");
    result('Aetheria_Computer', 'list_tabs', { status: 'success', tabs: [{ url: 'https://example.test/docs' }] });
    result('Creation workflow', 'read_timeline', { scene_frames: [12, 18], fps: 30, script: 'private-script' });
    result('Cyber', 'inspect_runtime_logs', { status: 'ok', unverified_summary: { records: 3, body: 'private-log' } });
    result('Creation workflow', 'list_deployments', "Recent deployments for 'web':\n- **READY**: private-commit\nprivate-body (Deployed on 2026-12-23 12:00:00 UTC)");
    const expected = [project + 'Vercel · nextjs', 'mediaSupabase · us-east-1', 'webVercel · vite',
        'clipsSupabase · eu-west-1', 'app.tsLine 7', 'example.test/docs', '2 scenes30 frames · 30 fps',
        'Log records3', 'webREADY · 2026-12-23 12:00:00 UTC'];
    async function check() {
        const panel = page.locator('.reasoning-disclosure');
        await panel.locator('.reasoning-summary').click();
        await panel.getByText('Reviewed projects · 2').waitFor({ timeout: 3000 });
        for (const button of await panel.locator('.reasoning-tool-row').all()) await button.click();
        const rows = panel.locator('.activity-results li');
        await rows.nth(expected.length - 1).waitFor();
        assert.deepEqual(await rows.allTextContents(), expected);
        assert.deepEqual(await panel.locator('[data-tool-icon]').evaluateAll(icons => icons.map(icon => icon.dataset.toolIcon)),
            ['case', 'case', 'case', 'code', 'browser', 'film', 'list', 'rocket']);
        assert.doesNotMatch(await panel.textContent(), /private-|arsenal/i);
        assert.equal(await rows.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth)), true);
    }
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Check projects');
    await page.getByRole('button', { name: 'Send message' }).click();
    const { body, emit } = await sent.promise;
    for (const event of events) emit(event.channel, { id: body.id, ...event });
    await check();
    await capture(page, 'workspace-projects');
    result('Creation workflow', 'list_deployments', "Recent deployments for 'web':\n- **ERROR**: private-message (Deployed on 2026-12-22 11:00:00 UTC)");
    emit('run_catchup', { conversationId: body.conversationId, messageId: body.id, status: 'completed', content: 'Checked.', events });
    await page.getByText('Checked.', { exact: true }).waitFor();
    expected.push('webERROR · 2026-12-22 11:00:00 UTC');
    await page.getByText('Reviewed deployments · 2').waitFor();
    assert.deepEqual(await page.locator('.activity-results li').allTextContents(), expected);
    await page.route(backendOrigin + '/api/sessions/saved-chat/history*', route => route.fulfill({ json: { runs: [
        { run_id: 'projects', user_message: 'Check projects', content: 'Checked.', metadata: { activity_events: events } },
    ] } }));
    await page.reload();
    await page.getByRole('button', { name: 'Window controls' }).click();
    await page.getByRole('button', { name: 'Toggle Theme' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await check();
    await capture(page, 'workspace-projects-mobile');
    await page.locator('.activity-results li').last().evaluate(row => row.scrollIntoView({ block: 'center' }));
    await capture(page, 'workspace-deployments-mobile');
    assert.deepEqual(errors, []);
});

test('Arsenal groups parallel worker results in live chat and saved history', async t => {
    const sent = Promise.withResolvers();
    const { page, errors } = await fixture(t, { finished: true, onChat: packet => {
        packet.receipt({});
        sent.resolve(packet);
        return true;
    } });
    const events = [];
    const step = (worker_run_id, type, fields = {}) => events.push({
        channel: 'agent_step', type, worker_run_id, worker_role: worker_run_id === 'a' ? 'Research' : 'Presentation',
        agent_name: 'Agent', sequence: events.length, invocation_id: fields.tool_call_id, ...fields,
    });
    step('a', 'worker_start');
    step('b', 'worker_start');
    step('a', 'tool_end', { name: 'web_search', tool_call_id: '1', tool: { result: [{ url: 'https://example.test/a' }] } });
    step('b', 'tool_end', { name: 'list_repositories', tool_call_id: '1', tool: { result: 'example/slides' } });
    step('a', 'tool_end', { name: 'arsenal_browse', tool: { result: 'private text' } });
    step('a', 'tool_end', { name: 'web_search', tool_call_id: '2', tool: { result: [
        { url: 'https://example.test/a' }, { url: 'https://support.google.com/docs' }, { url: 'https://user:pass@example.test/' },
        { url: 'https://www.youtube.com/watch?v=slides' },
    ] } });
    step('b', 'worker_end', { worker_status: 'failed' });
    step('a', 'worker_end', { worker_status: 'completed', worker_result: 'Research complete.' });
    async function checkWorkers() {
        await page.getByText('2 agents · 2 tools', { exact: true }).waitFor();
        await page.locator('.reasoning-summary').press('Enter');
        const workers = page.locator('.activity-worker');
        await workers.first().locator(':scope > summary').waitFor();
        await workers.first().locator(':scope > summary').press('Enter');
        await workers.last().locator(':scope > summary').click();
        await workers.first().getByText('Searched the web').click();
        await workers.last().getByText('Reviewed repositories').click();
        await workers.last().getByRole('link', { name: 'example/slides' }).waitFor();
        assert.deepEqual(await workers.first().getByRole('link').evaluateAll(links => links.map(link => link.href)),
            ['https://example.test/a', 'https://support.google.com/docs', 'https://www.youtube.com/watch?v=slides']);
        await workers.first().locator('[data-brand="google"] img').evaluate(image => image.decode());
        assert.equal(await workers.first().locator('[data-brand="youtube"] svg').count(), 1);
        assert.equal(await workers.first().locator('.source-icon').count(), 3);
        const search = workers.first().getByRole('button', { name: /Searched the web/ });
        await search.press('Enter');
        assert.equal(await workers.first().getByRole('link').count(), 0);
        await search.press('Space');
        await workers.first().getByRole('link').first().waitFor();
        const track = workers.first().locator('.t-acc-panel');
        const motion = await track.evaluate(node => getComputedStyle(node).transitionDuration);
        assert.equal(motion, page.viewportSize().width === 390 ? '0s' : '0.25s');
        await workers.first().getByRole('link').first().hover();
        assert.ok(await workers.first().getByRole('link').evaluateAll(links => links.every(link =>
            getComputedStyle(link).textDecorationLine === 'none' &&
            getComputedStyle(link.querySelector('.source-copy')).whiteSpace === 'nowrap')));
        assert.equal(await workers.last().getByRole('link').count(), 1);
        assert.doesNotMatch(await page.locator('.reasoning-disclosure').textContent(), /private text|arsenal|user:pass/i);
        assert.match(await workers.last().textContent(), /Failed/);
        await workers.first().getByText('Research complete.').waitFor();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Review slides');
    await page.getByRole('button', { name: 'Send message' }).click();
    const { body, emit } = await sent.promise;
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    for (const event of events) emit(event.channel, { id: body.id, ...event });
    await checkWorkers();
    await capture(page, 'arsenal-live');
    await page.route(backendOrigin + '/api/sessions/saved-chat/history*', route => route.fulfill({ json: { runs: [
        { run_id: 'workers', user_message: 'Review slides', content: 'Reviewed.', metadata: { activity_events: events.reverse() } },
    ] } }));
    await page.reload();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Window controls' }).click();
    await page.getByRole('button', { name: 'Toggle Theme' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await checkWorkers();
    await capture(page, 'arsenal-history');
    assert.deepEqual(errors, []);
});

test('Search icons load on demand without page paths and fall back on errors', async t => {
    const { page, errors } = await fixture(t, { finished: true, width: 320, onChat: ({ body, emit, receipt }) => {
        receipt({});
        emit('agent_step', { id: body.id, type: 'tool_end', name: 'web_search', tool: { result: [
            { url: 'https://example.org/articles/' + 'long'.repeat(50) + '?q=private' },
            { url: 'https://example.net/path' }, { url: 'http://127.0.0.1/local' },
        ] } });
        return true;
    } });
    const requests = [];
    await page.route('https://icons.duckduckgo.com/**', route => {
        requests.push([route.request().url(), route.request().headers().referer]);
        return route.request().url().endsWith('example.org.ico')
            ? route.fulfill({ path: path.join(root, 'assets/icon.png'), contentType: 'image/png' })
            : route.fulfill({ status: 404 });
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Find articles');
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByText('1 agent · 1 tool', { exact: true }).click();
    const toggle = page.getByRole('button', { name: /Searched the web/ });
    await toggle.waitFor();
    assert.deepEqual(requests, []);
    await toggle.click();
    const links = page.locator('.source-link');
    await links.first().locator('img').evaluate(image => image.decode());
    await links.nth(1).locator('.source-icon svg').waitFor();
    assert.deepEqual(requests.sort(), [
        ['https://icons.duckduckgo.com/ip3/example.net.ico', undefined],
        ['https://icons.duckduckgo.com/ip3/example.org.ico', undefined],
    ]);
    assert.ok(await links.first().evaluate(node => node.scrollWidth <= node.clientWidth));
    assert.deepEqual(errors, []);
});

test('Arsenal previews exclude sensitive fields and group only matching spreadsheets', async t => {
    const { page, errors } = await fixture(t, { finished: true, onChat: ({ body, emit, receipt }) => {
        receipt({});
        const tool = (name, result) => emit('agent_step', { id: body.id, type: 'tool_end', name, tool: { result } });
        tool('read_latest_emails', 'From: Example\nSubject: Code 123456\nSnippet: secret');
        tool('navigate', { url: 'https://example.test/page?token=secret#secret' });
        tool('search_images', { ok: true, results: [
            { title: '<svg onload=alert(1)>', source_page: 'https://images.test/', thumbnail_url: 'javascript:bad' },
        ] });
        tool('computer', { metadata: { kind: 'computer_tool_output', preview_type: 'text',
            inline: { redacted: true, text_preview: 'secret' } } });
        tool('web_search', { metadata: { kind: 'web_search_tool_output', inline: { links: [] } } });
        for (const spreadsheet_id of ['a', 'a', 'b']) {
            tool('read_range', { metadata: { kind: 'google_sheets_tool_output', spreadsheet_id, title: 'Sheet ' + spreadsheet_id,
                preview_type: 'sheet_table', inline: { columns: ['Project', 'Status', 'Slides'], rows: [['Launch', 'Ready', 12]] } } });
        }
        tool('read_file', { ok: true, path: 'notes/launch.md', hostname: 'Workspace' });
        tool('update_sheet', { metadata: { kind: 'google_sheets_tool_output', title: 'Saved spreadsheet' } });
        tool('run_command', { metadata: { kind: 'computer_tool_output', preview_type: 'terminal',
            title: 'Checked files', inline: { command: 'ls notes', stdout_preview: 'launch.md' } } });
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Review updates');
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByText('1 agent · 8 tools', { exact: true }).click();
    const panel = page.locator('.reasoning-entries');
    for (const button of await panel.locator('.t-acc-head').all()) await button.click();
    await panel.getByText('Code ••••').waitFor();
    await panel.getByText('<svg onload=alert(1)>').waitFor();
    assert.equal(await panel.locator('img, svg[onload]').count(), 0);
    assert.equal(await panel.getByRole('link', { name: 'example.test · Homepage' }).getAttribute('href'), 'https://example.test/');
    assert.doesNotMatch(await panel.textContent(), /secret|123456/);
    await panel.getByText('Spreadsheet activity · 2 results').waitFor();
    assert.equal(await panel.getByText('Sheet a', { exact: true }).count(), 2);
    await panel.getByText('notes/launch.md').waitFor();
    await panel.getByText('Saved spreadsheet', { exact: true }).waitFor();
    assert.equal(await panel.getByRole('button', { name: 'Saved spreadsheet' }).count(), 0);
    assert.equal(await panel.getByRole('cell', { name: 'Ready' }).count(), 3);
    assert.equal(await panel.locator('pre.terminal-result').textContent(), 'ls notes\nlaunch.md');
    await capture(page, 'arsenal-results');
    await page.setViewportSize({ width: 390, height: 844 });
    await panel.locator('pre.terminal-result').scrollIntoViewIfNeeded();
    await capture(page, 'arsenal-results-mobile');
    assert.deepEqual(errors, []);
});

test('Inline specialists keep live and replayed activity scoped by run', { timeout: 45000 }, async t => {
    const sent = Promise.withResolvers();
    const { page, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference', onChat: packet => {
        packet.receipt({});
        sent.resolve(packet);
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Review the release');
    await page.getByRole('button', { name: 'Send message' }).click();
    const { body, emit } = await sent.promise;
    const events = [];
    function step(fields) {
        const event = { channel: 'agent_step', sequence: events.length, ...fields };
        events.push(event);
        emit(event.channel, { id: body.id, ...event });
    }
    const coder = { delegation_id: 'one', delegated_agent: 'coder' };
    const computer = { delegation_id: 'two', delegated_agent: 'computer' };
    const creation = { worker_run_id: 'three', worker_role: 'Creation' };
    const cyber = { worker_run_id: 'four', worker_role: 'Cyber' };
    step({ ...coder, type: 'delegation_start', task_description: 'Check the build' });
    step({ ...coder, type: 'tool_start', name: 'run_tests' });
    step({ ...computer, type: 'delegation_start' });
    step({ ...computer, type: 'tool_start', name: 'observe_screen' });
    step({ ...creation, type: 'worker_start' });
    step({ ...creation, type: 'worker_end', worker_status: 'completed', worker_result: 'Rendered trailer.' });
    step({ ...cyber, type: 'tool_start', name: 'inspect_runtime_logs' });
    const rows = page.locator('[data-specialist]');
    await page.locator('.reasoning-summary').press('Enter');
    await rows.last().getByText('Analyzing').waitFor();
    assert.deepEqual(await rows.locator('summary strong').allTextContents(), ['Coder', 'Computer', 'Creation', 'Cyber']);
    await rows.first().getByText('Running tests').waitFor();
    const pulse = rows.first().locator('.specialist-indicator i');
    assert.equal(await pulse.evaluate(el => getComputedStyle(el).animationName), 'specialist-pulse');
    await capture(page, 'specialists-live');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await pulse.evaluate(el => getComputedStyle(el).animationName), 'none');
    await rows.first().locator('summary').press('Enter');
    step({ ...coder, type: 'delegation_end', success: false, error: 'Tests failed.' });
    await rows.first().getByText('Tests failed.').waitFor();
    await rows.first().getByText('Check the build').waitFor();
    step({ ...computer, type: 'delegation_end', success: true });
    step({ ...cyber, type: 'worker_end', worker_status: 'paused' });
    await page.route(backendOrigin + '/api/sessions/saved-chat/history*', route => route.fulfill({ json: { runs: [
        { run_id: 'review', user_message: 'Review the release', metadata: { activity_events: events.slice().reverse() } },
    ] } }));
    await page.reload();
    await page.getByRole('button', { name: 'Window controls' }).click();
    await page.getByRole('button', { name: 'Toggle Theme' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.reasoning-summary').click();
    await rows.nth(2).locator('summary').click();
    await rows.nth(2).getByText('Rendered trailer.').waitFor();
    assert.deepEqual(await rows.locator('summary small').allTextContents(), ['Failed', 'Completed', 'Completed', 'Waiting for input']);
    await capture(page, 'specialists-history');
    assert.deepEqual(errors, []);
});

test('Cyber history links back, blocks unfinished replies and restores Cyber mode', { timeout: 45000 }, async t => {
    const sent = Promise.withResolvers();
    const { page, errors } = await fixture(t, { finished: true, onChat: packet => {
        packet.receipt({});
        sent.resolve(packet.body);
        return true;
    } });
    const delegation = { member_id: 'aetheria-cyber', parent_session_id: 'saved-chat' };
    let status = 'PAUSED';
    await page.route(backendOrigin + '/api/sessions/page*', route => route.fulfill({ json: {
        sessions: [{ session_id: 'review', session_title: 'Release review', is_cyber: 1 }], next_cursor: null,
    } }));
    await page.route(backendOrigin + '/api/sessions/review/history*', route => route.fulfill({ json: {
        runs: [{ run_id: 'child', user_message: 'Inspect the release', delegation, status }],
    } }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: 'Search your chats' }).click();
    await page.getByRole('searchbox').fill('cyber');
    const badge = page.locator('.history-workspace-badge[data-workspace="cyber"]');
    await badge.locator('svg').waitFor();
    await badge.click();
    await page.getByText(/Waiting for your reply/).waitFor();
    assert.equal(await page.locator('.history-reply').count(), 0);
    await capture(page, 'cyber-paused');
    await page.getByRole('button', { name: 'Open original chat' }).click();
    await page.getByText('Saved answer', { exact: true }).first().waitFor();
    status = 'COMPLETED';
    await page.locator('.history-back').click();
    await badge.click();
    await page.locator('.history-reply-trigger').click();
    await page.locator('.history-reply textarea').fill('Explain the findings');
    await page.locator('.history-reply-send').click();
    const body = await sent.promise;
    assert.equal(body.conversationId, 'review');
    assert.equal(body.agent_mode, 'cyber');
    assert.deepEqual(errors, []);
});

test('Delegation approval keeps full instructions as text and computer access on desktop', async t => {
    const sent = Promise.withResolvers();
    const { page, errors, calls } = await fixture(t, { finished: true, width: 390, onChat: packet => {
        packet.receipt({});
        sent.resolve(packet);
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Verify approval');
    await page.getByRole('button', { name: 'Send message' }).click();
    const { body, emit } = await sent.promise;
    const taskDetails = '<b>Review</b>\n' + 'Long instruction '.repeat(120);
    emit('user_question', { id: body.id, conversationId: body.conversationId, requestId: randomUUID(),
        questions: ['coder', 'computer', 'cyber'].map(id => ({ id, approval: 'aetheria-' + id, question: 'Allow ' + id + '?',
            taskDetails, options: [{ label: 'Allow once' }, { label: 'Deny' }] })) });
    const details = page.getByText('View full task');
    await details.first().press('Enter');
    const task = page.getByRole('region', { name: 'Full task' });
    assert.equal(await task.textContent(), taskDetails);
    assert.ok(await task.evaluate(node => node.scrollHeight > node.clientHeight && !node.children.length));
    await page.getByRole('group', { name: 'Allow coder?' }).getByLabel('Allow once').check();
    assert.equal(await page.getByLabel('Allow once').count(), 2);
    const cyber = page.getByRole('group', { name: 'Allow cyber?' });
    await cyber.getByLabel('Deny').check();
    await cyber.getByLabel('Allow once').check();
    await page.getByRole('group', { name: 'Allow computer?' }).getByLabel('Deny').check();
    await page.getByRole('button', { name: 'Submit answers' }).click();
    await cyber.waitFor({ state: 'detached' });
    const answer = calls.find(call => call.event === 'submit_user_answers');
    assert.deepEqual(answer.body.answers.cyber.selected, ['Allow once']);
    emit('user_question', { id: body.id, conversationId: body.conversationId, requestId: randomUUID(),
        questions: [{ id: 'cyber', approval: 'aetheria-cyber', question: 'Allow cyber?',
            options: [{ label: 'Allow once' }, { label: 'Deny' }] }] });
    await cyber.getByLabel('Deny').check();
    await page.getByRole('button', { name: 'Submit answers' }).click();
    await cyber.waitFor({ state: 'detached' });
    const denial = calls.findLast(call => call.event === 'submit_user_answers');
    assert.deepEqual(denial.body.answers.cyber.selected, ['Deny']);
    assert.deepEqual(errors, []);
});

test('Coder streams bounded terminal text for the active command only', async t => {
    const sent = Promise.withResolvers();
    const { page, errors } = await fixture(t, { width: 390, finished: true, onChat: packet => {
        packet.receipt({});
        sent.resolve(packet);
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Run checks');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    const { body, emit } = await sent.promise;
    const command = { conversationId: body.conversationId, id: body.id, execution_id: 'job', command: 'npm test' };
    emit('sandbox-command-started', command);
    emit('sandbox-command-update', { ...command, tail: 'x'.repeat(10000) + '<b>progress</b>' });
    await page.locator('.reasoning-summary').click();
    await page.getByText('Terminal · 1 command', { exact: true }).click();
    const output = page.getByRole('region', { name: 'Terminal output' });
    await output.filter({ hasText: '<b>progress</b>' }).waitFor();
    assert.ok((await output.textContent()).length < 8300);
    await capture(page, 'coder-live-terminal');
    emit('sandbox-command-update', { ...command, conversationId: 'other', tail: 'wrong' });
    emit('sandbox-command-finished', { ...command, exit_code: 0, stdout: 'passed' });
    emit('sandbox-command-update', { ...command, tail: 'late' });
    await page.getByText('Terminal · Exit 0').waitFor();
    assert.equal(await output.textContent(), '$ npm test\npassed');
    assert.deepEqual(errors, []);
});

test('Design retries failed preloads and isolates cached deployment versions', async t => {
    const { page, errors } = await fixture(t, { finished: true, width: 1024, height: 768,
        reducedMotion: 'no-preference', serviceWorkers: 'allow' });
    const reads = [];
    await page.route(`${backendOrigin}/api/deploy/**`, route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/projects')) return route.fulfill({ json: { projects: [
            { site_id: 'one', deployments: ['First', 'Second'].map(id => ({ deployment_id: id, project_name: id })) },
        ] } });
        if (!url.pathname.endsWith('/file-content')) return route.fallback();
        const version = url.searchParams.get('deployment_id');
        reads.push(version);
        if (reads.length === 1) return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } });
        return route.fulfill({ json: { content: `<h1>${version}</h1>` } });
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Coder Workspace').click();
    const failed = page.waitForResponse(response => response.status() === 503);
    for (const version of ['First', 'Second', 'First']) {
        if (reads.length) await page.getByLabel('Project actions').click();
        await button('Open deployed project…').click();
        await button(version).click();
        await failed;
        await button('Design').click();
        const frame = page.frameLocator('iframe[title="Sandboxed project preview"]');
        await frame.getByRole('heading', { name: version }).waitFor();
        assert.equal(await page.locator('.design-dock').evaluate(node => getComputedStyle(node).animationName), 'design-enter');
        await page.getByRole('dialog', { name: 'Design preview' }).getByRole('button', { name: 'Close', exact: true }).click();
    }
    assert.deepEqual(reads, ['First', 'First', 'Second']);
    assert.deepEqual(errors, []);
});

test('Design opens a deployed multi-file project directly and edits script-generated content', async t => {
    const { page, errors } = await fixture(t, { finished: true, width: 1280, height: 800, serviceWorkers: 'allow' });
    const files = {
        'index.html': `<!doctype html><link rel="stylesheet" href="css/theme.css">
          <header><strong>Forma®</strong><a href="info/">About us</a></header>
          <main><section><small>STUDIO SERIES &nbsp; / &nbsp; 01</small><h1>Form in<br>motion.</h1></section>
          <div class="art" aria-label="Orange geometric print"></div></main>
          <script type="module" src="app/main.js"></script>`,
        'info/index.html': '<link rel="stylesheet" href="../css/theme.css"><main><button>Contact us</button></main>',
        'css/theme.css': `body {margin:0;background:#f8f5ed;color:#202220;font:16px Arial}
          header {display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #20222030;padding:3vw 5vw}
          strong {font-size:clamp(18px,3vw,44px);letter-spacing:-.07em} a {color:inherit}
          main {background: url(../dots.svg); padding: 5vw; position:relative;overflow:hidden}
          h1 {font-size:10vw;line-height:.9;margin:.3em 0 .5em;letter-spacing:-.09em}
          small {font:bold 1.4vw monospace} img {position:absolute;width:1px;height:1px}
          .art {position:absolute;right:5vw;top:5vw;width:40vw;aspect-ratio:1;border-radius:50%;background:repeating-radial-gradient(ellipse at 88% 75%, #e34c24 0 2.4vw, #f8f5ed 2.45vw 2.9vw)}
          button {font:24px Arial;color:white;background:#202220;border:0;padding:12px 24px;border-radius:30px}
          @media(max-width:600px){button{font-size:14px;padding:8px 15px}} `,
        'dots.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle r=".5" fill="silver"/></svg>',
        'app/main.js': `import {label} from './label.js';
            const icon = new Image();
            icon.src = './dots.svg';
            document.querySelector('main').append(icon);
            const button = document.createElement('button');
            button.id = 'action';
            button.textContent = label;
            button.onclick = () => button.textContent = 'Clicked';
            document.querySelector('main').append(button);`,
        'app/label.js': "export const {label} = await (await fetch('./content.json')).json();",
        'content.json': '{"label":"Get started"}',
    };
    const reads = [];
    const warmed = Promise.withResolvers();
    await page.route(`${backendOrigin}/api/deploy/**`, async route => {
        const url = new URL(route.request().url());
        if (/\/(files|file-content)$/.test(url.pathname)) {
            reads.push(url.searchParams.get('path') ?? 'tree');
            await new Promise(resolve => setTimeout(resolve, 100));
            if (new Set(reads).size === Object.keys(files).length + 1) warmed.resolve();
        }
        if (url.pathname.endsWith('/files')) return route.fulfill({ json: { files: Object.keys(files).map(path => ({ path })) } });
        if (url.pathname.endsWith('/file-content')) return route.fulfill({ json: { content: files[url.searchParams.get('path')] } });
        return route.fallback();
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Coder Workspace').click();
    await button('Open deployed project…').click();
    await button('Demo project').click();
    await button('Design').waitFor();
    assert.equal(await button('Local').count(), 0);
    assert.equal(await page.locator('input[webkitdirectory]').count(), 0);
    await capture(page, 'design-launch');
    const timeout = setTimeout(() => warmed.reject(new Error('Deployment did not preload')), 5000);
    try { await warmed.promise; } finally { clearTimeout(timeout); }
    const start = performance.now();
    const beforeDesign = reads.length;
    await button('Design').click();
    const frame = page.frameLocator('iframe[title="Sandboxed project preview"]');
    const target = frame.locator('#action');
    await target.waitFor();
    await frame.locator('img[src^="data:image/svg"]').waitFor();
    t.diagnostic(`Design opened in ${Math.round(performance.now() - start)} ms with ${reads.length - beforeDesign} additional reads`);
    assert.equal(reads.length, beforeDesign);
    assert.deepEqual(reads.toSorted(), ['tree', ...Object.keys(files)].toSorted());
    assert.equal(await page.locator('.design-dock').evaluate(node => getComputedStyle(node).animationName), 'none');
    await capture(page, 'design-layers');
    await page.getByLabel('Find a layer').fill('.art');
    assert.equal(await page.locator('.design-outline button').count(), 1);
    await page.getByLabel('Find a layer').fill('button');
    await page.locator('.design-outline button').click();
    const initialWidth = await target.evaluate(node => node.ownerDocument.defaultView.innerWidth);
    await button('Zoom to selection').click();
    await page.waitForFunction(() => parseFloat(document.querySelector('.design-stage iframe').style.zoom) > 1);
    assert.equal(await target.evaluate(node => node.ownerDocument.defaultView.innerWidth), initialWidth);
    await button('Reset zoom').click();
    await button('Canvas settings').click();
    await page.getByRole('spinbutton', { name: 'Width', exact: true }).fill('820');
    await page.getByRole('spinbutton', { name: 'Height', exact: true }).fill('460');
    await button('Swap width and height').click();
    await button('Dot grid').click();
    await button('Apply size').click();
    assert.equal(await page.locator('.design-workbench').getAttribute('data-grid'), 'false');
    assert.deepEqual(await page.locator('.design-stage iframe').evaluate(el => [el.style.width, el.style.height]), ['460px', '820px']);
    await button('Fit canvas').click();
    await button('Back to layers').click();
    await button('Phone · 390').click();
    await page.waitForFunction(() => document.querySelector('.design-stage iframe').style.width === '390px');
    await button('Fit canvas').click();
    await button('Hide inspector').click();
    await button('Show inspector').click();
    assert.equal(await target.textContent(), 'Get started');
    assert.equal(await target.evaluate(node => getComputedStyle(node).fontSize), '24px');
    assert.match(await frame.locator('main').evaluate(node => getComputedStyle(node).backgroundImage), /data:image\/svg/);
    await button('Interact').click();
    await target.click();
    assert.equal(await target.textContent(), 'Clicked');
    await frame.getByText('About us').click();
    await frame.getByText('Contact us').waitFor();
    assert.equal(await frame.locator('button').evaluate(node => getComputedStyle(node).fontSize), '24px');
    await page.getByLabel('Website page').selectOption('index.html');
    await button('Interact').waitFor();
    assert.equal(reads.length, beforeDesign);
    await target.click();
    await page.getByLabel('Text content').fill('Book a demo');
    await frame.getByText('Book a demo').waitFor();
    await page.getByLabel('Text color hex').fill('FFCC88');
    await page.getByLabel('Text color hex').press('Enter');
    await frame.locator('#action[style*="color"]').waitFor();
    assert.equal(await target.evaluate(node => getComputedStyle(node).color), 'rgb(255, 204, 136)');
    await button('Undo').click();
    await frame.getByText('Book a demo').waitFor();
    await capture(page, 'design-project');
    await page.setViewportSize({ width: 390, height: 740 });
    await capture(page, 'design-deployment-phone');
    assert.ok(await page.locator('.design-dock').evaluate(node => node.clientHeight < 60));
    await page.setViewportSize({ width: 1280, height: 800 });
    const downloading = page.waitForEvent('download');
    await button('Download HTML').click();
    const download = await downloading;
    files['index.html'] = fs.readFileSync(await download.path(), 'utf8');
    assert.match(files['index.html'], /src="app\/main.js"/);
    assert.doesNotMatch(files['index.html'], /design.invalid|data-editor-/);
    const previous = await page.locator('iframe[title="Sandboxed project preview"]').elementHandle();
    await page.getByText('Unsaved', { exact: true }).waitFor();
    const warning = page.waitForEvent('dialog');
    const reload = button('Reload').click();
    const dialog = await warning;
    assert.match(dialog.message(), /Discard unsaved edits/);
    await dialog.accept();
    await reload;
    await previous.waitForElementState('hidden');
    await frame.getByText('Book a demo').waitFor();
    let copied;
    await page.route(`${backendOrigin}/api/**`, route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/import-local')) {
            copied = route.request().postDataJSON().entries;
            return route.fulfill({ json: { ok: true, file_count: copied.length } });
        }
        if (url.pathname.endsWith('/workspace/tree')) return route.fulfill({ json: {
            sandbox_id: 'copy', cursor: '1', files: Object.keys(files).map(path => ({ path })),
        } });
        if (url.pathname.endsWith('/workspace/file-content')) return route.fulfill({ json: {
            content: files[route.request().postDataJSON().path], editable: true, content_revision: 'copied',
        } });
        return route.fallback();
    });
    await frame.locator('#action').evaluate(node => { node.textContent = 'Late script update'; });
    await frame.getByText('Book a demo').waitFor();
    await button('Save cloud copy').click();
    await button('Save').waitFor();
    await frame.getByText('Book a demo').waitFor();
    assert.deepEqual(Object.fromEntries(copied.map(file => [file.path, Buffer.from(file.content_base64, 'base64').toString()])), files);
    assert.deepEqual(errors, []);
});

test('Coder design edits cloud HTML in place and retains drafts after a conflict', async t => {
    const { page, errors } = await fixture(t, { finished: true, serviceWorkers: 'allow' });
    const html = `<!DOCTYPE html>
<html><head><link rel="stylesheet" href="./site.css"></head>
<body><!-- keep --><main><h1 id='title'>Original</h1><img src="icon.svg"></main>
<script src="script.js"></script></body></html>`;
    const writes = [];
    await page.route(`${backendOrigin}/api/**`, route => {
        const url = new URL(route.request().url()).pathname;
        if (url.endsWith('/github/clone')) return route.fulfill({ json: { folder: 'demo' } });
        if (url.endsWith('/workspace/tree')) return route.fulfill({ json: {
            sandbox_id: 'first', cursor: '1', files: ['index.html', 'site.css', 'icon.svg', 'script.js'].map(path => ({ path })),
        } });
        if (url.endsWith('/workspace/file-content')) {
            const { path } = route.request().postDataJSON();
            if (path === 'script.js') return route.fulfill({ json: { content: 'try { parent.__previewExecuted = true } catch { document.body.dataset.isolated = "true" }' } });
            if (path === 'site.css') return route.fulfill({ json: { content: 'h1 { font-size: 35px }' } });
            if (path === 'icon.svg') return route.fulfill({ json: { content: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>' } });
            return route.fulfill({ json: { editable: true, content_revision: 'r1', content: html } });
        }
        if (url.endsWith('/workspace/save-file')) {
            writes.push(route.request().postDataJSON());
            return writes.length === 1 ? route.fulfill({ json: { success: true, content_revision: 'r2' } })
                : route.fulfill({ status: 409, json: { error: 'Remote conflict' } });
        }
        return route.fallback();
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Coder Workspace').click();
    await button('GitHub').click();
    await page.getByRole('textbox', { name: 'GitHub URL' }).fill('https://github.com/example/demo');
    await button('Clone').click();
    await button('Design').click();
    const frame = page.frameLocator('iframe[title="Sandboxed project preview"]');
    const title = frame.locator('h1');
    await frame.locator('body[data-isolated="true"]').waitFor();
    await frame.locator('img[src^="data:image"]').waitFor();
    await page.getByLabel('Find a layer').fill('#title');
    await page.locator('.design-outline button').click();
    await title.click();
    assert.equal(await title.evaluate(node => getComputedStyle(node).fontSize), '35px');
    assert.equal(await page.evaluate(() => window.__previewExecuted), undefined);
    await page.getByLabel('Text content').fill('Tea & <fruit>');
    await page.getByLabel('Font size (px)').fill('48');
    await button('Undo').click();
    assert.equal(await title.evaluate(node => getComputedStyle(node).fontSize), '35px');
    await button('Redo').click();
    assert.equal(await title.evaluate(node => getComputedStyle(node).fontSize), '48px');
    await title.click();
    await page.keyboard.press('Control+z');
    await frame.locator('h1:not([style])').waitFor();
    await page.keyboard.press('Control+y');
    await frame.locator('h1[style]').waitFor();
    await capture(page, 'design-cloud');
    await page.getByLabel('Text color hex').fill('#123456');
    await page.keyboard.press('Control+s');
    await page.getByText('File saved.', { exact: true }).waitFor();
    assert.equal(writes[0].expected_revision, 'r1');
    assert.equal(writes[0].path, 'index.html');
    assert.equal(writes[0].content, html.replace('<h1 ', '<h1 style="font-size: 48px; color: rgb(18, 52, 86);" ').replace('Original', 'Tea &amp; &lt;fruit>'));
    await page.setViewportSize({ width: 390, height: 700 });
    await page.getByLabel('Text content').fill('Still editing');
    await button('Save').click();
    await page.getByText(/Remote conflict/).waitFor();
    assert.equal(writes[1].expected_revision, 'r2');
    assert.equal(await title.textContent(), 'Still editing');
    await capture(page, 'design-phone');
    await button('Hide inspector').click();
    const download = page.waitForEvent('download');
    await button('Download draft').click();
    assert.equal(fs.readFileSync(await (await download).path(), 'utf8'), writes[1].content);
    assert.equal(writes.length, 2);
    page.once('dialog', dialog => dialog.accept());
    await page.keyboard.press('Escape');
    await button('Design').waitFor();
    assert.deepEqual(errors, []);
});

test('Coder design preview selects an element and keeps project binding in the React chat', async t => {
    const { page, calls } = await fixture(t, { finished: true, reducedMotion: 'no-preference', serviceWorkers: 'allow' });
    await page.addInitScript(() => { if (window === top) localStorage.setItem('theme-preference', 'light'); });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Coder Workspace', exact: true }).click();
    const coder = page.getByRole('dialog', { name: 'Coder Workspace' });
    assert.equal(await coder.evaluate(element => getComputedStyle(element).animationName), 'coder-panel-enter');
    await page.getByRole('button', { name: 'Design', exact: true }).click();
    await page.getByRole('button', { name: 'Demo project' }).click();
    const preview = page.frameLocator('iframe[title="Sandboxed project preview"]');
    const cspErrors = [];
    page.on('console', message => { if (message.type() === 'error') cspErrors.push(message.text()); });
    await preview.getByRole('heading', { name: 'Project preview', exact: true }).click();
    await page.getByText('1 selected · Project preview').waitFor().catch(error => {
        throw new Error(cspErrors.join('\n') || error.message);
    });
    assert.equal(await page.evaluate(() => window.__previewExecuted), undefined);
    await page.getByRole('button', { name: 'Comments', exact: true }).click();
    await page.getByLabel('Describe changes').fill('Use a smaller heading');
    await page.getByRole('button', { name: 'Add comment' }).click();
    const pin = page.getByRole('button', { name: 'View comment 1' });
    await pin.waitFor();
    await page.getByRole('dialog', { name: 'Design preview' }).getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Design', exact: true }).click();
    await pin.click();
    await page.getByText('1 selected · Project preview').waitFor();
    await page.getByLabel('Describe changes').fill('Keep the heading left aligned');
    await page.getByRole('button', { name: 'Add comment' }).click();
    const second = page.getByRole('button', { name: 'View comment 2' });
    await second.waitFor();
    assert.equal(await coder.getAttribute('data-theme'), 'light');
    await page.setViewportSize({ width: 320, height: 680 });
    await capture(page, 'design-pins');
    assert.ok(Math.abs((await pin.boundingBox()).x - (await second.boundingBox()).x) >= 26);
    const heading = await preview.locator('h1').boundingBox();
    assert.ok((await pin.boundingBox()).y >= heading.y + heading.height);
    assert.ok(await page.locator('.design-dock').evaluate(node => node.scrollWidth <= innerWidth));
    await second.click();
    await page.getByRole('button', { name: 'Remove comment 2' }).click();
    await page.getByRole('button', { name: 'Clear selection' }).click();
    await page.getByLabel('Describe changes').fill('Add more whitespace');
    await page.getByRole('button', { name: 'Send to Coder' }).click();
    await page.getByText('Fixture answer.', { exact: true }).waitFor();
    const sent = calls.find(call => call.event === 'send_message').body;
    assert.equal(sent.agent_mode, 'coder');
    assert.equal(sent.workspace_context.site_id, 'site-fixture');
    assert.match(sent.message, /#heading/);
    assert.match(sent.message, /Use a smaller heading/);
    assert.doesNotMatch(sent.message, /left aligned/);
    assert.match(sent.message, /Add more whitespace/);
    assert.equal(await page.getByTitle('Aetheria workspace').count(), 0);
});

test('Coder workspace reviews and publishes static sites on phone, laptop, and desktop', async t => {
    for (const [width, height] of [[390, 680], [1280, 720], [1600, 900]]) {
        await t.test(`${width} × ${height}`, async t => {
            const phone = width < 650;
            const { page, errors } = await fixture(t, {
                width, height, finished: true, hasTouch: phone, reducedMotion: phone ? 'reduce' : 'no-preference', serviceWorkers: 'allow',
            });
            const requests = [];
            const files = {
                'site/index.htm': '<!doctype html><link rel="stylesheet" href="style.css"><h1>Release preview</h1><picture><source srcset="data:image/png;base64,AAAA 1x, wide.png 2x"><img alt="" srcset="small.png 480w"></picture><a href="missing.html">Contact</a><script src="site.js"></script>',
                'site/style.css': 'h1 { color: rgb(11, 77, 140); }',
                'site/site.js': "document.querySelector('h1').dataset.ready = 'yes';",
                'site/notes.txt': 'Optional notes',
                'site/.env': 'PRIVATE_VALUE=private',
                'site/credentials.json': '{"secret":"private"}',
            };
            let liveFiles = [];
            let failActivation = true;
            await page.route(`${backendOrigin}/api/**`, async route => {
                const url = new URL(route.request().url());
                const { pathname } = url;
                const json = data => route.fulfill({ json: data });
                if (pathname.endsWith('/github/clone')) return json({ folder: 'release-demo' });
                if (pathname === '/api/project/workspace/tree') return json({ files: Object.entries(files)
                    .map(([path, content]) => ({ path, size: Buffer.byteLength(content) })) });
                if (pathname === '/api/project/workspace/file-content') {
                    const { path } = route.request().postDataJSON();
                    requests.push({ action: 'read', path });
                    return json({ content: files[path], content_base64: Buffer.from(files[path]).toString('base64') });
                }
                if (pathname === '/api/deploy/files') return json({ files: liveFiles });
                if (pathname === '/api/deploy/file-content') return json(liveFiles.find(file => file.path === url.searchParams.get('path')));
                const action = pathname.split('/').at(-1);
                if (!['init', 'assign-subdomain', 'upload-site', 'activate'].includes(action)) return route.fallback();
                const body = route.request().postDataJSON();
                requests.push({ action, body });
                if (action === 'upload-site') {
                    liveFiles = body.files;
                    return json({ deployment_id: 'preview-version', version: 1, r2_prefix: 'sites/fixture/version' });
                }
                if (action === 'activate') {
                    if (failActivation) {
                        failActivation = false;
                        return route.fulfill({ status: 502, json: { error: 'Activation unavailable. Try again.' } });
                    }
                    return json({ active: true, url: 'https://release-demo.aetheriaai.website' });
                }
                return json({ ok: true });
            });
            await page.goto(origin);
            await signIn(page);
            if (phone) await page.getByRole('button', { name: 'Workspace sidebar' }).click();
            await page.getByRole('button', { name: 'Coder Workspace', exact: true }).click();
            const coder = page.getByRole('dialog', { name: 'Coder Workspace' });
            await coder.getByRole('button', { name: 'GitHub', exact: true }).click();
            await coder.getByRole('textbox', { name: 'GitHub URL' }).fill('https://github.com/example/release-demo');
            await coder.getByRole('button', { name: 'Clone', exact: true }).click();
            const launch = coder.getByRole('button', { name: 'Preview & deploy', exact: true });
            await launch.click();
            const review = page.getByRole('dialog', { name: 'Deploy website' });
            const preview = review.frameLocator('iframe');
            const heading = preview.getByRole('heading', { name: 'Release preview' });
            await heading.waitFor();
            assert.equal(await heading.getAttribute('data-ready'), 'yes');
            assert.equal(await preview.locator('picture source').getAttribute('srcset'), 'data:image/png;base64,AAAA 1x');
            assert.equal(await heading.evaluate(element => getComputedStyle(element).color), 'rgb(11, 77, 140)');
            assert.equal(await review.getByLabel('Subdomain').inputValue(), 'release-demo');
            assert.equal(await review.evaluate(dialog => dialog.scrollWidth > dialog.clientWidth), false);
            await capture(page, `coder-deployment-${width}`);
            assert.equal(requests.filter(request => request.path === 'site/index.htm').length, 1);
            await page.keyboard.press('Escape');
            await review.waitFor({ state: 'hidden' });
            assert.equal(await launch.evaluate(button => button === document.activeElement), true);
            await launch.click();
            await review.getByLabel('notes.txt').uncheck();
            if (phone) {
                await review.getByRole('button', { name: 'Check site', exact: true }).click();
                const report = review.getByRole('region', { name: 'Site check results' });
                await report.getByText('index.html Broken internal link missing.html').waitFor();
                await report.getByText('index.html Missing local asset wide.png').waitFor();
                await report.getByText('index.html Missing local asset small.png').waitFor();
                assert.equal(await report.getByText(/AAAA/).count(), 0);
                const downloaded = page.waitForEvent('download');
                await review.getByRole('button', { name: 'Download ZIP', exact: true }).click();
                const archive = await downloaded;
                assert.equal(archive.suggestedFilename(), 'release-demo.zip');
                const entries = unzipSync(fs.readFileSync(await archive.path()));
                assert.deepEqual(Object.keys(entries).sort(), ['index.htm', 'index.html', 'site.js', 'style.css']);
            }
            await review.getByRole('button', { name: 'Publish site', exact: true }).click();
            await review.getByRole('alert').getByText('Activation unavailable. Try again.').waitFor();
            await review.getByRole('button', { name: 'Retry activation' }).click();
            await review.getByText('Version 1 is live.').waitFor();
            assert.equal(await review.getByRole('link', { name: 'Open live site' }).getAttribute('href'), 'https://release-demo.aetheriaai.website/');
            assert.deepEqual(requests.filter(request => request.action !== 'read').map(request => request.action),
                ['init', 'assign-subdomain', 'upload-site', 'activate', 'activate']);
            assert.deepEqual(liveFiles.map(file => file.path).sort(), ['index.htm', 'index.html', 'site.js', 'style.css']);
            assert.equal(requests.some(request => request.path?.includes('.env') || request.path?.includes('credentials')), false);
            await review.getByRole('button', { name: 'Close deployment' }).click();
            await coder.getByRole('button', { name: 'Preview & deploy update', exact: true }).click();
            const update = page.getByRole('dialog', { name: 'Deploy update' });
            await update.getByLabel('notes.txt').uncheck();
            await update.getByRole('button', { name: 'Compare with deployment' }).click();
            await update.getByText('These files match the selected deployment.').waitFor();
            assert.equal(await update.getByRole('button', { name: 'Publish update' }).isDisabled(), true);
            await update.getByLabel('notes.txt').check();
            await update.getByRole('button', { name: 'Compare with deployment' }).click();
            await update.getByText('1 new, 0 changed, 0 deleted files.').waitFor();
            await update.getByRole('button', { name: 'Publish update' }).click();
            await update.getByText('Version 1 is live.').waitFor();
            const updates = requests.filter(request => request.action === 'upload-site');
            assert.equal(updates.length, 2);
            assert.equal(updates[1].body.site_id, updates[0].body.site_id);
            if (phone) {
                await update.getByRole('button', { name: 'Close deployment' }).click();
                await update.waitFor({ state: 'hidden' });
            }
            assert.deepEqual(errors, []);
        });
    }
});

test('phone sends dismiss the keyboard, show red stop and land each prompt below the header', async t => {
    let finish;
    const { page, errors } = await fixture(t, { width: 390, height: 810, hasTouch: true, finished: true,
        reducedMotion: 'no-preference', onChat({ body, emit, receipt }) {
            receipt({});
            finish = () => emit('response', { id: body.id, content: 'Done.', done: true });
            return true;
        } });
    // Keep the actual animation so a busy browser cannot finish the 320ms
    // transition before the test reads it. A WeakMap scopes it to this bubble.
    await page.addInitScript(() => {
        window.promptAnimations = new WeakMap();
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (...args) {
            const animation = animate.apply(this, args);
            if (this.matches('[data-latest-prompt]') && animation.effect.getKeyframes()[0].transform) {
                window.promptAnimations.set(this, animation);
            }
            return animation;
        };
    });
    await page.goto(origin);
    await signIn(page);
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    for (const prompt of ['First question', 'Another question', 'One more']) {
        await input.fill(prompt);
        await input.press('Enter');
        const stop = page.getByRole('button', { name: 'Stop response', exact: true });
        await stop.waitFor();
        assert.equal(await page.evaluate(() => document.activeElement.tagName === 'TEXTAREA'), false);
        assert.equal(await stop.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(201, 46, 62)');
        const message = page.locator('.conversation-user-message').last();
        const travel = await message.evaluate(async node => {
            const animation = window.promptAnimations.get(node);
            if (!animation || animation.playState === 'idle') return 0;
            const start = new DOMMatrix(animation.effect.getKeyframes()[0].transform).m42;
            await animation.finished;
            return start;
        });
        assert.ok(travel > 300);
        for (const height of [600, 810]) {
            await page.setViewportSize({ width: 390, height });
            await page.waitForFunction(() => Math.abs(document.querySelector('[data-latest-prompt]').getBoundingClientRect().top - 80) < 2);
        }
        await capture(page, 'phone-sent-' + prompt.split(' ')[0]);
        await page.locator('.reasoning-summary').last().waitFor();
        assert.ok(finish);
        finish();
        finish = undefined;
        await stop.waitFor({ state: 'detached' });
    }
    assert.deepEqual(errors, []);
});

test('first send shows one pending prompt and moves the composer before the socket connects', async t => {
    for (const [width, reducedMotion] of [[1440, 'no-preference'], [390, 'reduce']]) {
        const socket = Promise.withResolvers();
        t.after(() => socket.resolve());
        const { page, calls, errors } = await fixture(t, { width, finished: true, reducedMotion, socketGate: socket.promise });
        await page.addInitScript(() => {
            window.firstSendMotion = [];
            const animate = Element.prototype.animate;
            Element.prototype.animate = function (...args) {
                if (this.matches('.conversation-workspace .home-composer, .conversation-user-message')) {
                    window.firstSendMotion.push(this.className);
                }
                return animate.apply(this, args);
            };
        });
        await page.goto(origin);
        await signIn(page);
        const home = page.getByRole('main', { name: 'Aetheria home' });
        await home.getByRole('textbox', { name: 'Message' }).fill('First send under a slow connection');
        await home.getByRole('button', { name: 'Send message' }).click();
        const chat = page.getByRole('main', { name: 'Aetheria conversation' });
        const messages = chat.getByLabel('Messages');
        const prompt = messages.getByText('First send under a slow connection', { exact: true });
        await prompt.waitFor();
        await messages.getByText('Reasoning', { exact: true }).waitFor();
        assert.equal(await chat.getByRole('textbox', { name: 'Message' }).count(), 1);
        assert.equal(await page.getByText('Opening conversation…', { exact: true }).count(), 0);
        assert.equal(calls.filter(call => call.event === 'send_message').length, 0);
        const shimmer = chat.locator('.reasoning-title');
        const activeMotion = reducedMotion === 'no-preference';
        assert.equal(await shimmer.evaluate(label => getComputedStyle(label, '::after').animationName), activeMotion ? 'reasoning-shimmer' : 'none');
        const effects = await page.evaluate(() => window.firstSendMotion);
        assert.equal(effects.some(name => name.includes('home-composer')), activeMotion);
        assert.equal(effects.includes('conversation-user-message'), activeMotion);
        const optimisticPrompt = await prompt.elementHandle();
        await capture(page, `pending-first-send-${width}`);
        socket.resolve();
        await messages.getByText('Fixture answer.', { exact: true }).waitFor();
        assert.equal(await prompt.evaluate((element, first) => element === first, optimisticPrompt), true);
        assert.equal(calls.filter(call => call.event === 'send_message').length, 1);
        assert.equal(await messages.locator('.conversation-markdown').evaluate(el => getComputedStyle(el).fontSize), '15px');
        assert.deepEqual(errors, []);
    }
});

test('generated markup, data, and document source have usable previews', async t => {
    const { page, errors } = await fixture(t, { finished: true, width: 390, serviceWorkers: 'allow' });
    await page.route('https://preview.example.test/missing.png', route => route.fulfill({ status: 404 }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Build preview examples');
    await page.getByRole('button', { name: 'Send message' }).click();
    const frame = page.frameLocator('iframe[title="HTML preview"]');
    await frame.getByRole('heading', { name: 'Generated site' }).waitFor();
    await frame.locator('body[data-isolated="yes"]').waitFor();
    await page.getByRole('group', { name: 'HTML preview display' }).scrollIntoViewIfNeeded();
    await capture(page, 'html-preview-mobile');
    assert.equal(await page.locator('body').getAttribute('data-preview-escaped'), null);
    await page.getByRole('group', { name: 'HTML preview display' }).getByRole('button', { name: 'Code' }).click();
    await page.locator('code.language-html').getByText('<h1>Generated site</h1>', { exact: false }).waitFor();
    const svg = page.getByAltText('SVG preview', { exact: true });
    await svg.waitFor();
    await page.waitForFunction(() => document.querySelector('img[alt="SVG preview"]').naturalWidth > 0);
    await page.getByText('Could not render this diagram.', { exact: false }).waitFor();
    await page.getByRole('group', { name: 'Generated diagram display' }).getByRole('button', { name: 'Code' }).click();
    await page.getByText('invalid diagram source', { exact: true }).waitFor();
    await page.getByText('Missing image could not be displayed.', { exact: true }).waitFor();
    const csv = page.getByRole('region', { name: 'CSV preview' });
    await csv.getByRole('cell', { name: 'Fast, "efficient"' }).waitFor();
    await csv.getByRole('cell', { name: 'First line Second line' }).waitFor();
    await page.getByRole('region', { name: 'TSV preview' }).getByRole('cell', { name: 'Ready', exact: true }).waitFor();
    await page.locator('.output-preview pre').getByText('"cores": 4', { exact: false }).waitFor();
    await page.getByRole('heading', { name: 'System notes' }).waitFor();
    await page.getByRole('group', { name: 'CSV preview display' }).getByRole('button', { name: 'Code' }).press('Enter');
    await page.locator('code.language-csv').getByText('Name,Notes', { exact: false }).waitFor();
    assert.equal(await page.locator('.conversation-scroll').evaluate(node => node.scrollWidth > node.clientWidth), false);
    assert.deepEqual(errors, []);
});

test('Office attachments preview text and cell values with a download fallback', async t => {
    const { strToU8, zipSync } = require('fflate');
    const zip = files => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strToU8(data)]))));
    const rel = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const files = [
        { name: 'document.docx', mimeType: 'application/octet-stream', buffer: zip({
            'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Sample document paragraph</w:t></w:r></w:p><w:p><w:r><w:t>100</w:t><w:tab/><w:t>250</w:t><w:br/><w:t>Next</w:t><w:cr/><w:t>Last</w:t></w:r></w:p></w:body></w:document>',
        }) },
        { name: 'workbook.xlsx', mimeType: 'application/octet-stream', buffer: zip({
            'xl/workbook.xml': `<workbook ${rel}><sheets><sheet name="Inventory" r:id="sheet"/></sheets></workbook>`,
            'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="sheet" Target="worksheets/sheet2.xml"/></Relationships>',
            'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="18"/></cellXfs></styleSheet>',
            'xl/sharedStrings.xml': '<sst><si><t>Parts</t><rPh><t>guide</t></rPh></si></sst>',
            'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>商品</t><rPh><t>しょうひん</t></rPh></is></c><c r="C1"><v>24</v></c><c r="D1"><f>SUM(2,3)</f></c><c r="E1"><f>SUM(2,3)</f><v>5</v></c></row><row r="5"><c r="A5" s="1"><v>46377</v></c><c r="B5" s="2"><v>0.3958333333333333</v></c></row></sheetData></worksheet>',
        }) },
        { name: 'slides.pptx', mimeType: 'application/octet-stream', buffer: zip({
            'ppt/presentation.xml': `<presentation ${rel}><sldIdLst><sldId r:id="slide"/></sldIdLst></presentation>`,
            'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="slide" Target="slides/slide3.xml"/></Relationships>',
            'ppt/slides/slide3.xml': '<sld><p><t>Slide title</t></p></sld>',
        }) },
        { name: 'broken.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('Not a ZIP archive') },
    ];
    const { page, errors } = await fixture(t, { finished: true });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    await home.locator('.home-composer input[type=file]').setInputFiles(files);
    for (const [name, visibleText] of [['document.docx', 'Sample document paragraph'], ['workbook.xlsx', 'Parts'],
        ['slides.pptx', 'Slide title'], ['broken.docx', 'This document could not be previewed.']]) {
        await home.getByRole('button', { name: `Preview ${name}` }).click();
        const dialog = page.getByRole('dialog', { name });
        await dialog.getByText(visibleText, { exact: !name.startsWith('broken') }).waitFor();
        await dialog.getByRole('link', { name: 'Download' }).waitFor();
        if (name === 'document.docx') assert.equal(await dialog.getByText(/100/).textContent(), '100\t250\nNext\nLast');
        if (name === 'workbook.xlsx') {
            const table = dialog.getByRole('region', { name: 'Inventory' });
            assert.equal(await table.getByRole('row').count(), 5);
            assert.deepEqual((await table.getByRole('row').last().getByRole('cell').allTextContents()).slice(0, 2), ['Dec 21, 2026', '9:30 AM']);
            assert.deepEqual(await table.getByRole('row').first().getByRole('cell').allTextContents(), ['Parts', '商品', '24', '=SUM(2,3)', '5']);
            await capture(page, 'workbook-preview-desktop');
        }
        await dialog.getByRole('button', { name: 'Close attachment preview' }).click();
    }
    assert.deepEqual(errors, []);
});

test('PowerPoint live events share one pill, retry failed previews and follow device appearance', async t => {
    const id = randomUUID();
    const file = 'https://preview.example.test/Live.pptx';
    const { page, errors } = await fixture(t, { finished: true, onChat({ body, receipt, emit }) {
        receipt({});
        const identity = { id: body.id, conversationId: body.conversationId };
        emit('presentation_generated', { ...identity, metadata: { artifact_id: id, filename: 'Live.pptx' } });
        emit('sandbox-artifacts-created', { ...identity, artifacts: [{ artifact_id: id, file_path: '/output/Live.pptx' }] });
        emit('response', { ...identity, content: 'Your slides are ready.', streaming: true });
        emit('response', { ...identity, done: true });
        return true;
    } });
    await page.addInitScript(() => localStorage.setItem('aetheria-web-device-settings',
        JSON.stringify({ followSystemTheme: true, presentationSystemAccent: true })));
    await page.emulateMedia({ colorScheme: 'light' });
    const kit = await import('@office-kit/pptx');
    const deck = kit.createPresentation();
    kit.addTitleSlide(deck, 'Live presentation');
    const body = Buffer.from(await kit.savePresentation(deck));
    let broken = true;
    await page.route(backendOrigin + '/api/sandbox/artifacts/' + id, route => route.fulfill({ json: { artifact: { download_url: file } } }));
    await page.route(file, route => route.fulfill({ body: broken ? 'invalid' : body }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Make a presentation');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByText('Your slides are ready.').waitFor();
    await page.getByRole('button', { name: 'Live.pptx' }).click();
    const panel = page.getByRole('dialog', { name: 'Live.pptx' });
    await panel.getByRole('alert').waitFor();
    broken = false;
    await panel.getByText('Try again').click();
    await panel.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = panel.locator('.ok-editor');
    await panel.locator('.deck-edit', { hasText: 'Preview' }).waitFor();
    assert.equal(await editor.evaluate(el => getComputedStyle(el).colorScheme), 'light');
    if (await page.evaluate(() => CSS.supports('color', 'AccentColor'))) {
        assert.equal(await editor.evaluate(el => getComputedStyle(el).getPropertyValue('--ok-accent').trim()), 'AccentColor');
    }
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.locator('.deck-panel[data-theme=dark]').waitFor();
    assert.equal(await editor.evaluate(el => getComputedStyle(el).colorScheme), 'dark');
    await panel.getByRole('button', { name: 'Close presentation' }).click();
    assert.deepEqual(errors, []);
});

test('PowerPoint opens from saved replies and Content, edits and exports a copy', async t => {
    const { page, errors } = await fixture(t, { finished: true });
    const kit = await import('@office-kit/pptx');
    const deck = kit.createPresentation();
    kit.addTitleSlide(deck, 'Field report');
    for (let index = 2; index <= 6; index++) kit.addTitleSlide(deck, 'Observation ' + index);
    const body = Buffer.from(await kit.savePresentation(deck));
    const id = randomUUID();
    const file = 'https://preview.example.test/Report.pptx';
    await page.route(backendOrigin + '/api/sessions/saved-chat/history*', route => route.fulfill({ json: { runs: [
        { run_id: 'deck', content: '[PowerPoint](<' + file + '?expired#deck=' + id + '>)' },
    ] } }));
    await page.route(backendOrigin + '/api/sessions/saved-chat/content*', route => route.fulfill({ json: { content: [
        { content_type: 'upload', reference_id: id, signed_url: route.request().url().includes('metadata_only') ? file + '?expired' : file,
            metadata: { filename: 'Report.pptx' } },
    ] } }));
    await page.route(backendOrigin + '/api/sandbox/artifacts/' + id, route => route.fulfill({ json: { artifact: { download_url: file } } }));
    await page.route(file + '*', route => route.request().url().includes('expired')
        ? route.fulfill({ status: 403 }) : route.fulfill({ body, contentType: 'application/octet-stream' }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    await page.getByRole('button', { name: 'Report.pptx' }).click();
    const panel = page.getByRole('dialog', { name: 'Report.pptx' });
    const action = name => panel.getByRole('button', { name, exact: true }).first().click();
    await panel.getByText('Slide 6 of 6').waitFor();
    await page.waitForFunction(() => document.querySelector('.deck-slides img')?.naturalWidth > 0);
    assert.ok(Math.abs((await panel.boundingBox()).width - 1440 * 0.47) < 1);
    await capture(page, 'deck-panel');
    await action('Edit');
    await panel.locator('.deck-edit', { hasText: 'Preview' }).waitFor();
    await capture(page, 'deck-editor');
    await action('Notes');
    await panel.locator('.notes-pane [role=textbox]').pressSequentially('Field credits');
    assert.match(await panel.locator('.notes-pane [role=textbox]').innerText(), /Field credits/);
    await page.keyboard.press('Escape');
    await action('Focus');
    assert.equal(await panel.locator('.topbar').isVisible(), false);
    await action('Focus');
    await panel.locator('[aria-label="New Slide"]').first().click();
    const thumbnails = panel.locator('.thumbnail-pane [data-slide-index]');
    await thumbnails.nth(6).waitFor({ state: 'attached' });
    await thumbnails.last().press('Control+z');
    await thumbnails.nth(6).waitFor({ state: 'detached' });
    assert.equal(await thumbnails.count(), 6);
    await thumbnails.last().press('Control+Shift+z');
    await thumbnails.nth(6).waitFor({ state: 'attached' });
    await action('Preview');
    await panel.getByText('Slide 7 of 7').waitFor();
    let warned = false;
    page.once('dialog', async dialog => { warned = true; await dialog.dismiss(); });
    await action('Close presentation');
    assert.ok(warned);
    const pending = page.waitForEvent('download');
    await action('Download PowerPoint');
    const copy = await pending;
    assert.equal(copy.suggestedFilename(), 'Report - edited.pptx');
    const bytes = fs.readFileSync(await copy.path());
    const edited = await kit.loadPresentation(bytes);
    assert.equal(kit.getSlides(edited).length, 7);
    assert.match(kit.getPresentationNotesText(edited), /Field credits/);
    await action('Close presentation');
    await page.getByRole('button', { name: 'Content', exact: true }).click();
    await page.getByRole('complementary', { name: 'Conversation content' }).getByRole('button', { name: 'Report.pptx' }).click();
    await panel.getByText('Slide 6 of 6').waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, 'deck-mobile');
    assert.equal((await panel.boundingBox()).width, 390);
    await action('Edit');
    await panel.locator('.deck-edit', { hasText: 'Preview' }).waitFor();
    await capture(page, 'deck-mobile-editor');
    await action('Close presentation');
    assert.deepEqual(errors, []);
});

test('saved generated files open in the shared preview viewer', async t => {
    const { page, errors } = await fixture(t, { finished: true, savedArtifact: true });
    await page.route('https://preview.example.test/table.csv', route => route.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'text/csv', body: 'Component,Quantity\nCPU,4' }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    await page.getByRole('button', { name: 'Content', exact: true }).click();
    const sidebar = page.getByRole('complementary', { name: 'Conversation content' });
    const downloaded = page.waitForEvent('download');
    await sidebar.getByRole('button', { name: 'Download', exact: true }).click();
    const file = await downloaded;
    assert.equal(file.suggestedFilename(), 'table.csv');
    assert.equal(fs.readFileSync(await file.path(), 'utf8'), 'Component,Quantity\nCPU,4');
    await sidebar.getByRole('button', { name: 'Preview', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'table.csv' });
    await dialog.getByRole('cell', { name: 'CPU' }).waitFor();
    await dialog.getByRole('button', { name: 'Full screen', exact: true }).click();
    const expanded = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Exit full screen' }) }).last();
    await expanded.getByRole('button', { name: 'Exit full screen' }).waitFor();
    await page.keyboard.press('Escape');
    await expanded.getByRole('button', { name: 'Exit full screen' }).waitFor({ state: 'hidden' });
    await dialog.getByRole('button', { name: 'Code' }).click();
    await dialog.locator('code.language-csv').getByText('Component,Quantity', { exact: false }).waitFor();
    await dialog.getByRole('button', { name: 'Close attachment preview' }).click();
    assert.deepEqual(errors, []);
});

test('generated raster media shows once in live chat and resolves its saved reference', async t => {
    const { page, errors } = await fixture(t, { finished: true, savedMedia: true });
    await page.route(mediaUrl, route => route.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'image/png', body: fs.readFileSync(path.join(root, 'assets', 'icon.png')) }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message' }).fill('Generate a raster image');
    await page.getByRole('button', { name: 'Send message' }).click();
    const chat = page.getByRole('main', { name: 'Aetheria conversation' });
    const openImage = chat.getByRole('button', { name: /Open generated image/i });
    await openImage.waitFor();
    await page.waitForFunction(() => document.querySelector('.conversation-media img')?.naturalWidth > 0);
    await chat.getByRole('button', { name: 'Export conversation PDF' }).waitFor();
    assert.equal(await chat.getByAltText('Generated Image', { exact: true }).count(), 1);
    await openImage.click();
    await chat.getByRole('dialog', { name: 'Generated Image' }).getByRole('link', { name: 'Download image' }).waitFor();
    await chat.getByRole('button', { name: 'Close Generated Image' }).click();
    assert.equal(await chat.getByText(mediaId, { exact: true }).count(), 0);

    await chat.getByRole('button', { name: 'Start new conversation' }).click();
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    const saved = page.getByRole('region', { name: 'Aetheria’s response' }).filter({ hasText: 'Generated image description' });
    await saved.getByRole('link', { name: 'Open generated image' }).waitFor();
    assert.equal(await saved.getByAltText('Generated Image', { exact: true }).count(), 1);
    const printed = await capturePrintDocument(page, saved.getByRole('button', { name: 'Export conversation PDF' }));
    assert.match(printed, /src="data:image\/png;base64,/);
    assert.ok(!printed.includes(mediaId));
    assert.equal(await saved.locator('.conversation-markdown').evaluate(el => getComputedStyle(el).fontSize), '16px');
    assert.deepEqual(errors, []);
});

test('performance audit: restored diagrams load on approach and remain usable', async t => {
    const { page, errors } = await fixture(t, { finished: true, width: 390, height: 844 });
    const runs = Array.from({ length: 50 }, (_, i) => ({
        run_id: 'turn-' + i, user_message: 'Question ' + i,
        content: i === 25 ? '```mermaid\ngraph TD\n A-->B\n```' : 'Answer ' + i,
    }));
    await page.route(backendOrigin + '/api/sessions/saved-chat/history', route => route.fulfill({ json: { runs } }));
    const scripts = [];
    page.on('request', request => {
        if (request.resourceType() === 'script' && /mermaid/i.test(request.url())) scripts.push(request.url());
    });
    await page.goto(origin + '/?conversation=saved-chat');
    await signIn(page);
    await page.waitForFunction(() => {
        const area = document.querySelector('.conversation-scroll');
        return area?.scrollTop > 3000 && area.scrollHeight - area.clientHeight - area.scrollTop < 3;
    });
    const placeholder = page.getByText('Rendering diagram…', { exact: true });
    await placeholder.waitFor({ state: 'attached' });
    assert.equal(scripts.length, 0);
    await placeholder.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('img[alt="Generated diagram"]')?.naturalWidth > 0);
    assert.ok(scripts.length > 0);
    assert.deepEqual(errors, []);
});

test('preview zoom, mouse and touch pan, and fullscreen preserve the diagram', async t => {
    for (const hasTouch of [false, true]) {
        const { page, errors } = await fixture(t, { finished: true, hasTouch, width: hasTouch ? 390 : 1440 });
        await page.goto(origin);
        await signIn(page);
        await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Draw a diagram');
        await page.getByRole('button', { name: 'Send message' }).click();
        const controls = page.getByRole('group', { name: 'Generated diagram viewing controls' });
        const area = page.getByRole('region', { name: 'Generated diagram viewport' });
        const zoomIn = controls.getByRole('button', { name: 'Zoom in', exact: true });
        const expand = controls.getByRole('button', { name: 'Full screen', exact: true });
        await page.waitForFunction(() => document.querySelector('img[alt="Generated diagram"]')?.naturalWidth > 0);
        const resetZoom = controls.getByRole('button', { name: /^Reset zoom/ });
        assert.deepEqual(await controls.getByRole('button').allTextContents(), ['', '', '', '', '']);
        const display = page.getByRole('group', { name: 'Generated diagram display' });
        assert.deepEqual(await display.getByRole('button').allTextContents(), ['', '']);
        await zoomIn.click();
        await controls.getByRole('button', { name: 'Reset zoom, currently 125%' }).waitFor();
        await area.evaluate(element => element.scrollTo(0, 0));
        const box = await area.boundingBox();
        const x = Math.round(box.x + box.width / 2);
        const y = Math.round(box.y + 125);
        if (hasTouch) {
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 25, y, id: 0 }, { x: x + 25, y, id: 1 }] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 60, y, id: 0 }, { x: x + 60, y, id: 1 }] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await page.waitForFunction(() => Number(document.querySelector('.preview-viewer-content').style.zoom) > 1.25);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
            const left = await area.evaluate(element => element.scrollLeft);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 65, y, id: 0 }] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            assert.ok(await area.evaluate(element => element.scrollLeft) > left);
        } else {
            await page.mouse.move(x, y);
            await page.mouse.wheel(0, -120);
            await controls.getByRole('button', { name: 'Reset zoom, currently 206%' }).waitFor();
            await page.mouse.wheel(0, 120);
            await controls.getByRole('button', { name: 'Reset zoom, currently 125%' }).waitFor();
            await area.evaluate(element => element.scrollTo(0, 0));
            await page.mouse.down({ button: 'left' });
            await page.mouse.move(x - 65, y, { steps: 5 });
            await page.mouse.up({ button: 'left' });
            assert.ok(await area.evaluate(element => element.scrollLeft) > 0);
        }

        const zoomLabel = await resetZoom.getAttribute('aria-label');
        await expand.click();
        const fullscreen = page.getByRole('dialog', { name: 'Generated diagram', exact: true });
        await fullscreen.waitFor();
        assert.ok(await fullscreen.evaluate(el => el.getBoundingClientRect().width >= innerWidth - 1));
        assert.equal(await fullscreen.getByRole('button', { name: /^Reset zoom/ }).getAttribute('aria-label'), zoomLabel);
        const expandedArea = fullscreen.getByRole('region', { name: 'Generated diagram viewport' });
        await expandedArea.evaluate(element => element.scrollTo(0, 0));
        const expandedBox = await expandedArea.boundingBox();
        const startX = Math.round(expandedBox.x + expandedBox.width / 2);
        const startY = Math.round(expandedBox.y + 100);
        if (hasTouch) {
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y: startY }] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: startX - 60, y: startY }] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
            await page.mouse.move(startX, startY);
            await page.mouse.wheel(0, -120);
            await fullscreen.getByRole('button', { name: 'Reset zoom, currently 206%' }).waitFor();
            await expandedArea.evaluate(element => element.scrollTo(0, 0));
            await page.mouse.down({ button: 'left' });
            await page.mouse.move(startX - 60, startY, { steps: 5 });
            await page.mouse.up();
        }
        assert.ok(await expandedArea.evaluate(element => element.scrollLeft) > 0);
        await fullscreen.getByRole('button', { name: 'Zoom out', exact: true }).click();
        const zoomedOut = await fullscreen.getByRole('button', { name: /^Reset zoom/ }).getAttribute('aria-label');
        assert.notEqual(zoomedOut, zoomLabel);
        await capture(page, hasTouch ? 'preview-fullscreen-mobile' : 'preview-fullscreen-desktop');
        if (hasTouch) await fullscreen.getByRole('button', { name: 'Exit full screen' }).click();
        else await page.keyboard.press('Escape');
        await fullscreen.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Full screen');
        assert.equal(await resetZoom.getAttribute('aria-label'), zoomedOut);
        await area.press('0');
        await controls.getByRole('button', { name: 'Reset zoom, currently 100%' }).waitFor();
        assert.deepEqual(errors, []);
    }
});

test('conversation and response PDF exports print rich content through the React workspace', async t => {
    const { page, errors } = await fixture(t, { finished: true });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Draw a diagram');
    await page.getByRole('button', { name: 'Send message' }).click();
    const diagram = page.getByAltText('Generated diagram');
    await diagram.waitFor();
    await page.waitForFunction(() => document.querySelector('img[alt="Generated diagram"]').naturalWidth > 0);
    assert.equal(await diagram.evaluate(img => {
        const markup = decodeURIComponent(img.src.slice(img.src.indexOf(',') + 1));
        return /<br(?:\s+[^>]*)?\/>/.test(markup) && markup.includes('decodes &amp; orchestrates');
    }), true);
    const controls = page.getByRole('group', { name: 'Generated diagram display' });
    await capture(page, 'diagram-preview-desktop');
    assert.equal(await controls.getByRole('button', { name: 'Preview' }).getAttribute('aria-pressed'), 'true');
    await controls.getByRole('button', { name: 'Code' }).press('Enter');
    await page.locator('.output-preview code').getByText('A[Start] --> B[Finish]', { exact: false }).waitFor();
    await controls.getByRole('button', { name: 'Preview' }).click();
    await diagram.waitFor();
    await page.route(`${backendOrigin}/api/generate-upload-url`, route => route.fulfill({
        json: { signedURL: 'https://uploads.example.test/report-image.png', path: 'report-image.png' },
    }));
    await page.route('https://uploads.example.test/report-image.png', route => route.fulfill({ status: 200 }));
    await page.route('https://preview.example.test/pdf-missing.png', route => route.fulfill({ status: 404 }));
    const composer = page.getByRole('form', { name: 'Conversation composer' });
    await composer.locator('input[type=file]').setInputFiles({
        name: 'report image.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(root, 'assets', 'icon.png')),
    });
    await composer.getByRole('textbox', { name: 'Message', exact: true }).fill('Create a printable report');
    await composer.getByRole('button', { name: 'Send message' }).click();
    await page.getByRole('heading', { name: 'Export report' }).waitFor();
    const html = await capturePrintDocument(page, page.getByRole('button', { name: 'Export conversation PDF' }).last());
    const printPage = await page.context().newPage();
    await printPage.setContent(html);
    assert.equal(await printPage.locator('.turn-user').count(), 2);
    assert.equal(await printPage.getByRole('table').getByRole('row').count(), 66);
    assert.equal(await printPage.locator('strong').textContent(), 'bold');
    assert.equal(await printPage.getByText('The quote is ₹1,250 for São Paulo.').count(), 1);
    assert.equal(await printPage.getByRole('link', { name: 'reference material' }).getAttribute('href'), 'https://example.com/reference');
    assert.equal(await printPage.getByAltText('Generated diagram').evaluate(img => img.naturalWidth > 0), true);
    assert.equal(await printPage.getByAltText('report image.png').evaluate(img => img.naturalWidth > 0), true);
    assert.equal(await printPage.getByText('Image preview unavailable (Missing sample)').count(), 1);
    await printPage.emulateMedia({ media: 'print' });
    const pdf = await printPage.pdf({
        preferCSSPageSize: true, printBackground: true, tagged: true, path: path.join(screenshots, 'conversation-export.pdf'),
    });
    assert.ok(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g).length > 1);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Share response' }).last().click();
    const dialog = page.getByRole('dialog', { name: 'Share response' });
    const responseHtml = await capturePrintDocument(page, dialog.getByRole('button', { name: 'Export as PDF' }));
    await printPage.setContent(responseHtml);
    assert.equal(await printPage.locator('.turn-user').count(), 0);
    assert.equal(await printPage.locator('.turn-assistant').count(), 1);
    assert.equal(await printPage.getByAltText('report image.png').count(), 1);
    await printPage.close();
    assert.deepEqual(errors, []);
});

test('Razorpay resumes a dismissed Max checkout and reconciles before showing paid access', async t => {
    const { page, plans, errors } = await fixture(t, { finished: true });
    const summary = { plans, plan_type: 'free', plan_name: 'Core', can_create_subscription: true };
    const actions = [];
    await page.route('**/api/subscription/**', route => {
        const req = route.request();
        const url = new URL(req.url());
        const action = url.pathname.split('/').pop();
        assert.equal(req.headers().authorization, 'Bearer ' + token);
        if (action !== 'status' || url.search) actions.push(action);
        if (action === 'create') {
            assert.deepEqual(req.postDataJSON(), { plan_type: 'max' });
            Object.assign(summary, { subscription_status: 'created', razorpay_subscription_id: 'sub_1', can_create_subscription: false });
            return route.fulfill({ json: { checkout_required: true, plan_type: 'max', plan_name: 'Max', key_id: 'fixture', subscription_id: 'sub_1' } });
        }
        if (action === 'verify') {
            assert.equal(req.postDataJSON().razorpay_subscription_id, 'sub_1');
            return route.fulfill({ status: 400, json: { error: 'Unconfirmed callback' } });
        }
        if (action === 'status' && url.search === '?refresh=true') {
            Object.assign(summary, { plan_type: 'max', plan_name: 'Max', subscription_status: 'active',
                billing_period_end: '2027-12-01T00:00:00Z', current_period_end: '2027-01-01T00:00:00Z' });
        }
        if (action === 'invoices') {
            const invoice = { currency: 'INR', amount: 6000000, created_at: 1796000000, status: 'paid' };
            return route.fulfill({ json: { invoices: [
                { ...invoice, id: 'one', short_url: 'https://rzp.io/i/example' },
                { ...invoice, id: 'two', short_url: 'https://razorpay.com.example.org/i' },
            ] } });
        }
        if (action === 'cancel') {
            assert.deepEqual(req.postDataJSON(), { subscription_id: 'sub_1', cancel_at_cycle_end: true });
            summary.cancel_at_cycle_end = true;
        }
        return route.fulfill({ json: { ok: true, summary } });
    });
    await page.addInitScript(() => {
        let dismissed = false;
        window.Razorpay = class {
            constructor(options) { this.options = options; }
            on() {}
            open() {
                if (this.options.description !== 'Max annual subscription') throw new Error('Unexpected billing interval');
                if (!dismissed) {
                    dismissed = true;
                    this.options.modal.ondismiss();
                } else this.options.handler({ razorpay_subscription_id: 'sub_1', razorpay_payment_id: 'pay_1', razorpay_signature: 'fixture' });
            }
        };
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Profile').click();
    await button('Manage Plans').click();
    await button('Upgrade to Max').click();
    await button('Continue with Max').click();
    await page.getByText('Subscription updated.').waitFor();
    assert.deepEqual(actions, ['create', 'create', 'verify', 'status']);
    await button('Invoices').click();
    await page.getByRole('link', { name: 'View invoice' }).waitFor();
    assert.equal(await page.getByRole('list', { name: 'Invoices' }).getByRole('link').count(), 1);
    page.once('dialog', dialog => dialog.dismiss());
    await button('Stop renewal').click();
    assert.ok(!actions.includes('cancel'));
    page.once('dialog', dialog => dialog.accept());
    await button('Stop renewal').click();
    await page.getByText('Paid through', { exact: true }).waitFor();
    assert.equal(await button('Stop renewal').count(), 0);
    assert.deepEqual(errors, []);
});

test('Razorpay keeps uncollected mandates on Core and requires confirmation to discard unpaid attempts', async t => {
    const { page, plans, errors } = await fixture(t, { finished: true, width: 390 });
    const summary = { plans, plan_type: 'free', plan_name: 'Core', can_create_subscription: false,
        subscription_status: 'created', razorpay_subscription_id: 'sub_pending' };
    let discarded = false;
    await page.route('**/api/subscription/**', route => {
        const req = route.request();
        if (req.url().endsWith('/cleanup')) {
            assert.equal(req.postDataJSON().subscription_id, 'sub_pending');
            discarded = true;
            Object.assign(summary, { subscription_status: 'cancelled', can_create_subscription: true });
            return route.fulfill({ json: { ok: true, cleaned: true } });
        }
        return route.fulfill({ json: { ok: true, summary } });
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Workspace sidebar').click();
    await button('Profile').click();
    page.once('dialog', dialog => dialog.dismiss());
    await button('Discard checkout').click();
    assert.equal(discarded, false);
    page.once('dialog', dialog => dialog.accept());
    await button('Discard checkout').click();
    await button('Discard checkout').waitFor({ state: 'detached' });
    assert.equal(discarded, true);
    Object.assign(summary, { subscription_status: 'authenticated', can_create_subscription: false, razorpay_subscription_id: 'sub_next' });
    await button('Refresh billing').click();
    await page.getByText(/Mandate approved/).waitFor();
    await capture(page, 'billing-pending-mobile');
    await button('Manage Plans').click();
    const dialog = page.getByRole('dialog', { name: 'Choose the workspace that fits your output.' });
    assert.ok(await dialog.getByRole('article', { name: 'Core' }).getByRole('button', { name: 'Current plan' }).isDisabled());
    assert.equal(await dialog.locator('article button:enabled').count(), 0);
    assert.deepEqual(errors, []);
});

test('Manage Plans compares server prices and keeps Account in place on desktop and mobile', async t => {
    for (const width of [1536, 390]) {
        const { page, errors } = await fixture(t, { width, height: 864, finished: true });
        await page.goto(origin);
        await signIn(page);
        if (width === 390) await page.getByRole('button', { name: 'Workspace sidebar' }).click();
        await page.getByRole('button', { name: 'Profile', exact: true }).click();
        const trigger = page.getByRole('button', { name: 'Manage Plans', exact: true });
        await trigger.click();
        const plans = page.getByRole('dialog', { name: 'Choose the workspace that fits your output.' });
        await plans.waitFor();
        assert.equal(await plans.getByRole('article').count(), 4);
        assert.match(await plans.getByRole('article', { name: 'Pro', exact: true }).innerText(), /₹820/);
        assert.match(await plans.getByRole('article', { name: 'Max', exact: true }).innerText(), /₹60,000\s*\/year/);
        assert.ok(await plans.getByRole('button', { name: 'Current plan' }).isDisabled());
        assert.equal(await plans.evaluate(el => el.scrollWidth <= el.clientWidth), true);
        assert.equal(await plans.evaluate(el => getComputedStyle(el).scrollbarWidth), 'none');
        const cards = await plans.getByRole('article').evaluateAll(els => els.map(el => el.getBoundingClientRect().y));
        assert.equal(cards[0] === cards[1], width > 900);
        await capture(page, 'manage-plans-' + width);
        if (width < 900) {
            await plans.hover();
            await page.mouse.wheel(0, 800);
            await page.waitForFunction(() => document.querySelector('.billing-window').scrollTop > 0);
        }
        if (width > 900) {
            await page.route('https://checkout.razorpay.com/v1/checkout.js', route => route.abort());
            await plans.getByRole('button', { name: 'Upgrade to Pro' }).click();
            await plans.getByRole('alert').filter({ hasText: 'Checkout failed to load' }).waitFor();
            await plans.getByRole('button', { name: 'Close Manage Plans' }).click();
        } else {
            await page.keyboard.press('Escape');
        }
        await plans.waitFor({ state: 'detached' });
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
        assert.equal(await page.locator('.account-content').evaluate(el => getComputedStyle(el).scrollbarWidth), 'none');
        assert.deepEqual(errors, []);
    }
});

test('the vault grid shows large images, first PDF pages and text snippets', async t => {
    const { jsPDF } = require('jspdf');
    const pdf = new jsPDF();
    pdf.text('First page of the vault PDF', 15, 25);
    const pdfBytes = Buffer.from(pdf.output('arraybuffer'));
    const png = fs.readFileSync(path.join(root, 'assets', 'icon.png'));
    const files = [
        { id: 'image', file_name: 'photo.png', mime_type: 'image/png', size_bytes: 11 * 1024 * 1024 },
        { id: 'pdf', file_name: 'report.pdf', mime_type: 'application/pdf', size_bytes: pdfBytes.length },
        { id: 'text', file_name: 'notes.txt', mime_type: 'text/plain; charset=UTF-8', size_bytes: 512 },
        { id: 'broken', file_name: 'unreadable.png', mime_type: 'image/png', size_bytes: 128 },
    ];
    const { page, errors } = await fixture(t, { finished: true });
    const previewRequests = [];
    await page.route(`${backendOrigin}/api/user-files?*`, route => route.fulfill({ json: { files } }));
    await page.route(`${backendOrigin}/api/user-files/**`, route => {
        const url = new URL(route.request().url());
        previewRequests.push(url.pathname);
        if (url.pathname.endsWith('/image/download')) return route.fulfill({ contentType: 'image/png', body: png });
        if (url.pathname.endsWith('/pdf/download')) return route.fulfill({ contentType: 'application/pdf', body: pdfBytes });
        if (url.pathname.endsWith('/text/content')) {
            if (url.searchParams.get('max_chars') === '40000') {
                return route.fulfill({ json: { file: { content: 'Beginning only', truncated: true } } });
            }
            assert.equal(url.searchParams.get('max_chars'), '1000');
            return route.fulfill({ json: { file: { content: 'A vault text snippet.' } } });
        }
        return route.fulfill({ contentType: 'image/png', body: 'Invalid PNG' });
    });

    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.getByRole('heading', { name: 'photo.png' }).waitFor();
    assert.deepEqual(previewRequests, []);
    await page.getByRole('button', { name: 'Preview view' }).click();

    for (const [kind, filename] of [['image', 'photo.png'], ['pdf', 'report.pdf']]) {
        const file = page.locator('.service-file').filter({ has: page.getByRole('heading', { name: filename, exact: true }) });
        const preview = file.locator(`.service-file-thumbnail[data-kind="${kind}"] img`);
        await preview.waitFor();
        await page.waitForFunction(node => node.naturalWidth > 0, await preview.elementHandle());
    }
    await page.locator('.service-file-thumbnail pre').getByText('A vault text snippet.').waitFor();
    const unreadable = page.locator('.service-file').filter({ has: page.getByRole('heading', { name: 'unreadable.png' }) });
    await unreadable.scrollIntoViewIfNeeded();
    await unreadable.locator('.service-file-thumbnail svg').waitFor();
    await capture(page, 'files-grid-previews');
    await page.getByRole('button', { name: 'Preview report.pdf' }).click();
    const report = page.getByRole('dialog', { name: 'report.pdf' });
    await report.locator('.pdf-text').getByText('First page of the vault PDF').waitFor();
    await report.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Preview notes.txt' }).click();
    const preview = page.getByRole('dialog', { name: 'notes.txt' });
    await preview.getByText(/Download it to read the rest/).waitFor();
    await preview.getByRole('button', { name: 'Close', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 680 });
    const grid = page.locator('.service-file-list');
    assert.equal(await grid.evaluate(node => node.scrollWidth <= node.clientWidth), true);
    await page.getByRole('heading', { name: 'photo.png' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(screenshots, 'files-grid-previews-mobile.png') });
    await page.getByRole('button', { name: 'Detailed view' }).click();
    assert.equal(await page.locator('.service-file-thumbnail').count(), 0);
    assert.deepEqual(errors, []);
});

for (const width of [1280, 390]) {
    test(`browser activity follows only the current run at ${width}px`, async t => {
        let sendFrame, startTool, finish;
        const { page, errors } = await fixture(t, { width, hasTouch: width === 390, finished: true,
            reducedMotion: width === 390 ? 'reduce' : 'no-preference', onChat({ body, emit, receipt }) {
            receipt({});
            const ids = { session_id: body.conversationId, message_id: body.id };
            sendFrame = fields => emit('browser_screenshot', { ...ids, ...fields });
            startTool = (name, args) => emit('agent_step', {
                id: body.id, conversationId: body.conversationId, type: 'tool_start', name,
                tool: { tool_name: name, tool_args: args, tool_call_id: randomUUID() },
            });
            finish = () => width === 390
                ? emit('run_status', { conversationId: body.conversationId, messageId: body.id, status: 'failed' })
                : emit('response', { id: body.id, content: 'Finished browsing.', done: true });
            emit('response', { id: body.id, content: 'Working…', streaming: true });
            return true;
        } });
        if (width === 1280) await page.addInitScript(() => localStorage.setItem('theme-preference', 'light'));
        await page.goto(origin);
        await signIn(page);
        await page.getByRole('textbox', { name: 'Message', exact: true }).waitFor();
        const site = await page.context().newPage();
        await site.setViewportSize({ width: 1280, height: 720 });
        await site.setContent(`<body style="background:#f3f6fb;color:#182743;font:28px system-ui;margin:100px">
            <small>WORKSPACE / PROJECTS</small><h1>Project notes</h1>
            <p>Review the draft before sharing it with the team.</p>
            <button style="font:inherit;background:#3449ad;color:white;border:0;padding:14px 24px;border-radius:10px">Open draft</button>`);
        const screenshot = await site.screenshot({ type: 'jpeg' });
        await site.close();
        const url = 'https://preview.example.test/browser.jpg';
        await page.route(url, route => route.fulfill({ contentType: 'image/jpeg', body: screenshot,
            headers: { 'Access-Control-Allow-Origin': '*' } }));
        await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Browse websites');
        await page.getByRole('button', { name: 'Send message', exact: true }).click();
        await page.getByText('Working…', { exact: true }).waitFor();
        const trigger = page.getByRole('button', { name: 'View browser activity' });
        assert.equal(await trigger.count(), 0);
        sendFrame({ message_id: 'other', screenshot_url: url });
        sendFrame({ session_id: 'other', screenshot_url: url });
        sendFrame({ screenshot_url: 'http://invalid.test' });
        sendFrame({ screenshot_url: url, action: 'click', cursor: { x: .13, y: .49 },
            page_url: 'https://docs.example.test/project?private=value' });
        const reasoning = page.locator('.reasoning-disclosure');
        await reasoning.getByText('1 tool', { exact: true }).waitFor();
        assert.equal(await page.locator('.conversation-composer-slot .browser-activity').count(), 0);
        assert.equal(await trigger.count(), 0);
        await reasoning.locator('.reasoning-summary').click();
        await reasoning.locator('.reasoning-entries .reasoning-tool .browser-trigger').waitFor();
        await trigger.waitFor();
        const summary = page.locator('.browser-summary');
        await summary.getByText('docs.example.test', { exact: true }).waitFor();
        assert.doesNotMatch(await summary.innerText(), /private/);
        await summary.getByText('Browser preview').waitFor();
        await trigger.locator('img').waitFor();
        await trigger.getByText('✦ Aetheria · Clicked').waitFor();
        await page.mouse.move(0, 0);
        await page.waitForFunction(() => document.querySelector('.reasoning-disclosure').getBoundingClientRect().bottom
            >= document.querySelector('.browser-preview').getBoundingClientRect().bottom);
        await capture(page, 'browser-preview-' + width);
        assert.ok((await trigger.boundingBox()).width <= 360);
        if (width === 390) await summary.tap();
        else await summary.press('Enter');
        await page.waitForFunction(() => document.querySelector('.browser-fold').offsetHeight === 0);
        assert.equal(await summary.getAttribute('aria-expanded'), 'false');
        await capture(page, 'browser-folded-' + width);
        await summary.click();
        await page.waitForFunction(() => document.querySelector('.browser-fold').offsetHeight > 100);
        await reasoning.locator('.reasoning-summary').click();
        await trigger.waitFor({ state: 'detached' });
        await reasoning.locator('.reasoning-summary').click();
        await trigger.click();
        const viewer = page.getByRole('dialog', { name: 'Browser activity' });
        await viewer.getByText('1 of 1').waitFor();
        await viewer.getByText('Clicked', { exact: true }).waitFor();
        await viewer.locator('.browser-pointer-label').waitFor();
        await capture(page, 'browser-cursor-' + width);
        for (const area of [page.locator('.browser-trigger'), viewer]) {
            const bounds = await area.locator('.browser-frame').boundingBox();
            const pointer = await area.locator('.browser-pointer').boundingBox();
            const imageWidth = Math.min(bounds.width, bounds.height * 16 / 9);
            const imageHeight = imageWidth * 9 / 16;
            assert.ok(Math.abs(pointer.x - (bounds.x + (bounds.width - imageWidth) / 2 + imageWidth * .13)) < 1);
            assert.ok(Math.abs(pointer.y - (bounds.y + (bounds.height - imageHeight) / 2 + imageHeight * .49)) < 1);
        }
        await page.waitForFunction(() => document.querySelector('.browser-frame img')?.naturalWidth > 0);
        const inline = { image_base64: screenshot.toString('base64'), mime_type: 'image/jpeg' };
        const pointer = await viewer.locator('.browser-pointer').elementHandle();
        const glyph = viewer.locator('.browser-glyph');
        assert.equal(await glyph.getAttribute('data-icon'), 'hand');
        // Record the glyph at transition start without racing a short animation on slower test hosts.
        await pointer.evaluate(node => {
            node.addEventListener('transitionrun', () => {
                node.dataset.travelIcon = node.querySelector('svg')?.dataset.icon;
            }, { once: true });
        });
        startTool('click_coordinates', { x: 960, y: 180 });
        await viewer.getByText('✦ Aetheria · Clicking', { exact: true }).waitFor();
        assert.equal(await pointer.getAttribute('data-travel-icon'), width === 390 ? null : 'arrow');
        assert.equal(await glyph.getAttribute('data-icon'), 'hand');
        const position = () => pointer.evaluate(node => [node.style.left, node.style.top]);
        assert.deepEqual(await position(), ['75%', '25%']);
        startTool('drag_coordinates', { x: 320, y: 180, end_x: 640, end_y: 540 });
        await viewer.getByText('✦ Aetheria · Dropped', { exact: true }).waitFor();
        assert.deepEqual(await position(), ['50%', '75%']);
        for (const direction of ['up', 'down']) {
            startTool('scroll', { direction });
            await viewer.locator(`[data-direction=${direction}] [data-icon=mouse]`).waitFor();
            assert.deepEqual(await position(), ['95%', '50%']);
            assert.equal(await glyph.evaluate(node => getComputedStyle(node.parentElement).animationName),
                width === 390 ? 'none' : 'browser-scroll');
        }
        await viewer.getByText('1 of 1').waitFor();
        sendFrame({ ...inline, action: 'scroll', cursor: { x: 1, y: -1 } });
        await viewer.getByText('2 of 2').waitFor();
        const scrollLabel = viewer.locator('[data-parked=true] [data-reaction=scroll] .browser-pointer-label');
        await scrollLabel.waitFor();
        assert.equal(await scrollLabel.innerText(), '✦ Aetheria · Scrolled down');
        assert.equal(await scrollLabel.evaluate(node => getComputedStyle(node.parentElement).animationName), 'none');
        assert.ok(await pointer.evaluate(node => node.isConnected));
        await page.keyboard.press('ArrowLeft');
        sendFrame({ ...inline, action: 'scroll' });
        await viewer.getByText('1 of 3').waitFor();
        await viewer.locator('[data-reaction=click] [data-icon=hand]').waitFor();
        await viewer.getByRole('button', { name: 'Go live' }).press('Enter');
        await viewer.getByText('3 of 3').waitFor();
        await scrollLabel.waitFor();
        assert.ok(await viewer.evaluate(dialog => dialog.contains(document.activeElement)));
        await page.keyboard.press('ArrowLeft');
        await viewer.getByText('2 of 3').waitFor();
        await viewer.getByRole('button', { name: 'Go live' }).click();
        await capture(page, 'browser-activity-' + width);
        await page.keyboard.press('Escape');
        await viewer.waitFor({ state: 'detached' });
        assert.ok(await trigger.evaluate(node => node === document.activeElement));
        await trigger.locator('[data-reaction=scroll] .browser-pointer-label').waitFor();
        await capture(page, 'browser-parked-' + width);
        for (const [action, reaction] of [['navigate', 'page'], ['type_text', 'type'], ['click_by_text', 'click']]) {
            sendFrame({ ...inline, action });
            await trigger.locator(`[data-parked=true] [data-reaction=${reaction}] .browser-pointer-label`).waitFor();
        }
        await summary.click();
        sendFrame({ action: 'unknown', page_url: 'data:text/plain,secret', image_base64: 'AAAA' });
        await summary.getByText('Cloud').waitFor();
        assert.equal(await summary.getAttribute('aria-expanded'), 'false');
        await summary.click();
        await trigger.getByText('This screenshot is unavailable.').waitFor();
        await trigger.click();
        await viewer.getByText('7 of 7').waitFor();
        await viewer.getByText('This screenshot is unavailable.').waitFor();
        await viewer.getByRole('button', { name: 'Previous screenshot' }).click();
        await viewer.getByText('6 of 7').waitFor();
        finish();
        await trigger.waitFor({ state: 'detached' });
        assert.equal(await viewer.count(), 0);
        assert.deepEqual(errors, []);
    });
}

test('browser activity is discarded when leaving a running chat', async t => {
    const { page, errors } = await fixture(t, { finished: true, onChat({ body, emit, receipt }) {
        receipt({});
        emit('browser_screenshot', { session_id: body.conversationId, message_id: body.id, screenshot_url: mediaUrl });
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('Check a page');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.locator('.reasoning-summary').filter({ hasText: '1 tool' }).click();
    await page.getByRole('button', { name: 'View browser activity' }).waitFor();
    await page.reload();
    await input.waitFor();
    assert.equal(await page.locator('.browser-activity').count(), 0);
    assert.deepEqual(errors, []);
});

test('desktop plugins, search, file drop, and streamed conversation controls', async t => {
    const report = Promise.withResolvers();
    const { page, errors, calls } = await fixture(t, { finished: true, reducedMotion: 'no-preference', reportGate: report.promise });
    await page.route('https://preview.example.test/report.md', route => route.fulfill({ contentType: 'text/plain', body: 'Downloaded report fixture.' }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Configure memory and plugins' }).click();
    await page.getByRole('button', { name: 'Plugins', exact: true }).click();
    const tools = page.getByRole('group', { name: 'Plugins' });
    const google = tools.getByRole('switch', { name: 'Google', exact: true });
    assert.equal(await tools.getByRole('switch', { name: /^(Gmail|Google Drive|Google Sheets)$/ }).count(), 0);
    assert.equal(await google.getAttribute('aria-checked'), 'true');
    assert.equal(await google.locator('img').evaluate(image => image.complete && image.naturalWidth > 0), true);
    await google.press('Space');
    assert.equal(await google.getAttribute('aria-checked'), 'false');
    const cloud = page.getByRole('switch', { name: 'Cloud browser' });
    await cloud.click();
    await capture(page, 'shuffle-submenu');
    await tools.getByRole('switch', { name: 'YouTube', exact: true }).scrollIntoViewIfNeeded();
    await capture(page, 'shuffle-submenu-social');
    for (const name of ['Telegram', 'Slack', 'PowerPoint', 'OneDrive', 'Linear', 'Discord', 'Reddit', 'LinkedIn']) {
        const control = tools.getByRole('switch', { name, exact: true });
        assert.equal(await control.getAttribute('aria-checked'), 'false');
        if (name === 'Slack') await control.click();
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await page.getByRole('button', { name: 'Browser', exact: true }).click();
    const setting = page.getByRole('checkbox', { name: 'Allow cloud browser' });
    assert.equal(await setting.isChecked(), false);
    await setting.check();
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.getByRole('button', { name: 'Search by file name' }).click();
    const search = page.getByRole('searchbox', { name: 'Search by file name' });
    await page.getByText('notes.txt', { exact: true }).waitFor();
    await search.fill('report');
    await page.getByText('notes.txt', { exact: true }).waitFor({ state: 'detached' });
    await page.getByText('report.csv', { exact: true }).waitFor();
    await capture(page, 'files-search-expanded');
    await search.press('Escape');
    await page.getByRole('button', { name: 'Close Account' }).click();
    const transfer = await page.evaluateHandle(() => {
        const data = new DataTransfer();
        data.items.add(new File(['notes'], 'notes.txt', { type: 'text/plain' }));
        return data;
    });
    await page.dispatchEvent('body', 'dragenter', { dataTransfer: transfer });
    await page.getByText('Drop files to attach').waitFor();
    await page.dispatchEvent('body', 'drop', { dataTransfer: transfer });
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Inspect the report');
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByRole('heading', { name: 'Report inspection' }).waitFor();
    const reasoning = page.locator('.reasoning-disclosure');
    await reasoning.getByText('Reasoning', { exact: true }).waitFor();
    const orb = await reasoning.locator('canvas').elementHandle();
    report.resolve();
    const summary = reasoning.locator(':scope > summary');
    await summary.getByText('1 thought · 1 agent', { exact: true }).waitFor();
    assert.equal(await reasoning.locator('canvas').evaluate((node, initial) => node === initial, orb), true);
    await summary.click();
    await page.getByText('Checking the report.').waitFor();
    await reasoning.getByText('Deep reasoning', { exact: true }).waitFor();
    assert.equal(await reasoning.getByText('inspect report', { exact: true }).count(), 0);
    assert.equal(await reasoning.locator('.reasoning-tool').count(), 0);
    assert.equal(await reasoning.getByText('Report checked.', { exact: true }).count(), 0);
    assert.equal(await page.getByAltText('Browser preview', { exact: true }).count(), 0);
    await page.getByText('report.md', { exact: true }).waitFor();
    await page.locator('.conversation-artifact').getByRole('button', { name: 'Preview' }).click();
    await page.getByText('Downloaded report fixture.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close attachment preview' }).click();
    assert.equal(await page.locator('.conversation-topbar').getByRole('button', { name: /^More options for/ }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'View session content' }).count(), 1);
    const actions = page.getByRole('group', { name: 'Response actions' });
    assert.deepEqual(await actions.getByRole('button').allTextContents(), ['', '', '']);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copy prompt' }).click();
    const promptActions = page.locator('.prompt-actions');
    await promptActions.getByText('Copied', { exact: true }).waitFor();
    await promptActions.locator('[data-home-icon="check"]').waitFor();
    await page.getByText('Prompt copied.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Inspect the report');
    await promptActions.locator('[data-home-icon="copy"]').waitFor({ timeout: 3500 });
    assert.equal(await promptActions.getByText('Copied').count(), 0);
    await actions.getByRole('button', { name: 'Copy response' }).click();
    await page.getByText('Response copied.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Fixture **answer**.');
    await page.getByRole('button', { name: 'Share response' }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save as Markdown' }).click();
    assert.equal((await download).suggestedFilename(), 'Aetheria-response.md');
    await page.getByRole('button', { name: 'Close Share response' }).click();
    await capture(page, 'conversation-report');
    const sent = calls.find(call => call.event === 'send_message').body;
    assert.equal(sent.deviceType, 'web');
    assert.equal(sent.config.enable_browser, true);
    assert.equal(sent.config.enable_google_email, false);
    assert.equal(sent.config.enable_composio_slack, true);
    assert.equal(sent.config.enable_telegram, undefined);
    assert.equal(sent.config.enable_google_drive, false);
    assert.equal(sent.config.enable_google_sheets, false);
    assert.deepEqual(errors, []);
});

test('adding a second History chat keeps one copy of a shared upload until both are removed', async t => {
    const { page } = await fixture(t, { finished: true });
    const sessions = ['First', 'Second'].map(name => ({ session_id: name, session_title: name }));
    await page.route(backendOrigin + '/api/sessions/page*', route => route.fulfill({ json: { sessions, next_cursor: null } }));
    const file = 'https://preview.example.test/shared.txt';
    await page.route(file, route => route.fulfill({ body: 'Shared notes', contentType: 'text/plain' }));
    await page.route(backendOrigin + '/api/sessions/*/content*', route => route.fulfill({ json: { content: [{
        content_type: 'upload', reference_id: 'same-upload', signed_url: file, metadata: { filename: 'shared.txt' },
    }] } }));
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    for (const selection of [['First'], ['First', 'Second']]) {
        await button('View chat history').click();
        for (const name of selection) {
            await button('More options for ' + name).click();
            await button('Select for context').click();
        }
        await button('Use Selected').click();
        await button('Remove ' + selection.at(-1) + ' from context').waitFor();
        await page.getByText('Restoring previous uploads…').waitFor({ state: 'hidden' });
        await button('Preview shared.txt').first().waitFor();
        assert.equal(await button('Preview shared.txt').count(), 1);
    }
    await button('Remove First from context').click();
    await button('Preview shared.txt').waitFor();
    await button('Remove Second from context').click();
    await button('Preview shared.txt').waitFor({ state: 'detached' });
});

test('Session pages separate logs and restore only selected uploads', async t => {
    const { page, errors } = await fixture(t, { finished: true });
    const file = 'https://preview.example.test/context.txt';
    const upload = { id: 'row1', content_type: 'upload', reference_id: 'upload1', metadata: { filename: 'context.txt' } };
    let reads = 0;
    await page.route(file, route => route.fulfill({ body: 'Shared notes', contentType: 'text/plain' }));
    await page.route(backendOrigin + '/api/sessions/saved-chat/content*', route => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('item_id') === 'row1') return route.fulfill({ json: { content: [{ ...upload, signed_url: file }] } });
        assert.equal(params.get('metadata_only'), 'true');
        if (params.get('offset') === '1') return route.fulfill({ json: { content: [
            { content_type: 'execution', reference_id: 'log', metadata: { command: 'npm test' } },
        ], next_offset: null } });
        reads++;
        return route.fulfill({ json: { content: [{ ...upload, links_deferred: true }], next_offset: 1 } });
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('View chat history').click();
    await page.getByRole('button', { name: /^Saved conversation/ }).click();
    await button('Content').click();
    await button('Show links').click();
    await page.getByRole('link', { name: 'Open file' }).waitFor();
    await button('Load more content').click();
    await button('Terminal').click();
    await page.getByText('npm test', { exact: true }).waitFor();
    await button('Refresh').click();
    await button('Files').click();
    await button('Show links').waitFor();
    assert.equal(reads, 2);
    await button('Close session content').click();
    await page.keyboard.press('Escape');
    await button('More options for Saved conversation').click();
    await button('Select for context').click();
    await button('Use Selected').click();
    await button('Preview context.txt').waitFor();
    await button('Remove Saved conversation from context').click();
    await button('Preview context.txt').waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
});

test('Coder navigates folders and renders highlighted and formatted files', async t => {
    const { page, calls, errors } = await fixture(t, { finished: true, serviceWorkers: 'allow' });
    await page.route(backendOrigin + '/api/**', route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/files')) return route.fulfill({ json: { files: [{ path: 'src/app.js' }, { path: 'README.md' }, { path: 'page.html' }, { path: 'icon.svg' }] } });
        if (url.pathname.endsWith('/file-content')) return route.fulfill({ json: { content:
            url.searchParams.get('path').endsWith('.html') ? '<h1>Isolated page</h1>' :
            url.searchParams.get('path').endsWith('.svg') ? '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>' :
            url.searchParams.get('path').endsWith('.js') ? 'const hello = 123;' : '# Documentation\n\n```mermaid\ngraph TD\nA --> B\n```' } });
        return route.fallback();
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Coder Workspace').click();
    await button('Open deployed project…').click();
    await button('Demo project').click();
    await page.locator('summary.coder-tree-row').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    assert.equal(await button('app.js').evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Enter');
    await page.locator('.coder-code .hljs-keyword').waitFor();
    await button('README.md').click();
    await button('Preview file').click();
    await page.getByRole('heading', { name: 'Documentation' }).waitFor();
    await page.getByRole('img', { name: 'Mermaid diagram' }).waitFor();
    await button('View source').click();
    await page.locator('.coder-code').waitFor();
    await button('page.html').click();
    await button('Preview file').click();
    await page.frameLocator('.coder-preview iframe').getByText('Isolated page').waitFor();
    assert.equal(await page.locator('.coder-preview iframe').getAttribute('sandbox'), 'allow-scripts');
    await button('icon.svg').click();
    await button('Preview file').click();
    await page.locator('.coder-preview img[src^="blob:"]').waitFor();
    await button('app.js').click();
    await button('Use in chat').click();
    await button('Preview src/app.js').waitFor();
    await button('Send message').click();
    await page.getByText('Fixture answer.', { exact: true }).waitFor();
    assert.equal(calls.find(call => call.event === 'send_message').body.files[0].name, 'src/app.js');
    assert.deepEqual(errors, []);
});

test('Usage chart switches between total, input and output without another request', async t => {
    const { page, errors } = await fixture(t, { finished: true });
    let reads = 0;
    await page.route(backendOrigin + '/api/usage/daily*', route => {
        reads++;
        return route.fulfill({ json: { rows: [{ day_key: new Date().toISOString().slice(0, 10), input_tokens: 15, output_tokens: 9 }] } });
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Profile').click();
    await button('Toggle graph view').click();
    await page.getByRole('img', { name: /total 24 tokens/ }).waitFor();
    await button('Input').click();
    await page.getByRole('img', { name: /total 15 tokens/ }).waitFor();
    await button('Output').click();
    await page.getByRole('img', { name: /total 9 tokens/ }).waitFor();
    assert.equal(reads, 1);
    assert.deepEqual(errors, []);
    await page.route(backendOrigin + '/api/usage/daily*', route =>
        route.fulfill({ status: 500, json: { ok: false, error: 'failed to load daily usage' } }));
    await button('30D').click();
    await page.locator('.account-usage-chart [role=alert]').waitFor();
    assert.equal(await page.locator('.account-bars').count(), 0);
});

// Use the production hostname in the browser without connecting to the live app.
const analyticsOrigin = 'https://www.aetheriaai.website';

async function analyticsFixture(t, options) {
    const { page } = await fixture(t, { finished: true, ...options });
    let loads = 0;
    await page.route(analyticsOrigin + '/**', async route => {
        const url = new URL(route.request().url());
        const response = await route.fetch({ url: origin + url.pathname + url.search });
        await route.fulfill({ response });
    });
    await page.route('https://www.googletagmanager.com/**', route => {
        loads++;
        return route.fulfill({ contentType: 'application/javascript', body: '' });
    });
    return { page, loads: () => loads };
}

test('analytics preferences: allow once, then opt out from Account > About', async t => {
    const { page, loads } = await analyticsFixture(t);
    await page.goto(analyticsOrigin);
    const prompt = page.getByRole('dialog', { name: 'Analytics preferences' });
    await prompt.waitFor();
    assert.equal(loads(), 0);

    const tagResponse = page.waitForResponse('https://www.googletagmanager.com/**');
    await prompt.getByRole('button', { name: 'Allow' }).click();
    await tagResponse;
    await prompt.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => localStorage.getItem('public-analytics-v1')), 'yes');

    await page.reload({ waitUntil: 'load' });
    assert.equal(loads(), 2, 'a saved Allow choice loads the tag on the next visit');
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    await home.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Analytics settings' }).count(), 0);
    await home.getByRole('button', { name: 'Profile' }).click();
    await page.getByRole('button', { name: 'About', exact: true }).click();
    const settings = page.getByRole('button', { name: 'Analytics settings' });
    await settings.click();
    await prompt.getByRole('button', { name: 'Decline' }).click();
    await prompt.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window['ga-disable-G-EPJ8M947YF']), true);
    assert.equal(await page.evaluate(() => localStorage.getItem('public-analytics-v1')), 'no');

    await page.reload({ waitUntil: 'load' });
    await home.waitFor();
    assert.equal(await prompt.isVisible(), false);
    assert.equal(await page.getByRole('button', { name: 'Analytics settings' }).count(), 0);
    assert.equal(loads(), 2, 'no tag request after revoking consent');
});

test('analytics preferences: unanswered mobile prompt leaves workspace tools accessible', async t => {
    const { page, loads } = await analyticsFixture(t, { width: 390, height: 844, hasTouch: true });
    await page.goto(analyticsOrigin);
    const prompt = page.getByRole('dialog', { name: 'Analytics preferences' });
    await prompt.waitFor();
    await signIn(page);
    const tools = page.getByRole('button', { name: 'Compose tools', exact: true });
    await tools.tap();
    await page.getByRole('button', { name: 'View chat history' }).waitFor();
    await tools.tap();
    await page.getByRole('button', { name: 'Workspace sidebar' }).tap();
    await page.getByRole('button', { name: 'Profile', exact: true }).tap();
    await page.getByRole('button', { name: 'Sections', exact: true }).tap();
    await page.getByRole('button', { name: 'About', exact: true }).tap();
    await page.getByRole('button', { name: 'Analytics settings' }).tap();
    await prompt.getByRole('button', { name: 'Close' }).tap();
    assert.equal(await page.evaluate(() => localStorage.getItem('public-analytics-v1')), null);
    assert.equal(loads(), 0);
});

test('analytics preferences: mobile sign-in keeps an opt-in without a floating pill', async t => {
    const { page, loads } = await analyticsFixture(t, { width: 390, height: 680, hasTouch: true });
    await page.goto(analyticsOrigin);
    const prompt = page.getByRole('dialog', { name: 'Analytics preferences' });
    await prompt.getByRole('button', { name: 'Decline' }).click();
    await prompt.waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'load' });
    assert.equal(await prompt.isVisible(), false);
    assert.equal(loads(), 0);

    const settings = page.getByRole('main').getByRole('button', { name: 'Analytics settings' });
    await settings.click();
    await prompt.getByRole('button', { name: 'Close' }).click();
    await prompt.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => localStorage.getItem('public-analytics-v1')), 'no');
    await settings.click();
    const tagResponse = page.waitForResponse('https://www.googletagmanager.com/**');
    await prompt.getByRole('button', { name: 'Allow' }).click();
    await tagResponse;
    await prompt.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => localStorage.getItem('public-analytics-v1')), 'yes');
    assert.equal(loads(), 1);
});

test('analytics preferences: Global Privacy Control suppresses the prompt and tag', async t => {
    const { page, loads } = await analyticsFixture(t);
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'globalPrivacyControl', { value: true });
        localStorage.setItem('public-analytics-v1', 'yes');
    });
    await page.goto(analyticsOrigin);
    await page.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(await page.getByRole('dialog', { name: 'Analytics preferences' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Analytics settings' }).count(), 0);
    assert.equal(loads(), 0);
});

for (const width of [390, 1440]) {
    test(`password recovery exchanges a PKCE link before entering the workspace at ${width}px`, async t => {
        const { page, errors, calls } = await fixture(t, { width, height: 844, finished: true });
        let redirect;
        const updates = [];
        await page.route(`${supabaseOrigin}/auth/v1/recover**`, route => {
            const request = route.request();
            assert.equal(request.postDataJSON().email, user.email);
            assert.ok(request.postDataJSON().code_challenge);
            redirect = new URL(request.url()).searchParams.get('redirect_to');
            return route.fulfill({ json: {} });
        });
        await page.route(`${supabaseOrigin}/auth/v1/user**`, route => {
            if (route.request().method() === 'PUT') updates.push(route.request().postDataJSON().password);
            return route.fulfill({ json: user });
        });
        await page.goto(origin);
        await page.getByRole('button', { name: 'Forgot password?' }).click();
        await page.locator('#auth-reset-email').fill(user.email);
        await page.locator('#auth-reset-email').press('Enter');
        await page.getByText(/If an account exists/).waitFor();
        assert.equal(await page.locator('#auth-signup-status:focus').count(), 1);
        const link = new URL(redirect);
        assert.equal(link.origin, origin);
        link.searchParams.set('code', 'fixture-code');
        await page.goto(link.href);
        await page.getByRole('heading', { name: 'New password' }).waitFor();
        assert.equal(page.url(), origin + '/');
        const exchange = calls.find(call => call.type === 'sign-in');
        assert.equal(exchange.body.auth_code, 'fixture-code');
        assert.ok(exchange.body.code_verifier);
        await page.locator('#auth-new-password').fill('new-password');
        const confirm = page.getByLabel('Confirm password');
        await confirm.fill('mismatch');
        const save = page.getByRole('button', { name: 'Save password' });
        await save.click();
        await page.getByText('Passwords do not match.').waitFor();
        assert.deepEqual(updates, []);
        await confirm.fill('new-password');
        await save.click();
        await page.getByRole('button', { name: width === 390 ? 'Workspace sidebar' : 'Profile', exact: true }).waitFor();
        assert.deepEqual(updates, ['new-password']);
        assert.deepEqual(errors, []);
    });
}

test('password recovery rejects a link without a local verifier', async t => {
    const { page, calls } = await fixture(t);
    await page.goto(origin + '/?reset-password=1&code=expired');
    await page.getByText(/invalid or expired/).waitFor();
    assert.equal(calls.some(call => call.type === 'sign-in'), false);
    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await page.getByRole('button', { name: 'Send reset link' }).waitFor();
});

test('mobile Vault filters documents on a MIME-only server', async t => {
    const { page } = await fixture(t, { width: 390, height: 844, finished: true });
    const files = [
        ['notes.txt', 'text/plain; charset=utf-8'], ['photo.png', 'image/png'], ['archive.zip', 'application/zip'],
        ['report.pdf', 'application/pdf'], ['draft.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ].map(([file_name, mime_type]) => ({ id: file_name, file_name, mime_type }));
    await page.route(`${backendOrigin}/api/user-files?*`, route => {
        const type = new URL(route.request().url()).searchParams.get('file_type');
        return route.fulfill({ json: { files: files.filter(file => type === 'all' || file.mime_type.startsWith(type + '/')) } });
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Workspace sidebar' }).click();
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await page.getByRole('button', { name: 'Sections', exact: true }).click();
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    const names = page.locator('.service-file h4');
    await page.getByRole('heading', { name: 'photo.png' }).waitFor();
    const filter = page.getByRole('combobox', { name: 'File type' });
    await filter.selectOption('document');
    await page.getByRole('heading', { name: 'photo.png' }).waitFor({ state: 'hidden' });
    await page.getByRole('heading', { name: 'draft.docx' }).waitFor();
    assert.deepEqual(await names.allTextContents(), ['notes.txt', 'report.pdf', 'draft.docx']);
    await filter.selectOption('image');
    await page.getByRole('heading', { name: 'photo.png' }).waitFor();
    assert.deepEqual(await names.allTextContents(), ['photo.png']);
});

test('browser opt-out survives reload and Vault can reach file 201', async t => {
    const { page } = await fixture(t, { finished: true });
    await page.route(backendOrigin + '/api/user-files?*', route => {
        const limit = Number(new URL(route.request().url()).searchParams.get('limit'));
        const files = Array.from({ length: Math.min(201, limit) }, (_, i) => ({
            id: String(i), file_name: 'notes-' + i + '.txt', mime_type: 'text/plain',
        }));
        return route.fulfill({ json: { files } });
    });
    await page.goto(origin);
    await signIn(page);
    const profile = page.getByRole('button', { name: 'Profile', exact: true });
    const browserTab = page.getByRole('button', { name: 'Browser', exact: true });
    const setting = page.getByRole('checkbox', { name: 'Allow cloud browser' });
    await profile.click();
    await browserTab.click();
    await setting.uncheck();
    await page.reload();
    await profile.click();
    await browserTab.click();
    assert.equal(await setting.isChecked(), false);
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.getByRole('button', { name: 'Load more files' }).click();
    await page.getByRole('heading', { name: 'notes-200.txt' }).waitFor();
});

test('matching file metadata does not collapse distinct attachments', async t => {
    const { page, calls } = await fixture(t, { finished: true });
    await page.goto(origin);
    await signIn(page);
    await page.locator('.home-composer input[type=file]').evaluate(input => {
        const data = new DataTransfer();
        for (const text of ['first', 'other']) {
            data.items.add(new File([text], 'notes.txt', { type: 'text/plain', lastModified: 42 }));
        }
        input.files = data.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Compare attachments');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByText('Fixture answer.', { exact: true }).waitFor();
    assert.equal(calls.find(call => call.event === 'send_message').body.files.length, 2);
});

test('chat search loads older results and restores the selected row', async t => {
    const { page } = await fixture(t, { finished: true });
    await page.route(backendOrigin + '/api/sessions/page?*', route => {
        const older = new URL(route.request().url()).searchParams.has('cursor');
        return route.fulfill({ json: {
            sessions: [{ session_id: older ? 'saved-chat' : 'recent', session_title: older ? 'Older report' : 'New report' }],
            next_cursor: older ? null : 'next',
        } });
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'View chat history' }).click();
    await page.getByRole('button', { name: 'Search your chats' }).click();
    await page.getByRole('searchbox', { name: 'Search your chats' }).fill('report');
    const older = page.locator('[data-history-id="saved-chat"]');
    await older.click();
    await page.getByRole('button', { name: /Back to chats from/ }).waitFor();
    await page.keyboard.press('Escape');
    await older.waitFor();
    assert.ok(await older.evaluate(node => node === document.activeElement));
});

test('stopping an upload keeps the unsent text and file in the composer', async t => {
    const { page, calls } = await fixture(t, { finished: true });
    const started = Promise.withResolvers();
    await page.route(backendOrigin + '/api/generate-upload-url', route => started.resolve(route));
    await page.goto(origin);
    await signIn(page);
    const message = page.getByRole('textbox', { name: 'Message', exact: true });
    const send = page.getByRole('button', { name: 'Send message', exact: true });
    await message.fill('Start a conversation');
    await send.click();
    await page.getByText('Fixture answer.', { exact: true }).waitFor();
    await message.fill('Unsent text');
    await page.locator('.conversation-workspace input[type=file]').setInputFiles({
        name: 'diagram.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(root, 'assets/icon.png')),
    });
    await send.click();
    const route = await started.promise;
    await page.getByRole('button', { name: 'Stop response', exact: true }).click();
    await route.abort();
    await send.waitFor();
    assert.equal(await message.inputValue(), 'Unsent text');
    await page.getByRole('button', { name: 'Preview diagram.png' }).waitFor();
    assert.equal(calls.filter(call => call.event === 'send_message').length, 1);
});

test('a legacy stopped task requires review before explicit retry', async t => {
    const { page } = await fixture(t, { finished: true });
    const task = { id: randomUUID(), text: 'Send report', status: 'in_progress', metadata: { repeat: 'daily' } };
    const writes = [];
    await page.route(supabaseOrigin + '/rest/v1/tasks*', route => {
        const request = route.request();
        if (request.method() === 'PATCH') {
            writes.push(request.postDataJSON());
            Object.assign(task, writes.at(-1));
        }
        return route.fulfill({ json: [task] });
    });
    await page.goto(origin);
    await signIn(page);
    const click = name => page.getByRole('button', { name, exact: true }).click();
    await click('Tasks');
    await click('Open Send report');
    await click('Mark interrupted');
    await page.getByText(/Check for actions already taken/).waitFor();
    assert.equal(writes.length, 1);
    await click('Retry');
    await page.getByRole('button', { name: 'Mark complete', exact: true }).waitFor();
    assert.deepEqual(writes.map(row => row.status), ['cancelled', 'pending']);
    assert.equal(task.metadata.repeat, 'daily');
    assert.equal(task.metadata.interrupted, false);
});

test('task retries keep refreshed times and repeat edits keep the original timezone', async t => {
    const { page } = await fixture(t, { finished: true, timezoneId: 'America/New_York' });
    const writes = [];
    const task = {
        id: randomUUID(), text: 'Morning report', task_work: 'Daily findings', status: 'pending', deadline: '2030-01-01T03:30:00Z',
        metadata: { schedule_time: '09:00', schedule_date: '2030-01-01', user_timezone: 'Asia/Kolkata',
            tz_offset_minutes: -330, next_run_at: '2030-01-01T03:30:00Z' },
    };
    await page.route(supabaseOrigin + '/rest/v1/tasks*', route => {
        const request = route.request();
        if (request.method() !== 'PATCH') return route.fulfill({ json: [task] });
        writes.push(request.postDataJSON());
        if (writes.length === 1) {
            task.deadline = task.metadata.next_run_at = '2030-01-01T05:30:00Z';
            task.metadata.schedule_time = '11:00';
            return route.fulfill({ status: 409, json: { message: 'Changed elsewhere' } });
        }
        Object.assign(task, writes.at(-1));
        return route.fulfill({ json: [task] });
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Tasks', exact: true }).click();
    await page.getByRole('button', { name: 'View AI output for Morning report' }).click();
    const report = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    const markdown = fs.readFileSync(await (await report).path(), 'utf8');
    assert.match(markdown, /Schedule: .*9:00.*Asia\/Kolkata/);
    await page.getByRole('button', { name: 'Close task output' }).click();
    await page.getByRole('button', { name: 'Open Morning report' }).click();
    const edit = page.getByRole('button', { name: 'Edit', exact: true });
    const save = page.getByRole('button', { name: 'Save Changes', exact: true });
    await edit.click();
    await page.getByLabel('Description', { exact: true }).fill('Keep this edit');
    await save.click();
    await page.waitForFunction(() => document.querySelector('.task-react-editor input[type=time]')?.value === '11:00');
    await save.click();
    await edit.click();
    assert.equal(writes[1].description, 'Keep this edit');
    assert.equal(writes[1].metadata.schedule_time, '11:00');
    assert.equal(writes[1].deadline, undefined);
    await page.getByLabel('Repeat', { exact: true }).selectOption('weekly');
    await save.click();
    await edit.waitFor();
    assert.equal(writes[2].metadata.repeat, 'weekly');
    assert.equal(writes[2].metadata.user_timezone, 'Asia/Kolkata');
    assert.equal(writes[2].metadata.next_run_at, '2030-01-01T05:30:00Z');
    assert.equal(writes[2].deadline, undefined);
});

test('closing phone overlays returns to the active conversation sidebar', async t => {
    const { page } = await fixture(t, { finished: true, width: 390, height: 844 });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Open a chat');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    await page.getByText('Fixture answer.', { exact: true }).waitFor();
    const chat = page.getByRole('main', { name: 'Aetheria conversation' });
    const toggle = chat.getByRole('button', { name: 'Workspace sidebar' });
    for (const [panel, close] of [['Profile', 'Close Account'], ['Tasks', 'Close tasks']]) {
        await toggle.click();
        await chat.getByRole('button', { name: panel, exact: true }).click();
        await page.getByRole('button', { name: close, exact: true }).click();
        await page.waitForFunction(() => document.activeElement.matches('.conversation-workspace .home-dock-toggle'));
    }
});

test('Account retains support drafts and source edits preserve comma-containing memory topics', async t => {
    const { page } = await fixture(t, { finished: true });
    const topics = ['Orders, archived', 'Returns'];
    let saved;
    await page.route(backendOrigin + '/api/memories**', route => {
        if (route.request().method() === 'PUT') {
            saved = route.request().postDataJSON();
            return route.fulfill({ json: { ok: true, memory: { memory_id: 'example', memory: 'false', ...saved } } });
        }
        return route.fulfill({ json: { memories: [{ memory_id: 'example', memory: 'false', topics }] } });
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const support = page.getByRole('button', { name: 'Support', exact: true });
    await support.click();
    await page.getByLabel('Give it a title').fill('Draft report');
    await page.locator('.account-support textarea').fill('Keep this message');
    await page.locator('.account-support input[type=file]').setInputFiles(path.join(root, 'assets/icon.png'));
    await page.getByRole('button', { name: 'Memory', exact: true }).click();
    await page.getByRole('button', { name: 'Edit memory' }).click();
    await page.locator('input[name=input]').fill('New source');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await page.getByText('Memory updated.').waitFor();
    assert.deepEqual(saved.topics, topics);
    assert.equal(Object.hasOwn(saved, 'memory'), false);
    await support.click();
    assert.equal(await page.getByLabel('Give it a title').inputValue(), 'Draft report');
    assert.equal(await page.locator('.account-support textarea').inputValue(), 'Keep this message');
    await page.getByRole('button', { name: 'Remove icon.png' }).waitFor();
});

test('newer socket questions survive a delayed status response and repeated email actions stay visible', async t => {
    const sent = Promise.withResolvers();
    const pending = Promise.withResolvers();
    const { page } = await fixture(t, { finished: true, onChat: packet => {
        packet.receipt({});
        sent.resolve(packet);
        return true;
    } });
    await page.route(backendOrigin + '/api/conversations/*/view?*', route => pending.resolve(route));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Check email activity');
    await page.getByRole('button', { name: 'Send message' }).click();
    const { body, emit } = await sent.promise;
    for (const id of ['one', 'two']) {
        emit('agent_step', { id: body.id, type: 'tool_end', name: 'send_email', invocation_id: id,
            tool: { result: 'Email sent successfully to same@example.test. Message ID: ' + id } });
    }
    await page.getByText('1 agent · 2 tools', { exact: true }).waitFor();
    const question = id => ({ id: body.id, conversationId: body.conversationId, requestId: id,
        questions: [{ id: 'currency', question: 'Currency ' + id, options: [{ label: 'USD' }] }] });
    emit('user_question', question('one'));
    await page.getByRole('radio', { name: 'USD' }).check();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    const route = await pending.promise;
    await page.getByRole('button', { name: 'Submit answers' }).click();
    await page.getByText('Currency one').waitFor({ state: 'hidden' });
    emit('user_question', question('two'));
    await page.getByText('Currency two').waitFor();
    await route.fulfill({ json: { conversationId: body.conversationId, messageId: body.id,
        status: 'waiting_for_input', requests: [question('one')] } });
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(r => r.name.includes('/view?messageId=')));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await page.getByText('Currency two').isVisible());
    assert.equal(await page.getByText('Currency one').count(), 0);
});

test('Account refresh bypasses stale Slack status and Escape closes just deployment details', async t => {
    const { page } = await fixture(t, { finished: true });
    const reads = [];
    await page.route(backendOrigin + '/api/integrations?*', route => {
        const query = new URL(route.request().url()).searchParams;
        reads.push(query.get('include_toolkits'));
        return route.fulfill({ json: { integrations: [], toolkits: { SLACK: query.get('refresh') === 'true' } } });
    });
    await page.route(backendOrigin + '/api/deploy/projects*', route => route.fulfill({ json: {
        projects: [{ site_id: 'site', project_name: 'Sample project', deployment_id: 'version' }],
    } }));
    await page.route(backendOrigin + '/api/deploy/files*', route => route.fulfill({ json: { files: [] } }));
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Profile').click();
    await button('Plugins').click();
    await button('Connect Slack').waitFor();
    await button('Refresh').click();
    await button('Disconnect Slack').waitFor();
    assert.deepEqual(reads, ['true', 'true']);
    await button('Deployments').click();
    await button('View details for Sample project').click();
    const details = page.getByRole('dialog', { name: 'Sample project' });
    await details.waitFor();
    await page.keyboard.press('Escape');
    await details.waitFor({ state: 'hidden' });
    assert.ok(await button('Close Account').isVisible());
});

test('local video drafts isolate chats and reject stale writes and deletes', async t => {
    const { page } = await fixture(t, { finished: true });
    await page.route(origin + '/draft-test/*.mjs', route => route.fulfill({
        path: path.join(root, 'src/creation/editor', path.basename(route.request().url())), contentType: 'text/javascript',
    }));
    await page.goto(origin);
    const result = await page.evaluate(async () => {
        const { draftStore } = await import('/draft-test/video-draft.mjs');
        const open = chat => draftStore(JSON.stringify(['owner', 'local-chat', chat]), new Blob(['footage']));
        const [first, other, separate] = await Promise.all([open('a'), open('a'), open('b')]);
        const write = (store, caption) => store.write({ clips: [{ source: 'original' }], tracks: [], caption }, new Map());
        await Promise.all([first.read(), other.read(), separate.read()]);
        await write(first, 'corrected');
        const conflict = await write(other, 'stale').then(() => '', error => error.message);
        const deletion = await other.clear().then(() => '', error => error.message);
        await write(separate, 'independent');
        const captions = [(await first.read()).project.caption, (await separate.read()).project.caption];
        for (const store of [first, other, separate]) store.close();
        return { conflict, deletion, captions };
    });
    assert.match(result.conflict, /Another editor/);
    assert.match(result.deletion, /Another editor/);
    assert.deepEqual(result.captions, ['corrected', 'independent']);
});

test('deleting the active conversation in History retires its composer', async t => {
    const sent = Promise.withResolvers();
    const { page, errors } = await fixture(t, { finished: true, onChat: ({ body, receipt, emit }) => {
        receipt({});
        emit('response', { id: body.id, content: 'Finished reply', done: true });
        sent.resolve(body.conversationId);
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Remove this conversation');
    await button('Send message').click();
    const id = await sent.promise;
    await page.getByText('Finished reply', { exact: true }).waitFor();
    await page.route(backendOrigin + '/api/sessions/page*', route => route.fulfill({ json: {
        sessions: [{ session_id: id, session_title: 'Active conversation' }], next_cursor: null,
    } }));
    await page.route(backendOrigin + '/api/sessions/' + id, route => {
        assert.equal(route.request().method(), 'DELETE');
        return route.fulfill({ json: { success: true } });
    });
    await button('View chat history').click();
    await button('More options for Active conversation').click();
    await button('Delete').click();
    await page.getByRole('dialog', { name: 'Delete chat?' }).getByRole('button', { name: 'Delete', exact: true }).click();
    await button('More options for Active conversation').waitFor({ state: 'detached' });
    await button('Close Chats').click();
    await page.getByRole('main', { name: 'Aetheria home' }).waitFor();
    assert.equal(await page.locator('.conversation-workspace').count(), 0);
    assert.deepEqual(errors, []);
});

test('audit regression: static homepage, sandbox module imports and excluded dependency', { skip: Boolean(process.env.TEST_DESKTOP_FLOW_URL) }, async t => {
    const { page } = await fixture(t, { finished: true });
    await page.goto(origin);
    const result = await page.evaluate(async () => {
        const { planStaticSite, checkSite, renderSitePreview } = await import('/src/coder/coder-deployment.ts');
        const { parseClone } = await import('/src/coder/coder-model.ts');
        const plan = planStaticSite(['legal/index.html', 'home.html', 'base.css'].map(path => ({ path })));
        const files = [
            ['index.html', '<script type="module" src="js/app.js"></script>'],
            ['js/app.js', "import {copy} from './copy.js'; document.body.textContent = copy;"],
            ['js/copy.js', "export const copy = 'Imported successfully';"],
        ].map(([path, content]) => ({ path, content_type: path.endsWith('js') ? 'text/javascript' : 'text/html',
            content_base64: btoa(content) }));
        const frame = document.createElement('iframe');
        frame.sandbox.add('allow-scripts');
        frame.id = 'check-imports';
        frame.srcdoc = renderSitePreview(files);
        document.body.append(frame);
        return { entry: plan.entry, paths: plan.files.map(file => file.path), issues: checkSite(files.slice(0, 2)),
            branch: parseClone('https://github.com/example/demo', 'topic/मराठी+docs').branch };
    });
    assert.equal(result.entry, 'home.html');
    assert.ok(result.paths.includes('base.css'));
    assert.equal(result.branch, 'topic/मराठी+docs');
    assert.ok(result.issues.some(issue => issue.path === 'js/app.js' && issue.message.includes('copy.js')));
    await page.frameLocator('#check-imports').getByText('Imported successfully').waitFor({ timeout: 5000 });
});

test('audit regression: source CSS references, multiple Sheets ranges and failed History links', { skip: Boolean(process.env.TEST_DESKTOP_FLOW_URL) }, async t => {
    const { page } = await fixture(t, { finished: true });
    await page.goto(origin);
    const result = await page.evaluate(async () => {
        const { loadDesign } = await import('/src/workspace/design-site.ts');
        const { readToolPreview } = await import('/src/workspace/tool-preview.ts');
        const { resolveContent } = await import('/src/history/session-content.ts');
        const documents = {
            'index.html': '<section style="background-image:url(&quot;Hero Photo.svg&quot;)">Demo</section>',
            'Hero Photo.svg': '<svg/>',
        };
        const signal = new AbortController().signal;
        const site = await loadDesign({ kind: 'cloud', conversationId: 'test' }, async (url, { body }) =>
            url.endsWith('/tree') ? { files: Object.keys(documents).map(path => ({ path })) } :
                { content: documents[body.path] }, signal);
        const saved = site.model.output(new Map([[0, { styles: { width: '300px' } }]]));
        const sheets = readToolPreview('batch_read_ranges', {}, { kind: 'google_sheets_tool_output', preview_type: 'sheet_table',
            inline: { tables: [{ range: 'A1', rows: [] }, { range: 'B2', rows: [['9:30 AM']] }] } }, false);
        const retry = await resolveContent(async () => ({ content: [{ reference_id: 'file', content_type: 'upload' }] }),
            'test', { id: 'upload-file', deferredId: 'item' }, signal).then(() => false, () => true);
        return { saved, linked: site.preview.includes('data:image/svg+xml;base64,'), tables: sheets.tables, retry };
    });
    assert.equal(result.linked, true);
    assert.match(result.saved, /Hero Photo.svg/);
    assert.doesNotMatch(result.saved, /data:image/);
    assert.equal(result.tables[1].rows[0][0], '9:30 AM');
    assert.equal(result.retry, true);
});

test('audit regression: Coder downloads original bytes and keeps CRLF when editing', async t => {
    const { page } = await fixture(t, { finished: true });
    const files = {
        'text.csv': Buffer.from([67, 97, 102, 233, 44, 128, 13, 10]),
        'image.png': Buffer.from([137, 80, 78, 71, 0, 10]),
        'edit.txt': Buffer.from('A\r\nB\r\n'),
    };
    const saved = Promise.withResolvers();
    await page.route(backendOrigin + '/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/github/clone')) return route.fulfill({ json: { folder: 'demo' } });
        if (path.endsWith('/workspace/tree')) return route.fulfill({ json: {
            sandbox_id: 'first', files: Object.keys(files).map(path => ({ path })),
        } });
        if (path.endsWith('/workspace/file-content')) {
            const name = route.request().postDataJSON().path;
            const bytes = files[name];
            return route.fulfill({ json: { content: bytes.toString(), content_base64: bytes.toString('base64'),
                editable: name === 'edit.txt', is_binary: name === 'image.png', content_revision: 'one' } });
        }
        if (path.endsWith('/workspace/save-file')) {
            saved.resolve(route.request().postDataJSON().content);
            return route.fulfill({ json: { success: true, content_revision: 'two' } });
        }
        return route.fallback();
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Coder Workspace').click();
    await button('GitHub').click();
    await page.getByRole('textbox', { name: 'GitHub URL' }).fill('https://github.com/example/demo');
    await button('Clone').click();
    async function download(label) {
        const pending = page.waitForEvent('download');
        await button(label).click();
        return fs.readFileSync(await (await pending).path());
    }
    for (const name of ['text.csv', 'image.png']) {
        await button(name).click();
        assert.deepEqual(await download('Download'), files[name]);
    }
    await button('edit.txt').click();
    await button('Edit file').click();
    const editor = page.getByLabel('Edit edit.txt');
    await editor.fill('A\nB\n');
    assert.equal(await button('Save').isDisabled(), true);
    await editor.fill('A\nC\n');
    assert.deepEqual(await download('Download draft'), Buffer.from('A\r\nC\r\n'));
    await button('Save').click();
    assert.equal(await saved.promise, 'A\r\nC\r\n');
});

test('audit regression: pending mic cancellation and composition keep a typed draft', async t => {
    const { page, calls } = await fixture(t, { finished: true });
    await page.addInitScript(() => {
        Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: () => new Promise(() => {}) });
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Start intelligent voice input').click();
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('你好');
    await button('Cancel microphone request').click();
    assert.equal(await input.inputValue(), '你好');
    await input.evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', keyCode: 229, bubbles: true, cancelable: true,
    })));
    assert.equal(await input.inputValue(), '你好');
    assert.equal(await button('Send message').isEnabled(), true);
    assert.ok(!calls.some(call => call.event === 'send_message'));
});

test('audit regression: retries reuse successful uploads in the same composer', async t => {
    const { page } = await fixture(t, { finished: true });
    const attempts = [];
    await page.route(backendOrigin + '/api/generate-upload-url', route => {
        const name = route.request().postDataJSON().fileName;
        attempts.push(name);
        if (attempts.length === 2) return route.fulfill({ status: 503, json: { error: 'Second upload failed.' } });
        return route.fulfill({ json: { signedURL: 'https://uploads.example.test/' + name, path: name } });
    });
    await page.route('https://uploads.example.test/*', route => route.fulfill({ status: 200 }));
    await page.goto(origin);
    await signIn(page);
    const send = page.getByRole('button', { name: 'Send message', exact: true });
    await page.locator('.home-composer input[type=file]').setInputFiles(['one.png', 'two.png'].map(name =>
        ({ name, mimeType: 'image/png', buffer: fs.readFileSync(path.join(root, 'assets/icon.png')) })));
    await send.click();
    await page.getByText('Second upload failed.', { exact: true }).first().waitFor();
    const transfer = page.waitForResponse(response => response.url().endsWith('/two.png') && response.request().method() === 'PUT');
    await send.click();
    await transfer;
    assert.deepEqual(attempts, ['one.png', 'two.png', 'two.png']);
});

test('audit regression: a deleted task keeps unsaved edits available until dismissed', async t => {
    const { page } = await fixture(t, { finished: true });
    const task = { id: randomUUID(), text: 'Weekly totals', status: 'pending' };
    let removed = false;
    await page.route(supabaseOrigin + '/rest/v1/tasks*', route => {
        if (route.request().method() === 'PATCH') removed = true;
        return route.fulfill({ json: removed ? [] : [task] });
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Tasks').click();
    await button('Open Weekly totals').click();
    await button('Edit').click();
    const description = page.getByPlaceholder('Additional context...');
    await description.fill('Recover this draft');
    await button('Save Changes').click();
    await page.getByText(/This task was deleted/).waitFor();
    assert.equal(await description.inputValue(), 'Recover this draft');
    assert.equal(await button('Save Changes').isDisabled(), true);
    await page.keyboard.press('Escape');
    await description.waitFor({ state: 'hidden' });
    await button('Refresh tasks').waitFor();
});

test('audit regression: a combined text payload exceeding the socket limit remains editable', async t => {
    const { page, calls } = await fixture(t, { finished: true });
    await page.goto(origin);
    await signIn(page);
    await page.locator('.home-composer input[type=file]').evaluate(input => {
        const data = new DataTransfer();
        for (const name of ['a.txt', 'b.txt', 'c.txt']) {
            data.items.add(new File(['x'.repeat(3600000)], name, { type: 'text/plain' }));
        }
        input.files = data.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByText(/This message is too large/).first().waitFor();
    await page.getByRole('button', { name: 'Remove c.txt' }).waitFor();
    assert.ok(!calls.some(call => call.event === 'send_message'));
});

test('audit regression: notification links restore a saved chat and footnotes stay in that reply', async t => {
    const { page } = await fixture(t, { finished: true });
    await page.route(backendOrigin + '/api/sessions/saved-chat/history', route => route.fulfill({ json: { runs: [
        { run_id: 'report', user_message: 'Show report', content: 'Result[^1]\n\n[^1]: More details' },
    ] } }));
    await page.goto(origin + '/?conversation=saved-chat');
    await signIn(page);
    const mark = page.locator('a[data-footnote-ref]').first();
    await mark.click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'user-content-fn-1');
    await page.locator('a[data-footnote-backref]').first().click();
    assert.equal(await mark.evaluate(node => node === document.activeElement), true);
    assert.equal(new URL(page.url()).searchParams.has('conversation'), false);
});

test('audit regression: the camera lane switches back to Main when the camera ends', {
    skip: Boolean(process.env.TEST_DESKTOP_FLOW_URL),
}, async t => {
    const { page } = await fixture(t, { finished: true });
    await page.goto(origin);
    const labels = await page.evaluate(async () => {
        const { newClip } = await import('/src/creation/editor/video-timeline.mjs');
        const { makeTrack } = await import('/src/creation/editor/video-tracks.mjs');
        const { trackLanes } = await import('/src/creation/editor/video-track-controls.mjs');
        const root = document.createElement('div');
        const camera = { name: 'Camera B', end: 4 };
        trackLanes(root, { clips: [newClip('main', 12)], tracks: [makeTrack('B', camera, 'camera', 0)],
            cuts: [{ source: 'B', time: 0 }] }, new Map([['B', camera]]));
        return Array.from(root.querySelectorAll('button'), button => [button.textContent, Math.round(parseFloat(button.style.left) * .12)]);
    });
    assert.deepEqual(labels, [['Camera B', 0], ['Main', 4]]);
});

test('audit regression: task creation retries cannot confirm different instructions', async t => {
    const { page } = await fixture(t, { finished: true });
    let original;
    await page.route(supabaseOrigin + '/rest/v1/tasks*', route => {
        if (route.request().method() !== 'POST') return route.fulfill({ json: original ? [original] : [] });
        if (original) return route.fulfill({ status: 409, json: { code: '23505', message: 'Duplicate' } });
        original = route.request().postDataJSON();
        return route.fulfill({ status: 503, json: { message: 'Response lost' } });
    });
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Tasks').click();
    await button('New task').click();
    await page.getByLabel('Task Name').fill('Friday report');
    const instructions = page.locator('.task-react-editor textarea').last();
    await instructions.fill('Original instructions');
    await button('Create Task').click();
    await page.locator('.task-react-form-error').waitFor();
    await instructions.fill('Corrected instructions');
    await button('Create Task').click();
    await page.getByText(/earlier task was created with different details/).waitFor();
    assert.equal(await instructions.inputValue(), 'Corrected instructions');
    await instructions.fill('Original instructions');
    await button('Create Task').click();
    await page.getByText('Task created.', { exact: true }).waitFor();
});

const pasteChat = (input, text) => input.evaluate((element, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
}, text);

test('private chat library, pasted context and agent citations', { timeout: 45000 }, async t => {
    const { page, calls, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference',
        onChat({ body, emit, receipt }) {
            receipt({});
            emit('response', { id: body.id, content: 'Read [the original chat](aios://chat/saved-chat).', streaming: true });
            emit('response', { id: body.id, done: true });
            return true;
        },
    });
    const saved = { session_id: 'saved-chat', session_title: 'Launch notes', link: 'aios://chat/saved-chat' };
    await page.route(backendOrigin + '/api/sessions/page?*', route => {
        const archived = new URL(route.request().url()).searchParams.get('view') === 'archived';
        return route.fulfill({ json: { sessions: archived === Boolean(saved.archived_at) ? [saved] : [], next_cursor: null } });
    });
    await page.route(backendOrigin + '/api/sessions/*/reference', route => {
        const req = route.request();
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
        assert.equal(req.headers().authorization, 'Bearer ' + token);
        const id = req.url().split('/').at(-2);
        if (req.method() === 'PATCH') {
            for (const [key, on] of Object.entries(req.postDataJSON())) saved[key + '_at'] = on ? 123 : null;
        }
        return route.fulfill({ json: { ...saved, session_id: id, link: 'aios://chat/' + id } });
    });
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async value => { window.copied = value; } },
    }));
    await page.goto(origin);
    await signIn(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('View chat history').click();
    const more = button('More options for Launch notes');
    await more.click();
    await button('Pin').click();
    await page.locator('[aria-label="Pinned"]').waitFor();
    await more.click();
    await capture(page, 'private-menu');
    await button('Copy deep link').click();
    await page.getByText('Link copied').waitFor();
    assert.equal(await page.evaluate(() => window.copied), saved.link);
    await page.locator('.chat-options:popover-open').getByRole('button', { name: 'Archive' }).click();
    await more.waitFor({ state: 'hidden' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button('Archive').press('Enter');
    await more.waitFor();
    await capture(page, 'private-archive');
    await more.click();
    await button('Unarchive').click();
    await page.locator('.chat-archive-panel .history-row').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    const input = page.locator('.home-composer textarea:visible').first();
    await pasteChat(input, 'Review aios://chat/saved-chat aios://chat/saved-chat');
    await button('Remove Launch notes link').click();
    await pasteChat(input, saved.link);
    await button('Remove Launch notes link').waitFor();
    await button('Send message').click();
    const citation = page.getByRole('link', { name: 'the original chat' });
    await citation.waitFor();
    const sent = calls.find(call => call.event === 'send_message').body;
    assert.deepEqual(sent.linked_session_ids, ['saved-chat']);
    assert.deepEqual(sent.context_session_ids, ['saved-chat']);
    assert.equal(sent.message, 'Review');
    await page.locator('.chat-heading .chat-more').click();
    await capture(page, 'private-live');
    await button('Unpin').click();
    await citation.click();
    await button('Rename').waitFor();
    await capture(page, 'private-reader');
    await button('Ask anything').click();
    await pasteChat(page.locator('.history-reply textarea'), saved.link);
    await button('Remove Launch notes link').click();
    assert.deepEqual(errors, []);
});

test('private chat library validates mobile links and preserves them through plan approval', async t => {
    const { page, calls, errors } = await fixture(t, { finished: true, width: 375, height: 740, hasTouch: true });
    const chat = { session_id: 'saved-chat', session_title: 'Launch notes', link: 'aios://chat/saved-chat' };
    await page.route(backendOrigin + '/api/sessions/*/reference', route => route.request().url().endsWith('/saved-chat/reference')
        ? route.fulfill({ json: chat }) : route.fulfill({ status: 404, json: { error: 'Conversation unavailable.' } }));
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    const composer = home.getByRole('form', { name: 'New conversation' });
    const input = home.getByRole('textbox', { name: 'Message' });
    await input.fill('Plan the next release');
    await pasteChat(input, 'aios://chat/bad/path');
    await home.getByText(/Invalid chat link/).waitFor();
    await pasteChat(input, 'aios://chat/missing');
    await home.getByText(/Could not attach/).waitFor();
    assert.equal(await input.inputValue(), 'Plan the next release');
    await pasteChat(input, chat.link);
    await home.getByRole('button', { name: 'Remove Launch notes link' }).waitFor();
    await capture(page, 'private-mobile');
    await clickComposerAction(composer, 'Plan Mode');
    await page.keyboard.press('Escape');
    await home.getByRole('button', { name: 'Send message', exact: true }).click();
    const submit = page.getByRole('button', { name: 'Submit plan' });
    await submit.waitFor();
    assert.deepEqual(calls.find(call => call.event === 'plan_request').body.selected_sessions,
        [{ session_id: 'saved-chat', title: 'Launch notes', linked: true }]);
    await submit.click();
    await page.getByText('Fixture answer.', { exact: true }).waitFor();
    assert.deepEqual(calls.find(call => call.event === 'send_message').body.linked_session_ids, ['saved-chat']);
    await page.locator('.conversation-topbar .chat-more').click();
    await page.getByText('Chat unavailable. Try again.').waitFor();
    await capture(page, 'private-mobile-chat');
    assert.deepEqual(errors, []);
});

test('notification pet queues chat updates, opens the finished chat and handles offline changes', async t => {
    const ready = Promise.withResolvers();
    const { page, errors } = await fixture(t, { finished: true, reducedMotion: 'no-preference', onChat({ body, emit, receipt }) {
        receipt({});
        ready.resolve(() => emit('response', { id: body.id, conversationId: body.conversationId, done: true, content: 'Trip details' }));
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Research trip');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    const finish = await ready.promise;
    await page.getByRole('button', { name: 'Start new conversation' }).click();
    await page.getByRole('form', { name: 'New conversation' }).waitFor();
    finish();
    const region = page.getByRole('region', { name: 'Aetheria notifications' });
    await region.getByText('Your response is ready.', { exact: true }).waitFor();
    await region.hover();
    await page.screenshot({ path: path.join(screenshots, 'notification-pet.png'), animations: 'allow' });
    await region.getByRole('button', { name: 'Hide notification' }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await region.getByRole('button', { name: 'Show notification, 2 messages' }).click();
    await region.getByRole('button', { name: /Next notification/ }).click();
    await region.getByText('Offline', { exact: true }).waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await region.getByRole('button', { name: 'Open chat' }).click();
    await page.getByText('Trip details', { exact: true }).first().waitFor();
    await region.getByRole('button', { name: 'Dismiss notification' }).click();
    await region.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
});

test('notification pet fits small screens and respects reduced motion', async t => {
    const { page, errors } = await fixture(t, { finished: true, width: 375, height: 740, hasTouch: true });
    await page.goto(origin);
    await signIn(page);
    await page.locator('.notification-pet').waitFor({ state: 'attached' });
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    const pet = page.locator('.notification-pet');
    await pet.waitFor();
    assert.equal(await pet.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
    const box = await page.locator('.unified-notification-container').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 375 && box.y + box.height < 740);
    await capture(page, 'notification-pet-phone');
    await pet.press('Escape');
    await pet.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
});

test('notification pet can be disabled and restored without browser permission', async t => {
    const { page, errors } = await fixture(t, { finished: true });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const account = page.getByRole('dialog', { name: 'Account', exact: true });
    await account.getByText('Settings', { exact: true }).click();
    await account.getByRole('button', { name: 'Notifications', exact: true }).click();
    const toggle = account.getByRole('switch', { name: /Notification pet/ });
    await toggle.uncheck();
    await page.locator('.notification-pet').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('aetheria-web-device-settings')).notificationPet), false);
    await toggle.check();
    await page.keyboard.press('Escape');
    await account.waitFor({ state: 'hidden' });
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.locator('.notification-pet').waitFor();
    assert.equal(await page.locator('.unified-notification').count(), 1);
    assert.deepEqual(errors, []);
});

test('notification pet leaves the chat composer usable and expires when idle', async t => {
    const { page, errors } = await fixture(t, { finished: true, onChat({ body, emit, receipt }) {
        receipt({});
        emit('response', { id: body.id, done: true, content: 'Ready' });
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Check progress');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    const region = page.getByRole('region', { name: 'Aetheria notifications' });
    await region.waitFor();
    assert.equal(await region.getByRole('button', { name: 'Open chat' }).count(), 0);
    const box = await region.boundingBox();
    const composer = await page.locator('.conversation-workspace:visible .home-composer').boundingBox();
    assert.ok(box.y + box.height < composer.y);
    await region.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
});

test('Devices waits for each cloud read and recovers after a failed memory refresh', async t => {
    const { page, errors } = await fixture(t, { finished: true });
    let unavailable = true;
    const heads = { chats: 1, files: 1, memory: 1, preferences: 1 };
    const row = { current: true, id: 'browser', name: 'Work browser', platform: 'Web', matched: true,
        versions: {}, checked: {}, failed: {} };
    await page.route('**/api/sessions?*', route => route.fulfill({ json: [] }));
    await page.route('**/api/memories?*', route => route.fulfill(unavailable
        ? { status: 503, json: { error: 'Temporarily unavailable' } }
        : { json: { memories: [{ memory_id: 'one', memory: 'Use short responses' }] } }));
    await page.route('**/rpc/account_device_sync*', route => {
        const { action, owner_id, payload } = route.request().postDataJSON();
        assert.equal(owner_id, user.id);
        const now = new Date().toISOString();
        if (action === 'checkpoint') {
            for (const [domain, version] of Object.entries(payload.versions)) {
                if (payload.failed.includes(domain)) row.failed[domain] = version;
                else {
                    row.versions[domain] = version;
                    row.checked[domain] = now;
                    delete row.failed[domain];
                }
            }
        }
        return route.fulfill({ json: { now, heads, revision: 'summary', snapshot: { name: 'Robin', total: 1, completed: 0 },
            devices: [{ ...row, synced: now, seen: now }] } });
    });
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const account = page.getByRole('dialog', { name: 'Account', exact: true });
    await account.getByRole('button', { name: 'Devices', exact: true }).click();
    await account.getByText(/This device.*Sync failed/).click();
    await account.getByText(/Memory.*Failed/).waitFor();
    await account.getByText(/File index.*In sync/).waitFor();
    unavailable = false;
    await account.getByRole('button', { name: 'Refresh', exact: true }).click();
    await account.getByText(/This device.*In sync/).waitFor();
    await account.getByText(/Memory.*In sync/).waitFor();
    assert.deepEqual(row.versions, heads);
    assert.deepEqual(errors, []);
});

test('Devices sends a task to the chosen desktop and binds approvals and downloads to that task', async t => {
    const { page, errors } = await fixture(t, { finished: true });
    const id = randomUUID(), turn = randomUUID(), requestId = randomUUID();
    const sent = [];
    const heads = { chats: 1, files: 1, memory: 1, preferences: 1 };
    const tasks = [];
    await page.route('**/api/sessions?*', route => route.fulfill({ json: [] }));
    await page.route('**/api/memories?*', route => route.fulfill({ json: { memories: [] } }));
    await page.route('**/rpc/account_device_sync*', route => {
        const now = new Date().toISOString();
        const shared = { synced: now, seen: now, matched: true, failed: {}, versions: heads,
            checked: Object.fromEntries(Object.keys(heads).map(key => [key, now])) };
        const desktop = { mode: 'ready', updated: now, runs: [], tasksEnabled: true };
        return route.fulfill({ json: { now, heads, revision: 'summary', snapshot: {}, devices: [
            { ...shared, current: true, id: 'web', name: 'Browser', platform: 'Desktop web' },
            { ...shared, id: 'other', name: 'Laptop', platform: 'Windows desktop app', desktop },
            { ...shared, id: 'linux', name: 'Studio', platform: 'Linux desktop app', desktop, tasks },
        ] } });
    });
    await page.route('**/rpc/desktop_control*', route => {
        const { payload } = route.request().postDataJSON();
        sent.push(payload);
        if (payload.op === 'task') tasks.push({ id, turn, source: 'web', receipt: 'done', created: new Date().toISOString() });
        return route.fulfill({ json: { command: { chat: id } } });
    });
    await page.route('**/api/conversations/' + id + '/view?messageId=' + turn, route => {
        const answered = sent.length === 2;
        return route.fulfill({ json: { conversationId: id, messageId: turn, prompt: 'Build report',
            status: answered ? 'completed' : 'waiting_for_input', content: answered ? 'Report ready' : '',
            requests: answered ? [] : [{ conversationId: id, id: turn, requestId, status: 'pending', questions: [
                { id: 'choice', approval: 'aetheria-coder', kind: 'choice', question: 'Create the report?',
                    options: [{ label: 'Allow once' }, { label: 'Deny' }] },
            ] }],
        } });
    });
    await page.route('**/api/sessions/' + id + '/content?*', route => route.fulfill({ json: { content: [
        { content_type: 'artifact', reference_id: 'output', message_id: turn, metadata: { filename: 'report.csv' } },
        { content_type: 'artifact', reference_id: 'other', message_id: 'other', metadata: { filename: 'other.csv' } },
    ] } }));
    await page.route('**/api/sandbox/artifacts/output', route => route.fulfill({ json: {
        artifact: { download_url: 'https://example.test/report.csv' },
    } }));
    await page.goto(origin);
    await signIn(page);
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const account = page.getByRole('dialog', { name: 'Account', exact: true });
    await account.getByRole('button', { name: 'Devices', exact: true }).click();
    const studio = account.locator('.tasks').filter({ hasText: 'Task on Studio' });
    await studio.getByLabel('Desktop task', { exact: true }).fill('Build report');
    await studio.getByRole('button', { name: 'Send task' }).click();
    await studio.getByLabel('Allow once').check();
    await studio.getByRole('button', { name: 'Send decision' }).click();
    await studio.getByText('Report ready').waitFor();
    assert.deepEqual(sent.map(item => item.target), ['linux','linux']);
    assert.equal(sent[1].requestId, requestId);
    assert.deepEqual(sent[1].answers.choice.selected, ['Allow once']);
    await studio.getByText('Get report.csv').click();
    assert.equal(await studio.getByText('Open report.csv').getAttribute('href'), 'https://example.test/report.csv');
    assert.equal(await studio.getByText('Get other.csv').count(), 0);
    assert.deepEqual(errors, []);
});

test('typing preconnects once without submitting or joining until Send', { timeout: 20000 }, async t => {
    let connections = 0;
    const ready = Promise.withResolvers();
    const sent = Promise.withResolvers();
    const { page, calls } = await fixture(t, { finished: true,
        onHandshake: () => { connections++; ready.resolve(); }, onChat: () => { sent.resolve(); return false; } });
    await page.goto(origin);
    await signIn(page);
    const home = page.getByRole('main', { name: 'Aetheria home' });
    await home.getByRole('textbox', { name: 'Message' }).fill('Preconnected turn');
    await ready.promise;
    assert.equal(connections, 1);
    assert.equal(calls.filter(call => call.event === 'send_message' || call.event === 'join_conversation').length, 0);
    await home.getByRole('button', { name: 'Send message' }).click();
    await page.getByRole('main', { name: 'Aetheria conversation' }).waitFor();
    await sent.promise;
    assert.equal(calls.filter(call => call.event === 'send_message').length, 1);
    assert.equal(connections, 1);
});

test('uploads run two at a time, retain file order and reuse completed transfers', async t => {
    const { page } = await fixture(t, { finished: true });
    await page.goto(origin);
    const results = await page.evaluate(async () => {
        const { prepareMessageFiles } = await import('/src/workspace/transport.ts');
        const files = ['a.png', 'b.png', 'c.png'].map(name => new File(['image'], name, { type: 'image/png' }));
        const uploads = new WeakMap();
        const signal = new AbortController().signal;
        const original = window.fetch;
        let active = 0, peak = 0, count = 0;
        try {
            window.fetch = async url => {
                count++;
                peak = Math.max(peak, ++active);
                await new Promise(resolve => setTimeout(resolve, url.pathname.endsWith('a.png') ? 60 : 5));
                active--;
                return new Response(null, { status: 200 });
            };
            const sign = async (_, { body }) => ({ signedURL: 'https://example.test/' + body.fileName, path: body.fileName });
            await prepareMessageFiles(files, sign, signal, false, uploads);
            const { attachments } = await prepareMessageFiles(files, sign, signal, false, uploads);
            return { count, peak, names: attachments.map(file => file.name) };
        } finally {
            window.fetch = original;
        }
    });
    assert.deepEqual(results, { count: 3, peak: 2, names: ['a.png', 'b.png', 'c.png'] });
});

test('quota rejection offers account usage, preserves the draft and sends no second turn', async t => {
    const { page, calls, errors } = await fixture(t, { finished: true, onChat({ receipt }) {
        receipt({ accepted: false, code: 'subscription_limit_exceeded', message: 'Usage limit reached',
            limit_info: { is_limit_reached: true } });
        return true;
    } });
    await page.goto(origin);
    await signIn(page);
    const input = page.getByRole('textbox', { name: 'Message', exact: true });
    await input.fill('Keep this prompt');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    const review = page.getByRole('button', { name: 'Review account usage' });
    await review.waitFor();
    assert.equal(await input.inputValue(), 'Keep this prompt');
    assert.equal(calls.filter(item => item.event === 'send_message').length, 1);
    await review.click();
    await page.getByRole('button', { name: 'Close Account' }).waitFor();
    assert.deepEqual(errors, []);
});
