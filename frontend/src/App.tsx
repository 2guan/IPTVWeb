import { lazy, Suspense, useState, useEffect, useMemo } from 'react';
import { HashRouter, Routes, Route, Link, useLocation } from 'react-router-dom';
import { ConfigProvider, Layout, Menu, Button, Avatar, Dropdown, Drawer, Spin, theme, Typography } from 'antd';
import {
  DashboardOutlined, PlaySquareOutlined, CloudServerOutlined,
  ShareAltOutlined, SettingOutlined, MenuUnfoldOutlined,
  MenuFoldOutlined, MoonOutlined, SunOutlined, DesktopOutlined,
  LogoutOutlined, UserOutlined, ExperimentOutlined, AppstoreOutlined
} from '@ant-design/icons';

import './App.css';
import api from './utils/api';
import ErrorBoundary from './components/ErrorBoundary';
import GlobalTaskBar from './components/GlobalTaskBar';

export type ThemeMode = 'light' | 'dark' | 'system';

const { Header, Sider, Content } = Layout;
const { defaultAlgorithm, darkAlgorithm } = theme;
const { Text } = Typography;

const Login = lazy(() => import('./pages/Login'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Sources = lazy(() => import('./pages/Sources'));
const OptimizedSources = lazy(() => import('./pages/OptimizedSources'));
const Subscriptions = lazy(() => import('./pages/Subscriptions'));
const Publish = lazy(() => import('./pages/Publish'));
const Settings = lazy(() => import('./pages/Settings'));

const PAGE_TITLES: Record<string, string> = {
  '/': '信息概览',
  '/sources': '直播源管理',
  '/optimized-sources': '优化直播源',
  '/subscriptions': '订阅与 EPG',
  '/publish': '发布与导出',
  '/settings': '系统设置'
};

function readStoredThemeMode(): ThemeMode {
  const saved = localStorage.getItem('iptv_theme');
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  return 'system';
}

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return true;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyThemeToDocument(isDark: boolean) {
  document.documentElement.className = isDark ? 'dark-theme' : 'light-theme';
  const meta = document.getElementById('meta-theme-color');
  if (meta) meta.setAttribute('content', isDark ? '#09090b' : '#f4f4f5');
}

function PageLoading() {
  return (
    <div style={{ minHeight: 280, display: 'grid', placeItems: 'center' }}>
      <Spin size="large" description="正在加载页面..." />
    </div>
  );
}

export function ThemeModeDropdown({
  themeMode,
  setThemeMode
}: {
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
}) {
  const icon = themeMode === 'light'
    ? <SunOutlined />
    : themeMode === 'dark'
      ? <MoonOutlined />
      : <DesktopOutlined />;

  const items = [
    { key: 'light', icon: <SunOutlined />, label: '浅色模式' },
    { key: 'dark', icon: <MoonOutlined />, label: '深色模式' },
    { key: 'system', icon: <DesktopOutlined />, label: '跟随系统' }
  ];

  return (
    <Dropdown
      menu={{
        items,
        selectedKeys: [themeMode],
        onClick: ({ key }) => setThemeMode(key as ThemeMode)
      }}
      placement="bottomRight"
      trigger={['click']}
    >
      <Button
        type="text"
        className="header-icon-btn"
        icon={icon}
        aria-label="切换主题模式"
        title={`当前：${themeMode === 'light' ? '浅色模式' : themeMode === 'dark' ? '深色模式' : '跟随系统'}`}
      />
    </Dropdown>
  );
}

function MainLayout({
  children,
  themeMode,
  setThemeMode,
  isDarkMode
}: {
  children: React.ReactNode;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  isDarkMode: boolean;
}) {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<any>(null);

  useEffect(() => {
    const token = localStorage.getItem('iptv_token');
    if (!token && location.pathname !== '/login') {
      window.location.hash = '#/login';
      return;
    }

    const userStr = localStorage.getItem('iptv_user');
    if (userStr) {
      try {
        setCurrentUser(JSON.parse(userStr));
      } catch {}
    }
  }, [location]);

  useEffect(() => {
    const token = localStorage.getItem('iptv_token');
    if (!token) return;
    api.get('/api/auth/me')
      .then(res => {
        if (res.data?.user) {
          setCurrentUser(res.data.user);
          localStorage.setItem('iptv_user', JSON.stringify(res.data.user));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location]);

  const handleLogout = () => {
    localStorage.removeItem('iptv_token');
    localStorage.removeItem('iptv_user');
    window.location.hash = '#/login';
  };

  const menuItems = [
    { key: '/', icon: <DashboardOutlined />, label: <Link to="/">信息概览</Link> },
    { key: '/sources', icon: <PlaySquareOutlined />, label: <Link to="/sources">直播源管理</Link> },
    { key: '/optimized-sources', icon: <ExperimentOutlined />, label: <Link to="/optimized-sources">优化直播源</Link> },
    { key: '/subscriptions', icon: <CloudServerOutlined />, label: <Link to="/subscriptions">订阅与EPG</Link> },
    { key: '/publish', icon: <ShareAltOutlined />, label: <Link to="/publish">发布与导出</Link> },
    { key: '/settings', icon: <SettingOutlined />, label: <Link to="/settings">系统设置</Link> }
  ];

  const userMenu = {
    items: [
      { key: 'username', label: <Text strong>{currentUser?.username}</Text>, disabled: true },
      { key: 'role', label: <Text type="secondary">{currentUser?.role === 'admin' ? '系统管理员' : '普通用户'}</Text>, disabled: true },
      { type: 'divider' as const },
      { key: 'theme_light', icon: <SunOutlined />, label: `浅色模式${themeMode === 'light' ? ' ✓' : ''}`, onClick: () => setThemeMode('light') },
      { key: 'theme_dark', icon: <MoonOutlined />, label: `深色模式${themeMode === 'dark' ? ' ✓' : ''}`, onClick: () => setThemeMode('dark') },
      { key: 'theme_system', icon: <DesktopOutlined />, label: `跟随系统${themeMode === 'system' ? ' ✓' : ''}`, onClick: () => setThemeMode('system') },
      { type: 'divider' as const },
      { key: 'logout', icon: <LogoutOutlined />, danger: true, label: '退出登录', onClick: handleLogout }
    ]
  };

  const currentTitle = PAGE_TITLES[location.pathname] || 'IPTV 控制台';

  return (
    <Layout className="app-shell">
      {/* Desktop Sider */}
      <Sider
        trigger={null}
        collapsible
        collapsed={collapsed}
        collapsedWidth={68}
        className="desktop-sider"
        width={220}
        theme={isDarkMode ? 'dark' : 'light'}
      >
        <div className={`logo-area${collapsed ? ' collapsed' : ''}`}>
          <span className="logo-mark">
            <PlaySquareOutlined />
          </span>
          {!collapsed && <span className="logo-title">IPTV 控制台</span>}
        </div>
        <Menu
          theme={isDarkMode ? 'dark' : 'light'}
          mode="inline"
          selectedKeys={[location.pathname]}
          items={menuItems}
        />
        {!collapsed && (
          <div className="sider-footer">
            <Button
              type="text"
              block
              className="sider-theme-switch"
              icon={isDarkMode ? <SunOutlined /> : <MoonOutlined />}
              onClick={() => setThemeMode(isDarkMode ? 'light' : 'dark')}
              style={{ justifyContent: 'flex-start', color: 'var(--text-secondary)' }}
            >
              {isDarkMode ? '切换到浅色' : '切换到深色'}
            </Button>
          </div>
        )}
      </Sider>

      {/* Mobile Navigation Drawer */}
      <Drawer
        placement="left"
        onClose={() => setMobileMenuOpen(false)}
        open={mobileMenuOpen}
        size={240}
        className="mobile-nav-drawer"
        styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column', height: '100%' } }}
        closable={false}
      >
        <div className="logo-area" style={{ paddingTop: 'env(safe-area-inset-top)', height: 'calc(60px + env(safe-area-inset-top))' }}>
          <span className="logo-mark">
            <PlaySquareOutlined />
          </span>
          <span className="logo-title">IPTV 控制台</span>
        </div>
        <Menu
          theme={isDarkMode ? 'dark' : 'light'}
          mode="inline"
          selectedKeys={[location.pathname]}
          items={menuItems}
        />
        <div className="sider-footer" style={{ paddingBottom: 'max(14px, env(safe-area-inset-bottom))' }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <Button
              size="small"
              type={themeMode === 'light' ? 'primary' : 'default'}
              icon={<SunOutlined />}
              onClick={() => setThemeMode('light')}
              style={{ flex: 1 }}
            >
              浅色
            </Button>
            <Button
              size="small"
              type={themeMode === 'dark' ? 'primary' : 'default'}
              icon={<MoonOutlined />}
              onClick={() => setThemeMode('dark')}
              style={{ flex: 1 }}
            >
              深色
            </Button>
            <Button
              size="small"
              type={themeMode === 'system' ? 'primary' : 'default'}
              icon={<DesktopOutlined />}
              onClick={() => setThemeMode('system')}
              style={{ flex: 1 }}
            >
              系统
            </Button>
          </div>
        </div>
      </Drawer>

      <Layout className="site-layout">
        {/* Sticky Frosted Header */}
        <Header className="site-header">
          <div className="header-left">
            <Button
              type="text"
              icon={mobileMenuOpen ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="mobile-trigger header-icon-btn"
              aria-label="打开导航菜单"
            />
            <Button
              type="text"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed(!collapsed)}
              className="desktop-trigger header-icon-btn"
              aria-label="折叠侧边栏"
            />
            <span className="mobile-header-title">{currentTitle}</span>
          </div>

          <div className="header-right">
            <ThemeModeDropdown themeMode={themeMode} setThemeMode={setThemeMode} />
            {currentUser && (
              <Dropdown menu={userMenu} placement="bottomRight" trigger={['click']}>
                <div className="user-pill">
                  <Avatar size={28} icon={<UserOutlined />} style={{ backgroundColor: 'var(--accent-color)' }} />
                  <span className="user-name-header">{currentUser.username}</span>
                </div>
              </Dropdown>
            )}
          </div>
        </Header>

        {/* Global Background Task Bar */}
        <GlobalTaskBar />

        {/* Main Content */}
        <Content className="site-content">
          <div className="content-inner">{children}</div>
        </Content>
      </Layout>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="mobile-bottom-nav" aria-label="移动端主导航">
        <Link to="/" className={`mobile-bottom-nav-item${location.pathname === '/' ? ' active' : ''}`}>
          <DashboardOutlined />
          <span>概览</span>
        </Link>
        <Link to="/sources" className={`mobile-bottom-nav-item${location.pathname === '/sources' ? ' active' : ''}`}>
          <PlaySquareOutlined />
          <span>直播源</span>
        </Link>
        <Link to="/optimized-sources" className={`mobile-bottom-nav-item${location.pathname === '/optimized-sources' ? ' active' : ''}`}>
          <ExperimentOutlined />
          <span>优化</span>
        </Link>
        <Link to="/subscriptions" className={`mobile-bottom-nav-item${location.pathname === '/subscriptions' ? ' active' : ''}`}>
          <CloudServerOutlined />
          <span>订阅</span>
        </Link>
        <button
          type="button"
          className={`mobile-bottom-nav-item${['/publish', '/settings'].includes(location.pathname) ? ' active' : ''}`}
          onClick={() => setMobileMenuOpen(true)}
        >
          <AppstoreOutlined />
          <span>更多</span>
        </button>
      </nav>
    </Layout>
  );
}

export default function App() {
  const [themeMode, setThemeMode] = useState<ThemeMode>(readStoredThemeMode);
  const [systemDark, setSystemDark] = useState<boolean>(getSystemPrefersDark);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const isDarkMode = themeMode === 'dark' || (themeMode === 'system' && systemDark);

  useEffect(() => {
    localStorage.setItem('iptv_theme', themeMode);
    applyThemeToDocument(isDarkMode);
  }, [themeMode, isDarkMode]);

  const antdTheme = useMemo(() => ({
    algorithm: isDarkMode ? darkAlgorithm : defaultAlgorithm,
    token: {
      colorPrimary: isDarkMode ? '#3b82f6' : '#2563eb',
      colorBgBase: isDarkMode ? '#09090b' : '#f4f4f5',
      colorBgContainer: isDarkMode ? '#121215' : '#ffffff',
      colorBgElevated: isDarkMode ? '#18181b' : '#ffffff',
      colorBorder: isDarkMode ? 'rgba(255, 255, 255, 0.09)' : 'rgba(9, 9, 11, 0.1)',
      colorBorderSecondary: isDarkMode ? 'rgba(255, 255, 255, 0.06)' : 'rgba(9, 9, 11, 0.06)',
      colorText: isDarkMode ? '#fafafa' : '#09090b',
      colorTextSecondary: isDarkMode ? '#a1a1aa' : '#52525b',
      borderRadius: 8,
      fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
    },
    components: {
      Layout: {
        bodyBg: isDarkMode ? '#09090b' : '#f4f4f5',
        headerBg: isDarkMode ? 'rgba(9, 9, 11, 0.82)' : 'rgba(255, 255, 255, 0.86)',
        siderBg: isDarkMode ? '#0c0c0f' : '#ffffff'
      },
      Card: {
        colorBgContainer: isDarkMode ? 'rgba(24, 24, 27, 0.72)' : '#ffffff'
      },
      Table: {
        colorBgContainer: 'transparent',
        headerBg: isDarkMode ? 'rgba(255, 255, 255, 0.03)' : '#fafafa',
        rowHoverBg: isDarkMode ? 'rgba(255, 255, 255, 0.04)' : 'rgba(9, 9, 11, 0.025)'
      },
      Segmented: {
        trackBg: isDarkMode ? 'rgba(255, 255, 255, 0.05)' : '#f4f4f5',
        itemSelectedBg: isDarkMode ? '#27272a' : '#ffffff'
      }
    }
  }), [isDarkMode]);

  return (
    <ConfigProvider theme={antdTheme}>
      <HashRouter>
        <ErrorBoundary>
          <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route
                path="/login"
                element={<Login themeMode={themeMode} setThemeMode={setThemeMode} />}
              />
              <Route
                path="/*"
                element={
                  <MainLayout themeMode={themeMode} setThemeMode={setThemeMode} isDarkMode={isDarkMode}>
                    <ErrorBoundary>
                      <Suspense fallback={<PageLoading />}>
                        <Routes>
                          <Route path="/" element={<Dashboard />} />
                          <Route path="/sources" element={<Sources />} />
                          <Route path="/optimized-sources" element={<OptimizedSources />} />
                          <Route path="/subscriptions" element={<Subscriptions />} />
                          <Route path="/publish" element={<Publish />} />
                          <Route path="/settings" element={<Settings />} />
                        </Routes>
                      </Suspense>
                    </ErrorBoundary>
                  </MainLayout>
                }
              />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </HashRouter>
    </ConfigProvider>
  );
}
