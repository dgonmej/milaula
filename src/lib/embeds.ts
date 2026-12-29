/*
 * Links that are seen inside Milaula (ML-33): only those of this list, each with the player or viewer it makes for other
 * websites. Their addresses are also in the security headers (deploy/security-milaula.conf). The API reads some of these
 * same addresses to find their image (milaula-api, boards/previews.ts).
 */
export type Embed = {
  /** What it is, for the card */
  what: string;
  /** Whose it is */
  service: string;
  kind: 'video' | 'file';
  src: string;
};

/** «90», «90s» or «1h2m3s» → seconds */
function seconds(time: string | null) {
  const [, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(time ?? '') ?? [];
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
}

/** If it is a page of YouTube with no video to show here (a search, a channel, a list): it will open on its own */
export function isYouTubePage(address: string) {
  const host = URL.canParse(address) ? new URL(address).hostname.replace(/^(www|m|music)\./, '') : '';
  return ['youtube.com', 'youtu.be'].includes(host) && !embedOf(address);
}

export function embedOf(address?: string): Embed | undefined {
  if (!address || !URL.canParse(address)) return undefined;
  const url = new URL(address);
  if (!/^https?:$/.test(url.protocol)) return undefined;
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const [first = '', second = '', third = ''] = url.pathname.split('/').filter(Boolean);

  if (['youtube.com', 'youtube-nocookie.com', 'youtu.be'].includes(host)) {
    const id = host === 'youtu.be' ? first : ['shorts', 'embed', 'live'].includes(first) ? second : first === 'watch' ? url.searchParams.get('v') : '';
    if (!id || !/^[\w-]{11}$/.test(id)) return undefined;
    // Its mode without cookies until it is played, and at the end only videos of the same channel
    const query = new URLSearchParams({ rel: '0', hl: 'es' });
    const start = seconds(url.searchParams.get('t') ?? url.searchParams.get('start'));
    if (start) query.set('start', String(start));
    return { what: 'Vídeo de YouTube', service: 'YouTube', kind: 'video', src: `https://www.youtube-nocookie.com/embed/${id}?${query}` };
  }

  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const [id, key] = first === 'video' ? [second, url.searchParams.get('h')] : [first, url.searchParams.get('h') ?? second];
    if (!/^\d{1,12}$/.test(id)) return undefined;
    const query = new URLSearchParams({ dnt: '1' });
    // Videos that are not listed carry a key
    if (key && /^[\da-f]{6,20}$/i.test(key)) query.set('h', key);
    return { what: 'Vídeo de Vimeo', service: 'Vimeo', kind: 'video', src: `https://player.vimeo.com/video/${id}?${query}` };
  }

  if (host === 'drive.google.com') {
    const id = first === 'file' && second === 'd' ? third : first === 'open' || first === 'uc' ? url.searchParams.get('id') : '';
    if (!id || !/^[\w-]{10,100}$/.test(id)) return undefined;
    const key = url.searchParams.get('resourcekey');
    const query = key && /^[\w-]+$/.test(key) ? `?resourcekey=${key}` : '';
    return { what: 'Archivo de Google Drive', service: 'Google Drive', kind: 'file', src: `https://drive.google.com/file/d/${id}/preview${query}` };
  }
  return undefined;
}
