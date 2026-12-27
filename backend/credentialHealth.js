import { query, queryOne, run } from './db.js';
import { verifyFengshowsToken, parseToken as parseFengshowsToken, TokenRejectedError } from './extractors/fengshows.js';
import { verifyYangshipinCookie } from './extractors/yangshipin.js';
import { testMiguAccount } from './migu.js';

const SNAPSHOT_KEY = 'credentialHealthSnapshot';
const EXPIRING_WARNING_DAYS = 5;

export const credentialHealthState = {
  running: false
};

function decodeJwtExpiry(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!Number.isFinite(Number(payload?.exp))) return null;
    const expiresAtMs = Number(payload.exp) * 1000;
    const daysRemaining = Math.floor((expiresAtMs - Date.now()) / (24 * 60 * 60 * 1000));
    return {
      expiresAt: new Date(expiresAtMs).toISOString(),
      daysRemaining
    };
  } catch {
    return null;
  }
}

async function checkFengshows() {
  const rawToken = queryOne("SELECT value FROM settings WHERE key = 'fengshowsToken'")?.value || '';
  if (!String(rawToken).trim()) {
    return {
      key: 'fengshows',
      name: '凤凰秀',
      status: 'unconfigured',
      summary: '未配置 Token（默认游客 480p）',
      detail: '普通免费账号即可解锁凤凰三台 720p',
      checkedAt: new Date().toISOString()
    };
  }

  let parsed = '';
  try {
    parsed = parseFengshowsToken(rawToken);
  } catch (err) {
    return {
      key: 'fengshows',
      name: '凤凰秀',
      status: 'invalid',
      summary: 'Token 格式无效',
      detail: err.message,
      checkedAt: new Date().toISOString()
    };
  }

  const expiry = decodeJwtExpiry(parsed);

  try {
    const res = await verifyFengshowsToken(parsed);
    const isExpiring = expiry && expiry.daysRemaining <= EXPIRING_WARNING_DAYS;
    const expiryText = expiry
      ? (expiry.daysRemaining >= 0 ? `剩余约 ${expiry.daysRemaining} 天` : '已过 JWT 标称有效期')
      : '';
    return {
      key: 'fengshows',
      name: '凤凰秀',
      status: isExpiring ? 'expiring' : 'ok',
      summary: isExpiring
        ? `即将过期（${expiryText}）`
        : `有效 · ${res.quality}${expiryText ? `（${expiryText}）` : ''}`,
      detail: res.message,
      expiresAt: expiry?.expiresAt || null,
      daysRemaining: expiry?.daysRemaining ?? null,
      checkedAt: new Date().toISOString()
    };
  } catch (err) {
    if (err instanceof TokenRejectedError) {
      return {
        key: 'fengshows',
        name: '凤凰秀',
        status: 'invalid',
        summary: 'Token 已失效（已自动回退游客 480p）',
        detail: err.message,
        expiresAt: expiry?.expiresAt || null,
        daysRemaining: expiry?.daysRemaining ?? null,
        checkedAt: new Date().toISOString()
      };
    }
    return {
      key: 'fengshows',
      name: '凤凰秀',
      status: 'error',
      summary: '检测未完成（网络或接口异常）',
      detail: err.message,
      expiresAt: expiry?.expiresAt || null,
      daysRemaining: expiry?.daysRemaining ?? null,
      checkedAt: new Date().toISOString()
    };
  }
}

async function checkMigu() {
  const subs = query("SELECT id, name, migu_user_id, migu_token, migu_rate_type, migu_enable_h265, migu_enable_hdr, user_agent FROM subscriptions WHERE source_type = 'migu' ORDER BY id ASC");
  if (!subs || subs.length === 0) {
    return {
      key: 'migu',
      name: '咪咕视频',
      status: 'unconfigured',
      summary: '未添加咪咕订阅',
      detail: '',
      items: [],
      checkedAt: new Date().toISOString()
    };
  }

  const items = [];
  for (const sub of subs) {
    const label = sub.name || `咪咕订阅 #${sub.id}`;
    if (!sub.migu_user_id || !sub.migu_token) {
      items.push({
        id: sub.id,
        name: label,
        status: 'guest',
        summary: '游客模式（最高 540p）',
        detail: '未配置 UserId / Token，VIP 频道无法播放'
      });
      continue;
    }

    try {
      const res = await testMiguAccount({
        userId: sub.migu_user_id,
        token: sub.migu_token,
        rateType: Number(sub.migu_rate_type || 4),
        enableH265: sub.migu_enable_h265 !== 0,
        enableHdr: sub.migu_enable_hdr === 1,
        userAgent: sub.user_agent || ''
      });

      if (res.valid && res.highQualityAuthorized) {
        items.push({
          id: sub.id,
          name: label,
          status: res.selectedQualityAuthorized === false ? 'warning' : 'ok',
          summary: `有效 · ${res.actualRateLabel || '高画质'}`,
          detail: res.message
        });
      } else if (res.valid && !res.member) {
        // 咪咕 Token 失效时会静默降为游客 540p
        items.push({
          id: sub.id,
          name: label,
          status: 'invalid',
          summary: 'Token 可能已失效或无会员（仅游客画质）',
          detail: res.message
        });
      } else {
        items.push({
          id: sub.id,
          name: label,
          status: 'invalid',
          summary: '鉴权未通过',
          detail: res.message
        });
      }
    } catch (err) {
      items.push({
        id: sub.id,
        name: label,
        status: 'error',
        summary: '检测未完成',
        detail: err.message
      });
    }
  }

  let status = 'ok';
  if (items.some(i => i.status === 'invalid')) status = 'invalid';
  else if (items.some(i => i.status === 'error')) status = 'error';
  else if (items.some(i => i.status === 'warning')) status = 'warning';
  else if (items.every(i => i.status === 'guest')) status = 'guest';

  const summary = items.length === 1
    ? items[0].summary
    : `共 ${items.length} 个订阅：正常 ${items.filter(i => i.status === 'ok').length} / 异常 ${items.filter(i => ['invalid', 'error', 'warning'].includes(i.status)).length}`;

  return {
    key: 'migu',
    name: '咪咕视频',
    status,
    summary,
    detail: items.length === 1 ? items[0].detail : '',
    items,
    checkedAt: new Date().toISOString()
  };
}

async function checkYangshipin() {
  const cookie = queryOne("SELECT value FROM settings WHERE key = 'yspCookie'")?.value || '';
  if (!String(cookie).trim()) {
    return {
      key: 'yangshipin',
      name: '央视频',
      status: 'unconfigured',
      summary: '未配置 Cookie（63 个公开台永久免登录）',
      detail: '仅 10 个需登录/VIP 剧场频道需要 Cookie',
      checkedAt: new Date().toISOString()
    };
  }

  try {
    const res = await verifyYangshipinCookie(cookie);
    return {
      key: 'yangshipin',
      name: '央视频',
      status: res.hasVusession ? 'ok' : 'warning',
      summary: res.hasVusession
        ? '有效（已检测到 vusession）'
        : '取流正常，但未检测到 vusession',
      detail: res.message,
      checkedAt: new Date().toISOString()
    };
  } catch (err) {
    return {
      key: 'yangshipin',
      name: '央视频',
      status: 'invalid',
      summary: 'Cookie 校验失败（公开 63 台不受影响）',
      detail: err.message,
      checkedAt: new Date().toISOString()
    };
  }
}

export function getCredentialHealthSnapshot() {
  try {
    const raw = queryOne('SELECT value FROM settings WHERE key = ?', SNAPSHOT_KEY)?.value;
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...parsed, running: credentialHealthState.running };
    }
  } catch {}
  return {
    checkedAt: null,
    hasIssue: false,
    running: credentialHealthState.running,
    platforms: {
      migu: { key: 'migu', name: '咪咕视频', status: 'unknown', summary: '尚未检测', detail: '', items: [] },
      fengshows: { key: 'fengshows', name: '凤凰秀', status: 'unknown', summary: '尚未检测', detail: '' },
      yangshipin: { key: 'yangshipin', name: '央视频', status: 'unknown', summary: '尚未检测', detail: '' }
    }
  };
}

export async function runCredentialHealthCheck() {
  if (credentialHealthState.running) {
    return getCredentialHealthSnapshot();
  }
  credentialHealthState.running = true;
  try {
    const [migu, fengshows, yangshipin] = await Promise.all([
      checkMigu(),
      checkFengshows(),
      checkYangshipin()
    ]);

    const platforms = { migu, fengshows, yangshipin };
    const issueStatuses = new Set(['invalid', 'expiring']);
    const hasIssue = Object.values(platforms).some(p => issueStatuses.has(p.status));

    const snapshot = {
      checkedAt: new Date().toISOString(),
      hasIssue,
      platforms
    };

    run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      SNAPSHOT_KEY,
      JSON.stringify(snapshot)
    );

    if (hasIssue) {
      const bad = Object.values(platforms)
        .filter(p => issueStatuses.has(p.status))
        .map(p => `${p.name}(${p.summary})`)
        .join('；');
      console.warn(`[CredentialHealth] 检测到凭据异常：${bad}`);
    } else {
      console.log('[CredentialHealth] 凭据健康检查完成，全部正常或未配置。');
    }

    return { ...snapshot, running: false };
  } finally {
    credentialHealthState.running = false;
  }
}

export default {
  getCredentialHealthSnapshot,
  runCredentialHealthCheck,
  credentialHealthState
};
