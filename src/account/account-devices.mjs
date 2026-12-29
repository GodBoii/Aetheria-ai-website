import { taskPanel, taskStyles } from './desktop-tasks.mjs';
import { desktopLink, identify, remotePanel, deviceIcon } from './desktop-link.mjs';
import { createSync, domains } from './account-sync.mjs';
export { nativeSync } from './account-sync.mjs';

// The server timestamps presence and accepts an acknowledgement only for the
// exact profile/task summary previously received by this installation.
export function deviceTransport(client) {
    return {
        async control(owner, action, payload) {
            const { data, error } = await client.rpc('desktop_control', {
                owner_id: owner, action, payload,
            }).abortSignal(AbortSignal.timeout(10000));
            if (error) throw error;
            return data;
        },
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
    const native = kind === 'Desktop' ? window.electron?.platform : window.Capacitor?.getPlatform?.();
    const platform = identify(kind, native, navigator.userAgent, navigator.userAgentData?.mobile);
    const link = desktopLink(owner, platform, transport, signal, () => request('list'), render);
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
        link.update(data.devices.find(row => row.current), action === 'heartbeat');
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
    const read = (path, options) => adapter.read(owner, path,
        AbortSignal.any([signal, AbortSignal.timeout(options ? 90000 : 15000)]), options);
    active = { stop, request, render, sync, link, read, signal, saveFile: transport.saveFile };
    try { unsubscribe = transport.watch(owner, changed); } catch { /* Heartbeats also refresh the list. */ }
    for (const type of ['online', 'pageshow', 'focus']) window.addEventListener(type, heartbeat, { signal });
    document.addEventListener('visibilitychange', heartbeat, { signal });
    window.addEventListener('offline', () => { disconnected = true; render(); }, { signal });
    window.addEventListener('pagehide', () => {
        void transport.request(owner, 'leave', {}).catch(() => {});
    }, { signal });
    // Recover promptly from a missed realtime frame while the panel is open.
    const poll = setInterval(() => {
        if ((link.tasksEnabled || (visible() && !document.hidden)) && state && Date.now() - received > 6000) void request('list');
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
        [open]>summary:after{transform:rotate(90deg)}
        .identity{flex:1;min-width:0;overflow-wrap:anywhere}
        strong{font-weight:600}
        svg{width:23px;height:23px;flex:none;stroke:currentColor;stroke-width:1.7;stroke-linejoin:round;stroke-linecap:round;fill:none}
        .presence{font-size:12px;white-space:nowrap}
        .presence:before{content:'';display:inline-block;width:7px;height:7px;margin-right:5px;border-radius:50%;background:#92959b}
        [data-state=Online]:before{background:#22ae80}
        [data-state=Away]:before{background:#d49734}
        .info{padding:0 0 16px 33px}
        .checks{display:grid;gap:4px;margin:12px 0}
        .checks p{color:inherit;font-size:13px}
        .actions,form{margin-top:12px;flex-wrap:wrap}
        .remote{padding:0 0 14px}
        .info>.metadata{border:0;padding:0}
        .info>.metadata>summary{padding:8px 0;font-size:13px;justify-content:space-between}
        .metadata summary:after{font-size:16px}
        .info>.metadata[open]>summary:after{transform:rotate(90deg)}
        .remote .run{padding-top:10px;border-top:1px solid color-mix(in srgb,currentColor 12%,transparent)}
        .remote button,.remote select{font-weight:500}
        .remote .actions{gap:8px}
        .identity strong{display:block}
        @media(max-width:480px){.info{padding-left:0}}
        .remote strong{font-size:15px}
        .remote p{margin-top:4px;overflow-wrap:anywhere}
        .remote .run{flex:1 0 100%;color:inherit;font-weight:600}
        .remote select{flex:1 1 100%;width:100%;min-width:0;text-overflow:ellipsis;background:var(--account-content,Canvas);color:var(--account-text,CanvasText)}
        .remote button:first-child{background:color-mix(in srgb,currentColor 9%,transparent)}
        .remote button{min-height:40px}
        .remote [role=status]:not(:empty){margin-top:10px}
        button,input,select{color:inherit;font:inherit;font-size:13px;background:transparent;border:1px solid color-mix(in srgb,currentColor 25%,transparent);border-radius:8px;padding:8px 12px}
        button{cursor:pointer} button:hover{background:color-mix(in srgb,currentColor 9%,transparent)}
        button:disabled{opacity:.5;cursor:wait}input{min-width:0;width:100%}
        .danger{color:light-dark(#ae2430,#ff9eaa)}
        ${taskStyles}
        [hidden]{display:none!important}
    </style>
    <header><h3>Devices</h3><button type="button">Refresh</button></header>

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
            <div class="info"><div class="tasks" hidden></div><div class="remote"></div><details class="metadata"><summary>Sync details</summary><p></p><p></p><p></p><div class="checks"></div></details><div class="actions"><button type="button">Rename</button>
            <button type="button" class="danger">Sign out</button></div>
            <form hidden><input aria-label="Device name" maxlength="48" required><span></span>
            <button type="submit">Save</button><button type="button">Cancel</button></form></div>`;
        if (['Windows desktop app', 'Linux desktop app'].includes(device.platform)) row.open = true;
        else row.querySelector('.metadata').open = true;
        const actions = row.querySelector('.actions');
        const form = row.querySelector('.info > form');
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
        if (row.open && !device.current) list.insertBefore(row, [...list.children].find(item => !item.open) || null);
        else list.append(row);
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
        const hasDesktop = data.devices.some(row => row.platform?.endsWith('desktop app'));
        summary.textContent = hasDesktop ? 'Send a task to your desktop, review requests and collect files.' :
            'Sign in to the Windows or Linux desktop app to control it from here.';
        for (const [id, row] of rows) {
            if (!data.devices.some(device => device.id === id)) { row.remove(); rows.delete(id); }
        }
        const current = data.devices.find(row => row.current);
        const session = { serverNow: Date.parse(data.now) + Date.now() - at, taskFiles: local?.taskFiles || [], saveFile: active?.saveFile, read: active?.read, signal: active?.signal, id: current?.id, link: active?.link, chats: local?.chats || [], chatRevision: local?.chats.length + '/' + data.heads?.chats };
        const sorted = [...data.devices].sort((a, b) => Number(b.platform?.endsWith('desktop app')) - Number(a.platform?.endsWith('desktop app')));
        for (const device of sorted) {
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
            row.querySelector('path').setAttribute('d', deviceIcon(device.platform));
            const fresh = Date.parse(data.now) + Date.now() - at - Date.parse(device.desktop?.updated) < 55000;
            taskPanel(row.querySelector('.tasks'), device, fresh && !offline && presence !== 'Offline', session);
            remotePanel(row.querySelector('.remote'), device, !offline && presence !== 'Offline',
                session, Date.parse(data.now) + Date.now() - at);
            row.querySelector('strong').textContent = device.name;
            row.querySelector('small').textContent = (device.current ? 'This device · ' : '') + sync;
            const metadata = row.querySelector('.metadata');
            if (error && metadata.dataset.failed !== 'true') metadata.open = true;
            metadata.dataset.failed = String(Boolean(error));
            const badge = row.querySelector('.presence');
            badge.textContent = badge.dataset.state = presence;
            const [platform, seen, synced] = row.querySelectorAll('.metadata > p');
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

