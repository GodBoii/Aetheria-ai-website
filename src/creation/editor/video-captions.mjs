import { lengthOf } from './video-timeline.mjs';

function parseTime(value) {
    const match = /^(\d{1,3}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value);
    if (!match) throw Error('Invalid subtitle time. Use HH:MM:SS,mmm.');
    const [, hours, minutes, seconds, ms] = match.map(Number);
    return hours * 3600 + minutes * 60 + seconds + ms / 1000;
}

export function parseCaptions(text) {
    // A blank line inside a title is text unless another cue header follows.
    const blocks = text.replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n(?=[ \t]*(?:\d+[ \t]*\n[ \t]*)?\d{1,3}:[0-5]\d:[0-5]\d[,.]\d{3}[ \t]*-->[ \t]*\d{1,3}:[0-5]\d:[0-5]\d[,.]\d{3}[ \t]*(?:\n|$))/);
    return blocks.map(block => {
        const lines = block.split('\n');
        if (/^\d+$/.test(lines[0].trim())) lines.shift();
        const [from, to] = lines.shift().trim().split(/\s*-->\s*/);
        const start = parseTime(from);
        const end = parseTime(to);
        const value = lines.join('\n').trim();
        if (end <= start || !value || value.length > 500) throw Error('Invalid subtitle duration or text.');
        return { start, end, text: value };
    });
}

// Attach each cue to the portion of source footage it covers so later cuts carry it along.
export function attachCaptions(clips, cues) {
    let offset = 0;
    let added = 0;
    for (const clip of clips) {
        const end = offset + lengthOf(clip);
        for (const cue of cues) {
            if (cue.end <= offset || cue.start >= end) continue;
            clip.titles.push({
                text: cue.text, color: '#ffffff', size: 5, x: 50, y: 88,
                start: Math.max(clip.in, clip.in + (cue.start - offset) * clip.speed),
                end: Math.min(clip.out, clip.in + (cue.end - offset) * clip.speed),
            });
            added++;
        }
        offset = end;
    }
    return added;
}

function formatTime(seconds) {
    const ms = Math.round(seconds * 1000);
    const pad = n => String(Math.floor(n)).padStart(2, '0');
    return pad(ms / 3600000) + ':' + pad(ms / 60000 % 60) + ':' + pad(ms / 1000 % 60)
        + ',' + String(ms % 1000).padStart(3, '0');
}

export function subtitles(clips) {
    let offset = 0;
    const cues = [];
    for (const clip of clips) {
        for (const title of clip.titles) {
            if (!title.text.trim() || title.end <= clip.in || title.start >= clip.out) continue;
            cues.push({
                start: offset + (Math.max(clip.in, title.start) - clip.in) / clip.speed,
                end: offset + (Math.min(clip.out, title.end) - clip.in) / clip.speed,
                text: title.text.trim(),
            });
        }
        offset += lengthOf(clip);
    }
    return cues.sort((a, b) => a.start - b.start).map((cue, i) =>
        `${i + 1}\n${formatTime(cue.start)} --> ${formatTime(cue.end)}\n${cue.text}\n`).join('\n');
}

// Older dictation servers return only text. Keep cues editable and flag their estimated timing.
export function estimateSegments(text, seconds) {
    if (typeof text !== 'string') throw Error('Invalid transcription response.');
    const words = text.match(/\S+/gu) ?? [];
    const segments = [];
    for (let i = 0; i < words.length; i += 7) {
        const end = Math.min(words.length, i + 7);
        segments.push({ start: seconds * i / words.length, end: seconds * end / words.length,
            text: words.slice(i, end).join(' ') });
    }
    return segments;
}
