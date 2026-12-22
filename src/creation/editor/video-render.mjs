import {
    Input, BlobSource, ALL_FORMATS, CanvasSink, Output, BufferTarget, Mp4OutputFormat,
    WebMOutputFormat, CanvasSource, AudioBufferSource, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';
import { dimensions, duration, lengthOf, fades, fadeAt, clamp } from './video-timeline.mjs';
import { cameraAt, composite, sourceAt } from './video-tracks.mjs';

export async function openMedia(blob, name, audioOnly, signal) {
    signal.throwIfAborted();
    const generic = !blob.type || blob.type === 'application/octet-stream';
    if (!audioOnly && (/^image\/(png|jpeg|webp)$/.test(blob.type) || (generic && /\.(png|jpe?g|webp)$/i.test(name)))) {
        const poster = await createImageBitmap(blob);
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
    if (audioTrack) {
        const decoder = new OfflineAudioContext(2, 1, 48000);
        asset.audio = await decoder.decodeAudioData(await blob.arrayBuffer());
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
    if (track) {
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

// Each overlapping source gets a sequential decoder, shared across primary clip boundaries.
function layerFrames(project, assets, fps, seconds) {
    const readers = new Map();
    function visible(track, time) {
        return sourceAt(track, time) !== null && (track.kind !== 'camera' || cameraAt(project, time) === track);
    }
    for (const track of project.tracks) {
        if (track.kind === 'audio' || track.hidden) continue;
        const asset = assets.get(track.source);
        function* timestamps() {
            for (let n = 0; n / fps < seconds; n++) {
                if (visible(track, n / fps)) yield Math.max(asset.first, sourceAt(track, n / fps));
            }
        }
        const stream = asset.still ? null : new CanvasSink(asset.track, { poolSize: 2 }).canvasesAtTimestamps(timestamps());
        readers.set(track, stream);
    }
    const frames = new Map();
    const frameFor = track => frames.get(track);
    return {
        async read(time) {
            frames.clear();
            for (const [track, stream] of readers) {
                if (!visible(track, time)) continue;
                const image = stream ? (await stream.next()).value?.canvas : assets.get(track.source).poster;
                if (!image) throw Error('Could not decode ' + assets.get(track.source).name);
                frames.set(track, image);
            }
            return frameFor;
        },
        async close() {
            for (const stream of readers.values()) await stream?.return();
        },
    };
}

export async function encode(project, assets, limit, fps, progress, signal) {
    const original = assets.get('original');
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = dimensions(project.ratio, original.width, original.height, limit);
    const ctx = canvas.getContext('2d', { alpha: false });
    const seconds = duration(project.clips);
    const sound = (project.music?.volume > 0 && project.music.start < seconds)
        || project.clips.some(c => c.volume > 0 && assets.get(c.source).audio)
        || project.tracks.some(t => !t.muted && t.kind !== 'camera' && t.start < seconds && t.volume > 0 && assets.get(t.source).audio);
    const mp4 = await canEncodeVideo('avc', { width: canvas.width, height: canvas.height })
        && (!sound || await canEncodeAudio('aac', { sampleRate: 48000, numberOfChannels: 2 }));
    const output = new Output({ format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), target: new BufferTarget() });
    const video = new CanvasSource(canvas, { codec: mp4 ? 'avc' : 'vp9', bitrate: 6_000_000 });
    output.addVideoTrack(video, { frameRate: fps });
    const audio = sound && new AudioBufferSource({ codec: mp4 ? 'aac' : 'opus', bitrate: 160000 });
    if (audio) output.addAudioTrack(audio);
    await output.start();
    const layers = layerFrames(project, assets, fps, seconds);
    try {
        if (audio) {
            // Keep the stereo mix buffer below 4 MB. Use absolute sample offsets so
            // consecutive buffers meet exactly and fades continue across boundaries.
            const rate = 48000;
            const samples = Math.ceil(seconds * rate);
            const chunk = 10 * rate;
            for (let first = 0; first < samples; first += chunk) {
                signal.throwIfAborted();
                const length = Math.min(chunk, samples - first);
                const context = new OfflineAudioContext(2, length, rate);
                mix(context, project, assets, first / rate, (first + length) / rate);
                const rendered = await context.startRendering();
                signal.throwIfAborted();
                await audio.add(rendered);
            }
            audio.close();
        }
        let start = 0;
        let n = 0;
        for (const clip of project.clips) {
            const asset = assets.get(clip.source);
            const end = start + lengthOf(clip);
            const firstFrame = n;
            const sourceTime = i => clip.in + (i / fps - start) * clip.speed;
            // The camera replaces the base picture. Main audio and titles still follow the clip.
            function needsMain(i) {
                if (!project.cuts.length) return true;
                const angle = cameraAt(project, i / fps);
                return !angle || angle.hidden;
            }
            function* times() {
                for (let i = firstFrame; i / fps < end; i++) {
                    if (needsMain(i)) yield Math.max(asset.first, sourceTime(i));
                }
            }
            let stream;
            try {
                for (; n / fps < end; n++) {
                    signal.throwIfAborted();
                    let image = asset.poster;
                    if (!asset.still && needsMain(n)) {
                        stream ??= new CanvasSink(asset.track, { poolSize: 2 }).canvasesAtTimestamps(times());
                        image = (await stream.next()).value?.canvas;
                        if (!image) throw Error('Cannot decode this frame. Try another source.');
                    }
                    const time = n / fps;
                    const frameFor = await layers.read(time);
                    composite(ctx, clip, sourceTime(n), image, project, time, frameFor);
                    await video.add(time, Math.min(1 / fps, seconds - time));
                    progress(clamp((n + 1) / fps / seconds, 0, 1));
                }
            } finally {
                await stream?.return();
            }
            start = end;
        }
        video.close();
        await output.finalize();
        const extension = mp4 ? 'mp4' : 'webm';
        return { extension, blob: new Blob([output.target.buffer], { type: 'video/' + extension }) };
    } catch (error) {
        await output.cancel();
        throw error;
    } finally {
        await layers.close();
    }
}
