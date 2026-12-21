import { openStore, makeTurn, newProject, readAttachment } from './client-storage.mjs';

async function browserModel(body, signal) {
    const model = globalThis.LanguageModel;
    if (!model || await model.availability() === 'unavailable') throw new Error('No local model on this device.');
    const initialPrompts = body.history.flatMap(({ prompt, reply }) => [
        { role: 'user', content: prompt }, { role: 'assistant', content: reply },
    ]);
    const session = await model.create({ initialPrompts, signal });
    try { return await session.prompt(body.prompt, { signal }); }
    finally { session.destroy(); }
}

function node(tag, text, cls) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
}

export function mountWorkspace({ account, cloud, local, storage, closed, dark }) {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
        <link rel="stylesheet">
        <dialog aria-label="Private workspace" id="workspace">
            <header><div class="brand"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 1 1 10 0v3m-5 4v4"/></svg>Private workspace</div>
            <span id="save" role="status"></span><button id="close" aria-label="Close">×</button></header>
            <div id="loading" role="status">Opening encrypted storage…</div>
            <main hidden>
                <nav><select id="project" aria-label="Saved workspaces"></select><button id="new">+ New</button>
                    <button id="manage" aria-expanded="false">Files &amp; memory</button></nav>
                <section id="tools" hidden>
                    <label>Name<input id="title" maxlength="80"></label>
                    <label>Workspace notes<textarea id="notes" rows="3" maxlength="3000"></textarea></label>
                    <label>Memory across private workspaces on this device<textarea id="memory" rows="3" maxlength="2000"></textarea></label>
                    <p>Files stay here. Check a small UTF-8 text file to include its contents as context. Clearing app or browser data can remove your only copy.</p>
                    <div id="files"></div>
                    <button id="attach">Add files</button><input type="file" id="upload" multiple hidden>
                    <button id="delete">Delete workspace</button>
                    <button id="erase">Erase all private workspaces</button>
                </section>
                <section id="thread" role="log" aria-live="polite" tabindex="0"></section>
                <footer>
                    <div id="notice" role="alert"></div>
                    <textarea rows="2" id="prompt" maxlength="4000" spellcheck="false" autocomplete="off" placeholder="Message Aetheria…" aria-label="Your message"></textarea>
                    <div class="bar">
                        <select id="mode" aria-label="Run model on"><option value="device">On device</option><option value="cloud">Cloud model</option></select>
                        <label class="inline"><input type="checkbox" id="context"> Include context</label>
                        <button id="send" class="primary">Send</button>
                        <button id="stop" hidden>Stop</button>
                    </div>
                    <small id="policy"></small>
                </footer>
            </main>
        </dialog>
        <dialog id="confirm" aria-labelledby="question"><h2 id="question"></h2><pre></pre>
            <form method="dialog"><button value="cancel" autofocus>Cancel</button><button class="primary" value="yes">Continue</button></form>
        </dialog>`;
    const $ = id => shadow.getElementById(id);
    const sheet = shadow.querySelector('link');
    sheet.href = new URL('./client-workspace.css', import.meta.url).href;
    const dialog = $('workspace');
    if (dark ?? matchMedia('(prefers-color-scheme:dark)').matches) host.className = 'dark';
    document.body.append(host);
    let store, data, active, version = 0, pending = Promise.resolve(), fault = false;
    let timer, controller, disposed = false, changing = false;
    const notify = text => { $('notice').textContent = text; };

    async function load() {
        try {
            store = storage || await openStore(account);
            if (disposed) return store.close();
            const record = await store.read('library');
            if (disposed) return;
            data = record?.value || { projects: [newProject()], memory: '' };
            version = record?.version || 0;
            active = data.projects[0];
            render();
            $('loading').hidden = true;
            shadow.querySelector('main').hidden = false;
            $('prompt').focus();
        } catch {
            $('loading').textContent = 'Could not open encrypted records. Check storage access and sign in again.';
        }
    }

    function persist() {
        clearTimeout(timer);
        timer = null;
        $('save').textContent = 'Saving…';
        pending = pending.then(async () => {
            if (fault) return;
            try {
                version = await store.write('library', structuredClone(data), version);
                $('save').textContent = 'Saved here';
            } catch {
                fault = true;
                $('save').textContent = 'Unsaved';
                notify('Local save failed. Another tab may have changed the data or storage is full. Copy unsaved text before closing and reopen.');
            }
        });
        return pending;
    }

    function schedule() {
        $('save').textContent = 'Editing';
        clearTimeout(timer);
        timer = setTimeout(persist, 300);
    }

    function flush() {
        return timer ? persist() : pending;
    }

    function visibility() {
        if (document.hidden) void flush();
    }
    document.addEventListener('visibilitychange', visibility);

    function dispose() {
        if (disposed) return;
        disposed = true;
        controller?.abort();
        document.removeEventListener('visibilitychange', visibility);
        if ($('confirm').open) $('confirm').close('cancel');
        dialog.close();
        host.remove();
        void flush().finally(() => store?.close());
        closed?.();
    }

    function confirmAction(title, text, label) {
        const confirm = $('confirm');
        $('question').textContent = title;
        confirm.querySelector('pre').textContent = text;
        confirm.querySelector('.primary').textContent = label;
        confirm.returnValue = 'cancel';
        return new Promise(resolve => {
            confirm.onclose = () => resolve(confirm.returnValue === 'yes' && !disposed);
            confirm.showModal();
        });
    }

    async function close() {
        await flush();
        if (fault && !await confirmAction('Close without saving?', 'Your unsaved changes will be lost.', 'Close')) return;
        dispose();
    }
    $('close').onclick = close;
    dialog.oncancel = event => { event.preventDefault(); void close(); };
    dialog.showModal();

    function showTools(show) {
        $('manage').setAttribute('aria-expanded', String(show));
        $('tools').hidden = !show;
        $('thread').hidden = show;
        shadow.querySelector('footer').hidden = show;
        $('manage').textContent = show ? 'Back to chat' : 'Files & memory';
    }
    $('manage').onclick = () => showTools($('tools').hidden);
    function options() {
        $('project').replaceChildren(...data.projects.map(p => new Option(p.title || 'Untitled', p.id)));
        $('project').value = active.id;
    }
    function files() {
        $('files').replaceChildren();
        for (const file of active.files) {
            const row = node('div', '', 'file');
            const label = node('label', file.name);
            if (file.text !== undefined) {
                const check = document.createElement('input');
                check.type = 'checkbox';
                check.checked = Boolean(file.include);
                check.onchange = () => { file.include = check.checked; void persist(); };
                label.prepend(check);
            }
            const download = node('button', 'Save copy');
            download.onclick = () => {
                const bytes = Uint8Array.from(atob(file.data), char => char.charCodeAt(0));
                const link = document.createElement('a');
                link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
                link.download = file.name;
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 30000);
            };
            const remove = node('button', 'Remove');
            remove.onclick = async () => {
                if (!await confirmAction('Remove attachment?', file.name, 'Remove')) return;
                active.files = active.files.filter(item => item !== file);
                files();
                await persist();
            };
            row.append(label, download, remove);
            $('files').append(row);
        }
    }
    function render() {
        options();
        files();
        $('title').value = active.title;
        $('notes').value = active.notes;
        $('memory').value = data.memory;
        $('prompt').value = active.draft;
        const thread = $('thread');
        thread.replaceChildren();
        if (!active.turns.length) {
            const empty = node('div', '', 'empty');
            empty.append(node('h1', 'Your workspace, saved here'),
                node('p', 'Keep conversations, files, notes and memory on this device. Choose a model for each message.'),
                node('p', 'Cloud requests always show the exact text before sending.'));
            thread.append(empty);
        }
        for (const turn of active.turns) {
            thread.append(node('p', turn.prompt, 'user'), node('small', turn.model === 'cloud' ? 'Cloud model' : 'On device'), node('p', turn.reply, 'answer'));
        }
        thread.scrollTop = thread.scrollHeight;
        policy();
    }

    function policy() {
        const cloudMode = $('mode').value === 'cloud';
        $('send').textContent = cloudMode ? 'Review & send' : 'Send';
        $('policy').textContent = (cloudMode ? 'Temporary processing on the Aetheria server.' : 'Uses the local model. No cloud fallback.') +
            ($('context').checked ? ' Includes recent messages, notes, memory and selected file text.' : ' Only the new message is used.');
    }
    $('mode').onchange = policy;
    $('context').onchange = policy;
    $('project').onchange = () => {
        active = data.projects.find(item => item.id === $('project').value);
        $('context').checked = false;
        render();
    };
    $('new').onclick = () => {
        active = newProject();
        data.projects.unshift(active);
        $('context').checked = false;
        render();
        showTools(false);
        void persist();
    };
    $('delete').onclick = async () => {
        if (!await confirmAction('Delete this workspace?', 'Its chats, notes, drafts and files will be deleted. Shared memory stays on this device.', 'Delete')) return;
        data.projects = data.projects.filter(item => item !== active);
        if (!data.projects.length) data.projects.push(newProject());
        active = data.projects[0];
        render();
        await persist();
    };
    $('erase').onclick = async () => {
        if (!await confirmAction('Erase all private workspaces?', 'All private workspaces, files and memory for this account on this device will be erased. Other chat history stays unchanged.', 'Erase')) return;
        await flush();
        try { await store.erase(); dispose(); }
        catch { $('save').textContent = 'Erase failed'; }
    };
    for (const id of ['memory', 'title', 'notes', 'prompt']) {
        $(id).spellcheck = false;
        $(id).oninput = () => {
            if (id === 'memory') data.memory = $(id).value;
            else active[id === 'prompt' ? 'draft' : id] = $(id).value;
            if (id === 'title') options();
            schedule();
        };
    }
    $('attach').onclick = () => $('upload').click();
    $('upload').onchange = async () => {
        const selected = Array.from($('upload').files);
        $('upload').value = '';
        if (!selected.length || changing) return;
        const project = active;
        changing = true;
        try {
            const total = [...data.projects.flatMap(p => p.files), ...selected].reduce((n, f) => n + f.size, 0);
            if (total > 24 * 1024 * 1024) throw new Error('This device library has a 24 MiB attachment limit.');
            const items = await Promise.all(selected.map(readAttachment));
            if (disposed || !data.projects.includes(project)) return;
            project.files.push(...items);
            files();
            await persist();
        } catch (error) {
            if (!disposed) await confirmAction('Could not add files', error.message, 'OK');
        } finally { changing = false; }
    };

    function busy(value) {
        for (const id of ['new', 'project', 'manage', 'mode', 'context', 'prompt']) $(id).disabled = value;
        $('send').hidden = value;
        $('stop').hidden = !value;
    }
    $('stop').onclick = () => controller?.abort();
    $('send').onclick = async () => {
        if (controller || disposed || !active?.draft.trim()) return;
        notify('');
        let body;
        const model = $('mode').value;
        try { body = makeTurn(active, data.memory, $('context').checked); }
        catch (error) { notify(error.message); return; }
        if (model === 'cloud' && !await confirmAction('Send this text to the cloud?', JSON.stringify(body, null, 2), 'Send once')) return;
        controller = new AbortController();
        busy(true);
        try {
            await flush();
            if (fault || disposed || controller.signal.aborted) return;
            const signal = controller.signal;
            notify(model === 'cloud' ? 'Waiting for a cloud response…' : 'Generating on this device…');
            const reply = model === 'cloud' ? await cloud(body, signal) : await (local || browserModel)(body, signal);
            if (disposed || signal.aborted) return;
            if (typeof reply !== 'string' || !reply.trim()) throw new Error();
            const prompt = active.draft.trim();
            active.turns.push({ prompt, reply, model });
            if (active.title === 'New workspace') active.title = prompt.slice(0, 52);
            active.draft = '';
            render();
            notify('');
            await persist();
        } catch {
            notify(controller.signal.aborted ? 'Stopped. Your draft is saved.' : model === 'cloud'
                ? 'Private cloud processing is unavailable. Your draft stays here. No other service was tried.'
                : 'Local generation unavailable. Check model support or choose Cloud model.');
        } finally {
            controller = null;
            busy(false);
            if (!disposed) $('prompt').focus();
        }
    };
    $('prompt').onkeydown = event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !matchMedia('(pointer:coarse)').matches) {
            event.preventDefault();
            $('send').click();
        }
    };
    void load();
    return dispose;
}
