// Offsets are timeline seconds. A later camera recording has a positive start.
const bins = 100;
const maxSeconds = 300;

function envelope(buffer, from, seconds) {
    const data = buffer.getChannelData(0);
    const count = Math.floor(Math.min(maxSeconds, seconds, buffer.duration - from) * bins);
    if (count < 75) return null;
    const values = new Float64Array(count);
    const stride = buffer.sampleRate / bins;
    const origin = Math.floor(from * buffer.sampleRate);
    for (let i = 0; i < count; i++) {
        let energy = 0;
        const end = origin + Math.floor((i+1)*stride);
        for (let j = origin + Math.floor(i*stride); j < end; j++) energy += data[j] ** 2;
        values[i] = Math.log1p(500 * Math.sqrt(energy / stride));
    }
    // Suppress level differences and emphasize attacks such as claps and consonants.
    for (let i = count - 1; i > 0; i--) values[i] -= values[Math.max(0, i-3)] * .8;
    values[0] *= .2;
    return values;
}

function correlation(a, b, lag, step) {
    const first = Math.max(0, -lag);
    const last = Math.min(b.length, a.length - lag);
    let sumA = 0, sumB = 0, aa = 0, bb = 0, ab = 0, n = 0;
    for (let i = first; i < last; i += step) {
        const x = a[i + lag], y = b[i];
        sumA += x; sumB += y;
        aa += x*x; bb += y*y; ab += x*y;
        n++;
    }
    const va = aa - sumA*sumA/n, vb = bb - sumB*sumB/n;
    if (Math.min(va,vb) < .0004*n) return 0;
    return (ab - sumA*sumB/n) / Math.sqrt(va*vb);
}

export async function alignAudio(reference, camera, signal, progress = () => {}) {
    if (!reference.buffer || !camera.buffer) return null;
    signal.throwIfAborted();
    return matchEnvelope(reference, envelope(reference.buffer, reference.from, reference.seconds), camera, signal, progress);
}

async function matchEnvelope(reference, a, camera, signal, progress) {
    signal.throwIfAborted();
    if (!a || !camera.buffer) return null;
    const b = envelope(camera.buffer, camera.from, camera.seconds);
    if (!b) return null;
    const shortest = Math.min(a.length, b.length);
    const overlap = Math.max(65, Math.min(1000, Math.ceil(shortest * .45)));
    const low = overlap - b.length, high = a.length - overlap;
    const scores = new Float64Array(high - low + 1);
    let best = low;
    let deadline = 0;
    const step = Math.max(1, Math.floor(shortest / 1800));
    for (let lag = low; lag <= high; lag++) {
        if ((lag-low) % 256 === 0 && performance.now() >= deadline) {
            signal.throwIfAborted();
            progress((lag-low)/(high-low || 1));
            await (globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)));
            signal.throwIfAborted();
            deadline = performance.now() + 10;
        }
        const score = correlation(a,b,lag,step);
        scores[lag-low] = score;
        if (score > scores[best-low]) best = lag;
    }
    const peak = scores[best-low];
    if (peak < .55) return null;
    // Reject competing peaks outside the original 80 ms neighborhood.
    for (let lag = low; lag <= high; lag++) {
        if (Math.abs(lag - best) > 8 && peak - scores[lag-low] < .09) return null;
    }
    const confidence = correlation(a,b,best,1);
    if (confidence < .55) return null;
    return { start: reference.start + best / bins, confidence };
}

export async function syncAngles(project, assets, progress, signal, cameras = project.tracks.filter(t => t.kind === 'camera')) {
    // Reference a continuous, unretimed section of the main sequence.
    let start = 0;
    let reference;
    for (const clip of project.clips) {
        const buffer = assets.get(clip.source).audio;
        const seconds = clip.out - clip.in;
        if (buffer && clip.speed === 1 && seconds > (reference?.seconds ?? 0)) {
            reference = { buffer, seconds, from: clip.in, start };
        }
        start += seconds / clip.speed;
    }
    if (!reference) throw Error('Use a main clip with sound at normal speed.');
    signal.throwIfAborted();
    const main = envelope(reference.buffer, reference.from, reference.seconds);
    const results = [];
    for (const [i, track] of cameras.entries()) {
        const camera = { buffer: assets.get(track.source).audio, from: track.in, seconds: track.out-track.in };
        const match = await matchEnvelope(reference, main, camera, signal, value => progress((i+value)/cameras.length));
        results.push({ track, match });
        progress((i+1)/cameras.length);
    }
    return results;
}

export function applyAlignment(results) {
    let count = 0;
    for (const { track, match } of results) {
        if (match) {
            track.start = match.start;
            track.sync = 'Synced · ' + (track.start >= 0 ? '+' : '') + track.start.toFixed(2) + ' s';
            count++;
        } else track.sync = 'Uncertain · kept offset';
    }
    return count;
}
