export interface SourceLike {
  subscription_name?: string;
  origin?: string;
}

export function getSourceLabel(record: SourceLike) {
  if (record.subscription_name) {
    return {
      text: record.subscription_name,
      color: record.origin === 'migu' ? 'magenta' : 'purple'
    };
  }
  if (record.origin === 'migu') {
    return { text: '咪咕', color: 'magenta' };
  }
  if (record.origin === 'extractor') {
    return { text: '官方直采', color: 'cyan' };
  }
  return { text: '手动导入', color: 'orange' };
}

export interface PublishUrlOptions {
  origin: string;
  delivery: 'normal' | 'hls';
  format: 'm3u' | 'txt';
  ipv: 'all' | 'ipv4' | 'ipv6';
  mode: 'original' | 'optimized';
  token?: string;
  onlyActive?: boolean;
  limitPerChannel?: number;
  categories?: string[];
  isps?: string[];
}

export function buildPublishUrl(opts: PublishUrlOptions): string {
  const {
    origin,
    delivery,
    format,
    ipv,
    mode,
    token = '',
    onlyActive = true,
    limitPerChannel = 5,
    categories = [],
    isps = []
  } = opts;

  let path = '';
  if (delivery === 'hls') {
    path = ipv === 'all' ? (format === 'm3u' ? '/hls/m3u' : '/hls/txt') : `/hls/${ipv}/${format}`;
  } else {
    path = ipv === 'all' ? (format === 'm3u' ? '/m3u' : '/txt') : `/${ipv}/${format}`;
  }

  const params = new URLSearchParams();
  if (token) params.set('token', token);
  if (delivery !== 'hls') {
    if (mode === 'optimized') params.set('mode', 'optimized');
    params.set('only_active', onlyActive ? '1' : '0');
    if (limitPerChannel > 0) params.set('limit_per_channel', String(limitPerChannel));
    if (categories.length > 0) params.set('categories', categories.join(','));
    if (isps.length > 0) params.set('isp', isps.join(','));
  }

  const queryStr = params.toString();
  return `${origin}${path}${queryStr ? `?${queryStr}` : ''}`;
}

export function parseMiguShortcutInput(raw: string): { userId?: string; token?: string } | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  const uiMatch = trimmed.match(/UserInfo=([^;"'\s&]+)/i);
  let pipeCandidate = '';
  if (uiMatch) {
    try { pipeCandidate = decodeURIComponent(uiMatch[1]); } catch { pipeCandidate = uiMatch[1]; }
  } else if (trimmed.includes('|') && !trimmed.includes('=')) {
    pipeCandidate = trimmed;
  }

  if (pipeCandidate && pipeCandidate.includes('|')) {
    const [uid, tok] = pipeCandidate.split('|').map(s => s.trim());
    if (uid && tok) return { userId: uid, token: tok };
  }

  const uidMatch = trimmed.match(/(?:(?:user_?id|uid|msisdn)[=:\s]+|["'](?:user_?id|uid)["']\s*:\s*["'])([^;"'\s&]+)/i);
  const tokMatch = trimmed.match(/(?:(?:user_?token|token|accesstoken|utoken)[=:\s]+|["'](?:user_?token|token)["']\s*:\s*["'])([^;"'\s&]+)/i);
  if (uidMatch || tokMatch) {
    return {
      ...(uidMatch ? { userId: uidMatch[1] } : {}),
      ...(tokMatch ? { token: tokMatch[1] } : {})
    };
  }
  return null;
}
