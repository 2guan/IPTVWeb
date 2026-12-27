import test from 'node:test';
import assert from 'node:assert/strict';

import { assertSafeProxyUrl, isPrivateOrReservedIp } from '../utils/http.js';
import { maskSecret, isMaskedValue } from '../config.js';
import { normalizeOptimizedName, normalizeOptimizedCategory } from '../optimizer.js';
import { extractMiguCredentials } from '../migu.js';
import { parseToken } from '../extractors/fengshows.js';
import { matchSourceWithRules } from '../optimizeRules.js';
import { redactSecrets } from '../utils/logger.js';

test('SSRF guard blocks loopback, private, metadata IPs and non-http protocols', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.5'), true);
  assert.equal(isPrivateOrReservedIp('172.16.5.4'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);

  assert.throws(() => assertSafeProxyUrl('http://127.0.0.1:4010/api/settings', { allowPrivate: false }));
  assert.throws(() => assertSafeProxyUrl('http://169.254.169.254/latest/meta-data/', { allowPrivate: false }));
  assert.throws(() => assertSafeProxyUrl('file:///etc/passwd', { allowPrivate: false }));
  assert.throws(() => assertSafeProxyUrl('http://user:pass@example.com/a.m3u8', { allowPrivate: false }));
  assert.equal(
    assertSafeProxyUrl('https://live.example.com/index.m3u8', { allowPrivate: false }),
    'https://live.example.com/index.m3u8'
  );
  assert.equal(
    assertSafeProxyUrl('http://192.168.1.10/live.m3u8', { allowPrivate: true }),
    'http://192.168.1.10/live.m3u8'
  );
});

test('maskSecret hides sensitive values and detects placeholders', () => {
  assert.equal(maskSecret(''), '');
  assert.equal(maskSecret('short'), '••••••••');
  const masked = maskSecret('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
  assert.equal(masked, 'eyJh••••VCJ9');
  assert.equal(isMaskedValue(masked), true);
  assert.equal(isMaskedValue('real-secret-token'), false);
});

test('normalizeOptimizedName unifies CCTV and CGTN variants without breaking events', () => {
  assert.equal(normalizeOptimizedName('CCTV1'), 'CCTV-1');
  assert.equal(normalizeOptimizedName('CCTV1综合'), 'CCTV-1');
  assert.equal(normalizeOptimizedName('CCTV-1 (1080p)'), 'CCTV-1');
  assert.equal(normalizeOptimizedName('CCTV5+体育赛事'), 'CCTV-5+');
  assert.equal(normalizeOptimizedName('CCTV4欧洲'), 'CCTV-4欧洲');
  assert.equal(normalizeOptimizedName('CCTV16 4K'), 'CCTV-16 4K');
  assert.equal(normalizeOptimizedName('CCTV4K超高清'), 'CCTV-4K');
  assert.equal(normalizeOptimizedName('CGTN西语'), 'CGTN西班牙语');
  assert.equal(normalizeOptimizedName('CGTN外语纪录'), 'CGTN纪录');
  assert.equal(normalizeOptimizedName('世界女排联赛 中国队VS乌克兰队 CCTV5 20:30'), '世界女排联赛 中国队VS乌克兰队 CCTV5 20:30');
});

test('normalizeOptimizedCategory collapses synonyms and hyphenated groups', () => {
  assert.equal(normalizeOptimizedCategory('4K频道'), '4K');
  assert.equal(normalizeOptimizedCategory('卫视-4K'), '4K');
  assert.equal(normalizeOptimizedCategory('央视频道'), '央视');
  assert.equal(normalizeOptimizedCategory('央视专版'), '央视');
  assert.equal(normalizeOptimizedCategory('体育-今天'), '体育');
  assert.equal(normalizeOptimizedCategory('其他'), '其它');
  assert.equal(normalizeOptimizedCategory('•咪咕「移动」'), '咪咕');
});

test('matchSourceWithRules respects priority ordering', () => {
  const compiled = {
    blockKeywords: [{ id: 1, pattern: '免费订阅' }],
    nameMaps: new Map([['customtv', { id: 2, targetName: '定制台', targetCategory: '电影' }]]),
    learnedMaps: new Map([['ai台', { id: 3, targetName: 'AI标准台', targetCategory: '国际' }]]),
    categoryMaps: new Map([['老分组', { id: 4, targetCategory: '其它' }]]),
    keywordCategories: [
      { id: 5, pattern: '4k', targetCategory: '4K', priority: 10 },
      { id: 6, pattern: '卫视', targetCategory: '卫视', priority: 30 }
    ]
  };

  assert.equal(matchSourceWithRules({ name: '免费订阅：请勿贩卖', category: '央视' }, compiled).action, 'delete');
  assert.equal(matchSourceWithRules({ name: 'CustomTV', category: '杂项' }, compiled).name, '定制台');
  assert.equal(matchSourceWithRules({ name: 'AI台', category: '杂项' }, compiled).category, '国际');
  assert.equal(matchSourceWithRules({ name: 'CCTV1综合', category: '杂项' }, compiled).name, 'CCTV-1');
  assert.equal(matchSourceWithRules({ name: '湖南卫视4K', category: '卫视' }, compiled).category, '4K');
  assert.equal(matchSourceWithRules({ name: '未知台', category: '老分组' }, compiled).category, '其它');
  assert.equal(matchSourceWithRules({ name: '全新未知频道', category: '神秘' }, compiled).action, 'unmatched');
});

test('extractMiguCredentials parses UserInfo pipe format and key-value cookies', () => {
  assert.deepEqual(extractMiguCredentials('123456789|abcdefg'), { userId: '123456789', token: 'abcdefg' });
  assert.deepEqual(extractMiguCredentials('foo=1; UserInfo=123456789%7Cabcdefg; bar=2'), { userId: '123456789', token: 'abcdefg' });
  assert.deepEqual(extractMiguCredentials('userId=987654; userToken=tok123'), { userId: '987654', token: 'tok123' });
});

test('Fengshows parseToken extracts JWT from raw value, cookie, and quoted JSON', () => {
  assert.equal(parseToken('abc.def.ghi'), 'abc.def.ghi');
  assert.equal(parseToken('Cookie: foo=1; App.user.token=abc.def.ghi; bar=2'), 'abc.def.ghi');
  assert.equal(parseToken('App.user.token=%22abc.def.ghi%22'), 'abc.def.ghi');
  assert.equal(parseToken(''), '');
});

test('redactSecrets strips Bearer tokens, JWTs, cookies, and API keys from logs', () => {
  const sample = 'Authorization: Bearer secret_token_123456 cookie=vusession=abcdef123456 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123';
  const redacted = redactSecrets(sample);
  assert.equal(redacted.includes('secret_token_123456'), false);
  assert.equal(redacted.includes('abcdef123456'), false);
  assert.equal(redacted.includes('signature123'), false);
  assert.equal(redacted.includes('••••'), true);
});
