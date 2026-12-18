import { markTargets } from './video-targets.mjs';
import { cameraAt, composite, sourceAt } from './video-tracks.mjs';
import { paintAngles } from './video-track-controls.mjs';
import { draw } from './video-timeline.mjs';

export function videoMonitor(root, ctx, assets, signal, repaint, fail) {
    let active = new Set();
    let needed = new Set();
    const initialized = new WeakSet();
    const glow = document.createElement('canvas');
    glow.className = 've-reflection';
    glow.width = 36;
    glow.height = 20;
    glow.setAttribute('aria-hidden', 'true');
    ctx.canvas.after(glow);
    const backdrop = glow.getContext('2d');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let reflectedAt = -Infinity;
    function pause() {
        for (const video of active) video.pause();
        active.clear();
    }
    function sync(project, time, clip, sourceTime, panel, playing) {
        needed.clear();
        function align(track, t) {
            const asset = assets.get(track.source);
            const video = asset.video;
            if (!video) return;
            needed.add(video);
            if (!initialized.has(video)) {
                initialized.add(video);
                video.onseeked = video.onloadeddata = () => {
                    if (!signal.aborted && active.has(video)) repaint();
                };
                video.onerror = () => { if (!signal.aborted) fail('Could not preview ' + asset.name); };
            }
            if (video.playbackRate !== track.speed) video.playbackRate = track.speed;
            const target = Math.min(t, Math.max(0, asset.end - .001));
            const difference = Math.abs(video.currentTime - target);
            if (difference > .0001 && (!playing || !active.has(video) || (!video.seeking && difference > .1))) {
                video.currentTime = target;
            }
            if (playing && video.paused && !video.ended) {
                video.play().catch(error => {
                    if (error.name !== 'AbortError' && active.has(video) && !signal.aborted) fail(error.message);
                });
            }
        }
        align(clip, sourceTime);
        const angle = cameraAt(project, time);
        for (const track of project.tracks) {
            if (track.kind === 'audio' || track.hidden) continue;
            if (track.kind === 'camera' && panel !== 'Cameras' && track !== angle) continue;
            const t = sourceAt(track, time);
            if (t !== null) align(track, t);
        }
        for (const video of active) if (!needed.has(video)) video.pause();
        [active, needed] = [needed, active];
    }

    function paint(project, time, clip, sourceTime, panel, point) {
        function frameFor(track, t = sourceAt(track, time)) {
            const asset = assets.get(track.source);
            if (asset.still || (t === 0 && asset.poster)) return asset.poster;
            return asset.video?.readyState >= 2 ? asset.video : null;
        }
        const main = frameFor(clip, sourceTime);
        if (main) {
            if (panel === 'Motion') draw(ctx, main, clip, sourceTime);
            else composite(ctx, clip, sourceTime, main, project, time, frameFor);
            if (backdrop && !reduced.matches && (Math.abs(time-reflectedAt) > .12 || !active.size)) {
                backdrop.drawImage(ctx.canvas,0,0,glow.width,glow.height);
                reflectedAt = time;
            }
        }
        if (panel === 'Cameras') paintAngles(root, project, time, main, frameFor);
        markTargets(ctx.canvas, point, panel === 'Motion' && !assets.get(clip.source).still);
    }
    return { sync, pause, paint };
}
