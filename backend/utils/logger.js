import util from 'node:util';

const MAX_LOGS = 500;
const buffer = [];
let installed = false;
let nextId = 1;

const REDACT_PATTERNS = [
  /(Bearer\s+)([A-Za-z0-9._~+/=-]{8,})/gi,
  /(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,})/g,
  /((?:fengshows-token|access_token|userToken|utoken|api[_-]?key|password|secret|vusession|vdevice_token|UserInfo|token|cookie|authorization)\s*[:=]\s*["']?)(?!Bearer\s)([^"'\s;,&]{4,})/gi
];

export function redactSecrets(text) {
  let out = String(text ?? '');
  out = out.replace(REDACT_PATTERNS[0], '$1••••');
  out = out.replace(REDACT_PATTERNS[1], (m) => `${m.slice(0, 6)}••••${m.slice(-4)}`);
  out = out.replace(REDACT_PATTERNS[2], (_, prefix, val) => {
    if (val.includes('••••')) return `${prefix}${val}`;
    if (/^[a-zA-Z0-9_]+=$/.test(val)) return `${prefix}${val}`;
    return `${prefix}${val.slice(0, 3)}••••`;
  });
  return out;
}

function pushEntry(level, args) {
  try {
    const raw = util.format(...args);
    const entry = {
      id: nextId++,
      ts: new Date().toISOString(),
      level,
      message: redactSecrets(raw).slice(0, 2000)
    };
    buffer.push(entry);
    if (buffer.length > MAX_LOGS) {
      buffer.splice(0, buffer.length - MAX_LOGS);
    }
  } catch {
    // Never break logging
  }
}

export function installLogBuffer() {
  if (installed) return;
  installed = true;

  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  console.log = (...args) => {
    pushEntry('info', args);
    origLog(...args);
  };
  console.warn = (...args) => {
    pushEntry('warn', args);
    origWarn(...args);
  };
  console.error = (...args) => {
    pushEntry('error', args);
    origError(...args);
  };
}

export function getLogs({ level = '', search = '', limit = 200 } = {}) {
  const max = Math.min(Math.max(parseInt(limit, 10) || 200, 1), MAX_LOGS);
  const lvl = String(level || '').toLowerCase();
  const q = String(search || '').trim().toLowerCase();

  let items = buffer;
  if (lvl && ['info', 'warn', 'error'].includes(lvl)) {
    items = items.filter(e => e.level === lvl);
  }
  if (q) {
    items = items.filter(e => e.message.toLowerCase().includes(q));
  }
  return items.slice(-max).reverse();
}

export function clearLogs() {
  buffer.length = 0;
}
