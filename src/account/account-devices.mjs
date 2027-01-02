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

function lastSeen(elapsed, seen) {
    const minutes = Math.floor(elapsed / 60000);
    if (minutes < 60) return 'Seen ' + minutes + ' min ago';
    if (minutes < 1440) return 'Seen ' + Math.floor(minutes / 60) + ' hr ago';
    return 'Seen ' + new Date(seen).toLocaleDateString();
}

export function mountDevices(host) {
    if (!host) return;
    panel?.dispose();
    const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
        :host{display:block;color:inherit;font:inherit;line-height:1.45;min-width:0;container-type:inline-size;
            --line:color-mix(in srgb,currentColor 13%,transparent);--wash:color-mix(in srgb,currentColor 6%,transparent)}
        *{box-sizing:border-box}
        h3,p{margin:0} h3{font:inherit;font-size:19px;font-weight:600}
        header,summary,.actions,form{display:flex;align-items:center;gap:10px}
        header{justify-content:space-between;margin-bottom:10px}
        p,small{display:block;font-size:13px;color:color-mix(in srgb,currentColor 74%,transparent)}
        header button,.manage button{border-color:transparent}
        header button{display:flex;align-items:center;gap:7px}
        header svg{width:16px;height:16px}
        #search,[role=status]:not(:empty){margin-bottom:12px}
        details{border-top:1px solid var(--line)}
        summary{cursor:pointer;padding:14px 4px;list-style:none;font-size:15px;gap:13px}
        summary::-webkit-details-marker{display:none}
        summary:after{content:'';width:6px;height:6px;flex:none;border:solid currentColor;border-width:0 1.6px 1.6px 0;
            transform:rotate(-45deg);margin-right:5px;opacity:.65}
        [open]>summary:after{transform:rotate(45deg)}
        .identity{flex:1;min-width:0;overflow-wrap:anywhere}
        strong{font-weight:600}
        svg{width:21px;height:21px;flex:none;stroke:currentColor;stroke-width:1.7;stroke-linejoin:round;stroke-linecap:round;fill:none}
        .icon{width:38px;height:38px;flex:none;display:grid;place-items:center;background:var(--wash);border-radius:12px;position:relative}
        .icon:after{content:'';position:absolute;bottom:2px;right:2px;width:9px;height:9px;border-radius:50%;background:#90939b}
        [data-state=Online]:after{background:#16aa79}
        [data-state=Away]:after{background:#d49734}
        .info{padding:0 4px 14px 55px;overflow-wrap:anywhere}
        .checks{display:grid;gap:4px;margin:10px 0}
        .checks p{color:inherit;font-size:13px}
        .actions,form{margin-top:10px;flex-wrap:wrap}
        .manage{margin:2px 0 0 -12px}
        .manage .danger{margin-left:auto}
        .remote{padding-bottom:12px}
        .remote .actions:empty{display:none}
        .info>.metadata>summary{padding:11px 4px 11px 0;font-size:13px;justify-content:space-between}
        .remote .run{padding-top:10px;border-top:1px solid var(--line)}
        .remote button,.remote select{font-weight:500}
        .remote .actions{gap:8px}
        .identity strong{display:block}
        @container(max-width:420px){.info{padding-left:4px}summary{gap:10px}}
        @media(pointer:coarse){button,input,select,summary{min-height:44px}input,textarea,select{font-size:16px!important}}
        .remote strong{font-size:15px}
        .remote p{margin-top:4px;overflow-wrap:anywhere}
        .remote .run{flex:1 0 100%;color:inherit;font-weight:600}
        .remote select{flex:1 1 100%;width:100%;min-width:0;text-overflow:ellipsis;background:var(--account-content,Canvas);color:var(--account-text,CanvasText)}
        .remote button:first-child{background:color-mix(in srgb,currentColor 9%,transparent)}
        .remote button{min-height:44px}
        .remote [role=status]:not(:empty){margin-top:10px}
        button,input,select{color:inherit;font:inherit;font-size:13px;background:transparent;border:1px solid color-mix(in srgb,currentColor 25%,transparent);border-radius:8px;padding:8px 12px}
        button{cursor:pointer} button:hover{background:color-mix(in srgb,currentColor 9%,transparent)}
        button:disabled{opacity:.5;cursor:wait}input{min-width:0;width:100%}
        .danger{color:light-dark(#ae2430,#ff9eaa)}
        ${taskStyles}
        .tasks{border:0;background:var(--wash);margin-bottom:12px}
        .tasks form{grid-template-columns:minmax(0,1fr)}
        .tasks select{background:var(--account-content,Canvas);color:var(--account-text,CanvasText)}
        .tasks h4{font-size:14px}
        @media(pointer:coarse){.tasks button{min-height:44px}}
        .tasks .send{justify-self:end}
        .tasks textarea::placeholder{color:inherit;opacity:.66}
        .tasks .send,.info>form button[type=submit]:not(.danger){background:var(--account-text,light-dark(#232323,#eee));color:var(--account-content,light-dark(white,#191919))}
        .manage button{min-height:44px}
        .info>form span:empty{display:none}
        .info>form span{font-size:14px;flex-basis:100%}
        :focus-visible{outline:2px solid currentColor;outline-offset:2px}
        @media(hover:hover){summary:hover .icon{opacity:1;background-color:var(--line)}}
        @media(prefers-reduced-motion:no-preference){
            summary:after,button,.icon{transition:transform 160ms ease,background-color 140ms ease}
            button:active:not(:disabled){transform:scale(.97)}
            header button:disabled svg{animation:spin .8s linear infinite}
            @keyframes spin{to{transform:rotate(360deg)}}
            @supports (interpolate-size:allow-keywords){
                details{interpolate-size:allow-keywords}
                details::details-content{block-size:0;opacity:0;overflow:clip;transition:block-size 180ms ease,opacity 140ms ease,content-visibility 180ms allow-discrete}
                details[open]::details-content{block-size:auto;opacity:1}
            }
        }
        [hidden]{display:none!important}
    </style>
    <header><h3>Devices</h3><button type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0 0 5M20 4v6h-6"/></svg>Refresh</button></header>
    <input id="search" type="search" aria-label="Find a device" placeholder="Find a device" hidden>
    <p id="empty" hidden role="note">No matching devices</p><p role="status"></p><section></section>`;
    const list = root.querySelector('section');
    const message = root.querySelector('[role=status]');
    const search = root.querySelector('#search');
    const empty = root.querySelector('#empty');
    const refresh = root.querySelector('header button');
    const date = time => time ? new Date(time).toLocaleString() : 'Not yet synced';
    const rows = new Map();
    let last, failed, received, progress;
    function filter() {
        const query = search.value.trim().toLowerCase();
        let count = 0;
        for (const row of rows.values()) {
            row.hidden = !row.dataset.search.includes(query);
            if (!row.hidden) count++;
        }
        empty.hidden = !rows.size || count > 0;
        search.hidden = rows.size < 5 && !search.value && root.activeElement !== search;
    }
    search.oninput = filter;
    search.onblur = filter;
    function create(device) {
        const row = document.createElement('details');
        row.innerHTML = `<summary><span class="icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg></span>
            <span class="identity"><strong></strong><small></small></span></summary>
            <div class="info"><div class="tasks" hidden></div><div class="remote"></div><details class="metadata"><summary>Sync details</summary><p></p><p></p><p></p><div class="checks"></div><button type="button" hidden>Retry sync</button></details><div class="actions manage"><button type="button">Rename</button>
            <button type="button" class="danger">Sign out</button></div>
            <form hidden><input aria-label="Device name" maxlength="48" required><span></span>
            <button type="submit">Save</button><button type="button">Cancel</button></form></div>`;
        row.querySelector('.metadata button').onclick = () => refresh.click();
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
            input.value = row.dataset.name;
            form.querySelector('span').textContent = remove ? 'Sign out ' + input.value + '? You’ll need to sign in again there.' : '';
            submit.textContent = remove ? 'Sign out' : 'Save';
            submit.classList.toggle('danger', remove);
            input.setCustomValidity('');
            (remove ? form.lastElementChild : input).focus();
        }
        input.oninput = () => input.setCustomValidity(input.value.trim() ? '' : 'Enter a device name.');
        form.onkeydown = event => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                event.preventDefault();
                form.lastElementChild.click();
            }
        };
        rename.onclick = () => edit(false);
        revoke.onclick = () => edit(true);
        function closeEditor() {
            actions.hidden = false;
            form.hidden = true;
            if (row.hidden && !search.hidden) search.focus();
            else if (row.open) (input.disabled ? revoke : rename).focus();
        }
        form.lastElementChild.onclick = closeEditor;
        row.ontoggle = () => {
            if (!row.open && !form.hidden && !submit.disabled) closeEditor();
        };
        form.onsubmit = async event => {
            event.preventDefault();
            if (!active || (!input.disabled && !input.value.trim())) return;
            submit.disabled = form.lastElementChild.disabled = true;
            try {
                await active.request(input.disabled ? 'revoke' : 'rename', { id: device.id, name: input.value.trim() });
                if (row.isConnected) closeEditor();
                else if (panel?.host === host) refresh.focus();
            } catch { message.textContent = 'Could not update this device. Refresh and try again.'; }
            finally { submit.disabled = form.lastElementChild.disabled = false; }
        };
        rows.set(device.id, row);
        if (device.current) list.prepend(row);
        else list.append(row);
        return row;
    }
    function update(data, offline, at, local) {
        progress = local;
        last = data; failed = offline; received = at;
        message.textContent = offline ? 'Connection lost. Refresh to check your devices.' : !data ? 'Checking devices…' : '';
        if (!data) {
            if (offline) message.textContent = 'Could not load devices. Check your connection and refresh.';
            return;
        }
        if (!data.devices.length) message.textContent = 'No signed-in devices found.';
        for (const [id, row] of rows) {
            if (!data.devices.some(device => device.id === id)) { row.remove(); rows.delete(id); }
        }
        const current = data.devices.find(row => row.current);
        const session = { serverNow: Date.parse(data.now) + Date.now() - at, taskFiles: local?.taskFiles || [], saveFile: active?.saveFile, read: active?.read, signal: active?.signal, id: current?.id, link: active?.link, chats: local?.chats || [], chatRevision: local?.chats.length + '/' + data.heads?.chats };
        const sorted = [...data.devices].sort((a, b) => Number(b.platform?.endsWith('desktop app')) - Number(a.platform?.endsWith('desktop app')));
        for (const device of sorted) {
            const row = rows.get(device.id) || create(device);
            const elapsed = session.serverNow - Date.parse(device.seen);
            const presence = offline || !Number.isFinite(elapsed) ? 'Status unavailable' : elapsed > 70000 ? 'Offline' : device.away ? 'Away' : 'Online';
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
                const broken = (device.failed?.[key] != null && device.failed[key] === data.heads[key]) || (current && progress.failures.has(key));
                const matched = device.versions?.[key] === data.heads[key] && Number.isFinite(checked)
                    && session.serverNow - checked < 120000;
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
            const sync = offline || presence === 'Offline' ? 'Sync details' :
                error ? 'Sync failed' : complete ? 'In sync' : device.current && progress?.pending.size ? 'Syncing…' : 'Sync pending';
            const ready = !offline && presence !== 'Offline' && Number.isFinite(elapsed);
            const fresh = ready && session.serverNow - Date.parse(device.desktop?.updated) < 55000;
            taskPanel(row.querySelector('.tasks'), device, fresh, session);
            remotePanel(row.querySelector('.remote'), device, ready, session, session.serverNow);
            const enabled = fresh && device.desktop.mode === 'ready' && (!device.current || session.link?.enabled);
            const runs = enabled && Array.isArray(device.desktop.runs) ? device.desktop.runs : [];
            const activity = runs.some(run => run.approval) ? 'Permission needed on desktop' :
                runs.some(run => !run.paused) ? 'Reply running' : runs.length ? 'Reply paused' :
                fresh && device.desktop.mode === 'locked' ? 'Locked' :
                enabled && device.desktop.tasksEnabled ? (device.current ? 'Remote tasks on' : 'Ready for tasks') : enabled ? 'Control on' : '';
            const status = presence === 'Offline' ? lastSeen(elapsed, device.seen) : presence;
            const labels = [device.current && 'This device', status, activity, sync === 'Sync failed' && sync].filter(Boolean);
            row.dataset.search = [device.name, device.platform, ...labels].join(' ').toLowerCase();
            row.querySelector('.icon').dataset.state = presence;
            row.querySelector('path').setAttribute('d', deviceIcon(device.platform));
            row.dataset.name = device.name;
            row.querySelector('strong').textContent = device.name === device.platform
                ? device.name.replace(/^(Desktop|Mobile) web · /, '') : device.name;
            row.querySelector('small').textContent = labels.join(' · ');
            const metadata = row.querySelector('.metadata');
            metadata.querySelector('button').hidden = !device.current || sync !== 'Sync failed';
            metadata.querySelector('summary').textContent = sync === 'Sync details' ? sync : 'Sync details · ' + sync;
            const [platform, seen, synced] = row.querySelectorAll('.metadata > p');
            platform.textContent = device.platform + (device.appVersion ? ' · v' + device.appVersion : '');
            seen.textContent = 'Last seen ' + date(device.seen);
            synced.textContent = Number.isFinite(oldest) ? 'Last full check ' + lastSync : lastSync;
        }
        filter();
    }
    function clear() {
        last = undefined;
        list.replaceChildren();
        rows.clear();
        search.value = '';
        filter();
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
