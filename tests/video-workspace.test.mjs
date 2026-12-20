import test from 'node:test';
import assert from 'node:assert/strict';
import { clock, hitTest, outline, rulerStep, snapTime, viewport, visibleObjects } from '../src/creation/editor/video-workspace.mjs';
import { newClip } from '../src/creation/editor/video-timeline.mjs';
import { makeTrack } from '../src/creation/editor/video-tracks.mjs';

test('time labels roll over at a minute and ruler spacing follows zoom', () => {
    assert.equal(clock(59.999), '1:00.00');
    assert.equal(clock(64.5), '1:04.50');
    assert.equal(rulerStep(6, 1200), .5);
    assert.equal(rulerStep(6, 600), 1);
    assert.equal(rulerStep(.1, 1200), .01);
    assert.ok(Number.isFinite(rulerStep(60, 0)));
});

test('snapping uses the closest boundary within the supplied time tolerance', () => {
    assert.equal(snapTime(4.09, [4, 4.1], .2), 4.1);
    assert.equal(snapTime(4.09, [4], .05), 4.09);
    assert.equal(snapTime(.02, [0], .03), 0);
});

test('selection follows the video rectangle and clips at the output edges', () => {
    const view = viewport({ width: 1920, height: 1080, clientWidth: 800, clientHeight: 600 });
    assert.deepEqual(view, { width: 800, height: 450, top: 75, left: 0 });
    const box = { style: {} };
    outline(box, view, { x: 0, y: .5, w: .5, h: 2 });
    assert.deepEqual(box.style, { left: '0px', top: '75px', width: '200px', height: '450px' });
    outline(box, view, null);
    assert.equal(box.hidden, true);
});

test('hit testing prefers visible tracked text, then overlays, then framed footage', () => {
    const clip = newClip('main', 6);
    const photo = { still: true, poster: { width: 300, height: 150 } };
    const assets = new Map([['main', { width: 800, height: 450 }], ['photo', photo]]);
    const overlay = makeTrack('photo', photo, 'overlay', 1);
    Object.assign(overlay, { rotation: 90, scale: .5 });
    const title = { text: 'Sky', x: 40, y: 50, size: 5, start: 1, end: 3, path: [[1, 10, 0]] };
    clip.titles.push(title);
    const project = { tracks: [overlay], cuts: [] };
    const ctx = { canvas: { width: 800, height: 450 }, save() {}, restore() {}, measureText: () => ({ width: 40 }) };
    const hit = (x, y, time = 2) => hitTest(visibleObjects(ctx, assets, project, time,
        { clip, sourceTime: time }), x, y, ctx.canvas)?.target;
    assert.equal(hit(.5, .5), title);
    assert.equal(hit(.5, .65), overlay);
    assert.equal(hit(.65, .5), clip);
    assert.equal(hit(.5, .5, 3), overlay);
    assert.equal(hit(.5, .5, .5), clip);
    assert.equal(hit(.5, -.01), undefined);
    overlay.hidden = true;
    assert.equal(hit(.5, .65), clip);
    clip.scale = .5;
    assert.equal(hit(.05, .5), undefined);
});
