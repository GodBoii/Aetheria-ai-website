// Checkpoints describe cloud catalogues. File bytes and unopened transcripts stay on demand.
export const domains = ['chats', 'files', 'memory', 'preferences'];

async function catalogue(domain, read) {
    if (domain === 'preferences') {
        const setup = await read('/api/onboarding');
        const p = setup?.preferences;
        if (!Array.isArray(p?.goals) || typeof p.start !== 'string' || typeof p.responseStyle !== 'string') {
            throw new Error('Invalid preferences');
        }
        return setup;
    }
    if (domain === 'memory') {
        const rows = [];
        const seen = new Set();
        for (;;) {
            const result = await read('/api/memories?limit=500&offset=' + rows.length);
            if (!Array.isArray(result?.memories)) throw new Error('Invalid memory index');
            for (const item of result.memories) {
                if (!item.memory_id || seen.has(item.memory_id)) throw new Error('Incomplete memory index');
                seen.add(item.memory_id);
                rows.push(item);
            }
            if (result.memories.length < 500) return rows;
        }
    }
    const files = domain === 'files';
    const rows = [];
    const ids = new Set();
    const limit = files ? 500 : 100;
    let storage;
    for (;;) {
        const path = files ? '/api/user-files' : '/api/sessions';
        const result = await read(path + '?limit=' + limit + '&offset=' + rows.length);
        const page = files ? result?.files : result;
        if (!Array.isArray(page)) throw new Error('Invalid catalogue');
        for (const item of page) {
            const id = files ? item.id : item.session_id;
            if (!id || ids.has(id)) throw new Error('Catalogue changed during pagination');
            ids.add(id);
            rows.push(item);
        }
        if (files) storage = result.storage;
        if (page.length < limit) return files ? { files: rows, storage } : rows;
    }
}

export function createSync(owner, signal, adapter, request, render) {
    const cache = new Map();
    let chats = [];
    let taskFiles = [];
    const pending = new Set();
    const failures = new Set();
    const changes = new Set();
    let flushing = false;
    let busy = false;
    let latest;
    let nextCheck = 0;
    let retryAt = 0;
    const notify = event => {
        for (const domain of event.detail || []) if (domains.includes(domain)) changes.add(domain);
        void flush();
    };
    async function flush() {
        if (flushing || !changes.size || signal.aborted) return;
        flushing = true;
        const batch = [...changes];
        changes.clear();
        try {
            await request('invalidate', { domains: batch });
            if (changes.size) queueMicrotask(flush);
        } catch {
            batch.forEach(domain => changes.add(domain));
        } finally {
            flushing = false;
        }
    }
    window.addEventListener('account-write', notify, { signal });
    window.addEventListener('online', () => { retryAt = nextCheck = 0; void flush(); }, { signal });
    signal.addEventListener('abort', () => cache.clear(), { once: true });

    async function reconcile(data, action) {
        latest = data;
        if (action === 'heartbeat') void flush();
        if (busy || signal.aborted || !data.heads || !data.devices.some(row => row.current)) return;
        const now = Date.now();
        const check = action === 'heartbeat' && now >= nextCheck;
        const required = domains.filter(key => check || (failures.has(key)
            ? now >= retryAt : cache.get(key)?.version !== data.heads[key]));
        if (!required.length) return;
        busy = true;
        if (check) nextCheck = now + 60000;
        const versions = {};
        const discovered = [];
        for (const key of required) {
            versions[key] = data.heads[key];
            pending.add(key);
        }
        render();
        const timeout = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
        const read = path => adapter.read(owner, path, timeout);
        try {
            await Promise.all(required.map(async key => {
                try {
                    const value = await catalogue(key, read);
                    timeout.throwIfAborted();
                    if (latest.heads[key] !== versions[key]) return;
                    const previous = cache.get(key);
                    const fingerprint = JSON.stringify(key === 'preferences' ? value.preferences : value);
                    const changed = previous?.fingerprint !== fingerprint;
                    if (changed || previous.version !== versions[key] || failures.has(key)) {
                        await adapter.apply(owner, key, value, timeout);
                        timeout.throwIfAborted();
                        if (changed && previous?.version === versions[key]) discovered.push(key);
                    }
                    if (key === 'files') taskFiles = value.files.filter(file =>
                        file.tags?.some(tag => tag.startsWith('desktop-task:')));
                    if (key === 'chats') chats = value.map(({ session_id, session_title }) => ({ session_id, session_title }));
                    cache.set(key, { version: versions[key], fingerprint });
                    failures.delete(key);
                } catch {
                    failures.add(key);
                    retryAt = Date.now() + 15000;
                }
            }));
            if (signal.aborted) return;
            for (const key of required) {
                if (latest.heads[key] !== versions[key]) {
                    delete versions[key];
                    failures.delete(key);
                }
            }
            if (discovered.length) notify({ detail: discovered });
            if (Object.keys(versions).length) await request('checkpoint', { versions, failed: [...failures] });
        } catch {
            // A failed acknowledgement must be retried even after a successful local read.
            for (const key of required) { cache.delete(key); failures.add(key); }
            retryAt = Date.now() + 15000;
        } finally {
            busy = false;
            pending.clear();
            if (!signal.aborted) {
                render();
                if (latest !== data) void reconcile(latest, 'list');
            }
        }
    }
    return { reconcile, pending, failures, get chats() { return chats; }, get taskFiles() { return taskFiles; }, retry() { nextCheck = retryAt = 0; } };
}

export function nativeSync(auth, base, app, mobilePreferences) {
    return {
        async read(owner, path, signal, options = {}) {
            const session = await auth.getSession();
            if (session?.user.id !== owner) throw new Error('Account changed');
            const response = await fetch(base + path, {
                signal, cache: 'no-store', method: options.method || 'GET',
                headers: { Authorization: 'Bearer ' + session.access_token,
                    ...(options.body && { 'Content-Type': 'application/json' }) },
                body: options.body ? JSON.stringify(options.body) : undefined,
            });
            if (!response.ok) throw new Error('Cloud data unavailable');
            return options.binary ? response.blob() : response.json();
        },
        async apply(owner, key, value, signal) {
            signal.throwIfAborted();
            if (key === 'preferences') {
                if (mobilePreferences) mobilePreferences(owner, value.preferences);
                else window.AetheriaOnboarding.syncPreferences(owner, value);
            } else if (key === 'memory') {
                app.memoriesCache = value;
                if (mobilePreferences) {
                    if (document.querySelector('#memory-panel:not(.hidden)')) app._renderMemoryCards();
                } else if (app.currentTab === 'memory') app.renderMemories(value);
            } else if (key === 'files') {
                if (mobilePreferences) {
                    const vault = app.deploySettingsManager;
                    const scope = await vault.fileAccount();
                    signal.throwIfAborted();
                    await vault.applyCloudFiles(value, scope, signal);
                } else {
                    await app.vaultReady;
                    signal.throwIfAborted();
                    if (app.userFilesAccountId !== owner) throw new Error('Account changed');
                    app.userFilesVersion++;
                    app.userFilesCache = value.files;
                    app.userFilesStorage = value.storage;
                    app.userFilesLoadedAt = Date.now();
                    if (app.currentTab === 'database') {
                        app._renderVaultStorage();
                        app.renderUserFiles(value.files);
                    }
                }
            } else {
                const history = window.contextHandler;
                if (!history) throw new Error('History unavailable');
                const id = mobilePreferences ? document.querySelector('[data-viewing-past-session]')?.dataset.pastSessionId :
                    history.currentHistorySessionId;
                if (history.isWindowOpen) {
                    const archived = history.elements.archiveToggle?.getAttribute('aria-expanded') === 'true';
                    await history.forceRefreshSessions();
                    signal.throwIfAborted();
                    if (archived) await history.loadArchive();
                    signal.throwIfAborted();
                    if (history.loadingState === 'error') throw new Error('History unavailable');
                } else if (mobilePreferences) history.invalidateCache();
                else history.sessionsChanged = true;
                if (!id || history.liveHistoryMount) {
                    const chat = mobilePreferences ? window.chat : window.chatModule;
                    const current = window.currentConversationId;
                    if (current && value.some(row => row.session_id === current)) {
                        await chat?.syncSavedTurns?.(current, signal);
                    }
                    return;
                }
                if (mobilePreferences) {
                    if (document.querySelector('[data-viewing-past-session]')?.dataset.pastSessionId !== id) return;
                    const item = value.find(row => row.session_id === id);
                    if (item) await history.showSessionDetails(id, null, { ...item, title: item.session_title });
                    else history.exitPastSessionView();
                } else if (history.currentHistorySessionId === id && document.querySelector('#session-history-viewer')?.getClientRects().length
                    && !document.querySelector('#history-reply-form textarea')?.value) {
                    await history.showSessionDetails(id);
                }
            }
        },
    };
}
