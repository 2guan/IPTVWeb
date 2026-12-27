import { useState, useEffect } from 'react';
import { Card, Table, Tag, Space, Typography, Button, Badge, Tooltip, Pagination, Spin, Empty, message } from 'antd';
import { EyeOutlined, CopyOutlined, DownOutlined, UpOutlined } from '@ant-design/icons';
import api from '../utils/api';
import { copyText } from '../utils/clipboard';

const { Text } = Typography;

interface ChannelGroupsViewProps {
  mode: 'original' | 'optimized';
  searchName?: string;
  category?: string;
  status?: string;
  refreshTick?: number;
  onPreview: (record: any) => void;
}

function getSourceTag(line: any) {
  if (line.subscription_name) {
    return { text: line.subscription_name, color: line.origin === 'migu' ? 'magenta' : 'purple' };
  }
  if (line.origin === 'migu') return { text: '咪咕', color: 'magenta' };
  if (line.origin === 'extractor') return { text: '官方直采', color: 'cyan' };
  return { text: '手动导入', color: 'orange' };
}

function renderStatusBadge(s: string) {
  if (s === 'active') return <Badge status="success" text="有效" />;
  if (s === 'inactive') return <Badge status="error" text="失效" />;
  if (s === 'testing') return <Badge status="processing" text="测试中" />;
  return <Badge status="default" text="未知" />;
}

export default function ChannelGroupsView({
  mode,
  searchName = '',
  category,
  status,
  refreshTick = 0,
  onPreview
}: ChannelGroupsViewProps) {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [expandedNames, setExpandedNames] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setPage(1);
    setExpandedNames({});
  }, [mode, searchName, category, status]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const res = await api.get('/api/sources/groups', {
          params: {
            mode,
            page,
            pageSize,
            name: searchName || undefined,
            category: category || undefined,
            status: status || undefined
          }
        });
        if (!cancelled) {
          setItems(res.data?.items || []);
          setTotal(res.data?.total || 0);
        }
      } catch {
        if (!cancelled) message.error('加载频道聚合列表失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [mode, page, pageSize, searchName, category, status, refreshTick]);

  const toggleExpand = (name: string) => {
    setExpandedNames(prev => ({ ...prev, [name]: !prev[name] }));
  };

  const columns = [
    {
      title: '频道名称',
      dataIndex: 'name',
      key: 'name',
      render: (name: string) => <Text strong>{name}</Text>
    },
    {
      title: '分组',
      dataIndex: 'category',
      key: 'category',
      render: (cat: string) => <Tag color="blue">{cat || '未分类'}</Tag>
    },
    {
      title: '有效 / 总线路',
      key: 'count',
      align: 'center' as const,
      render: (record: any) => (
        <Tag color={record.activeCount > 0 ? 'success' : 'default'}>
          {record.activeCount || 0} / {record.lineCount || 0}
        </Tag>
      )
    },
    {
      title: '最佳延迟',
      dataIndex: 'bestDelay',
      key: 'bestDelay',
      align: 'center' as const,
      render: (val: number) => (val > 0 ? <Text type={val > 500 ? 'warning' : 'success'}>{val} ms</Text> : <Text type="secondary">-</Text>)
    },
    {
      title: '最高速度',
      dataIndex: 'bestSpeed',
      key: 'bestSpeed',
      align: 'center' as const,
      render: (val: number) => (val > 0 ? <Text strong>{Number(val).toFixed(2)} MB/s</Text> : <Text type="secondary">-</Text>)
    },
    {
      title: '操作',
      key: 'action',
      align: 'center' as const,
      render: (record: any) => {
        const bestLine = record.lines?.[0];
        if (!bestLine) return null;
        return (
          <Button size="small" type="link" icon={<EyeOutlined />} onClick={() => onPreview(bestLine)}>
            预览最佳线路
          </Button>
        );
      }
    }
  ];

  const expandedRowRender = (group: any) => {
    const lineColumns = [
      {
        title: '状态',
        dataIndex: 'status',
        key: 'status',
        width: 80,
        render: (s: string) => renderStatusBadge(s)
      },
      {
        title: '来源',
        key: 'source',
        width: 120,
        render: (line: any) => {
          const src = getSourceTag(line);
          return <Tag color={src.color}>{src.text}</Tag>;
        }
      },
      {
        title: '协议',
        dataIndex: 'ipv_type',
        key: 'ipv_type',
        width: 72,
        render: (v: string) => <Tag color={v === 'ipv6' ? 'purple' : 'cyan'}>{(v || '未知').toUpperCase()}</Tag>
      },
      {
        title: '延迟',
        dataIndex: 'delay',
        key: 'delay',
        width: 85,
        render: (v: number) => (v > 0 ? `${v} ms` : '-')
      },
      {
        title: '速度',
        dataIndex: 'speed',
        key: 'speed',
        width: 95,
        render: (v: number) => (v > 0 ? `${Number(v).toFixed(2)} MB/s` : '-')
      },
      {
        title: '画质 / 编码',
        key: 'media',
        width: 130,
        render: (line: any) => (line.resolution ? `${line.resolution} ${line.codec ? `(${line.codec})` : ''}` : '-')
      },
      {
        title: '流地址',
        dataIndex: 'url',
        key: 'url',
        ellipsis: true,
        render: (u: string) => (
          <Tooltip title={u}>
            <Text copyable={{ text: u, icon: <CopyOutlined /> }} style={{ fontSize: 12 }}>
              {u}
            </Text>
          </Tooltip>
        )
      },
      {
        title: '预览',
        key: 'preview',
        width: 72,
        render: (line: any) => (
          <Button size="small" type="text" icon={<EyeOutlined />} onClick={() => onPreview(line)} />
        )
      }
    ];

    return (
      <Table
        columns={lineColumns}
        dataSource={group.lines || []}
        rowKey="id"
        pagination={false}
        size="small"
        scroll={{ x: 'max-content' }}
      />
    );
  };

  return (
    <>
      {/* Desktop Table */}
      <div className="desktop-table-view">
        <Card variant="borderless" className="glass-card" styles={{ body: { padding: 0 } }}>
          <Table
            columns={columns}
            dataSource={items}
            rowKey="name"
            loading={loading}
            expandable={{ expandedRowRender }}
            scroll={{ x: 'max-content' }}
            pagination={{
              current: page,
              pageSize,
              total,
              showSizeChanger: true,
              onChange: (p, ps) => {
                setPage(p);
                setPageSize(ps);
              }
            }}
          />
        </Card>
      </div>

      {/* Mobile Cards */}
      <div className="mobile-card-view">
        {loading ? (
          <div style={{ textAlign: 'center', padding: 32 }}><Spin /></div>
        ) : items.length === 0 ? (
          <Card variant="borderless" className="glass-card"><Empty description="暂无匹配频道" /></Card>
        ) : (
          items.map((group) => {
            const isOpen = !!expandedNames[group.name];
            const bestLine = group.lines?.[0];
            return (
              <Card key={group.name} size="small" className="glass-card">
                <div className="mobile-card-header">
                  <Space size={6} className="mobile-title-space">
                    <Text strong className="mobile-card-title">{group.name}</Text>
                    <Tag color="blue" style={{ margin: 0 }}>{group.category || '未分类'}</Tag>
                  </Space>
                  <Tag color={group.activeCount > 0 ? 'success' : 'default'} style={{ margin: 0 }}>
                    {group.activeCount || 0}/{group.lineCount || 0}
                  </Tag>
                </div>

                <div className="mobile-card-meta">
                  <div>最佳延迟: {group.bestDelay > 0 ? <Text type={group.bestDelay > 500 ? 'warning' : 'success'}>{group.bestDelay} ms</Text> : '-'}</div>
                  <div>最高速度: {group.bestSpeed > 0 ? <Text strong>{Number(group.bestSpeed).toFixed(2)} MB/s</Text> : '-'}</div>
                </div>

                <div className="mobile-card-actions" style={{ justifyContent: 'space-between', gap: 8 }}>
                  <Button
                    size="small"
                    type="text"
                    icon={isOpen ? <UpOutlined /> : <DownOutlined />}
                    onClick={() => toggleExpand(group.name)}
                  >
                    {isOpen ? '收起线路' : `展开 ${group.lineCount || 0} 条线路`}
                  </Button>
                  {bestLine && (
                    <Button size="small" type="primary" ghost icon={<EyeOutlined />} onClick={() => onPreview(bestLine)}>
                      预览最佳
                    </Button>
                  )}
                </div>

                {isOpen && (
                  <div className="mobile-group-lines">
                    {(group.lines || []).map((line: any) => {
                      const src = getSourceTag(line);
                      return (
                        <div key={line.id} className="mobile-group-line">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 6 }}>
                            <Space size={4} wrap>
                              {renderStatusBadge(line.status)}
                              <Tag color={src.color} style={{ margin: 0 }}>{src.text}</Tag>
                              <Tag color={line.ipv_type === 'ipv6' ? 'purple' : 'cyan'} style={{ margin: 0 }}>
                                {(line.ipv_type || '未知').toUpperCase()}
                              </Tag>
                            </Space>
                            <Button size="small" type="text" icon={<EyeOutlined />} onClick={() => onPreview(line)}>预览</Button>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12, color: 'var(--text-secondary)', marginBottom: 6 }}>
                            <span>延迟: {line.delay > 0 ? `${line.delay}ms` : '-'}</span>
                            <span>速度: {line.speed > 0 ? `${Number(line.speed).toFixed(2)}MB/s` : '-'}</span>
                            {line.resolution && <span>{line.resolution}</span>}
                          </div>
                          <div
                            className="mobile-url-box"
                            style={{ marginBottom: 0, cursor: 'pointer' }}
                            onClick={() => copyText(line.url, '已复制流地址')}
                          >
                            {line.url}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            );
          })
        )}

        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 8, marginBottom: 8 }}>
          <Pagination
            simple
            current={page}
            pageSize={pageSize}
            total={total}
            onChange={(p, ps) => {
              setPage(p);
              setPageSize(ps);
            }}
          />
        </div>
      </div>
    </>
  );
}
