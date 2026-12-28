import { clamp, dimensions, duration, frame, lengthOf, indexTimeline, newClip, split, splitFades } from './video-timeline.mjs';
import { openMedia, mix, encode } from './video-render.mjs';
import { draftStore, validProject } from './video-draft.mjs';
import { markup, inspector, panels, icon } from './video-controls.mjs';
import { attachCaptions, parseCaptions, subtitles } from './video-captions.mjs';

import { makeTrack, switchAngle, sourceAt } from './video-tracks.mjs';
import { selectedTrack, trackLanes } from './video-track-controls.mjs';
import { videoMonitor } from './video-monitor.mjs';
import { mountTargets, motionSelection } from './video-targets.mjs';

import { clock, rulerStep, snapTime, viewport, visibleObjects, hitTest, outline } from './video-workspace.mjs';

export async function mountEditor(root, { blob, scope, name, save, signal, request }) {
    const assets = new Map();
    const original = await openMedia(blob, name, false, signal);
    assets.set('original', original);
    const fresh = () => ({ clips: [newClip('original', original.end)], ratio: '0', music: null, tracks: [], cuts: [] });
    let project = fresh();
    let store;
    let warning = '';
    let recovery = false;
    const restore = new AbortController();
    try {
        store = await draftStore(scope, blob);
        const draft = await store.read();
        if (store.multipleDrafts) warning = 'Several older edits match this video. Started a new draft and kept the older edits.';
        if (draft) {
            draft.project.tracks ??= [];
            draft.project.cuts ??= [];
            for (const [id, file] of draft.files) {
                if (typeof id !== 'string' || id === 'original' || !(file instanceof Blob)) throw Error('Invalid import');
                assets.set(id, await openMedia(file, file.name, draft.project.music?.source === id ||
                    draft.project.tracks.some(t => t.kind === 'audio' && t.source === id), AbortSignal.any([signal, restore.signal])));
            }
            if (!validProject(draft.project, assets)) throw Error('Invalid edit list');
            project = draft.project;
        }
    } catch (error) {
        restore.abort();
        assets.clear();
        assets.set('original', original);
        recovery = Boolean(store);
        warning = recovery ? 'Cannot open this draft. Delete local draft to enable saving again. ' + error.message
            : 'Local draft unavailable. Edits will only last this session. ' + error.message;
    }
    if (signal.aborted) {
        store?.close();
        return;
    }
    root.innerHTML = markup;
    root.tabIndex = 0;
    const $ = selector => root.querySelector(selector);
    const button = key => $(`[data-action="${key}"]`);
    const canvas = $('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    const track = $('.ve-track');
    const seek = $('.ve-track input');
    const playhead = $('.ve-line');
    const elapsed = $('output');
    const grid = button('grid');
    const left = button('left');
    const right = button('right');
    const remove = button('remove');
    const splitButton = button('split');
    const clipList = $('.ve-clips');
    // Give the encoder a head start once the user edits or approaches Export.
    // A failed preload must not prevent a fresh request from the export action.
    let preparingExport = false;
    function prepareExport() {
        if (preparingExport || navigator.connection?.saveData) return;
        preparingExport = true;
        void import('./video-export.mjs').catch(() => { preparingExport = false; });
    }
    button('export').addEventListener('pointerenter', prepareExport, { signal });
    button('export').addEventListener('focus', prepareExport, { signal });
    const zoom = $('.ve-tools input');
    const message = $('.ve-message');
    const status = $('small');
    const options = { fps: '30', limit: '1920', motion: motionSelection(), track: null };
    const undo = [];
    const redo = [];
    let time = 0;
    const scroll = $('.ve-scroll');
    const guides = $('.ve-guides');
    const selection = $('.ve-selection');
    let selectedTitle;
    for (const key of ['grid', 'focus', 'snap']) button(key).ariaPressed = String(key === 'snap');
    let panel = 'Clip';
    let playing = false;
    let playback = 0;
    let audio;
    let stopMix;
    let animation;
    const monitor = videoMonitor(root, ctx, assets, signal, paint, error => { pause(); message.textContent = error; });
    let lastControl;
    let exporting;
    let importing = false;
    let drag;
    let dragFrame;
    function flushDrag() {
        if (dragFrame === undefined) return;
        cancelAnimationFrame(dragFrame);
        dragFrame = undefined;
        if (drag.edge) timeline();
        if (drag.target) paint();
        else position();
    }
    function scheduleDrag() {
        dragFrame ??= requestAnimationFrame(flushDrag);
    }
    let pendingSave;
    let revision = 0;
    let timing;
    const current = () => timing.locate(time);
    const total = () => timing.duration;
    status.textContent = store && !recovery ? 'Local draft' : 'Session only';
    message.textContent = warning;

    function pause() {
        if (!playing && !stopMix) {
            monitor.pause();
            return;
        }
        playing = false;
        cancelAnimationFrame(animation);
        monitor.pause();
        stopMix?.();
        stopMix = null;
        button('play').innerHTML = icon('play');
        decorate();
    }
    signal.addEventListener('abort', () => {
        cancelAnimationFrame(dragFrame);
        dragFrame = undefined;
        pause();
        exporting?.abort();
        if (audio) void audio.close();
        flushSave();
        store?.close();
    }, { once: true });
    window.addEventListener('pagehide', flushSave, { signal });

    const objects = () => visibleObjects(ctx, assets, project, time, current());
    function selectedObject() {
        if (panel === 'Text') return selectedTitle;
        if (panel === 'Tracks') return selectedTrack(project, options);
        if (panel === 'Frame') return current().clip;
    }
    function decorate() {
        const showGrid = grid.ariaPressed === 'true';
        const target = !playing && selectedObject();
        if (!showGrid && !target) {
            if (!guides.hidden) guides.hidden = true;
            if (!selection.hidden) selection.hidden = true;
            return;
        }
        const view = viewport(canvas);
        outline(guides, view, showGrid && { x: .5, y: .5, w: 1, h: 1 });
        outline(selection, view, target && objects().find(o => o.target === target));
    }

    function paint() {
        decorate();
        const { clip, sourceTime } = current();
        monitor.paint(project, time, clip, sourceTime, panel, options.motion);
    }

    let editingLayer;
    function position(refreshFields = true) {
        const { clip, sourceTime, index } = current();
        // Read geometry before changing the timeline so playback doesn't force a second layout.
        const fraction = time / total();
        const x = fraction * track.clientWidth;
        const scrollLeft = scroll.scrollLeft;
        const width = scroll.clientWidth;
        monitor.sync(project, time, clip, sourceTime, panel, playing);
        const label = clock(time) + ' / ' + clock(total());
        if (elapsed.textContent !== label) elapsed.textContent = label;
        seek.value = time;
        playhead.style.left = fraction * 100 + '%';
        const selected = clipList.children[index];
        if (selected && !selected.hasAttribute('aria-current')) {
            $('.ve-clips [aria-current]')?.removeAttribute('aria-current');
            selected.setAttribute('aria-current', 'true');
            if (refreshFields) fields();
        }
        monitor.paint(project, time, clip, sourceTime, panel, options.motion);
        decorate();
        if (!drag && (x < scrollLeft || x > scrollLeft + width)) {
            scroll.scrollLeft = x - width / 3;
        }
        const layer = panel === 'Tracks' && selectedTrack(project, options);
        const target = layer || clip;
        const at = layer ? sourceAt(layer, time) : sourceTime;
        left.disabled = !!layer || index === 0;
        right.disabled = !!layer || index === project.clips.length - 1;
        remove.disabled = !layer && project.clips.length === 1;
        splitButton.disabled = at === null || Math.min(at - target.in, target.out - at) < frame - 1e-8;
        if (editingLayer !== Boolean(layer)) {
            editingLayer = Boolean(layer);
            const suffix = layer ? ' selected track' : ' main clip';
            splitButton.title = 'Split' + suffix;
            button('copy').title = 'Duplicate' + suffix;
            remove.title = 'Delete' + suffix;
        }
    }

    function jump(value) {
        pause();
        time = clamp(value, 0, total());
        position();
    }

    async function play() {
        if (playing) return pause();
        if (time >= total()) time = 0;
        audio ??= new AudioContext();
        playing = true;
        const attempt = ++playback;
        try {
            await audio.resume();
            if (attempt !== playback || !playing || signal.aborted) return;
            const start = audio.currentTime - time;
            stopMix = mix(audio, project, assets, time);
            button('play').innerHTML = icon('pause');
            function tick() {
                if (!playing) return;
                time = Math.min(total(), audio.currentTime - start);
                if (time >= total()) pause();
                position();
                if (playing) animation = requestAnimationFrame(tick);
            }
            tick();
        } catch (error) { if (attempt === playback && playing) { pause(); message.textContent = error.message; } }
    }

    function highlight(animate) {
        const active = button(panel);
        const bar = $('.ve-panels');
        const pill = bar.querySelector('.t-tabs-pill');
        if (!animate) pill.style.transition = 'none';
        pill.style.transform = `translate(${active.offsetLeft}px,${active.offsetTop}px)`;
        pill.style.width = active.offsetWidth + 'px';
        pill.style.height = active.offsetHeight + 'px';
        if (!animate) {
            void pill.offsetWidth;
            pill.style.transition = '';
        }
        if (active.offsetLeft < bar.scrollLeft || active.offsetLeft + active.offsetWidth > bar.scrollLeft + bar.clientWidth) {
            bar.scrollLeft = active.offsetLeft - (bar.clientWidth-active.offsetWidth)/2;
        }
        if (active.offsetTop < bar.scrollTop || active.offsetTop + active.offsetHeight > bar.scrollTop + bar.clientHeight) {
            bar.scrollTop = active.offsetTop - (bar.clientHeight-active.offsetHeight)/2;
        }
    }

    function fields() {
        const { clip } = current();
        canvas.classList.toggle('movable', panel !== 'Cameras');
        canvas.title = panel === 'Motion' ? 'Place tracking target' : panel === 'Cameras' ? '' :
            'Drag the picture, a title or an overlay to move it';
        const changed = root.dataset.panel !== panel;
        root.dataset.panel = panel;
        for (const p of panels) {
            button(p).classList.add('t-tab');
            button(p).setAttribute('aria-pressed', String(p === panel));
        }
        highlight(changed);
        const names = { Clip: 'Timing', Frame: 'Transform', Color: 'Color adjustments', Text: 'Titles & captions',
            Tracks: 'Layers', Motion: 'Motion tracking', Cameras: 'Multicam', Audio: 'Audio mix', Output: 'Export settings' };
        $('.ve-inspector-title').textContent = names[panel];
        if (changed) {
            $('.ve-fields').scrollTop = 0;
            if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
                $('.ve-fields').animate([{ opacity: .35, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
                    { duration: 210, easing: 'cubic-bezier(.22,1,.36,1)' });
            }
        }
        inspector($('.ve-fields'), panel, clip, assets.get(clip.source), project, assets, edit, action, options);
    }

    function captions() {
        const lane = $('.ve-cues');
        lane.replaceChildren();
        const rows = [];
        let offset = 0;
        const seconds = total();
        for (const clip of project.clips) {
            for (const [i, title] of clip.titles.entries()) {
                if (title.end <= clip.in || title.start >= clip.out) continue;
                const start = offset + (Math.max(clip.in, title.start) - clip.in) / clip.speed;
                const end = offset + (Math.min(clip.out, title.end) - clip.in) / clip.speed;
                const cue = document.createElement('button');
                cue.type = 'button';
                cue.textContent = cue.title = title.text || 'Text';
                cue.style.left = start / seconds * 100 + '%';
                cue.style.width = (end - start) / seconds * 100 + '%';
                let row = rows.findIndex(last => last <= start);
                if (row < 0) row = rows.length;
                rows[row] = end;
                cue.style.top = row * 25 + 'px';
                cue.onclick = () => {
                    jump((start + end) / 2);
                    selectedTitle = title;
                    action('Text');
                    $('.ve-fields').querySelectorAll('textarea')[i]?.focus();
                };
                lane.append(cue);
            }
            offset += lengthOf(clip);
        }
        lane.style.height = rows.length * 25 + 'px';
    }
    function layers() {
        const select = track => {
            options.track = track.source;
            panel = 'Tracks';
            jump(Math.min(track.start, total()));
            fields();
            layers();
        };
        trackLanes($('.ve-layers'), project, assets, panel === 'Tracks' && selectedTrack(project, options), select,
            (track, start) => {
                checkpoint();
                track.start = start;
                select(track);
                persist();
            }, at => { panel = 'Cameras'; jump(at); fields(); paint(); });
    }
    const tiles = [];
    function timeline(zoomOnly = false) {
        if (!zoomOnly) {
            layers();
            captions();
            $('.ve-clips [aria-current]')?.removeAttribute('aria-current');
        }
        const clips = $('.ve-clips');
        while (tiles.length > project.clips.length) tiles.pop().tile.remove();
        track.style.width = Number(zoom.value) * 100 + '%';
        const trackWidth = track.clientWidth;
        const step = rulerStep(total(), trackWidth);
        const ticks = Math.max(1, Math.ceil(total() / step));
        const ruler = $('.ve-ruler');
        ruler.style.backgroundSize = step / total() * 20 + '% 5px';
        ruler.replaceChildren(...Array.from({ length: ticks }, (_, i) => {
            const label = document.createElement('span');
            label.style.left = i * step / total() * 100 + '%';
            label.textContent = clock(i * step);
            return label;
        }));
        seek.max = total();
        for (const [i, clip] of project.clips.entries()) {
            const asset = assets.get(clip.source);
            if (!tiles[i]) {
                const tile = document.createElement('button');
                tile.type = 'button';
                tile.dataset.index = i;
                tile.innerHTML = '<i data-edge="in"></i><span></span><canvas></canvas><b></b><i data-edge="out"></i>';
                tile.onclick = e => {
                    if (!e.detail) jump(timing.start(i));
                };
                tiles.push({ tile, strip: tile.querySelector('canvas'), wave: tile.querySelector('b') });
                clips.append(tile);
            }
            const entry = tiles[i];
            const { tile, strip, wave } = entry;
            const fraction = lengthOf(clip) / total();
            if (!zoomOnly) {
                tile.style.width = fraction * 100 + '%';
                tile.title = `${i + 1} · ${asset.name} · ${clock(lengthOf(clip))}`;
                tile.setAttribute('aria-label', tile.title);
                const grip = tile.querySelector('span');
                grip.title = 'Drag to reorder clip';
                grip.textContent = `${i + 1}   ${asset.name}   ·   ${clock(lengthOf(clip))}`;
            }
            const count = clamp(Math.round(trackWidth * fraction / 88), 1, 128);
            if (entry.asset === asset && entry.from === clip.in && entry.to === clip.out && entry.count === count) continue;
            Object.assign(entry, { asset, from: clip.in, to: clip.out, count });
            strip.width = count * 96;
            strip.height = 54;
            const context = strip.getContext('2d');
            for (let j = 0; j < count; j++) {
                const center = clip.in + (j + .5) / count * (clip.out - clip.in);
                const cell = asset.still ? 0 : Math.floor(center / asset.end * 10);
                context.drawImage(asset.strip, cell * 96, 0, 96, 54, j * 96, 0, 96, 54);
            }
            wave.hidden = !asset.wave;
            wave.style.backgroundImage = asset.wave ? 'url(' + asset.wave + ')' : '';
            if (asset.wave) {
                wave.style.backgroundSize = asset.end / (clip.out - clip.in) * 100 + '% 100%';
                wave.style.backgroundPositionX = clip.in / (asset.end - clip.out + clip.in || 1) * 100 + '%';
            }
        }
        const music = $('.ve-music');
        const m = project.music;
        music.hidden = !m || m.start >= total();
        if (!music.hidden) {
            const asset = assets.get(m.source);
            const seconds = Math.min(total() - m.start, asset.end - m.in);
            music.style.marginLeft = m.start / total() * 100 + '%';
            music.style.width = seconds / total() * 100 + '%';
            music.style.backgroundImage = 'url(' + asset.wave + ')';
            music.style.backgroundSize = asset.end / seconds * 100 + '% 100%';
            music.style.backgroundPositionX = m.in / (asset.end - seconds || 1) * 100 + '%';
        }
    }

    function render(refreshFields = true) {
        timing = indexTimeline(project.clips);
        time = clamp(time, 0, total());
        $('select').value = project.ratio;
        const [width, height] = dimensions(project.ratio, original.width, original.height, 1280);
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        button('undo').disabled = !undo.length;
        button('redo').disabled = !redo.length;
        timeline();
        position(refreshFields);
    }
    function checkpoint(control, keepPlaying = false) {
        if (!keepPlaying) pause();
        prepareExport();
        if (!control || control !== lastControl) {
            undo.push({ project: structuredClone(project), time });
            if (undo.length > 60) undo.shift();
            redo.length = 0;
        }
        lastControl = control;
        button('undo').disabled = false;
        button('redo').disabled = true;
    }
    function flushSave() {
        if (!pendingSave) return;
        clearTimeout(pendingSave);
        pendingSave = null;
        const saving = revision;
        store.write(project, assets).then(() => {
            if (revision === saving) status.textContent = 'Saved locally';
        }, error => {
            if (revision !== saving) return;
            status.textContent = 'Unsaved';
            message.textContent = 'Draft save failed. ' + error.message;
        });
    }
    function persist(defer = false) {
        if (!store || recovery) return;
        revision++;
        status.textContent = 'Saving…';
        clearTimeout(pendingSave);
        pendingSave = setTimeout(flushSave, 240);
        if (!defer) flushSave();
    }
    function setField(target, key, value) {
        if (key === 'fadeIn' || key === 'fadeOut') {
            delete target.fadePeak;
            delete target[key === 'fadeIn' ? 'fadeStart' : 'fadeEnd'];
        }
        target[key] = value;
    }

    function edit(target, key, value, input) {
        if (target === options) { target[key] = value; return; }
        if (options.motion.targets.includes(target)) {
            options.motion.placed = true;
            target[key] = value;
            paint();
            return;
        }
        if (project.tracks.includes(target)) {
            checkpoint(input);
            if (target.kind === 'camera') delete target.sync;
            setField(target, key, value);
            if (['start', 'in', 'out'].includes(key)) {
                if (target.kind !== 'camera') time = Math.min(target.start, total());
                fields();
            }
            layers();
            position(false);
            persist(true);
            return;
        }
        const { start, clip, sourceTime } = current();
        checkpoint(input);
        setField(target, key, value);
        if (target === clip && ['in', 'out', 'speed'].includes(key)) {
            time = start + clamp((sourceTime - clip.in) / clip.speed, 0, Math.max(0, lengthOf(clip) - .0001));
            if (key === 'in') time = start;
            if (key === 'out') time = start + Math.max(0, lengthOf(clip) - frame);
            render(key !== 'speed');
        } else {
            if (target === project.music) { timeline(); position(false); }
            if (key === 'start' || key === 'end') fields();
            if (['text', 'start', 'end'].includes(key)) captions();
            paint();
        }
        persist(Boolean(input));
    }
    root.addEventListener('change', () => { lastControl = null; flushSave(); });
    const resize = new ResizeObserver(() => { if (root.clientWidth && !drag) { highlight(false); timeline(true); position(false); } });
    resize.observe(scroll);
    resize.observe(canvas);
    resize.observe($('.ve-panels'));
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });

    async function runJob(label, work) {
        exporting = new AbortController();
        const progress = $('.ve-progress');
        progress.hidden = false;
        $('.ve-progress span').textContent = label;
        $('progress').value = 0;
        for (const el of root.children) if (el !== progress) el.inert = true;
        try {
            await work(value => { $('progress').value = value; }, exporting.signal);
        } catch (error) {
            message.textContent = exporting.signal.aborted ? 'Canceled.' : label + ' failed. ' + error.message;
        } finally {
            exporting = null;
            progress.hidden = true;
            for (const el of root.children) el.inert = false;
        }
    }

    async function renderFile(progress, signal) {
        const result = await encode(project, assets, Number(options.limit), Number(options.fps), progress, signal);
        signal.throwIfAborted();
        const saved = await save(name.replace(/\.[^.]+$/, '') + '-edited.' + result.extension, result.blob);
        message.textContent = saved ? 'Download started · ' + result.extension.toUpperCase() : 'Save canceled.';
    }

    async function analyze(key, progress, signal) {
        const { clip, sourceTime } = current();
        const asset = assets.get(clip.source);
        const { trackTargets, transcribeClip } = await import('./video-analysis.mjs');
        signal.throwIfAborted();
        if (key === 'follow') {
            const results = await trackTargets(asset, clip, project.ratio, original, sourceTime, options.motion.targets, progress, signal);
            signal.throwIfAborted();
            checkpoint();
            const titles = [];
            const stopped = [];
            results.forEach(({ target, path, lost }, i) => {
                if (lost) stopped.push(i+1);
                if (path.length < 2) return;
                titles.push({ text: results.length === 1 ? 'Tracked title' : (target.w ? 'Object ' : 'Point ') + (i+1),
                    path, start: sourceTime, end: lost ? Math.min(clip.out,path.at(-1)[0]+1/15) : clip.out,
                    color: '#ffffff', size: 6, x: target.x, y: Math.max(5,target.y-(target.h||0)/2-8) });
            });
            clip.titles.unshift(...titles);
            message.textContent = titles.length + ' attached.' + (stopped.length ? ' Lost target ' + stopped.join(', ') : ' Drag the text to adjust its offset.');
            options.motion = motionSelection();
        } else {
            const cues = await transcribeClip(asset.audio, clip, progress, signal, request);
            signal.throwIfAborted();
            checkpoint();
            clip.titles = [...cues, ...clip.titles.filter(t => !t.automatic)];
            message.textContent = cues.length + (cues.some(c => c.estimated)
                ? ' captions added with estimated timing. Review before exporting.' : ' captions added. Review before exporting.');
        }
        panel = 'Text';
        render();
        persist();
    }

    let importKind;
    const picker = $('input[type=file]');
    picker.onchange = async () => {
        const files = Array.from(picker.files);
        if (!files.length) return;
        importing = true;
        picker.setAttribute('aria-busy', 'true');
        status.textContent = 'Importing…';
        const batch = new AbortController();
        const batchSignal = AbortSignal.any([batch.signal, signal]);
        const imported = new Map();
        let committed = false;
        try {
            if (picker.accept === '.srt') {
                const bytes = await files[0].arrayBuffer();
                let subtitles;
                try {
                    subtitles = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
                } catch {
                    throw Error('Cannot read these subtitles. Save the SRT file as UTF-8 and try again.');
                }
                const cues = parseCaptions(subtitles);
                const clips = structuredClone(project.clips);
                if (!attachCaptions(clips, cues)) throw Error('No subtitles overlap this timeline.');
                checkpoint();
                project.clips = clips;
                status.textContent = 'Session only';
                render();
                persist();
                return;
            }
            const items = [];
            for (const file of files) {
                const id = crypto.randomUUID();
                const audioOnly = !picker.multiple || importKind === 'sound';
                const asset = await openMedia(file, file.name, audioOnly, batchSignal);
                imported.set(id, asset);
                items.push(newClip(id, asset.still ? 5 : asset.end));
            }
            signal.throwIfAborted();
            for (const [id, asset] of imported) assets.set(id, asset);
            if (['overlay','sound','angle'].includes(importKind)) {
                const kind = { overlay: 'overlay', sound: 'audio', angle: 'camera' }[importKind];
                const tracks = items.map(item => makeTrack(item.source, assets.get(item.source), kind, time >= total() ? 0 : time));
                if (kind === 'camera' && project.clips.some(c => c.speed === 1 && assets.get(c.source).audio)) {
                    status.textContent = 'Matching sound…';
                    const { syncAngles, applyAlignment } = await import('./video-sync.mjs');
                    signal.throwIfAborted();
                    const results = await syncAngles(project, assets, () => {}, signal, tracks);
                    signal.throwIfAborted();
                    applyAlignment(results);
                }
                checkpoint();
                if (time >= total()) time = 0;
                project.tracks.push(...tracks);
                if (kind !== 'camera') options.track = tracks.at(-1).source;
            } else if (picker.multiple) {
                checkpoint();
                time = total();
                project.clips.push(...items);
            } else {
                checkpoint();
                project.music = { source: items[0].source, start: 0, in: 0, volume: .4 };
            }
            committed = true;
            status.textContent = 'Session only';
            render();
            persist();
        } catch (error) {
            if (!committed) {
                for (const id of imported.keys()) assets.delete(id);
                batch.abort();
            }
            status.textContent = 'Import failed';
            message.textContent = error.message;
        } finally {
            picker.value = '';
            importKind = null;
            importing = false;
            picker.removeAttribute('aria-busy');
        }
    };

    function action(key) {
        if (key === 'cancel') return exporting?.abort();
        if (exporting || importing || drag || button(key)?.disabled) return;
        message.textContent = '';
        if (['grid', 'focus', 'snap'].includes(key)) {
            const active = button(key).ariaPressed !== 'true';
            button(key).ariaPressed = String(active);
            if (key === 'focus') root.classList.toggle('ve-focus', active);
            decorate();
            return;
        }
        if (key === 'fit') {
            zoom.value = 1;
            zoom.oninput();
            return;
        }
        if (key === 'play') return void play();
        if (key.startsWith('cut:')) {
            const cameras = [null, ...project.tracks.filter(t => t.kind === 'camera')];
            const angle = cameras[Number(key.slice(4))];
            if (angle === undefined || (angle && sourceAt(angle, time) === null)) {
                message.textContent = 'This angle is unavailable at the playhead.';
                return;
            }
            checkpoint(null, true);
            switchAngle(project, angle?.source ?? null, time);
            layers();
            fields();
            position(false);
            persist();
            root.focus({ preventScroll: true });
            return;
        }
        pause();
        if (key.startsWith('selectTrack:')) {
            options.track = key.slice(12);
            jump(selectedTrack(project, options).start);
            fields();
            layers();
            return;
        }
        if (panels.includes(key)) {
            panel = key;
            if (panel === 'Output') prepareExport();
            fields();
            $('.ve-fields').scrollTop = 0;
            layers();
            position(false);
            return;
        }
        if (key === 'back' || key === 'next') return jump(time + (key === 'back' ? -frame : frame));
        if (key === 'export') return void runJob('Export', renderFile);
        if (key === 'sync') return void runJob('Aligning waveforms', async (progress, signal) => {
            const { syncAngles, applyAlignment } = await import('./video-sync.mjs');
            signal.throwIfAborted();
            const results = await syncAngles(project, assets, progress, signal);
            signal.throwIfAborted();
            checkpoint();
            const count = applyAlignment(results);
            render();
            persist();
            message.textContent = count + ' of ' + results.length + ' cameras aligned. ' +
                (count === results.length ? 'Preview the cut or undo to restore offsets.' : 'Check audio and adjust unmatched angles manually.');
        });
        if (['pointMode','boxMode','removeTarget','newTarget'].includes(key) || key.startsWith('target:')) {
            const m = options.motion;
            if (key.startsWith('target:')) m.active = Number(key.slice(7));
            else if (key === 'newTarget') {
                const target = m.box ? { x: 50, y: 50, w: 20, h: 20 } : { x: 50, y: 50 };
                if (!m.placed && m.box) m.targets[0] = target;
                else m.active = m.targets.push(target)-1;
                m.placed = true;
            } else if (key === 'removeTarget') {
                m.targets.splice(m.active,1);
                m.active = 0;
                if (!m.targets.length) options.motion = motionSelection();
            } else m.box = key === 'boxMode';
            fields();
            paint();
            return;
        }
        if (key === 'follow' || key === 'transcribe') {
            return void runJob(key === 'follow' ? 'Tracking' : 'Transcription',
                (progress, signal) => analyze(key, progress, signal)).then(() => {
                    if (key === 'follow' && panel === 'Text') $('textarea')?.select();
                });
        }
        if (key === 'saveSrt') {
            const text = subtitles(project.clips);
            if (!text) { message.textContent = 'Add timed text before exporting subtitles.'; return; }
            save(name.replace(/\.[^.]+$/, '') + '.srt', new Blob([text], { type: 'text/plain;charset=utf-8' }))
                .catch(error => { message.textContent = error.message; });
            return;
        }
        if (['add','music','importSrt','angle','overlay','sound'].includes(key)) {
            importKind = key;
            picker.multiple = ['add','angle','overlay','sound'].includes(key);
            picker.accept = key === 'angle' ? 'video/*' : ['music','sound'].includes(key) ? 'audio/*'
                : key === 'importSrt' ? '.srt' : 'video/*,image/png,image/jpeg,image/webp';
            picker.click();
            return;
        }
        if (key === 'clear') {
            if (!store) { message.textContent = 'Draft storage unavailable.'; return; }
            clearTimeout(pendingSave);
            pendingSave = null;
            const clearing = ++revision;
            store.clear().then(() => {
                recovery = false;
                if (revision === clearing) status.textContent = 'Draft deleted';
            }, error => {
                if (revision !== clearing) return;
                status.textContent = 'Delete failed';
                message.textContent = error.message;
            });
            return;
        }
        const { clips } = project;
        const { clip, index, start, sourceTime } = current();
        const activeLayer = panel === 'Tracks' && selectedTrack(project, options);
        if (activeLayer && ['split','copy','remove','trimStart','trimEnd'].includes(key)) {
            const at = sourceAt(activeLayer, time);
            if (!['copy','remove'].includes(key) && button('split').disabled) {
                message.textContent = 'Move the playhead inside this track.';
                return;
            }
            checkpoint();
            if (key === 'remove') project.tracks.splice(project.tracks.indexOf(activeLayer), 1);
            if (key === 'trimStart') Object.assign(activeLayer, { in: at, start: time });
            if (key === 'trimEnd') activeLayer.out = at;
            if (key === 'copy' || key === 'split') {
                const source = crypto.randomUUID();
                const asset = assets.get(activeLayer.source);
                const video = asset.video?.cloneNode();
                if (video) {
                    video.muted = true;
                    signal.addEventListener('abort', () => {
                        video.pause();
                        video.removeAttribute('src');
                        video.load();
                    }, { once: true });
                }
                assets.set(source, { ...asset, video });
                const next = { ...structuredClone(activeLayer), source };
                if (key === 'split') {
                    const [left, right] = splitFades(activeLayer, at);
                    Object.assign(next, { in: at, start: time }, right);
                    Object.assign(activeLayer, { out: at }, left);
                }
                project.tracks.splice(project.tracks.indexOf(activeLayer) + 1, 0, next);
                options.track = source;
            }
            render();
            persist();
            return;
        }
        if (key === 'trimStart' || key === 'trimEnd') {
            if (button('split').disabled) {
                message.textContent = 'Move the playhead inside the clip to trim it.';
                return;
            }
            edit(clip, key === 'trimStart' ? 'in' : 'out', sourceTime);
            return;
        }
        if (key === 'undo' || key === 'redo') {
            const [from, to] = key === 'undo' ? [undo, redo] : [redo, undo];
            to.push({ project, time });
            ({ project, time } = from.pop());
            lastControl = null;
        } else {
            checkpoint();
            const layer = selectedTrack(project, options);
            if (key === 'hideTrack') layer.hidden = !layer.hidden;
            if (key === 'muteTrack') layer.muted = !layer.muted;
            if (key === 'key') layer.key = !layer.key;
            if (key === 'raise' || key === 'lower') {
                const overlays = project.tracks.filter(t => t.kind === 'overlay');
                const other = overlays[overlays.indexOf(layer) + (key === 'raise' ? 1 : -1)];
                if (other) {
                    const a = project.tracks.indexOf(layer), b = project.tracks.indexOf(other);
                    [project.tracks[a], project.tracks[b]] = [other, layer];
                }
            }
            if (key.startsWith('drop:')) {
                const source = key.slice(5);
                project.tracks = project.tracks.filter(t => t.source !== source);
                project.cuts = project.cuts.filter(c => c.source !== source);
            }
            if (key === 'undoCut') {
                const i = project.cuts.findLastIndex(c => c.time <= time);
                if (i >= 0) project.cuts.splice(i, 1);
            }
            if (key.startsWith('untrack:')) delete clip.titles[Number(key.slice(8))].path;
            if (key === 'split') split(clips, time);
            if (key === 'copy') {
                clips.splice(index + 1, 0, structuredClone(clip));
                time = start + lengthOf(clip);
            }
            if (key === 'remove') {
                clips.splice(index, 1);
                time = Math.min(start, duration(clips) - .0001);
            }
            if (key === 'left' || key === 'right') {
                const dest = index + (key === 'left' ? -1 : 1);
                clips.splice(index, 1);
                clips.splice(dest, 0, clip);
                time = duration(clips.slice(0, dest));
            }
            if (key === 'rotate') clip.rotation = (clip.rotation + 90) % 360;
            if (key === 'mirror') clip.mirror = !clip.mirror;
            if (key === 'center') Object.assign(clip, { scale: 1, x: 0, y: 0, rotation: 0, mirror: false, endFrame: null });
            if (key === 'endFrame') clip.endFrame = clip.endFrame ? null :
                { scale: Math.min(4, clip.scale * 1.2), x: clip.x, y: clip.y };
            if (key === 'resetColor') Object.assign(clip, { brightness: 100, contrast: 100, saturation: 100, blur: 0 });
            if (key === 'title') {
                const at = Math.max(clip.in, Math.min(clip.out - frame, sourceTime));
                clip.titles.unshift({ text: 'Your title', start: at, end: Math.min(at + 3 * clip.speed, clip.out),
                    color: '#ffffff', x: 50, y: 80, size: 7 });
                selectedTitle = clip.titles[0];
                time = start + (at - clip.in) / clip.speed;
            }
            if (key.startsWith('removeTitle:')) clip.titles.splice(Number(key.split(':')[1]), 1);
            if (key === 'removeMusic') project.music = null;
            if (key === 'ratio') project.ratio = $('select').value;
            if (key === 'reset') { project = fresh(); time = 0; }
        }
        render();
        persist();
        if (key === 'title') $('textarea').select();
    }
    root.onclick = event => {
        const btn = event.target.closest('[data-action]');
        if (btn) action(btn.dataset.action);
    };
    root.onkeydown = event => {
        if (event.key === 'Escape' && root.classList.contains('ve-focus')) {
            event.preventDefault();
            event.stopPropagation();
            action('focus');
            return;
        }
        if (event.key === ' ' && event.target.closest('button')) return;
        if (event.target.matches('input,textarea,select') || event.altKey) return;
        const key = event.key.toLowerCase();
        if (panel === 'Cameras' && /^[1-9]$/.test(key) && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            event.stopPropagation();
            action('cut:' + (Number(key) - 1));
            return;
        }
        if (key === 'delete' && panel === 'Text' && !selection.hidden) {
            event.preventDefault();
            event.stopPropagation();
            const index = current().clip.titles.indexOf(selectedTitle);
            if (index >= 0) action('removeTitle:' + index);
            return;
        }
        const command = event.ctrlKey || event.metaKey
            ? (key === 'z' ? event.shiftKey ? 'redo' : 'undo' : key === 'y' ? 'redo' : null)
            : ({ ' ': 'play', g: 'grid', f: 'focus', '0': 'fit', s: 'split', q: 'trimStart', w: 'trimEnd', delete: 'remove', arrowleft: 'back', arrowright: 'next' })[key];
        if (command) {
            event.preventDefault();
            event.stopPropagation();
            action(command);
        }
    };
    $('select').onchange = () => action('ratio');
    seek.oninput = () => jump(seek.valueAsNumber);
    function zoomAt(anchor) {
        const offset = anchor * track.clientWidth - scroll.scrollLeft;
        zoom.style.setProperty('--value', (zoom.valueAsNumber-1)/11*100+'%');
        timeline(true);
        scroll.scrollLeft = anchor * track.clientWidth - offset;
    }
    zoom.oninput = () => zoomAt(time / total());
    scroll.addEventListener('wheel', event => {
        if (!(event.ctrlKey || event.metaKey) || drag) return;
        event.preventDefault();
        zoom.value = clamp(zoom.valueAsNumber - Math.sign(event.deltaY) * .5, 1, 12);
        zoomAt(atPointer(event));
    }, { passive: false, signal });
    const placeTarget = mountTargets(canvas, () => options.motion, () => { fields(); paint(); }, signal);
    $('.ve-resize').onpointerdown = event => {
        if (drag || event.button !== 0 || importing || exporting) return;
        const target = selectedObject();
        if (!target) return;
        pause();
        const box = selection.getBoundingClientRect();
        canvas.setPointerCapture(event.pointerId);
        drag = { target, movingText: panel === 'Text', left: event.clientX, top: event.clientY,
            size: target.size ?? target.scale, endScale: target.endFrame?.scale,
            radius: Math.max(20, Math.hypot(box.width, box.height) / 2) };
    };
    canvas.onpointerdown = event => {
        if (drag || event.button !== 0 || !canvas.classList.contains('movable')) return;
        pause();
        if (panel === 'Motion') return placeTarget(event);
        const rect = canvas.getBoundingClientRect();
        const view = viewport(canvas);
        const hit = hitTest(objects(), (event.clientX - rect.left - view.left) / view.width,
            (event.clientY - rect.top - view.top) / view.height, view);
        if (!hit) return;
        const { target } = hit;
        if (hit.panel === 'Tracks') options.track = target.source;
        if (hit.panel === 'Text') selectedTitle = target;
        action(hit.panel);
        canvas.setPointerCapture(event.pointerId);
        drag = { target, movingText: panel === 'Text', width: view.width, height: view.height,
            x: target.x, y: target.y, left: event.clientX, top: event.clientY };
    };
    canvas.onpointermove = event => {
        if (!drag || !canvas.hasPointerCapture(event.pointerId)) return;
        if (!drag.changed && Math.hypot(event.clientX - drag.left, event.clientY - drag.top) < 3) return;
        if (!drag.changed) checkpoint();
        drag.changed = true;
        if (drag.radius) {
            const delta = (event.clientX - drag.left + event.clientY - drag.top) / Math.SQRT2;
            const factor = 1 + delta / drag.radius;
            if (drag.movingText) drag.target.size = clamp(Math.round(drag.size * factor), 2, 25);
            else {
                const minScale = drag.target.kind === 'overlay' ? .05 : .25;
                drag.target.scale = clamp(drag.size * factor, minScale, 4);
                if (drag.target.endFrame) drag.target.endFrame.scale = clamp(drag.endScale * factor, .25, 4);
            }
            return scheduleDrag();
        }
        const min = drag.movingText ? 0 : -100;
        const dx = (event.clientX - drag.left) / drag.width * 100;
        const dy = (event.clientY - drag.top) / drag.height * 100;
        drag.target.x = clamp(Math.round(drag.x + dx), min, 100);
        drag.target.y = clamp(Math.round(drag.y + dy), min, 100);
        if (drag.target.endFrame) {
            const end = undo.at(-1).project.clips[current().index].endFrame;
            drag.target.endFrame.x = clamp(Math.round(end.x + dx), min, 100);
            drag.target.endFrame.y = clamp(Math.round(end.y + dy), min, 100);
        }
        scheduleDrag();
    };
    canvas.onlostpointercapture = () => {
        flushDrag();
        if (drag?.changed) { fields(); persist(); }
        if (drag?.movingText) {
            const index = current().clip.titles.indexOf(drag.target);
            $('.ve-fields').querySelectorAll('textarea')[index]?.scrollIntoView({ block: 'nearest' });
        }
        drag = null;
    };
    const atPointer = e => clamp((e.clientX - track.getBoundingClientRect().left) / track.clientWidth, 0, 1);
    const readout = document.createElement('div');
    readout.className = 've-readout';
    readout.hidden = true;
    track.append(readout);
    function showTime(at, label = clock(at)) {
        readout.hidden = false;
        readout.textContent = label;
        readout.style.left = clamp(at / total() * track.clientWidth, 50, track.clientWidth - 50) + 'px';
    }
    const snapping = e => button('snap').ariaPressed === 'true' && !e.altKey;
    function scrubTime(e) {
        const at = atPointer(e) * total();
        if (!snapping(e)) return at;
        const { index, start } = timing.locate(at);
        return snapTime(at, [start, timing.start(index + 1)], total() * 6 / track.clientWidth);
    }
    track.onpointerleave = () => { if (!drag) readout.hidden = true; };
    track.onpointerdown = e => {
        const tile = e.target.closest('[data-index]');
        if ((!tile && e.target !== seek) || drag || e.button !== 0 || importing || exporting) return;
        e.preventDefault();
        pause();
        root.focus({ preventScroll: true });
        track.setPointerCapture(e.pointerId);
        const index = tile ? Number(tile.dataset.index) : current().index;
        const reorder = !!tile && e.target.tagName === 'SPAN' && project.clips.length > 1;
        drag = { index, reorder, edge: e.target.dataset.edge, x: e.clientX, total: total(), time,
            start: timing.start(index), clip: { ...project.clips[index] } };
        if (tile && panel === 'Tracks') actionForMainClip();
        if (reorder) jump(timing.start(index));
        else if (!drag.edge) jump(scrubTime(e));
    };
    function actionForMainClip() {
        panel = 'Clip';
        fields();
        layers();
    }
    track.onpointermove = e => {
        if (!drag) {
            if (e.target === seek || e.target.closest('[data-index]')) showTime(scrubTime(e));
            else readout.hidden = true;
            return;
        }
        if (!track.hasPointerCapture(e.pointerId)) return;
        if (drag.reorder) {
            if (Math.abs(e.clientX - drag.x) < 4 && drag.dest === undefined) return;
            const at = atPointer(e) * total();
            const { index, start, clip } = timing.locate(at);
            const insertion = index + Number(at >= start + lengthOf(clip) / 2);
            drag.dest = insertion - Number(insertion > drag.index);
            tiles[drag.index].tile.classList.add('ve-lifted');
            track.style.setProperty('--insert', timing.start(insertion) / total() * 100 + '%');
            showTime(timing.start(insertion), 'Move to ' + (drag.dest + 1));
            return;
        }
        if (!drag.edge) {
            time = scrubTime(e);
            showTime(time);
            return scheduleDrag();
        }
        if (!drag.changed) {
            if (Math.abs(e.clientX - drag.x) < 2) return;
            flushSave();
            drag.history = { undo: undo.slice(), redo: redo.slice(), lastControl };
            checkpoint();
            drag.changed = true;
        }
        const { index, edge, clip } = drag;
        let value = clip[edge] + (e.clientX - drag.x) / track.clientWidth * drag.total * clip.speed;
        const playhead = clip.in + (drag.time - drag.start) * clip.speed;
        if (snapping(e)) value = snapTime(value, [playhead], drag.total * clip.speed * 7 / track.clientWidth);
        const target = project.clips[index];
        target[edge] = edge === 'in' ? clamp(value, 0, clip.out - frame)
            : clamp(value, clip.in + frame, assets.get(clip.source).end);
        timing = indexTimeline(project.clips);
        time = timing.start(index) + (edge === 'in' ? 0 : Math.max(0, lengthOf(target) - frame));
        showTime(time, (edge === 'in' ? 'In ' : 'Out ') + clock(target[edge]));
        scheduleDrag();
    };
    track.onpointercancel = () => {
        if (!drag) return;
        drag.dest = undefined;
        if (!drag.history) return;
        project.clips[drag.index] = drag.clip;
        time = drag.time;
        undo.splice(0, undo.length, ...drag.history.undo);
        redo.splice(0, redo.length, ...drag.history.redo);
        lastControl = drag.history.lastControl;
        drag.changed = false;
        render();
    };
    track.onlostpointercapture = e => {
        if (e.target !== track || !drag) return;
        flushDrag();
        readout.hidden = true;
        const { index, dest, changed } = drag;
        drag = null;
        tiles[index].tile.classList.remove('ve-lifted');
        track.style.removeProperty('--insert');
        if (dest !== undefined && dest !== index) {
            checkpoint();
            const [clip] = project.clips.splice(index, 1);
            project.clips.splice(dest, 0, clip);
            time = duration(project.clips.slice(0, dest));
            render();
            persist();
        } else if (changed) {
            fields();
            persist();
        }
    };
    render();
    return pause;
}
