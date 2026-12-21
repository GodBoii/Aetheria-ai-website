export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const lengthOf = clip => (clip.out - clip.in) / clip.speed;
export const duration = clips => clips.reduce((sum, clip) => sum + lengthOf(clip), 0);
export const frame = 1 / 30;

export function newClip(source, end) {
    return {
        source, in: 0, out: end, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0,
        brightness: 100, contrast: 100, saturation: 100, blur: 0,
        scale: 1, x: 0, y: 0, fit: 'Fit', rotation: 0, mirror: false, titles: [],
    };
}

function position(clips, index, start, time) {
    const clip = clips[index];
    return { index, clip, start, sourceTime: clamp(clip.in + (time - start) * clip.speed, clip.in, clip.out) };
}

// Rebuild after a timing or ordering edit. Exact boundaries belong to the next clip.
export function indexTimeline(clips) {
    const starts = new Float64Array(clips.length + 1);
    for (let i = 0; i < clips.length; i++) starts[i + 1] = starts[i] + lengthOf(clips[i]);
    return {
        duration: starts[clips.length],
        start: index => starts[index],
        locate(time) {
            let low = 0, high = clips.length - 1;
            while (low < high) {
                const mid = Math.floor((low + high) / 2);
                if (time < starts[mid + 1]) high = mid;
                else low = mid + 1;
            }
            if (clips.length) return position(clips, low, starts[low], time);
        },
    };
}

export function locate(clips, time) {
    let start = 0;
    for (const [index, clip] of clips.entries()) {
        const end = start + lengthOf(clip);
        if (time < end || index === clips.length - 1) {
            return position(clips, index, start, time);
        }
        start = end;
    }
}

export function split(clips, time) {
    const { index, clip, sourceTime } = locate(clips, time);
    if (Math.min(sourceTime - clip.in, clip.out - sourceTime) < frame - 1e-8) return false;
    const middle = clip.endFrame ? framing(clip, sourceTime) : null;
    const [left, right] = splitFades(clip, sourceTime);
    clips.splice(index, 1, { ...clip, endFrame: middle, out: sourceTime, ...left },
        { ...structuredClone(clip), ...middle, in: sourceTime, ...right });
    return true;
}

export function framing(clip, time) {
    if (!clip.endFrame) return clip;
    const t = clamp((time - clip.in) / (clip.out - clip.in), 0, 1);
    const interpolate = key => clip[key] + (clip.endFrame[key] - clip[key]) * t;
    return { x: interpolate('x'), y: interpolate('y'), scale: interpolate('scale') };
}

export function dimensions(ratio, width, height, limit) {
    const aspect = Number(ratio) || width / height;
    const longest = Math.min(limit, Math.max(width, height));
    const even = n => Math.max(2, Math.round(n / 2) * 2);
    return [even(longest * Math.min(1, aspect)), even(longest / Math.max(1, aspect))];
}

export function fades(clip) {
    const factor = Math.min(1, lengthOf(clip) / (clip.fadeIn + clip.fadeOut || 1));
    const level = (value, fallback) => Number.isFinite(value) ? clamp(value, 0, 1) : fallback;
    return [clip.fadeIn * factor, clip.fadeOut * factor, level(clip.fadeStart, 0),
        level(clip.fadeEnd, 0), level(clip.fadePeak, 1)];
}

export function fadeAt([up, down, start = 0, end = 0, peak = 1], seconds, elapsed) {
    if (up && elapsed < up) return start + (peak - start) * clamp(elapsed / up, 0, 1);
    if (down && elapsed > seconds - down) return end + (peak - end) * clamp((seconds - elapsed) / down, 0, 1);
    return peak;
}

// Slice the normalized envelope in playback seconds. A piece entirely inside
// a ramp can have a peak below one, even after multiple cuts.
export function splitFades(clip, sourceTime) {
    const seconds = lengthOf(clip);
    const cut = (sourceTime - clip.in) / clip.speed;
    const envelope = fades(clip);
    const [up, down, start, end, peak] = envelope;
    const level = fadeAt(envelope, seconds, cut);
    return [
        { fadeIn: Math.min(up, cut), fadeOut: Math.max(0, cut - (seconds - down)),
            fadeStart: start, fadeEnd: cut > seconds - down ? level : 0, fadePeak: cut < up ? level : peak },
        { fadeIn: Math.max(0, up - cut), fadeOut: Math.min(down, seconds - cut),
            fadeStart: cut < up ? level : 0, fadeEnd: end, fadePeak: cut > seconds - down ? level : peak },
    ];
}

// Both the monitor and encoder draw through this compositor.
export function draw(ctx, image, clip, sourceTime, overlay = false) {
    const { width: w, height: h } = ctx.canvas;
    const width = image.videoWidth || image.width;
    const height = image.videoHeight || image.height;
    const sideways = clip.rotation % 180 !== 0;
    const fit = clip.fit === 'Fill' ? Math.max : Math.min;
    const transform = framing(clip, sourceTime);
    const scale = fit(w / (sideways ? height : width), h / (sideways ? width : height)) * transform.scale;
    if (!overlay) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
    }
    ctx.save();
    ctx.globalAlpha = (clip.opacity ?? 1) * fadeAt(fades(clip), lengthOf(clip), (sourceTime - clip.in) / clip.speed);
    ctx.translate(w * (.5 + transform.x / 100), h * (.5 + transform.y / 100));
    ctx.scale(clip.mirror ? -1 : 1, 1);
    ctx.rotate(clip.rotation * Math.PI / 180);
    if (clip.brightness !== 100 || clip.contrast !== 100 || clip.saturation !== 100 || clip.blur !== 0) {
        ctx.filter = `brightness(${clip.brightness}%) contrast(${clip.contrast}%) saturate(${clip.saturation}%) blur(${clip.blur * w / 1000}px)`;
    } else if (ctx.filter !== 'none') ctx.filter = 'none';
    ctx.drawImage(image, -width * scale / 2, -height * scale / 2, width * scale, height * scale);
    ctx.restore();
}

export function trackedPosition(title, time) {
    const path = title.path;
    if (!path?.length) return title;
    let i = 0, end = path.length;
    while (i < end) {
        const mid = Math.floor((i + end) / 2);
        if (path[mid][0] < time) i = mid + 1;
        else end = mid;
    }
    const a = path[Math.max(0, i - 1)];
    const b = path[i] || a;
    const f = (time - a[0]) / (b[0] - a[0] || 1);
    return { x: title.x + a[1] + (b[1] - a[1]) * f, y: title.y + a[2] + (b[2] - a[2]) * f };
}

export function drawTitles(ctx, clip, sourceTime) {
    const { width: w, height: h } = ctx.canvas;
    for (const title of clip.titles) {
        if (sourceTime < title.start || sourceTime >= title.end || !title.text) continue;
        const size = title.size * Math.min(w, h) / 100;
        ctx.font = `bold ${size}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const position = trackedPosition(title, sourceTime);
        const lines = title.text.split('\n');
        lines.forEach((line, i) => {
            const x = position.x * w / 100;
            const y = position.y * h / 100 + (i - (lines.length - 1) / 2) * size * 1.2;
            ctx.lineWidth = size * .085;
            ctx.strokeStyle = '#000b';
            ctx.strokeText(line, x, y, w * .94);
            ctx.fillStyle = title.color;
            ctx.fillText(line, x, y, w * .94);
        });
    }
}
