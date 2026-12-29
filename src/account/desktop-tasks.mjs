// Only task references travel with device presence. Read live answers and
// short-lived download links from the authenticated conversation endpoints.
export const taskStyles = `
.tasks {margin:0 0 16px;padding:14px;border:1px solid color-mix(in srgb,currentColor 16%,transparent);border-radius:12px}
.tasks h4,.tasks p{margin:0 0 8px}
.tasks h4{font-size:15px;font-weight:600}
.tasks textarea,.tasks select{width:100%;max-width:100%;font:inherit;font-size:14px;padding:9px 10px;border-radius:7px;border:1px solid color-mix(in srgb,currentColor 25%,transparent)}
.tasks textarea{background:transparent;color:inherit;resize:vertical;min-height:72px}
.tasks textarea:focus,.tasks button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
.tasks form{display:grid;margin:0;gap:8px}
.tasks .send{justify-self:start;font-weight:600;background:color-mix(in srgb,currentColor 12%,transparent)}
.tasks .output{white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto;margin:8px 0;font-size:14px}
.tasks .question{padding:10px 0;overflow-wrap:anywhere}
.tasks label{display:flex;gap:8px;padding:6px 0;font-size:14px;align-items:center}
.tasks input{width:auto;flex:none}
.tasks fieldset{margin:0 0 12px;padding:0;border:none;min-width:0}
.tasks legend{font-weight:600}
.tasks button{min-height:38px;overflow-wrap:anywhere}
.tasks .results:not(:empty),.tasks .exports{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}
.tasks .results:empty,.tasks p:empty{display:none}
.tasks .exports p{width:100%}
.tasks .output:not(:empty){padding:8px 0;line-height:1.55}
.tasks .artifacts button:last-child{border:0;padding-inline:0;text-decoration:underline}
.tasks .recent{padding-top:12px;border-top:1px solid color-mix(in srgb,currentColor 15%,transparent)}
.tasks a{color:inherit;overflow-wrap:anywhere;text-decoration:underline;font-size:14px;padding:6px 0}
.tasks .progress{margin:12px 0 4px;font-weight:600;font-size:14px}
.tasks [role=status]{overflow-wrap:anywhere}
.tasks .recent{margin-top:12px}
`;

function element(tag, text, className) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
}

export function safeFile(value) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid download link');
    return url.href;
}

// A small text attachment may be returned inline instead of a sandbox artifact.
// Decode data as bytes and save it as a file. Never navigate to a data URL.
export function inlineFiles(text) {
    const files = [];
    const pattern = /\[([^\]\n]{1,150})\]\(data:(text\/(?:csv|plain|tab-separated-values)|application\/json)(?:;charset=utf-8)?(;base64)?,([^\s)]{1,360000})\)/gi;
    const clean = text.replace(pattern, (original, label, type, base64, content) => {
        const suffix = { 'text/csv': '.csv', 'text/plain': '.txt', 'text/tab-separated-values': '.tsv',
            'application/json': '.json' }[type.toLowerCase()];
        try {
            const name = label.replace(/^download\s+/i, '').replace(/[^\w. -]/g, '_').slice(0,100);
            const data = base64 ? Uint8Array.from(atob(content), letter => letter.charCodeAt(0)) : decodeURIComponent(content);
            files.push({ name: name.toLowerCase().endsWith(suffix) ? name : name + suffix, blob: new Blob([data], { type }) });
            return label;
        } catch { return original; }
    });
    return { files, clean };
}

async function saveBlob(name, blob, saveFile) {
    if (saveFile) return saveFile(name, blob);
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 60000);
}

async function shareFile(task, file, read) {
    if (file.size > 10_000_000) throw new Error('Choose a file under 10 MB.');
    const contentBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
    const result = await read('/api/user-files/upload', {
        method: 'POST', body: { fileName: file.name, mimeType: file.type || 'application/octet-stream',
            contentBase64, tags: ['desktop-task:' + task.id] },
    });
    if (!result?.file?.id) throw new Error('File upload failed.');
    window.dispatchEvent(new CustomEvent('account-write', { detail: ['files'] }));
}

async function results(host, task, read, valid, saveFile) {
    const path = '/api/sessions/' + encodeURIComponent(task.id) + '/content';
    const files = [];
    let offset = 0;
    for (;;) {
        const page = await read(path + '?metadata_only=true&page_limit=40&offset=' + offset);
        if (!valid()) return;
        if (!Array.isArray(page.content)) throw new Error('Invalid content');
        files.push(...page.content.filter(row => row.content_type === 'artifact' &&
            (!row.message_id || row.message_id === task.turn) && row.reference_id));
        if (page.next_offset == null) break;
        if (!Number.isSafeInteger(page.next_offset) || page.next_offset <= offset) throw new Error('Invalid offset');
        offset = page.next_offset;
    }
    host.replaceChildren();
    for (const file of files) {
        const name = file.metadata?.filename || file.metadata?.file_name || file.metadata?.file_path?.split('/').pop() || 'Generated file';
        const button = element('button', 'Get ' + name);
        button.type = 'button';
        button.onclick = async () => {
            button.disabled = true;
            try {
                const data = await read('/api/sandbox/artifacts/' + encodeURIComponent(file.reference_id));
                if (!valid()) return;
                const url = safeFile(data?.artifact?.download_url);
                if (saveFile) {
                    const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(60000) });
                    if (!response.ok) throw new Error('File unavailable');
                    const blob = await response.blob();
                    if (valid()) await saveFile(name, blob);
                    return;
                }
                const link = element('a', 'Open ' + name);
                link.href = url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.referrerPolicy = 'no-referrer';
                if (window.Capacitor?.Plugins?.Browser) link.onclick = event => {
                    event.preventDefault();
                    void window.Capacitor.Plugins.Browser.open({ url }).catch(() => { button.textContent = 'Retry ' + name; });
                };
                host.querySelectorAll('a').forEach(item => item.remove());
                button.after(link);
                button.textContent = 'Refresh link for ' + name;
            } catch { button.textContent = 'Retry ' + name; }
            finally { button.disabled = false; }
        };
        host.append(button);
    }
    if (!files.length) host.append(element('p', 'No generated files found.'));
    const refresh = element('button', files.length ? 'Refresh files' : 'Check for files');
    refresh.type = 'button';
    refresh.onclick = () => {
        refresh.disabled = true;
        void results(host, task, read, valid, saveFile).catch(() => {
            refresh.disabled = false;
            refresh.textContent = 'Retry loading files';
        });
    };
    host.append(refresh);
}

function questionForm(request, submit, computerEnabled) {
    const form = element('form', '', 'question');
    const fields = [];
    for (const question of request.questions) {
        const group = element('fieldset', '');
        group.append(element('legend', question.question));
        if (question.taskDetails) group.append(element('p', question.taskDetails, 'output'));
        const options = [];
        if (question.kind === 'choice') {
            for (const option of question.options) {
                const input = document.createElement('input');
                input.name = question.id;
                input.type = question.multiSelect ? 'checkbox' : 'radio';
                input.value = option.label;
                const localOnly = question.approval === 'aetheria-computer' && !computerEnabled && option.label === 'Allow once';
                input.disabled = localOnly;
                const label = element('label', option.label);
                label.prepend(input);
                group.append(label);
                if (question.approval === 'aetheria-computer' && option.label === 'Allow once') {
                    input.dataset.computerApproval = 'true';
                    const warning = element('p', 'Computer Use must first be enabled on the desktop.');
                    warning.hidden = !localOnly;
                    group.append(warning);
                } else if (option.description && !question.approval) group.append(element('p', option.description));
                options.push(input);
            }
        }
        const text = document.createElement('textarea');
        if (!question.approval) {
            text.maxLength = 8000;
            text.placeholder = options.length ? 'Or enter a custom reply' : 'Your reply';
            text.setAttribute('aria-label', question.question);
            group.append(text);
        }
        fields.push(() => {
            const selected = options.filter(item => item.checked).map(item => item.value);
            const custom = text.value.trim();
            if (Boolean(selected.length) === Boolean(custom)) throw new Error('Answer each question with one option or a written reply.');
            return [question.id, options.length ? { selected, text: custom } : custom];
        });
        form.append(group);
    }
    const button = element('button', request.questions.some(q => q.approval) ? 'Send decision' : 'Send reply', 'send');
    const feedback = element('p', '');
    form.append(button, feedback);
    let previous, submission;
    form.onsubmit = async event => {
        event.preventDefault();
        if (button.disabled) return;
        let answers;
        try { answers = Object.fromEntries(fields.map(read => read())); }
        catch (error) { feedback.textContent = error.message; return; }
        if (previous !== JSON.stringify(answers)) submission = crypto.randomUUID();
        previous = JSON.stringify(answers);
        button.disabled = true;
        try {
            await submit({ answers, submission, requestId: request.requestId });
            feedback.textContent = 'Waiting for the desktop to confirm…';
        } catch { feedback.textContent = 'Could not send. Check the desktop connection.'; button.disabled = false; }
    };
    return form;
}

const phase = { running: 'Running', waiting_for_input: 'Needs your input', completed: 'Reply complete',
    cancelled: 'Stopped', failed: 'Failed', expired: 'Expired', input_expired: 'Request expired' };

export function taskPanel(container, device, ready, session) {
    const enabled = ready && device.desktop?.mode === 'ready' && device.desktop?.tasksEnabled;
    const list = device.tasks || [];
    if (!enabled && !list.length && !container.updateTasks) return;
    if (!container.updateTasks) mount(container, session);
    container.updateTasks(device, enabled, list, session);
}

function mount(container, session) {
    const { link, read, signal } = session;
    container.className = 'tasks';
    container.innerHTML = `<h4></h4><form><textarea aria-label="Desktop task" maxlength="4000" required
        placeholder="What should Aetheria do on this computer?"></textarea><button class="send">Send task</button>
        <p role="status"></p></form><div class="recent"><select aria-label="Recent desktop tasks"></select>
        <div class="progress" role="status"></div><div class="output"></div><div class="questions"></div>
        <div class="inline results"></div><div class="shared results"></div>
        <div class="exports"><button type="button" hidden>Save reply to Files</button>
        <button type="button" hidden>Add file from this computer</button>
        <input type="file" hidden><p role="status"></p></div><div class="artifacts results"></div></div>`;
    const find = selector => container.querySelector(selector);
    const form = find('form'), prompt = find('textarea'), send = find('button'), message = find('p');
    const select = find('select'), status = find('.progress'), output = find('.output');
    const questions = find('.questions'), files = find('.artifacts');
    let current, host, tasks, available, pending, previous, submission, signature, lastRequest, lastUpdate;
    let busy = false, terminal = false, generation = 0, nextRead = 0;
    const [save, attach] = find('.exports').querySelectorAll('button');
    const picker = find('.exports input');
    const notice = find('.exports p');
    let fileSignature;
    async function upload(file) {
        const stamp = generation;
        const task = current;
        if (!task || signal.aborted) return;
        save.disabled = attach.disabled = true;
        notice.textContent = 'Adding to account files…';
        try {
            await shareFile(task, file, read);
            if (stamp === generation) notice.textContent = 'Saved to Files on your signed-in devices.';
        } catch {
            if (stamp === generation) notice.textContent = file.size > 10_000_000 ?
                'Choose a file under 10 MB.' : 'Could not save this file. Try again.';
        } finally { save.disabled = attach.disabled = false; }
    }
    save.onclick = () => upload(new File([output.textContent], 'Reply-' + current.id.slice(0, 8) + '.txt', { type: 'text/plain' }));
    attach.onclick = () => picker.click();
    picker.onchange = () => {
        const file = picker.files[0];
        picker.value = '';
        if (file && window.confirm('Add ' + file.name + ' to account Files and share it with this task?')) void upload(file);
    };
    function showFiles() {
        const shared = current && session.taskFiles.filter(file => file.tags.includes('desktop-task:' + current.id));
        const key = JSON.stringify(shared?.map(file => file.id));
        if (fileSignature === key) return;
        fileSignature = key;
        find('.shared').replaceChildren();
        for (const file of shared || []) {
            const button = element('button', 'Download ' + file.file_name);
            button.onclick = async () => {
                button.disabled = true;
                const stamp = generation;
                try {
                    const blob = await read('/api/user-files/' + encodeURIComponent(file.id) + '/download', { binary: true });
                    if (stamp === generation && !signal.aborted) await saveBlob(file.file_name, blob, session.saveFile);
                } catch { button.textContent = 'Retry ' + file.file_name; }
                finally { button.disabled = false; }
            };
            find('.shared').append(button);
        }
    }
    function choose(task) {
        save.hidden = true;
        attach.hidden = !host.current || !task;
        notice.textContent = '';
        generation++;
        current = task;
        showFiles();
        lastRequest = null;
        questions.replaceChildren();
        files.replaceChildren();
        find('.inline').replaceChildren();
        output.textContent = '';
        terminal = false;
        busy = false;
        nextRead = 0;
        if (task) { select.value = task.id; void poll(); }
    }
    select.onchange = () => choose(tasks.find(item => item.id === select.value));
    form.onsubmit = async event => {
        event.preventDefault();
        const text = prompt.value.trim();
        if (!available || pending || !text) return;
        if (previous !== text) submission = crypto.randomUUID();
        previous = text;
        pending = true;
        send.disabled = prompt.disabled = true;
        message.textContent = 'Sending…';
        try {
            const result = await link.send(host.id, 'task', null, null, { prompt: text, submission });
            message.textContent = 'Sent. Waiting for desktop confirmation.';
            prompt.value = '';
            previous = null;
            choose(tasks.find(item => item.id === result.command?.chat) || tasks[0]);
        } catch { message.textContent = 'Delivery unconfirmed. Retry the same task to check it.'; }
        finally { pending = false; prompt.disabled = false; send.disabled = !available; }
    };

    async function poll() {
        if (!current || terminal || busy || signal.aborted || Date.now() < nextRead ||
            document.hidden || !container.getClientRects().length) return;
        const task = current;
        const stamp = generation;
        const valid = () => generation === stamp && container.isConnected && !signal.aborted;
        if (task.receipt === 'failed') { status.textContent = 'Desktop declined the task'; message.textContent = ''; return; }
        if (task.receipt === 'waiting') {
            const expired = session.serverNow - Date.parse(task.created) > 21000;
            status.textContent = expired ? 'Delivery expired' : 'Waiting for desktop';
            if (expired) message.textContent = 'Send the task again when the desktop is available.';
            return;
        }
        busy = true;
        nextRead = Date.now() + 3000;
        try {
            const view = await read('/api/conversations/' + task.id + '/view?messageId=' + task.turn);
            if (!valid()) return;
            if (view.conversationId !== task.id || view.messageId !== task.turn) throw new Error('Stale turn');
            message.textContent = '';
            const step = view.events?.filter(item => item.channel === 'agent_step').at(-1);
            const label = step?.tool_name || step?.name || step?.agent_name;
            const run = host.desktop?.runs?.find(item => item.turn === task.turn);
            status.textContent = run?.approval ? 'Computer permission needed on desktop' : run?.paused ? 'Paused' :
                (phase[view.status] || 'Checking status') +
                (view.status === 'running' && label ? ' · ' + String(label).replaceAll('_',' ') : '');
            const result = String(view.content || view.error || '');
            const attachments = inlineFiles(result);
            if (output.textContent !== attachments.clean) output.textContent = attachments.clean;
            if (view.status === 'completed') {
                find('.inline').replaceChildren();
                for (const { name, blob } of attachments.files) {
                    const download = element('button', 'Save ' + name);
                    download.onclick = () => void saveBlob(name, blob, session.saveFile).catch(() => {
                        download.textContent = 'Retry ' + name;
                    });
                    find('.inline').append(download);
                }
            }
            if (view.prompt) select.selectedOptions[0].textContent = String(view.prompt).slice(0,90);
            const request = view.requests?.find(item => item.status === 'pending' && item.id === task.turn
                && item.conversationId === task.id);
            if (request && host.current) status.textContent = 'Waiting for a reply from the sending device';
            if (request?.requestId !== lastRequest) {
                lastRequest = request?.requestId;
                questions.replaceChildren();
                if (request && !host.current) questions.append(questionForm(request, data =>
                    link.send(host.id, 'answer', task.id, task.turn, data), host.desktop?.computerEnabled));
            }
            terminal = ['completed','failed','cancelled','expired','input_expired'].includes(view.status);
            save.hidden = !terminal || !output.textContent;
            if (terminal) await results(files, task, read, valid, session.saveFile);
        } catch {
            if (!valid()) return;
            if (terminal) {
                const retry = element('button', 'Retry loading files');
                retry.onclick = () => { terminal = false; nextRead = 0; void poll(); };
                files.replaceChildren(retry);
            } else {
                status.textContent = 'Waiting for a current status…';
                nextRead = Date.now() + 6000;
                if (session.serverNow - Date.parse(task.created) > 60000 && !files.children.length) {
                    try {
                        const saved = await read('/api/sessions/' + task.id + '/history');
                        if (!valid()) return;
                        const turn = saved.runs?.find(row => !row.parent_run_id);
                        if (turn?.content) {
                            status.textContent = 'Saved reply';
                            output.textContent = turn.content;
                            save.hidden = false;
                            terminal = true;
                            await results(files, task, read, valid, session.saveFile);
                        }
                    } catch { /* Keep the live status retryable. */ }
                }
            }
        } finally { if (valid()) busy = false; }
    }
    const interval = setInterval(() => {
        if (!container.isConnected || signal.aborted) clearInterval(interval);
        else void poll();
    }, 1000);
    container.updateTasks = (device, enabled, list, context) => {
        if (lastUpdate !== device.desktop?.updated) {
            lastUpdate = device.desktop?.updated;
            nextRead = Math.min(nextRead, Date.now() + 500);
        }
        host = device;
        session = context;
        tasks = list;
        available = enabled && !host.current;
        container.hidden = !available && !tasks.length && !prompt.value;
        form.hidden = host.current || (!available && !prompt.value);
        find('h4').textContent = host.current ? 'Tasks sent here' : 'Task on ' + host.name;
        send.disabled = pending || !available;
        find('.recent').hidden = !tasks.length;
        const key = list.map(item => item.id).join(',');
        if (key !== signature) {
            signature = key;
            select.replaceChildren(...tasks.map(task => new Option(
                context.chats.find(item => item.session_id === task.id)?.session_title ||
                new Date(task.created).toLocaleString(), task.id)));
            if (current && tasks.some(item => item.id === current.id)) select.value = current.id;
            else choose(tasks[0]);
        }
        if (current) current = tasks.find(item => item.id === current.id);
        if (current && !host.current) {
            const permission = questions.querySelector('[data-computer-approval]');
            if (permission) {
                permission.disabled = !host.desktop?.computerEnabled;
                if (permission.disabled) permission.checked = false;
                permission.closest('label').nextElementSibling.hidden = !permission.disabled;
            }
        }
        showFiles();
        const command = host.desktop?.command;
        const waiting = command && ['waiting', 'claimed'].includes(command.status) && Date.parse(command.expires) > session.serverNow;
        if (waiting) send.disabled = true;
        questions.hidden = !available;
        if (!available && lastRequest && !host.current) status.textContent = 'Reconnect the desktop to answer this request.';
        if (command?.op === 'answer' && command.turn === current?.turn &&
            (['failed','uncertain'].includes(command.status) || (!waiting && command.status !== 'done'))) {
            const retry = questions.querySelector('button');
            if (retry) {
                retry.disabled = false;
                questions.querySelector('form > p').textContent = 'Decision unconfirmed. Review and retry.';
            }
        }
        void poll();
    };
}
