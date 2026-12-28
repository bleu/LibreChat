export const PUBLISH = 'publish_file_mcp_publication';
export const PREVIEW = 'preview_publication_mcp_publication';

export const formats = {
  xlsx: 'com_ui_publication_xlsx',
  csv: 'com_ui_publication_csv',
  docx: 'com_ui_publication_docx',
  pdf: 'com_ui_publication_pdf',
  txt: 'com_ui_publication_txt',
} as const;

export const isPublication = (name: string) => name === PUBLISH;

export function object(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return;
    }
  }
  if (value != null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

const hidden = /[\p{Cc}\p{Bidi_Control}]/u;

export function publication(value: unknown) {
  const args = object(value);
  if (!args) return;
  const { source, destination, size, sha256, version_id: version } = args;
  if (
    typeof source !== 'string' ||
    source.length === 0 ||
    /[\\/]/u.test(source) ||
    typeof destination !== 'string' ||
    !/^G:\\/iu.test(destination) ||
    hidden.test(source) ||
    hidden.test(destination) ||
    destination.includes('/') ||
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/iu.test(sha256) ||
    (version != null && (typeof version !== 'string' || !/^[a-z0-9-]+$/iu.test(version))) ||
    (args.proof != null && args.proof !== '')
  )
    return;

  const extension = source.slice(source.lastIndexOf('.') + 1).toLowerCase();
  const split = destination.lastIndexOf('\\');
  const name = destination.slice(split + 1);
  if (
    !source.includes('.') ||
    !Object.hasOwn(formats, extension) ||
    !name.toLowerCase().endsWith(`.${extension}`) ||
    name.length <= extension.length + 1
  )
    return;

  return {
    source,
    destination,
    size,
    sha256,
    version: version ?? undefined,
    name,
    folder: destination.slice(0, split + 1),
    format: formats[extension as keyof typeof formats],
  };
}
