import { Input, BlobSource, ALL_FORMATS, CanvasSink } from 'mediabunny';
import { lengthOf, fades, fadeAt } from './video-timeline.mjs';

export async function openMedia(blob, name, audioOnly, signal) {
    signal.throwIfAborted();
    const generic = !blob.type || blob.type === 'application/octet-stream';
    if (!audioOnly && (/^image\/(png|jpeg|webp)$/.test(blob.type) || (generic && /\.(png|jpe?g|webp)$/i.test(name)))) {
        const poster = await createImageBitmap(blob);
        if (signal.aborted) {
            poster.close();
            signal.throwIfAborted();
        }
        signal.addEventListener('abort', () => poster.close(), { once: true });
        const strip = document.createElement('canvas');
        strip.width = 96;
        strip.height = 54;
        const scale = Math.max(96 / poster.width, 54 / poster.height);
        const width = poster.width * scale;
        const height = poster.height * scale;
        strip.getContext('2d').drawImage(poster, (96 - width) / 2, (54 - height) / 2, width, height);
        return { blob, name, poster, strip, still: true, end: 3600 };
    }
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    signal.addEventListener('abort', () => input.dispose(), { once: true });
    const track = !audioOnly && await input.getPrimaryVideoTrack();
    if (!audioOnly && (!track || !await track.canDecode())) throw Error('Choose a supported video such as H.264 MP4.');
    const audioTrack = await input.getPrimaryAudioTrack();
    if (audioOnly && !audioTrack) throw Error('No audio track found.');
    const end = await (track || audioTrack).computeDuration();
    if (!Number.isFinite(end) || end <= 0) throw Error('Cannot determine media duration.');
    const asset = { blob, name, end };
    async function prepareAudio() {
        if (!audioTrack) return;
        const decoder = new OfflineAudioContext(2, 1, 48000);
        const bytes = await blob.arrayBuffer();
        signal.throwIfAborted();
        asset.audio = await decoder.decodeAudioData(bytes);
        signal.throwIfAborted();
        const samples = asset.audio.getChannelData(0);
        const wave = document.createElement('canvas');
        wave.width = 600;
        wave.height = 40;
        const ctx = wave.getContext('2d');
        ctx.fillStyle = '#69dbbf';
        for (let x = 0; x < wave.width; x += 2) {
            let peak = 0;
            const step = samples.length / wave.width;
            for (let i = Math.floor(x * step); i < (x + 2) * step; i += Math.max(1, Math.floor(step / 80))) {
                peak = Math.max(peak, Math.abs(samples[i] || 0));
            }
            ctx.fillRect(x, 20 - peak * 20, 1.5, Math.max(1, peak * 40));
        }
        asset.wave = wave.toDataURL();
    }
    async function prepareVideo() {
        if (!track) return;
        asset.first = await track.getFirstTimestamp();
        asset.track = track;
        asset.width = await track.getDisplayWidth();
        asset.height = await track.getDisplayHeight();
        const strip = document.createElement('canvas');
        strip.width = 960;
        strip.height = 54;
        const ctx = strip.getContext('2d');
        const sink = new CanvasSink(track, { width: 96, height: 54, fit: 'cover', poolSize: 1 });
        let i = 0;
        for await (const item of sink.canvasesAtTimestamps(Array.from({ length: 10 }, (_, n) =>
            Math.max(asset.first, end * (n + .5) / 10)))) {
            signal.throwIfAborted();
            if (item) ctx.drawImage(item.canvas, 96 * i, 0);
            i++;
        }
        asset.strip = strip;
        const poster = await new CanvasSink(track, { width: Math.min(asset.width, 960) }).getCanvas(asset.first);
        signal.throwIfAborted();
        asset.poster = poster?.canvas;
        asset.video = document.createElement('video');
        asset.video.preload = 'auto';
        asset.video.muted = true;
        asset.video.playsInline = true;
        const url = URL.createObjectURL(blob);
        signal.addEventListener('abort', () => {
            asset.video.pause();
            asset.video.removeAttribute('src');
            asset.video.load();
            URL.revokeObjectURL(url);
        }, { once: true });
        asset.video.src = url;
    }
    // Audio decoding and the timeline thumbnails use independent decoders.
    await Promise.all([prepareAudio(), prepareVideo()]);
    signal.throwIfAborted();
    return asset;
}

export function mix(context, project, assets, offset, until = Infinity) {
    const nodes = [];
    const origin = context.currentTime;
    function schedule(buffer, start, from, seconds, speed, volume, envelope) {
        const [up, down, , end = 0, peak = 1] = envelope;
        if (!buffer || !volume || start >= until || start + seconds <= offset || seconds <= 0) return;
        const skipped = Math.max(0, offset - start);
        const when = origin + Math.max(0, start - offset);
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.playbackRate.value = speed;
        const gain = context.createGain();
        node.connect(gain).connect(context.destination);
        const initial = fadeAt(envelope, seconds, skipped);
        gain.gain.setValueAtTime(volume * initial, when);
        if (up > skipped) gain.gain.linearRampToValueAtTime(volume * peak, when + up - skipped);
        if (down) {
            if (seconds - down > skipped) gain.gain.setValueAtTime(volume * peak, when + seconds - down - skipped);
            gain.gain.linearRampToValueAtTime(volume * end, when + seconds - skipped);
        }
        node.start(when, from + skipped * speed);
        node.stop(when + seconds - skipped);
        nodes.push(node);
    }
    let start = 0;
    for (const clip of project.clips) {
        schedule(assets.get(clip.source).audio, start, clip.in, lengthOf(clip), clip.speed, clip.volume, fades(clip));
        start += lengthOf(clip);
    }
    for (const track of project.tracks) {
        if (!track.muted && track.kind !== 'camera' && track.start < start) {
            schedule(assets.get(track.source).audio, track.start, track.in, lengthOf(track), track.speed, track.volume, fades(track));
        }
    }
    const music = project.music;
    if (music) {
        const buffer = assets.get(music.source).audio;
        schedule(buffer, music.start, music.in, Math.min(buffer.duration - music.in, start - music.start),
            1, music.volume, [0, 0]);
    }
    return () => nodes.forEach(node => node.stop());
}

export async function encode(project, assets, limit, fps, progress, signal) {
    const writer = await import('./video-export.mjs');
    signal.throwIfAborted();
    return writer.encode(project, assets, limit, fps, progress, signal);
}
