/**
 * 澳门莲花卫视 官方直播抓取器
 * 同步 akiralereal/iptv (2026-11-07)：官网首页已改嵌趣看直播间页（旧 /live 页已停推），
 * 从首页 iframe#onlive 读取当前直播间，再解析页面中的 var activity = {...} 获取最新签名 HLS。
 */
const HOME_PAGE = 'https://www.lotustv.mo/';
const EMBED_URL_RE = /^https:\/\/cloud\.quklive\.com\/cloud\/a\/embed\/(\d+)$/;
const MEDIA_HOST_RE = /^play-[a-z0-9-]+\.quklive\.com$/;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function officialAssetUrl(raw) {
  const url = new URL(String(raw || ''));
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !MEDIA_HOST_RE.test(url.hostname) ||
    !/^\/live\/[A-Za-z0-9._-]+\.(?:m3u8|ts)$/.test(url.pathname) ||
    !url.searchParams.has('auth_key')
  ) {
    throw new Error('莲花卫视媒体地址不在官方签名直播目录');
  }
  return url.href;
}

function parseEmbedUrl(home) {
  const tags = String(home || '').match(/<iframe\b[^>]*>/gi) || [];
  const tag = tags.find(t => /\bid\s*=\s*["']onlive["']/i.test(t));
  if (!tag) throw new Error('莲花卫视官网首页未找到直播播放器 iframe#onlive');
  const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.trim() || '';
  const match = EMBED_URL_RE.exec(src.startsWith('//') ? `https:${src}` : src);
  if (!match) throw new Error('莲花卫视官网首页的直播播放器地址格式已变化');
  return { url: match[0], id: match[1] };
}

function parseEmbedEntry(page, id) {
  const raw = /\bvar\s+activity\s*=\s*(\{.*\})\s*;/.exec(String(page || ''))?.[1];
  if (!raw) throw new Error('莲花卫视直播间页未找到 activity 播放配置');
  const activity = JSON.parse(raw);
  if (String(activity?.id) !== String(id)) {
    throw new Error('莲花卫视直播间页与官网首页直播间号不一致');
  }
  const hlsUrl = officialAssetUrl(activity.urlGroup?.hlsUrl);
  const parsed = new URL(hlsUrl);
  if (parsed.pathname !== `/live/${id}.m3u8`) {
    throw new Error('莲花卫视官网返回了意外的直播入口');
  }
  return hlsUrl;
}

export async function extractLotusTv() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const headers = { 'User-Agent': UA, 'Referer': HOME_PAGE };

  try {
    const homeRes = await fetch(HOME_PAGE, { signal: controller.signal, headers });
    if (!homeRes.ok) throw new Error(`官网首页 HTTP ${homeRes.status}`);
    const homeHtml = await homeRes.text();
    const embed = parseEmbedUrl(homeHtml);

    const embedRes = await fetch(embed.url, { signal: controller.signal, headers });
    if (!embedRes.ok) throw new Error(`直播间页 HTTP ${embedRes.status}`);
    const embedHtml = await embedRes.text();
    const fullUrl = parseEmbedEntry(embedHtml, embed.id);

    return [{
      name: '澳门莲花卫视',
      url: fullUrl,
      category: '港澳台',
      channel_id: 'lotustv',
      tvg_logo: 'https://www.lotustv.mo/view/assets/image/logo.png',
      origin: 'extractor',
      request_headers: JSON.stringify({
        'User-Agent': UA,
        'Referer': HOME_PAGE
      }),
      status: 'active'
    }];
  } catch (err) {
    console.warn('[Extractor:LotusTV] 获取失败:', err.message);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export default extractLotusTv;
