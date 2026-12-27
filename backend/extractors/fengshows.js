import { queryOne } from '../db.js';

const API = 'https://api.fengshows.cn/';
const CLIENT = 'app(fs-web,1000000);';

export const CHANNELS = Object.freeze([
  { key: 'info', id: '7c96b084-60e1-40a9-89c5-682b994fb680', name: '凤凰资讯', logo: 'https://q1.fengshows.com/a/2021_22/79dcc3a9da358a3.png' },
  { key: 'chinese', id: 'f7f48462-9b13-485b-8101-7b54716411ec', name: '凤凰中文', logo: 'https://q1.fengshows.com/a/2021_22/ede3d9e09be28e5.png' },
  { key: 'hongkong', id: '15e02d92-1698-416c-af2f-3e9a872b4d78', name: '凤凰香港', logo: 'https://q1.fengshows.com/a/2021_23/325d941090bee17.png' },
]);

export class TokenRejectedError extends Error {
  constructor() {
    super('凤凰秀登录凭证无效或已过期，请更新 Token；无需购买付费会员');
    this.name = 'TokenRejectedError';
  }
}

class ApiResponseError extends Error {
  constructor(path, status) {
    const step = path === 'hub/live/auth-url' ? '直播取址' : '频道详情';
    const reason = status === 418
      ? ' HTTP 418，凤凰秀拒绝了本次请求，请稍后重试'
      : Number.isInteger(status)
        ? ` HTTP ${status}`
        : '收到网页，未取得接口数据';
    super(`凤凰秀${step}接口${reason}`);
  }
}

let rejectedToken = '';

/**
 * 解析凤凰秀 Token，兼容直接粘贴 JWT 或包含 App.user.token 的 Cookie 字符串
 */
export function parseToken(input = '') {
  if (typeof input !== 'string' || input.length > 12000) {
    throw new Error('凤凰秀 Token 格式无效');
  }
  let value = input.trim();
  if (!value) return '';
  const cookie = /(?:^|;\s*)App\.user\.token=([^;]*)/.exec(value.replace(/^Cookie:\s*/i, ''));
  if (cookie) value = cookie[1];
  try {
    value = decodeURIComponent(value);
  } catch {
    throw new Error('凤凰秀 Cookie 编码无效');
  }
  if (value.startsWith('"')) {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error('凤凰秀 Token 格式无效');
    }
  }
  if (typeof value !== 'string' || !value || value.length > 8192 || /[^\x21-\x7e]|[";,]/.test(value)) {
    throw new Error('请粘贴凤凰秀 App.user.token 的值或包含它的 Cookie');
  }
  return value;
}

export function officialMediaUrl(raw) {
  const url = new URL(raw);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    !/(^|\.)fengshows\.(cn|com)$/.test(url.hostname) ||
    (url.port && !['80', '443', '8484'].includes(url.port)) ||
    !/\.flv$/i.test(url.pathname)
  ) {
    throw new Error('凤凰秀返回了不支持的直播地址');
  }
  return url.href;
}

function getStoredToken() {
  try {
    const row = queryOne("SELECT value FROM settings WHERE key = 'fengshowsToken'");
    return row?.value || '';
  } catch {
    return '';
  }
}

async function fengshowsApi(path, params, token = '', timeoutMs = 10000) {
  const url = new URL(path, API);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  const response = await fetch(url, {
    redirect: 'error',
    headers: {
      Accept: 'application/json',
      'fengshows-client': CLIENT,
      ...(token ? { token } : {})
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {});
    throw new ApiResponseError(path, response.status);
  }
  let body;
  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError && /^text\/html\b/i.test(response.headers?.get('content-type') || '')) {
      throw new ApiResponseError(path, undefined);
    }
    throw error;
  }
  if (String(body?.status) === '10005') throw new TokenRejectedError();
  if (body?.status !== undefined && String(body.status) !== '0') {
    throw new Error('凤凰秀接口拒绝请求');
  }
  return body?.status === undefined ? body : body.data;
}

async function requestLiveForChannel(ch, rawToken = '') {
  let token = '';
  try {
    token = parseToken(rawToken);
  } catch {
    token = '';
  }
  if (token && token === rejectedToken) token = '';

  const attempt = async activeToken => {
    const detail = await fengshowsApi(`hub/resource/live/${ch.id}`, { platform: 'web' }, activeToken);
    if (!detail || detail.available === 0 || detail.region_unauthorized || detail.live_type !== 'tv') {
      throw new Error('该凤凰卫视频道当前不可访问');
    }
    // 同步 akiralereal/iptv：登录普通账号取 720p 必须使用 fhd；游客 hd 为 480p
    const quality = activeToken ? 'fhd' : 'hd';
    const ticket = await fengshowsApi('hub/live/auth-url', { live_qa: quality, live_id: ch.id }, activeToken);
    const liveUrl = officialMediaUrl(ticket?.live_url);
    return { url: liveUrl, quality };
  };

  try {
    return await attempt(token);
  } catch (err) {
    if (!token || !(err instanceof TokenRejectedError)) throw err;
    rejectedToken = token;
    console.warn('[Extractor:Fengshows] Token 已被官网拒绝(10005)，自动回退至游客 480p');
    return await attempt('');
  }
}

/**
 * 凤凰秀 / 凤凰卫视 官方直播抓取器
 * 涵盖 凤凰资讯、凤凰中文、凤凰香港 3 路官方直播源
 */
export async function extractFengshows(customToken = null) {
  const rawToken = customToken === null ? getStoredToken() : customToken;
  const results = [];
  for (const ch of CHANNELS) {
    try {
      const { url } = await requestLiveForChannel(ch, rawToken);
      results.push({
        name: ch.name,
        url,
        category: '港澳台',
        channel_id: `fengshows-${ch.key}`,
        tvg_logo: ch.logo,
        origin: 'extractor',
        status: 'active'
      });
    } catch (err) {
      console.warn(`[Extractor:Fengshows] ${ch.name} failed:`, err.message);
    }
  }
  return results;
}

/**
 * 校验凤凰秀 Token 凭据有效性（直接使用 token 请求头 + fhd 720p 接口验证）
 */
export async function verifyFengshowsToken(inputToken) {
  const token = parseToken(inputToken);
  if (!token) {
    throw new Error('Token 不能为空');
  }
  const ticket = await fengshowsApi('hub/live/auth-url', { live_qa: 'fhd', live_id: CHANNELS[0].id }, token);
  const sampleUrl = officialMediaUrl(ticket?.live_url);
  if (rejectedToken === token) rejectedToken = '';

  const isHd = !sampleUrl.includes('pin48');
  return {
    success: true,
    quality: isHd ? '720p/高清 (fhd)' : '480p/标清',
    isHd,
    message: isHd
      ? '校验成功！已识别到有效凤凰秀登录态，已成功签发 720p 官方高清直播流！'
      : '校验通过！已成功连接凤凰秀官方直播接口并获取有效播放地址。',
    sampleUrl: sampleUrl.slice(0, 80) + '...'
  };
}

/**
 * 按频道标识动态向上游换取最新的有效授权播放地址
 */
export async function requestFengshowsLiveUrl(channelKeyOrId, customToken = null) {
  const rawToken = customToken === null ? getStoredToken() : customToken;
  const cleanKey = String(channelKeyOrId || '').replace(/^fengshows-/, '');
  const ch = CHANNELS.find(c => c.key === cleanKey || c.id === channelKeyOrId || `fengshows-${c.key}` === channelKeyOrId);
  if (!ch) {
    throw new Error(`未知的凤凰秀频道标识: ${channelKeyOrId}`);
  }
  const { url } = await requestLiveForChannel(ch, rawToken);
  return url;
}

export default {
  extractFengshows,
  verifyFengshowsToken,
  requestFengshowsLiveUrl,
  parseToken,
  CHANNELS
};
