import { isRecord } from '../onboarding/model';
import { parseHistoryFiles } from '../history/history-data';

export type VideoNote = {
  artifactId: string;
  seconds: number;
  comment: string;
  strokes: [number, number][][];
};

export type ReviewVideo = { messageId?: string; id: string; title: string; src?: string; file?: File; readOnly?: boolean; revision?: string };

export function videoNoteText(note: VideoNote) {
  return `At ${note.seconds.toFixed(3)} s: ${note.comment}`;
}

export function savedVideoIds(answer: string) {
  return Array.from(answer.matchAll(/^```video[ \t]*\r?\n([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})[ \t]*\r?\n```[ \t]*$/gim), match => match[1]);
}

export function readCreationSkills(payload: unknown) {
  if (!isRecord(payload) || !Array.isArray(payload.skills) || typeof payload.selected !== 'string') {
    throw new Error('Could not read your video skills.');
  }
  const skills = payload.skills.flatMap((skill: unknown) =>
    isRecord(skill) && typeof skill.id === 'string' && typeof skill.name === 'string'
      && typeof skill.instructions === 'string'
      ? [{ id: skill.id, name: skill.name, instructions: skill.instructions }] : []);
  return { skills, selected: payload.selected };
}

export function videoDownloadUrl(payload: unknown, id: string) {
  const file = parseHistoryFiles(payload).find(file => file.id === `upload-${id}`);
  const link = file?.links.find(link => link.label === 'Open file' && link.href.startsWith('https://'));
  if (link) return link.href;
  throw new Error('The video link is unavailable.');
}

export function readSavedCreationVideos(payload: unknown): ReviewVideo[] {
  if (!isRecord(payload) || !Array.isArray(payload.content)) throw new Error('Could not read saved videos.');
  const files = new Map(parseHistoryFiles(payload).map(file => [file.id, file]));
  return payload.content.flatMap((row: unknown) => {
    if (!isRecord(row) || row.content_type !== 'upload' || typeof row.reference_id !== 'string' || !isRecord(row.metadata)) return [];
    const { mime_type, is_generated, creation_revision } = row.metadata;
    if (typeof mime_type !== 'string' || !mime_type.startsWith('video/')) return [];
    const file = files.get(`upload-${row.reference_id}`);
    if (!file) return [];
    const src = file.links.find(link => link.label === 'Open file' && link.href.startsWith('https://'))?.href;
    const revision = typeof creation_revision === 'string' && creation_revision ? creation_revision : undefined;
    return [{ id: row.reference_id, messageId: file.messageId, title: file.name, src, revision, readOnly: is_generated !== true && !revision }];
  });
}
