import { targetFields } from './video-targets.mjs';
import { lengthOf, duration } from './video-timeline.mjs';
import { cameraAt, sourceAt } from './video-tracks.mjs';

export function selectedTrack(project, options) {
    return project.tracks.find(t => t.source === options.track && t.kind !== 'camera')
        || project.tracks.findLast(t => t.kind !== 'camera');
}

export function advancedFields({ root, panel, project, options, assets, asset, clip, control, number, command, heading, action }) {
    function hint(text) {
        const note = document.createElement('p');
        note.className = 've-hint';
        note.textContent = text;
        root.append(note);
    }
    if (panel === 'Motion') return targetFields({ options, command, root, control, heading, asset, clip, hint });
    if (panel === 'Cameras') {
        heading.textContent = 'Switch angle';
        command('angle', '+ Add cameras');
        const cameras = project.tracks.filter(t => t.kind === 'camera');
        if (cameras.length) command('sync', 'Sync by audio');
        hint(cameras.length ? 'Match sound with the longest main clip at normal speed. Press 1–9 to cut while playing.'
            : 'Load angles from the same shoot. Keep the original audio as your reference.');
        const grid = document.createElement('div');
        grid.className = 've-angles';
        if (cameras.length) root.prepend(grid);
        else root.append(grid);
        for (const [i, camera] of [null, ...cameras].entries()) {
            const key = 'cut:' + i;
            const btn = command(key, '');
            btn.dataset.angle = i;
            const name = camera ? assets.get(camera.source).name : 'Main';
            btn.title = name;
            btn.append(document.createElement('canvas'), document.createTextNode((i+1) + ' · ' + name));
            grid.append(btn);
            if (camera) {
                const audio = assets.get(camera.source);
                const wave = document.createElement('div');
                wave.className = 've-alignment';
                if (audio.wave) wave.style.backgroundImage = 'url(' + audio.wave + ')';
                wave.textContent = !audio.audio ? 'No audio' : camera.sync || 'Manual offset';
                root.append(wave);
                number('Camera ' + (i+1) + ' offset (s)', camera, 'start', -camera.out + .001, duration(project.clips));
                command('drop:' + camera.source, 'Remove camera ' + (i+1));
            }
        }
        if (project.cuts.length) command('undoCut', 'Remove preceding cut');
        return;
    }
    heading.textContent = 'Layer over the main edit';
    command('overlay', '+ Video / photo');
    command('sound', '+ Audio');
    const track = selectedTrack(project, options);
    if (!track) {
        hint('Add picture-in-picture, green screen footage or extra sound. Drag a track on the timeline to align it.');
        return;
    }
    const file = assets.get(track.source);
    const list = document.createElement('select');
    list.setAttribute('aria-label', 'Selected track');
    list.className = 've-track-list';
    project.tracks.filter(t => t.kind !== 'camera').forEach((t, i) => {
        list.add(new Option((i+1) + ' · ' + assets.get(t.source).name, t.source));
    });
    list.value = track.source;
    list.onchange = () => action('selectTrack:' + list.value);
    root.append(list);
    if (track.kind === 'overlay') {
        command('key', track.key ? 'Disable chroma key' : 'Chroma key');
        command('hideTrack', track.hidden ? 'Show layer' : 'Hide layer');
        if (track.key) {
            control('Key color', track, 'color', 0, 0, 1, 'color');
            control('Tolerance', track, 'tolerance', 0, 440, 1);
            control('Soft edge', track, 'softness', 1, 160, 1);
            control('Spill removal', track, 'spill', 0, 1);
        }
    }
    number('Start on timeline (s)', track, 'start', 0, duration(project.clips));
    number('Source in (s)', track, 'in', 0, track.out - .001);
    number('Source out (s)', track, 'out', track.in + .001, file.end);
    if (file.audio) {
        command('muteTrack', track.muted ? 'Unmute' : 'Mute');
        control('Track volume ×', track, 'volume', 0, 2);
    }
    if (track.kind === 'overlay') {
        command('raise', 'Bring forward');
        command('lower', 'Send back');
        control('Opacity', track, 'opacity', 0, 1);
        control('Size ×', track, 'scale', .05, 4);
        control('Layer X', track, 'x', -100, 100, 1);
        control('Layer Y', track, 'y', -100, 100, 1);
    }
    control('Track fade in (s)', track, 'fadeIn', 0, 5, .05);
    control('Track fade out (s)', track, 'fadeOut', 0, 5, .05);
    command('drop:' + track.source, 'Remove track');
}

export function paintAngles(root, project, time, main, frameFor) {
    const cameras = [null, ...project.tracks.filter(t => t.kind === 'camera')];
    const active = cameraAt(project, time) || null;
    for (const button of root.querySelectorAll('[data-angle]')) {
        const track = cameras[Number(button.dataset.angle)];
        const image = track ? frameFor(track) : main;
        button.disabled = !!track && sourceAt(track, time) === null;
        button.setAttribute('aria-pressed', String(track === active));
        const canvas = button.firstElementChild;
        const ctx = canvas.getContext('2d');
        if (canvas.width !== 192) { canvas.width = 192; canvas.height = 108; }
        ctx.clearRect(0, 0, 192, 108);
        if (!image || button.disabled) continue;
        const w = image.videoWidth || image.width, h = image.videoHeight || image.height;
        const scale = Math.min(192/w, 108/h);
        ctx.drawImage(image, (192-w*scale)/2, (108-h*scale)/2, w*scale, h*scale);
    }
}

export function trackLanes(root, project, assets, selected, select, move, jump) {
    root.replaceChildren();
    const seconds = duration(project.clips);
    function lane() {
        const row = document.createElement('div');
        root.append(row);
        return row;
    }
    function block(row, start, length, text) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = button.title = text;
        button.style.left = start / seconds * 100 + '%';
        button.style.width = length / seconds * 100 + '%';
        row.append(button);
        return button;
    }
    for (const track of [...project.tracks].reverse()) {
        if (track.kind === 'camera') continue;
        const asset = assets.get(track.source);
        const label = (track.kind === 'audio' ? 'Audio' : 'Video') + ' · ' + asset.name;
        const row = lane();
        const btn = block(row, track.start, lengthOf(track), label);
        if (track.start >= seconds) {
            btn.textContent = 'Past end · ' + label;
            btn.style.left = '0';
            btn.style.width = '100%';
            btn.style.opacity = '.65';
        }
        btn.dataset.kind = track.kind;
        btn.setAttribute('aria-pressed', String(track === selected));
        if (track.hidden || track.muted) btn.textContent += track.hidden ? ' · Hidden' : ' · Muted';
        if (track.kind === 'audio' && asset.wave) btn.style.backgroundImage = 'url(' + asset.wave + ')';
        btn.onclick = event => { if (!event.detail) select(track); };
        btn.onpointerdown = event => {
            if (event.button !== 0) return;
            const x = event.clientX;
            let start = track.start;
            btn.setPointerCapture(event.pointerId);
            btn.onpointermove = e => {
                const offset = (e.clientX - x) / row.clientWidth * seconds;
                start = Math.max(0, Math.min(seconds - .01, track.start + offset));
                btn.style.left = start / seconds * 100 + '%';
            };
            btn.onpointerup = () => {
                btn.onpointermove = null;
                if (Math.abs(start - track.start) > .001) move(track, start);
                else select(track);
            };
            btn.onpointercancel = () => {
                btn.onpointermove = null;
                btn.style.left = track.start / seconds * 100 + '%';
            };
        };
    }
    if (project.cuts.length) {
        const row = lane();
        for (const [i, cut] of project.cuts.entries()) {
            if (cut.time >= seconds) continue;
            const end = Math.min(project.cuts[i+1]?.time ?? seconds, seconds);
            const track = project.tracks.find(t => t.kind === 'camera' && t.source === cut.source);
            const boundaries = [cut.time, end];
            if (track) for (const point of [track.start, track.start + lengthOf(track)]) {
                if (point > cut.time && point < end) boundaries.push(point);
            }
            boundaries.sort((a, b) => a - b);
            for (const [index, start] of boundaries.slice(0, -1).entries()) {
                const camera = cameraAt(project, start);
                const btn = block(row, start, boundaries[index + 1] - start, camera ? assets.get(camera.source).name : 'Main');
                btn.dataset.kind = 'camera';
                btn.onclick = () => jump(start);
            }
        }
    }
}
