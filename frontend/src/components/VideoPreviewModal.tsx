import { useEffect, useRef, useState } from 'react';
import { Modal, Spin, Alert, Tag, Space, Typography, Switch, Tooltip, Button } from 'antd';
import {
  LeftOutlined, RightOutlined, PlayCircleOutlined, CloseCircleOutlined, CopyOutlined
} from '@ant-design/icons';
import { copyText } from '../utils/clipboard';

const { Text } = Typography;

interface VideoPreviewModalProps {
  open: boolean;
  url: string;
  sourceId?: number;
  title?: string;
  onClose: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  onMarkInactive?: () => void;
  onRetest?: () => void;
  retesting?: boolean;
}

/**
 * VideoPreviewModal — lazy-loads hls.js / mpegts.js only when opened (keeps initial bundle tiny).
 * Supports HLS proxy toggle, live resolution/buffer badges, closed-loop triage actions,
 * and keyboard shortcuts: ArrowLeft/ArrowRight (prev/next), Space (play/pause), M (mute), F (fullscreen).
 */
export default function VideoPreviewModal({
  open,
  url,
  sourceId,
  title,
  onClose,
  hasPrev = false,
  hasNext = false,
  onPrev,
  onNext,
  onMarkInactive,
  onRetest,
  retesting = false
}: VideoPreviewModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<any>(null);
  const mpegtsRef = useRef<any>(null);
  const mediaRecoveredRef = useRef(false);
  const networkRecoveredRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [streamType, setStreamType] = useState<string>('');
  const [useProxy, setUseProxy] = useState(false);
  const [videoMeta, setVideoMeta] = useState<{ resolution?: string; buffer?: string }>({});
  const [openTick, setOpenTick] = useState(0);

  const isDirectHls = Boolean(url) && !/\/stream\/(flv|proxy)\//i.test(url) && (/\.m3u8/i.test(url) || /\/hls\//i.test(url) || /m3u8/i.test(url));
  const canUseProxy = Boolean(sourceId && isDirectHls);
  const playbackUrl = canUseProxy && useProxy ? `/stream/proxy/${sourceId}/index.m3u8` : url;

  const detectType = (u: string): string => {
    const lower = u.toLowerCase().split('?')[0];
    if (lower.endsWith('.m3u8') || lower.includes('/hls/') || lower.includes('m3u8')) return 'HLS (m3u8)';
    if (lower.endsWith('.ts')) return 'MPEG-TS';
    if (lower.endsWith('.flv') || lower.includes('/stream/flv/')) return 'FLV';
    if (lower.startsWith('rtmp')) return 'RTMP';
    return 'Direct';
  };

  // Keyboard shortcuts while preview modal is open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const video = videoRef.current;
      if (e.key === 'ArrowLeft' && hasPrev && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === 'ArrowRight' && hasNext && onNext) {
        e.preventDefault();
        onNext();
      } else if (e.key === ' ' && video) {
        e.preventDefault();
        if (video.paused) video.play().catch(() => {});
        else video.pause();
      } else if ((e.key === 'm' || e.key === 'M') && video) {
        video.muted = !video.muted;
      } else if ((e.key === 'f' || e.key === 'F') && video) {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          video.requestFullscreen?.().catch(() => {});
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, hasPrev, hasNext, onPrev, onNext]);

  useEffect(() => {
    if (!open || !playbackUrl) return;

    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    setLoading(true);
    setError(null);
    setVideoMeta({});
    setStreamType(detectType(playbackUrl));
    mediaRecoveredRef.current = false;
    networkRecoveredRef.current = false;

    const updateMeta = () => {
      const resolution = video.videoWidth > 0 && video.videoHeight > 0
        ? `${video.videoWidth}×${video.videoHeight}`
        : undefined;
      let buffer: string | undefined;
      if (video.buffered && video.buffered.length > 0) {
        const end = video.buffered.end(video.buffered.length - 1);
        const ahead = Math.max(0, end - video.currentTime);
        buffer = `${ahead.toFixed(1)}s`;
      }
      setVideoMeta({ resolution, buffer });
    };
    const metaTimer = window.setInterval(updateMeta, 1500);
    video.addEventListener('loadedmetadata', updateMeta);

    const destroyPlayers = () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (mpegtsRef.current) {
        mpegtsRef.current.destroy();
        mpegtsRef.current = null;
      }
    };

    destroyPlayers();

    const isFlv = /\.flv/i.test(playbackUrl) || /\/stream\/flv\//i.test(playbackUrl);
    const isHls = /\.m3u8/i.test(playbackUrl) || /\/hls\//i.test(playbackUrl) || /m3u8/i.test(playbackUrl);

    const init = async () => {
      if (isFlv) {
        try {
          const { default: mpegts } = await import('mpegts.js');
          if (cancelled) return;
          if (mpegts.isSupported()) {
            const flvPlayer = mpegts.createPlayer({
              type: 'flv',
              isLive: true,
              url: playbackUrl
            }, {
              enableWorker: true,
              lazyLoad: false,
              liveBufferLatencyChasing: true
            });
            mpegtsRef.current = flvPlayer;
            flvPlayer.attachMediaElement(video);
            flvPlayer.load();
            const playPromise = flvPlayer.play();
            if (playPromise && typeof playPromise.then === 'function') {
              playPromise.then(() => !cancelled && setLoading(false)).catch(() => {});
            } else {
              setLoading(false);
            }
            video.addEventListener('loadedmetadata', () => !cancelled && setLoading(false), { once: true });
            video.addEventListener('canplay', () => !cancelled && setLoading(false), { once: true });
            flvPlayer.on(mpegts.Events.ERROR, (errType: any, errDetail: any) => {
              if (cancelled) return;
              setLoading(false);
              setError(`FLV 播放错误: ${errType} (${errDetail})`);
            });
            return;
          }
        } catch (err: any) {
          if (cancelled) return;
          setLoading(false);
          setError(`FLV 播放器加载失败: ${err.message}`);
          return;
        }
      }

      if (isHls) {
        try {
          const { default: Hls } = await import('hls.js');
          if (cancelled) return;
          if (Hls.isSupported()) {
            const hls = new Hls({
              enableWorker: true,
              lowLatencyMode: false,
              backBufferLength: 30
            });
            hlsRef.current = hls;

            hls.on(Hls.Events.MANIFEST_PARSED, () => {
              if (cancelled) return;
              setLoading(false);
              video.play().catch(() => {});
            });

            hls.on(Hls.Events.MEDIA_ATTACHED, () => {
              hls.loadSource(playbackUrl);
            });

            hls.on(Hls.Events.ERROR, (_: any, data: any) => {
              if (cancelled || !data?.fatal) return;
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !networkRecoveredRef.current) {
                networkRecoveredRef.current = true;
                hls.startLoad();
                return;
              }
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveredRef.current) {
                mediaRecoveredRef.current = true;
                hls.recoverMediaError();
                return;
              }
              setLoading(false);
              setError(`播放失败：${data.type} — ${data.details}`);
            });

            hls.attachMedia(video);
            return;
          }
        } catch (err: any) {
          if (cancelled) return;
          setLoading(false);
          setError(`HLS 播放器加载失败: ${err.message}`);
          return;
        }
      }

      if (cancelled) return;
      video.src = playbackUrl;
      video.addEventListener('loadedmetadata', () => {
        if (cancelled) return;
        setLoading(false);
        video.play().catch(() => {});
      }, { once: true });
      video.addEventListener('canplay', () => {
        if (cancelled) return;
        setLoading(false);
        video.play().catch(() => {});
      }, { once: true });
      video.addEventListener('error', () => {
        if (cancelled) return;
        setLoading(false);
        setError('视频加载失败，请检查流地址是否有效');
      }, { once: true });
    };

    init();

    return () => {
      cancelled = true;
      window.clearInterval(metaTimer);
      video.removeEventListener('loadedmetadata', updateMeta);
      destroyPlayers();
      video.src = '';
    };
  }, [open, playbackUrl, openTick]);

  const handleClose = () => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (mpegtsRef.current) {
      mpegtsRef.current.destroy();
      mpegtsRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.src = '';
    }
    setLoading(true);
    setError(null);
    setVideoMeta({});
    setUseProxy(false);
    onClose();
  };

  return (
    <Modal
      open={open}
      onCancel={handleClose}
      afterOpenChange={(visible) => {
        if (visible) {
          setOpenTick((tick) => tick + 1);
        }
      }}
      footer={null}
      title={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingRight: 28, gap: 12, flexWrap: 'wrap' }}>
          <Space wrap size={6}>
            <span>{title || '频道预览'}</span>
            {streamType && <Tag color="blue" style={{ fontSize: 11, fontWeight: 'normal', margin: 0 }}>{streamType}</Tag>}
            {videoMeta.resolution && <Tag color="green" style={{ fontSize: 11, fontWeight: 'normal', margin: 0 }}>{videoMeta.resolution}</Tag>}
            {videoMeta.buffer && <Tag color="default" style={{ fontSize: 11, fontWeight: 'normal', margin: 0 }}>缓冲 {videoMeta.buffer}</Tag>}
          </Space>
          {canUseProxy && (
            <Tooltip title="直连失败（如跨域 CORS、防盗链或 HTTP 混合内容）时，可切换为服务端代理播放">
              <Space size={6}>
                <Text type="secondary" style={{ fontSize: 12 }}>后端代理</Text>
                <Switch size="small" checked={useProxy} onChange={setUseProxy} />
              </Space>
            </Tooltip>
          )}
        </div>
      }
      width={760}
      destroyOnHidden={false}
      styles={{ body: { padding: '12px 0 0 0' } }}
    >
      <div style={{ position: 'relative', background: '#000', borderRadius: 6, overflow: 'hidden' }}>
        {loading && !error && (
          <div className="preview-stage-loading">
            <Spin size="large" />
            <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>正在连接流媒体…</Text>
          </div>
        )}

        {error ? (
          <div style={{ padding: '24px 0' }}>
            <Alert
              type="error"
              message="无法播放"
              description={error}
              showIcon
              style={{ margin: '0 16px 16px' }}
            />
            {canUseProxy && !useProxy && (
              <div style={{ padding: '0 16px 12px' }}>
                <Button size="small" type="primary" onClick={() => setUseProxy(true)}>
                  尝试切换为后端代理播放
                </Button>
              </div>
            )}
            <div style={{ padding: '0 16px 8px' }}>
              <Text type="secondary" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                流地址：{playbackUrl}
              </Text>
            </div>
          </div>
        ) : (
          <video
            ref={videoRef}
            controls
            autoPlay
            muted
            playsInline
            style={{
              width: '100%',
              aspectRatio: '16/9',
              display: 'block',
              background: '#000'
            }}
          />
        )}
      </div>

      {/* Closed-loop triage controls */}
      {(onPrev || onNext || onRetest || onMarkInactive) && (
        <div className="preview-modal-footer" style={{ flexWrap: 'wrap' }}>
          <Space size={6} wrap>
            {(onPrev || onNext) && (
              <>
                <Button size="small" icon={<LeftOutlined />} disabled={!hasPrev} onClick={onPrev}>
                  上一条
                </Button>
                <Button size="small" disabled={!hasNext} onClick={onNext}>
                  下一条 <RightOutlined />
                </Button>
              </>
            )}
            <Text type="secondary" style={{ fontSize: 11 }}>
              快捷键：←/→ 切线 · 空格 播停 · M 静音 · F 全屏
            </Text>
          </Space>
          <Space size={6} wrap>
            {onRetest && (
              <Button size="small" icon={<PlayCircleOutlined />} loading={retesting} onClick={onRetest}>
                重新测速
              </Button>
            )}
            {onMarkInactive && (
              <Button size="small" danger icon={<CloseCircleOutlined />} onClick={onMarkInactive}>
                标记失效
              </Button>
            )}
          </Space>
        </div>
      )}

      <div className="preview-modal-footer">
        <Text
          type="secondary"
          style={{ fontSize: 11, wordBreak: 'break-all', cursor: 'pointer', flex: 1, minWidth: 0 }}
          title="点击复制"
          onClick={() => copyText(playbackUrl, '已复制流地址')}
        >
          {playbackUrl}
        </Text>
        <Button
          size="small"
          type="text"
          icon={<CopyOutlined />}
          onClick={() => copyText(playbackUrl, '已复制流地址')}
        />
      </div>
    </Modal>
  );
}
