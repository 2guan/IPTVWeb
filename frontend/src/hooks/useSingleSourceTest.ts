import { useState, useRef, useEffect, useCallback } from 'react';
import { message } from 'antd';
import api from '../utils/api';

/**
 * Reusable single-source speed test runner & poller.
 * Shared across Sources and OptimizedSources to eliminate duplicated interval logic.
 */
export function useSingleSourceTest(onComplete: () => Promise<any> | void) {
  const [testingIds, setTestingIds] = useState<number[]>([]);
  const timersRef = useRef<Record<number, ReturnType<typeof setInterval>>>({});

  const clearTimer = (id: number) => {
    const timer = timersRef.current[id];
    if (timer) {
      clearInterval(timer);
      delete timersRef.current[id];
    }
  };

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      Object.values(timers).forEach(clearInterval);
    };
  }, []);

  const triggerTest = useCallback(async (record: any, trackKey?: number, targetSourceId?: number) => {
    const key = trackKey ?? record.id;
    const sourceId = targetSourceId ?? record.id;
    if (!sourceId) {
      message.error('缺少原始直播源关联，无法测速');
      return;
    }

    try {
      setTestingIds(prev => (prev.includes(key) ? prev : [...prev, key]));
      message.info(`正在测试 [${record.name}] 的可用性...`);
      await api.post('/api/sources/test', { ids: [sourceId] });
      await onComplete();

      clearTimer(key);
      let attempts = 0;
      timersRef.current[key] = setInterval(async () => {
        attempts += 1;
        try {
          const res = await api.get(`/api/sources/${sourceId}`);
          const source = res.data;
          const isDone = source.status !== 'testing';
          if (isDone || attempts >= 60) {
            clearTimer(key);
            setTestingIds(prev => prev.filter(id => id !== key));
            await onComplete();
            if (!isDone) {
              message.warning(`[${record.name}] 测试时间较长，已刷新当前列表`);
              return;
            }
            const resultText = source.status === 'active' ? '有效' : '失效';
            const speedText = source.speed ? `，速度 ${Number(source.speed).toFixed(2)} MB/s` : '';
            const delayText = source.delay > 0 ? `，延迟 ${source.delay} ms` : '';
            message.success(`[${record.name}] 测试完成：${resultText}${speedText}${delayText}`);
          }
        } catch {
          if (attempts >= 5) {
            clearTimer(key);
            setTestingIds(prev => prev.filter(id => id !== key));
            await onComplete();
            message.warning(`[${record.name}] 测试结果暂时无法获取，已刷新当前列表`);
          }
        }
      }, 1000);
    } catch (err: any) {
      setTestingIds(prev => prev.filter(id => id !== key));
      message.error(err.response?.data?.error || '启动测试失败');
    }
  }, [onComplete]);

  return { testingIds, triggerTest };
}
