import db, { run, query, queryOne } from './db.js';
import { DEFAULT_LLM_OPTIMIZE_PROMPT } from './defaults.js';
import { ensureChannelId } from './channelIdentity.js';
import { isMiguSource } from './tester.js';
import { bumpPlaylistVersion } from './utils/cache.js';
import {
  loadCompiledRules,
  matchSourceWithRules,
  flushRuleHits,
  recordLearnedRules
} from './optimizeRules.js';

// Global active optimization status
export const optimizerStatus = {
  running: false,
  mode: 'rules_then_llm',
  total: 0,
  completed: 0,
  saved: 0,
  message: '',
  stats: null
};

// Helper to clean LLM markdown wrappers and reasoning tokens
function cleanJsonResponse(text) {
  if (!text || typeof text !== 'string') return '';
  let cleaned = text.trim();
  // Strip <think>...</think> reasoning blocks (complete or unclosed)
  cleaned = cleaned.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  const jsonBlockMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (jsonBlockMatch) {
    cleaned = jsonBlockMatch[1].trim();
  } else if (cleaned.startsWith('```json')) {
    cleaned = cleaned.substring(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.substring(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.substring(0, cleaned.length - 3);
  }
  return cleaned.trim();
}

/**
 * Robustly parses LLM response into an array of objects.
 * Handles standard JSON arrays, NDJSON (newline-delimited JSON objects),
 * missing array brackets [ ], missing commas between objects, trailing commas,
 * objects wrapped in root keys (e.g. { channels: [...] }), and regex extraction.
 */
export function parseLlmJsonResponse(text) {
  if (!text || typeof text !== 'string') return [];
  const cleaned = cleanJsonResponse(text);
  if (!cleaned) return [];

  // 1. Direct JSON.parse
  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
      for (const val of Object.values(parsed)) {
        if (Array.isArray(val)) return val;
      }
      if (parsed.id != null) return [parsed];
    }
  } catch {}

  // 2. Try auto-fixing missing outer brackets or missing commas between objects
  try {
    let candidate = cleaned;
    const firstBrace = candidate.search(/[\{\[]/);
    const lastBrace = Math.max(candidate.lastIndexOf('}'), candidate.lastIndexOf(']'));
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace >= firstBrace) {
      candidate = candidate.substring(firstBrace, lastBrace + 1);
    }

    if (!candidate.startsWith('[')) {
      // It's a sequence of objects without outer [ ] -> wrap in [ ] and add commas
      const withCommas = candidate.replace(/}\s*,?\s*\{/g, '},{');
      const parsed = JSON.parse(`[${withCommas}]`);
      if (Array.isArray(parsed)) return parsed;
    } else {
      // It starts with [ but might have missing commas or trailing comma
      const fixed = candidate
        .replace(/}\s*,?\s*\{/g, '},{')
        .replace(/,\s*\]$/, ']');
      const parsed = JSON.parse(fixed);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}

  // 3. Line-by-line parsing (NDJSON)
  const lineResults = [];
  const lines = cleaned.split('\n');
  for (const line of lines) {
    const trimmed = line.trim().replace(/^,|,$/g, '');
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const obj = JSON.parse(trimmed);
        if (obj && typeof obj === 'object' && obj.id != null) {
          lineResults.push(obj);
        }
      } catch {}
    }
  }
  if (lineResults.length > 0) return lineResults;

  // 4. Regex extraction for individual JSON objects
  const regexResults = [];
  const objectRegex = /\{[^{}]*\"id\"[^{}]*\}/g;
  let match;
  while ((match = objectRegex.exec(cleaned)) !== null) {
    try {
      const obj = JSON.parse(match[0]);
      if (obj && typeof obj === 'object' && obj.id != null) {
        regexResults.push(obj);
      }
    } catch {}
  }
  if (regexResults.length > 0) return regexResults;

  throw new Error('解析大模型返回的 JSON 数据失败，请重试');
}

function deleteOptimizedSourcesByOriginalIds(sourceIds) {
  const ids = [...new Set(sourceIds.map(normalizeSourceId).filter(Boolean))];
  if (ids.length === 0) return;

  const batchSize = 500;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    const placeholders = batch.map(() => '?').join(',');
    run(`DELETE FROM optimized_sources WHERE original_source_id IN (${placeholders})`, ...batch);
  }
}

function normalizeSourceId(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

const CATEGORY_SYNONYMS = Object.freeze({
  'cctv': '央视',
  'cntv': '央视',
  'cgtn': '央视',
  '中央台': '央视',
  '央视台': '央视',
  '央视': '央视',
  '地方卫视': '卫视',
  '各省卫视': '卫视',
  '省级卫视': '卫视',
  '卫视': '卫视',
  '4k': '4K',
  '8k': '4K',
  'uhd': '4K',
  '2160p': '4K',
  '超高清': '4K',
  '超清': '4K',
  '港台': '港澳台',
  '香港': '港澳台',
  '澳门': '港澳台',
  '台湾': '港澳台',
  '港澳台': '港澳台',
  'hk': '港澳台',
  'tw': '港澳台',
  '日本': '日本',
  'jp': '日本',
  '韩国': '韩国',
  'kr': '韩国',
  '国际': '国际',
  '海外': '国际',
  '境外': '国际',
  'world': '国际',
  'global': '国际',
  'international': '国际',
  '体育': '体育',
  '体育赛事': '体育',
  '赛事': '体育',
  '解说': '体育',
  '电影': '电影',
  '影院': '电影',
  '影视': '电影',
  '影视轮播': '电影',
  '影音剧场': '电影',
  '电影在线': '电影',
  '少儿': '少儿',
  '儿童': '少儿',
  '卡通': '少儿',
  '动漫': '少儿',
  '纪录': '纪录',
  '记录': '纪录',
  '求索': '纪录',
  '动物世界': '纪录',
  '景区': '景区',
  '风景': '景区',
  '旅游': '景区',
  '直播中国': '景区',
  '慢直播': '景区',
  '音乐': '音乐',
  'mtv': '音乐',
  'mv': '音乐',
  '广播': '广播',
  '电台': '广播',
  'fm': '广播',
  'radio': '广播',
  '游戏': '游戏',
  '电竞': '游戏',
  'game': '游戏',
  '教育': '教育',
  '其他': '其它',
  '其它': '其它',
  '未分类': '其它',
  '杂货': '其它',
  '特色': '其它',
});

const PROVINCE_NAMES = new Set([
  '北京', '上海', '天津', '重庆', '河北', '山西', '辽宁', '吉林', '黑龙江',
  '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南', '湖北', '湖南',
  '广东', '海南', '四川', '贵州', '云南', '陕西', '甘肃', '青海', '内蒙古',
  '广西', '西藏', '宁夏', '新疆'
]);

const KNOWN_CATEGORY_VALUES = new Set([...Object.values(CATEGORY_SYNONYMS), ...PROVINCE_NAMES, '直播', '春晚', '地方']);

function stripCategoryNoise(raw) {
  return String(raw ?? '')
    .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '') // flag emojis
    .replace(/[「」『』【】\[\]()（）]/g, ' ')
    .replace(/[•·●▪►]/g, ' ')
    .replace(/^[\s\-_/]+|[\s\-_/]+$/g, '')
    .trim();
}

function mapSingleCategoryToken(token) {
  let text = stripCategoryNoise(token);
  if (!text) return '';
  text = text.replace(/\s+/g, '');
  const lower = text.toLowerCase();
  if (CATEGORY_SYNONYMS[lower]) return CATEGORY_SYNONYMS[lower];
  if (PROVINCE_NAMES.has(text)) return text;

  // Strip trailing noise suffixes like 频道 / 专版 / 系列 / 本地 / 合集 / 线路 / 移动
  const stripped = text.replace(/(?:频道|专版|系列|本地|合集|线路|移动|电信|联通|ipv[46]|高清|超清)$/i, '');
  if (stripped) {
    const strippedLower = stripped.toLowerCase();
    if (CATEGORY_SYNONYMS[strippedLower]) return CATEGORY_SYNONYMS[strippedLower];
    if (PROVINCE_NAMES.has(stripped)) return stripped;
    // Strip trailing P tag left over from e.g. 港澳台「P」
    const noP = stripped.replace(/p$/i, '');
    if (noP && CATEGORY_SYNONYMS[noP.toLowerCase()]) return CATEGORY_SYNONYMS[noP.toLowerCase()];
    text = stripped;
  }

  return text;
}

/**
 * Deterministic post-normalization for LLM-optimized category names.
 * Prevents drift like "4K" vs "4K频道", "央视" vs "央视频道", "其他" vs "其它",
 * and hyphenated variants like "体育-今天", "央视-高清", "卫视-4K".
 */
export function normalizeOptimizedCategory(rawCategory, channelName = '') {
  const raw = String(rawCategory ?? '').trim();
  if (!raw) return '其它';
  if (raw.toLowerCase() === 'delete') return 'delete';

  // Preserve clean exact match fast-path
  const directLower = raw.toLowerCase();
  if (CATEGORY_SYNONYMS[directLower]) return CATEGORY_SYNONYMS[directLower];

  // Clean decorative symbols & brackets first
  const cleaned = stripCategoryNoise(raw);
  if (!cleaned) return '其它';

  // Handle hyphen / underscore / slash separated categories (e.g. 体育-今天, 央视-高清, 卫视-4K)
  if (/[\-_/\s]+/.test(cleaned)) {
    const parts = cleaned.split(/[\-_/\s]+/).map(p => mapSingleCategoryToken(p)).filter(Boolean);
    if (parts.includes('4K')) return '4K';
    const known = parts.find(p => KNOWN_CATEGORY_VALUES.has(p));
    if (known) return known;
    if (parts.length > 0) return parts[0];
  }

  const mapped = mapSingleCategoryToken(cleaned);
  return mapped || '其它';
}

/**
 * Deterministic post-normalization for LLM-optimized channel names.
 * Prevents CCTV/CGTN duplicates like "CCTV1" vs "CCTV-1", "CCTV5+体育赛事" vs "CCTV-5+",
 * "CCTV4K" vs "CCTV-4K", "CGTN西语" vs "CGTN西班牙语", while keeping sports titles intact.
 */
export function normalizeOptimizedName(rawName) {
  let name = String(rawName ?? '').trim();
  if (!name) return '';

  // Strip trailing resolution/quality parenthetical tags e.g. "CCTV-1 (1080p)" -> "CCTV-1"
  const stripped = name
    .replace(/\s*[\(\[（【](?:4k|8k|hd|fhd|uhd|sd|1080p|720p|540p|480p|高清|超清|标清|蓝光|原画|备用?|主线|ipv[46])[\)\]）】]\s*$/i, '')
    .trim();
  const upper = stripped.toUpperCase();

  // Only normalize names that start with CCTV / CGTN (leaves sports event titles untouched)
  if (/^CCTV(?![A-Za-z])/.test(upper)) {
    const m4k = stripped.match(/^CCTV[\s\-_]*0*([48]K)(?:\s*超高清|\s*UHD|\s*SDR|\s*HDR)?$/i);
    if (m4k) return `CCTV-${m4k[1].toUpperCase()}`;

    const m16_4k = stripped.match(/^CCTV[\s\-_]*0*16[\s\-_]*(?:4K|奥林匹克\s*4K)(?:\s*超高清)?$/i);
    if (m16_4k) return 'CCTV-16 4K';

    const m4Region = stripped.match(/^CCTV[\s\-_]*0*4[\s\-_]*(欧洲|美洲|中文国际\s*(欧洲|美洲))(?:台|频道)?$/i);
    if (m4Region) {
      const region = m4Region[2] || m4Region[1];
      return `CCTV-4${region}`;
    }

    const mNum = stripped.match(/^CCTV[\s\-_]*0*(\d{1,2})(\+)?[\s\-_]*(综合|财经|综艺|中文国际|体育赛事|体育|电影|国防军事|军事|电视剧|纪录|记录|科教|戏曲|社会与法|新闻|少儿|音乐|奥林匹克|农业农村|高清|超清|HD|FHD)?$/i);
    if (mNum) {
      const num = Number(mNum[1]);
      if (num >= 1 && num <= 17) {
        return `CCTV-${num}${mNum[2] || ''}`;
      }
    }

    // Non-numbered CCTV channels (e.g. CCTV-第一剧场 -> CCTV第一剧场)
    const mNamed = stripped.match(/^CCTV[\s\-_]+([\u4e00-\u9fff·]+)$/i);
    if (mNamed) return `CCTV${mNamed[1]}`;

    return stripped;
  }

  if (/^CGTN(?![A-Za-z])/.test(upper)) {
    const rest = stripped.replace(/^CGTN[\s\-_]*/i, '').trim();
    if (!rest) return 'CGTN';
    if (rest === '西语' || rest === '西班牙语') return 'CGTN西班牙语';
    if (rest === '阿语' || rest === '阿拉伯语') return 'CGTN阿拉伯语';
    if (rest === '外语纪录' || rest === '纪录' || rest === '记录') return 'CGTN纪录';
    if (rest === '法语' || rest === '俄语') return `CGTN${rest}`;
    return `CGTN${rest}`;
  }

  return name;
}

function saveOptimizedResults(items, replaceSourceIds = []) {
  if (!Array.isArray(items)) return 0;

  let saved = 0;
  const normalizedReplaceIds = [...new Set(replaceSourceIds.map(normalizeSourceId).filter(Boolean))];
  const allowedSourceIds = normalizedReplaceIds.length > 0
    ? new Set(normalizedReplaceIds.map(String))
    : null;
  const rowsBySourceId = new Map();
  const deletedSourceIds = new Set();
  const previousChannelIds = new Map();

  if (normalizedReplaceIds.length > 0) {
    const batchSize = 500;
    for (let i = 0; i < normalizedReplaceIds.length; i += batchSize) {
      const batch = normalizedReplaceIds.slice(i, i + batchSize);
      const placeholders = batch.map(() => '?').join(',');
      const previousRows = query(`
        SELECT original_source_id, channel_id
        FROM optimized_sources
        WHERE original_source_id IN (${placeholders})
          AND channel_id IS NOT NULL
          AND TRIM(channel_id) != ''
      `, ...batch);
      for (const row of previousRows) {
        if (!previousChannelIds.has(row.original_source_id)) {
          previousChannelIds.set(row.original_source_id, row.channel_id);
        }
      }
    }
  }

  for (const item of items) {
    const sourceId = normalizeSourceId(item?.id);
    if (!sourceId) continue;
    const sourceKey = String(sourceId);
    if (allowedSourceIds && !allowedSourceIds.has(sourceKey)) continue;

    if (item.category === 'delete') {
      deletedSourceIds.add(sourceKey);
      rowsBySourceId.delete(sourceKey);
      continue;
    }

    rowsBySourceId.set(sourceKey, {
      id: sourceId,
      name: normalizeOptimizedName(item.name),
      category: normalizeOptimizedCategory(item.category, item.name)
    });
  }

  // Missing model rows are treated as "keep original" rather than "delete".
  // Migu and other provider bundles often contain many duplicate-looking
  // channel names; LLMs may omit repeats even when the prompt asks for every id.
  for (const sourceId of normalizedReplaceIds) {
    const sourceKey = String(sourceId);
    if (rowsBySourceId.has(sourceKey) || deletedSourceIds.has(sourceKey)) continue;
    const orig = queryOne("SELECT id, name, category FROM sources WHERE id = ?", sourceId);
    if (!orig) continue;
    rowsBySourceId.set(sourceKey, {
      id: orig.id,
      name: normalizeOptimizedName(orig.name),
      category: normalizeOptimizedCategory(orig.category, orig.name)
    });
  }

  db.exec('BEGIN TRANSACTION');
  try {
    deleteOptimizedSourcesByOriginalIds(normalizedReplaceIds);

    // Preload original source rows in batches to eliminate N+1 queryOne calls
    const originalsById = new Map();
    const targetIds = [...rowsBySourceId.values()].map(item => item.id);
    const loadBatchSize = 500;
    for (let i = 0; i < targetIds.length; i += loadBatchSize) {
      const batch = targetIds.slice(i, i + loadBatchSize);
      const placeholders = batch.map(() => '?').join(',');
      const rows = query(`SELECT * FROM sources WHERE id IN (${placeholders})`, ...batch);
      for (const r of rows) originalsById.set(r.id, r);
    }

    const insertStmt = db.prepare(`
      INSERT INTO optimized_sources (
        original_source_id, name, category, url, origin, subscription_id,
        channel_id, tvg_logo, request_headers, catchup, ipv_type, region, isp, status, delay, speed, resolution, codec
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of rowsBySourceId.values()) {
      const orig = originalsById.get(item.id);
      if (!orig) continue;

      const isMigu = isMiguSource(orig);
      insertStmt.run(
        orig.id, item.name, item.category, orig.url, orig.origin, orig.subscription_id,
        previousChannelIds.get(orig.id) || ensureChannelId(orig),
        orig.tvg_logo, orig.request_headers, orig.catchup, orig.ipv_type,
        orig.region || (isMigu ? '全国' : ''),
        orig.isp || (isMigu ? '中国移动' : ''),
        isMigu ? 'active' : orig.status,
        isMigu && (Number(orig.delay) <= 0) ? 50 : orig.delay,
        isMigu && (Number(orig.speed) <= 0) ? 5.0 : orig.speed,
        orig.resolution || (isMigu ? '1920x1080' : null),
        orig.codec || (isMigu ? 'h264' : null)
      );
      saved++;
    }

    db.exec('COMMIT');
    return saved;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * Run Rule-First + optional LLM Live Source Optimization in the background.
 * Modes:
 *   - 'rules_only': zero LLM cost (blocklist + mappings + built-in rules + normalized fallback)
 *   - 'rules_then_llm' (default): match rules/keywords/learned mappings first; only send
 *     deduplicated unmatched channels to the LLM, and auto-learn responses for future 0-token runs.
 *   - 'llm_only': legacy mode — send all valid channels straight to LLM (still normalizes & learns).
 */
export async function runLlmOptimization(options = {}) {
  if (optimizerStatus.running) {
    throw new Error('优化任务已经在后台运行中');
  }

  const { incremental = false, mode: requestedMode = 'rules_then_llm' } = options;
  const validModes = new Set(['rules_only', 'rules_then_llm', 'llm_only']);
  let mode = validModes.has(requestedMode) ? requestedMode : 'rules_then_llm';

  optimizerStatus.running = true;
  optimizerStatus.mode = mode;
  optimizerStatus.total = 0;
  optimizerStatus.completed = 0;
  optimizerStatus.saved = 0;
  optimizerStatus.stats = null;
  optimizerStatus.message = '正在加载直播源与优化规则...';

  try {
    // 1. Read LLM settings (only required when calling LLM)
    const apiKey = queryOne("SELECT value FROM settings WHERE key = 'llmApiKey'")?.value || '';
    const baseUrl = queryOne("SELECT value FROM settings WHERE key = 'llmBaseUrl'")?.value || '';
    const modelName = queryOne("SELECT value FROM settings WHERE key = 'llmModelName'")?.value || '';
    const hasLlmConfig = Boolean(apiKey && baseUrl && modelName);

    if (mode === 'llm_only' && !hasLlmConfig) {
      throw new Error('大模型配置不完整，请先在系统设置中保存配置');
    }
    if (mode === 'rules_then_llm' && !hasLlmConfig) {
      mode = 'rules_only';
      optimizerStatus.mode = 'rules_only';
    }

    // 2. Fetch valid sources
    const miguWhereClause = `
      (s.status = 'active'
       OR s.origin = 'migu'
       OR s.url LIKE '%miguvideo.com%'
       OR s.url LIKE '%cmvideo.cn%'
       OR LOWER(COALESCE(sub.name, '')) LIKE '%migu%'
       OR COALESCE(sub.name, '') LIKE '%咪咕%')
    `;

    const activeSources = incremental
      ? query(`
          SELECT s.id, s.name, s.category
          FROM sources s
          LEFT JOIN subscriptions sub ON s.subscription_id = sub.id
          WHERE ${miguWhereClause}
            AND NOT EXISTS (
              SELECT 1 FROM optimized_sources os WHERE os.original_source_id = s.id
            )
        `)
      : query(`
          SELECT s.id, s.name, s.category
          FROM sources s
          LEFT JOIN subscriptions sub ON s.subscription_id = sub.id
          WHERE ${miguWhereClause}
        `);

    if (activeSources.length === 0) {
      throw new Error(incremental
        ? '数据库中没有可增量优化的有效原始直播源'
        : '数据库中没有可优化的有效直播源（有效源的检测状态应为 active/有效）'
      );
    }

    optimizerStatus.total = activeSources.length;

    const stats = {
      mode,
      total: activeSources.length,
      matchedByBlock: 0,
      matchedByNameMap: 0,
      matchedByLearned: 0,
      matchedByBuiltin: 0,
      matchedByKeyword: 0,
      matchedByCategoryMap: 0,
      fallbackKept: 0,
      sentToLlm: 0,
      llmUniqueCount: 0,
      learnedSaved: 0,
      savedPct: 0
    };

    let savedTotal = 0;
    const hitCounts = new Map();
    const recordHit = (ruleId) => {
      if (!ruleId) return;
      hitCounts.set(ruleId, (hitCounts.get(ruleId) || 0) + 1);
    };

    // 3. Phase 1: Rule / mapping / keyword matching (instant, 0 token cost)
    const ruleMatchedResults = [];
    const ruleMatchedIds = [];
    const unmatchedSources = [];

    if (mode !== 'llm_only') {
      const compiled = loadCompiledRules();
      for (const src of activeSources) {
        const verdict = matchSourceWithRules(src, compiled);
        if (verdict.action === 'delete') {
          recordHit(verdict.ruleId);
          stats.matchedByBlock++;
          ruleMatchedIds.push(src.id);
          ruleMatchedResults.push({ id: src.id, name: src.name, category: 'delete' });
        } else if (verdict.action === 'keep') {
          recordHit(verdict.ruleId);
          if (verdict.matchedBy === 'name_map') stats.matchedByNameMap++;
          else if (verdict.matchedBy === 'learned') stats.matchedByLearned++;
          else if (verdict.matchedBy === 'builtin') stats.matchedByBuiltin++;
          else if (verdict.matchedBy === 'keyword') stats.matchedByKeyword++;
          else if (verdict.matchedBy === 'category_map') stats.matchedByCategoryMap++;

          ruleMatchedIds.push(src.id);
          ruleMatchedResults.push({ id: src.id, name: verdict.name, category: verdict.category });
        } else {
          unmatchedSources.push(src);
        }
      }

      if (ruleMatchedIds.length > 0) {
        const saved = saveOptimizedResults(ruleMatchedResults, ruleMatchedIds);
        savedTotal += saved;
        optimizerStatus.saved = savedTotal;
        optimizerStatus.completed += ruleMatchedIds.length;
      }

      flushRuleHits(hitCounts);
    } else {
      unmatchedSources.push(...activeSources);
    }

    // 4. Phase 2: Handle unmatched channels
    if (mode === 'rules_only' && unmatchedSources.length > 0) {
      const fallbackResults = unmatchedSources.map(src => ({
        id: src.id,
        name: normalizeOptimizedName(src.name),
        category: normalizeOptimizedCategory(src.category, src.name)
      }));
      const saved = saveOptimizedResults(fallbackResults, unmatchedSources.map(s => s.id));
      savedTotal += saved;
      stats.fallbackKept = unmatchedSources.length;
      optimizerStatus.saved = savedTotal;
      optimizerStatus.completed += unmatchedSources.length;
    } else if (unmatchedSources.length > 0 && optimizerStatus.running) {
      // Deduplicate unmatched sources by (name, category) so the LLM only pays once per unique channel
      const groupsByKey = new Map();
      for (const src of unmatchedSources) {
        const key = `${String(src.name || '').trim().toLowerCase()}||${String(src.category || '').trim().toLowerCase()}`;
        if (!groupsByKey.has(key)) {
          groupsByKey.set(key, { representative: src, members: [] });
        }
        groupsByKey.get(key).members.push(src);
      }
      const uniqueGroups = [...groupsByKey.values()];
      stats.sentToLlm = unmatchedSources.length;
      stats.llmUniqueCount = uniqueGroups.length;

      const chunkSize = Math.max(parseInt(queryOne("SELECT value FROM settings WHERE key = 'llmChunkSize'")?.value || '80', 10) || 80, 10);
      const systemPrompt = queryOne("SELECT value FROM settings WHERE key = 'llmOptimizePrompt'")?.value || DEFAULT_LLM_OPTIMIZE_PROMPT;
      const enableThinking = ['1', 'true'].includes(
        String(queryOne("SELECT value FROM settings WHERE key = 'llmEnableThinking'")?.value || '0').toLowerCase()
      );
      const apiEndpoint = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`;

      for (let i = 0; i < uniqueGroups.length; i += chunkSize) {
        if (!optimizerStatus.running) break;

        const groupChunk = uniqueGroups.slice(i, i + chunkSize);
        const payloadChunk = groupChunk.map(g => ({ id: g.representative.id, name: g.representative.name, category: g.representative.category }));
        const allMemberIds = groupChunk.flatMap(g => g.members.map(m => m.id));
        const repToMembers = new Map(groupChunk.map(g => [String(g.representative.id), g.members]));

        optimizerStatus.message = `规则已处理 ${ruleMatchedIds.length} 条；正在大模型处理未命中频道 ${i + 1}-${Math.min(i + chunkSize, uniqueGroups.length)} / ${uniqueGroups.length}（去重后）...`;

        try {
          const isMimo = /mimo|xiaomi/i.test(modelName) || /mimo|xiaomi/i.test(baseUrl);
          const requestBody = {
            model: modelName,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: JSON.stringify(payloadChunk) }
            ],
            temperature: 0.1
          };

          if (isMimo || enableThinking) {
            requestBody.thinking = { type: enableThinking ? 'enabled' : 'disabled' };
          }

          const response = await fetch(apiEndpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify(requestBody),
            signal: AbortSignal.timeout(90000)
          });

          if (!response.ok) {
            const errText = await response.text();
            throw new Error(`API HTTP Error: ${response.status} - ${errText.slice(0, 300)}`);
          }

          const resData = await response.json();
          const responseText = resData.choices?.[0]?.message?.content || '';
          const parsedResults = parseLlmJsonResponse(responseText);

          // Expand each unique LLM decision back to all duplicate member IDs and auto-learn
          const expandedResults = [];
          const learnEntries = [];
          for (const item of parsedResults) {
            const members = repToMembers.get(String(normalizeSourceId(item?.id)));
            if (!members) continue;
            const rep = members[0];
            learnEntries.push({ rawName: rep.name, name: item.name, category: item.category });
            for (const m of members) {
              expandedResults.push({ id: m.id, name: item.name, category: item.category });
            }
          }

          if (learnEntries.length > 0) {
            stats.learnedSaved += recordLearnedRules(learnEntries);
          }

          const saved = saveOptimizedResults(expandedResults, allMemberIds);
          savedTotal += saved;
          optimizerStatus.saved = savedTotal;
          optimizerStatus.completed += allMemberIds.length;
        } catch (chunkErr) {
          console.error(`LLM chunk optimization error (offset: ${i}):`, chunkErr);
          const fallbackResults = allMemberIds.map(id => {
            const orig = unmatchedSources.find(s => s.id === id);
            return orig ? { id, name: normalizeOptimizedName(orig.name), category: normalizeOptimizedCategory(orig.category, orig.name) } : null;
          }).filter(Boolean);
          const fallbackSaved = saveOptimizedResults(fallbackResults, allMemberIds);
          savedTotal += fallbackSaved;
          optimizerStatus.saved = savedTotal;
          optimizerStatus.completed += allMemberIds.length;
          optimizerStatus.message = `大模型调用失败，已按兜底规则保留入库: ${chunkErr.message}`;
        }
      }
    }

    stats.savedPct = stats.total > 0
      ? Number((((stats.total - stats.llmUniqueCount) / stats.total) * 100).toFixed(1))
      : 0;
    optimizerStatus.stats = stats;

    const isCancelled = !optimizerStatus.running;
    if (isCancelled) {
      optimizerStatus.message = `优化任务已终止。已保存 ${savedTotal} 个规范源。`;
    } else if (mode === 'rules_only') {
      optimizerStatus.message = `纯规则优化完成（0 Token 消耗）！共 ${stats.total} 条：规则命中 ${ruleMatchedIds.length - stats.matchedByBlock} 条，屏蔽广告 ${stats.matchedByBlock} 条，兜底保留 ${stats.fallbackKept} 条，写入 ${savedTotal} 条。`;
    } else {
      optimizerStatus.message = `优化完成！共 ${stats.total} 条：规则/缓存直接处理 ${ruleMatchedIds.length} 条，去重送大模型仅 ${stats.llmUniqueCount} 条（节省 ${stats.savedPct}% 调用，新沉淀规则 ${stats.learnedSaved} 条），写入 ${savedTotal} 条。`;
    }
  } catch (error) {
    console.error('Optimization failed:', error);
    optimizerStatus.message = `优化任务失败: ${error.message}`;
  } finally {
    optimizerStatus.running = false;
    bumpPlaylistVersion();
  }
}
