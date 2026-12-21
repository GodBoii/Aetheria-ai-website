import test from 'node:test';
import assert from 'node:assert/strict';
import { draw, duration, framing, indexTimeline, locate, newClip, split, trackedPosition } from '../src/creation/editor/video-timeline.mjs';
import { estimateSegments, attachCaptions, parseCaptions, subtitles } from '../src/creation/editor/video-captions.mjs';

test('subtitle export preserves internal blank lines across multiple cues', () => {
    const clips = [newClip('original', 6)];
    const cues = [{ start: 0, end: 2, text: 'First\n\n2: Draft --> Publish\n\nSecond --> third' }, { start: 3, end: 5, text: 'Last' }];
    attachCaptions(clips, cues);
    assert.deepEqual(parseCaptions(subtitles(clips).replaceAll('\n', '\r\n')), cues);
});

test('indexed playback agrees with edit lookup at cuts and after retiming', () => {
    const clips = Array.from({ length: 300 }, (_, i) => ({
        ...newClip(String(i), 1 + i / 10), in: .1, speed: 1 + i % 4,
    }));
    function check() {
        const index = indexTimeline(clips);
        assert.equal(index.duration, duration(clips));
        for (const i of [0, 1, 128, 299, 300]) {
            const start = duration(clips.slice(0, i));
            assert.equal(index.start(i), start);
            for (const t of [start - .001, start, start + .001]) {
                assert.deepEqual(index.locate(t), locate(clips, t));
            }
        }
    }
    check();
    clips.reverse();
    clips[0].speed = .25;
    check();
});

test('tracked titles interpolate between samples and hold their endpoints', () => {
    const title = { x: 20, y: 30, path: [[1, 0, 2], [2, 4, 0], [4, 8, -2]] };
    assert.deepEqual(trackedPosition(title, 0), { x: 20, y: 32 });
    assert.deepEqual(trackedPosition(title, 2), { x: 24, y: 30 });
    assert.deepEqual(trackedPosition(title, 3), { x: 26, y: 29 });
    assert.deepEqual(trackedPosition(title, 5), { x: 28, y: 28 });
});

test('splitting a trimmed, retimed pan preserves duration, framing and independent text edits', () => {
    const clip = { ...newClip('original', 9), in: 1, speed: 2, endFrame: { x: 20, y: -10, scale: 2 } };
    clip.titles.push({ start: 1, end: 9, text: 'Original' });
    const clips = [clip];
    assert.equal(split(clips, 0), false);
    assert.equal(split(clips, 4), false);
    assert.equal(split(clips, 1), true);
    assert.equal(duration(clips), 4);
    assert.equal(locate(clips, 1).index, 1);
    assert.equal(locate(clips, 1).sourceTime, 3);
    assert.deepEqual(framing(clips[0], 3), framing(clips[1], 3));
    assert.deepEqual(framing(clips[1], 5), framing(clip, 5));
    clips[0].titles[0].text = 'A';
    assert.equal(clips[1].titles[0].text, 'Original');
});

test('repeated cuts preserve picture levels inside both fades after a draft round trip', () => {
    const image = { width: 16, height: 9 };
    function alpha(clips, time) {
        const { clip, sourceTime } = locate(clips, time);
        const context = new Proxy({ canvas: image }, { get: (target, key) => target[key] ?? (() => {}) });
        draw(context, image, clip, sourceTime);
        return context.globalAlpha;
    }
    for (const [fadeIn, fadeOut] of [[4, 2], [5, 5], [0, 4], [4, 0], [0, 0]]) {
        const original = [{ ...newClip('a', 17), in: 1, speed: 2, fadeIn, fadeOut }];
        let clips = structuredClone(original);
        for (const cut of [2, 1, 7, 6.5, 5, 3, 4]) {
            assert.ok(split(clips, cut));
            clips = JSON.parse(JSON.stringify(clips));
            for (let i = 0; i <= 240; i++) {
                assert.ok(Math.abs(alpha(clips, i / 30) - alpha(original, i / 30)) < 1e-9);
            }
        }
    }
});

test('SRT cues follow source footage across clips, speed changes, trims and reordering', () => {
    const clips = [{ ...newClip('a', 5), in: 1, speed: 2 }, newClip('b', 4)];
    const cues = parseCaptions('1\r\n00:00:01,000 --> 00:00:03,500\r\nHello\r\nworld\r\n');
    assert.equal(attachCaptions(clips, cues), 2);
    assert.equal(clips[0].titles[0].start, 3);
    assert.equal(clips[1].titles[0].end, 1.5);
    clips.reverse();
    clips[0].out = 1;
    assert.deepEqual(parseCaptions(subtitles(clips)), [
        { start: 0, end: 1, text: 'Hello\nworld' },
        { start: 2, end: 3, text: 'Hello\nworld' },
    ]);
    assert.throws(() => parseCaptions('bad input'));
    assert.throws(() => parseCaptions('00:00:10,000 --> 00:00:00,000\ninvalid'));
});

test('plain dictation produces bounded estimated cues for older servers', () => {
    assert.deepEqual(estimateSegments('a b c d e f g h', 4), [
        {start: 0, end: 3.5, text: 'a b c d e f g'},
        {start: 3.5, end: 4, text: 'h'},
    ]);
    assert.deepEqual(estimateSegments(' ', 10), []);
    assert.throws(() => estimateSegments(null, 1));
});
