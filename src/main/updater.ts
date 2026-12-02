import { app, dialog, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GITHUB_REPO = 'lxm1550355-ai/sticker-notes';
const RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;

interface GitHubAsset {
  name: string;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name: string;
  name?: string;
  body?: string;
  html_url?: string;
  assets?: GitHubAsset[];
}

function parseSemver(version: string): [number, number, number] {
  const clean = version.replace(/^v/i, '').split('-')[0];
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function isNewerVersion(latest: string, current: string): boolean {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  for (let i = 0; i < 3; i++) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return false;
}

async function downloadFile(url: string, destPath: string): Promise<void> {
  const resp = await fetch(url, {
    headers: { 'User-Agent': 'Sticker-Notes-Updater' },
    redirect: 'follow'
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
  }
  const arrayBuffer = await resp.arrayBuffer();
  fs.writeFileSync(destPath, Buffer.from(arrayBuffer));
}

function launchPortableUpdater(zipPath: string, installDir: string, exePath: string): void {
  const extractDir = path.join(os.tmpdir(), `sticker-update-extract-${Date.now()}`);
  const scriptPath = path.join(os.tmpdir(), `sticker-apply-update-${Date.now()}.ps1`);
  const pid = process.pid;

  const esc = (p: string) => p.replace(/'/g, "''");

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'
$targetPid = ${pid}
$zipPath = '${esc(zipPath)}'
$extractDir = '${esc(extractDir)}'
$installDir = '${esc(installDir)}'
$exePath = '${esc(exePath)}'

# Wait for Sticker.exe to exit cleanly
for ($i = 0; $i -lt 30; $i++) {
  if (-not (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 300
}

try {
  if (Test-Path $extractDir) { Remove-Item $extractDir -Recurse -Force }
  Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

  # If zip contains a single nested folder, descend into it
  $items = Get-ChildItem -Path $extractDir
  $sourceRoot = $extractDir
  if ($items.Count -eq 1 -and $items[0].PSIsContainer) {
    $sourceRoot = $items[0].FullName
  }

  # Copy all updated files while preserving user's data/ folder
  Get-ChildItem -Path $sourceRoot -Force | ForEach-Object {
    if ($_.Name -ieq 'data') { return }
    $dest = Join-Path $installDir $_.Name
    if ($_.PSIsContainer) {
      if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
      Copy-Item -Path $_.FullName -Destination $dest -Recurse -Force
    } else {
      Copy-Item -Path $_.FullName -Destination $dest -Force
    }
  }
} finally {
  Remove-Item $zipPath -Force -ErrorAction SilentlyContinue
  Remove-Item $extractDir -Recurse -Force -ErrorAction SilentlyContinue
}

if (Test-Path $exePath) {
  Start-Process -FilePath $exePath -WorkingDirectory $installDir
}
Remove-Item $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
`;

  fs.writeFileSync(scriptPath, psScript, 'utf-8');

  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
    {
      detached: true,
      stdio: 'ignore'
    }
  );
  child.unref();
}

let checking = false;

export async function checkForUpdates(silent: boolean = false): Promise<void> {
  if (checking) return;
  checking = true;

  try {
    const currentVersion = app.getVersion();
    const resp = await fetch(RELEASES_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Sticker-Notes-Updater'
      }
    });

    if (resp.status === 404) {
      if (!silent) {
        await dialog.showMessageBox({
          type: 'info',
          title: '检查更新',
          message: `当前版本 v${currentVersion}`,
          detail: 'GitHub 仓库暂未发布任何 Release 版本。'
        });
      }
      return;
    }

    if (!resp.ok) {
      throw new Error(`GitHub API 返回状态码 ${resp.status}`);
    }

    const release = (await resp.json()) as GitHubRelease;
    const latestTag = release.tag_name || '';
    const releaseUrl = release.html_url || RELEASES_PAGE;

    if (!isNewerVersion(latestTag, currentVersion)) {
      if (!silent) {
        await dialog.showMessageBox({
          type: 'info',
          title: '检查更新',
          message: '当前已是最新版本',
          detail: `当前版本：v${currentVersion}\n最新版本：${latestTag || `v${currentVersion}`}`
        });
      }
      return;
    }

    const zipAsset =
      release.assets?.find((a) => a.name.toLowerCase().endsWith('-win-x64.zip')) ??
      release.assets?.find((a) => a.name.toLowerCase().endsWith('.zip'));

    const notes = release.body?.trim()
      ? `\n\n更新内容：\n${release.body.trim().slice(0, 600)}`
      : '';

    const canSelfUpdate = app.isPackaged && Boolean(zipAsset);

    const buttons = canSelfUpdate
      ? ['立即更新并重启', '打开下载页', '稍后再说']
      : ['打开下载页', '稍后再说'];

    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: '发现新版本',
      message: `发现新版本 ${latestTag}（当前 v${currentVersion}）`,
      detail: `${
        canSelfUpdate
          ? '点击「立即更新并重启」将自动下载并替换程序文件，你的 data/ 个人日志会完整保留。'
          : '可前往 GitHub Releases 页面下载最新版压缩包。'
      }${notes}`,
      buttons,
      defaultId: 0,
      cancelId: buttons.length - 1
    });

    if (canSelfUpdate && response === 0 && zipAsset) {
      const zipPath = path.join(os.tmpdir(), `sticker-update-${latestTag}.zip`);
      try {
        await downloadFile(zipAsset.browser_download_url, zipPath);
        const exePath = app.getPath('exe');
        const installDir = path.dirname(exePath);
        launchPortableUpdater(zipPath, installDir, exePath);
        app.quit();
      } catch (err) {
        await dialog.showMessageBox({
          type: 'error',
          title: '下载更新失败',
          message: '自动下载失败，你可以手动打开下载页获取新版。',
          detail: (err as Error).message,
          buttons: ['打开下载页', '关闭']
        }).then((r) => {
          if (r.response === 0) shell.openExternal(releaseUrl);
        });
      }
    } else if ((canSelfUpdate && response === 1) || (!canSelfUpdate && response === 0)) {
      shell.openExternal(releaseUrl);
    }
  } catch (err) {
    if (!silent) {
      await dialog.showMessageBox({
        type: 'warning',
        title: '检查更新失败',
        message: '无法连接到 GitHub 检查更新，请检查网络后重试。',
        detail: (err as Error).message
      });
    }
  } finally {
    checking = false;
  }
}
