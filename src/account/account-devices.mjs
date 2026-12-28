import { createSync, domains } from './account-sync.mjs';
export { nativeSync } from './account-sync.mjs';

// The server timestamps presence and accepts an acknowledgement only for the
// exact profile/task summary previously received by this installation.
export function deviceTransport(client) {
    return {
        async request(owner, action, payload) {
            const { data, error } = await client.rpc('account_device_sync', {
                owner_id: owner, action, payload,
            }).abortSignal(AbortSignal.timeout(12000));
            if (error) throw error;
            return data;
        },
        watch(owner, notify) {
            const channel = client.channel('devices-' + crypto.randomUUID())
                .on('postgres_changes', {
                    event: '*', schema: 'public', table: 'account_devices', filter: 'user_id=eq.' + owner,
                }, event => notify(event.new?.id, event.new?.revoked, event.new?.revision === null))
                .subscribe(status => { if (status === 'SUBSCRIBED') notify(); });
            return () => { void client.removeChannel(channel); };
        },
        async logout(owner) {
            const { data } = await client.auth.getSession();
            if (data.session?.user.id === owner) {
                const { error } = await client.auth.signOut({ scope: 'local' });
                if (error) throw error;
            }
        },
    };
}

function platformName(kind) {
    const ua = navigator.userAgent;
    const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ||
        (/Mac/.test(ua) && navigator.maxTouchPoints > 1) ? 'iOS' :
        /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Device';
    if (kind !== 'Web') return os + ' ' + kind;
    const browser = /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' :
        /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser';
    return browser + ' on ' + os;
}

let active;
let panel;
export function startDevices(owner, transport, kind, appVersion, onRevoked, adapter) {
    active?.stop();
    const controller = new AbortController();
    const { signal } = controller;
    let state, received, pending, timer, refreshTimer, unsubscribe, disconnected = false;
    const key = kind === 'Desktop' ? 'aetheria.workspace.device.v1' : 'aetheria.account.installation';
    let installation;
    try {
        installation = localStorage.getItem(key);
        if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(installation)) {
            installation = crypto.randomUUID();
            localStorage.setItem(key, installation);
        }
    } catch { installation = crypto.randomUUID(); }
    const platform = platformName(kind);
    const visible = () => panel?.host.isConnected && panel.host.getClientRects().length > 0;
    const sync = createSync(owner, signal, adapter, request, render);
    function render() {
        panel?.update(state, disconnected, received, sync);
    }
    function stop() {
        controller.abort();
        clearInterval(timer);
        clearTimeout(refreshTimer);
        unsubscribe?.();
        if (active?.stop === stop) {
            active = undefined;
            panel?.clear();
        }
    }
    async function run(action, payload) {
        if (signal.aborted) return;
        if (action === 'heartbeat') {
            payload = { installation, platform, appVersion, away: document.hidden, revision: state?.revision };
        }
        const data = await transport.request(owner, action, payload);
        if (signal.aborted) return;
        if (data.revoked) {
            await transport.logout(owner);
            stop();
            onRevoked?.();
            return;
        }
        if (!data?.snapshot || !Array.isArray(data.devices) || typeof data.revision !== 'string') {
            throw new Error('Invalid device response');
        }
        received = Date.now();
        state = data;
        disconnected = false;
        render();
        void sync.reconcile(data, action);
        const current = data.devices.find(device => device.current);
        if (current && !current.matched && action !== 'ack') {
            await run('ack', { revision: state.revision });
        }
    }
    function request(action, payload = {}) {
        const work = Promise.resolve(pending).then(() => run(action, payload));
        pending = work.catch(() => {
            if (!signal.aborted) { disconnected = true; render(); }
        });
        return work;
    }
    let checking = false;
    function heartbeat() {
        if (checking) return;
        checking = true;
        request('heartbeat').then(() => { checking = false; }, () => { checking = false; });
    }
    function changed(id, revoked, invalidated) {
        if (signal.aborted) return;
        const current = state?.devices.find(device => device.current);
        if (revoked && id && current?.id === id) { void request('list'); return; }
        if (!visible() && !invalidated && id) return;
        if (refreshTimer) return;
        refreshTimer = setTimeout(() => {
            refreshTimer = undefined;
            void request('list');
        }, 250);
    }
    active = { stop, request, render, sync };
    try { unsubscribe = transport.watch(owner, changed); } catch { /* Heartbeats also refresh the list. */ }
    for (const type of ['online', 'pageshow', 'focus']) window.addEventListener(type, heartbeat, { signal });
    document.addEventListener('visibilitychange', heartbeat, { signal });
    window.addEventListener('offline', () => { disconnected = true; render(); }, { signal });
    window.addEventListener('pagehide', () => {
        void transport.request(owner, 'leave', {}).catch(() => {});
    }, { signal });
    // Recover promptly from a missed realtime frame while the panel is open.
    const poll = setInterval(() => {
        if (visible() && !document.hidden && state && Date.now() - received > 6000) void request('list');
    }, 7000);
    signal.addEventListener('abort', () => clearInterval(poll), { once: true });
    timer = setInterval(heartbeat, 25000);
    heartbeat();
    return stop;
}

export function bindDevices(auth, transport, kind, version, onRevoked, adapter) {
    let userId;
    let stop;
    return auth.onAuthChange(user => {
        if (userId === user?.id) return;
        userId = user?.id;
        stop?.();
        if (userId) stop = startDevices(userId, transport, kind, version, onRevoked, adapter);
    });
}

export function mountDevices(host) {
    if (!host) return;
    panel?.dispose();
    const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
        :host{display:block;color:inherit;font:inherit;line-height:1.5;min-width:0}
        *{box-sizing:border-box}
        h3,p{margin:0} h3{font:inherit;font-size:19px;font-weight:600}
        header,summary,.actions,form{display:flex;align-items:center;gap:10px}
        header{justify-content:space-between;margin-bottom:6px}
        p,small{display:block;font-size:13px;color:color-mix(in srgb,currentColor 74%,transparent)}
        #summary{margin-bottom:20px;overflow-wrap:anywhere}
        details{border-top:1px solid color-mix(in srgb,currentColor 16%,transparent)}
        summary{cursor:pointer;padding:16px 0;list-style:none;font-size:15px}
        summary::-webkit-details-marker{display:none}
        summary:after{content:'›';font-size:21px;opacity:.64}
        [open] summary:after{transform:rotate(90deg)}
        .identity{flex:1;min-width:0;overflow-wrap:anywhere}
        strong{font-weight:600}
        svg{width:23px;height:23px;flex:none;stroke:currentColor;stroke-width:1.6;fill:none}
        .presence{font-size:12px;white-space:nowrap}
        .presence:before{content:'';display:inline-block;width:7px;height:7px;margin-right:5px;border-radius:50%;background:#92959b}
        [data-state=Online]:before{background:#22ae80}
        [data-state=Away]:before{background:#d49734}
        .info{padding:0 0 16px 33px}
        .checks{display:grid;gap:4px;margin:12px 0}
        .checks p{color:inherit;font-size:13px}
        .actions,form{margin-top:12px;flex-wrap:wrap}
        button,input{color:inherit;font:inherit;font-size:13px;background:transparent;border:1px solid color-mix(in srgb,currentColor 25%,transparent);border-radius:8px;padding:8px 12px}
        button{cursor:pointer} button:hover{background:color-mix(in srgb,currentColor 9%,transparent)}
        button:disabled{opacity:.5;cursor:wait}input{min-width:0;width:100%}
        .danger{color:light-dark(#ae2430,#ff9eaa)}
        [hidden]{display:none}
    </style>
    <header><h3>Devices</h3><button type="button">Refresh</button></header>
    <p>Chat history, file index, memory and personalization. Files download on demand.</p>
    <p id="summary"></p><p role="status"></p><section></section>`;
    const list = root.querySelector('section');
    const message = root.querySelector('[role=status]');
    const summary = root.querySelector('#summary');
    const refresh = root.querySelector('header button');
    const date = time => time ? new Date(time).toLocaleString() : 'Not yet synced';
    const rows = new Map();
    let last, failed, received, progress;
    function create(device) {
        const row = document.createElement('details');
        row.innerHTML = `<summary><svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg>
            <span class="identity"><strong></strong><small></small></span><span class="presence"></span></summary>
            <div class="info"><p></p><p></p><p></p><div class="checks"></div><div class="actions"><button type="button">Rename</button>
            <button type="button" class="danger">Sign out</button></div>
            <form hidden><input aria-label="Device name" maxlength="48" required><span></span>
            <button type="submit">Save</button><button type="button">Cancel</button></form></div>`;
        const actions = row.querySelector('.actions');
        const form = row.querySelector('form');
        const input = form.querySelector('input');
        const submit = form.querySelector('[type=submit]');
        const [rename, revoke] = actions.children;
        revoke.hidden = device.current;
        function edit(remove) {
            actions.hidden = true;
            form.hidden = false;
            input.disabled = input.hidden = remove;
            input.value = row.querySelector('strong').textContent;
            form.querySelector('span').textContent = remove ? 'Sign out this device? It will need to sign in again.' : '';
            submit.textContent = remove ? 'Sign out' : 'Save';
            (remove ? form.lastElementChild : input).focus();
        }
        rename.onclick = () => edit(false);
        revoke.onclick = () => edit(true);
        form.lastElementChild.onclick = () => {
            actions.hidden = false;
            form.hidden = true;
            (input.disabled ? revoke : rename).focus();
        };
        form.onsubmit = async event => {
            event.preventDefault();
            if (!active || (!input.disabled && !input.value.trim())) return;
            submit.disabled = true;
            try {
                await active.request(input.disabled ? 'revoke' : 'rename', { id: device.id, name: input.value.trim() });
                if (row.isConnected) form.lastElementChild.click();
                else refresh.focus();
            } catch { message.textContent = 'Could not update this device. Refresh and try again.'; }
            finally { submit.disabled = false; }
        };
        rows.set(device.id, row);
        list.append(row);
        return row;
    }
    function update(data, offline, at, local) {
        progress = local;
        last = data; failed = offline; received = at;
        message.textContent = offline ? 'Connection lost. Showing the last available status.' : !data ? 'Checking devices…' : '';
        if (!data) {
            if (offline) message.textContent = 'Could not load devices. Check your connection and refresh.';
            return;
        }
        const { name, total, completed } = data.snapshot;
        summary.textContent = (name ? name + ' · ' : '') + completed + ' of ' + total + ' tasks completed';
        for (const [id, row] of rows) {
            if (!data.devices.some(device => device.id === id)) { row.remove(); rows.delete(id); }
        }
        for (const device of data.devices) {
            const row = rows.get(device.id) || create(device);
            const elapsed = Date.parse(data.now) + Date.now() - at - Date.parse(device.seen);
            const presence = offline ? 'Unknown' : elapsed > 70000 ? 'Offline' : device.away ? 'Away' : 'Online';
            const checks = row.querySelector('.checks');
            checks.replaceChildren();
            const account = document.createElement('p');
            account.textContent = 'Profile and tasks · ' + (offline || presence === 'Offline'
                ? date(device.synced) : device.matched ? 'In sync' : 'Pending');
            checks.append(account);
            let complete = device.matched;
            let error = false;
            let oldest = Date.parse(device.synced);
            for (const key of domains) {
                const checked = Date.parse(device.checked?.[key]);
                const current = device.current && progress;
                const pending = current && progress.pending.has(key);
                const broken = device.failed?.[key] === data.heads[key] || (current && progress.failures.has(key));
                const matched = device.versions?.[key] === data.heads[key] && Number.isFinite(checked)
                    && Date.parse(data.now) + Date.now() - at - checked < 120000;
                const status = offline || presence === 'Offline' ?
                    (device.checked?.[key] ? 'Checked ' + date(device.checked[key]) : 'Not yet synced') :
                    pending ? 'Syncing…' : broken ? 'Failed' : matched ? 'In sync' : 'Pending';
                complete &&= matched && !pending && !broken;
                error ||= broken && !pending;
                oldest = Math.min(oldest, checked);
                const line = document.createElement('p');
                line.textContent = ({ chats: 'Chat history', files: 'File index', preferences: 'Preferences', memory: 'Memory' })[key] + ' · ' + status;
                checks.append(line);
            }
            const lastSync = Number.isFinite(oldest) ? date(oldest) : 'Not yet synced';
            const sync = offline && device.current ? 'Sync failed' : offline || presence === 'Offline' ? 'Last check ' + lastSync :
                error ? 'Sync failed' : complete ? 'In sync' : device.current && progress?.pending.size ? 'Syncing…' : 'Sync pending';
            row.querySelector('path').setAttribute('d', /Mobile|Android|iOS/.test(device.platform)
                ? 'M6 2h12v20H6z M10 19h4' : 'M2 4h20v13H2z M12 17v4 M7 21h10');
            row.querySelector('strong').textContent = device.name;
            row.querySelector('small').textContent = (device.current ? 'This device · ' : '') + sync;
            const badge = row.querySelector('.presence');
            badge.textContent = badge.dataset.state = presence;
            const [platform, seen, synced] = row.querySelectorAll('.info > p');
            platform.textContent = device.platform + (device.appVersion ? ' · v' + device.appVersion : '');
            seen.textContent = 'Last seen ' + date(device.seen);
            synced.textContent = 'Last full check · ' + lastSync;
        }
    }
    function clear() {
        last = undefined;
        list.replaceChildren();
        rows.clear();
        summary.textContent = '';
        message.textContent = 'Sign in to see your devices.';
    }
    refresh.onclick = async () => {
        active?.sync.retry();
        refresh.disabled = true;
        try { await active?.request('heartbeat'); } catch { /* update reports connectivity */ }
        finally { refresh.disabled = false; }
    };
    if (host.closest('#devices-panel')) root.querySelector('h3').textContent = 'Signed-in devices';
    const clock = setInterval(() => {
        if (last && host.getClientRects().length) update(last, failed, received, progress);
    }, 5000);
    function dispose() {
        clearInterval(clock);
        observer.disconnect();
        if (panel?.host === host) panel = undefined;
    }
    panel = { host, update, clear, dispose };
    clear();
    active?.render();
    const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) void active?.request('list');
    });
    observer.observe(host);
    return dispose;
}

