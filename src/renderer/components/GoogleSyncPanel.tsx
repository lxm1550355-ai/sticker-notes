import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  KeyRound,
  LogOut,
  RefreshCw
} from 'lucide-react';
import { GoogleSyncStatus } from '../../shared/types';

interface GoogleSyncPanelProps {
  status: GoogleSyncStatus;
  onStatusChange: (status: GoogleSyncStatus) => void;
}

function formatSyncTime(iso?: string): string {
  if (!iso) return '尚未同步';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '刚刚';
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m} 已同步`;
}

export const GoogleSyncPanel: React.FC<GoogleSyncPanelProps> = ({ status, onStatusChange }) => {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [editingCreds, setEditingCreds] = useState(!status.hasCredentials);
  const [showGuide, setShowGuide] = useState(false);
  const [busyAction, setBusyAction] = useState<'connect' | 'sync' | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const writableCalendars = useMemo(
    () => status.calendars.filter((c) => c.accessRole === 'owner' || c.accessRole === 'writer'),
    [status.calendars]
  );

  const handleSaveAndConnect = async () => {
    setLocalError(null);
    setBusyAction('connect');
    try {
      if (editingCreds || !status.hasCredentials) {
        const saved = await window.stickerApi.saveGoogleCredentials(clientId, clientSecret);
        onStatusChange(saved);
        setEditingCreds(false);
        setClientId('');
        setClientSecret('');
      }
      const next = await window.stickerApi.connectGoogle();
      onStatusChange(next);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncNow = async () => {
    setLocalError(null);
    setBusyAction('sync');
    try {
      const next = await window.stickerApi.syncGoogleNow();
      onStatusChange(next);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setLocalError(null);
    const next = await window.stickerApi.disconnectGoogle();
    onStatusChange(next);
  };

  const toggleCalendarVisibility = async (calendarId: string) => {
    const current = new Set(status.visibleCalendarIds);
    if (current.has(calendarId)) {
      current.delete(calendarId);
    } else {
      current.add(calendarId);
    }
    const next = await window.stickerApi.updateGooglePrefs({
      visibleCalendarIds: Array.from(current)
    });
    onStatusChange(next);
  };

  const handleTargetCalendarChange = async (calendarId: string) => {
    const next = await window.stickerApi.updateGooglePrefs({ targetCalendarId: calendarId });
    onStatusChange(next);
    void handleSyncNow();
  };

  const errorMessage = localError || status.lastError;
  const isBusy = status.syncing || busyAction !== null;

  return (
    <div className="google-panel">
      <div className="google-panel-header">
        <div className="google-title-wrap">
          <span className={`google-status-dot ${status.connected ? 'connected' : ''}`} />
          <span className="google-panel-title">Google 日历同步</span>
          {status.connected && (
            <span className="google-sync-time">{formatSyncTime(status.lastSyncedAt)}</span>
          )}
        </div>

        {status.connected && (
          <div className="google-header-actions">
            <button
              className="google-mini-btn"
              onClick={handleSyncNow}
              disabled={isBusy}
              title="立即双向同步"
            >
              <RefreshCw size={12} className={isBusy ? 'spin' : ''} />
              <span>{isBusy ? '同步中' : '同步'}</span>
            </button>
            <button
              className="google-mini-btn danger"
              onClick={handleDisconnect}
              disabled={isBusy}
              title="断开 Google 账号（不删除本地 Markdown）"
            >
              <LogOut size={12} />
            </button>
          </div>
        )}
      </div>

      {!status.connected ? (
        <div className="google-setup-body">
          {status.hasCredentials && !editingCreds ? (
            <div className="google-creds-saved">
              <span className="google-creds-preview" title="已加密保存的 Client ID">
                <KeyRound size={11} />
                {status.clientIdPreview}
              </span>
              <div className="google-btn-row">
                <button
                  className="google-primary-btn"
                  onClick={handleSaveAndConnect}
                  disabled={isBusy}
                >
                  {busyAction === 'connect' ? '等待浏览器授权...' : '连接 Google 账号'}
                </button>
                <button
                  className="google-ghost-btn"
                  onClick={() => setEditingCreds(true)}
                  disabled={isBusy}
                >
                  修改凭据
                </button>
              </div>
            </div>
          ) : (
            <div className="google-creds-form">
              <input
                className="google-input"
                type="text"
                placeholder="Google OAuth Client ID (桌面应用)"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                disabled={isBusy}
              />
              <input
                className="google-input"
                type="password"
                placeholder="Google OAuth Client Secret"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                disabled={isBusy}
              />
              <div className="google-btn-row">
                <button
                  className="google-primary-btn"
                  onClick={handleSaveAndConnect}
                  disabled={isBusy || !clientId.trim() || !clientSecret.trim()}
                >
                  {busyAction === 'connect' ? '等待浏览器授权...' : '保存并连接 Google'}
                </button>
                {status.hasCredentials && (
                  <button
                    className="google-ghost-btn"
                    onClick={() => setEditingCreds(false)}
                    disabled={isBusy}
                  >
                    取消
                  </button>
                )}
              </div>
            </div>
          )}

          <button
            className="google-guide-toggle"
            onClick={() => setShowGuide((v) => !v)}
            type="button"
          >
            <span>如何获取 Client ID / Secret（3 步配置）</span>
            {showGuide ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>

          {showGuide && (
            <div className="google-guide-box">
              <ol>
                <li>
                  打开{' '}
                  <button
                    type="button"
                    className="google-link-btn"
                    onClick={() =>
                      window.stickerApi.openExternalUrl('https://console.cloud.google.com/apis/credentials')
                    }
                  >
                    Google Cloud Console <ExternalLink size={10} />
                  </button>{' '}
                  新建或选择项目，在「API 和服务」中启用 <b>Google Calendar API</b>。
                </li>
                <li>
                  在「OAuth 同意屏幕」选择外部并把自己的 Gmail 加入测试用户。
                </li>
                <li>
                  创建 OAuth 客户端 ID，应用类型选 <b>桌面应用 (Desktop app)</b>，将生成的 Client
                  ID 与 Secret 粘贴到上方即可（无需填写回调地址，本地 DPAPI 加密保存）。
                </li>
              </ol>
            </div>
          )}
        </div>
      ) : (
        <div className="google-connected-body">
          {writableCalendars.length > 0 && (
            <div className="google-pref-row">
              <span className="google-pref-label">待办写入</span>
              <select
                className="google-select"
                value={status.targetCalendarId}
                onChange={(e) => handleTargetCalendarChange(e.target.value)}
                disabled={isBusy}
              >
                {writableCalendars.map((cal) => (
                  <option key={cal.id} value={cal.id}>
                    {cal.summary}
                    {cal.primary ? ' (主日历)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {status.calendars.length > 0 && (
            <div className="google-cal-section">
              <span className="google-pref-label">显示日程</span>
              <div className="google-cal-list">
                {status.calendars.map((cal) => {
                  const checked = status.visibleCalendarIds.includes(cal.id);
                  return (
                    <button
                      key={cal.id}
                      type="button"
                      className={`google-cal-chip ${checked ? 'checked' : ''}`}
                      onClick={() => toggleCalendarVisibility(cal.id)}
                      title={cal.summary}
                    >
                      <span
                        className="google-cal-color"
                        style={{ background: cal.backgroundColor || 'var(--icon-color)' }}
                      />
                      <span className="google-cal-name">{cal.summary}</span>
                      {checked && <Check size={11} strokeWidth={2.8} />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {errorMessage && <div className="google-error">{errorMessage}</div>}
    </div>
  );
};
