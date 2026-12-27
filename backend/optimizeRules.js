import db, { query, queryOne, run } from './db.js';
import { normalizeOptimizedCategory, normalizeOptimizedName } from './optimizer.js';

export const RULE_TYPES = new Set([
  'name_map',
  'category_map',
  'keyword_category',
  'block_keyword',
  'learned'
]);

const DEFAULT_BLOCK_KEYWORDS = [
  '免费订阅', '请勿贩卖', '倒卖', '公众号', '微信', '联系',
  '公告', '免责声明', '温馨提示', '更新通知', '永久免费',
  '测试线路', '仅供测试', '防失联'
];

const DEFAULT_CATEGORY_MAPS = [
  ['央视频道', '央视'],
  ['央视专版', '央视'],
  ['央视台', '央视'],
  ['中央台', '央视'],
  ['CCTV', '央视'],
  ['卫视频道', '卫视'],
  ['地方卫视', '卫视'],
  ['各省卫视', '卫视'],
  ['4K频道', '4K'],
  ['8K频道', '4K'],
  ['超清频道', '4K'],
  ['超高清', '4K'],
  ['电影频道', '电影'],
  ['影视', '电影'],
  ['影视轮播', '电影'],
  ['影音剧场', '电影'],
  ['电影在线', '电影'],
  ['儿童', '少儿'],
  ['儿童频道', '少儿'],
  ['卡通频道', '少儿'],
  ['纪录频道', '纪录'],
  ['求索系列', '纪录'],
  ['动物世界', '纪录'],
  ['直播中国', '景区'],
  ['MTV', '音乐'],
  ['音乐频道', '音乐'],
  ['解说频道', '体育'],
  ['游戏赛事', '体育'],
  ['港澳台「P」', '港澳台'],
  ['香港频道', '港澳台'],
  ['YouTube「P」', '国际'],
  ['国际频道', '国际'],
  ['其他', '其它'],
  ['其他频道', '其它'],
  ['未分类', '其它'],
  ['杂货', '其它'],
  ['特色', '其它'],
];

// Lower priority value runs first.
// 4K > CCTV/CGTN > 卫视 > 港澳台/国际 > 垂类 > 省级行政区
const DEFAULT_KEYWORD_CATEGORIES = [
  // 4K/8K highest priority
  ['4K', '4K', 10],
  ['8K', '4K', 10],
  ['超高清', '4K', 10],
  ['UHD', '4K', 12],
  ['2160P', '4K', 12],

  // CCTV / CGTN before 体育 / 卫视 / 电影
  ['CCTV', '央视', 20],
  ['CGTN', '央视', 20],

  // Satellite TV before provinces
  ['卫视', '卫视', 30],
  ['凤凰中文', '港澳台', 35],
  ['凤凰资讯', '港澳台', 35],
  ['凤凰香港', '港澳台', 35],
  ['凤凰卫视', '港澳台', 35],
  ['香港卫视', '港澳台', 35],
  ['莲花卫视', '港澳台', 35],
  ['翡翠台', '港澳台', 35],
  ['TVB', '港澳台', 38],
  ['明珠台', '港澳台', 38],
  ['HOY TV', '港澳台', 38],
  ['RTHK', '港澳台', 38],

  // Special vertical categories
  ['熊猫直播', '景区', 40],
  ['慢直播', '景区', 40],
  ['直播中国', '景区', 40],
  ['动物保护区', '景区', 42],
  ['自然保护区', '景区', 42],
  ['广播', '广播', 45],
  ['电台', '广播', 45],
  ['FM', '广播', 46],
  ['少儿', '少儿', 50],
  ['儿童', '少儿', 50],
  ['卡通', '少儿', 50],
  ['纪录', '纪录', 52],
  ['体育', '体育', 55],
  ['足球', '体育', 56],
  ['篮球', '体育', 56],
  ['NBA', '体育', 56],
  ['电影', '电影', 58],
  ['剧场', '电影', 58],
  ['MTV', '音乐', 60],
  ['音乐', '音乐', 60],
  ['电竞', '游戏', 62],
  ['游戏', '游戏', 62],
  ['CETV', '教育', 64],
  ['教育', '教育', 64],

  // Provinces (fallback for local channels after 卫视 / 4K / vertical)
  ['北京', '北京', 80],
  ['BRTV', '北京', 80],
  ['上海', '上海', 80],
  ['天津', '天津', 80],
  ['重庆', '重庆', 80],
  ['河北', '河北', 80],
  ['山西', '山西', 80],
  ['辽宁', '辽宁', 80],
  ['吉林', '吉林', 80],
  ['黑龙江', '黑龙江', 80],
  ['江苏', '江苏', 80],
  ['浙江', '浙江', 80],
  ['安徽', '安徽', 80],
  ['福建', '福建', 80],
  ['泉州', '福建', 82],
  ['江西', '江西', 80],
  ['山东', '山东', 80],
  ['河南', '河南', 80],
  ['湖北', '湖北', 80],
  ['湖南', '湖南', 80],
  ['广东', '广东', 80],
  ['梅州', '广东', 82],
  ['深圳', '广东', 82],
  ['广州', '广东', 82],
  ['海南', '海南', 80],
  ['四川', '四川', 80],
  ['贵州', '贵州', 80],
  ['云南', '云南', 80],
  ['陕西', '陕西', 80],
  ['甘肃', '甘肃', 80],
  ['青海', '青海', 80],
  ['内蒙古', '内蒙古', 80],
  ['广西', '广西', 80],
  ['西藏', '西藏', 80],
  ['宁夏', '宁夏', 80],
  ['新疆', '新疆', 80],
];

export function normalizeMatchKey(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function seedDefaultOptimizeRules() {
  const count = queryOne('SELECT COUNT(*) as count FROM channel_optimize_rules')?.count || 0;
  if (count > 0) return;

  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO channel_optimize_rules
      (rule_type, match_pattern, target_name, target_category, priority, enabled, source)
    VALUES (?, ?, ?, ?, ?, 1, 'builtin')
  `);

  db.exec('BEGIN TRANSACTION');
  try {
    for (const kw of DEFAULT_BLOCK_KEYWORDS) {
      insertStmt.run('block_keyword', kw, '', 'delete', 1);
    }
    for (const [pattern, targetCat] of DEFAULT_CATEGORY_MAPS) {
      insertStmt.run('category_map', pattern, '', targetCat, 50);
    }
    for (const [kw, targetCat, priority] of DEFAULT_KEYWORD_CATEGORIES) {
      insertStmt.run('keyword_category', kw, '', targetCat, priority);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function loadCompiledRules() {
  const rows = query(`
    SELECT id, rule_type, match_pattern, target_name, target_category, priority, source
    FROM channel_optimize_rules
    WHERE enabled = 1
    ORDER BY priority ASC, id ASC
  `);

  const blockKeywords = [];
  const nameMaps = new Map();
  const learnedMaps = new Map();
  const categoryMaps = new Map();
  const keywordCategories = [];

  for (const row of rows) {
    const key = normalizeMatchKey(row.match_pattern);
    if (!key) continue;

    switch (row.rule_type) {
      case 'block_keyword':
        blockKeywords.push({ id: row.id, pattern: key, raw: row.match_pattern });
        break;
      case 'name_map':
        if (!nameMaps.has(key)) {
          nameMaps.set(key, {
            id: row.id,
            targetName: row.target_name || '',
            targetCategory: row.target_category || ''
          });
        }
        break;
      case 'learned':
        if (!learnedMaps.has(key)) {
          learnedMaps.set(key, {
            id: row.id,
            targetName: row.target_name || '',
            targetCategory: row.target_category || ''
          });
        }
        break;
      case 'category_map':
        if (!categoryMaps.has(key)) {
          categoryMaps.set(key, {
            id: row.id,
            targetCategory: row.target_category || ''
          });
        }
        break;
      case 'keyword_category':
        keywordCategories.push({
          id: row.id,
          pattern: key,
          targetCategory: row.target_category || '',
          priority: row.priority
        });
        break;
    }
  }

  return { blockKeywords, nameMaps, learnedMaps, categoryMaps, keywordCategories };
}

function isCctvOrCgtn(name) {
  const upper = String(name || '').trim().toUpperCase();
  return /^CCTV(?![A-Za-z])/.test(upper) || /^CGTN(?![A-Za-z])/.test(upper);
}

/**
 * Evaluate a single raw source against compiled rules.
 * Priority:
 *   1. block_keyword -> delete
 *   2. name_map (manual exact match)
 *   3. learned (cached LLM result)
 *   4. Built-in CCTV/CGTN deterministic rule (4K/8K -> 4K, else 央视)
 *   5. keyword_category + category_map (for remaining channels)
 *   6. unmatched (caller decides whether to call LLM or keep normalized)
 */
export function matchSourceWithRules(source, compiled) {
  const rawName = String(source?.name || '').trim();
  const rawCategory = String(source?.category || '').trim();
  const nameKey = normalizeMatchKey(rawName);
  const catKey = normalizeMatchKey(rawCategory);

  // 1. Block keywords (substring match on name or category)
  for (const rule of compiled.blockKeywords) {
    if (nameKey.includes(rule.pattern) || catKey.includes(rule.pattern)) {
      return { action: 'delete', matchedBy: 'block', ruleId: rule.id };
    }
  }

  // 2. Manual exact name mapping
  const exactName = compiled.nameMaps.get(nameKey);
  if (exactName) {
    const outName = normalizeOptimizedName(exactName.targetName || rawName);
    const outCat = exactName.targetCategory === 'delete'
      ? 'delete'
      : normalizeOptimizedCategory(exactName.targetCategory || rawCategory, outName);
    return {
      action: outCat === 'delete' ? 'delete' : 'keep',
      name: outName,
      category: outCat,
      matchedBy: 'name_map',
      ruleId: exactName.id
    };
  }

  // 3. Learned LLM cache (exact match on raw name)
  const learned = compiled.learnedMaps.get(nameKey);
  if (learned) {
    if (learned.targetCategory === 'delete') {
      return { action: 'delete', matchedBy: 'learned', ruleId: learned.id };
    }
    const outName = normalizeOptimizedName(learned.targetName || rawName);
    const outCat = normalizeOptimizedCategory(learned.targetCategory || rawCategory, outName);
    return {
      action: 'keep',
      name: outName,
      category: outCat,
      matchedBy: 'learned',
      ruleId: learned.id
    };
  }

  // 4. Built-in CCTV / CGTN deterministic rule
  if (isCctvOrCgtn(rawName)) {
    const normName = normalizeOptimizedName(rawName);
    const is4k = /4K|8K/i.test(normName);
    return {
      action: 'keep',
      name: normName,
      category: is4k ? '4K' : '央视',
      matchedBy: 'builtin',
      ruleId: null
    };
  }

  // 5. Keyword category rules (checked on channel name first, respecting priority order)
  for (const rule of compiled.keywordCategories) {
    if (nameKey.includes(rule.pattern)) {
      return {
        action: 'keep',
        name: normalizeOptimizedName(rawName),
        category: normalizeOptimizedCategory(rule.targetCategory, rawName),
        matchedBy: 'keyword',
        ruleId: rule.id
      };
    }
  }

  // 6. Explicit category mapping (only if raw category is a mapped dirty group)
  const catMap = compiled.categoryMaps.get(catKey);
  if (catMap) {
    return {
      action: 'keep',
      name: normalizeOptimizedName(rawName),
      category: normalizeOptimizedCategory(catMap.targetCategory, rawName),
      matchedBy: 'category_map',
      ruleId: catMap.id
    };
  }

  // 7. Keyword category check on raw category string as secondary match
  for (const rule of compiled.keywordCategories) {
    if (catKey.includes(rule.pattern)) {
      return {
        action: 'keep',
        name: normalizeOptimizedName(rawName),
        category: normalizeOptimizedCategory(rule.targetCategory, rawName),
        matchedBy: 'keyword',
        ruleId: rule.id
      };
    }
  }

  return { action: 'unmatched', matchedBy: null, ruleId: null };
}

export function flushRuleHits(hitCounts) {
  if (!hitCounts || hitCounts.size === 0) return;
  const stmt = db.prepare('UPDATE channel_optimize_rules SET hit_count = hit_count + ? WHERE id = ?');
  db.exec('BEGIN TRANSACTION');
  try {
    for (const [id, count] of hitCounts) {
      if (id && count > 0) stmt.run(count, id);
    }
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
  }
}

/**
 * Save LLM results into `learned` rules so future runs cost 0 tokens.
 * Never overwrites manual `name_map` rules.
 */
export function recordLearnedRules(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return 0;

  const checkManual = db.prepare(`
    SELECT id FROM channel_optimize_rules
    WHERE rule_type = 'name_map' AND LOWER(match_pattern) = LOWER(?)
    LIMIT 1
  `);
  const upsertLearned = db.prepare(`
    INSERT INTO channel_optimize_rules
      (rule_type, match_pattern, target_name, target_category, priority, enabled, source, updated_at)
    VALUES ('learned', ?, ?, ?, 60, 1, 'llm', CURRENT_TIMESTAMP)
    ON CONFLICT(rule_type, match_pattern) DO UPDATE SET
      target_name = excluded.target_name,
      target_category = excluded.target_category,
      updated_at = CURRENT_TIMESTAMP
    WHERE source = 'llm'
  `);

  let saved = 0;
  db.exec('BEGIN TRANSACTION');
  try {
    for (const entry of entries) {
      const pattern = String(entry.rawName || '').trim();
      if (!pattern) continue;
      if (checkManual.get(pattern)) continue;
      const targetCat = entry.category === 'delete' ? 'delete' : normalizeOptimizedCategory(entry.category, entry.name);
      const targetName = entry.category === 'delete' ? '' : normalizeOptimizedName(entry.name || pattern);
      upsertLearned.run(pattern, targetName, targetCat);
      saved++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return saved;
}

/**
 * Bootstrap `learned` mapping rules from existing `optimized_sources` rows.
 */
export function bootstrapRulesFromOptimized() {
  const rows = query(`
    SELECT s.name AS raw_name, os.name AS opt_name, os.category AS opt_category
    FROM optimized_sources os
    JOIN sources s ON s.id = os.original_source_id
    WHERE s.name IS NOT NULL AND TRIM(s.name) != ''
    GROUP BY s.name
  `);

  const saved = recordLearnedRules(rows.map(r => ({
    rawName: r.raw_name,
    name: r.opt_name,
    category: r.opt_category
  })));

  return { scanned: rows.length, saved };
}

export function listOptimizeRules({ ruleType, search, enabled, page = 1, pageSize = 50 } = {}) {
  const where = [];
  const params = [];

  if (ruleType && RULE_TYPES.has(ruleType)) {
    where.push('rule_type = ?');
    params.push(ruleType);
  }
  if (search) {
    where.push('(match_pattern LIKE ? OR target_name LIKE ? OR target_category LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (enabled === '1' || enabled === 'true') {
    where.push('enabled = 1');
  } else if (enabled === '0' || enabled === 'false') {
    where.push('enabled = 0');
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const safePageSize = Math.min(Math.max(parseInt(pageSize, 10) || 50, 1), 200);
  const safePage = Math.max(parseInt(page, 10) || 1, 1);
  const offset = (safePage - 1) * safePageSize;

  const total = queryOne(`SELECT COUNT(*) as count FROM channel_optimize_rules ${whereSql}`, ...params)?.count || 0;
  const items = query(
    `SELECT * FROM channel_optimize_rules ${whereSql} ORDER BY priority ASC, hit_count DESC, id DESC LIMIT ? OFFSET ?`,
    ...params,
    safePageSize,
    offset
  );

  const statsRows = query(`
    SELECT rule_type, COUNT(*) as count, SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) as enabledCount, SUM(hit_count) as totalHits
    FROM channel_optimize_rules
    GROUP BY rule_type
  `);
  const counts = {};
  for (const r of statsRows) {
    counts[r.rule_type] = {
      count: r.count || 0,
      enabledCount: r.enabledCount || 0,
      totalHits: r.totalHits || 0
    };
  }

  return { items, total, page: safePage, pageSize: safePageSize, counts };
}

export function upsertOptimizeRule({ rule_type, match_pattern, target_name = '', target_category = '', priority = 100, enabled = 1, source = 'manual' }) {
  if (!RULE_TYPES.has(rule_type)) {
    throw new Error('无效的规则类型');
  }
  const pattern = String(match_pattern || '').trim();
  if (!pattern) {
    throw new Error('匹配词不能为空');
  }
  const finalCategory = rule_type === 'block_keyword'
    ? 'delete'
    : String(target_category || '').trim();
  if (rule_type !== 'block_keyword' && rule_type !== 'name_map' && !finalCategory) {
    throw new Error('目标分组不能为空');
  }
  const finalName = (rule_type === 'name_map' || rule_type === 'learned')
    ? String(target_name || '').trim()
    : '';
  const safePriority = Number.isFinite(Number(priority)) ? Number(priority) : (rule_type === 'block_keyword' ? 1 : rule_type === 'name_map' ? 20 : 80);

  run(`
    INSERT INTO channel_optimize_rules
      (rule_type, match_pattern, target_name, target_category, priority, enabled, source, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(rule_type, match_pattern) DO UPDATE SET
      target_name = excluded.target_name,
      target_category = excluded.target_category,
      priority = excluded.priority,
      enabled = excluded.enabled,
      source = excluded.source,
      updated_at = CURRENT_TIMESTAMP
  `, rule_type, pattern, finalName, finalCategory, safePriority, enabled ? 1 : 0, source);

  return queryOne('SELECT * FROM channel_optimize_rules WHERE rule_type = ? AND match_pattern = ?', rule_type, pattern);
}

export function updateOptimizeRule(id, patch = {}) {
  const existing = queryOne('SELECT * FROM channel_optimize_rules WHERE id = ?', id);
  if (!existing) throw new Error('规则不存在');

  const rule_type = patch.rule_type && RULE_TYPES.has(patch.rule_type) ? patch.rule_type : existing.rule_type;
  const match_pattern = patch.match_pattern !== undefined ? String(patch.match_pattern).trim() : existing.match_pattern;
  if (!match_pattern) throw new Error('匹配词不能为空');

  const target_name = patch.target_name !== undefined ? String(patch.target_name).trim() : existing.target_name;
  const target_category = rule_type === 'block_keyword'
    ? 'delete'
    : (patch.target_category !== undefined ? String(patch.target_category).trim() : existing.target_category);
  const priority = patch.priority !== undefined && Number.isFinite(Number(patch.priority)) ? Number(patch.priority) : existing.priority;
  const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled;
  const source = patch.source || (existing.source === 'llm' ? 'manual' : existing.source);

  run(`
    UPDATE channel_optimize_rules
    SET rule_type = ?, match_pattern = ?, target_name = ?, target_category = ?, priority = ?, enabled = ?, source = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `, rule_type, match_pattern, target_name, target_category, priority, enabled, source, id);

  return queryOne('SELECT * FROM channel_optimize_rules WHERE id = ?', id);
}

export function deleteOptimizeRule(id) {
  return run('DELETE FROM channel_optimize_rules WHERE id = ?', id);
}

export function bulkDeleteOptimizeRules(ids = []) {
  const cleanIds = ids.map(Number).filter(n => Number.isInteger(n) && n > 0);
  if (cleanIds.length === 0) return { deleted: 0 };
  const placeholders = cleanIds.map(() => '?').join(',');
  const res = run(`DELETE FROM channel_optimize_rules WHERE id IN (${placeholders})`, ...cleanIds);
  return { deleted: res.changes || 0 };
}

/**
 * Batch import rules from multi-line text:
 * - block_keyword: one keyword per line
 * - category_map / keyword_category: "pattern=targetCategory" or "pattern,targetCategory"
 * - name_map: "rawName=targetName,targetCategory" or "rawName=targetName"
 */
export function batchImportRules(ruleType, text) {
  if (!RULE_TYPES.has(ruleType)) throw new Error('无效的规则类型');
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  let imported = 0;

  db.exec('BEGIN TRANSACTION');
  try {
    for (const line of lines) {
      if (ruleType === 'block_keyword') {
        upsertOptimizeRule({ rule_type: 'block_keyword', match_pattern: line, target_category: 'delete', priority: 1, enabled: 1, source: 'manual' });
        imported++;
        continue;
      }

      if (ruleType === 'name_map' || ruleType === 'learned') {
        const [left, right] = line.split(/[=＝→]/).map(s => (s || '').trim());
        if (!left || !right) continue;
        const [targetName, targetCategory = ''] = right.split(/[,，]/).map(s => s.trim());
        upsertOptimizeRule({ rule_type: 'name_map', match_pattern: left, target_name: targetName, target_category: targetCategory, priority: 20, enabled: 1, source: 'manual' });
        imported++;
        continue;
      }

      // category_map or keyword_category
      const parts = line.split(/[=＝→,，]/).map(s => s.trim()).filter(Boolean);
      if (parts.length < 2) continue;
      upsertOptimizeRule({
        rule_type: ruleType,
        match_pattern: parts[0],
        target_category: parts[1],
        priority: ruleType === 'category_map' ? 50 : 70,
        enabled: 1,
        source: 'manual'
      });
      imported++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { imported };
}

export default {
  RULE_TYPES,
  seedDefaultOptimizeRules,
  loadCompiledRules,
  matchSourceWithRules,
  flushRuleHits,
  recordLearnedRules,
  bootstrapRulesFromOptimized,
  listOptimizeRules,
  upsertOptimizeRule,
  updateOptimizeRule,
  deleteOptimizeRule,
  bulkDeleteOptimizeRules,
  batchImportRules
};
