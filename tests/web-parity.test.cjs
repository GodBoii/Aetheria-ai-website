const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = process.env.TEST_BASE_URL || 'http://127.0.0.1:3011';
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/browser-services.js'), 'utf8');
let browser;
let server;
const screenshots = path.join(os.tmpdir(), 'aetheria-web-parity');

async function assertInsideViewport(page, selector) {
    const bounds = await page.locator(selector).boundingBox();
    const viewport = page.viewportSize();
    assert.ok(bounds && bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= viewport.width + 1 && bounds.y + bounds.height <= viewport.height + 1, `${selector}: ${JSON.stringify(bounds)}`);
}

before(async () => {
    fs.mkdirSync(screenshots, { recursive: true });
    if (!process.env.TEST_BASE_URL) {
        server = spawn(process.execPath, [require.resolve('http-server/bin/http-server'), '.', '-p', '3011', '-c-1', '-a', '127.0.0.1'], { windowsHide: true, stdio: 'ignore' });
        for (let attempt = 0; attempt < 40; attempt += 1) {
            try { if ((await fetch(origin)).ok) break; } catch {}
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
    browser = await chromium.launch({ channel: process.env.TEST_BROWSER_CHANNEL || 'msedge', headless: true });
});
after(async () => { await browser?.close(); server?.kill(); });

async function openApp(viewport, { signedOut = false, realAuthSdk = false } = {}) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    const requests = [];
    let files = [{ id: 'file-1', file_name: 'project-notes.txt', mime_type: 'text/plain', size_bytes: 20 }];
    page.on('pageerror', error => {
        // Playwright's service-worker blocker reads this property in opaque preview frames.
        if (error.message === "Failed to read the 'serviceWorker' property from 'Navigator': Service worker is disabled because the context is sandboxed and lacks the 'allow-same-origin' flag.") return;
        errors.push(error.message);
    });
    await page.addInitScript(({ signedOut }) => { window.__signedOut = signedOut; }, { signedOut });
    if (!realAuthSdk) await page.route('**/assets/vendor/supabase.js', route => route.fulfill({ contentType: 'application/javascript', body: fixture }));
    await page.route('**/assets/vendor/socket.io.min.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.route('https://checkout.razorpay.com/**', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.route('**/sw.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.route('https://api.aetheriaai.website/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        requests.push({ path: url.pathname, method: request.method(), authorization: request.headers().authorization, body: request.postData() });
        let body = { ok: true };
        if (url.pathname === '/api/subscription/status') body = { ok: true, summary: { plan_name: 'Core', status_label: 'Free', limit_label: '50000 tokens/day', usage: {}, lifetime_usage: {}, remaining_tokens: 50000, is_enforceable: true } };
        if (url.pathname === '/api/sessions') body = [{ session_id: 'saved-chat', session_title: 'Saved conversation', created_at: 1780000000, agent_id: 'aetheria-ai', session_type: 'agent' }];
        if (url.pathname.endsWith('/history')) body = { runs: [{ run_id: 'run-1', input: { input_content: 'Saved question' }, content: 'Saved answer' }], session_data: {}, input_requests: [] };
        if (url.pathname.endsWith('/content')) body = url.pathname.includes('/user-files/') ? { ok: true, file: { content: '<script>bad()</script> project notes' } } : { content: [] };
        if (url.pathname === '/api/integrations') body = { integrations: ['google'] };
        if (url.pathname === '/api/composio/status') body = { connected: true };
        if (url.pathname === '/api/memories') body = { memories: [] };
        if (url.pathname === '/api/usage/daily') body = { ok: true, rows: [{ day_key: new Date().toISOString().slice(0, 10), input_tokens: 100, output_tokens: 50, total_tokens: 150 }] };
        if (url.pathname === '/api/user-files') body = { ok: true, files, storage: { used_bytes: 20, quota_bytes: 524288000 } };
        if (url.pathname === '/api/user-files/upload') { files.push({ id: 'file-2', file_name: 'upload-test.txt', mime_type: 'text/plain', size_bytes: 4 }); body = { ok: true, file: files.at(-1) }; }
        if (url.pathname === '/api/user-files/file-2' && request.method() === 'DELETE') files = files.filter(file => file.id !== 'file-2');
        if (url.pathname.endsWith('/download')) return route.fulfill({ contentType: 'text/plain', body: 'file data' });
        if (url.pathname === '/api/deploy/projects') body = { projects: [] };
        if (url.pathname === '/api/project/workspace/tree') body = { ok: true, files: [{ path: '/home/sandboxuser/workspace/index.html', name: 'index.html', size: 100, type: 'file' }] };
        if (url.pathname === '/api/project/workspace/file-content') body = { ok: true, content: '<h1 id="title">Project preview</h1><script>parent.__unsafe=true</script>', is_binary: false };
        if (url.pathname === '/api/project/workspace/deployment-status') body = { ok: true, modified: true, summary: { new_files: ['index.html'], changed_files: [], deleted_files: [] } };
        if (url.pathname === '/api/project/workspace/redeploy') body = { ok: true };
        if (url.pathname === '/api/mic/transcribe') body = { ok: true, text: 'Voice test transcript' };
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
    });
    await page.goto(origin);
    if (!signedOut) {
        try { await page.waitForFunction(() => window.projectWorkspace && window.chat && window.contextHandler); }
        catch (error) { throw new Error(`App did not initialize. ${errors.join('; ')}. ${await page.locator('.workspace-startup').textContent().catch(() => '')}. ${error.message}`); }
    }
    return { context, page, errors, requests };
}

for (const viewport of [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
    test(`app renders and composer works at ${viewport.width}px`, async () => {
        const { context, page, errors } = await openApp(viewport);
        try {
            await page.locator('#attach-file-btn').focus();
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('End');
            assert.equal(await page.locator('#ultra-think-btn').evaluate(element => element === document.activeElement), true);
            await page.keyboard.press('Escape');
            assert.equal(await page.locator('#attach-file-btn').getAttribute('aria-expanded'), 'false');
            await page.screenshot({ path: path.join(screenshots, `home-${viewport.width}.png`) });
            await assertInsideViewport(page, '#floating-input-container');
            const composer = await page.locator('#floating-input-container').boundingBox();
            const navigation = await page.locator('.workspace-nav').boundingBox();
            assert.ok(viewport.height - composer.y - composer.height <= 32, 'Welcome composer is docked at the bottom');
            assert.ok(Math.abs(composer.x + composer.width / 2 - (viewport.width + (navigation?.width ?? 0)) / 2) <= 2, 'Composer is centered in the workspace');
            for (const pill of await page.locator('.home-pill').all()) {
                const bounds = await pill.boundingBox();
                assert.ok(bounds.y + bounds.height < composer.y, 'Home shortcuts overlap composer');
            }
            await page.locator('#floating-input').fill('Explain the project');
            await page.locator('#attach-file-btn').click();
            await page.locator('#ultra-think-btn').click();
            assert.equal(await page.locator('#ultra-think-btn').getAttribute('aria-pressed'), 'true');
            await page.locator('#send-message').click();
            await page.waitForFunction(() => window.__testSocket.emitted.some(event => event.name === 'send_message'));
            const sent = await page.evaluate(() => JSON.parse(window.__testSocket.emitted.find(event => event.name === 'send_message').payload));
            assert.equal(sent.deviceType, 'web');
            assert.equal(sent.thinking_mode, 'ultra');
            assert.equal(sent.accessToken, 'fixture-token');
            assert.equal(sent.supports_user_questions, true);
            await page.locator('#floating-input-container.chat-mode').waitFor();
            const docked = await page.locator('#floating-input-container').boundingBox();
            assert.ok(viewport.height - docked.y - docked.height <= 32, 'Active composer is docked at the bottom');
            const buttonColors = await page.locator('#send-message').evaluate(element => ({ background: getComputedStyle(element).backgroundColor, color: getComputedStyle(element).color, classes: element.className }));
            assert.notEqual(buttonColors.background, buttonColors.color, JSON.stringify(buttonColors));
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
            assert.equal(overflow, false);
            await page.screenshot({ path: path.join(screenshots, `chat-${viewport.width}.png`) });
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    });
}

test('workspace navigation reuses chat history, tasks, and the conversation composer', async () => {
    const { context, page, errors } = await openApp({ width: 1280, height: 800 });
    try {
        const navigation = page.getByRole('navigation', { name: 'Workspace navigation' });
        const chatButton = navigation.getByRole('button', { name: 'Chats', exact: true });
        await page.locator('#floating-input').fill('Keep this draft');
        await chatButton.click();
        const history = page.getByRole('dialog', { name: 'Chats', exact: true });
        await history.getByText('Saved conversation', { exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await history.waitFor({ state: 'hidden' });
        assert.equal(await chatButton.evaluate(node => node === document.activeElement), true);
        assert.equal(await page.locator('#floating-input').inputValue(), 'Keep this draft');
        await navigation.getByRole('button', { name: 'Tasks', exact: true }).click();
        await page.locator('#to-do-list-container').waitFor();
        await page.keyboard.press('Escape');
        await page.locator('#to-do-list-container').waitFor({ state: 'hidden' });
        await navigation.getByRole('button', { name: 'New chat' }).click();
        assert.equal(await page.locator('#floating-input').inputValue(), '');
        assert.equal(await page.locator('#floating-input').evaluate(node => node === document.activeElement), true);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('short screens retain labelled shortcuts and keyboard-operable prompt starters', async () => {
    const { context, page, errors } = await openApp({ width: 360, height: 640 });
    try {
        await page.getByRole('button', { name: 'Build website', exact: true }).focus();
        await page.keyboard.press('Enter');
        await page.locator('.prompt-starter-card').first().focus();
        await page.keyboard.press('Enter');
        assert.match(await page.locator('#floating-input').inputValue(), /SaaS landing page/);
        assert.equal(await page.locator('#floating-input').evaluate(node => node === document.activeElement), true);
        await page.getByRole('button', { name: 'Create slides', exact: true }).click();
        await page.locator('.template-select-btn').first().focus();
        await page.keyboard.press('Enter');
        assert.equal(await page.locator('.template-select-btn').first().getAttribute('aria-pressed'), 'true');
        await page.locator('.template-preview-btn').first().click();
        await assertInsideViewport(page, '.web-template-dialog');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.template-preview-btn').first().evaluate(node => node === document.activeElement), true);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('[data-pill-key="templates"]').evaluate(node => node === document.activeElement), true);
        await page.setViewportSize({ width: 844, height: 390 });
        await assertInsideViewport(page, '#floating-input-container');
        await page.screenshot({ path: path.join(screenshots, 'home-landscape.png') });
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('composer and project menus support both arrow directions and close with Escape', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 });
    try {
        await page.locator('#attach-file-btn').focus();
        await page.keyboard.press('ArrowUp');
        assert.equal(await page.locator('#ultra-think-btn').evaluate(node => node === document.activeElement), true);
        await assertInsideViewport(page, '#input-action-menu');
        await page.keyboard.press('Tab');
        assert.equal(await page.locator('#attach-file-btn').getAttribute('aria-expanded'), 'false');
        await page.locator('#attach-file-btn').click();
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#attach-file-btn').getAttribute('aria-expanded'), 'false');
        await page.locator('#attach-file-btn').click();
        await page.getByRole('menuitem', { name: 'Chats', exact: true }).click();
        await page.locator('.close-context-btn').waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#attach-file-btn').evaluate(node => node === document.activeElement), true);
        await page.evaluate(() => window.projectWorkspace.activate(null, { source: 'menu' }));
        await page.locator('#project-workspace-actions-btn').focus();
        await page.keyboard.press('ArrowDown');
        await assertInsideViewport(page, '#project-workspace-quick-menu');
        await page.getByRole('menuitem', { name: 'Files', exact: true }).click();
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#project-workspace-actions-btn').evaluate(node => node === document.activeElement), true);
        await page.evaluate(() => window.projectWorkspace.deactivate());
        await page.locator('#new-chat-btn').click();
        await page.getByRole('menuitem', { name: 'New task', exact: true }).click();
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#new-chat-btn').evaluate(node => node === document.activeElement), true);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

for (const width of [360, 768, 1440]) {
    test(`tools dialog stays centered, scrolls and returns keyboard focus at ${width}px`, async () => {
        const { context, page, errors } = await openApp({ width, height: 640 });
        try {
            await page.locator('#attach-file-btn').click();
            await page.getByRole('menuitem', { name: 'Memory and tools' }).click();
            await assertInsideViewport(page, '.web-tool-dialog');
            const bounds = await page.locator('.web-tool-dialog').boundingBox();
            assert.ok(Math.abs(bounds.x + bounds.width / 2 - width / 2) < 2);
            await page.getByRole('button', { name: 'Done', exact: true }).scrollIntoViewIfNeeded();
            await page.screenshot({ path: path.join(screenshots, `tools-${width}.png`) });
            await page.keyboard.press('Escape');
            assert.equal(await page.locator('.web-tool-dialog').count(), 0);
            assert.equal(await page.locator('#attach-file-btn').evaluate(node => node === document.activeElement), true);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    });
}

test('settings switch one panel at a time and keep nested plan keyboard focus', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.locator('#sidebar-profile-btn').click();
        await assertInsideViewport(page, '#profile-dropdown');
        await page.locator('.account-settings-disclosure summary').click();
        for (const section of ['integrations', 'deployments', 'files', 'usage', 'profile', 'theme', 'about', 'know-me', 'memory', 'support']) {
            await page.locator(`.settings-menu-item[data-section="${section}"]`).click();
            assert.equal(await page.locator('#profile-dropdown .settings-full-panel:not(.hidden)').count(), 1);
            assert.equal(await page.locator(`.settings-menu-item[data-section="${section}"]`).getAttribute('aria-current'), 'page');
        }
        await page.locator('.settings-account-nav').click();
        assert.equal(await page.locator('#profile-dropdown .settings-full-panel:not(.hidden)').count(), 0);
        await page.locator('#account-manage-plans-btn').click();
        assert.equal(await page.locator('#subscription-modal-close').evaluate(node => node === document.activeElement), true);
        await page.keyboard.press('Tab');
        assert.equal(await page.locator('#subscription-modal').evaluate(node => node.contains(document.activeElement)), true);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#account-manage-plans-btn').evaluate(node => node === document.activeElement), true);
        await page.screenshot({ path: path.join(screenshots, 'settings-improved-desktop.png') });
        await page.locator('.settings-menu-item[data-section="support"]').click();
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#profile-dropdown').getAttribute('class').then(value => value.includes('hidden')), true);
        assert.equal(await page.locator('#sidebar-profile-btn').evaluate(node => node === document.activeElement), true);
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(await page.locator('.settings-full-panel:not(.hidden)').count(), 0, 'Closed desktop panels must stay closed after resizing');
        await page.locator('#profile-menu-btn').click();
        await page.locator('.account-settings-disclosure summary').evaluate(summary => { if (!summary.parentElement.open) summary.click(); });
        await page.locator('.settings-menu-item[data-section="theme"]').click();
        await page.locator('.theme-option[data-theme="light"]').click();
        assert.equal(await page.locator('.theme-option[data-theme="light"]').getAttribute('aria-pressed'), 'true');
        await page.keyboard.press('Escape');
        await page.screenshot({ path: path.join(screenshots, 'settings-improved-mobile.png') });
        await page.getByRole('button', { name: 'Close settings', exact: true }).click();
        await page.locator('#attach-file-btn').click();
        await page.getByRole('menuitem', { name: 'Memory and tools' }).click();
        await page.screenshot({ path: path.join(screenshots, 'tools-light-mobile.png') });
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('vault uploads, filters, previews safely and deletes through the backend', async () => {
    const { context, page, errors, requests } = await openApp({ width: 390, height: 844 });
    try {
        await page.evaluate(() => window.aios.openPanel('files'));
        await page.locator('.web-vault-card').waitFor();
        await page.locator('#files-search-input').fill('missing');
        assert.equal(await page.locator('.web-vault-card').count(), 0);
        await page.locator('#files-search-input').fill('');
        await page.getByRole('button', { name: 'Preview project-notes.txt', exact: true }).click();
        await page.locator('#files-inline-preview pre').waitFor();
        assert.match(await page.locator('#files-inline-preview pre').textContent(), /<script>/);
        assert.equal(await page.locator('#files-inline-preview script').count(), 0);
        await page.locator('#settings-files-input').setInputFiles({ name: 'upload-test.txt', mimeType: 'text/plain', buffer: Buffer.from('test') });
        await page.getByRole('button', { name: 'Delete upload-test.txt', exact: true }).waitFor();
        page.once('dialog', dialog => dialog.accept());
        await page.getByRole('button', { name: 'Delete upload-test.txt', exact: true }).click();
        await page.waitForFunction(() => document.querySelectorAll('.web-vault-card').length === 1);
        assert.ok(requests.some(request => request.path === '/api/user-files/upload' && request.method === 'POST' && request.body.includes('upload-test.txt')));
        assert.ok(requests.filter(request => request.path.startsWith('/api/user-files')).every(request => request.authorization === 'Bearer fixture-token'));
        await page.screenshot({ path: path.join(screenshots, 'vault-mobile.png') });
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('agent questions submit authenticated answers and resume', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.evaluate(() => window.__testSocket.serverEmit('user_question', { requestId: 'question-1', id: 'message-1', conversationId: window.chat.getCurrentConversationId(), status: 'pending', expiresAt: Date.now() / 1000 + 600, questions: [{ id: 'choice', question: 'Choose a format', kind: 'choice', options: [{ label: 'Report', description: 'Write a report' }] }] }));
        await page.getByLabel('Report', { exact: false }).check();
        await page.getByRole('button', { name: 'Submit answers' }).click();
        await page.waitForFunction(() => window.__testSocket.emitted.some(event => event.name === 'submit_user_answers'));
        const sent = await page.evaluate(() => window.__testSocket.emitted.find(event => event.name === 'submit_user_answers').payload);
        assert.equal(sent.accessToken, 'fixture-token');
        assert.deepEqual(sent.answers.choice.selected, ['Report']);
        await page.evaluate(() => window.__testSocket.serverEmit('user_question_ack', { requestId: 'question-1', conversationId: window.chat.getCurrentConversationId(), id: 'message-1', status: 'resuming', success: true }));
        await page.getByText('Answers submitted. Continuing', { exact: false }).waitFor();
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('usage history renders real rows with continuous UTC days', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.evaluate(() => window.aios.openPanel('usage'));
        await page.waitForFunction(() => document.querySelectorAll('.web-usage-bar').length === 7);
        assert.match(await page.locator('.web-usage-summary').textContent(), /150 tokens/);
        await page.getByLabel('Usage history period').selectOption('30');
        await page.waitForFunction(() => document.querySelectorAll('.web-usage-bar').length === 30);
        const result = await page.evaluate(async () => {
            const { dailyUsageSeries } = await import('/js/usage-history.js');
            return dailyUsageSeries([{ day_key: '2026-10-07', input_tokens: 2, output_tokens: 3 }, { day_key: '2026-10-07', total_tokens: 7 }], 2, new Date('2026-10-07T12:00:00Z'));
        });
        assert.equal(result[0].total, 0);
        assert.equal(result[1].total, 12);
        await page.screenshot({ path: path.join(screenshots, 'usage-desktop.png') });
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('signed-out users see the authentication screen', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 }, { signedOut: true });
    try {
        await page.locator('#auth-gate-root').waitFor();
        await page.screenshot({ path: path.join(screenshots, 'login-mobile.png') });
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('plan mode supports review, editing and approved execution', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 });
    try {
        await page.locator('#floating-input').fill('Build a portfolio');
        await page.locator('#plan-mode-btn').click();
        await page.locator('#send-message').click();
        await page.waitForFunction(() => window.__testSocket.emitted.some(event => event.name === 'plan_request'));
        const request = await page.evaluate(() => JSON.parse(window.__testSocket.emitted.find(event => event.name === 'plan_request').payload));
        assert.equal(request.deviceType, 'web');
        assert.equal(request.supports_user_questions, true);
        await page.evaluate(request => window.__testSocket.serverEmit('plan_response', { requestId: request.requestId, messageId: request.messageId, success: true, done: true, plan: '## Plan\nBuild the homepage.' }), request);
        await page.locator('.plan-output-edit').click();
        await page.locator('.plan-output-editor').fill('Build an accessible portfolio with a contact form.');
        await page.screenshot({ path: path.join(screenshots, 'plan-mobile.png') });
        await page.locator('.plan-output-submit').click();
        await page.waitForFunction(() => window.__testSocket.emitted.some(event => event.name === 'send_message'));
        const approved = await page.evaluate(() => JSON.parse(window.__testSocket.emitted.find(event => event.name === 'send_message').payload));
        assert.match(approved.message, /accessible portfolio with a contact form/);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('tool choices reach the agent and Ultra Think rejects video attachments', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.locator('#attach-file-btn').click();
        await page.getByRole('menuitem', { name: 'Memory and tools' }).click();
        await page.getByLabel('Web search', { exact: true }).uncheck();
        await page.getByRole('button', { name: 'Done', exact: true }).click();
        const result = await page.evaluate(async () => {
            window.chat.toggleUltraThinkMode(true);
            return window.fileAttachmentHandler.validateAttachment({ name: 'movie.mp4', type: 'video/mp4' });
        });
        assert.equal(result.valid, false);
        await page.locator('#floating-input').fill('Explain this feature');
        await page.locator('#send-message').click();
        await page.waitForFunction(() => window.__testSocket.emitted.some(event => event.name === 'send_message'));
        const sent = await page.evaluate(() => JSON.parse(window.__testSocket.emitted.find(event => event.name === 'send_message').payload));
        assert.equal(sent.config.internet_search, false);
        assert.equal(sent.config.enable_composio_whatsapp, true);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('current social integrations refresh their connected state', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.evaluate(() => window.aios.openPanel('integrations'));
        await page.waitForFunction(() => document.querySelector('#connect-youtube-btn')?.dataset.action === 'disconnect');
        for (const provider of ['facebook', 'instagram', 'youtube', 'whatsapp']) {
            assert.match(await page.locator(`#connect-${provider}-btn`).textContent(), /Disconnect/);
        }
        assert.equal(await page.locator('#connect-googlesheets-btn').count(), 0);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('saved sessions rename and resume through the shared backend', async () => {
    const { context, page, errors, requests } = await openApp({ width: 1440, height: 900 });
    try {
        await page.getByRole('button', { name: 'Past chats', exact: true }).click();
        await page.getByRole('button', { name: 'View all chats' }).click();
        const history = page.getByRole('dialog', { name: 'Chats', exact: true });
        await history.getByRole('button', { name: 'Open Saved conversation' }).waitFor();
        await page.screenshot({ path: path.join(screenshots, 'chat-history-desktop.png') });
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Chat history', exact: true }).click();
        const panel = await history.locator('.context-window-panel').boundingBox();
        assert.equal(panel.x + panel.width, 1440);
        await history.getByRole('button', { name: 'Open Saved conversation' }).press('Enter');
        await page.getByText('Saved answer', { exact: true }).waitFor();
        page.once('dialog', dialog => dialog.accept('Renamed conversation'));
        await page.getByRole('button', { name: 'Rename', exact: true }).click();
        await page.getByText('Renamed conversation', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Continue chat', exact: true }).click();
        await page.waitForFunction(() => window.chat.getCurrentConversationId() === 'saved-chat');
        await page.locator('#past-chat-messages').waitFor({ state: 'hidden' });
        await page.locator('#chat-messages').getByText('Saved answer', { exact: true }).waitFor();
        assert.ok(requests.some(request => request.path === '/api/sessions/saved-chat/title' && request.method === 'PUT'));
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('phone chat history preserves the draft and ignores a response after leaving the reader', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 });
    try {
        let finishHistory;
        const historyGate = new Promise(resolve => { finishHistory = resolve; });
        await page.route('**/api/sessions/saved-chat/history', async route => {
            await historyGate;
            await route.fulfill({ json: { runs: [{ input: { input_content: 'Saved question' }, content: 'Saved answer' }] } });
        }, { times: 1 });
        await page.locator('#floating-input').fill('Unsent draft');
        await page.getByRole('button', { name: 'Past chats', exact: true }).click();
        const recent = page.locator('.session-pill-item').filter({ hasText: 'Saved conversation' });
        await recent.waitFor();
        await page.screenshot({ path: path.join(screenshots, 'chat-history-mobile.png') });
        await page.getByRole('button', { name: 'View all chats' }).click();
        const sheet = page.getByRole('dialog', { name: 'Chats', exact: true });
        await sheet.getByRole('button', { name: 'Open Saved conversation' }).waitFor();
        const sheetBounds = await sheet.locator('.context-window-panel').boundingBox();
        assert.ok(Math.abs(sheetBounds.y + sheetBounds.height - 844) <= 2, 'Phone history sheet reaches the bottom edge');
        await page.screenshot({ path: path.join(screenshots, 'chat-history-sheet-mobile.png') });
        await page.keyboard.press('Escape');
        await recent.click();
        await page.getByRole('status').filter({ hasText: 'Loading conversation' }).waitFor();
        await page.getByRole('button', { name: 'Back to chat' }).click();
        const response = page.waitForResponse('**/api/sessions/saved-chat/history');
        finishHistory();
        await response;
        await page.locator('#past-chat-messages').waitFor({ state: 'hidden' });
        assert.equal(await page.locator('#floating-input').inputValue(), 'Unsent draft');
        await recent.click();
        await page.getByText('Saved answer', { exact: true }).waitFor();
        await page.screenshot({ path: path.join(screenshots, 'chat-reader-mobile.png') });
        await page.keyboard.press('Escape');
        await recent.waitFor();
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('HTML design preview is sandboxed and sends selected changes to the cloud coder', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.evaluate(async () => { window.projectWorkspace.activate(); await window.projectWorkspace.openFilesSheet(); });
        await page.getByText('index.html', { exact: true }).first().click();
        await page.getByRole('button', { name: 'Preview and edit design' }).click();
        const dialog = page.locator('.web-design-dialog');
        await dialog.frameLocator('iframe').getByRole('heading', { name: 'Project preview' }).click();
        await dialog.getByRole('status').filter({ hasText: 'Selected #title' }).waitFor();
        assert.equal(await page.evaluate(() => window.__unsafe), undefined);
        await dialog.getByLabel('Preview width').selectOption('390px');
        await dialog.getByLabel('Describe your changes').fill('Make this title green.');
        await page.screenshot({ path: path.join(screenshots, 'design-desktop.png') });
        await dialog.getByRole('button', { name: 'Ask coder to edit' }).click();
        await page.waitForFunction(() => window.__testSocket.emitted.some(event => event.name === 'send_message'));
        const sent = await page.evaluate(() => JSON.parse(window.__testSocket.emitted.find(event => event.name === 'send_message').payload));
        assert.equal(sent.agent_mode, 'coder');
        assert.match(sent.message, /Selected element: #title/);
        assert.match(sent.message, /Make this title green/);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('cloud voice sends the backend audio contract and handles its transcript', async () => {
    const { context, page, errors, requests } = await openApp({ width: 390, height: 844 });
    try {
        const transcript = await page.evaluate(() => window.voiceInputHandler.transcribeWithCloudMic('fixture-audio'));
        assert.equal(transcript, 'Voice test transcript');
        const request = requests.find(request => request.path === '/api/mic/transcribe');
        assert.deepEqual(JSON.parse(request.body), { audio: 'fixture-audio', format: 'wav', language: 'en' });
        assert.equal(request.authorization, 'Bearer fixture-token');
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('presentation metadata remains text and the desktop template reaches requests', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        const count = await page.evaluate(async () => {
            const templates = await import('/js/presentation-templates.js');
            templates.setSelectedPresentationTemplate('venture_blueprint');
            return Object.keys(templates.PRESENTATION_TEMPLATES).length;
        });
        assert.equal(count, 9);
        await page.locator('#floating-input').fill('Create a presentation about the project');
        await page.locator('#send-message').click();
        await page.waitForFunction(() => window.__testSocket.emitted.some(event => event.name === 'send_message'));
        const sent = await page.evaluate(() => JSON.parse(window.__testSocket.emitted.find(event => event.name === 'send_message').payload));
        assert.match(sent.message, /template="venture_blueprint"/);
        await page.evaluate(sent => window.__testSocket.serverEmit('presentation_generated', { id: sent.id, metadata: {
            artifact_id: 'artifact-1', title: '<img src=x onerror="window.__unsafe=true">', summary: 'Presentation',
            template: 'venture_blueprint', inline: { slides: [{ type: 'title', title: '<script>bad()</script>' }] },
        } }), sent);
        await page.locator('.presentation-preview-block').waitFor();
        assert.equal(await page.locator('.presentation-preview-block img, .presentation-preview-block script').count(), 0);
        assert.equal(await page.evaluate(() => window.__unsafe), undefined);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('vault and usage failures are visible and recover through refresh', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 });
    try {
        await page.route('**/api/user-files?*', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"File storage unavailable"}' }));
        await page.evaluate(() => window.aios.openPanel('files'));
        await page.getByText('File storage unavailable', { exact: true }).waitFor();
        await page.unroute('**/api/user-files?*');
        await page.locator('#refresh-files-btn').click();
        await page.locator('.web-vault-card').waitFor();
        await page.route('**/api/usage/daily?*', route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"Usage service unavailable"}' }));
        await page.evaluate(() => window.aios.openPanel('usage'));
        await page.getByText('Usage service unavailable', { exact: true }).waitFor();
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('laptop account controls keep their handlers and panels survive a phone resize', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.locator('#sidebar-profile-btn').click();
        assert.equal(await page.locator('#account-manage-plans-btn').count(), 1);
        await page.locator('#account-manage-plans-btn').click();
        await page.locator('#subscription-modal').waitFor();
        await page.evaluate(() => { window.aios.closeSubscriptionModal(); window.aios.openPanel('usage'); });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForFunction(() => document.querySelector('#settings-view .account-section'));
        await page.locator('#usage-panel').waitFor();
        assert.equal(await page.locator('#settings-view .account-section').count(), 1);
        await page.screenshot({ path: path.join(screenshots, 'usage-resized-mobile.png') });
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('light theme preserves usable composer and file controls on phones', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 });
    try {
        await page.evaluate(() => window.aios.setTheme('light'));
        await page.locator('#floating-input').fill('Light theme test');
        const colors = await page.locator('#floating-input').evaluate(element => ({ color: getComputedStyle(element).color, background: getComputedStyle(document.body).backgroundColor }));
        assert.notEqual(colors.color, colors.background);
        await page.screenshot({ path: path.join(screenshots, 'home-light-mobile.png') });
        await page.evaluate(() => window.aios.openPanel('files'));
        await page.locator('.web-vault-card').waitFor();
        await page.screenshot({ path: path.join(screenshots, 'vault-light-mobile.png') });
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('scheduled tasks retain tools, custom repeat and timezone metadata', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 });
    try {
        await page.waitForFunction(() => window.todo?.elements?.container);
        await page.evaluate(() => { window.todo.toggleWindow(true); window.todo.openNewTaskModal(); });
        await page.locator('#task-name').fill('Research weekly updates');
        await page.locator('#task-description').fill('Prepare a concise report.');
        await page.locator('#task-schedule-date').fill('2026-12-01');
        await page.locator('#task-schedule-time').fill('09:30');
        await page.locator('#task-repeat').selectOption('custom');
        await page.locator('#task-custom-interval-value').fill('2');
        await page.locator('#task-custom-interval-unit').selectOption('days');
        await page.locator('#tool-chips .tool-chip').filter({ hasText: 'Web Search' }).click();
        await page.locator('#task-priority').selectOption('high');
        await page.locator('#task-tags').fill('research, weekly');
        await page.locator('#save-task-btn').click();
        await page.waitForFunction(() => window.__testMutations.some(item => item.table === 'tasks'));
        const task = await page.evaluate(() => window.__testMutations.find(item => item.table === 'tasks').rows[0]);
        assert.equal(task.text, 'Research weekly updates');
        assert.equal(task.priority, 'high');
        assert.deepEqual(task.tags, ['research', 'weekly']);
        assert.deepEqual(task.metadata.custom_interval, { value: 2, unit: 'days' });
        assert.equal(task.metadata.repeat, 'custom');
        assert.deepEqual(task.metadata.tools, ['internet_search']);
        assert.ok(task.metadata.user_timezone);
        assert.ok(task.deadline.endsWith('Z'));
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('chat exports a valid PDF using the browser PDF generator', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.locator('#floating-input').fill('Explain the project');
        await page.locator('#send-message').click();
        await page.waitForFunction(() => window.__testSocket.emitted.some(event => event.name === 'send_message'));
        const pdf = await page.evaluate(async () => {
            const { pdfExportService } = await import('/js/pdf-export-service.js');
            const { conversationExtractor } = await import('/js/conversation-extractor.js');
            const conversation = await conversationExtractor.extractConversation();
            const ctor = await pdfExportService.ensureJsPdf();
            const document = await pdfExportService.buildPdfDocument(ctor, conversation);
            const bytes = document.output('arraybuffer');
            return { size: bytes.byteLength, signature: new TextDecoder().decode(bytes.slice(0, 5)) };
        });
        assert.equal(pdf.signature, '%PDF-');
        assert.ok(pdf.size > 1000);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('background catch-up preserves the active conversation', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        const result = await page.evaluate(() => {
            const current = window.chat.getCurrentConversationId();
            window.__testSocket.serverEmit('run_catchup', { conversationId: 'background-chat', messageId: 'background-message', content: 'Finished in the background.' });
            return { current, after: window.chat.getCurrentConversationId() };
        });
        assert.equal(result.current, result.after);
        await page.getByText('A background chat finished. Open it from Chats to view the result.', { exact: true }).waitFor();
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('sign-out clears chat data and returns to the authentication gate', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.locator('#floating-input').fill('Private conversation');
        await page.locator('#send-message').click();
        await page.waitForFunction(() => window.__testSocket.emitted.some(event => event.name === 'send_message'));
        await page.locator('#sidebar-profile-btn').click();
        page.once('dialog', dialog => dialog.accept());
        await page.locator('#logout-btn').click();
        await page.locator('#auth-gate-root').waitFor();
        assert.equal(await page.locator('#chat-messages .message').count(), 0);
        assert.equal(await page.evaluate(() => window.__testSocket.connected), false);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('the Supabase client uses generated Vercel settings and PKCE', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 }, { signedOut: true });
    try {
        await page.locator('#auth-google-btn').waitFor();
        const result = await page.evaluate(async () => {
            const { config } = await import('/js/config.js');
            return { urlMatches: window.__testClientConfig.url === config.supabase.url,
                keyMatches: window.__testClientConfig.key === config.supabase.anonKey,
                options: window.__testClientConfig.options.auth };
        });
        assert.equal(result.urlMatches, true);
        assert.equal(result.keyMatches, true);
        assert.deepEqual(result.options, { flowType: 'pkce', detectSessionInUrl: true });
        await page.locator('#auth-google-btn').click();
        const oauth = await page.evaluate(() => window.__testOAuthRequest);
        assert.equal(oauth.provider, 'google');
        assert.equal(oauth.options.redirectTo, `${origin}/`);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('the real Supabase SDK sends Google authorization to the current project', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 }, { signedOut: true, realAuthSdk: true });
    try {
        await page.locator('#auth-google-btn').waitFor();
        const configuredHost = await page.evaluate(async () => new URL((await import('/js/config.js')).config.supabase.url).hostname);
        let authorization;
        await page.route('https://*.supabase.co/auth/v1/authorize?*', route => {
            authorization = new URL(route.request().url());
            return route.fulfill({ contentType: 'text/html', body: '<h1>Google authorization reached</h1>' });
        });
        await page.locator('#auth-google-btn').click();
        await page.getByRole('heading', { name: 'Google authorization reached' }).waitFor();
        assert.equal(authorization.hostname, configuredHost);
        assert.equal(authorization.searchParams.get('provider'), 'google');
        assert.equal(authorization.searchParams.get('redirect_to'), `${origin}/`);
        assert.equal(authorization.searchParams.get('code_challenge_method'), 's256');
        assert.ok(authorization.searchParams.get('code_challenge').length > 20);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('sign-in loads the auth shell and constellation without workspace or checkout', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 }, { signedOut: true });
    try {
        await page.locator('#auth-google-btn').waitFor();
        await page.locator('.auth-sky[data-ready]').waitFor();
        const urls = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name));
        assert.equal(urls.some(url => /app-workspace|chat\.js|mermaid|razorpay|socket\.io/.test(url)), false);
        const scripts = urls.map(url => new URL(url).pathname).filter(pathname => pathname.endsWith('.js'));
        assert.equal(scripts.filter(pathname => pathname === '/js/auth-constellation.js').length, 1);
        assert.ok(scripts.length <= 9);
        assert.equal(await page.evaluate(() => window.chat), undefined);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('valid sessions need no refresh request and expired callers share one refresh', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        const result = await page.evaluate(async () => {
            const { getAuthenticatedSession } = await import('/js/session-auth.js');
            window.__testRefreshes = 0;
            await Promise.all([getAuthenticatedSession(), getAuthenticatedSession(), getAuthenticatedSession()]);
            const validRefreshes = window.__testRefreshes;
            window.__testExpiredSession = true;
            await Promise.all([getAuthenticatedSession(), getAuthenticatedSession(), getAuthenticatedSession()]);
            return { validRefreshes, expiredRefreshes: window.__testRefreshes };
        });
        assert.equal(result.validRefreshes, 0);
        assert.equal(result.expiredRefreshes, 1);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('diagrams load their renderer on demand and produce visible SVG', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        assert.equal(await page.evaluate(() => !!window.mermaid), false);
        await page.evaluate(async () => {
            const { messageFormatter } = await import('/js/message-formatter.js');
            const root = document.createElement('div');
            root.id = 'diagram-test';
            root.innerHTML = messageFormatter.format('```mermaid\ngraph TD\n A[Start] --> B[End]\n```', { inlineArtifacts: true });
            document.getElementById('chat-messages').appendChild(root);
            messageFormatter.applyInlineEnhancements(root);
        });
        await page.locator('#diagram-test svg').waitFor();
        const dimensions = await page.locator('#diagram-test svg').evaluate(element => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }));
        assert.ok(dimensions.width > 0 && dimensions.height > 0);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('signup sends profile metadata once without writing the read-only profile table', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 }, { signedOut: true });
    try {
        await page.locator('#auth-toggle-mode').click();
        await page.locator('#auth-name').fill('Test person');
        await page.locator('#auth-phone').fill('+919876543210');
        await page.locator('#auth-email').fill('signup@example.test');
        await page.locator('#auth-password').fill('test-only-password');
        await page.locator('#auth-submit-btn').click();
        await page.getByText('Signup successful. Please check your email, then sign in.', { exact: true }).waitFor();
        const result = await page.evaluate(() => ({ metadata: window.__testSignupRequest.options.data, profileWrites: window.__testMutations.filter(item => item.table === 'profiles').length }));
        assert.deepEqual(result.metadata, { name: 'Test person', phone_number: '+919876543210' });
        assert.equal(result.profileWrites, 0);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('backend deadlines cancel stalled requests with a retryable error', async () => {
    const { context, page, errors } = await openApp({ width: 1440, height: 900 });
    try {
        await page.route('**/api/timeout-check', async route => {
            await new Promise(resolve => setTimeout(resolve, 100));
            await route.fulfill({ contentType: 'application/json', body: '{"ok":true}' }).catch(() => {});
        });
        const result = await page.evaluate(async () => {
            const { backendRequest } = await import('/js/backend-api.js');
            try { await backendRequest('/timeout-check', { timeoutMs: 20 }); return null; }
            catch (error) { return { name: error.name, message: error.message }; }
        });
        assert.equal(result.name, 'TimeoutError');
        assert.match(result.message, /retry/);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('a failed workspace dependency produces a visible retry action', async () => {
    const { context, page, errors } = await openApp({ width: 390, height: 844 }, { signedOut: true });
    try {
        await page.route('**/marked.min.js', route => route.abort());
        await page.evaluate(async () => { (await import('/js/auth-gate.js')).authGate.completeAuth(); });
        await page.getByRole('button', { name: 'Retry loading', exact: true }).waitFor();
        assert.equal(await page.evaluate(() => document.querySelector('.app-container').inert), true);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});
