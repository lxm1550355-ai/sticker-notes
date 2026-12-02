import fs from 'node:fs';
import path from 'node:path';
import { AppSettings } from '../shared/types';

const DEFAULT_SETTINGS: AppSettings = {
  alwaysOnTop: true,
  opacity: 0.28,
  bgColor: '#14161c',
  iconColor: '#60a5fa',
  edgeAutoHide: true
};

export class SettingsStore {
  private readonly filePath: string;
  private cache: AppSettings;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'settings.json');
    this.cache = this.load();
  }

  private load(): AppSettings {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8'));
        return { ...DEFAULT_SETTINGS, ...parsed };
      }
    } catch {
      // ignore corrupted file and fall back to defaults
    }
    return { ...DEFAULT_SETTINGS };
  }

  public get(): AppSettings {
    return { ...this.cache };
  }

  public update(patch: Partial<AppSettings>): AppSettings {
    this.cache = { ...this.cache, ...patch };
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.cache, null, 2), 'utf-8');
    } catch {
      // ignore write error
    }
    return this.get();
  }
}
