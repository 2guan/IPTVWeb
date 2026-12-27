import { useState, useEffect, useRef } from 'react';
import { Progress, Button, Space, Typography, message } from 'antd';
import { LoadingOutlined } from '@ant-design/icons';
import api from '../utils/api';

const { Text } = Typography;

interface TaskSnapshot {
  test: any;
  sync: any;
  epg: any;
  opt: any;
}

/**
 * Lightweight global background task indicator rendered below the sticky header.
 * Polls fast (2.5s) while any job runs, slows down (25s) when idle, pauses when tab is hidden.
 */
export default function GlobalTaskBar() {
  const [tasks, setTasks] = useState<TaskSnapshot>({
    test: { running: false },
    sync: { running: false },
    epg: { running: false },
    opt: { running: false }
  });
  const timerRef = useRef<any>(null);

  const anyRunning = Boolean(
    tasks.test.running || tasks.sync.running || tasks.epg.running || tasks.opt.running
  );

  const fetchAll = async () => {
    const token = localStorage.getItem('iptv_token');
    if (!token || document.hidden) return;
    try {
      const [t, s, e, o] = await Promise.all([
        api.get('/api/sources/test/status'),
        api.get('/api/subscriptions/sync/status'),
        api.get('/api/epg/sync/status'),
        api.get('/api/optimizer/status')
      ]);
      setTasks({ test: t.data, sync: s.data, epg: e.data, opt: o.data });
    } catch {
      // silent — avoid noisy toasts from background bar
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  useEffect(() => {
    const schedule = () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (document.hidden) return;
      timerRef.current = setInterval(fetchAll, anyRunning ? 2500 : 25000);
    };
    const onVisibility = () => {
      if (!document.hidden) fetchAll();
      schedule();
    };
    schedule();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [anyRunning]);

  if (!anyRunning) return null;

  const stopTest = async () => {
    try {
      await api.post('/api/sources/test/stop');
      message.success('已发送停止测速指令');
      fetchAll();
    } catch {}
  };

  const stopOpt = async () => {
    try {
      await api.post('/api/optimizer/stop');
      message.success('已发送停止优化指令');
      fetchAll();
    } catch {}
  };

  const activeItems: Array<{ key: string; label: string; percent?: number; onStop?: () => void }> = [];
  if (tasks.test.running) {
    const pct = tasks.test.total > 0 ? Math.round((tasks.test.completed / tasks.test.total) * 100) : 0;
    activeItems.push({
      key: 'test',
      label: `测速 ${tasks.test.completed || 0}/${tasks.test.total || 0}${tasks.test.currentItem ? ` · ${tasks.test.currentItem}` : ''}`,
      percent: pct,
      onStop: stopTest
    });
  }
  if (tasks.opt.running) {
    const pct = tasks.opt.total > 0 ? Math.round((tasks.opt.completed / tasks.opt.total) * 100) : 0;
    activeItems.push({
      key: 'opt',
      label: `优化 ${tasks.opt.completed || 0}/${tasks.opt.total || 0}`,
      percent: pct,
      onStop: stopOpt
    });
  }
  if (tasks.sync.running) {
    activeItems.push({ key: 'sync', label: tasks.sync.message || '订阅同步中...' });
  }
  if (tasks.epg.running) {
    activeItems.push({ key: 'epg', label: tasks.epg.message || 'EPG 同步中...' });
  }

  return (
    <div className="global-task-bar">
      {activeItems.map(item => (
        <Space key={item.key} size={8} wrap={false} style={{ minWidth: 0, flex: '1 1 220px' }}>
          <LoadingOutlined style={{ color: 'var(--accent-color)', flexShrink: 0 }} />
          <Text style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 260 }}>
            {item.label}
          </Text>
          {typeof item.percent === 'number' && (
            <Progress percent={item.percent} size="small" showInfo={false} style={{ width: 90, margin: 0, flexShrink: 0 }} />
          )}
          {item.onStop && (
            <Button size="small" type="link" danger onClick={item.onStop} style={{ padding: 0, height: 'auto', fontSize: 12 }}>
              停止
            </Button>
          )}
        </Space>
      ))}
    </div>
  );
}
