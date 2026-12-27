/**
 * 泉州广播电视台 新闻综合 & 闽南语频道官方抓取器
 * 同步 akiralereal/iptv：新增泉州新闻综合与第三个 control-center 兜底入口，识别阿里云 WAF
 */
const MEDIA_HOST = 'live.qztv.cn';
const SITE_ORIGINS = [
  'https://wxqz2.qztv.cn',
  'https://www.qztv.cn',
  'https://control-center.qztv.cn'
];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const CHANNELS = [
  {
    key: 'news',
    channelId: 'qztv-news',
    name: '泉州新闻综合',
    mediaId: 'wq95wqbDnMKyd8KiwqzChnt0w5nChcKowoHCoQ',
    logo: 'https://www.qztv.cn/index/images/home/crad-01.jpg'
  },
  {
    key: 'mny',
    channelId: 'qztv-mny',
    name: '泉州闽南语',
    mediaId: 'wq95wqbDnMKyd8KiwqzChnt0w5nChcKofcKh',
    logo: 'https://www.qztv.cn/index/images/home/crad-02.jpg'
  }
];

function playerPage(ch, origin = SITE_ORIGINS[0]) {
  return `${origin}/index/Medias/index/media_id/${ch.mediaId}/stream_name/${ch.key}.html`;
}

function officialManifestUrl(raw, ch) {
  const url = new URL(String(raw || ''));
  if (
    url.protocol !== 'https:' ||
    url.hostname !== MEDIA_HOST ||
    url.port ||
    url.username ||
    url.password ||
    !new RegExp(`^/live/${ch.key}[A-Za-z0-9_-]*\\.m3u8$`).test(url.pathname) ||
    !/^\d{10}-0-0-[a-f0-9]{32}$/.test(url.searchParams.get('auth_key') || '')
  ) {
    throw new Error('泉州播放地址不在官方签名频道路径');
  }
  return url.href;
}

async function fetchPlayUrlForChannel(ch, signal) {
  // 入口 1 & 2：getLivepath API
  for (const origin of SITE_ORIGINS.slice(0, 2)) {
    try {
      const res = await fetch(`${origin}/index/medias/getLivepath`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': UA,
          'Origin': origin,
          'Referer': playerPage(ch, origin),
          'Accept': 'application/json'
        },
        body: new URLSearchParams({ media_id: ch.mediaId })
      });
      if (!res.ok) continue;
      const text = await res.text();
      if (text.includes('aliyun_waf_aa')) continue;
      const data = JSON.parse(text);
      if (data?.error_code === 0 && typeof data.data === 'string' && data.data.startsWith('http')) {
        return officialManifestUrl(data.data, ch);
      }
    } catch {
      // Try next entry
    }
  }

  // 入口 3：control-center 播放页脚本内联 urls = "..."
  const pageOrigin = SITE_ORIGINS[2];
  const res = await fetch(playerPage(ch, pageOrigin), {
    signal,
    headers: {
      'User-Agent': UA,
      'Referer': `${pageOrigin}/`,
      'Accept': 'text/html'
    }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  if (html.includes('aliyun_waf_aa')) throw new Error('官网触发人机验证(WAF)');
  const match = /\burls\s*=\s*"([^"]+)"/.exec(html);
  if (!match) throw new Error('官网播放页未找到直播地址');
  return officialManifestUrl(match[1], ch);
}

export async function extractQuanzhou() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const results = [];

  try {
    for (const ch of CHANNELS) {
      try {
        const playUrl = await fetchPlayUrlForChannel(ch, controller.signal);
        results.push({
          name: ch.name,
          url: playUrl,
          category: '福建',
          channel_id: ch.channelId,
          tvg_logo: ch.logo,
          origin: 'extractor',
          request_headers: JSON.stringify({
            'User-Agent': UA,
            'Referer': playerPage(ch)
          }),
          status: 'active'
        });
      } catch (err) {
        console.warn(`[Extractor:Quanzhou] ${ch.name} 获取失败:`, err.message);
      }
    }
    return results;
  } finally {
    clearTimeout(timer);
  }
}

export default extractQuanzhou;
