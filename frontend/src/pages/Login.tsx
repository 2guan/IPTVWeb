import { useState, useEffect } from 'react';
import { Form, Input, Button, Card, message, Typography, Dropdown } from 'antd';
import {
  UserOutlined, LockOutlined, PlaySquareOutlined,
  SunOutlined, MoonOutlined, DesktopOutlined
} from '@ant-design/icons';
import api from '../utils/api';

type ThemeMode = 'light' | 'dark' | 'system';

const { Title, Text } = Typography;

export default function Login({
  themeMode = 'system',
  setThemeMode
}: {
  themeMode?: ThemeMode;
  setThemeMode?: (mode: ThemeMode) => void;
}) {
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (localStorage.getItem('iptv_token')) {
      window.location.hash = '#/';
    }
  }, []);

  const onFinish = async (values: any) => {
    setLoading(true);
    try {
      const response = await api.post('/api/auth/login', {
        username: values.username,
        password: values.password
      });

      const { token, user } = response.data;
      localStorage.setItem('iptv_token', token);
      localStorage.setItem('iptv_user', JSON.stringify(user));

      message.success('登录成功，欢迎使用 IPTV 控制台');
      setTimeout(() => {
        window.location.hash = '#/';
      }, 300);
    } catch (error: any) {
      const errMsg = error.response?.data?.error || '登录失败，请检查网络或账号';
      message.error(errMsg);
    } finally {
      setLoading(false);
    }
  };

  const themeIcon = themeMode === 'light'
    ? <SunOutlined />
    : themeMode === 'dark'
      ? <MoonOutlined />
      : <DesktopOutlined />;

  return (
    <div className="login-container">
      {setThemeMode && (
        <div className="login-theme-toggle">
          <Dropdown
            menu={{
              items: [
                { key: 'light', icon: <SunOutlined />, label: '浅色模式' },
                { key: 'dark', icon: <MoonOutlined />, label: '深色模式' },
                { key: 'system', icon: <DesktopOutlined />, label: '跟随系统' }
              ],
              selectedKeys: [themeMode],
              onClick: ({ key }) => setThemeMode(key as ThemeMode)
            }}
            placement="bottomRight"
            trigger={['click']}
          >
            <Button type="text" className="header-icon-btn" icon={themeIcon} aria-label="切换主题模式" />
          </Dropdown>
        </div>
      )}

      <div className="login-bg-glow" />

      <Card className="login-card" variant="borderless">
        <div style={{ textAlign: 'center', marginBottom: 28 }}>
          <div className="login-brand-badge">
            <PlaySquareOutlined />
          </div>
          <Title level={3} style={{ margin: 0, fontWeight: 800, letterSpacing: '-0.02em' }}>
            IPTV 控制台
          </Title>
          <Text type="secondary" style={{ fontSize: 13 }}>
            直播源聚合、测速优化与节目单管理
          </Text>
        </div>

        <Form
          name="login_form"
          initialValues={{ remember: true }}
          onFinish={onFinish}
          size="large"
          layout="vertical"
        >
          <Form.Item
            name="username"
            rules={[{ required: true, message: '请输入用户名' }]}
          >
            <Input
              prefix={<UserOutlined style={{ color: 'var(--text-tertiary)' }} />}
              placeholder="用户名"
              autoComplete="username"
            />
          </Form.Item>

          <Form.Item
            name="password"
            rules={[{ required: true, message: '请输入密码' }]}
          >
            <Input.Password
              prefix={<LockOutlined style={{ color: 'var(--text-tertiary)' }} />}
              placeholder="密码"
              autoComplete="current-password"
            />
          </Form.Item>

          <Form.Item style={{ marginTop: 24, marginBottom: 4 }}>
            <Button
              type="primary"
              htmlType="submit"
              loading={loading}
              block
              className="login-btn"
            >
              登 录
            </Button>
          </Form.Item>
        </Form>
      </Card>
    </div>
  );
}
