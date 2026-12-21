import { newClip } from './video-timeline.mjs';
import { validTracks } from './video-tracks.mjs';

export async function draftStore(scope, blob) {
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    const digest = new Uint8Array(hash);
    const key = JSON.stringify([scope, ...digest]);
    const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('creation-video-drafts', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('cuts');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    function transaction(mode, operation) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('cuts', mode);
            const request = operation(tx.objectStore('cuts'));
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = () => reject(tx.error);
        });
    }
    // Undefined means no draft. Older drafts have no revision and compare as null.
    let revision;
    const version = draft => draft ? draft.revision ?? null : undefined;
    function save(draft) {
        const next = draft && crypto.randomUUID();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('cuts', 'readwrite');
            const store = tx.objectStore('cuts');
            const current = store.get(key);
            current.onsuccess = () => {
                if (version(current.result) !== revision) {
                    reject(Error('Another editor changed this draft. Export your edits before reopening the video.'));
                    tx.abort();
                    return;
                }
                if (draft) store.put({ ...draft, revision: next }, key);
                else store.delete(key);
            };
            tx.oncomplete = () => { revision = next; resolve(); };
            tx.onabort = () => reject(tx.error);
        });
    }
    return {
        multipleDrafts: false,
        async read() {
            const draft = await transaction('readonly', store => store.get(key));
            revision = version(draft);
            if (draft) return draft;
            const [user, kind] = JSON.parse(scope);
            if (kind !== 'local-chat') return;

            // Claim a single pre-chat draft once. Never search other chats' scoped keys.
            const keys = await transaction('readonly', store => store.getAllKeys());
            const matches = keys.filter(candidate => {
                try {
                    const [oldScope, ...bytes] = JSON.parse(candidate);
                    const [owner, source] = JSON.parse(oldScope);
                    return owner === user && source === 'local'
                        && bytes.length === digest.length && digest.every((byte, i) => byte === bytes[i]);
                } catch {
                    return false;
                }
            });
            this.multipleDrafts = matches.length > 1;
            if (matches.length !== 1) return;
            const migrated = await transaction('readwrite', store => {
                const previous = store.get(matches[0]);
                previous.onsuccess = () => {
                    if (!previous.result) return;
                    store.add(previous.result, key);
                    store.delete(matches[0]);
                };
                return previous;
            });
            revision = version(migrated);
            return migrated;
        },
        write(project, assets) {
            const ids = new Set(project.clips.map(c => c.source));
            for (const track of project.tracks) ids.add(track.source);
            if (project.music) ids.add(project.music.source);
            ids.delete('original');
            const files = Array.from(ids, id => [id, assets.get(id).blob]);
            return save({ project: structuredClone(project), files });
        },
        clear: () => save(),
        close: () => db.close(),
    };
}

export function validProject(project, assets) {
    if (!Array.isArray(project?.clips) || !project.clips.length ||
        !['0', String(16 / 9), String(9 / 16), '1', '0.8'].includes(project.ratio)) return false;
    if (!validTracks(project, assets)) return false;
    const m = project.music;
    if (m && (!assets.get(m.source)?.audio || ![m.in, m.start, m.volume].every(n => Number.isFinite(n) && n >= 0)
        || m.volume > 2 || m.in >= assets.get(m.source).end)) return false;
    const fields = Object.keys(newClip('', 1)).filter(k => typeof newClip('', 1)[k] === 'number');
    return project.clips.every(c => (assets.get(c.source)?.track || assets.get(c.source)?.still) && fields.every(k => Number.isFinite(c[k]))
        && c.in >= 0 && c.out > c.in && c.out <= assets.get(c.source).end
        && (!c.endFrame || [c.endFrame.x, c.endFrame.y, c.endFrame.scale].every(Number.isFinite))
        && c.speed >= .25 && c.speed <= 4 && c.volume >= 0 && c.volume <= 2
        && c.fadeIn >= 0 && c.fadeOut >= 0 && Array.isArray(c.titles)
        && c.titles.every(t => typeof t.text === 'string' && /^#[0-9a-f]{6}$/i.test(t.color)
            && [t.x, t.y, t.start, t.end, t.size].every(Number.isFinite)
            && (!t.path || (Array.isArray(t.path) && t.path.every(p =>
                Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))))));
}
