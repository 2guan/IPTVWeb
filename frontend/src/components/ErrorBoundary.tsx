import React from 'react';
import { Button, Result } from 'antd';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isChunkError: boolean;
}

export default class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isChunkError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const msg = String(error?.message || '');
    const isChunkError =
      /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg);
    return {
      hasError: true,
      errorMessage: msg,
      isChunkError
    };
  }

  componentDidCatch(error: Error) {
    console.error('[ErrorBoundary]', error);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '', isChunkError: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div style={{ minHeight: '60dvh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <Result
          status={this.state.isChunkError ? 'info' : 'error'}
          title={this.state.isChunkError ? '控制台已更新到新版本' : '页面渲染遇到异常'}
          subTitle={
            this.state.isChunkError
              ? '检测到静态资源已变更，请刷新页面加载最新版本。'
              : (this.state.errorMessage || '请尝试刷新页面或返回首页。')
          }
          extra={[
            <Button key="reload" type="primary" onClick={this.handleReload}>
              刷新页面
            </Button>,
            !this.state.isChunkError && (
              <Button key="retry" onClick={this.handleReset}>
                重试渲染
              </Button>
            )
          ].filter(Boolean)}
        />
      </div>
    );
  }
}
