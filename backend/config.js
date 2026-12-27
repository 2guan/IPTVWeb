import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
export const EPG_DIR = path.join(DATA_DIR, 'epg');
export const LOGOS_DIR = path.join(DATA_DIR, 'logos');
export const HLS_ROOT = path.resolve(process.env.HLS_TEMP_DIR || '/tmp/iptv-hls');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function resolveJwtSecret() {
  const fromEnv = String(process.env.JWT_SECRET || '').trim();
  if (fromEnv && fromEnv !== 'iptv-admin-secret-2026') {
    return fromEnv;
  }

  ensureDir(DATA_DIR);
  const secretFile = path.join(DATA_DIR, '.jwt_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, 'utf8').trim();
      if (saved.length >= 32) return saved;
    }
  } catch {}

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
  } catch {}
  return generated;
}

export const JWT_SECRET = resolveJwtSecret();
export const PORT = Number(process.env.PORT || 4010);
export const ALLOW_PRIVATE_PROXY = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.ALLOW_PRIVATE_PROXY || '0').toLowerCase()
);

// Settings keys that contain secrets and must be masked in GET responses
export const SECRET_SETTING_KEYS = new Set([
  'llmApiKey',
  'yspCookie',
  'fengshowsToken',
  'sichuanToken',
  'exportToken'
]);

export function maskSecret(value) {
  const str = String(value ?? '').trim();
  if (!str) return '';
  if (str.length <= 8) return '••••••••';
  return `${str.slice(0, 4)}••••${str.slice(-4)}`;
}

export function isMaskedValue(value) {
  return typeof value === 'string' && value.includes('••••');
}

export default {
  DATA_DIR,
  EPG_DIR,
  LOGOS_DIR,
  HLS_ROOT,
  JWT_SECRET,
  PORT,
  ALLOW_PRIVATE_PROXY,
  SECRET_SETTING_KEYS,
  maskSecret,
  isMaskedValue
};
