import { useState, useEffect } from 'react';
import {
  Table, Card, Button, Input, Select, Space, Tag, Typography,
  Popconfirm, message, Switch, Modal, Form, InputNumber, Segmented, Tooltip, Pagination, Spin, Empty
} from 'antd';
import {
  PlusOutlined, DeleteOutlined, EditOutlined, SearchOutlined,
  ImportOutlined, ThunderboltOutlined
} from '@ant-design/icons';
import api from '../utils/api';

const { Text } = Typography;
const { TextArea } = Input;

const RULE_TYPE_META: Record<string, { label: string; color: string; desc: string }> = {
  block_keyword: { label: '广告屏蔽词', color: 'red', desc: '名称或分组包含该词时直接剔除（不调大模型）' },
  name_map: { label: '名称映射', color: 'blue', desc: '按原频道名精确映射为标准名称与分组' },
  learned: { label: 'AI 自动沉淀', color: 'purple', desc: '大模型处理后自动缓存的结果，下次 0 消耗命中；编辑后自动转为手工规则' },
  category_map: { label: '分组映射', color: 'cyan', desc: '把原始脏分组精确归并为标准分组' },
  keyword_category: { label: '关键词归组', color: 'green', desc: '名称或分组含关键词时归入对应分组（优先级数字越小越先匹配）' }
};

export default function OptimizeRulesPanel({ onRulesChanged }: { onRulesChanged?: () => void } = {}) {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, { count: number; enabledCount: number; totalHits: number }>>({});
  const [loading, setLoading] = useState(false);

  const [ruleType, setRuleType] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<any>(null);
  const [form] = Form.useForm();
  const watchedType = Form.useWatch('rule_type', form);

  // Batch import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importForm] = Form.useForm();
  const watchedImportType = Form.useWatch('ruleType', importForm);

  const [bootstrapping, setBootstrapping] = useState(false);

  const fetchRules = async (opts: { page?: number; pageSize?: number; ruleType?: string; search?: string } = {}) => {
    setLoading(true);
    try {
      const targetType = opts.ruleType ?? ruleType;
      const res = await api.get('/api/optimizer/rules', {
        params: {
          ruleType: targetType === 'all' ? undefined : targetType,
          search: (opts.search ?? search).trim() || undefined,
          page: opts.page ?? page,
          pageSize: opts.pageSize ?? pageSize
        }
      });
      setItems(res.data.items || []);
      setTotal(res.data.total || 0);
      setCounts(res.data.counts || {});
    } catch {
      message.error('加载优化规则失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRules();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ruleType, page, pageSize]);

  const openCreate = () => {
    setEditingRule(null);
    form.resetFields();
    form.setFieldsValue({
      rule_type: ruleType === 'all' ? 'block_keyword' : (ruleType === 'learned' ? 'name_map' : ruleType),
      priority: 50,
      enabled: true
    });
    setModalOpen(true);
  };

  const openEdit = (record: any) => {
    setEditingRule(record);
    form.setFieldsValue({
      rule_type: record.rule_type,
      match_pattern: record.match_pattern,
      target_name: record.target_name || '',
      target_category: record.target_category || '',
      priority: record.priority ?? 50,
      enabled: record.enabled === 1
    });
    setModalOpen(true);
  };

  const handleSave = async (values: any) => {
    try {
      if (editingRule) {
        await api.put(`/api/optimizer/rules/${editingRule.id}`, values);
        message.success('规则已更新');
      } else {
        await api.post('/api/optimizer/rules', values);
        message.success('规则已保存');
      }
      setModalOpen(false);
      fetchRules();
      onRulesChanged?.();
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error(err.response?.data?.error || '保存规则失败');
    }
  };

  const handleToggleEnabled = async (record: any, checked: boolean) => {
    try {
      await api.put(`/api/optimizer/rules/${record.id}`, { enabled: checked });
      fetchRules();
      onRulesChanged?.();
    } catch {
      message.error('更新状态失败');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await api.delete(`/api/optimizer/rules/${id}`);
      message.success('已删除规则');
      fetchRules();
      onRulesChanged?.();
    } catch {
      message.error('删除失败');
    }
  };

  const handleBulkDelete = async () => {
    if (selectedRowKeys.length === 0) return;
    try {
      const res = await api.post('/api/optimizer/rules/bulk-delete', { ids: selectedRowKeys });
      message.success(res.data.message);
      setSelectedRowKeys([]);
      fetchRules();
      onRulesChanged?.();
    } catch {
      message.error('批量删除失败');
    }
  };

  const handleBatchImport = async (values: any) => {
    try {
      const res = await api.post('/api/optimizer/rules/import-batch', values);
      message.success(res.data.message);
      setImportOpen(false);
      importForm.resetFields();
      fetchRules();
      onRulesChanged?.();
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error(err.response?.data?.error || '批量导入失败');
    }
  };

  const handleBootstrap = async () => {
    setBootstrapping(true);
    try {
      const res = await api.post('/api/optimizer/rules/bootstrap');
      message.success(res.data.message);
      fetchRules();
    } catch (err: any) {
      message.error(err.response?.data?.error || '沉淀规则失败');
    } finally {
      setBootstrapping(false);
    }
  };

  const columns = [
    {
      title: '启用',
      dataIndex: 'enabled',
      width: 68,
      render: (val: number, record: any) => (
        <Switch size="small" checked={val === 1} onChange={(c) => handleToggleEnabled(record, c)} />
      )
    },
    {
      title: '类型',
      dataIndex: 'rule_type',
      width: 112,
      render: (t: string) => {
        const meta = RULE_TYPE_META[t] || { label: t, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      }
    },
    {
      title: '匹配词 / 原名称',
      dataIndex: 'match_pattern',
      render: (text: string) => <Text strong>{text}</Text>
    },
    {
      title: '目标名称',
      dataIndex: 'target_name',
      render: (text: string) => text || <Text type="secondary">-</Text>
    },
    {
      title: '目标分组',
      dataIndex: 'target_category',
      width: 110,
      render: (text: string) => (
        text === 'delete'
          ? <Tag color="error">屏蔽剔除</Tag>
          : (text ? <Tag>{text}</Tag> : <Text type="secondary">-</Text>)
      )
    },
    {
      title: '优先级',
      dataIndex: 'priority',
      width: 76,
      align: 'center' as const,
      render: (v: number) => <Text type="secondary">{v}</Text>
    },
    {
      title: '命中次数',
      dataIndex: 'hit_count',
      width: 90,
      align: 'center' as const,
      render: (v: number) => <Tag color={v > 0 ? 'processing' : 'default'}>{v || 0}</Tag>
    },
    {
      title: '来源',
      dataIndex: 'source',
      width: 82,
      render: (s: string) => (
        <Tag color={s === 'manual' ? 'gold' : s === 'llm' ? 'purple' : 'default'}>
          {s === 'manual' ? '手工' : s === 'llm' ? 'AI' : '内置'}
        </Tag>
      )
    },
    {
      title: '操作',
      key: 'actions',
      width: 100,
      render: (_: any, record: any) => (
        <Space size={4}>
          <Tooltip title={record.source === 'llm' ? '编辑并转为手工规则' : '编辑'}>
            <Button size="small" type="text" icon={<EditOutlined />} onClick={() => openEdit(record)} />
          </Tooltip>
          <Popconfirm title="确定删除这条规则吗？" onConfirm={() => handleDelete(record.id)}>
            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      )
    }
  ];

  const totalRules = Object.values(counts).reduce((sum, c) => sum + (c.count || 0), 0);

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      <Card variant="borderless" className="glass-card">
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
            <div className="scroll-x-control">
              <Segmented
                value={ruleType}
                onChange={(v) => {
                  setRuleType(String(v));
                  setPage(1);
                  setSelectedRowKeys([]);
                }}
                options={[
                  { label: `全部 (${totalRules})`, value: 'all' },
                  { label: `广告屏蔽词 (${counts.block_keyword?.count || 0})`, value: 'block_keyword' },
                  { label: `名称映射 (${counts.name_map?.count || 0})`, value: 'name_map' },
                  { label: `分组映射 (${counts.category_map?.count || 0})`, value: 'category_map' },
                  { label: `关键词归组 (${counts.keyword_category?.count || 0})`, value: 'keyword_category' },
                  { label: `AI 沉淀 (${counts.learned?.count || 0})`, value: 'learned' }
                ]}
              />
            </div>
            <Space wrap>
              <Input
                placeholder="搜索匹配词 / 目标名 / 分组"
                prefix={<SearchOutlined />}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onPressEnter={() => { setPage(1); fetchRules({ page: 1 }); }}
                allowClear
                style={{ width: 210 }}
              />
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                新增规则
              </Button>
              <Button icon={<ImportOutlined />} onClick={() => { importForm.setFieldsValue({ ruleType: ruleType === 'all' || ruleType === 'learned' ? 'block_keyword' : ruleType }); setImportOpen(true); }}>
                批量导入
              </Button>
              <Popconfirm
                title="从现有优化结果生成映射规则？"
                description="将扫描当前优化直播源表并写入 AI 沉淀映射（不会覆盖手工规则），后续重跑可大幅减少大模型调用。"
                onConfirm={handleBootstrap}
              >
                <Button icon={<ThunderboltOutlined />} loading={bootstrapping}>
                  沉淀现有映射
                </Button>
              </Popconfirm>
              {selectedRowKeys.length > 0 && (
                <Popconfirm title={`确定批量删除选中的 ${selectedRowKeys.length} 条规则吗？`} onConfirm={handleBulkDelete}>
                  <Button danger icon={<DeleteOutlined />}>
                    删除 ({selectedRowKeys.length})
                  </Button>
                </Popconfirm>
              )}
            </Space>
          </div>
          <Text type="secondary" style={{ fontSize: 12 }}>
            匹配优先级：① 广告屏蔽词 → ② 手工名称映射 → ③ AI 自动沉淀映射 → ④ 内置 CCTV/CGTN 规则 → ⑤ 关键词归组 / 分组映射 → ⑥ 仅未命中且去重后才送大模型处理。
          </Text>
        </Space>
      </Card>

      <div className="desktop-table-view">
        <Card variant="borderless" className="glass-card" styles={{ body: { padding: 0 } }}>
          <Table
            rowKey="id"
            columns={columns}
            dataSource={items}
            loading={loading}
            size="small"
            scroll={{ x: 760 }}
            rowSelection={{ selectedRowKeys, onChange: setSelectedRowKeys }}
            pagination={{
              current: page,
              pageSize,
              total,
              showSizeChanger: true,
              pageSizeOptions: ['20', '50', '100'],
              showTotal: (t) => `共 ${t} 条规则`,
              onChange: (p, ps) => { setPage(p); setPageSize(ps); }
            }}
          />
        </Card>
      </div>

      {/* Mobile Rule Cards */}
      <div className="mobile-card-view">
        {loading ? (
          <div style={{ textAlign: 'center', padding: 32 }}><Spin /></div>
        ) : items.length === 0 ? (
          <Card variant="borderless" className="glass-card"><Empty description="暂无匹配规则" /></Card>
        ) : (
          items.map((record) => {
            const meta = RULE_TYPE_META[record.rule_type] || { label: record.rule_type, color: 'default' };
            return (
              <Card key={record.id} size="small" className="glass-card">
                <div className="mobile-card-header">
                  <Space size={6} className="mobile-title-space">
                    <Switch size="small" checked={record.enabled === 1} onChange={(c) => handleToggleEnabled(record, c)} />
                    <Text strong className="mobile-card-title">{record.match_pattern}</Text>
                  </Space>
                  <Tag color={meta.color} style={{ margin: 0 }}>{meta.label}</Tag>
                </div>
                <div className="mobile-card-meta">
                  <div>目标名: {record.target_name || '-'}</div>
                  <div>目标组: {record.target_category === 'delete' ? <Tag color="error" style={{ margin: 0 }}>剔除</Tag> : (record.target_category || '-')}</div>
                  <div>优先级: {record.priority ?? 50}</div>
                  <div>命中: <Tag color={record.hit_count > 0 ? 'processing' : 'default'} style={{ margin: 0 }}>{record.hit_count || 0}</Tag></div>
                </div>
                <div className="mobile-card-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <Tag color={record.source === 'manual' ? 'gold' : record.source === 'llm' ? 'purple' : 'default'} style={{ margin: 0 }}>
                    来源：{record.source === 'manual' ? '手工' : record.source === 'llm' ? 'AI' : '内置'}
                  </Tag>
                  <Space size={4}>
                    <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(record)}>编辑</Button>
                    <Popconfirm title="确定删除这条规则吗？" onConfirm={() => handleDelete(record.id)}>
                      <Button size="small" danger icon={<DeleteOutlined />}>删除</Button>
                    </Popconfirm>
                  </Space>
                </div>
              </Card>
            );
          })
        )}
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 8, marginBottom: 8 }}>
          <Pagination simple current={page} pageSize={pageSize} total={total} onChange={(p, ps) => { setPage(p); setPageSize(ps); }} />
        </div>
      </div>

      {/* Create / Edit Rule Modal */}
      <Modal
        title={editingRule ? '编辑优化规则' : '新增优化规则'}
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={() => form.submit()}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={form} layout="vertical" onFinish={handleSave}>
          <Form.Item name="rule_type" label="规则类型" rules={[{ required: true }]}>
            <Select>
              {Object.entries(RULE_TYPE_META).map(([k, m]) => (
                <Select.Option key={k} value={k}>{m.label} — {m.desc}</Select.Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item name="match_pattern" label="匹配词 / 原始名称 / 原始分组" rules={[{ required: true, message: '请输入匹配内容' }]}>
            <Input placeholder={watchedType === 'block_keyword' ? '例如：免费订阅' : watchedType === 'category_map' ? '例如：4K频道' : '例如：CCTV1综合'} />
          </Form.Item>
          {(watchedType === 'name_map' || watchedType === 'learned') && (
            <Form.Item name="target_name" label="目标频道名称">
              <Input placeholder="留空表示保留原名；例如：CCTV-1" />
            </Form.Item>
          )}
          {watchedType !== 'block_keyword' && (
            <Form.Item
              name="target_category"
              label="目标分组"
              rules={[{ required: watchedType !== 'name_map' && watchedType !== 'learned', message: '请输入目标分组' }]}
            >
              <Input placeholder="例如：央视 / 卫视 / 4K / 体育（填 delete 表示屏蔽剔除）" />
            </Form.Item>
          )}
          <Form.Item name="priority" label="优先级（数字越小越先匹配）">
            <InputNumber min={1} max={999} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      {/* Batch Import Modal */}
      <Modal
        title="批量导入优化规则"
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        onOk={() => importForm.submit()}
        okText="开始导入"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={importForm} layout="vertical" onFinish={handleBatchImport}>
          <Form.Item name="ruleType" label="导入规则类型" rules={[{ required: true }]}>
            <Select>
              <Select.Option value="block_keyword">广告屏蔽词（每行一个关键词）</Select.Option>
              <Select.Option value="name_map">名称映射（每行：原名=新名,分组）</Select.Option>
              <Select.Option value="category_map">分组映射（每行：原分组=新分组）</Select.Option>
              <Select.Option value="keyword_category">关键词归组（每行：关键词=目标分组）</Select.Option>
            </Select>
          </Form.Item>
          <Form.Item name="text" label="规则内容" rules={[{ required: true, message: '请粘贴规则内容' }]}>
            <TextArea
              rows={8}
              placeholder={
                watchedImportType === 'block_keyword'
                  ? '免费订阅\n请勿贩卖\n加微信\n温馨提示'
                  : watchedImportType === 'name_map'
                    ? 'CCTV1综合=CCTV-1,央视\n湖南卫视高清=湖南卫视,卫视'
                    : watchedImportType === 'category_map'
                      ? '4K频道=4K\n央视频道=央视\n其他=其它'
                      : '熊猫直播=景区\n慢直播=景区\n广电=其它'
              }
            />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
