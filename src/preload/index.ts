import { contextBridge, ipcRenderer } from 'electron';
import {
  AppSettings,
  DailyRecord,
  DateMarker,
  GoogleScheduleEvent,
  GoogleSyncStatus,
  WeeklyRecord
} from '../shared/types';
import { DockState } from '../main/edgeDock';

export interface StickerApi {
  getDataDir: () => Promise<string>;
  openDataDir: () => Promise<string>;
  readDaily: (date: string) => Promise<DailyRecord>;
  addTask: (date: string, text: string) => Promise<DailyRecord>;
  toggleTask: (date: string, index: number) => Promise<DailyRecord>;
  updateTask: (date: string, index: number, text: string) => Promise<DailyRecord>;
  deleteTask: (date: string, index: number) => Promise<DailyRecord>;
  updateDailySummary: (date: string, summary: string) => Promise<DailyRecord>;
  carryOverPendingTasks: (
    fromDate: string,
    toDate: string
  ) => Promise<{ addedCount: number; target: DailyRecord }>;
  listDateMarkers: () => Promise<DateMarker[]>;
  getRangeLogs: (startDate: string, endDate: string) => Promise<DailyRecord[]>;
  readWeekly: (weekId: string) => Promise<WeeklyRecord>;
  writeWeekly: (weekId: string, summary: string) => Promise<WeeklyRecord>;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  hideWindow: () => Promise<void>;
  resizeWindow: (width: number, height: number) => Promise<void>;
  getDockState: () => Promise<DockState>;
  getGoogleStatus: () => Promise<GoogleSyncStatus>;
  saveGoogleCredentials: (clientId: string, clientSecret: string) => Promise<GoogleSyncStatus>;
  connectGoogle: () => Promise<GoogleSyncStatus>;
  disconnectGoogle: () => Promise<GoogleSyncStatus>;
  syncGoogleNow: () => Promise<GoogleSyncStatus>;
  updateGooglePrefs: (patch: {
    visibleCalendarIds?: string[];
    targetCalendarId?: string;
  }) => Promise<GoogleSyncStatus>;
  getGoogleEvents: (date: string) => Promise<GoogleScheduleEvent[]>;
  openExternalUrl: (url: string) => Promise<void>;
  onDataChanged: (callback: () => void) => () => void;
  onSettingsChanged: (callback: (settings: AppSettings) => void) => () => void;
  onDockStateChanged: (callback: (state: DockState) => void) => () => void;
  onGoogleStatusChanged: (callback: (status: GoogleSyncStatus) => void) => () => void;
}

const api: StickerApi = {
  getDataDir: () => ipcRenderer.invoke('storage:get-data-dir'),
  openDataDir: () => ipcRenderer.invoke('storage:open-data-dir'),
  readDaily: (date) => ipcRenderer.invoke('daily:read', date),
  addTask: (date, text) => ipcRenderer.invoke('daily:add-task', date, text),
  toggleTask: (date, index) => ipcRenderer.invoke('daily:toggle-task', date, index),
  updateTask: (date, index, text) => ipcRenderer.invoke('daily:update-task', date, index, text),
  deleteTask: (date, index) => ipcRenderer.invoke('daily:delete-task', date, index),
  updateDailySummary: (date, summary) => ipcRenderer.invoke('daily:update-summary', date, summary),
  carryOverPendingTasks: (fromDate, toDate) =>
    ipcRenderer.invoke('daily:carry-over', fromDate, toDate),
  listDateMarkers: () => ipcRenderer.invoke('daily:markers'),
  getRangeLogs: (startDate, endDate) => ipcRenderer.invoke('daily:range', startDate, endDate),
  readWeekly: (weekId) => ipcRenderer.invoke('weekly:read', weekId),
  writeWeekly: (weekId, summary) => ipcRenderer.invoke('weekly:write', weekId, summary),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  hideWindow: () => ipcRenderer.invoke('window:hide'),
  resizeWindow: (width, height) => ipcRenderer.invoke('window:resize', width, height),
  getDockState: () => ipcRenderer.invoke('window:get-dock-state'),
  getGoogleStatus: () => ipcRenderer.invoke('google:get-status'),
  saveGoogleCredentials: (clientId, clientSecret) =>
    ipcRenderer.invoke('google:save-credentials', clientId, clientSecret),
  connectGoogle: () => ipcRenderer.invoke('google:connect'),
  disconnectGoogle: () => ipcRenderer.invoke('google:disconnect'),
  syncGoogleNow: () => ipcRenderer.invoke('google:sync-now'),
  updateGooglePrefs: (patch) => ipcRenderer.invoke('google:update-prefs', patch),
  getGoogleEvents: (date) => ipcRenderer.invoke('google:get-events', date),
  openExternalUrl: (url) => ipcRenderer.invoke('shell:open-external', url),
  onDataChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('data:changed', listener);
    return () => ipcRenderer.removeListener('data:changed', listener);
  },
  onSettingsChanged: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, settings: AppSettings) => callback(settings);
    ipcRenderer.on('settings:changed', listener);
    return () => ipcRenderer.removeListener('settings:changed', listener);
  },
  onDockStateChanged: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, state: DockState) => callback(state);
    ipcRenderer.on('window:dock-state', listener);
    return () => ipcRenderer.removeListener('window:dock-state', listener);
  },
  onGoogleStatusChanged: (callback) => {
    const listener = (_e: Electron.IpcRendererEvent, status: GoogleSyncStatus) =>
      callback(status);
    ipcRenderer.on('google:status-changed', listener);
    return () => ipcRenderer.removeListener('google:status-changed', listener);
  }
};

contextBridge.exposeInMainWorld('stickerApi', api);
