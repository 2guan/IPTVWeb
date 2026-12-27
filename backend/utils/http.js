import net from 'node:net';
import { ALLOW_PRIVATE_PROXY } from '../config.js';

/**
 * Wrapper around fetch() that guarantees an abort timeout on every outbound request.
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 15_000) {
  const ms = Math.max(1000, Number(timeoutMs) || 15_000);
  const controller = new AbortController();
  const externalSignal = options.signal;

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    controller.abort(new Error(`请求超时 (${Math.round(ms / 1000)}s)`));
  }, ms);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Check whether an IP literal belongs to loopback, link-local, metadata, or private ranges.
 */
export function isPrivateOrReservedIp(ip) {
  const clean = String(ip || '').trim().replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '');
  if (!clean) return true;

  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 127) return true; // unspecified / loopback
    if (a === 10) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    return false;
  }

  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (lower.startsWith('fe80:')) return true; // link-local
    return false;
  }

  return false;
}

/**
 * Validate an outbound proxy URL to block SSRF attacks against internal services/metadata.
 */
export function assertSafeProxyUrl(rawUrl, options = {}) {
  const allowPrivate = options.allowPrivate ?? ALLOW_PRIVATE_PROXY;
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('无效的代理 URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不支持的协议: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('代理 URL 不允许包含凭证');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!allowPrivate) {
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new Error('禁止代理访问本地或内网地址');
    }
    if (net.isIP(host) && isPrivateOrReservedIp(host)) {
      throw new Error('禁止代理访问私有/保留 IP 地址');
    }
  }

  return parsed.href;
}

export default {
  fetchWithTimeout,
  isPrivateOrReservedIp,
  assertSafeProxyUrl
};
