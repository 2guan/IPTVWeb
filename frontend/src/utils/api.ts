import axios from 'axios';
import { message } from 'antd';

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? 'http://localhost:4010' : '');

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30_000
});

// Request interceptor to attach JWT token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('iptv_token');
    if (token) {
      config.headers['Authorization'] = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor: 401 -> re-login; 403 -> stay on page and notify permission denied
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // Ignore aborted requests triggered by AbortController
    if (axios.isCancel(error) || error?.code === 'ERR_CANCELED') {
      return Promise.reject(error);
    }

    const status = error.response?.status;
    if (status === 401) {
      localStorage.removeItem('iptv_token');
      localStorage.removeItem('iptv_user');
      if (window.location.hash !== '#/login') {
        window.location.hash = '#/login';
      }
    } else if (status === 403) {
      const serverMsg = error.response?.data?.error;
      message.warning({
        content: serverMsg || '当前账号权限不足，无法执行此操作',
        key: 'http-403-warning'
      });
    }
    return Promise.reject(error);
  }
);

export default api;
