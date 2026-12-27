import { useState, useEffect } from 'react';
import { Card, Space, Input, Select, Button, Switch, Tag, Table, Typography, Popconfirm, Empty, message } from 'antd';
import { SyncOutlined, DeleteOutlined, DatabaseOutlined, SearchOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import { formatBeijingTime } from '../../utils/time';

const { Text } = Typography;

export default function SettingsLogsTab() {
  const [logs, setLogs] = useState<any[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [level, setLevel] = useState<string>('');
  const [search, setSearch] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(false);

  const [backups, setBackups] = useState<any[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);

  const fetchLogs = async () => {
    setLoadingLogs(true);
    try {
      const res = await api.get('/api/settings/logs', {
        params: { level: level || undefined, search: search.trim() || undefined, limit: 200 }
      });
      setLogs(res.data?.items || []);
    } catch (err: any) {
      message.error(err.response?.data?.error || '读取运行日志失败');
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      await api.delete('/api/settings/logs');
      setLogs([]);
      message.success('已清空内存日志');
    } catch (err: any) {
      message.error(err.response?.data?.error || '清空失败');
    }
  };

  const fetchBackups = async () => {
    setLoadingBackups(true);
    try {
      const res = await api.get('/api/settings/db-backups');
      setBackups(res.data?.items || []);
    } catch {
      // silent
    } finally {
      setLoadingBackups(false);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      const res = await api.post('/api/settings/db-backups/run');
      setBackups(res.data?.items || []);
      message.success(res.data?.message || '数据库快照已创建');
    } catch (err: any) {
      message.error(err.response?.data?.error || '创建快照失败');
    } finally {
      setCreatingBackup(false);
    }
  };

  useEffect(() => {
    fetchLogs();
    fetchBackups();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetchLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(fetchLogs, 4000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefresh, level, search]);

  const backupColumns = [
    {
      title: '快照文件名',
      dataIndex: 'name',
      key: 'name',
      render: (name: string) => <Text code>{name}</Text>
    },
    {
      title: '大小',
      dataIndex: 'sizeMB',
      key: 'sizeMB',
      width: 100,
      render: (mb: string) => `${mb} MB`
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 160,
      render: (ts: string) => formatBeijingTime(ts)
    }
  ];

  return (
    <Space orientation="vertical" size="large" style={{ width: '100%' }}>
      <Card
        variant="borderless"
        className="glass-card"
        title="实时运行日志（已自动脱敏凭据）"
        extra={
          <Space wrap size={8}>
            <Space size={4}>
              <Text type="secondary" style={{ fontSize: 12 }}>自动刷新</Text>
              <Switch size="small" checked={autoRefresh} onChange={setAutoRefresh} />
            </Space>
            <Button size="small" icon={<SyncOutlined spin={loadingLogs} />} onClick={fetchLogs}>
              刷新
            </Button>
            <Popconfirm title="清空内存日志缓冲？" onConfirm={handleClearLogs}>
              <Button size="small" danger icon={<DeleteOutlined />}>清空</Button>
            </Popconfirm>
          </Space>
        }
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Select
            value={level}
            onChange={setLevel}
            style={{ width: 120 }}
            options={[
              { label: '全部级别', value: '' },
              { label: 'INFO', value: 'info' },
              { label: 'WARN', value: 'warn' },
              { label: 'ERROR', value: 'error' }
            ]}
          />
          <Input
            placeholder="搜索关键字（如 migu / fengshows / Error）"
            prefix={<SearchOutlined />}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onPressEnter={fetchLogs}
            allowClear
            style={{ width: 280, maxWidth: '100%' }}
          />
          <Button type="primary" onClick={fetchLogs}>筛选</Button>
        </Space>

        <div className="preview-code-block" style={{ maxHeight: '420px', fontSize: 11.5 }}>
          {logs.length === 0 ? (
            <Empty description="暂无匹配日志" />
          ) : (
            logs.map(item => {
              const color = item.level === 'error' ? 'var(--color-danger)' : item.level === 'warn' ? 'var(--color-warning)' : 'var(--text-secondary)';
              return (
                <div
                  key={item.id}
                  style={{
                    padding: '4px 0',
                    borderBottom: '1px solid var(--border-color)',
                    display: 'flex',
                    gap: 8,
                    alignItems: 'flex-start'
                  }}
                >
                  <Tag
                    style={{ margin: 0, fontSize: 10, lineHeight: '16px', flexShrink: 0 }}
                    color={item.level === 'error' ? 'error' : item.level === 'warn' ? 'warning' : 'default'}
                  >
                    {item.level.toUpperCase()}
                  </Tag>
                  <span style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}>
                    {formatBeijingTime(item.ts)}
                  </span>
                  <span style={{ color, wordBreak: 'break-all' }}>{item.message}</span>
                </div>
              );
            })
          )}
        </div>
      </Card>

      <Card
        variant="borderless"
        className="glass-card"
        title={
          <Space size={6}>
            <DatabaseOutlined />
            <span>SQLite 数据库自动快照（每日 04:30 自动执行，保留最近 7 份）</span>
          </Space>
        }
        extra={
          <Button
            type="primary"
            size="small"
            icon={<DatabaseOutlined />}
            loading={creatingBackup}
            onClick={handleCreateBackup}
          >
            立即创建快照
          </Button>
        }
      >
        <Table
          rowKey="name"
          columns={backupColumns}
          dataSource={backups}
          loading={loadingBackups}
          pagination={false}
          size="small"
          scroll={{ x: 'max-content' }}
          locale={{ emptyText: '暂无快照记录，可点击右上方「立即创建快照」' }}
        />
      </Card>
    </Space>
  );
}
