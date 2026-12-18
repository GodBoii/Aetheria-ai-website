import test from 'node:test';
import assert from 'node:assert/strict';
import { alignAudio, syncAngles } from '../src/creation/editor/video-sync.mjs';

function audio(samples) {
    return { sampleRate: 16000, duration: samples.length/16000, getChannelData: () => samples };
}
function reading(samples) {
    return { buffer: audio(samples), start: 0, from: 0, seconds: samples.length/16000 };
}
const recording = Float32Array.from({ length: 16000*12 }, (_,i) =>
    Math.sin(i*.1) * (.01 + Math.abs(Math.sin(i*i*1e-8)) ** 7));

test('waveforms align earlier and later cameras despite gain differences', async () => {
    const main = reading(recording);
    const camera = reading(recording.slice(17440).map(x => x * .36));
    const { signal } = new AbortController();
    assert.equal((await alignAudio(main,camera,signal)).start, 1.09);
    assert.equal((await alignAudio(camera,main,signal)).start, -1.09);
    const project = { clips: [{ source: 'a', in: .3, out: 11, speed: 1 }],
        tracks: [{ source: 'b', kind: 'camera', in: 0, out: 10 }] };
    const assets = new Map([['a',{audio: main.buffer}],['b',{audio: camera.buffer}]]);
    const results = await syncAngles(project,assets,()=>{},signal);
    assert.equal(results[0].match.start,.79);
});

test('silence, ambiguous loops, missing audio and cancellation never guess a cut', async () => {
    const controller = new AbortController();
    const main = reading(recording);
    const loop = reading(recording.map((_, i) => recording[i % 16000]));
    assert.equal(await alignAudio(main, reading(new Float32Array(64000)), controller.signal), null);
    assert.equal(await alignAudio(loop,loop,controller.signal), null);
    assert.equal(await alignAudio(main,{},controller.signal), null);
    controller.abort();
    await assert.rejects(alignAudio(main,main,controller.signal), { name: 'AbortError' });
});

test('multicam alignment reads the reference once and stops after cancellation', async () => {
    let reads = 0;
    const reference = audio(recording);
    reference.getChannelData = () => { reads++; return recording; };
    const assets = new Map([['main', { audio: reference }], ['a', { audio: audio(recording) }],
        ['b', { audio: audio(recording.slice(16000)) }]]);
    const project = {
        clips: [{ source: 'main', in: 0, out: 12, speed: 1 }],
        tracks: ['a', 'b'].map(source => ({ kind: 'camera', source, in: 0, out: 11 })),
    };
    const controller = new AbortController();
    const matches = await syncAngles(project, assets, () => {}, controller.signal);
    assert.deepEqual(matches.map(result => result.match.start), [0, 1]);
    assert.equal(reads, 1);
    await assert.rejects(syncAngles(project, assets, () => controller.abort(), controller.signal),
        { name: 'AbortError' });
});

test('tracking loupe keeps the center sharp and refracts a stripe at the rim', async () => {
    const { refract } = await import('../src/creation/editor/video-targets.mjs');
    const grid = { width: 112, data: new Uint8ClampedArray(4*112*112) };
    const lens = { data: new Uint8ClampedArray(grid.data.length) };
    const pixel = x => (56*112+x)*4;
    for (const x of [56,103]) grid.data.fill(255,pixel(x),pixel(x)+4);
    refract(grid,lens);
    assert.equal(lens.data[pixel(56)],255);
    assert.ok(lens.data[pixel(103)] < 80);
    assert.ok(lens.data[pixel(106)] > 200);
    assert.equal(lens.data[3],0);
});
