export const maxAttachments = 20;
export const maxAttachmentSize = 100 * 1024 * 1024;
export const maxTextAttachmentSize = 4 * 1024 * 1024;

const legacyTextTypes: Readonly<Record<string, string>> = {
  js: 'application/x-javascript', jsx: 'application/x-javascript', py: 'application/x-python',
  txt: 'text/plain', html: 'text/html', htm: 'text/html', css: 'text/css',
  csv: 'text/csv', xml: 'text/xml', rtf: 'text/rtf',
};
const textExtensions = /^(?:md|json|ts|tsx|java|cpp|c|h|cs|php|rb|go|rs|swift|kt|scala|sh|bat|ps1|ya?ml|sql|log)$/i;
const mediaTypes: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', pdf: 'application/pdf',
};

export function attachmentInfo(file: File) {
  const extension = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
  const legacyText = Object.hasOwn(legacyTextTypes, extension);
  const mediaType = Object.hasOwn(mediaTypes, extension) ? mediaTypes[extension] : 'application/octet-stream';
  const type = legacyText ? legacyTextTypes[extension] : (
    file.type && file.type !== 'application/octet-stream' ? file.type : mediaType
  );
  if (legacyText || type.startsWith('text/') || textExtensions.test(extension)) return { kind: 'text', type, legacyText } as const;
  if (type.startsWith('image/')) return { kind: 'image', type } as const;
  if (type.startsWith('audio/')) return { kind: 'audio', type } as const;
  if (type.startsWith('video/') || /^(mp4|mov|webm|m4v|avi|mkv|flv|wmv)$/.test(extension)) return { kind: 'video', type } as const;
  if (type === 'application/pdf' || extension === 'pdf') return { kind: 'pdf', type: 'application/pdf' } as const;
  return { kind: 'binary', type, supported: /^(?:docx?|xlsx?|pptx?)$/.test(extension) } as const;
}

export function isVideo(file: File) { return attachmentInfo(file).kind === 'video'; }

export function fileKey(file: File) { return JSON.stringify([file.name, file.size, file.lastModified]); }

export function attachmentError(file: File, ultra: boolean): string | undefined {
  const info = attachmentInfo(file);
  if (file.size > maxAttachmentSize) return `${file.name} exceeds the 100 MB attachment limit.`;
  if (info.kind === 'text' && file.size > maxTextAttachmentSize) return `${file.name} exceeds the 4 MB text attachment limit.`;
  if (info.kind === 'video' && ultra) return `Turn off Ultra Think to attach ${file.name}.`;
  if (info.kind === 'binary' && !info.supported) return `Unsupported file type: ${file.name}.`;
}
