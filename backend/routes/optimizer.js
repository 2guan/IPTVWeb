import express from 'express';
import { run, query, queryOne } from '../db.js';
import { authenticateToken } from '../middleware.js';
import { runLlmOptimization, optimizerStatus } from '../optimizer.js';
import { bumpPlaylistVersion } from '../utils/cache.js';
import {
  listOptimizeRules,
  upsertOptimizeRule,
  updateOptimizeRule,
  deleteOptimizeRule,
  bulkDeleteOptimizeRules,
  batchImportRules,
  bootstrapRulesFromOptimized
} from '../optimizeRules.js';

const router = express.Router();

// 1. Get list of optimized sources with pagination, search, and filtering
router.get('/', authenticateToken, (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 10, 1), 200);
  const offset = (page - 1) * pageSize;

  const { name, category, ipvType, origin, status, isp, region, subscriptionId, frozen } = req.query;
  const sortBy = req.query.sortBy || 'id';
  const sortOrder = req.query.sortOrder === 'DESC' ? 'DESC' : 'ASC';

  // Build WHERE conditions
  const whereClauses = [];
  const params = [];

  if (name) {
    whereClauses.push('s.name LIKE ?');
    params.push(`%${name}%`);
  }
  if (category) {
    whereClauses.push('s.category = ?');
    params.push(category);
  }
  if (ipvType) {
    whereClauses.push('s.ipv_type = ?');
    params.push(ipvType);
  }
  if (origin) {
    whereClauses.push('s.origin = ?');
    params.push(origin);
  }
  if (status) {
    whereClauses.push('s.status = ?');
    params.push(status);
  }
  if (isp) {
    whereClauses.push('s.isp = ?');
    params.push(isp);
  }
  if (region) {
    whereClauses.push('s.region LIKE ?');
    params.push(`%${region}%`);
  }
  if (subscriptionId) {
    if (subscriptionId === 'manual') {
      whereClauses.push("(s.subscription_id IS NULL AND COALESCE(s.origin, '') NOT IN ('migu', 'extractor'))");
    } else if (subscriptionId === 'extractor') {
      whereClauses.push("s.origin = 'extractor'");
    } else if (subscriptionId === 'migu') {
      whereClauses.push("(s.origin = 'migu' OR s.url LIKE '%miguvideo.com%' OR s.url LIKE '%cmvideo.cn%' OR EXISTS (SELECT 1 FROM subscriptions sub WHERE sub.id = s.subscription_id AND (LOWER(sub.name) LIKE '%migu%' OR sub.name LIKE '%咪咕%')))");
    } else {
      whereClauses.push('s.subscription_id = ?');
      params.push(parseInt(subscriptionId));
    }
  }
  if (frozen) {
    if (frozen === 'true') {
      whereClauses.push("src.frozen_until IS NOT NULL AND datetime(src.frozen_until) > datetime('now')");
    } else {
      whereClauses.push("(src.frozen_until IS NULL OR datetime(src.frozen_until) <= datetime('now'))");
    }
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  // Validate sort columns to prevent SQL injection
  const allowedSortCols = ['id', 'name', 'category', 'delay', 'speed', 'created_at', 'last_tested_at', 'status'];
  const sortCol = allowedSortCols.includes(sortBy) ? sortBy : 'id';
  const orderExpr = sortCol === 'last_tested_at' ? `src.last_tested_at ${sortOrder}` : `s.${sortCol} ${sortOrder}`;

  try {
    // Get total count
    const countQuery = `
      SELECT COUNT(*) as count 
      FROM optimized_sources s
      LEFT JOIN subscriptions sub ON s.subscription_id = sub.id
      LEFT JOIN sources src ON s.original_source_id = src.id
      ${whereSql}
    `;
    const totalCount = queryOne(countQuery, ...params).count;

    // Get page items
    const itemsQuery = `
      SELECT s.*, sub.name as subscription_name, src.frozen_until, src.last_tested_at
      FROM optimized_sources s
      LEFT JOIN subscriptions sub ON s.subscription_id = sub.id
      LEFT JOIN sources src ON s.original_source_id = src.id
      ${whereSql} 
      ORDER BY ${orderExpr} 
      LIMIT ? OFFSET ?
    `;
    const items = query(itemsQuery, ...params, pageSize, offset);

    // Get all unique categories, ISPs, regions, and subscriptions for filters
    const categories = query("SELECT DISTINCT category FROM optimized_sources WHERE category != ''").map(c => c.category);
    const isps = query("SELECT DISTINCT isp FROM optimized_sources WHERE isp != ''").map(i => i.isp);
    const regions = query("SELECT DISTINCT region FROM optimized_sources WHERE region != ''").map(r => r.region);
    const subscriptions = query("SELECT id, name FROM subscriptions ORDER BY id DESC");

    res.json({
      items,
      total: totalCount,
      page,
      pageSize,
      filters: { categories, isps, regions, subscriptions }
    });
  } catch (error) {
    res.status(500).json({ error: '查询优化直播源失败: ' + error.message });
  }
});

// 2. Trigger Optimization (supports mode: 'rules_only' | 'rules_then_llm' | 'llm_only')
router.post('/run', authenticateToken, (req, res) => {
  if (optimizerStatus.running) {
    return res.status(409).json({ error: '优化任务已经在后台运行中，请等待其完成' });
  }
  const mode = req.body?.mode || 'rules_then_llm';
  runLlmOptimization({ mode }).catch(err => {
    console.error('Background optimization error:', err);
  });
  res.json({ message: mode === 'rules_only' ? '纯规则优化任务已在后台启动（0 Token 消耗）' : '优化任务已在后台启动（规则优先，未命中再调用大模型）' });
});

router.post('/run-incremental', authenticateToken, (req, res) => {
  if (optimizerStatus.running) {
    return res.status(409).json({ error: '优化任务已经在后台运行中，请等待其完成' });
  }
  const mode = req.body?.mode || 'rules_then_llm';
  runLlmOptimization({ incremental: true, mode }).catch(err => {
    console.error('Background incremental optimization error:', err);
  });
  res.json({ message: mode === 'rules_only' ? '纯规则增量优化已在后台启动（0 Token 消耗）' : '增量优化任务已在后台启动（规则优先）' });
});

// === Optimization Rules CRUD ===
router.get('/rules', authenticateToken, (req, res) => {
  try {
    const result = listOptimizeRules({
      ruleType: req.query.ruleType,
      search: req.query.search,
      enabled: req.query.enabled,
      page: req.query.page,
      pageSize: req.query.pageSize
    });
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: '获取优化规则失败: ' + error.message });
  }
});

router.post('/rules', authenticateToken, (req, res) => {
  try {
    const rule = upsertOptimizeRule(req.body || {});
    res.status(201).json({ message: '规则已保存', rule });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.put('/rules/:id', authenticateToken, (req, res) => {
  try {
    const rule = updateOptimizeRule(req.params.id, req.body || {});
    res.json({ message: '规则已更新', rule });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.delete('/rules/:id', authenticateToken, (req, res) => {
  try {
    deleteOptimizeRule(req.params.id);
    res.json({ message: '规则已删除' });
  } catch (error) {
    res.status(500).json({ error: '删除规则失败: ' + error.message });
  }
});

router.post('/rules/bulk-delete', authenticateToken, (req, res) => {
  try {
    const result = bulkDeleteOptimizeRules(req.body?.ids || []);
    res.json({ message: `已删除 ${result.deleted} 条规则`, ...result });
  } catch (error) {
    res.status(500).json({ error: '批量删除规则失败: ' + error.message });
  }
});

router.post('/rules/import-batch', authenticateToken, (req, res) => {
  try {
    const { ruleType, text } = req.body || {};
    const result = batchImportRules(ruleType, text);
    res.json({ message: `成功导入 ${result.imported} 条规则`, ...result });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

router.post('/rules/bootstrap', authenticateToken, (req, res) => {
  try {
    const result = bootstrapRulesFromOptimized();
    res.json({ message: `已从现有优化结果沉淀 ${result.saved} 条映射规则`, ...result });
  } catch (error) {
    res.status(500).json({ error: '沉淀规则失败: ' + error.message });
  }
});

// 3. Get LLM Optimization Status
router.get('/status', authenticateToken, (req, res) => {
  res.json(optimizerStatus);
});

// Stop LLM Optimization
router.post('/stop', authenticateToken, (req, res) => {
  if (!optimizerStatus.running) {
    return res.status(400).json({ error: '当前没有正在运行的大模型优化任务' });
  }
  optimizerStatus.running = false;
  optimizerStatus.message = '大模型优化任务已由用户手动终止。';
  res.json({ message: '已向优化任务发送停止指令，正在终止中' });
});

router.put('/:id', authenticateToken, (req, res) => {
  const { id } = req.params;
  const { category, name, saveRule } = req.body;
  const normalizedCategory = Array.isArray(category) ? category[0] : category;

  if (!normalizedCategory) {
    return res.status(400).json({ error: '分组不能为空' });
  }

  try {
    const existing = queryOne('SELECT id, name, category, original_source_id FROM optimized_sources WHERE id = ?', id);
    if (!existing) {
      return res.status(404).json({ error: '优化直播源不存在' });
    }
    const nextName = String(name || existing.name || '').trim();
    run(`
      UPDATE optimized_sources
      SET name = ?, category = ?
      WHERE id = ?
    `,
      nextName,
      normalizedCategory,
      id
    );

    if (saveRule) {
      const orig = existing.original_source_id
        ? queryOne('SELECT name FROM sources WHERE id = ?', existing.original_source_id)
        : null;
      const pattern = String(orig?.name || existing.name || '').trim();
      if (pattern) {
        upsertOptimizeRule({
          rule_type: 'name_map',
          pattern,
          match_mode: 'exact',
          target_name: nextName,
          target_category: normalizedCategory,
          priority: 100,
          enabled: 1,
          origin: 'user',
          note: '人工编辑自动沉淀'
        });
      }
    }

    bumpPlaylistVersion();
    res.json({ message: saveRule ? '优化直播源修改成功，并已沉淀为规则' : '优化直播源分组修改成功' });
  } catch (error) {
    res.status(500).json({ error: '修改优化直播源失败: ' + error.message });
  }
});

// 4. Delete channel (all lines belonging to the optimized channel name)
router.delete('/channel', authenticateToken, (req, res) => {
  const { name } = req.body;
  if (!name) {
    return res.status(400).json({ error: '频道名称不能为空' });
  }
  try {
    run("DELETE FROM optimized_sources WHERE name = ?", name);
    bumpPlaylistVersion();
    res.json({ message: `成功删除频道 [${name}] 的所有优化线路` });
  } catch (error) {
    res.status(500).json({ error: '删除优化线路失败: ' + error.message });
  }
});

// Delete optimized sources by IDs (bulk or single)
router.delete('/', authenticateToken, (req, res) => {
  const { ids } = req.body;
  if (!ids || !Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'IDs 数组不能为空' });
  }
  try {
    const placeholders = ids.map(() => '?').join(',');
    run(`DELETE FROM optimized_sources WHERE id IN (${placeholders})`, ...ids);
    bumpPlaylistVersion();
    res.json({ message: `成功删除 ${ids.length} 个优化直播源` });
  } catch (error) {
    res.status(500).json({ error: '删除优化直播源失败: ' + error.message });
  }
});

// 5. Clear all optimized sources
router.post('/clear', authenticateToken, (req, res) => {
  try {
    run("DELETE FROM optimized_sources");
    bumpPlaylistVersion();
    res.json({ message: '已清空所有优化的直播源' });
  } catch (error) {
    res.status(500).json({ error: '清空优化直播源失败: ' + error.message });
  }
});

export default router;
