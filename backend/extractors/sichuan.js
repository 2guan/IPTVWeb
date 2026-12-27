/**
 * 四川广播电视台 官方直播抓取器
 * 提取四川广电 9 个电视频道及当前公开活动直播
 */
import { queryOne } from '../db.js';

const NAME_OVERRIDES = Object.freeze({
  新闻频道: '四川新闻',
  经济频道: '四川经济',
  文化旅游: '四川文化旅游',
  影视文艺: '四川影视文艺',
  妇女儿童: '四川妇女儿童',
});

function parseCredential(input) {
  let value = String(input ?? '').trim();
  if (!value) return '';
  value = value.replace(/^authorization\s*:\s*/i, '').replace(/^bearer\s+/i, '').trim();
  const assignment = value.match(/^scgc_useraccountinfo\s*=\s*(.+)$/is);
  if (assignment) value = assignment[1].trim();
  if (/^%7B/i.test(value)) {
    try { value = decodeURIComponent(value); } catch {}
  }
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value);
      value = parsed?.access_token || parsed?.data?.access_token || parsed?.user?.access_token || '';
    } catch {
      return '';
    }
  }
  value = String(value).trim().replace(/^bearer\s+/i, '');
  if (!value || value.length > 12000 || /[\s\x00-\x1f]/.test(value)) return '';
  return value;
}

export async function extractSichuan() {
  const SICHUAN_PAGE = 'https://www.sctv.com/channelLive';
  const SICHUAN_AUTH_API = 'https://gw.scgchc.com/exp/v1/anti/user/getLiveSecret';
  const SICHUAN_LIVE_API = 'https://gw.scgchc.com/app/v1/lives/list';
  const SICHUAN_IMAGE_BASE = 'https://kscgc.scgchc.com/';

  const channels = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  // Read optional user configured access token
  let accessToken = '';
  try {
    const row = queryOne("SELECT value FROM settings WHERE key = 'sichuanToken'");
    if (row && row.value) {
      accessToken = parseCredential(row.value);
    }
  } catch {}

  try {
    // 1. 获取官网电视频道目录
    const res = await fetch(SICHUAN_PAGE, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
      }
    });

    if (res.ok) {
      const html = await res.text();
      const pattern = /\\"id\\":\\"([^\\]+)\\",\\"name\\":\\"([^\\]+)\\",\\"playAddress\\":\\"(https:[^\\]+\.m3u8[^\\]*)\\"/g;
      const matches = [...html.matchAll(pattern)];

      let tokenRejected = false;
      const signChannel = async (rawUrl) => {
        const urlObj = new URL(rawUrl);
        const authUrl = new URL(SICHUAN_AUTH_API);
        authUrl.searchParams.set('streamName', urlObj.pathname);
        authUrl.searchParams.set('host', urlObj.hostname);
        const headers = {
          'authorization': `bearer ${accessToken}`,
          'Origin': 'https://www.sctv.com',
          'Referer': SICHUAN_PAGE,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        };

        for (let attempt = 0; attempt < 2; attempt++) {
          const signRes = await fetch(authUrl.toString(), { headers, signal: controller.signal });
          if (signRes.status === 401) {
            tokenRejected = true;
            throw new Error('四川官网不认当前 Token (HTTP 401)，已过期或失效');
          }
          if (!signRes.ok) {
            if (attempt === 0) {
              await new Promise(r => setTimeout(r, 1000));
              continue;
            }
            throw new Error(`HTTP ${signRes.status}`);
          }
          const signData = await signRes.json();
          if (Number(signData?.rs) === 401) {
            tokenRejected = true;
            throw new Error('四川官网不认当前 Token (rs=401)，已过期或失效');
          }
          const authKey = String(signData?.data?.auth_key || signData?.data?.secret || '').replace(/^auth_key=/, '');
          if (Number(signData?.rs) === 200 && authKey) {
            urlObj.searchParams.set('auth_key', authKey);
            return urlObj.toString();
          }
          if (attempt === 0) {
            await new Promise(r => setTimeout(r, 1000));
            continue;
          }
          throw new Error(signData?.error || signData?.message || '未返回 auth_key');
        }
        return rawUrl;
      };

      for (const m of matches) {
        const id = m[1];
        const rawName = m[2].trim();
        let rawUrl = m[3].replace(/\\\//g, '/');

        // 过滤购物台与纯音频广播
        if (rawName.includes('购物') || rawName.includes('广播') || rawName.includes('频率') || rawName.includes('之音') || rawName.includes('音乐')) {
          continue;
        }
        const name = NAME_OVERRIDES[rawName] || rawName;

        // 尝试提取台标
        let logo = '';
        const imgMatch = html.slice(m.index, m.index + 2000).match(/\\"squareImg\\":\\"([^\\]+)\\"/);
        if (imgMatch && imgMatch[1]) {
          const imgPath = imgMatch[1].replace(/\\\//g, '/');
          logo = imgPath.startsWith('http') ? imgPath : `${SICHUAN_IMAGE_BASE.replace(/\/$/, '')}/${imgPath.replace(/^\//, '')}`;
        }

        // 如果用户配置了官网 access_token，尝试进行官方动态签名（失败自动重试 1 次；401 后跳过剩余请求）
        let finalUrl = rawUrl;
        if (accessToken && !tokenRejected) {
          try {
            finalUrl = await signChannel(rawUrl);
          } catch (signErr) {
            console.warn(`[Extractor:Sichuan] 签名失败 (${name}):`, signErr.message);
          }
        }

        channels.push({
          name,
          url: finalUrl,
          category: (name.includes('4K') || name.includes('超高清')) ? '4K' : '四川',
          channel_id: `sctv-${id}`,
          tvg_logo: logo,
          origin: 'extractor',
          request_headers: JSON.stringify({
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Referer': SICHUAN_PAGE,
            'Origin': 'https://www.sctv.com'
          }),
          status: 'active'
        });
      }
    }

    // 2. 获取公开活动直播
    try {
      const liveRes = await fetch(SICHUAN_LIVE_API, {
        signal: controller.signal,
        headers: {
          'Origin': 'https://www.sctv.com',
          'Referer': 'https://www.sctv.com/live/list',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      });
      if (liveRes.ok) {
        const liveData = await liveRes.json();
        const items = Array.isArray(liveData?.data) ? liveData.data : [];
        for (const item of items) {
          if (Number(item.status) === 1 && item.title) {
            const stream = (Array.isArray(item.stream) ? item.stream : []).map(s => s?.address).find(Boolean);
            if (stream && stream.startsWith('http')) {
              channels.push({
                name: `四川活动 - ${item.title.trim()}`,
                url: stream,
                category: '四川',
                channel_id: `sctv-live-${item.id}`,
                tvg_logo: item.cover || '',
                origin: 'extractor',
                request_headers: JSON.stringify({
                  'Origin': 'https://www.sctv.com',
                  'Referer': 'https://www.sctv.com/live/list',
                  'User-Agent': 'Mozilla/5.0'
                }),
                status: 'active'
              });
            }
          }
        }
      }
    } catch (liveErr) {
      // ignore
    }

  } catch (err) {
    console.warn('[Extractor:Sichuan] 获取失败:', err.message);
  } finally {
    clearTimeout(timer);
  }

  return channels;
}

export default extractSichuan;
