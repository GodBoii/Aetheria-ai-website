const hostNames = new Set(['Windows desktop app', 'Linux desktop app']);

export function identify(kind, platform, ua, mobile) {
    if (kind === 'Desktop') return platform === 'win32' ? 'Windows desktop app' :
        platform === 'linux' ? 'Linux desktop app' : 'Desktop app';
    const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' :
        /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
    if (kind === 'Mobile' && platform === 'android') return 'Android app';
    if (kind === 'Mobile' && platform === 'ios') return 'iOS app';
    const browser = /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' :
        /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome|CriOS/.test(ua) ? 'Chrome' :
        /Safari/.test(ua) ? 'Safari' : 'Browser';
    const phone = mobile || /Android|Mobile|iPad|iPhone/.test(ua);
    return (phone ? 'Mobile web' : 'Desktop web') + ' · ' + browser + (os ? ' on ' + os : '');
}

export function deviceIcon(label) {
    if (/web| on /i.test(label)) return 'M4 3h16q2 0 2 2v14q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM2 9h20M6 6h.1M9 6h.1M12 6h.1';
    if (/Mobile|Android|iOS/.test(label)) return 'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2ZM11 18.5h2';
    return 'M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM8 21h8m-4-4v4';
}

// The desktop must opt in locally for this app session. A fresh epoch prevents
// commands from surviving an account switch, reload or a later opt-in.
export function desktopLink(owner, platform, transport, signal, refresh, render) {
    const local = hostNames.has(platform) && !!transport.host;
    let allowed = false;
    let tasksEnabled = false;
    let epoch = crypto.randomUUID();
    let chain = Promise.resolve();
    let current;
    const rpc = (action, payload) => transport.control(owner, action, payload);
    function publish() {
        if (!local || signal.aborted || !current) return Promise.resolve();
        chain = chain.catch(() => {}).then(async () => {
            const state = await transport.host({ op: 'status' });
            if (signal.aborted) return;
            const mode = !allowed ? 'off' : state.locked ? 'locked' : 'ready';
            const desktop = await rpc('publish', {
                mode, epoch, tasksEnabled: tasksEnabled && mode === 'ready',
                computerEnabled: mode === 'ready' && state.computerEnabled === true,
                runs: mode === 'ready' ? state.runs : [],
            });
            if (!signal.aborted && current) {
                current.desktop = desktop;
                render();
            }
        });
        return chain;
    }
    let lastClaim;
    async function receive(command) {
        if (!allowed || !local || command?.status !== 'waiting' || lastClaim === command.id) return;
        const original = epoch;
        const valid = () => allowed && !signal.aborted && original === epoch;
        const payload = { id: command.id, epoch };
        const result = await rpc('claim', payload);
        const claimed = result.command;
        if (!valid() || result.epoch !== epoch || claimed?.status !== 'claimed' || claimed.id !== command.id) return;
        lastClaim = command.id;
        let status = 'failed';
        try {
            window.notificationService?.show?.('Remote desktop request: ' + claimed.op, 'info', 3000);
            if (['task', 'answer'].includes(claimed.op) && tasksEnabled && valid()) {
                status = await transport.host({ op: claimed.op, owner, input: result.input, chat: claimed.chat, turn: claimed.turn });
            } else if (claimed.op === 'open') {
                if (await transport.host({ op: 'focus' }) === 'done' && valid()
                    && await window.chatModule?.openChatLink(claimed.chat)) {
                    window.stateManager?.setState({ isAIOSOpen: false });
                    status = 'done';
                }
            } else if (['focus','pause','resume','stop'].includes(claimed.op)) {
                status = await transport.host({ op: claimed.op, chat: claimed.chat, turn: claimed.turn });
            }
        } finally {
            if (valid()) await rpc('finish', { ...payload, status });
        }
    }
    if (local) {
        const unwatch = transport.onActivity(() => { if (allowed) void publish().catch(() => {}); });
        signal.addEventListener('abort', () => { allowed = false; unwatch(); }, { once: true });
    }
    return {
        get enabled() { return allowed; },
        get tasksEnabled() { return tasksEnabled; },
        async toggleTasks() {
            if (!local || !allowed) return;
            tasksEnabled = !tasksEnabled;
            epoch = crypto.randomUUID();
            try { await publish(); await refresh(); }
            catch (error) { tasksEnabled = false; render(); throw error; }
        },
        async toggle() {
            if (!local) return;
            allowed = !allowed;
            tasksEnabled = false;
            epoch = crypto.randomUUID();
            try { await publish(); await refresh(); }
            catch (error) { allowed = false; render(); throw error; }
        },
        update(row, heartbeat) {
            current = row;
            if (!local || !row) return;
            if (heartbeat && (allowed || row.desktop?.mode !== 'off')) void publish().catch(() => {});
            if (row.desktop?.epoch === epoch) void receive(row.desktop.command).catch(() => {});
        },
        async send(target, op, chat, turn, data = {}) {
            const receipt = await rpc('send', { ...data, target, op, chat, turn });
            if (!signal.aborted) await refresh();
            return receipt;
        },
    };
}

function button(text, handler) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = text;
    node.onclick = async () => {
        node.disabled = true;
        const section = node.closest('.remote');
        const note = section.querySelector('[role=status]');
        note.textContent = 'Connecting…';
        try { await handler(); note.textContent = ''; }
        catch { section.querySelector('[role=status]').textContent = 'Could not reach the desktop. Refresh and try again.'; }
        finally { node.disabled = false; }
    };
    return node;
}

export function remotePanel(container, device, ready, session, now) {
    const link = session?.link;
    const host = hostNames.has(device.platform);
    container.hidden = !host || !link;
    if (container.hidden) return;
    const state = device.desktop;
    const command = state?.command;
    const enabled = ready && state?.mode === 'ready' && now - Date.parse(state.updated) < 55000;
    const runs = Array.isArray(state?.runs) ? state.runs.filter(run => typeof run?.chat === 'string' && typeof run.turn === 'string') : [];
    const signature = JSON.stringify([device.current, enabled, link.enabled, link.tasksEnabled, state?.tasksEnabled, state?.mode, runs,
        session.chatRevision, command?.id, command?.status, now > Date.parse(command?.expires), ready]);
    if (signature === container.dataset.signature) return;
    container.dataset.signature = signature;
    const selection = container.querySelector('select')?.value;
    const title = document.createElement('strong');
    const hint = document.createElement('p');
    const tools = document.createElement('div');
    tools.className = 'actions';
    const note = document.createElement('p');
    note.setAttribute('role', 'status');
    container.replaceChildren(title, hint, tools, note);
    if (device.current) {
        title.textContent = 'Control from web and Android';
        hint.textContent = link.enabled ? 'Enabled until this app closes or you sign out. Locking pauses access.' :
            'Allow your signed-in devices to bring this app forward, open saved chats and manage running replies.';
        if (link.enabled && state?.mode === 'locked') hint.textContent = 'Control paused while the desktop is locked.';
        if (link.enabled) {
            hint.textContent += ' Remote tasks let signed-in devices start agent work and answer permission requests. Existing desktop permissions still apply.';
            tools.append(button(link.tasksEnabled ? 'Disable remote tasks' : 'Allow remote tasks', () => link.toggleTasks()));
        }
        tools.append(button(link.enabled ? 'Turn off control' : 'Allow control', () => link.toggle()));
        return;
    }
    title.textContent = enabled ? '' : 'Desktop controls';
    title.hidden = enabled;
    if (!enabled) {
        hint.textContent = !ready ? 'Open Aetheria on this computer to reconnect.' :
            state?.mode === 'locked' ? 'Unlock this computer to continue.' :
            state?.mode === 'ready' ? 'Waiting for this desktop to reconnect.' :
            'On this computer, open Account → Devices and select Allow control.';
        return;
    }
    const send = (op, chat, turn) => link.send(device.id, op, chat, turn);
    hint.textContent = runs.length ? '' : 'No replies running on this computer.';
    hint.hidden = runs.length > 0 || Boolean(device.tasks?.length);
    if (!state.tasksEnabled) {
        hint.hidden = false;
        hint.textContent = 'To send a task, select Allow remote tasks in Devices on this desktop.';
    }
    const focus = button('Bring app to front', () => send('focus'));
    if (session.chats.length) {
        const select = document.createElement('select');
        select.setAttribute('aria-label', 'Saved chat to open on ' + device.name);
        for (const chat of session.chats) select.add(new Option(chat.session_title || 'Untitled conversation', chat.session_id));
        if (selection && session.chats.some(chat => chat.session_id === selection)) select.value = selection;
        tools.append(select, button('Open chat on desktop', () => send('open', select.value)));
    }
    tools.append(focus);
    runs.forEach((run, index) => {
        const label = document.createElement('p');
        label.className = 'run';
        const name = session.chats.find(item => item.session_id === run.chat)?.session_title || 'Reply ' + (index + 1);
        label.textContent = name + ' · ' + (run.approval ? 'Needs desktop permission' : run.paused ? 'Paused' : 'Running');
        tools.append(label);
        if (!run.approval) tools.append(button(run.paused ? 'Resume' : 'Pause',
            () => send(run.paused ? 'resume' : 'pause', run.chat, run.turn)));
        const stop = button('Stop', async () => {
            if (window.confirm('Stop “' + name + '” on ' + device.name + '?')) await send('stop', run.chat, run.turn);
        });
        stop.className = 'danger';
        tools.append(stop);
    });
    if (command && command.source === session.id) {
        if (['waiting', 'claimed'].includes(command.status) && now <= Date.parse(command.expires)) {
            for (const item of tools.querySelectorAll('button,select')) item.disabled = true;
        }
        const run = runs.find(item => item.turn === command.turn && item.chat === command.chat);
        const confirmed = command.status === 'requested' && (
            (command.op === 'pause' && run?.paused) || (command.op === 'resume' && run && !run.paused) ||
            (command.op === 'stop' && !run));
        if (confirmed) {
            note.textContent = command.op === 'stop' ? 'Reply ended.' : run.paused ? 'Reply paused.' : 'Reply resumed.';
            return;
        }
        if (command.op === 'task' && command.status === 'done') return;
        const pending = ['waiting','claimed','requested'].includes(command.status);
        note.textContent = pending && now > Date.parse(command.expires) ? 'No confirmation. Check the desktop before retrying.' :
            ({ uncertain: 'Delivery unconfirmed. Check the task before retrying.', waiting: 'Waiting for desktop…', claimed: 'Desktop received your request…', done: 'Desktop confirmed.',
                requested: 'Request sent. Waiting for the run to update.', failed: 'Action unavailable. Refresh and try again.' })[command.status];
    }
}
