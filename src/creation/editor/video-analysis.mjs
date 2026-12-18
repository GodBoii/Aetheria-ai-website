import { estimateSegments } from './video-captions.mjs';
import { CanvasSink } from 'mediabunny';
import { clamp, dimensions, draw } from './video-timeline.mjs';

// Bounded search around the last match using normalized luminance patches.
const radius = 7;
// Each search visits overlapping 15x15 windows. Convert each pixel only once per frame.
function luminance({ width, height, data }, values = new Float32Array(width * height)) {
    for (let i = 0, p = 0; i < values.length; i++, p += 4) {
        values[i] = (data[p] + 2 * data[p+1] + data[p+2]) / 4;
    }
    return { width, height, data: values };
}

function patch(frame, x, y) {
    const values = [];
    let sum = 0;
    for (let j = -radius; j <= radius; j++) {
        for (let i = -radius; i <= radius; i++) {
            const luma = frame.data[(y + j) * frame.width + x + i];
            values.push(luma);
            sum += luma;
        }
    }
    const mean = sum / values.length;
    const centered = values.map(v => v - mean);
    const norm = Math.sqrt(centered.reduce((s, v) => s + v*v, 0));
    return norm < 60 ? null : { norm, template: centered.map(v => v / norm) };
}

function match(frame, template, x, y) {
    let best = -Infinity;
    let point;
    for (let cy = Math.max(radius, y-14); cy <= Math.min(frame.height-radius-1, y+14); cy++) {
        for (let cx = Math.max(radius, x-14); cx <= Math.min(frame.width-radius-1, x+14); cx++) {
            let sum = 0, squares = 0, dot = 0, n = 0;
            for (let j = -radius; j <= radius; j++) {
                for (let i = -radius; i <= radius; i++) {
                    const v = frame.data[(cy+j)*frame.width + cx+i];
                    sum += v;
                    squares += v*v;
                    dot += template[n++] * v;
                }
            }
            const norm = Math.sqrt(Math.max(0, squares - sum*sum/n));
            if (norm < 45) continue;
            const score = dot / norm - .002 * Math.hypot(cx-x, cy-y);
            if (score > best) { best = score; point = [cx,cy]; }
        }
    }
    return best >= .55 ? point : null;
}

function anchors(frame, target) {
    const { width, height } = frame;
    const cx = Math.round(width * target.x / 100), cy = Math.round(height * target.y / 100);
    const candidates = [];
    const halfW = Math.round((target.w || 0)*width/200);
    const halfH = Math.round((target.h || 0)*height/200);
    const step = Math.max(4, Math.ceil(Math.max(halfW, halfH)/12));
    for (let y = cy-halfH; y <= cy+halfH; y += step) {
        for (let x = cx-halfW; x <= cx+halfW; x += step) {
            if (Math.min(x, y, width-x-1, height-y-1) < radius) continue;
            const feature = patch(frame, x, y);
            if (feature) candidates.push({ x, y, x0: x, y0: y, ...feature });
        }
    }
    candidates.sort((a,b) => b.norm - a.norm);
    const points = [];
    for (const p of candidates) {
        if (points.every(q => Math.hypot(p.x-q.x,p.y-q.y) > Math.max(7, step*2))) points.push(p);
        if (points.length === 5) break;
    }
    return points;
}

function median(values) {
    values.sort((a,b) => a-b);
    const i = Math.floor(values.length/2);
    return (values[i]+values[values.length-1-i])/2;
}

export async function trackTargets(asset, clip, ratio, original, from, targets, progress, signal) {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = dimensions(ratio, original.width, original.height, 384);
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const values = new Float32Array(width * height);
    const results = targets.map(target => ({ target, path: [], lost: false }));
    const sink = new CanvasSink(asset.track, { width: Math.min(asset.width, 512), poolSize: 2 });
    function* times() {
        for (let i = 0; from + i / 15 < clip.out; i++) yield Math.max(asset.first, from + i / 15);
    }
    let n = 0;
    for await (const item of sink.canvasesAtTimestamps(times())) {
        signal.throwIfAborted();
        if (!item) throw Error('Unable to decode tracking frames.');
        const time = from + n / 15;
        draw(ctx, item.canvas, clip, time);
        const frame = luminance(ctx.getImageData(0, 0, width, height), values);
        for (const result of results) {
            if (result.lost) continue;
            if (!n) {
                result.points = anchors(frame, result.target);
                result.minimum = Math.max(1, Math.ceil(result.points.length/2));
            } else {
                result.points = result.points.filter(p => {
                    const next = match(frame, p.template, p.x, p.y);
                    if (!next) return false;
                    [p.x,p.y] = next;
                    return true;
                });
            }
            if (result.points.length < result.minimum) { result.lost = true; continue; }
            const dx = median(result.points.map(p => p.x-p.x0));
            const dy = median(result.points.map(p => p.y-p.y0));
            result.path.push([time, dx*100/width, dy*100/height]);
        }
        if (results.every(result => result.lost)) break;
        if (++n % 3 === 0) await (globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)));
        progress((time - from) / (clip.out - from));
    }
    if (!results.some(result => result.path.length >= 2)) {
        throw Error('No reliable matches. Select a textured detail away from the frame edge and try earlier in the clip.');
    }
    return results;
}

function wavBase64(samples) {
    const bytes = new Uint8Array(44 + samples.length * 2);
    const view = new DataView(bytes.buffer);
    const tag = (at, text) => bytes.set(new TextEncoder().encode(text), at);
    const u32 = (at, value) => view.setUint32(at, value, true);
    const u16 = (at, value) => view.setUint16(at, value, true);
    tag(0, 'RIFF'); u32(4, bytes.length - 8); tag(8, 'WAVEfmt ');
    u32(16, 16); u16(20, 1); u16(22, 1); u32(24, 16000);
    u32(28, 32000); u16(32, 2); u16(34, 16);
    tag(36, 'data'); u32(40, bytes.length - 44);
    samples.forEach((v,i) => view.setInt16(44 + i*2, clamp(v, -1, 1) * 32767, true));
    if (bytes.toBase64) return bytes.toBase64();
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i+8192));
    return btoa(binary);
}

export async function transcribeClip(buffer, clip, progress, signal, request) {
    const cues = [];
    for (let from = clip.in; from < clip.out; from += 120) {
        signal.throwIfAborted();
        const seconds = Math.min(120, clip.out - from);
        const context = new OfflineAudioContext(1, Math.ceil(seconds * 16000), 16000);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start(0, from, seconds);
        const samples = (await context.startRendering()).getChannelData(0);
        if (samples.some(v => Math.abs(v) > .001)) {
            const result = await request('/api/mic/dictate', {
                method: 'POST', signal, timeoutMs: 120000,
                body: { audio: wavBase64(samples), format: 'wav', timed: true },
            });
            const estimated = !Array.isArray(result?.segments);
            const segments = estimated ? estimateSegments(result?.text, seconds) : result.segments;
            for (const segment of segments) {
                if (!Number.isFinite(segment?.start) || !Number.isFinite(segment.end) || typeof segment.text !== 'string') {
                    throw Error('Invalid subtitle timing returned.');
                }
                const start = from + Math.max(0, segment.start);
                const end = from + Math.min(seconds, segment.end);
                if (start < end && segment.text.trim()) cues.push({ start, end, text: segment.text.trim(),
                    size: 5, color: '#ffffff', x: 50, y: 88, automatic: true, estimated });
            }
        }
        progress((from + seconds - clip.in) / (clip.out - clip.in));
    }
    if (!cues.length) throw Error('No speech detected in the trimmed clip.');
    return cues;
}
