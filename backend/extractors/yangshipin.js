import { randomBytes, randomUUID } from 'node:crypto';
import { queryOne } from '../db.js';

const PLATFORM = 4330403;
const APP_VERSION = 'V8.22.1035.3031';
const CKEY_TEA_KEY = Buffer.from('59b2f7cf725ef43c34fdd7c123411ed3', 'hex');
const GUARD_TEA_KEY = Buffer.from('110DBEC10C23E7D2E56A1CAD6914EF1B', 'hex');
const CKEY_XOR = Buffer.from([0x84, 0x2e, 0xed, 0x08, 0xf0, 0x66, 0xe6, 0xea, 0x48, 0xb4, 0xca, 0xa9, 0x91, 0xed, 0x6f, 0xf3]);
const GUARD_XOR = Buffer.from([0xb3, 0xc9, 0x53, 0xa0, 0x69, 0x13, 0xad, 0x4d]);

function u32(value) { return value >>> 0; }

function teaEncryptBlock(block, key) {
  let y = block.readUInt32BE(0);
  let z = block.readUInt32BE(4);
  const k = [0, 4, 8, 12].map(offset => key.readUInt32BE(offset));
  let sum = 0;
  for (let i = 0; i < 16; i++) {
    sum = u32(sum + 0x9e3779b9);
    y = u32(y + u32(u32((z << 4) + k[0]) ^ u32(z + sum) ^ u32((z >>> 5) + k[1])));
    z = u32(z + u32(u32((y << 4) + k[2]) ^ u32(y + sum) ^ u32((y >>> 5) + k[3])));
  }
  const out = Buffer.allocUnsafe(8);
  out.writeUInt32BE(y, 0);
  out.writeUInt32BE(z, 4);
  return out;
}

function checksum(buffer) {
  let value = 0;
  for (const byte of buffer) value = (Math.imul(0x83, value) + byte) & 0x7fffffff;
  return value >>> 0;
}

function encryptTeaPacket(input, key, random = randomBytes) {
  const padLength = (8 - ((input.length + 10) % 8)) % 8;
  const plain = Buffer.concat([
    Buffer.from([(random(1)[0] & 0xf8) | padLength]),
    random(padLength),
    random(2),
    input,
    Buffer.alloc(7),
  ]);
  const output = [];
  let previousPlain = Buffer.alloc(8);
  let previousCipher = Buffer.alloc(8);
  for (let offset = 0; offset < plain.length; offset += 8) {
    const source = Buffer.from(plain.subarray(offset, offset + 8));
    const mixed = Buffer.allocUnsafe(8);
    for (let i = 0; i < 8; i++) mixed[i] = source[i] ^ previousCipher[i];
    const encrypted = teaEncryptBlock(mixed, key);
    const cipher = Buffer.allocUnsafe(8);
    for (let i = 0; i < 8; i++) cipher[i] = encrypted[i] ^ previousPlain[i];
    output.push(cipher);
    previousPlain = mixed;
    previousCipher = cipher;
  }
  return Buffer.concat(output);
}

function lengthPrefixed(value) {
  const data = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
  const size = Buffer.allocUnsafe(2);
  size.writeUInt16BE(data.length);
  return Buffer.concat([size, data]);
}

function uint32(value) {
  const out = Buffer.allocUnsafe(4);
  out.writeUInt32BE(value >>> 0);
  return out;
}

function guardTail(value) {
  const text = String(value);
  return text.length >= 5 ? text.slice(-5) : '';
}

function createGuard(timestamp, guid, random) {
  const body = Buffer.concat([
    uint32(timestamp),
    lengthPrefixed(guardTail(guid)),
    lengthPrefixed(guardTail('null')),
    lengthPrefixed(guardTail('null')),
    lengthPrefixed('-1'),
  ]);
  const plain = Buffer.concat([lengthPrefixed(body)]);
  const encrypted = Buffer.concat([encryptTeaPacket(plain, GUARD_TEA_KEY, random), uint32(checksum(plain))]);
  for (let i = 0; i < encrypted.length; i++) encrypted[i] ^= GUARD_XOR[i & 7];
  return encrypted.toString('hex').toUpperCase();
}

function buildPacket({ channelId, timestamp, guid, guard, uid }) {
  const body = Buffer.concat([
    Buffer.from('0000004200000004000004d2', 'hex'),
    uint32(PLATFORM),
    uint32(0),
    uint32(timestamp),
    lengthPrefixed('dcgh'),
    lengthPrefixed('_zj1A5Gh6QYcxWjIUGos2w=='),
    lengthPrefixed(APP_VERSION),
    lengthPrefixed(channelId),
    lengthPrefixed(guid),
    uint32(1),
    uint32(1),
    lengthPrefixed(uid),
    lengthPrefixed('nil'),
    lengthPrefixed('57eab0c4-2c58-44c6-8ae9-dd2757525dc5'),
    lengthPrefixed('nil'),
    lengthPrefixed('v0.1.000'),
    lengthPrefixed('com.cctv.yangshipin.app.iphone'),
    lengthPrefixed(String(PLATFORM)),
    lengthPrefixed('ex_json_bus'),
    lengthPrefixed('ex_json_vs'),
    lengthPrefixed(guard),
  ]);
  const packet = Buffer.allocUnsafe(body.length + 2);
  packet.writeUInt16BE(body.length, 0);
  body.copy(packet, 2);
  packet.writeUInt32BE(checksum(packet), 18);
  return packet;
}

function customBase64(buffer) {
  return buffer.toString('base64').replace(/\+/g, '_').replace(/\//g, '-').replace(/=+$/g, '');
}

export function createCKey(channelId, options = {}) {
  const timestamp = Math.floor(Number(options.now ?? Date.now()) / 1000);
  const guid = options.guid || randomBytes(16).toString('hex');
  const random = options.randomBytes || randomBytes;
  const guard = createGuard(timestamp, guid, random);
  const uid = options.uid || randomBytes(4).toString('hex').toUpperCase();
  const packet = buildPacket({ channelId: String(channelId), timestamp, guid, guard, uid });
  const encrypted = Buffer.concat([encryptTeaPacket(packet, CKEY_TEA_KEY, random), uint32(checksum(packet))]);
  for (let i = 0; i < encrypted.length; i++) encrypted[i] ^= CKEY_XOR[i & 15];
  return {
    cKey: '--01' + customBase64(encrypted),
    guid,
    timestamp,
    flowId: randomUUID().toUpperCase() + '_' + PLATFORM,
  };
}

export const YANGSHIPIN_CHANNELS = [
  // 央视系列
  { id: 'cctv1', name: 'CCTV-1', category: '央视', channelId: '2024078201', livePid: '600001859', defn: 'fhd' },
  { id: 'cctv2', name: 'CCTV-2', category: '央视', channelId: '2024075401', livePid: '600001800', defn: 'fhd' },
  { id: 'cctv3', name: 'CCTV-3', category: '央视', channelId: '2024068501', livePid: '600001801', defn: 'fhd' },
  { id: 'cctv4', name: 'CCTV-4', category: '央视', channelId: '2029797101', livePid: '600001814', defn: 'fhd' },
  { id: 'cctv5', name: 'CCTV-5', category: '央视', channelId: '2024078401', livePid: '600001818', defn: 'fhd' },
  { id: 'cctv5p', name: 'CCTV-5+', category: '央视', channelId: '2024078001', livePid: '600001817', defn: 'fhd' },
  { id: 'cctv6', name: 'CCTV-6', category: '央视', channelId: '2013693901', livePid: '600108442', defn: 'fhd' },
  { id: 'cctv7', name: 'CCTV-7', category: '央视', channelId: '2024072001', livePid: '600004092', defn: 'fhd' },
  { id: 'cctv8', name: 'CCTV-8', category: '央视', channelId: '2029793001', livePid: '600001803', defn: 'fhd' },
  { id: 'cctv9', name: 'CCTV-9', category: '央视', channelId: '2024078601', livePid: '600004078', defn: 'fhd' },
  { id: 'cctv10', name: 'CCTV-10', category: '央视', channelId: '2024078701', livePid: '600001805', defn: 'fhd' },
  { id: 'cctv11', name: 'CCTV-11', category: '央视', channelId: '2027248701', livePid: '600001806', defn: 'fhd' },
  { id: 'cctv12', name: 'CCTV-12', category: '央视', channelId: '2027248801', livePid: '600001807', defn: 'fhd' },
  { id: 'cctv13', name: 'CCTV-13', category: '央视', channelId: '2029797201', livePid: '600001811', defn: 'fhd' },
  { id: 'cctv14', name: 'CCTV-14', category: '央视', channelId: '2027248901', livePid: '600001809', defn: 'fhd' },
  { id: 'cctv15', name: 'CCTV-15', category: '央视', channelId: '2027249001', livePid: '600001815', defn: 'fhd' },
  { id: 'cctv16', name: 'CCTV-16', category: '央视', channelId: '2027249101', livePid: '600098637', defn: 'fhd' },
  { id: 'cctv164k', name: 'CCTV-16 4K', category: '4K', channelId: '2027249301', livePid: '600099502', defn: 'fhd' },
  { id: 'cctv17', name: 'CCTV-17', category: '央视', channelId: '2027249401', livePid: '600001810', defn: 'fhd' },
  { id: 'cctv4k', name: 'CCTV-4K', category: '4K', channelId: '2029810301', livePid: '600002264', defn: 'fhd' },
  { id: 'cctv8k', name: 'CCTV-8K', category: '4K', channelId: '2026774101', livePid: '600156816', defn: 'fhd' },
  { id: 'cgtn', name: 'CGTN', category: '央视', channelId: '2024181701', livePid: '600014550', defn: 'fhd' },
  { id: 'cgtnfy', name: 'CGTN法语', category: '央视', channelId: '2024181801', livePid: '600084704', defn: 'fhd' },
  { id: 'cgtney', name: 'CGTN俄语', category: '央视', channelId: '2024181901', livePid: '600084758', defn: 'fhd' },
  { id: 'cgtnalby', name: 'CGTN阿拉伯语', category: '央视', channelId: '2024182001', livePid: '600084782', defn: 'fhd' },
  { id: 'cgtnxby', name: 'CGTN西班牙语', category: '央视', channelId: '2024182101', livePid: '600084744', defn: 'fhd' },
  { id: 'cgtnwyjl', name: 'CGTN纪录', category: '央视', channelId: '2024182301', livePid: '600084781', defn: 'fhd' },
  { id: 'cctvfyjc', name: 'CCTV风云剧场', category: '央视', channelId: '2025637103', livePid: '600099658', defn: 'shd' },
  { id: 'cctvdyjc', name: 'CCTV第一剧场', category: '央视', channelId: '2026874203', livePid: '600099655', defn: 'shd' },
  { id: 'cctvhjjc', name: 'CCTV怀旧剧场', category: '央视', channelId: '2026874303', livePid: '600099620', defn: 'shd' },

  // 卫视系列
  { id: 'bjws', name: '北京卫视', category: '卫视', channelId: '2024052703', livePid: '600002309', defn: 'fhd' },
  { id: 'jsws', name: '江苏卫视', category: '卫视', channelId: '2024171103', livePid: '600002521', defn: 'fhd' },
  { id: 'dfws', name: '东方卫视', category: '卫视', channelId: '2024054503', livePid: '600002483', defn: 'fhd' },
  { id: 'zjws', name: '浙江卫视', category: '卫视', channelId: '2024054703', livePid: '600002520', defn: 'fhd' },
  { id: 'hnws', name: '湖南卫视', category: '卫视', channelId: '2024054803', livePid: '600002475', defn: 'fhd' },
  { id: 'hbws', name: '湖北卫视', category: '卫视', channelId: '2024171203', livePid: '600002508', defn: 'fhd' },
  { id: 'gdws', name: '广东卫视', category: '卫视', channelId: '2024060903', livePid: '600002485', defn: 'fhd' },
  { id: 'gxws', name: '广西卫视', category: '卫视', channelId: '2024060703', livePid: '600002509', defn: 'fhd' },
  { id: 'hljws', name: '黑龙江卫视', category: '卫视', channelId: '2029797003', livePid: '600002498', defn: 'fhd' },
  { id: 'hnws2', name: '海南卫视', category: '卫视', channelId: '2024055603', livePid: '600002506', defn: 'fhd' },
  { id: 'cqws', name: '重庆卫视', category: '卫视', channelId: '2024061103', livePid: '600002531', defn: 'fhd' },
  { id: 'szws', name: '深圳卫视', category: '卫视', channelId: '2024061303', livePid: '600002481', defn: 'fhd' },
  { id: 'scws', name: '四川卫视', category: '卫视', channelId: '2024061403', livePid: '600002516', defn: 'fhd' },
  { id: 'henanws', name: '河南卫视', category: '卫视', channelId: '2029797303', livePid: '600002525', defn: 'fhd' },
  { id: 'fjdnhz', name: '东南卫视', category: '卫视', channelId: '2024061503', livePid: '600002484', defn: 'fhd' },
  { id: 'gzhws', name: '贵州卫视', category: '卫视', channelId: '2024061603', livePid: '600002490', defn: 'fhd' },
  { id: 'jxws', name: '江西卫视', category: '卫视', channelId: '2024061703', livePid: '600002503', defn: 'fhd' },
  { id: 'lnws', name: '辽宁卫视', category: '卫视', channelId: '2024171303', livePid: '600002505', defn: 'fhd' },
  { id: 'ahws', name: '安徽卫视', category: '卫视', channelId: '2024171403', livePid: '600002532', defn: 'fhd' },
  { id: 'hbws2', name: '河北卫视', category: '卫视', channelId: '2024171503', livePid: '600002493', defn: 'fhd' },
  { id: 'sdws', name: '山东卫视', category: '卫视', channelId: '2029787903', livePid: '600002513', defn: 'fhd' },
  { id: 'tjws', name: '天津卫视', category: '卫视', channelId: '2019927003', livePid: '600152137', defn: 'fhd' },
  { id: 'jlws', name: '吉林卫视', category: '卫视', channelId: '2025561503', livePid: '600190405', defn: 'fhd' },
  { id: 'shanxiws', name: '陕西卫视', category: '卫视', channelId: '2029795103', livePid: '600190400', defn: 'fhd' },
  { id: 'nxws', name: '宁夏卫视', category: '卫视', channelId: '2025608503', livePid: '600190737', defn: 'fhd' },
  { id: 'nmgws', name: '内蒙古卫视', category: '卫视', channelId: '2025561203', livePid: '600190401', defn: 'fhd' },
  { id: 'ynws', name: '云南卫视', category: '卫视', channelId: '2025561303', livePid: '600190402', defn: 'fhd' },
  { id: 'shanxiws2', name: '山西卫视', category: '卫视', channelId: '2025560803', livePid: '600190407', defn: 'fhd' },
  { id: 'qhws', name: '青海卫视', category: '卫视', channelId: '2025559103', livePid: '600190406', defn: 'fhd' },
  { id: 'xzws', name: '西藏卫视', category: '卫视', channelId: '2025558003', livePid: '600190403', defn: 'fhd' },
  { id: 'cetv1', name: 'CETV-1', category: '卫视', channelId: '2022823801', livePid: '600171827', defn: 'fhd' },
  { id: 'gxpd', name: '国学频道', category: '卫视', channelId: '2029360403', livePid: '600213139', defn: 'fhd' },
  { id: 'xjws', name: '新疆卫视', category: '卫视', channelId: '2019927403', livePid: '600152138', defn: 'fhd' },
];

export async function requestYangshipinUrl(ch, customCookie = null) {
  let cookie = customCookie;
  if (cookie === null) {
    try {
      const row = queryOne("SELECT value FROM settings WHERE key = 'yspCookie'");
      cookie = row?.value || '';
    } catch {
      cookie = '';
    }
  }

  // Parse guid and vusession from cookie if provided
  let cookieGuid = null;
  let vusession = null;
  if (cookie) {
    const guidMatch = cookie.match(/(?:^|;\s*)guid=([^;]+)/);
    if (guidMatch) cookieGuid = guidMatch[1].trim();
    const vusessionMatch = cookie.match(/(?:^|;\s*)vusession=([^;]+)/);
    if (vusessionMatch) vusession = vusessionMatch[1].trim();
  }

  const ticket = createCKey(ch.channelId, { guid: cookieGuid });
  const query = new URLSearchParams({
    atime: '120',
    livepid: ch.livePid,
    cnlid: ch.channelId,
    appVer: APP_VERSION,
    app_version: '300090',
    caplv: '1',
    cmd: '2',
    defn: ch.defn || 'fhd',
    device: 'iPhone',
    encryptVer: '4.2',
    getpreviewinfo: '0',
    guid: ticket.guid,
    cKey: ticket.cKey,
    flowid: ticket.flowId,
    platform: String(PLATFORM),
    otype: 'json',
    sdtfrom: '1002',
    sphttps: '1',
    tm: String(ticket.timestamp)
  });

  if (vusession) {
    query.set('vusession', vusession);
  }

  const headers = {
    'User-Agent': 'qqlive',
    'Referer': 'https://live.cctv.cn/'
  };
  if (cookie) {
    headers['Cookie'] = cookie;
  }

  const res = await fetch(`https://bkliveinfo.ysp.cctv.cn/?${query.toString()}`, {
    signal: AbortSignal.timeout(8000),
    headers
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const data = await res.json();
  if (data?.playurl) {
    return data.playurl;
  }
  throw new Error(data?.errinfo || `返回代码 ${data?.iretcode}`);
}

/**
 * 校验央视频 Cookie 凭据有效性
 */
export async function verifyYangshipinCookie(cookie) {
  if (!cookie || typeof cookie !== 'string' || !cookie.trim()) {
    throw new Error('Cookie 不能为空');
  }
  const cleanCookie = cookie.trim();
  const hasVusession = cleanCookie.includes('vusession=');
  const hasGuid = cleanCookie.includes('guid=');

  // Test on CCTV-1 (2024078201)
  const testChannel = YANGSHIPIN_CHANNELS[0];
  const playUrl = await requestYangshipinUrl(testChannel, cleanCookie);

  return {
    success: true,
    hasVusession,
    hasGuid,
    playUrl: playUrl.slice(0, 80) + '...',
    message: hasVusession
      ? '校验成功！已识别到有效用户会话 (vusession)，央视频官方鉴权取流正常'
      : '校验成功！央视频官方鉴权取流正常（注：未检测到 vusession 字段，将按普通访客态处理）'
  };
}

// 官方台标（同步自 akiralereal/iptv，来自央视频官网 PG00000004）
const YSP_LOGO_BASE = 'https://resources.yangshipin.cn/assets/oms/image/';
const YSP_LOGOS = Object.freeze({
  '600001859': '202306/d57905b93540bd15f0c48230dbbbff7ee0d645ff539e38866e2d15c8b9f7dfcd',
  '600001800': '202306/20115388de0207131af17eac86c33049b95d69eaff064e55653a1b941810a006',
  '600001801': '202306/7b7a65c712450da3deb6ca66fbacf4f9aee00d3f20bd80eafb5ada01ec63eb3a',
  '600001814': '202306/f357e58fdbcc076a3d65e1f958c942b2e14f14342c60736ceed98b092d35356a',
  '600001818': '202306/0a6a7138952675983a3d854df7688557b286d59aa06166edae51506f9204d655',
  '600001817': '202306/649ad76a90bfef55b05db9fe52e006487280f619089099d5dc971e387fc6eff0',
  '600108442': '202306/741515efda91f03f455df8a7da4ee11fa9329139c276435cf0a9e2af398d5bf2',
  '600004092': '202306/b29af94e295ebdf646cefb68122c429b9cd921f498ca20d2d8070252536f9ff9',
  '600001803': '202306/ad51de94426a0ba039e6dd6a8534ea98ecc813a6176bde87b4f18cc34d6d7590',
  '600004078': '202306/2ed1b4deeca179d5db806bb941790f82eb92a1b7299c1c38fe027f95a5caee5e',
  '600001805': '202306/aa6157ec65188cd41826e5a2f088c3d6d153205f5f6428258d12c59999e221aa',
  '600001806': '202306/ed12ed7c7a1034dae4350011fe039284c5d5a836506b28c9e32e3c75299625c0',
  '600001807': '202306/484083cffaa40df7e659565e8cb4d1cc740158a185512114167aa21fa0c59240',
  '600001811': '202306/266da7b43c03e2312186b4a999e0f060e8f15b10d2cc2c9aa32171819254cf1a',
  '600001809': '202306/af6b603896938dc346fbb16abfc63c12cba54b0ec9d18770a15d347d115f12d5',
  '600001815': '202306/2ceee92188ef684efe0d8b90839c4f3ad450d179dc64d59beff417059453af47',
  '600098637': '202306/53793fa7bacd3a93ff6dc5d2758418985e1f952a316c335d663b572d8bdcd74d',
  '600099502': '202306/53793fa7bacd3a93ff6dc5d2758418985e1f952a316c335d663b572d8bdcd74d',
  '600001810': '202306/ddef563072f8bad2bea5b9e52674cb7b4ed50efb20c26e61994dfbdf05c1e3c0',
  '600002264': '202306/3e9d06fd7244d950df5838750f1c6ac3456e172b51caca2c16d2282125b111e8',
  '600156816': '202503/df543dd2e337be8bf6aa06342d8d790992f7ae47b89403606253436e40409031',
  '600014550': '202306/a72dff758ca1c17cd0ecc8cedc11b893d208f409d5e6302faa0e9d298848abc3',
  '600084704': '202306/a8d0046a47433d952bf6ed17062deb8bd2184ba9aec0f7781df6bf9487a3ffcf',
  '600084758': '202306/bf0a820893cbaf20dd0333e27042e1ef9c8806e5b602b6a8c95af399db0bc77a',
  '600084782': '202306/2e44e2aa3e7a1cedf07fd0ae59fe69e86a60a2632660a006e3e9e7397b2d107e',
  '600084744': '202309/7c337e3dbe64402ec7e4678a619a4a6d95144e42f35161181ff78e143b7cf67a',
  '600084781': '202309/74d3ac436a7e374879578de1d87a941fbf566d39d5632b027c5097891ed32bd5',
  '600099658': '202306/4d549e53e6d0f632d5a633d1945280797b153e588f919221a07faa869812cc89',
  '600099655': '202306/a556bd7d93ce65e18f243a8892b5604f4faa994a4897315914216a710a706208',
  '600099620': '202306/5661bd04fecdb6e899f801147a22ab5d3a475bf2b62e30aec2c0023190ebc9b1',
  '600002309': '202306/f4f23633c578beea49a3841d88d3490100f029ee349059fa532869db889872c5',
  '600002521': '202306/380ad685c0c1d5b2c902246b8d2df6d3f9b45e2837abcfe493075bbded597a31',
  '600002483': '202306/9bd372ca292a82ce3aa08772b07efc4af1f85c21d1f268ea33440c49e9a0a488',
  '600002520': '202306/a66c836bd98ba3e41a2e9a570d4b9c50dedc6839e9de333e2e78212ad505f37e',
  '600002475': '202306/4120e89d3079d08aa17d382f69a2308ec70839b278367763c34a34666c75cb88',
  '600002508': '202306/7a6be5a2bb1dc53a945c016ff1f525dc4a84c51db371c15c89aa55404b0ba784',
  '600002485': '202306/28886880a4dc0f06fb7e0a528a1def0591d61a65870e29176ede0cc92033bbfd',
  '600002509': '202306/54b7e97cb816bb223fe05f3fc44da2c7820eb66e8550c19d23100f2c414ecc38',
  '600002498': '202306/d8273ae9be698ce2db21f5b886ecac95a73429593f93713c60ed8c12c38bf0d3',
  '600002506': '202306/6e060391fde0469801fc3d84dbf204b4f8d650d251f17d7595a6964c0bb99e81',
  '600002531': '202306/657651f411de2673d1770d9a78b44c1265704f7468cc41d4be7f51d630768494',
  '600002481': '202306/d59fec04c902e3581c617136d02d4b9b8c4cbe64272781ddd3525e80c823edb7',
  '600002516': '202306/3276a414ae0eaa0f116f2045cd913367967d0c7c1e978e8621ac3879436c6ed7',
  '600002525': '202306/74925962148a6d31c85808b6cd4e444c2a54bab393d2c5fc85e960b50e22fa86',
  '600002484': '202306/3208fe6564a293c21b711333fb3edb05bb5b406cff840573c9a8d839680a1579',
  '600002490': '202306/4eb45f4781d33d872af027dc01c941559aab55667dd99cc5c22bef7037807b13',
  '600002503': '202306/3c760d0d00463855890e8a1864ea4a6b6dd66b90c29b4ac714a4b17c16519871',
  '600002505': '202306/ac4ed6058a87c101ae7147ebc38905d0cae047fb73fd277ee5049b84f52bda36',
  '600002532': '202306/f35fa04b51b1ee4984b03578b65403570868ebca03c6c01e11b097f999a58d9b',
  '600002493': '202306/d545becdc81c60197b08c7f47380705e4665ed3fe55efc8b855e486f6e655378',
  '600002513': '202306/22d403f07a7cf5410b3ad3ddb65a11aa229a32475fac213f5344c9f0ec330ca1',
  '600152137': '202411/2642bf96eaf49fdc6b08db2cf6a3d8a7c30824bbcc199985e70e8b8846c5d14d',
  '600190405': '202411/cfe6b0f01c7e381471b774f5a9f615e1bb70b946ad658da9ed6fcae28d752881',
  '600190400': '202411/b63ce6fd91a92076273ea2d4679bfbe367ece51a114b54b79a66bc8de5831fa0',
  '600190737': '202411/8392c1ee75dca2a13f6dc0efa37519be4284764fecd65415a1a9f55b11534c5b',
  '600190401': '202411/fe60396ae9ead3125d763146d8bc1e9b51ed8e19e8dc61600e28cc0b2f2d28c7',
  '600190402': '202411/907600c544719ffdaa6b6fa177d91b530dc9ce38e3dfd43a14ea7c805a7df97d',
  '600190407': '202411/d9fe4441f6adcfe9fd7ee2e45bf46d2a355b0fa48ff10dbba12978d2f8cf9780',
  '600190406': '202411/182e779878c85642049514a6e033f6be41aa8bf5f489fadc6f63dfc50863c36d',
  '600190403': '202411/37f9668cded5cc19848cfe7dcaf717de4acc47667dde656ba2646aba372eebbe',
  '600171827': '202412/2b9301a4795c7f23b7ec7ed651d8c7df002ce8c608168970485999b03d29f783',
  '600152138': '202412/005fd504f809ab28ec8cdd5d34d3886f0611ddefa20ebcc0f3f7dc176ad528c7',
});

function getYspLogo(livePid, name) {
  return YSP_LOGOS[livePid]
    ? `${YSP_LOGO_BASE}${YSP_LOGOS[livePid]}.png`
    : `https://gcore.jsdelivr.net/gh/taksssss/tv@main/icon/${name}.png`;
}

/**
 * 提取央视频所有有效公开直播频道
 */
export async function extractYangshipin(customCookie = null) {
  let cookie = customCookie;
  if (cookie === null) {
    try {
      const row = queryOne("SELECT value FROM settings WHERE key = 'yspCookie'");
      cookie = row?.value || '';
    } catch {
      cookie = '';
    }
  }

  const results = [];
  const CONCURRENCY = 4;

  for (let i = 0; i < YANGSHIPIN_CHANNELS.length; i += CONCURRENCY) {
    const chunk = YANGSHIPIN_CHANNELS.slice(i, i + CONCURRENCY);
    const chunkResults = await Promise.allSettled(
      chunk.map(async ch => {
        try {
          const playUrl = await requestYangshipinUrl(ch, cookie);
          return {
            name: ch.name,
            url: playUrl,
            category: ch.category,
            channel_id: `ysp-${ch.id}`,
            tvg_logo: getYspLogo(ch.livePid, ch.name),
            origin: 'extractor',
            request_headers: JSON.stringify({
              'User-Agent': 'qqlive',
              'Referer': 'https://live.cctv.cn/'
            }),
            status: 'active'
          };
        } catch {
          return null;
        }
      })
    );

    for (const r of chunkResults) {
      if (r.status === 'fulfilled' && r.value) {
        results.push(r.value);
      }
    }
  }

  return results;
}

export default {
  extractYangshipin,
  requestYangshipinUrl,
  verifyYangshipinCookie,
  createCKey,
  YANGSHIPIN_CHANNELS
};
