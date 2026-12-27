import { message } from 'antd';

/**
 * Copy text to clipboard safely on both HTTPS (Clipboard API)
 * and plain HTTP LAN deployments (execCommand fallback).
 */
export async function copyText(text: string, successMessage?: string): Promise<boolean> {
  const content = String(text ?? '');
  if (!content) return false;

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(content);
      if (successMessage) message.success(successMessage);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = content;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, content.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    if (ok) {
      if (successMessage) message.success(successMessage);
      return true;
    }
  } catch {
    // ignore
  }

  message.warning('当前浏览器不支持自动复制，请手动选择复制');
  return false;
}
