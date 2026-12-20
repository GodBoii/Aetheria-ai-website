import { advancedFields } from './video-track-controls.mjs';

const icons = {
    Clip: 'M3 5h18v14H3zM7 5v14M17 5v14M3 10h4m10 0h4M3 14h4m10 0h4',
    Frame: 'M6 2v16h16M2 6h16v16M9 15l6-6',
    Color: 'M12 3C10 6 5 11 5 15a7 7 0 0 0 14 0c0-4-5-9-7-12Zm-3 12a3 3 0 0 0 3 3',
    Text: 'M4 8V4h16v4M12 4v16M8 20h8',
    Audio: 'M3 10v4M7 7v10M12 3v18M17 6v12M21 10v4',
    Tracks: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
    Motion: 'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    Cameras: 'M3 6h12v12H3zM15 10l6-3v10l-6-3',
    Output: 'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h5m4 0h9M8 4h4v4H8zM14 10h4v4h-4zM8 16h4v4H8z',
    play: 'M6 4l13 8-13 8Z', pause: 'M8 5v14M16 5v14',
    back: 'M5 5v14M19 5L9 12l10 7Z', next: 'M19 5v14M5 5l10 7-10 7Z',
    undo: 'M9 5L3 11l6 6M3 11h11a6 6 0 0 1 6 6',
    redo: 'M15 5l6 6-6 6M21 11H10a6 6 0 0 0-6 6',
    split: 'M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM8 8l12 12M8 16L20 4',
    copy: 'M8 8h12v13H8ZM4 16V3h12', remove: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
    add: 'M12 4v16M4 12h16', export: 'M12 15V3M7 8l5-5 5 5M4 14v6h16v-6',
    left: 'M14 5l-7 7 7 7', right: 'M10 5l7 7-7 7',
    grid: 'M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18',
    focus: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
    fit: 'M3 4v16M21 4v16M6 12h12M9 9l-3 3 3 3m6-6 3 3-3 3',
    snap: 'M4 4h5v9a3 3 0 0 0 6 0V4h5v9a8 8 0 0 1-16 0ZM4 8h5m6 0h5',
    zoom: 'M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0Zm-2 5 6 6M7 10h6M10 7v6',
};
export const icon = key => `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[key]}"/></svg>`;
const button = (key, label, text = '') => `<button type="button" data-action="${key}" title="${label}" aria-label="${label}">${icons[key] ? icon(key) : ''}${text}</button>`;
export const panels = ['Clip', 'Frame', 'Color', 'Text', 'Audio', 'Tracks', 'Motion', 'Cameras', 'Output'];
export const markup = `
    <div class="ve-row ve-head">
        ${button('add', 'Import videos or photos', 'Import')}
        <input type="file" accept="video/*,image/png,image/jpeg,image/webp" multiple hidden>
        ${button('undo', 'Undo (Ctrl+Z)')}${button('redo', 'Redo (Ctrl+Shift+Z)')}
        <small role="status"></small>
        ${button('export', 'Export video', 'Export')}
    </div>
    <div class="ve-body">
        <nav class="ve-panels t-tabs" aria-label="Editing tools">
            <span class="t-tabs-pill" aria-hidden="true"></span>
            ${panels.map(p => button(p, p, p)).join('')}
        </nav>
        <div class="ve-monitor">
            <div class="ve-stage">
                <canvas aria-label="Edited video preview"></canvas>
                <div class="ve-guides" hidden></div>
                <div class="ve-selection" hidden>
                    <span class="ve-resize" title="Drag to scale from center" aria-hidden="true"></span>
                </div>
                <div class="ve-markers" hidden></div></div>
            <div class="ve-row ve-player">
                <output></output>
                <div class="ve-transport">${button('back','Back 1/30 second (Left arrow)')}${button('play','Play or pause (Space)')}${button('next','Forward 1/30 second (Right arrow)')}</div>
                <div class="ve-view">${button('grid','Composition guides (G)')}${button('focus','Focus preview (F)')}
                <select aria-label="Canvas aspect ratio">
                    <option value="0">Original</option><option value="${16/9}">16:9</option>
                    <option value="${9/16}">9:16</option><option value="1">1:1</option><option value="0.8">4:5</option>
                </select></div>
            </div>
        </div>
        <div class="ve-settings">
            <div class="ve-inspector-title"></div>
            <div class="ve-fields"></div>
        </div>
    </div>
    <div class="ve-row ve-tools">
        <strong>Timeline</strong>
        ${button('split','Split at playhead (S)', 'Split')}${button('copy','Duplicate clip')}
        ${button('remove','Ripple delete (Delete)')}${button('left','Move clip earlier')}${button('right','Move clip later')}
        ${button('snap','Snap to cuts and playhead (hold Alt to bypass)')}
        <label>${icon('zoom')}<input aria-label="Timeline zoom" type="range" min="1" max="12" step=".25" value="1"></label>
        ${button('fit','Fit timeline (0)', '<span>Fit</span>')}
    </div>
    <div class="ve-scroll">
        <div class="ve-track">
            <div class="ve-ruler"></div>
            <input aria-label="Timeline position" type="range" min="0" step="0.001">
            <div class="ve-cues"></div><div class="ve-layers"></div><div class="ve-clips"></div><div class="ve-music"></div><div class="ve-line"></div>
        </div>
    </div>
    <div class="ve-message" role="alert"></div>
    <div class="ve-progress" hidden><span role="status"></span><progress max="1"></progress>${button('cancel','Cancel operation','Cancel')}</div>`;

export function inspector(root, panel, clip, asset, project, assets, edit, action, options) {
    root.replaceChildren();
    const heading = document.createElement('strong');
    heading.textContent = asset.name;
    heading.title = asset.name;
    root.append(heading);
    function control(label, target, key, min, max, step = .01, kind = 'range') {
        const row = document.createElement('label');
        row.textContent = label;
        const choices = Array.isArray(min);
        const input = document.createElement(choices ? 'select' : kind === 'textarea' ? 'textarea' : 'input');
        if (choices) {
            for (const choice of min) input.add(new Option(choice, choice));
        } else if (kind === 'textarea') input.maxLength = 500;
        else Object.assign(input, { type: kind, min, max, step: kind === 'number' ? 'any' : step });
        input.value = kind === 'number' ? Number(target[key].toFixed(4)) : target[key];
        const meter = document.createElement('span');
        function fill() {
            if (input.type === 'range') input.style.setProperty('--value', (input.valueAsNumber-min)*100/(max-min || 1)+'%');
        }
        fill();
        function update() {
            const value = choices || ['textarea', 'color'].includes(kind) ? input.value : input.valueAsNumber;
            if (!input.validity.valid || (typeof value === 'number' && !Number.isFinite(value))) {
                input.value = target[key];
                return;
            }
            meter.textContent = value;
            fill();
            edit(target, key, value, input);
        }
        if (kind === 'range' && !choices) {
            meter.textContent = input.value;
            row.append(meter);
        }
        input.setAttribute('aria-label', label);
        input.addEventListener(choices || kind === 'number' ? 'change' : 'input', update);
        row.append(input);
        root.append(row);
    }
    function command(key, label) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.tool = key;
        btn.textContent = label;
        btn.onclick = () => action(key);
        root.append(btn);
        return btn;
    }
    const number = (label, target, key, min, max) => control(label, target, key, min, max, .001, 'number');
    if (['Tracks','Cameras','Motion'].includes(panel)) {
        advancedFields({ root, panel, project, options, assets, asset, clip, control, number, command, heading, action });
    } else if (panel === 'Clip') {
        const preview = document.createElement('canvas');
        preview.width = 300;
        preview.height = 52;
        preview.className = 've-source-strip';
        preview.setAttribute('aria-hidden','true');
        const context = preview.getContext('2d');
        for (let i = 0; i < 4; i++) {
            const t = clip.in + (clip.out - clip.in)*(i+.5)/4;
            const cell = asset.still ? 0 : Math.min(9,Math.floor(t/asset.end*10));
            context.drawImage(asset.strip, cell*96+9,0,78,54,i*75,0,74,52);
        }
        heading.before(preview);
        number('In (s)', clip, 'in', 0, clip.out - .001);
        number('Out (s)', clip, 'out', clip.in + .001, asset.end);
        command('trimStart', 'Trim start · Q');
        command('trimEnd', 'Trim end · W');
        control('Speed ×', clip, 'speed', .25, 4, .05);
        control('Fade in (s)', clip, 'fadeIn', 0, 5, .05);
        control('Fade out (s)', clip, 'fadeOut', 0, 5, .05);
    } else if (panel === 'Frame') {
        control('Framing', clip, 'fit', ['Fit', 'Fill']);
        control('Zoom ×', clip, 'scale', .25, 4);
        control('Horizontal', clip, 'x', -100, 100, 1);
        control('Vertical', clip, 'y', -100, 100, 1);
        command('rotate', 'Rotate 90°');
        command('mirror', clip.mirror ? 'Unmirror' : 'Mirror');
        command('center', 'Reset framing');
        command('endFrame', clip.endFrame ? 'Remove end keyframe' : 'Animate to end frame');
        if (clip.endFrame) {
            control('End zoom ×', clip.endFrame, 'scale', .25, 4);
            control('End horizontal', clip.endFrame, 'x', -100, 100, 1);
            control('End vertical', clip.endFrame, 'y', -100, 100, 1);
        }
    } else if (panel === 'Color') {
        for (const key of ['brightness','contrast','saturation','blur']) {
            control(key[0].toUpperCase() + key.slice(1), clip, key, 0, key === 'blur' ? 20 : 200, 1);
        }
        command('resetColor', 'Reset color');
    } else if (panel === 'Text') {
        command('title', '+ Add text at playhead');
        if (asset.audio) {
            const notice = document.createElement('p');
            notice.className = 've-hint';
            notice.textContent = 'Auto captions send this trimmed clip’s audio to Groq. Existing auto captions for this clip will be replaced.';
            root.append(notice);
            command('transcribe', 'Generate auto captions');
        }
        command('importSrt', 'Import SRT');
        command('saveSrt', 'Export text as SRT');
        clip.titles.forEach((title, i) => {
            control('Text ' + (i + 1), title, 'text', 0, 0, 1, 'textarea');
            number('Start (source s)', title, 'start', 0, title.end - .001);
            number('End (source s)', title, 'end', title.start + .001, asset.end);
            control('Color', title, 'color', 0, 0, 1, 'color');
            control('Size', title, 'size', 2, 25, 1);
            control('Text X', title, 'x', 0, 100, 1);
            control('Text Y', title, 'y', 0, 100, 1);
            command('removeTitle:' + i, 'Remove text ' + (i + 1));
        });
    } else if (panel === 'Audio') {
        if (asset.audio) control('Clip volume ×', clip, 'volume', 0, 2);
        else heading.textContent = 'No source audio';
        command('music', project.music ? 'Replace soundtrack' : '+ Add soundtrack');
        const music = project.music;
        if (music) {
            const track = assets.get(music.source);
            const name = document.createElement('strong');
            name.textContent = track.name;
            root.append(name);
            control('Music volume ×', music, 'volume', 0, 2);
            number('Start on timeline (s)', music, 'start', 0, 86400);
            number('Skip intro (s)', music, 'in', 0, track.end - .001);
            command('removeMusic', 'Remove soundtrack');
        }
    } else {
        heading.textContent = 'MP4 · WebM fallback';
        control('Long edge (px)', options, 'limit', [720,1280,1920,3840]);
        control('Frames / second', options, 'fps', [24,25,30,60]);
        command('reset', 'Reset to original');
        command('clear', 'Delete local draft');
    }
}
