import express from 'express';
import db, { run, query, queryOne, resolveStableChannelId } from '../db.js';
import { authenticateToken } from '../middleware.js';
import { runTestOnSources, testStatus, isMiguSource } from '../tester.js';
import { deduplicateSourcesByUrl } from '../deduplicate.js';
import { parseM3u, parseTxt, stringifyJsonObject } from '../playlist.js';
import { syncOfficialExtractors } from '../extractors/index.js';
import { bumpPlaylistVersion } from '../utils/cache.js';

const router = express.Router();

// Trigger official extractors sync
router.post('/sync-extractors', authenticateToken, async (req, res) => {
  try {
    const result = await syncOfficialExtractors();
    bumpPlaylistVersion();
    res.json({
      message: `官方直采源同步成功，共发现并更新 ${result.count} 个频道。`,
      count: result.count,
      channels: result.channels
    });
  } catch (error) {
    res.status(500).json({ error: '同步官方直采源失败: ' + error.message });
  }
});

// Channel-grouped view (collapses backup lines under each unique channel name)
router.get('/groups', authenticateToken, (req, res) => {
  try {
    const table = req.query.mode === 'optimized' ? 'optimized_sources' : 'sources';
    const search = String(req.query.name || '').trim();
    const category = String(req.query.category || '').trim();
    const status = String(req.query.status || '').trim();
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 20, 1), 100);

    const where = [];
    const params = [];
    if (search) { where.push('s.name LIKE ?'); params.push(`%${search}%`); }
    if (category) { where.push('s.category = ?'); params.push(category); }
    if (status) { where.push('s.status = ?'); params.push(status); }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const countRow = queryOne(`SELECT COUNT(DISTINCT s.name) AS count FROM ${table} s ${whereSql}`, ...params);
    const total = countRow?.count || 0;
    const offset = (page - 1) * pageSize;

    const groupNames = query(`
      SELECT
        s.name,
        MIN(s.category) AS category,
        COUNT(*) AS lineCount,
        SUM(CASE WHEN s.status = 'active' THEN 1 ELSE 0 END) AS activeCount,
        MAX(COALESCE(s.speed, 0)) AS bestSpeed,
        MIN(CASE WHEN s.delay > 0 THEN s.delay ELSE 999999 END) AS bestDelay
      FROM ${table} s
      ${whereSql}
      GROUP BY s.name
      ORDER BY activeCount DESC, lineCount DESC, s.name ASC
      LIMIT ? OFFSET ?
    `, ...params, pageSize, offset);

    if (groupNames.length === 0) {
      return res.json({ items: [], total, page, pageSize });
    }

    const placeholders = groupNames.map(() => '?').join(',');
    const lines = query(`
      SELECT s.*, sub.name AS subscription_name
      FROM ${table} s
      LEFT JOIN subscriptions sub ON s.subscription_id = sub.id
      WHERE s.name IN (${placeholders})
      ORDER BY CASE s.status WHEN 'active' THEN 0 WHEN 'unknown' THEN 1 WHEN 'testing' THEN 2 ELSE 3 END,
               COALESCE(s.speed, 0) DESC,
               CASE WHEN s.delay > 0 THEN s.delay ELSE 999999 END ASC
    `, ...groupNames.map(g => g.name));

    const linesByName = new Map();
    for (const line of lines) {
      if (!linesByName.has(line.name)) linesByName.set(line.name, []);
      linesByName.get(line.name).push(line);
    }

    const items = groupNames.map(g => ({
      ...g,
      bestDelay: g.bestDelay === 999999 ? -1 : g.bestDelay,
      lines: linesByName.get(g.name) || []
    }));

    res.json({ items, total, page, pageSize });
  } catch (error) {
    res.status(500).json({ error: '获取频道聚合列表失败: ' + error.message });
  }
});

// Get dashboard stats (consolidated into single aggregate query)
router.get('/stats', authenticateToken, (req, res) => {
  try {
    const agg = queryOne(`
      SELECT
        COUNT(*) AS totalSources,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS activeSources,
        SUM(CASE WHEN status = 'inactive' THEN 1 ELSE 0 END) AS inactiveSources,
        SUM(CASE WHEN status = 'testing' THEN 1 ELSE 0 END) AS testingSources,
        SUM(CASE WHEN status = 'unknown' OR status IS NULL THEN 1 ELSE 0 END) AS unknownSources,
        SUM(CASE WHEN frozen_until IS NOT NULL AND datetime(frozen_until) > datetime('now') THEN 1 ELSE 0 END) AS frozenSources
      FROM sources
    `);
    const totalSubscriptions = queryOne('SELECT COUNT(*) as count FROM subscriptions').count;
    const totalEpg = queryOne('SELECT COUNT(*) as count FROM epg_sources').count;

    const categories = query(`
      SELECT 
        CASE 
          WHEN s.origin = 'migu' THEN COALESCE(sub.name, '咪咕')
          WHEN s.subscription_id IS NULL THEN '手动导入' 
          ELSE sub.name 
        END as category, 
        COUNT(*) as count,
        SUM(CASE WHEN s.status = 'active' THEN 1 ELSE 0 END) as activeCount,
        SUM(CASE WHEN s.status = 'inactive' THEN 1 ELSE 0 END) as inactiveCount,
        SUM(CASE WHEN s.status IS NULL OR s.status NOT IN ('active', 'inactive') THEN 1 ELSE 0 END) as unknownCount
      FROM sources s
      LEFT JOIN subscriptions sub ON s.subscription_id = sub.id
      GROUP BY CASE WHEN s.origin = 'migu' THEN COALESCE(sub.name, '咪咕') WHEN s.subscription_id IS NULL THEN '手动导入' ELSE sub.name END
      ORDER BY CASE WHEN s.origin = 'migu' THEN 1 WHEN s.subscription_id IS NULL THEN 0 ELSE 2 END ASC, sub.last_fetched_at DESC
    `);
    const protocols = query('SELECT ipv_type, COUNT(*) as count FROM sources GROUP BY ipv_type');

    res.json({
      totalSources: agg?.totalSources || 0,
      activeSources: agg?.activeSources || 0,
      inactiveSources: agg?.inactiveSources || 0,
      testingSources: agg?.testingSources || 0,
      unknownSources: agg?.unknownSources || 0,
      totalSubscriptions,
      totalEpg,
      frozenSources: agg?.frozenSources || 0,
      categories,
      protocols
    });
  } catch (error) {
    res.status(500).json({ error: '获取统计数据失败: ' + error.message });
  }
});

// 1. Get list of sources with pagination, search, and filtering (capped pageSize)
router.get('/', authenticateToken, (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 10, 1), 200);
  const offset = (page - 1) * pageSize;

  const { name, category, ipvType, origin, status, isp, region, isFrozen, subscriptionId } = req.query;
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
  if (isFrozen === 'true') {
    whereClauses.push("s.frozen_until IS NOT NULL AND datetime(s.frozen_until) > datetime('now')");
  } else if (isFrozen === 'false') {
    whereClauses.push("(s.frozen_until IS NULL OR datetime(s.frozen_until) <= datetime('now'))");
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

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  // Validate sort columns to prevent SQL injection
  const allowedSortCols = ['id', 'name', 'category', 'delay', 'speed', 'created_at', 'last_tested_at', 'status'];
  const sortCol = allowedSortCols.includes(sortBy) ? sortBy : 'id';

  try {
    // Get total count
    const countQuery = `
      SELECT COUNT(*) as count 
      FROM sources s
      LEFT JOIN subscriptions sub ON s.subscription_id = sub.id
      ${whereSql}
    `;
    const totalCount = queryOne(countQuery, ...params).count;

    // Get page items
    const itemsQuery = `
      SELECT s.*, sub.name as subscription_name 
      FROM sources s
      LEFT JOIN subscriptions sub ON s.subscription_id = sub.id
      ${whereSql} 
      ORDER BY s.${sortCol} ${sortOrder} 
      LIMIT ? OFFSET ?
    `;
    const items = query(itemsQuery, ...params, pageSize, offset);

    // Get all unique categories, ISPs, regions, and subscriptions for filters
    const categories = query("SELECT DISTINCT category FROM sources WHERE category != ''").map(c => c.category);
    const isps = query("SELECT DISTINCT isp FROM sources WHERE isp != ''").map(i => i.isp);
    const regions = query("SELECT DISTINCT region FROM sources WHERE region != ''").map(r => r.region);
    const subscriptions = query("SELECT id, name FROM subscriptions ORDER BY id DESC");

    res.json({
      items,
      total: totalCount,
      page,
      pageSize,
      filters: { categories, isps, regions, subscriptions }
    });
  } catch (error) {
    res.status(500).json({ error: '查询直播源失败: ' + error.message });
  }
});

router.get('/:id', authenticateToken, (req, res) => {
  try {
    const item = queryOne(`
      SELECT s.*, sub.name as subscription_name
      FROM sources s
      LEFT JOIN subscriptions sub ON s.subscription_id = sub.id
      WHERE s.id = ?
    `, req.params.id);

    if (!item) {
      return res.status(404).json({ error: '直播源不存在' });
    }

    res.json(item);
  } catch (error) {
    res.status(500).json({ error: '查询直播源失败: ' + error.message });
  }
});

// 2. Create single source manually
router.post('/', authenticateToken, (req, res) => {
  const { name, url, category, tvg_logo, request_headers, catchup, stream_enabled } = req.body;
  if (!name || !url || !category) {
    return res.status(400).json({ error: '名称、链接和分组不能为空' });
  }

  try {
    const ipvType = url.includes('[') || url.includes('ipv6') ? 'ipv6' : 'ipv4'; // basic check
    const channelId = resolveStableChannelId({ name, category, origin: 'manual', url });
    run(`
      INSERT INTO sources (name, url, category, origin, channel_id, tvg_logo, request_headers, catchup, ipv_type, stream_enabled)
      VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?)
    `, name, url, category, channelId, tvg_logo || '', stringifyJsonObject(request_headers), stringifyJsonObject(catchup), ipvType, stream_enabled ? 1 : 0);
    bumpPlaylistVersion();
    res.status(201).json({ message: '直播源创建成功' });
  } catch (error) {
    res.status(500).json({ error: '创建直播源失败: ' + error.message });
  }
});

// Quick status update (e.g., mark inactive directly from VideoPreviewModal)
router.patch('/:id/status', authenticateToken, (req, res) => {
  const { id } = req.params;
  const { status } = req.body || {};
  if (!['active', 'inactive', 'unknown'].includes(status)) {
    return res.status(400).json({ error: '无效的状态值' });
  }
  try {
    const result = run('UPDATE sources SET status = ? WHERE id = ?', status, id);
    if (result.changes === 0) {
      return res.status(404).json({ error: '直播源不存在' });
    }
    run('UPDATE optimized_sources SET status = ? WHERE original_source_id = ?', status, id);
    bumpPlaylistVersion();
    res.json({ message: status === 'inactive' ? '已标记为失效' : status === 'active' ? '已标记为有效' : '已重置为未知' });
  } catch (error) {
    res.status(500).json({ error: '更新状态失败: ' + error.message });
  }
});

// 3. Edit single source
router.put('/:id', authenticateToken, (req, res) => {
  const { id } = req.params;
  const { name, url, category, tvg_logo, request_headers, catchup, status, stream_enabled } = req.body;

  if (!name || !url || !category) {
    return res.status(400).json({ error: '名称、链接和分组不能为空' });
  }

  try {
    const ipvType = url.includes('[') || url.includes('ipv6') ? 'ipv6' : 'ipv4';
    const fallbackChannelId = resolveStableChannelId({ name, category, origin: 'manual', url });
    run(`
      UPDATE sources 
      SET name = ?, url = ?, category = ?, tvg_logo = ?, request_headers = ?, catchup = ?, ipv_type = ?, status = ?, stream_enabled = ?,
          channel_id = COALESCE(NULLIF(channel_id, ''), ?)
      WHERE id = ?
    `, name, url, category, tvg_logo || '', stringifyJsonObject(request_headers), stringifyJsonObject(catchup), ipvType, status || 'unknown', stream_enabled ? 1 : 0, fallbackChannelId, id);
    bumpPlaylistVersion();
    res.json({ message: '修改成功' });
  } catch (error) {
    res.status(500).json({ error: '修改直播源失败: ' + error.message });
  }
});

// 4. Delete multiple/single sources
router.delete('/', authenticateToken, (req, res) => {
  const { ids } = req.body;
  if (!ids || !Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: '未选择要删除的直播源' });
  }

  try {
    const placeholders = ids.map(() => '?').join(',');
    run(`DELETE FROM sources WHERE id IN (${placeholders})`, ...ids);
    bumpPlaylistVersion();
    res.json({ message: '成功删除 ' + ids.length + ' 个直播源' });
  } catch (error) {
    res.status(500).json({ error: '删除直播源失败: ' + error.message });
  }
});

// 4a. Clear all sources
router.post('/clear', authenticateToken, (req, res) => {
  try {
    run('DELETE FROM sources');
    bumpPlaylistVersion();
    res.json({ message: '所有直播源已成功清空' });
  } catch (error) {
    res.status(500).json({ error: '清空直播源失败: ' + error.message });
  }
});

// 4b. Delete all sources of a specific channel name
router.delete('/channel', authenticateToken, (req, res) => {
  const { name } = req.body;
  if (!name) {
    return res.status(400).json({ error: '频道名称不能为空' });
  }

  try {
    run('DELETE FROM sources WHERE name = ?', name);
    bumpPlaylistVersion();
    res.json({ message: `频道 [${name}] 的所有线路已成功删除` });
  } catch (error) {
    res.status(500).json({ error: '删除频道失败: ' + error.message });
  }
});

// 5. Import sources in bulk
router.post('/import', authenticateToken, (req, res) => {
  const { content, category: defaultCategory } = req.body;
  if (!content) {
    return res.status(400).json({ error: '导入内容不能为空' });
  }

  try {
    let imported = 0;
    let currentCategory = defaultCategory || '手动导入';

    db.exec('BEGIN TRANSACTION');
    try {
      const insertStmt = db.prepare(`
        INSERT INTO sources (
          name, url, category, origin, channel_id, tvg_logo, request_headers, catchup, ipv_type,
          status, delay, speed, resolution, codec, isp, region
        )
        VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const isM3u = content.includes('#EXTM3U');
      const parsedItems = isM3u ? parseM3u(content, currentCategory) : parseTxt(content, currentCategory);
      for (const item of parsedItems) {
        const ipvType = item.url.includes('[') || item.url.includes('ipv6') ? 'ipv6' : 'ipv4';
        const channelId = resolveStableChannelId({ ...item, origin: 'manual' });
        const isMigu = isMiguSource(item);
        insertStmt.run(
          item.name,
          item.url,
          item.category,
          channelId,
          item.tvg_logo || '',
          item.request_headers || '',
          item.catchup || '',
          ipvType,
          isMigu ? 'active' : 'unknown',
          isMigu ? 50 : -1,
          isMigu ? 5.0 : 0.0,
          isMigu ? '1920x1080' : null,
          isMigu ? 'h264' : null,
          isMigu ? '中国移动' : null,
          isMigu ? '全国' : null
        );
        imported++;
      }

      db.exec('COMMIT');
      bumpPlaylistVersion();
      res.json({ message: `成功导入 ${imported} 个直播源` });
    } catch (dbErr) {
      db.exec('ROLLBACK');
      throw dbErr;
    }
  } catch (error) {
    res.status(500).json({ error: '批量导入失败: ' + error.message });
  }
});

// 6. Trigger validity test on sources
router.post('/test', authenticateToken, (req, res) => {
  if (testStatus.running) {
    return res.status(409).json({ error: '检测任务已经在后台运行中，请等待其完成' });
  }

  const { ids, onlyUntested } = req.body;

  try {
    let sourcesToTest = [];
    if (ids && Array.isArray(ids) && ids.length > 0) {
      const placeholders = ids.map(() => '?').join(',');
      sourcesToTest = query(`SELECT * FROM sources WHERE id IN (${placeholders})`, ...ids);
    } else if (onlyUntested) {
      sourcesToTest = query("SELECT * FROM sources WHERE last_tested_at IS NULL");
    } else {
      sourcesToTest = query('SELECT * FROM sources');
    }

    if (sourcesToTest.length === 0) {
      return res.status(400).json({ error: '没有可测试的直播源' });
    }

    // Call async speed tester in background
    runTestOnSources(sourcesToTest).catch(err => {
      console.error('Background test error:', err);
    });

    res.json({ message: '已在后台启动检测任务，共检测 ' + sourcesToTest.length + ' 个源' });
  } catch (error) {
    res.status(500).json({ error: '启动检测失败: ' + error.message });
  }
});

// 7. Get active test task status
router.get('/test/status', authenticateToken, (req, res) => {
  res.json(testStatus);
});

// 8. Stop active test run
router.post('/test/stop', authenticateToken, (req, res) => {
  if (!testStatus.running) {
    return res.status(400).json({ error: '当前没有正在运行的检测任务' });
  }
  testStatus.running = false;
  res.json({ message: '已向检测任务发送停止指令，正在终止中' });
});

// 8. Defrost frozen sources
router.post('/defrost', authenticateToken, (req, res) => {
  try {
    const ids = req.body?.ids;
    if (Array.isArray(ids) && ids.length > 0) {
      const placeholders = ids.map(() => '?').join(',');
      run(`UPDATE sources SET fail_count = 0, frozen_until = NULL WHERE id IN (${placeholders})`, ...ids);
      bumpPlaylistVersion();
      res.json({ message: `已解冻选中的 ${ids.length} 个直播源` });
      return;
    }
    run("UPDATE sources SET fail_count = 0, frozen_until = NULL");
    bumpPlaylistVersion();
    res.json({ message: '已成功重置所有冷冻失效源，下次检测时将重新发起测试' });
  } catch (error) {
    res.status(500).json({ error: '解冻失败: ' + error.message });
  }
});

// 8b. Bulk update category for selected sources
router.post('/bulk-category', authenticateToken, (req, res) => {
  const { ids, category } = req.body || {};
  const nextCategory = String(Array.isArray(category) ? category[0] : (category || '')).trim();
  if (!Array.isArray(ids) || ids.length === 0 || !nextCategory) {
    return res.status(400).json({ error: '请选择直播源并填写目标分组' });
  }
  try {
    const placeholders = ids.map(() => '?').join(',');
    const result = run(`UPDATE sources SET category = ? WHERE id IN (${placeholders})`, nextCategory, ...ids);
    bumpPlaylistVersion();
    res.json({ message: `已将 ${result.changes} 个直播源移至分组「${nextCategory}」` });
  } catch (error) {
    res.status(500).json({ error: '批量修改分组失败: ' + error.message });
  }
});

// 8c. Cleanup inactive/frozen sources with dryRun preview
router.post('/cleanup-inactive', authenticateToken, (req, res) => {
  const dryRun = Boolean(req.body?.dryRun);
  const onlyFrozen = Boolean(req.body?.onlyFrozen);
  const whereSql = onlyFrozen
    ? "status = 'inactive' AND frozen_until IS NOT NULL AND datetime(frozen_until) > datetime('now')"
    : "status = 'inactive'";
  try {
    const countRow = queryOne(`SELECT COUNT(*) AS count FROM sources WHERE ${whereSql}`);
    const count = countRow?.count || 0;
    if (dryRun) {
      res.json({ dryRun: true, count });
      return;
    }
    const result = run(`DELETE FROM sources WHERE ${whereSql}`);
    bumpPlaylistVersion();
    res.json({ dryRun: false, deleted: result.changes, message: `已清理 ${result.changes} 条${onlyFrozen ? '冷冻失效' : '失效'}直播源` });
  } catch (error) {
    res.status(500).json({ error: '清理失效源失败: ' + error.message });
  }
});

// 9. One-click de-duplicate URLs in sources
router.post('/deduplicate', authenticateToken, (req, res) => {
  try {
    const result = deduplicateSourcesByUrl();
    bumpPlaylistVersion();
    res.json({
      message: `成功完成去重！共清理了 ${result.deleted} 个重复的直播流地址。`,
      ...result
    });
  } catch (error) {
    res.status(500).json({ error: '去重操作失败: ' + error.message });
  }
});

export default router;
