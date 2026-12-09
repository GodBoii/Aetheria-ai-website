import { isRecord } from '../onboarding/model';
import { parseHistoryFiles } from '../history/history-data';

export type VideoNote = {
  artifactId: string;
  seconds: number;
  comment: string;
  strokes: [number, number][][];
};

export type ReviewVideo = { id: string; title: string; src?: string };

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
