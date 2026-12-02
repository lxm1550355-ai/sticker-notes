import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { safeStorage, shell } from 'electron';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly'
];

interface StoredSecrets {
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
}

export interface GoogleCredentialsInfo {
  hasCredentials: boolean;
  clientIdPreview?: string;
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function maskClientId(id?: string): string | undefined {
  if (!id) return undefined;
  const trimmed = id.trim();
  if (trimmed.length <= 16) return trimmed;
  return `${trimmed.slice(0, 8)}...${trimmed.slice(-12)}`;
}

function renderCallbackHtml(success: boolean, message: string): string {
  const accent = success ? '#34d399' : '#f87171';
  const title = success ? '已成功连接 Google 日历' : 'Google 日历授权失败';
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${title} - Sticker Notes</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0f172a;
      color: #f8fafc;
      font-family: 'Segoe UI', 'Microsoft YaHei UI', system-ui, sans-serif;
    }
    .card {
      width: min(420px, 90vw);
      padding: 28px 26px;
      border-radius: 18px;
      background: rgba(30, 41, 59, 0.85);
      border: 1px solid rgba(148, 163, 184, 0.25);
      text-align: center;
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.35);
    }
    .dot {
      width: 44px;
      height: 44px;
      margin: 0 auto 14px;
      border-radius: 50%;
      display: grid;
      place-items: center;
      background: ${accent}22;
      color: ${accent};
      font-size: 22px;
      font-weight: 700;
    }
    h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
    p { margin: 0; font-size: 13px; color: #cbd5e1; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <div class="dot">${success ? '✓' : '!'}</div>
    <h1>${title}</h1>
    <p>${message}</p>
  </div>
</body>
</html>`;
}

export class GoogleAuthManager {
  private readonly secretsPath: string;
  private secrets: StoredSecrets;
  private activeAuthServer: http.Server | null = null;
  private refreshPromise: Promise<string> | null = null;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.secretsPath = path.join(dataDir, 'google-secrets.bin');
    this.secrets = this.loadSecrets();
  }

  private loadSecrets(): StoredSecrets {
    try {
      if (!fs.existsSync(this.secretsPath)) return {};
      const raw = fs.readFileSync(this.secretsPath);
      if (raw.length === 0) return {};

      let jsonText: string;
      if (safeStorage.isEncryptionAvailable()) {
        try {
          jsonText = safeStorage.decryptString(raw);
        } catch {
          // Fallback if file was saved before encryption was available
          jsonText = raw.toString('utf-8');
        }
      } else {
        jsonText = raw.toString('utf-8');
      }

      const parsed = JSON.parse(jsonText) as StoredSecrets;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private saveSecrets(): void {
    const jsonText = JSON.stringify(this.secrets);
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(jsonText);
      fs.writeFileSync(this.secretsPath, encrypted);
    } else {
      fs.writeFileSync(this.secretsPath, jsonText, 'utf-8');
    }
  }

  private getEffectiveCredentials(): { clientId: string; clientSecret: string } {
    const clientId = (this.secrets.clientId || process.env.STICKER_GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = (
      this.secrets.clientSecret ||
      process.env.STICKER_GOOGLE_CLIENT_SECRET ||
      ''
    ).trim();
    return { clientId, clientSecret };
  }

  public getCredentialsInfo(): GoogleCredentialsInfo {
    const { clientId, clientSecret } = this.getEffectiveCredentials();
    return {
      hasCredentials: Boolean(clientId && clientSecret),
      clientIdPreview: maskClientId(clientId)
    };
  }

  public saveCredentials(clientId: string, clientSecret: string): GoogleCredentialsInfo {
    const trimmedId = clientId.trim();
    const trimmedSecret = clientSecret.trim();
    if (!trimmedId || !trimmedSecret) {
      throw new Error('请同时填写 Google OAuth Client ID 和 Client Secret');
    }
    this.secrets.clientId = trimmedId;
    this.secrets.clientSecret = trimmedSecret;
    this.saveSecrets();
    return this.getCredentialsInfo();
  }

  public isConnected(): boolean {
    return Boolean(this.secrets.refreshToken || this.secrets.accessToken);
  }

  public clearTokens(): void {
    delete this.secrets.accessToken;
    delete this.secrets.refreshToken;
    delete this.secrets.expiresAt;
    this.saveSecrets();
  }

  public cancelPendingAuth(): void {
    if (this.activeAuthServer) {
      try {
        this.activeAuthServer.close();
      } catch {
        // ignore
      }
      this.activeAuthServer = null;
    }
  }

  public async connect(onFocusWindow?: () => void): Promise<void> {
    const { clientId, clientSecret } = this.getEffectiveCredentials();
    if (!clientId || !clientSecret) {
      throw new Error('请先配置 Google OAuth Client ID 和 Client Secret');
    }

    this.cancelPendingAuth();

    const codeVerifier = base64Url(crypto.randomBytes(64));
    const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
    const state = base64Url(crypto.randomBytes(24));

    const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>(
      (resolve, reject) => {
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          this.cancelPendingAuth();
          fn();
        };

        const server = http.createServer((req, res) => {
          const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
          if (reqUrl.pathname !== '/oauth/google/callback') {
            res.writeHead(404);
            res.end('Not Found');
            return;
          }

          const returnedState = reqUrl.searchParams.get('state');
          const authCode = reqUrl.searchParams.get('code');
          const authError = reqUrl.searchParams.get('error');

          if (authError) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(renderCallbackHtml(false, `授权被拒绝或取消（${authError}），可关闭此页面。`));
            finish(() => reject(new Error(`Google 授权失败: ${authError}`)));
            return;
          }

          if (!authCode || returnedState !== state) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(renderCallbackHtml(false, '授权校验参数无效，请返回 Sticker Notes 重试。'));
            finish(() => reject(new Error('Google OAuth 状态校验失败')));
            return;
          }

          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderCallbackHtml(true, '授权已完成，可以关闭此浏览器标签页并返回 Sticker Notes。'));
          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : 0;
          const usedRedirect = `http://127.0.0.1:${port}/oauth/google/callback`;
          onFocusWindow?.();
          finish(() => resolve({ code: authCode, redirectUri: usedRedirect }));
        });

        const timeout = setTimeout(() => {
          finish(() => reject(new Error('Google 授权超时（3 分钟内未完成），请重试')));
        }, 180_000);

        server.on('error', (err) => {
          finish(() => reject(new Error(`无法启动本地授权回调端口: ${err.message}`)));
        });

        server.listen(0, '127.0.0.1', () => {
          this.activeAuthServer = server;
          const addr = server.address();
          if (!addr || typeof addr === 'string') {
            finish(() => reject(new Error('无法获取本地回调端口')));
            return;
          }
          const redirect = `http://127.0.0.1:${addr.port}/oauth/google/callback`;
          const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
          authUrl.searchParams.set('client_id', clientId);
          authUrl.searchParams.set('redirect_uri', redirect);
          authUrl.searchParams.set('response_type', 'code');
          authUrl.searchParams.set('scope', GOOGLE_SCOPES.join(' '));
          authUrl.searchParams.set('access_type', 'offline');
          authUrl.searchParams.set('prompt', 'consent');
          authUrl.searchParams.set('code_challenge', codeChallenge);
          authUrl.searchParams.set('code_challenge_method', 'S256');
          authUrl.searchParams.set('state', state);

          void shell.openExternal(authUrl.toString()).catch((err) => {
            finish(() => reject(new Error(`无法打开浏览器进行授权: ${String(err)}`)));
          });
        });
      }
    );

    const tokenParams = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier
    });

    const resp = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenParams.toString()
    });

    if (!resp.ok) {
      const detail = await this.safeReadError(resp);
      throw new Error(`换取 Google 访问令牌失败 (${resp.status}): ${detail}`);
    }

    const data = (await resp.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };

    this.secrets.accessToken = data.access_token;
    if (data.refresh_token) {
      this.secrets.refreshToken = data.refresh_token;
    }
    this.secrets.expiresAt = Date.now() + (data.expires_in ?? 3600) * 1000;
    this.saveSecrets();
  }

  public async getValidAccessToken(): Promise<string> {
    if (
      this.secrets.accessToken &&
      this.secrets.expiresAt &&
      Date.now() < this.secrets.expiresAt - 60_000
    ) {
      return this.secrets.accessToken;
    }

    if (!this.secrets.refreshToken) {
      throw new Error('Google 授权已过期，请重新连接');
    }

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = this.refreshAccessToken().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  private async refreshAccessToken(): Promise<string> {
    const { clientId, clientSecret } = this.getEffectiveCredentials();
    if (!clientId || !clientSecret || !this.secrets.refreshToken) {
      throw new Error('缺少 Google 刷新凭据，请重新连接');
    }

    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: this.secrets.refreshToken,
      grant_type: 'refresh_token'
    });

    const resp = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    if (!resp.ok) {
      if (resp.status === 400 || resp.status === 401) {
        this.clearTokens();
        throw new Error('Google 授权已失效或被撤销，请重新连接');
      }
      const detail = await this.safeReadError(resp);
      throw new Error(`刷新 Google 访问令牌失败 (${resp.status}): ${detail}`);
    }

    const data = (await resp.json()) as {
      access_token: string;
      expires_in?: number;
    };

    this.secrets.accessToken = data.access_token;
    this.secrets.expiresAt = Date.now() + (data.expires_in ?? 3600) * 1000;
    this.saveSecrets();
    return data.access_token;
  }

  private async safeReadError(resp: Response): Promise<string> {
    try {
      const json = (await resp.json()) as { error?: string; error_description?: string };
      return json.error_description || json.error || resp.statusText;
    } catch {
      return resp.statusText || 'Unknown error';
    }
  }
}
