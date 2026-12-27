import { useState, useEffect, useMemo } from 'react';
import { Card, Form, Radio, Checkbox, Slider, Button, Typography, Space, Row, Col, message, Modal, Spin, Tag, Alert } from 'antd';
import { CopyOutlined, CloudDownloadOutlined, LinkOutlined, EyeOutlined } from '@ant-design/icons';
import api from '../utils/api';
import { copyText } from '../utils/clipboard';
import { buildPublishUrl } from '../utils/sourceMeta';

const { Title, Text, Paragraph } = Typography;

const PROVINCE_CATEGORY_ORDER = [
  '上海', '天津', '重庆', '河北', '山西', '辽宁', '吉林', '黑龙江',
  '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南', '湖北',
  '湖南', '广东', '海南', '四川', '贵州', '云南', '陕西', '甘肃',
  '青海', '内蒙古', '广西', '西藏', '宁夏', '新疆'
];

function normalizeCategoryLabel(category = '') {
  return String(category || '')
    .trim()
    .replace(/^[*＊•·\s_【[(（-]+|[*＊•·\s_】\])）-]+$/g, '')
    .replace(/(频道|电视台|电视|直播源|分组|源)$/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function categoryMatchesAny(text: string, words: string[]) {
  return words.some(word => text.includes(word.toLowerCase()));
}

function getExportCategorySortInfo(category = '') {
  const raw = String(category || '').trim();
  const normalized = normalizeCategoryLabel(raw);
  const text = `${normalized} ${raw.toLowerCase()}`;

  if (categoryMatchesAny(text, ['央视', '中央台', 'cctv', 'cntv'])) {
    return { groupRank: 0, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['卫视', '地方卫视', '各省卫视'])) {
    return { groupRank: 1, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['4k', '8k', '超高清', '超清', 'uhd', '2160p'])) {
    return { groupRank: 2, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['北京', 'bj', 'beijing'])) {
    return { groupRank: 3, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['港澳台', '港台', '香港', '澳门', '台湾', 'hk', 'hongkong', 'macau', 'taiwan', 'tw'])) {
    return { groupRank: 4, provinceRank: -1, normalized };
  }
  if (normalized === 'us' || categoryMatchesAny(text, ['美国', '美洲', 'usa', 'unitedstates', 'united states'])) {
    return { groupRank: 5, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['日本', 'jp', 'japan'])) {
    return { groupRank: 6, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['韩国', 'kr', 'korea'])) {
    return { groupRank: 7, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['国际', '海外', '境外', 'world', 'global', 'international', 'foreign'])) {
    return { groupRank: 8, provinceRank: -1, normalized };
  }

  const provinceRank = PROVINCE_CATEGORY_ORDER.findIndex(name => text.includes(name.toLowerCase()));
  if (provinceRank !== -1) {
    return { groupRank: 9, provinceRank, normalized };
  }

  if (categoryMatchesAny(text, ['景区', '风景', '旅游'])) {
    return { groupRank: 10, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['直播', 'live'])) {
    return { groupRank: 11, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['电影', '影院', '影视', 'movie', 'film'])) {
    return { groupRank: 12, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['广播', '电台', 'radio'])) {
    return { groupRank: 13, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['音乐', 'music', 'mv', 'mtv'])) {
    return { groupRank: 14, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['游戏', '电竞', 'game'])) {
    return { groupRank: 15, provinceRank: -1, normalized };
  }
  if (categoryMatchesAny(text, ['其它', '其他', '未分类', 'misc'])) {
    return { groupRank: 16, provinceRank: -1, normalized };
  }

  return { groupRank: 17, provinceRank: -1, normalized };
}

function compareExportCategories(a = '', b = '') {
  const aInfo = getExportCategorySortInfo(a);
  const bInfo = getExportCategorySortInfo(b);

  if (aInfo.groupRank !== bInfo.groupRank) {
    return aInfo.groupRank - bInfo.groupRank;
  }
  if (aInfo.provinceRank !== bInfo.provinceRank) {
    return aInfo.provinceRank - bInfo.provinceRank;
  }

  return String(a || '').localeCompare(String(b || ''), 'zh-Hans-CN');
}

export default function Publish() {
  const [originalCategories, setOriginalCategories] = useState<string[]>([]);
  const [optimizedCategories, setOptimizedCategories] = useState<string[]>([]);
  const [isps, setIsps] = useState<string[]>([]);
  const [token, setToken] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewContent, setPreviewContent] = useState('');
  const [previewStats, setPreviewStats] = useState<{ lines: number; channels: number; sizeKB: string } | null>(null);
  const [form] = Form.useForm();

  // Watch form fields reactively for deterministic URL generation
  const currentMode = Form.useWatch('mode', form) || 'original';
  const currentDelivery = Form.useWatch('delivery', form) || 'normal';
  const currentFormat = Form.useWatch('format', form) || 'm3u';
  const currentIpv = Form.useWatch('ipv', form) || 'all';
  const currentOnlyActive = Form.useWatch('only_active', form) ?? true;
  const currentLimit = Form.useWatch('limit_per_channel', form) ?? 5;
  const currentCategories = Form.useWatch('selectedCategories', form) || [];
  const currentIsps = Form.useWatch('selectedIsps', form) || [];
  const isHlsDelivery = currentDelivery === 'hls';

  const displayCategories = useMemo(() => {
    const categories = currentMode === 'optimized' ? optimizedCategories : originalCategories;
    return [...categories].sort(compareExportCategories);
  }, [currentMode, optimizedCategories, originalCategories]);

  // Load categories, ISPs, and non-admin-safe export metadata
  useEffect(() => {
    Promise.all([
      api.get('/api/sources?pageSize=1'),
      api.get('/api/optimizer?pageSize=1'),
      api.get('/api/settings/public')
    ]).then(([srcRes, optRes, setRes]) => {
      setOriginalCategories(srcRes.data.filters.categories || []);
      setOptimizedCategories(optRes.data.filters.categories || []);
      setIsps(srcRes.data.filters.isps || []);
      setToken(setRes.data.exportToken || '');

      form.setFieldsValue({
        mode: setRes.data.llmDefaultMode || 'original',
        delivery: 'normal',
        format: setRes.data.defaultExportFormat === 'txt' ? 'txt' : 'm3u',
        ipv: 'all',
        only_active: true,
        limit_per_channel: 5,
        selectedCategories: [],
        selectedIsps: []
      });
    }).catch(() => {
      message.error('加载选项数据失败');
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const generatedUrl = useMemo(() => buildPublishUrl({
    origin: window.location.origin,
    delivery: currentDelivery,
    format: currentFormat,
    ipv: currentIpv,
    mode: currentMode,
    token,
    onlyActive: currentOnlyActive,
    limitPerChannel: currentLimit,
    categories: Array.isArray(currentCategories) ? currentCategories : [],
    isps: Array.isArray(currentIsps) ? currentIsps : []
  }), [currentDelivery, currentFormat, currentIpv, currentMode, currentOnlyActive, currentLimit, currentCategories, currentIsps, token]);

  const copyUrl = () => {
    copyText(generatedUrl, '订阅链接已复制到剪贴板！');
  };

  const downloadPlaylist = () => {
    window.open(generatedUrl, '_blank');
  };

  const handlePreviewPlaylist = async () => {
    if (!generatedUrl) return;
    setPreviewOpen(true);
    setPreviewLoading(true);
    setPreviewContent('');
    setPreviewStats(null);
    try {
      const res = await fetch(generatedUrl);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const text = await res.text();
      const allLines = text.split(/\r?\n/);
      const isM3u = text.trimStart().startsWith('#EXTM3U');
      const channels = isM3u
        ? allLines.filter(l => l.startsWith('#EXTINF')).length
        : allLines.filter(l => l.trim() && !l.includes('#genre#') && l.includes(',')).length;
      const sample = allLines.slice(0, 40).join('\n') + (allLines.length > 40 ? `\n\n... （共 ${allLines.length} 行，仅展示前 40 行）` : '');
      setPreviewContent(sample);
      setPreviewStats({
        lines: allLines.length,
        channels,
        sizeKB: (new Blob([text]).size / 1024).toFixed(1)
      });
    } catch (err: any) {
      message.error(`预览订阅失败：${err.message}`);
      setPreviewContent(`预览失败：${err.message}`);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleValuesChange = (changedValues: any) => {
    if (changedValues.mode !== undefined) {
      form.setFieldValue('selectedCategories', []);
    }
  };

  return (
    <Space orientation="vertical" size="large" style={{ width: '100%' }}>
      <div className="page-title-block">
        <Title level={3} style={{ margin: 0 }}>发布与导出订阅</Title>
        <Text type="secondary">在此自定义您的直播源订阅，生成符合播放器格式（如 Tivimate、PotPlayer）的下载链接。</Text>
      </div>

      <Row gutter={[16, 16]}>
        {/* Configurations builder */}
        <Col xs={24} lg={14} className="publish-config-col">
          <Card title="生成配置" variant="borderless" className="glass-card">
            <Form 
              form={form} 
              layout="vertical" 
              onValuesChange={handleValuesChange}
            >
              <Form.Item name="delivery" label="订阅类型">
                <Radio.Group buttonStyle="solid" className="responsive-option-group">
                  <Radio.Button value="normal">普通直连订阅</Radio.Button>
                  <Radio.Button value="hls">HLS 推流订阅</Radio.Button>
                </Radio.Group>
              </Form.Item>

              {isHlsDelivery && (
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 14 }}
                  message="HLS 推流订阅仅输出已勾选“加入 HLS 推流订阅”的频道，不支持按数据模式、分组、运营商或数量上限筛选。"
                />
              )}

              <Form.Item name="mode" label="数据模式 (Data Mode)">
                <Radio.Group buttonStyle="solid" disabled={isHlsDelivery} className="responsive-option-group">
                  <Radio.Button value="original">原始直播源 (原始数据)</Radio.Button>
                  <Radio.Button value="optimized">优化直播源 (大模型归一化)</Radio.Button>
                </Radio.Group>
              </Form.Item>

              <Form.Item name="format" label="导出格式">
                <Radio.Group buttonStyle="solid" className="responsive-option-group">
                  <Radio.Button value="m3u">M3U 格式 (包含台标、分组，播放器推荐)</Radio.Button>
                  <Radio.Button value="txt">TXT 格式 (简单纯文本，带 genre 分类)</Radio.Button>
                </Radio.Group>
              </Form.Item>

              <Form.Item name="ipv" label="IP 协议筛选">
                <Radio.Group buttonStyle="solid" className="responsive-option-group">
                  <Radio.Button value="all">混合 (IPv4 & IPv6)</Radio.Button>
                  <Radio.Button value="ipv4">仅 IPv4</Radio.Button>
                  <Radio.Button value="ipv6">仅 IPv6</Radio.Button>
                </Radio.Group>
              </Form.Item>

              <Form.Item name="only_active" label="仅输出有效源" valuePropName="checked">
                <Checkbox disabled={isHlsDelivery}>仅包含测速通过且可播放的流地址 (过滤死链和高延迟源)</Checkbox>
              </Form.Item>

              <Form.Item name="limit_per_channel" label="每个频道最大源数量 (Limit)">
                <Slider 
                  min={1} 
                  max={50} 
                  disabled={isHlsDelivery}
                  marks={{ 1: '1', 5: '5', 10: '10', 20: '20', 50: '50' }}
                  tooltip={{ formatter: (v) => `${v} 个` }}
                />
              </Form.Item>

              <Form.Item name="selectedCategories" label="选择包含的频道分组 (默认导出全部)">
                <Checkbox.Group style={{ width: '100%' }} disabled={isHlsDelivery}>
                  <Row gutter={[8, 8]}>
                    {displayCategories.map(c => (
                      <Col xs={24} sm={12} md={8} key={c}>
                        <Checkbox value={c}>{c}</Checkbox>
                      </Col>
                    ))}
                  </Row>
                </Checkbox.Group>
              </Form.Item>

              <Form.Item name="selectedIsps" label="选择包含的运营商 (默认导出全部)">
                <Checkbox.Group style={{ width: '100%' }} disabled={isHlsDelivery}>
                  <Row gutter={[8, 8]}>
                    {isps.map(i => (
                      <Col xs={24} sm={12} md={8} key={i}>
                        <Checkbox value={i}>{i}</Checkbox>
                      </Col>
                    ))}
                  </Row>
                </Checkbox.Group>
              </Form.Item>
            </Form>
          </Card>
        </Col>

        {/* Dynamic Output Links */}
        <Col xs={24} lg={10} className="publish-output-col">
          <Card title="生成的订阅地址" variant="borderless" className="glass-card glow-border" style={{ height: '100%' }}>
            <Space orientation="vertical" size="large" style={{ width: '100%' }}>
              <div className="publish-url-box">
                <Text copyable style={{ fontSize: '13px', fontFamily: 'var(--font-mono)' }}>{generatedUrl}</Text>
              </div>
              
              <div className="responsive-button-row">
                <Button 
                  type="primary" 
                  icon={<CopyOutlined />} 
                  onClick={copyUrl}
                  block
                  size="large"
                >
                  复制订阅链接
                </Button>
                <Button 
                  icon={<CloudDownloadOutlined />} 
                  onClick={downloadPlaylist}
                  block
                  size="large"
                >
                  下载订阅文件
                </Button>
                <Button
                  icon={<EyeOutlined />}
                  onClick={handlePreviewPlaylist}
                  block
                  size="large"
                >
                  在线预览前 40 行
                </Button>
              </div>

              <div style={{ marginTop: 12 }}>
                <Title level={5}><LinkOutlined style={{ marginRight: 8 }} />使用说明</Title>
                <Paragraph className="publish-help-text">
                  1. 将生成的订阅链接直接粘贴到您的 IPTV 播放器设置中即可实现流媒体订阅更新。<br/><br/>
                  2. 如果您在系统设置中设置了“公开导出 Token”，订阅链接中会自动追加 <Text code>token=xxx</Text>，此参数不可删除，否则会导致 403 拒绝访问。<br/><br/>
                  3. 订阅文件在播放器拉取时是动态渲染生成的，不需要您每次手动导出文件。
                </Paragraph>
              </div>
            </Space>
          </Card>
        </Col>
      </Row>

      <Modal
        title={
          <Space>
            <span>订阅实时预览</span>
            {previewStats && (
              <>
                <Tag color="blue">{previewStats.channels} 个条目</Tag>
                <Tag color="default">{previewStats.lines} 行</Tag>
                <Tag color="green">{previewStats.sizeKB} KB</Tag>
              </>
            )}
          </Space>
        }
        open={previewOpen}
        onCancel={() => setPreviewOpen(false)}
        footer={[
          <Button key="copy" icon={<CopyOutlined />} onClick={copyUrl}>复制订阅链接</Button>,
          <Button key="close" type="primary" onClick={() => setPreviewOpen(false)}>关闭</Button>
        ]}
        width={760}
      >
        {previewLoading ? (
          <div style={{ textAlign: 'center', padding: '32px 0' }}>
            <Spin description="正在拉取订阅内容..." />
          </div>
        ) : (
          <pre className="preview-code-block">
            {previewContent || '（订阅内容为空）'}
          </pre>
        )}
      </Modal>
    </Space>
  );
}
