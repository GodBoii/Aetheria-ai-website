import { framing, trackedPosition } from './video-timeline.mjs';
import { sourceAt, cameraAt } from './video-tracks.mjs';

export function clock(seconds) {
    const ticks = Math.round(seconds * 100);
    return Math.floor(ticks / 6000) + ':' + ((ticks % 6000) / 100).toFixed(2).padStart(5, '0');
}

export function rulerStep(duration, width) {
    const minimum = Math.max(.01, duration * 83 / Math.max(1, width));
    const unit = 10 ** Math.floor(Math.log10(minimum));
    return [1, 2, 5, 10].find(n => n * unit >= minimum) * unit;
}

export function snapTime(time, points, tolerance) {
    let result = time;
    for (const point of points) {
        const distance = Math.abs(time - point);
        if (distance < tolerance) {
            result = point;
            tolerance = distance;
        }
    }
    return result;
}

// Coordinates are relative to the displayed video, excluding letterboxing.
export function viewport(canvas) {
    const scale = Math.min(canvas.clientWidth / canvas.width, canvas.clientHeight / canvas.height);
    const width = canvas.width * scale, height = canvas.height * scale;
    return { width, height, left: (canvas.clientWidth - width) / 2, top: (canvas.clientHeight - height) / 2 };
}

export function visibleObjects(ctx, assets, project, time, { clip, sourceTime }) {
    const { width, height } = ctx.canvas;
    const objects = [];
    function media(target, at, panel) {
        const source = assets.get(target.source);
        const asset = source.still ? source.poster : source;
        const sideways = target.rotation % 180 !== 0;
        const w = sideways ? asset.height : asset.width;
        const h = sideways ? asset.width : asset.height;
        const fit = target.fit === 'Fill' ? Math.max : Math.min;
        const transform = framing(target, at);
        const scale = fit(width / w, height / h) * transform.scale;
        objects.push({ target, panel, x: .5 + transform.x / 100, y: .5 + transform.y / 100,
            w: w * scale / width, h: h * scale / height });
    }
    if (!cameraAt(project, time)) media(clip, sourceTime, 'Frame');
    for (const layer of project.tracks) {
        const at = sourceAt(layer, time);
        if (layer.kind === 'overlay' && !layer.hidden && layer.opacity && at !== null) media(layer, at, 'Tracks');
    }
    ctx.save();
    for (const target of clip.titles) {
        if (!target.text || sourceTime < target.start || sourceTime >= target.end) continue;
        const { x, y } = trackedPosition(target, sourceTime);
        const size = target.size * Math.min(width, height) / 100;
        ctx.font = `bold ${size}px sans-serif`;
        const lines = target.text.split('\n');
        const longest = Math.max(...lines.map(line => ctx.measureText(line).width));
        objects.push({ target, panel: 'Text', x: x / 100, y: y / 100,
            w: Math.min(.94, longest / width), h: size * lines.length * 1.2 / height });
    }
    ctx.restore();
    return objects;
}

export function hitTest(objects, x, y, view) {
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    return objects.findLast(o => Math.abs(x - o.x) <= o.w / 2 + 4 / view.width &&
        Math.abs(y - o.y) <= o.h / 2 + 4 / view.height);
}

export function outline(element, view, object) {
    element.hidden = !object;
    if (!object) return;
    const { x, y, w, h } = object;
    const left = Math.max(0, x - w / 2), top = Math.max(0, y - h / 2);
    const right = Math.min(1, x + w / 2), bottom = Math.min(1, y + h / 2);
    element.hidden = right <= left || bottom <= top;
    Object.assign(element.style, {
        left: view.left + left * view.width + 'px', top: view.top + top * view.height + 'px',
        width: (right - left) * view.width + 'px', height: (bottom - top) * view.height + 'px',
    });
}
