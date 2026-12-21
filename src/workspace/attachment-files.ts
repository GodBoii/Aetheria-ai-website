export const maxAttachments = 20;
export const maxAttachmentSize = 100 * 1024 * 1024;
export const maxTextAttachmentSize = 4 * 1024 * 1024;

export async function readAttachmentText(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding).decode(bytes);
}

const legacyTextTypes: Readonly<Record<string, string>> = {
  js: 'application/x-javascript', jsx: 'application/x-javascript', py: 'application/x-python',
  txt: 'text/plain', html: 'text/html', htm: 'text/html', css: 'text/css',
  csv: 'text/csv', tsv: 'text/tab-separated-values', xml: 'text/xml', rtf: 'text/rtf',
};
const textExtensions = /^(?:md|markdown|mmd|mermaid|xhtml|json|jsonl|ts|tsx|java|cpp|c|h|cs|php|rb|go|rs|swift|kt|scala|sh|bat|ps1|ya?ml|sql|log)$/i;
const mediaTypes: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', ogv: 'video/ogg',
  avi: 'video/x-msvideo', mkv: 'video/x-matroska', flv: 'video/x-flv', wmv: 'video/x-ms-wmv', pdf: 'application/pdf',
};

export function attachmentInfo(file: Pick<File, 'name' | 'type'>) {
  const extension = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? '';
  const legacyText = Object.hasOwn(legacyTextTypes, extension);
  const mediaType = Object.hasOwn(mediaTypes, extension) ? mediaTypes[extension] : 'application/octet-stream';
  const type = legacyText ? legacyTextTypes[extension] : (
    file.type && file.type !== 'application/octet-stream' ? file.type : mediaType
  );
  if (legacyText || type.startsWith('text/') || textExtensions.test(extension)) return { kind: 'text', type, legacyText } as const;
  if (type.startsWith('image/')) return { kind: 'image', type } as const;
  if (type.startsWith('audio/')) return { kind: 'audio', type } as const;
  if (type.startsWith('video/') || mediaType.startsWith('video/')) return { kind: 'video', type } as const;
  if (type === 'application/pdf' || extension === 'pdf') return { kind: 'pdf', type: 'application/pdf' } as const;
  return { kind: 'binary', type, supported: /^(?:docx?|xlsx?|pptx?)$/.test(extension) } as const;
}

export function isVideo(file: Pick<File, 'name' | 'type'>) { return attachmentInfo(file).kind === 'video'; }

const fileIds = new WeakMap<File, string>();

export function fileKey(file: File) {
  let id = fileIds.get(file);
  if (!id) {
    id = crypto.randomUUID();
    fileIds.set(file, id);
  }
  return id;
}

export function attachmentError(file: File, ultra: boolean): string | undefined {
  const info = attachmentInfo(file);
  if (file.size > maxAttachmentSize) return `${file.name} exceeds the 100 MB attachment limit.`;
  if (info.kind === 'text' && file.size > maxTextAttachmentSize) return `${file.name} exceeds the 4 MB text attachment limit.`;
  if (info.kind === 'video' && ultra) return `Turn off Ultra Think to attach ${file.name}.`;
  if (info.kind === 'binary' && !info.supported) return `Unsupported file type: ${file.name}.`;
}
