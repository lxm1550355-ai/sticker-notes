import fs from 'node:fs';
import path from 'node:path';
import { addDays, enumerateDates, getTodayDate } from '../shared/dateUtils';
import { MarkdownStorage } from '../shared/storage';
import {
  GoogleCalendarEntry,
  GoogleScheduleEvent,
  GoogleSyncStatus
} from '../shared/types';
import { GoogleAuthManager } from './googleAuth';

const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';
const SYNC_PAST_DAYS = 14;
const SYNC_FUTURE_DAYS = 45;

interface TaskLink {
  date: string;
  text: string;
  completed: boolean;
  googleEventId: string;
  calendarId: string;
}

interface PersistedSyncState {
  calendars: GoogleCalendarEntry[];
  visibleCalendarIds: string[];
  targetCalendarId: string;
  taskLinks: TaskLink[];
  cachedEvents: Record<string, GoogleScheduleEvent[]>;
  lastSyncedAt?: string;
}

interface RawGoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  htmlLink?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  extendedProperties?: {
    private?: Record<string, string>;
    shared?: Record<string, string>;
  };
}

const DEFAULT_STATE: PersistedSyncState = {
  calendars: [],
  visibleCalendarIds: [],
  targetCalendarId: 'primary',
  taskLinks: [],
  cachedEvents: {}
};

function formatLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatLocalTime(d: Date): string {
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function formatTaskSummary(text: string, completed: boolean): string {
  const clean = text.replace(/^✓\s*/, '').trim();
  return completed ? `✓ ${clean}` : clean;
}

function parseTaskSummary(summary: string | undefined, privateProps?: Record<string, string>): {
  text: string;
  completed: boolean;
} {
  const raw = (summary || '').trim();
  const hasPrefix = /^✓\s*/.test(raw);
  const completed =
    privateProps?.stickerCompleted !== undefined
      ? privateProps.stickerCompleted === 'true'
      : hasPrefix;
  const text = raw.replace(/^✓\s*/, '').trim();
  return { text, completed };
}

function isWritableCalendar(cal: GoogleCalendarEntry): boolean {
  return cal.accessRole === 'owner' || cal.accessRole === 'writer';
}

export class GoogleCalendarSync {
  private readonly statePath: string;
  private readonly auth: GoogleAuthManager;
  private readonly storage: MarkdownStorage;
  private readonly onStatusChanged: (status: GoogleSyncStatus) => void;
  private readonly onDataChanged: () => void;

  private state: PersistedSyncState;
  private syncing = false;
  private lastError?: string;
  private syncPromise: Promise<GoogleSyncStatus> | null = null;

  constructor(
    dataDir: string,
    auth: GoogleAuthManager,
    storage: MarkdownStorage,
    callbacks: {
      onStatusChanged: (status: GoogleSyncStatus) => void;
      onDataChanged: () => void;
    }
  ) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.statePath = path.join(dataDir, 'google-sync.json');
    this.auth = auth;
    this.storage = storage;
    this.onStatusChanged = callbacks.onStatusChanged;
    this.onDataChanged = callbacks.onDataChanged;
    this.state = this.loadState();
  }

  private loadState(): PersistedSyncState {
    try {
      if (fs.existsSync(this.statePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf-8')) as Partial<PersistedSyncState>;
        return {
          calendars: Array.isArray(parsed.calendars) ? parsed.calendars : [],
          visibleCalendarIds: Array.isArray(parsed.visibleCalendarIds)
            ? parsed.visibleCalendarIds
            : [],
          targetCalendarId: parsed.targetCalendarId || 'primary',
          taskLinks: Array.isArray(parsed.taskLinks) ? parsed.taskLinks : [],
          cachedEvents:
            parsed.cachedEvents && typeof parsed.cachedEvents === 'object'
              ? parsed.cachedEvents
              : {},
          lastSyncedAt: parsed.lastSyncedAt
        };
      }
    } catch {
      // ignore corrupted cache and start clean
    }
    return { ...DEFAULT_STATE };
  }

  private saveState(): void {
    try {
      fs.writeFileSync(this.statePath, JSON.stringify(this.state, null, 2), 'utf-8');
    } catch {
      // ignore write error
    }
  }

  public getStatus(): GoogleSyncStatus {
    const creds = this.auth.getCredentialsInfo();
    return {
      connected: this.auth.isConnected(),
      hasCredentials: creds.hasCredentials,
      clientIdPreview: creds.clientIdPreview,
      syncing: this.syncing,
      lastSyncedAt: this.state.lastSyncedAt,
      lastError: this.lastError,
      calendars: this.state.calendars,
      visibleCalendarIds: this.state.visibleCalendarIds,
      targetCalendarId: this.state.targetCalendarId
    };
  }

  private emitStatus(): void {
    this.onStatusChanged(this.getStatus());
  }

  public getEventsForDate(date: string): GoogleScheduleEvent[] {
    if (!this.auth.isConnected()) return [];
    const list = this.state.cachedEvents[date] ?? [];
    const visibleSet = new Set(this.state.visibleCalendarIds);
    return list.filter((e) => visibleSet.size === 0 || visibleSet.has(e.calendarId));
  }

  public saveCredentials(clientId: string, clientSecret: string): GoogleSyncStatus {
    this.auth.saveCredentials(clientId, clientSecret);
    this.lastError = undefined;
    this.emitStatus();
    return this.getStatus();
  }

  public async connect(onFocusWindow?: () => void): Promise<GoogleSyncStatus> {
    this.lastError = undefined;
    this.emitStatus();
    try {
      await this.auth.connect(onFocusWindow);
      this.emitStatus();
      return await this.syncNow();
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emitStatus();
      throw err;
    }
  }

  public disconnect(): GoogleSyncStatus {
    this.auth.cancelPendingAuth();
    this.auth.clearTokens();
    this.state = {
      calendars: [],
      visibleCalendarIds: [],
      targetCalendarId: 'primary',
      taskLinks: [],
      cachedEvents: {},
      lastSyncedAt: undefined
    };
    this.lastError = undefined;
    this.saveState();
    this.emitStatus();
    this.onDataChanged();
    return this.getStatus();
  }

  public updatePreferences(patch: {
    visibleCalendarIds?: string[];
    targetCalendarId?: string;
  }): GoogleSyncStatus {
    if (patch.visibleCalendarIds) {
      this.state.visibleCalendarIds = Array.from(new Set(patch.visibleCalendarIds));
    }
    if (patch.targetCalendarId) {
      this.state.targetCalendarId = patch.targetCalendarId;
    }
    this.saveState();
    this.emitStatus();
    this.onDataChanged();
    return this.getStatus();
  }

  public shouldAutoSyncOnFocus(): boolean {
    if (!this.auth.isConnected() || this.syncing) return false;
    if (!this.state.lastSyncedAt) return true;
    const elapsed = Date.now() - new Date(this.state.lastSyncedAt).getTime();
    return elapsed > 5 * 60 * 1000;
  }

  public async syncNow(): Promise<GoogleSyncStatus> {
    if (!this.auth.isConnected()) {
      return this.getStatus();
    }
    if (this.syncPromise) {
      return this.syncPromise;
    }

    this.syncing = true;
    this.lastError = undefined;
    this.emitStatus();

    this.syncPromise = this.runFullSync()
      .then(() => {
        this.state.lastSyncedAt = new Date().toISOString();
        this.lastError = undefined;
        this.saveState();
        return this.getStatus();
      })
      .catch((err) => {
        this.lastError = err instanceof Error ? err.message : String(err);
        return this.getStatus();
      })
      .finally(() => {
        this.syncing = false;
        this.syncPromise = null;
        this.emitStatus();
      });

    return this.syncPromise;
  }

  private async runFullSync(): Promise<void> {
    const token = await this.auth.getValidAccessToken();
    const calendars = await this.fetchCalendars(token);
    this.state.calendars = calendars;

    const calIdSet = new Set(calendars.map((c) => c.id));
    if (this.state.visibleCalendarIds.length === 0) {
      const primary = calendars.find((c) => c.primary);
      this.state.visibleCalendarIds = primary
        ? [primary.id]
        : calendars.slice(0, 3).map((c) => c.id);
    } else {
      this.state.visibleCalendarIds = this.state.visibleCalendarIds.filter((id) =>
        calIdSet.has(id)
      );
    }

    const writable = calendars.filter(isWritableCalendar);
    if (
      this.state.targetCalendarId === 'primary' ||
      !writable.some((c) => c.id === this.state.targetCalendarId)
    ) {
      const primaryWritable = writable.find((c) => c.primary) ?? writable[0];
      if (primaryWritable) {
        this.state.targetCalendarId = primaryWritable.id;
      }
    }

    const today = getTodayDate();
    const windowStart = addDays(today, -SYNC_PAST_DAYS);
    const windowEnd = addDays(today, SYNC_FUTURE_DAYS);
    const timeMin = new Date(`${windowStart}T00:00:00`).toISOString();
    const timeMax = new Date(`${addDays(windowEnd, 1)}T00:00:00`).toISOString();

    const fetchIds = new Set<string>(this.state.visibleCalendarIds);
    if (this.state.targetCalendarId) {
      fetchIds.add(this.state.targetCalendarId);
    }

    const calMap = new Map(calendars.map((c) => [c.id, c]));
    const nextCachedEvents: Record<string, GoogleScheduleEvent[]> = {};
    const remoteTaskEvents = new Map<
      string,
      {
        eventId: string;
        calendarId: string;
        date: string;
        text: string;
        completed: boolean;
      }
    >();

    for (const calId of fetchIds) {
      const calInfo = calMap.get(calId);
      const events = await this.fetchCalendarEvents(token, calId, timeMin, timeMax);

      for (const ev of events) {
        if (!ev.id || ev.status === 'cancelled') continue;
        const priv = ev.extendedProperties?.private;
        if (priv?.stickerSource === 'sticker-notes') {
          const eventDate =
            ev.start?.date || (ev.start?.dateTime ? formatLocalDate(new Date(ev.start.dateTime)) : null);
          if (!eventDate) continue;
          const parsed = parseTaskSummary(ev.summary, priv);
          if (!parsed.text) continue;
          remoteTaskEvents.set(`${calId}::${ev.id}`, {
            eventId: ev.id,
            calendarId: calId,
            date: eventDate,
            text: parsed.text,
            completed: parsed.completed
          });
          continue;
        }

        // Normal Google Calendar event -> cache for visible calendars
        if (this.state.visibleCalendarIds.includes(calId)) {
          this.appendScheduleEvent(nextCachedEvents, ev, calId, calInfo);
        }
      }
    }

    // Sort cached events per day (all-day first, then chronological by startTime)
    for (const dateKey of Object.keys(nextCachedEvents)) {
      nextCachedEvents[dateKey].sort((a, b) => {
        if (a.isAllDay !== b.isAllDay) return a.isAllDay ? -1 : 1;
        return (a.startTime || '').localeCompare(b.startTime || '');
      });
    }
    this.state.cachedEvents = nextCachedEvents;

    // Two-way merge for Sticker tasks within [windowStart, windowEnd]
    const localMutated = await this.reconcileTasks(token, windowStart, windowEnd, remoteTaskEvents);
    this.saveState();
    this.onDataChanged();
    if (localMutated) {
      // notify already emitted via onDataChanged
    }
  }

  private appendScheduleEvent(
    bucket: Record<string, GoogleScheduleEvent[]>,
    ev: RawGoogleEvent,
    calId: string,
    calInfo?: GoogleCalendarEntry
  ): void {
    const title = (ev.summary || '(无标题日程)').trim();
    const calName = calInfo?.summary || 'Google 日历';
    const bgColor = calInfo?.backgroundColor;

    if (ev.start?.date) {
      // Google all-day end.date is exclusive
      const startDate = ev.start.date;
      const exclusiveEnd = ev.end?.date || addDays(startDate, 1);
      const inclusiveEnd = addDays(exclusiveEnd, -1);
      const dates =
        inclusiveEnd >= startDate ? enumerateDates(startDate, inclusiveEnd) : [startDate];

      for (const d of dates) {
        if (!bucket[d]) bucket[d] = [];
        bucket[d].push({
          id: ev.id,
          calendarId: calId,
          calendarSummary: calName,
          backgroundColor: bgColor,
          summary: title,
          date: d,
          isAllDay: true,
          htmlLink: ev.htmlLink
        });
      }
      return;
    }

    if (ev.start?.dateTime) {
      const startObj = new Date(ev.start.dateTime);
      const endObj = ev.end?.dateTime ? new Date(ev.end.dateTime) : null;
      const d = formatLocalDate(startObj);
      if (!bucket[d]) bucket[d] = [];
      bucket[d].push({
        id: ev.id,
        calendarId: calId,
        calendarSummary: calName,
        backgroundColor: bgColor,
        summary: title,
        date: d,
        startTime: formatLocalTime(startObj),
        endTime: endObj ? formatLocalTime(endObj) : undefined,
        isAllDay: false,
        htmlLink: ev.htmlLink
      });
    }
  }

  private async reconcileTasks(
    token: string,
    windowStart: string,
    windowEnd: string,
    remoteMap: Map<
      string,
      { eventId: string; calendarId: string; date: string; text: string; completed: boolean }
    >
  ): Promise<boolean> {
    let localMutated = false;
    const inWindow = (d: string) => d >= windowStart && d <= windowEnd;
    const nextLinks: TaskLink[] = [];
    const handledRemoteKeys = new Set<string>();

    // Step 1: Process existing links
    for (const link of this.state.taskLinks) {
      if (!inWindow(link.date)) {
        nextLinks.push(link);
        continue;
      }

      const key = `${link.calendarId}::${link.googleEventId}`;
      const remote = remoteMap.get(key);
      const daily = this.storage.readDaily(link.date);
      const localIdx = daily.tasks.findIndex((t) => t.text.trim() === link.text.trim());

      if (remote && localIdx >= 0) {
        handledRemoteKeys.add(key);
        const localTask = daily.tasks[localIdx];
        const localChanged = localTask.completed !== link.completed;
        const remoteChanged =
          remote.text !== link.text ||
          remote.completed !== link.completed ||
          remote.date !== link.date;

        if (remoteChanged && !localChanged) {
          // Remote changed -> apply to local
          if (remote.date === link.date) {
            daily.tasks[localIdx] = {
              ...localTask,
              text: remote.text,
              completed: remote.completed
            };
            this.storage.writeDaily(daily);
            localMutated = true;
          } else {
            // Moved to another day in Google Calendar
            daily.tasks.splice(localIdx, 1);
            this.storage.writeDaily(daily);
            const targetDaily = this.storage.readDaily(remote.date);
            targetDaily.tasks.push({
              id: String(targetDaily.tasks.length),
              text: remote.text,
              completed: remote.completed
            });
            this.storage.writeDaily(targetDaily);
            localMutated = true;
          }
          nextLinks.push({
            ...link,
            date: remote.date,
            text: remote.text,
            completed: remote.completed
          });
        } else if (localChanged && !remoteChanged) {
          // Local changed (e.g. via MCP / external editor) -> push to remote
          await this.patchTaskEvent(
            token,
            link.calendarId,
            link.googleEventId,
            link.date,
            localTask.text,
            localTask.completed
          );
          nextLinks.push({ ...link, completed: localTask.completed });
        } else {
          // Unchanged or both changed (keep local & push to stay consistent)
          if (localTask.completed !== remote.completed || localTask.text !== remote.text) {
            await this.patchTaskEvent(
              token,
              link.calendarId,
              link.googleEventId,
              link.date,
              localTask.text,
              localTask.completed
            );
          }
          nextLinks.push({
            ...link,
            text: localTask.text,
            completed: localTask.completed
          });
        }
      } else if (remote && localIdx < 0) {
        // Deleted locally (e.g. via MCP or editor) -> delete on Google
        handledRemoteKeys.add(key);
        await this.deleteRemoteEvent(token, link.calendarId, link.googleEventId);
      } else if (!remote && localIdx >= 0) {
        // Deleted on Google Calendar -> remove locally
        daily.tasks.splice(localIdx, 1);
        this.storage.writeDaily(daily);
        localMutated = true;
      }
      // If neither exists, simply drop the link
    }

    // Step 2: New remote Sticker tasks not in links -> pull into local Markdown
    for (const [key, remote] of remoteMap.entries()) {
      if (handledRemoteKeys.has(key)) continue;
      if (!inWindow(remote.date)) continue;

      const daily = this.storage.readDaily(remote.date);
      const existingIdx = daily.tasks.findIndex((t) => t.text.trim() === remote.text.trim());
      if (existingIdx < 0) {
        daily.tasks.push({
          id: String(daily.tasks.length),
          text: remote.text,
          completed: remote.completed
        });
        this.storage.writeDaily(daily);
        localMutated = true;
      }
      nextLinks.push({
        date: remote.date,
        text: remote.text,
        completed: existingIdx >= 0 ? daily.tasks[existingIdx].completed : remote.completed,
        googleEventId: remote.eventId,
        calendarId: remote.calendarId
      });
    }

    // Step 3: Local unlinked tasks within window -> push to target Google Calendar
    const targetCalId = this.state.targetCalendarId || 'primary';
    const localLogs = this.storage.getRangeLogs(windowStart, windowEnd);
    for (const rec of localLogs) {
      for (const task of rec.tasks) {
        const cleanText = task.text.trim();
        if (!cleanText) continue;
        const alreadyLinked = nextLinks.some(
          (l) => l.date === rec.date && l.text.trim() === cleanText
        );
        if (alreadyLinked) continue;

        const createdId = await this.createTaskEvent(
          token,
          targetCalId,
          rec.date,
          cleanText,
          task.completed
        );
        if (createdId) {
          nextLinks.push({
            date: rec.date,
            text: cleanText,
            completed: task.completed,
            googleEventId: createdId,
            calendarId: targetCalId
          });
        }
      }
    }

    this.state.taskLinks = nextLinks;
    return localMutated;
  }

  // ---------------------------------------------------------------------------
  // Real-time local mutation push hooks (fire-and-forget safe)
  // ---------------------------------------------------------------------------

  public pushTaskAdded(date: string, text: string): void {
    if (!this.auth.isConnected()) return;
    const clean = text.trim();
    if (!clean) return;
    void this.safePush(async () => {
      const token = await this.auth.getValidAccessToken();
      const calId = this.state.targetCalendarId || 'primary';
      const eventId = await this.createTaskEvent(token, calId, date, clean, false);
      if (eventId) {
        this.state.taskLinks.push({
          date,
          text: clean,
          completed: false,
          googleEventId: eventId,
          calendarId: calId
        });
        this.saveState();
      }
    });
  }

  public pushTaskToggled(date: string, text: string, completed: boolean): void {
    if (!this.auth.isConnected()) return;
    const clean = text.trim();
    void this.safePush(async () => {
      const token = await this.auth.getValidAccessToken();
      const link = this.state.taskLinks.find((l) => l.date === date && l.text.trim() === clean);
      if (link) {
        await this.patchTaskEvent(token, link.calendarId, link.googleEventId, date, clean, completed);
        link.completed = completed;
        this.saveState();
      } else {
        const calId = this.state.targetCalendarId || 'primary';
        const eventId = await this.createTaskEvent(token, calId, date, clean, completed);
        if (eventId) {
          this.state.taskLinks.push({
            date,
            text: clean,
            completed,
            googleEventId: eventId,
            calendarId: calId
          });
          this.saveState();
        }
      }
    });
  }

  public pushTaskUpdated(
    date: string,
    oldText: string,
    newText: string,
    completed: boolean
  ): void {
    if (!this.auth.isConnected()) return;
    const cleanOld = oldText.trim();
    const cleanNew = newText.trim();
    if (!cleanNew) return;
    void this.safePush(async () => {
      const token = await this.auth.getValidAccessToken();
      const link = this.state.taskLinks.find((l) => l.date === date && l.text.trim() === cleanOld);
      if (link) {
        await this.patchTaskEvent(
          token,
          link.calendarId,
          link.googleEventId,
          date,
          cleanNew,
          completed
        );
        link.text = cleanNew;
        link.completed = completed;
        this.saveState();
      } else {
        const calId = this.state.targetCalendarId || 'primary';
        const eventId = await this.createTaskEvent(token, calId, date, cleanNew, completed);
        if (eventId) {
          this.state.taskLinks.push({
            date,
            text: cleanNew,
            completed,
            googleEventId: eventId,
            calendarId: calId
          });
          this.saveState();
        }
      }
    });
  }

  public pushTaskDeleted(date: string, text: string): void {
    if (!this.auth.isConnected()) return;
    const clean = text.trim();
    void this.safePush(async () => {
      const idx = this.state.taskLinks.findIndex((l) => l.date === date && l.text.trim() === clean);
      if (idx < 0) return;
      const [removed] = this.state.taskLinks.splice(idx, 1);
      this.saveState();
      const token = await this.auth.getValidAccessToken();
      await this.deleteRemoteEvent(token, removed.calendarId, removed.googleEventId);
    });
  }

  private async safePush(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      if (this.lastError) {
        this.lastError = undefined;
        this.emitStatus();
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emitStatus();
    }
  }

  // ---------------------------------------------------------------------------
  // Google Calendar REST API helpers
  // ---------------------------------------------------------------------------

  private async fetchCalendars(token: string): Promise<GoogleCalendarEntry[]> {
    const resp = await fetch(`${CALENDAR_API_BASE}/users/me/calendarList`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!resp.ok) {
      throw new Error(`获取 Google 日历列表失败 (${resp.status})`);
    }
    const data = (await resp.json()) as { items?: Array<Record<string, unknown>> };
    return (data.items ?? []).map((item) => ({
      id: String(item.id || ''),
      summary: String(item.summary || item.id || '未命名日历'),
      primary: Boolean(item.primary),
      accessRole: item.accessRole ? String(item.accessRole) : undefined,
      backgroundColor: item.backgroundColor ? String(item.backgroundColor) : undefined
    }));
  }

  private async fetchCalendarEvents(
    token: string,
    calendarId: string,
    timeMin: string,
    timeMax: string
  ): Promise<RawGoogleEvent[]> {
    const all: RawGoogleEvent[] = [];
    let pageToken: string | undefined;

    do {
      const url = new URL(
        `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`
      );
      url.searchParams.set('timeMin', timeMin);
      url.searchParams.set('timeMax', timeMax);
      url.searchParams.set('singleEvents', 'true');
      url.searchParams.set('orderBy', 'startTime');
      url.searchParams.set('maxResults', '2500');
      if (pageToken) url.searchParams.set('pageToken', pageToken);

      const resp = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!resp.ok) {
        throw new Error(`拉取日历事件失败 (${resp.status})`);
      }
      const data = (await resp.json()) as { items?: RawGoogleEvent[]; nextPageToken?: string };
      if (Array.isArray(data.items)) {
        all.push(...data.items);
      }
      pageToken = data.nextPageToken;
    } while (pageToken);

    return all;
  }

  private async createTaskEvent(
    token: string,
    calendarId: string,
    date: string,
    text: string,
    completed: boolean
  ): Promise<string | null> {
    const body = {
      summary: formatTaskSummary(text, completed),
      start: { date },
      end: { date: addDays(date, 1) },
      transparency: 'transparent',
      extendedProperties: {
        private: {
          stickerSource: 'sticker-notes',
          stickerCompleted: completed ? 'true' : 'false'
        }
      }
    };

    const resp = await fetch(
      `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      }
    );
    if (!resp.ok) {
      throw new Error(`推送待办到 Google 日历失败 (${resp.status})`);
    }
    const created = (await resp.json()) as { id?: string };
    return created.id ?? null;
  }

  private async patchTaskEvent(
    token: string,
    calendarId: string,
    eventId: string,
    date: string,
    text: string,
    completed: boolean
  ): Promise<void> {
    const body = {
      summary: formatTaskSummary(text, completed),
      start: { date },
      end: { date: addDays(date, 1) },
      extendedProperties: {
        private: {
          stickerSource: 'sticker-notes',
          stickerCompleted: completed ? 'true' : 'false'
        }
      }
    };

    const resp = await fetch(
      `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      }
    );
    if (!resp.ok && resp.status !== 404 && resp.status !== 410) {
      throw new Error(`更新 Google 日历待办失败 (${resp.status})`);
    }
  }

  private async deleteRemoteEvent(
    token: string,
    calendarId: string,
    eventId: string
  ): Promise<void> {
    const resp = await fetch(
      `${CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      }
    );
    if (!resp.ok && resp.status !== 404 && resp.status !== 410) {
      throw new Error(`删除 Google 日历待办失败 (${resp.status})`);
    }
  }
}
