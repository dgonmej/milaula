/* What a file is, for its card and its viewer. */
import type { CardItem } from './api.ts';
import { embedOf } from './embeds.ts';

export type Viewer = 'pdf' | 'image' | 'video' | 'audio' | 'office' | 'embed';
type Description = { kind: string; what: string; viewer?: Viewer };

const extension = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');
export const baseName = (name: string) => name.replace(/\.[A-Za-z0-9]{1,10}$/, '') || name;

/** The card's icon, what it is and, if it can be seen here, with which viewer */
export function describe(card: Pick<CardItem, 'name' | 'mimeType' | 'link'>): Description {
  const mime = card.mimeType ?? '';
  const ext = extension(card.name);
  if (mime === 'application/pdf' || ext === 'pdf') return { kind: 'book', what: 'PDF', viewer: 'pdf' };
  if (mime.startsWith('image/')) return { kind: 'image', what: 'Imagen', viewer: 'image' };
  if (mime.startsWith('video/')) return { kind: 'video', what: 'Vídeo', viewer: 'video' };
  if (mime.startsWith('audio/')) return { kind: 'music', what: 'Audio', viewer: 'audio' };
  if (ext === 'url' || ext === 'webloc') {
    // Those of some services are seen here (ML-33)
    const embed = embedOf(card.link);
    return embed ? { kind: embed.kind, what: embed.what, viewer: 'embed' } : { kind: 'link', what: 'Enlace' };
  }
  // Those of Office are seen with Microsoft's viewer (ML-30)
  const viewer = ['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'].includes(ext) ? ('office' as const) : undefined;
  if (['ppt', 'pptx', 'odp', 'key'].includes(ext)) return { kind: 'cards', what: 'Presentación', viewer };
  if (['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages'].includes(ext)) return { kind: 'sheet', what: 'Documento', viewer };
  if (['xls', 'xlsx', 'ods', 'csv', 'numbers'].includes(ext)) return { kind: 'sheet', what: 'Hoja de cálculo', viewer };
  if (['html', 'htm', 'sb3'].includes(ext)) return { kind: 'game', what: 'Actividad' };
  return { kind: 'file', what: ext ? `Archivo .${ext}` : 'Archivo' };
}

export function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 ** 2).toLocaleString('es-ES', { maximumFractionDigits: 1 })} MB`;
}

/** The address if it is a web page; a link that runs code («javascript:») or cannot be read gives undefined */
export function webAddress(address?: string) {
  const url = address && URL.canParse(address) ? new URL(address) : undefined;
  return url && ['http:', 'https:'].includes(url.protocol) ? url.href : undefined;
}

/** An address that stays in one line if it fits, and is broken at its dots if not (.address in board.css) */
export function breakable(address: string) {
  const element = document.createElement('span');
  element.className = 'address';
  element.append(...address.split(/(?=\.)/).flatMap((part, i) => (i === 0 ? [part] : [document.createElement('wbr'), part])));
  return element;
}

/** «https://www.ejemplo.es/algo» → «ejemplo.es» */
export const site = (address: string) => new URL(address).hostname.replace(/^www\./, '');
