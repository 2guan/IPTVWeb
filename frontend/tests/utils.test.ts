import test from 'node:test';
import assert from 'node:assert/strict';
import { getSourceLabel, buildPublishUrl, parseMiguShortcutInput } from '../src/utils/sourceMeta.ts';
import { formatBeijingTime, isFutureBeijingTime } from '../src/utils/time.ts';

test('getSourceLabel distinguishes subscription, migu, extractor, and manual sources', () => {
  assert.deepEqual(getSourceLabel({ subscription_name: 'MySub', origin: 'subscription' }), { text: 'MySub', color: 'purple' });
  assert.deepEqual(getSourceLabel({ subscription_name: '咪咕VIP', origin: 'migu' }), { text: '咪咕VIP', color: 'magenta' });
  assert.deepEqual(getSourceLabel({ origin: 'migu' }), { text: '咪咕', color: 'magenta' });
  assert.deepEqual(getSourceLabel({ origin: 'extractor' }), { text: '官方直采', color: 'cyan' });
  assert.deepEqual(getSourceLabel({}), { text: '手动导入', color: 'orange' });
});

test('buildPublishUrl properly encodes query params and strips inactive filters in HLS mode', () => {
  const normal = buildPublishUrl({
    origin: 'https://iptv.example.com',
    delivery: 'normal',
    format: 'm3u',
    ipv: 'ipv4',
    mode: 'optimized',
    token: 'abc&123',
    onlyActive: true,
    limitPerChannel: 8,
    categories: ['央视', '体育&赛事'],
    isps: ['电信']
  });
  const parsed = new URL(normal);
  assert.equal(parsed.pathname, '/ipv4/m3u');
  assert.equal(parsed.searchParams.get('token'), 'abc&123');
  assert.equal(parsed.searchParams.get('mode'), 'optimized');
  assert.equal(parsed.searchParams.get('only_active'), '1');
  assert.equal(parsed.searchParams.get('limit_per_channel'), '8');
  assert.equal(parsed.searchParams.get('categories'), '央视,体育&赛事');
  assert.equal(parsed.searchParams.get('isp'), '电信');

  const hls = buildPublishUrl({
    origin: 'https://iptv.example.com',
    delivery: 'hls',
    format: 'txt',
    ipv: 'all',
    mode: 'optimized',
    token: 'tok',
    onlyActive: false,
    categories: ['央视']
  });
  const hlsUrl = new URL(hls);
  assert.equal(hlsUrl.pathname, '/hls/txt');
  assert.equal(hlsUrl.searchParams.get('token'), 'tok');
  assert.equal(hlsUrl.searchParams.get('mode'), null);
  assert.equal(hlsUrl.searchParams.get('categories'), null);
});

test('parseMiguShortcutInput parses UserInfo pipe format, URL-encoded cookie, and key-value headers', () => {
  assert.deepEqual(parseMiguShortcutInput('UserInfo=12345%7Cabcdef; foo=bar'), { userId: '12345', token: 'abcdef' });
  assert.deepEqual(parseMiguShortcutInput('99988|tokXYZ'), { userId: '99988', token: 'tokXYZ' });
  assert.deepEqual(parseMiguShortcutInput('userId=u123; userToken=t456'), { userId: 'u123', token: 't456' });
  assert.equal(parseMiguShortcutInput('no credentials here'), null);
});

test('time helpers format Beijing timestamps and detect future times accurately', () => {
  assert.equal(formatBeijingTime('2026-12-27T00:05:06Z'), '12-27 08:05:06');
  assert.equal(formatBeijingTime(''), '');
  assert.equal(isFutureBeijingTime(Date.now() + 60_000), true);
  assert.equal(isFutureBeijingTime(Date.now() - 60_000), false);
});
