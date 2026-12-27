import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { run, queryOne } from './db.js';
import { buildStreamHeaders } from './playlist.js';
import { requestYangshipinUrl, YANGSHIPIN_CHANNELS } from './extractors/yangshipin.js';
import { assertSafeProxyUrl, fetchWithTimeout } from './utils/http.js';

// Server-side LRU caches so clients can never pass arbitrary URLs (SSRF fix)
// and full eviction never drops active viewers simultaneously.
const segmentCache = new Map(); // segKey -> { url, headers, expires }
const variantCache = new Map(); // varKey -> { url, headers, expires }
const MAX_SEGMENT_ITEMS = 5000;
const MAX_VARIANT_ITEMS = 1000;
const SEGMENT_TTL_MS = 90_000;
const VARIANT_TTL_MS = 5 * 60_000;

function lruSet(map, key, value, maxSize) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  const now = Date.now();
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
  // Opportunistically trim a few expired head entries
  let checked = 0;
  for (const [k, v] of map) {
    if (now > v.expires) {
      map.delete(k);
    } else if (++checked >= 16) {
      break;
    }
  }
}

function lruGet(map, key, ttlMs) {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expires) {
    map.delete(key);
    return null;
  }
  // Refresh LRU recency & TTL while actively streamed
  entry.expires = Date.now() + ttlMs;
  map.delete(key);
  map.set(key, entry);
  return entry;
}

function generateKey(prefix, url) {
  const hash = crypto.createHash('md5').update(url).digest('hex').slice(0, 12);
  return `${prefix}_${hash}`;
}

/**
 * Handle M3U8 Playlist Request in Full Proxy Mode.
 * Rewrites child variant playlists, EXT-X-MEDIA/KEY/MAP URIs, and segments
 * to same-origin server-issued keys (no client-supplied URLs => zero SSRF).
 */
export async function handleHlsProxyIndex(req, res) {
  const { sourceId } = req.params;
  const source = queryOne('SELECT * FROM sources WHERE id = ?', sourceId);
  if (!source) {
    return res.status(404).json({ error: '直播源不存在' });
  }

  const varKey = typeof req.query.v === 'string' ? req.query.v : '';
  let requestedUrl = source.url;
  let headers = buildStreamHeaders({}, source);

  if (varKey) {
    const variantEntry = lruGet(variantCache, varKey, VARIANT_TTL_MS);
    if (!variantEntry) {
      return res.status(404).send('Variant playlist expired or not found');
    }
    requestedUrl = variantEntry.url;
    headers = variantEntry.headers || headers;
  }

  try {
    requestedUrl = assertSafeProxyUrl(requestedUrl);
  } catch (err) {
    return res.status(403).send(`拒绝代理不安全地址: ${err.message}`);
  }

  try {
    let upstreamRes = await fetchWithTimeout(requestedUrl, {
      headers: { ...headers, 'Accept': '*/*' }
    }, 10_000);

    if (!upstreamRes.ok && (source.channel_id || '').startsWith('ysp-') && !varKey) {
      const yspId = source.channel_id.replace(/^ysp-/, '');
      const ch = YANGSHIPIN_CHANNELS.find(c => c.id === yspId);
      if (ch) {
        try {
          const freshUrl = await requestYangshipinUrl(ch);
          if (freshUrl) {
            requestedUrl = assertSafeProxyUrl(freshUrl);
            run('UPDATE sources SET url = ? WHERE id = ?', freshUrl, source.id);
            upstreamRes = await fetchWithTimeout(requestedUrl, {
              headers: { ...headers, 'Accept': '*/*' }
            }, 10_000);
          }
        } catch (refreshErr) {
          console.warn('[HlsProxy] Refresh YSP error:', refreshErr.message);
        }
      }
    }

    if (!upstreamRes.ok) {
      await upstreamRes.body?.cancel?.().catch(() => {});
      return res.status(upstreamRes.status).send(`Upstream HTTP ${upstreamRes.status}`);
    }

    const playlistText = await upstreamRes.text();
    const finalUrl = upstreamRes.url || requestedUrl;
    let parentAuthKey = '';
    let parentHost = '';
    try {
      const parsedFinal = new URL(finalUrl);
      parentAuthKey = parsedFinal.searchParams.get('auth_key') || '';
      parentHost = parsedFinal.hostname.toLowerCase();
    } catch {}

    const resolveAssetUrl = rawRef => {
      const resolved = new URL(rawRef, finalUrl);
      if (parentAuthKey && resolved.hostname.toLowerCase() === parentHost && !resolved.searchParams.has('auth_key')) {
        resolved.searchParams.set('auth_key', parentAuthKey);
      }
      return assertSafeProxyUrl(resolved.toString());
    };

    const registerVariant = absUrl => {
      const key = generateKey('var', `${sourceId}:${absUrl}`);
      lruSet(variantCache, key, { url: absUrl, headers, expires: Date.now() + VARIANT_TTL_MS }, MAX_VARIANT_ITEMS);
      return `/stream/proxy/${sourceId}/index.m3u8?v=${key}`;
    };

    const registerSegment = absUrl => {
      const key = generateKey('seg', `${sourceId}:${absUrl}`);
      lruSet(segmentCache, key, { url: absUrl, headers, expires: Date.now() + SEGMENT_TTL_MS }, MAX_SEGMENT_ITEMS);
      return `/stream/proxy/${sourceId}/segment/${key}`;
    };

    const lines = playlistText.split(/\r?\n/);
    const rewrittenLines = [];
    let isVariantNext = false;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        rewrittenLines.push('');
        continue;
      }

      if (line.startsWith('#EXT-X-STREAM-INF')) {
        rewrittenLines.push(rawLine);
        isVariantNext = true;
        continue;
      }

      // Rewrite #EXT-X-MEDIA (e.g. Sichuan 4K separate audio), #EXT-X-KEY, #EXT-X-MAP URIs
      if (line.startsWith('#EXT-X-MEDIA') || line.startsWith('#EXT-X-KEY') || line.startsWith('#EXT-X-MAP')) {
        const isPlaylistTag = line.startsWith('#EXT-X-MEDIA');
        const updatedLine = rawLine.replace(/URI="([^"]+)"/gi, (_, uri) => {
          try {
            const absUrl = resolveAssetUrl(uri);
            if (isPlaylistTag || /\.m3u8(\?|$)/i.test(absUrl)) {
              return `URI="${registerVariant(absUrl)}"`;
            }
            return `URI="${registerSegment(absUrl)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
        rewrittenLines.push(updatedLine);
        continue;
      }

      if (line.startsWith('#')) {
        rewrittenLines.push(rawLine);
        continue;
      }

      if (isVariantNext) {
        isVariantNext = false;
        const absUrl = resolveAssetUrl(line);
        rewrittenLines.push(registerVariant(absUrl));
        continue;
      }

      const absUrl = resolveAssetUrl(line);
      rewrittenLines.push(registerSegment(absUrl));
    }

    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.send(rewrittenLines.join('\n'));
  } catch (err) {
    console.error(`[HlsProxy] Error fetching playlist for source ${sourceId}:`, err.message);
    if (!res.headersSent) {
      res.status(502).send('Error proxying HLS playlist');
    }
  }
}

/**
 * Handle Media Segment Request in Full Proxy Mode.
 */
export async function handleHlsProxySegment(req, res) {
  const { sourceId, segKey } = req.params;
  const segInfo = lruGet(segmentCache, segKey, SEGMENT_TTL_MS);

  if (!segInfo) {
    return res.status(404).send('Segment expired or not found');
  }

  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.once('close', onClose);

  try {
    const safeUrl = assertSafeProxyUrl(segInfo.url);
    const upstreamRes = await fetchWithTimeout(safeUrl, {
      headers: { ...segInfo.headers, 'Accept': '*/*' },
      signal: controller.signal
    }, 15_000);

    if (!upstreamRes.ok || !upstreamRes.body) {
      await upstreamRes.body?.cancel?.().catch(() => {});
      return res.status(upstreamRes.status).send(`Upstream HTTP ${upstreamRes.status}`);
    }

    const contentType = upstreamRes.headers.get('content-type') || 'video/mp2t';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.setHeader('Access-Control-Allow-Origin', '*');

    const stream = Readable.fromWeb(upstreamRes.body);
    stream.on('error', () => {
      if (!res.writableEnded) res.destroy();
    });
    stream.pipe(res);
  } catch (err) {
    if (!controller.signal.aborted) {
      console.warn(`[HlsProxy] Segment fetch failed (${sourceId}/${segKey}):`, err.message);
      if (!res.headersSent) {
        res.status(502).send('Failed to fetch segment from upstream');
      }
    }
  } finally {
    res.removeListener('close', onClose);
  }
}

export default {
  handleHlsProxyIndex,
  handleHlsProxySegment
};
