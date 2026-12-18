import { clamp, draw, drawTitles, lengthOf, newClip } from './video-timeline.mjs';

export function makeTrack(source, asset, kind, start) {
    return {
        ...newClip(source, asset.still ? 5 : asset.end), kind,
        start: kind === 'camera' ? 0 : start, muted: kind === 'camera', hidden: false,
        opacity: 1, key: false, color: '#00ff00', tolerance: 90, softness: 45, spill: .4,
    };
}

export function sourceAt(track, time) {
    const elapsed = time - track.start;
    if (elapsed < 0 || elapsed >= lengthOf(track)) return null;
    return track.in + elapsed * track.speed;
}

export function switchAngle(project, source, time) {
    project.cuts = project.cuts.filter(c => Math.abs(c.time - time) > .001);
    project.cuts.push({ source, time });
    project.cuts.sort((a, b) => a.time - b.time);
}

export function cameraAt(project, time) {
    const source = project.cuts.findLast(c => c.time <= time)?.source;
    return project.tracks.find(t => t.kind === 'camera' && t.source === source && sourceAt(t, time) !== null);
}

// Work on an isolated transparent canvas so a keyed pixel reveals the track below.
export function removeColor(data, { color, tolerance, softness, spill }) {
    const [r, g, b] = color.slice(1).match(/../g).map(hex => parseInt(hex, 16));
    const feather = Math.max(1, softness);
    const unaffected = Math.max(0, tolerance + feather, tolerance + softness + 75) ** 2;
    const dominant = g > r && g > b ? 1 : b > r && b > g ? 2 : 0;
    const a = (dominant + 1) % 3;
    const c = (dominant + 2) % 3;
    for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3]) continue;
        const squared = (data[i] - r) ** 2 + (data[i+1] - g) ** 2 + (data[i+2] - b) ** 2;
        if (squared >= unaffected) continue;
        const distance = Math.sqrt(squared);
        const alpha = clamp((distance - tolerance) / feather, 0, 1);
        data[i + 3] *= alpha;
        if (distance < tolerance + softness + 75) {
            const excess = data[i + dominant] - Math.max(data[i + a], data[i + c]);
            data[i + dominant] -= Math.max(0, excess) * spill;
        }
    }
}

const buffers = new WeakMap();
export function composite(ctx, clip, sourceTime, image, project, time, frameFor) {
    const camera = cameraAt(project, time);
    const angle = camera && frameFor(camera);
    if (angle) draw(ctx, angle, camera, sourceAt(camera, time));
    else draw(ctx, image, clip, sourceTime);
    for (const track of project.tracks) {
        if (track.kind !== 'overlay' || track.hidden) continue;
        const t = sourceAt(track, time);
        if (t === null) continue;
        const frame = frameFor(track);
        if (!frame) continue;
        if (!track.key) {
            draw(ctx, frame, track, t, true);
            continue;
        }
        let scratch = buffers.get(ctx);
        if (!scratch) {
            scratch = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
            buffers.set(ctx, scratch);
        }
        const { width, height } = ctx.canvas;
        if (scratch.canvas.width !== width || scratch.canvas.height !== height) {
            scratch.canvas.width = width;
            scratch.canvas.height = height;
        }
        scratch.clearRect(0, 0, width, height);
        draw(scratch, frame, track, t, true);
        const pixels = scratch.getImageData(0, 0, width, height);
        removeColor(pixels.data, track);
        scratch.putImageData(pixels, 0, 0);
        ctx.drawImage(scratch.canvas, 0, 0);
    }
    drawTitles(ctx, clip, sourceTime);
}

export function validTracks(project, assets) {
    if (!Array.isArray(project.tracks) || !Array.isArray(project.cuts)) return false;
    const ids = new Set();
    for (const t of project.tracks) {
        const asset = assets.get(t?.source);
        if (!asset || ids.has(t.source) || t.source === 'original' || !['audio','overlay','camera'].includes(t.kind)) return false;
        ids.add(t.source);
        if (t.kind === 'audio' ? !asset.audio : !(asset.track || (t.kind === 'overlay' && asset.still))) return false;
        if (![t.start,t.in,t.out,t.volume,t.speed,t.opacity,t.x,t.y,t.scale,t.fadeIn,t.fadeOut,
            t.tolerance,t.softness,t.spill].every(Number.isFinite) || t.in < 0 || t.in >= t.out || t.out > asset.end ||
            t.speed < .25 || t.speed > 4 || t.volume < 0 || t.volume > 2 || t.fadeIn < 0 || t.fadeOut < 0 ||
            !/^#[a-f0-9]{6}$/i.test(t.color)) return false;
    }
    return project.cuts.every(c => Number.isFinite(c?.time) && c.time >= 0 &&
        (c.source === null || project.tracks.some(t => t.kind === 'camera' && t.source === c.source)));
}
