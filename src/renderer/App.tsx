import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  ExternalLink,
  FolderOpen,
  Magnet,
  Minus,
  Palette,
  Pin,
  Sparkles,
  Trash2
} from 'lucide-react';
import {
  AppSettings,
  DailyRecord,
  DateMarker,
  GoogleScheduleEvent,
  GoogleSyncStatus,
  WeeklyRecord
} from '../shared/types';
import { addDays, getIsoWeekId, getTodayDate, parseDate } from '../shared/dateUtils';
import { CalendarDrawer } from './components/CalendarDrawer';
import { GoogleSyncPanel } from './components/GoogleSyncPanel';
import type { DockState } from '../main/edgeDock';

type TabKey = 'tasks' | 'daily' | 'weekly';

const WEEKDAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const BG_PRESETS = [
  { name: '深炭黑', hex: '#14161c' },
  { name: '午夜蓝', hex: '#131d2e' },
  { name: '森墨绿', hex: '#12221e' },
  { name: '暖咖棕', hex: '#231d19' },
  { name: '柔光白', hex: '#f8fafc' },
  { name: '浅米黄', hex: '#fef9e7' }
];

const ICON_PRESETS = [
  { name: '天蓝', hex: '#60a5fa' },
  { name: '薄荷绿', hex: '#34d399' },
  { name: '暖琥珀', hex: '#fbbf24' },
  { name: '珊瑚粉', hex: '#f472b6' },
  { name: '丁香紫', hex: '#a78bfa' },
  { name: '石墨灰', hex: '#475569' }
];

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255
  };
}

function isLightColor(hex: string): boolean {
  const { r, g, b } = hexToRgb(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62;
}

function formatDisplayDate(dateStr: string): { label: string; weekday: string } {
  const d = parseDate(dateStr);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return {
    label: `${m}月${day}日`,
    weekday: WEEKDAY_NAMES[d.getDay()]
  };
}

export const App: React.FC = () => {
  const [selectedDate, setSelectedDate] = useState<string>(getTodayDate());
  const [activeTab, setActiveTab] = useState<TabKey>('tasks');
  const [showCalendar, setShowCalendar] = useState(false);
  const [showAppearance, setShowAppearance] = useState(false);
  const [showGooglePanel, setShowGooglePanel] = useState(false);
  const [googleEvents, setGoogleEvents] = useState<GoogleScheduleEvent[]>([]);
  const [googleStatus, setGoogleStatus] = useState<GoogleSyncStatus>({
    connected: false,
    hasCredentials: false,
    syncing: false,
    calendars: [],
    visibleCalendarIds: [],
    targetCalendarId: 'primary'
  });

  const [daily, setDaily] = useState<DailyRecord>({
    date: selectedDate,
    tasks: [],
    summary: '',
    filePath: ''
  });
  const [weekly, setWeekly] = useState<WeeklyRecord>({
    weekId: getIsoWeekId(selectedDate),
    startDate: '',
    endDate: '',
    summary: '',
    filePath: ''
  });
  const [markers, setMarkers] = useState<DateMarker[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    alwaysOnTop: true,
    opacity: 0.84,
    bgColor: '#14161c',
    iconColor: '#60a5fa',
    edgeAutoHide: true
  });
  const [dockState, setDockState] = useState<DockState>({ edge: 'none', collapsed: false });

  // Inline creation via double-click on middle task area
  const [isCreatingTask, setIsCreatingTask] = useState(false);
  const [newTaskText, setNewTaskText] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingText, setEditingText] = useState('');
  const [dailyDraft, setDailyDraft] = useState('');
  const [weeklyDraft, setWeeklyDraft] = useState('');
  const [syncNotice, setSyncNotice] = useState<string>('已同步本地 Markdown');

  const dailySaveTimer = useRef<number | null>(null);
  const weeklySaveTimer = useRef<number | null>(null);
  const newTaskInputRef = useRef<HTMLInputElement | null>(null);
  const today = getTodayDate();
  const weekId = useMemo(() => getIsoWeekId(selectedDate), [selectedDate]);

  const loadAll = useCallback(async (date: string, wkId: string) => {
    const [d, w, m, gEvents] = await Promise.all([
      window.stickerApi.readDaily(date),
      window.stickerApi.readWeekly(wkId),
      window.stickerApi.listDateMarkers(),
      window.stickerApi.getGoogleEvents(date)
    ]);
    setDaily(d);
    setDailyDraft(d.summary);
    setWeekly(w);
    setWeeklyDraft(w.summary);
    setMarkers(m);
    setGoogleEvents(gEvents);
  }, []);

  useEffect(() => {
    loadAll(selectedDate, weekId);
  }, [selectedDate, weekId, loadAll]);

  useEffect(() => {
    window.stickerApi.getSettings().then(setSettings);
    window.stickerApi.getDockState().then(setDockState);
    window.stickerApi.getGoogleStatus().then(setGoogleStatus);

    const offData = window.stickerApi.onDataChanged(() => {
      loadAll(selectedDate, weekId);
      setSyncNotice('已同步外部变更');
    });
    const offSettings = window.stickerApi.onSettingsChanged(setSettings);
    const offDock = window.stickerApi.onDockStateChanged(setDockState);
    const offGoogle = window.stickerApi.onGoogleStatusChanged(setGoogleStatus);

    return () => {
      offData();
      offSettings();
      offDock();
      offGoogle();
    };
  }, [selectedDate, weekId, loadAll]);

  useEffect(() => {
    if (isCreatingTask) {
      newTaskInputRef.current?.focus();
    }
  }, [isCreatingTask]);

  const startInlineCreate = () => {
    setEditingIndex(null);
    setIsCreatingTask(true);
    setNewTaskText('');
  };

  const commitInlineCreate = async () => {
    const text = newTaskText.trim();
    setIsCreatingTask(false);
    setNewTaskText('');
    if (!text) return;
    const updated = await window.stickerApi.addTask(selectedDate, text);
    setDaily(updated);
    setMarkers(await window.stickerApi.listDateMarkers());
    setSyncNotice('已保存待办');
  };

  const handleToggleTask = async (index: number) => {
    const updated = await window.stickerApi.toggleTask(selectedDate, index);
    setDaily(updated);
    setMarkers(await window.stickerApi.listDateMarkers());
  };

  const handleDeleteTask = async (index: number) => {
    const updated = await window.stickerApi.deleteTask(selectedDate, index);
    setDaily(updated);
    setMarkers(await window.stickerApi.listDateMarkers());
  };

  const commitTaskEdit = async (index: number) => {
    if (editingText.trim()) {
      const updated = await window.stickerApi.updateTask(selectedDate, index, editingText);
      setDaily(updated);
    }
    setEditingIndex(null);
    setEditingText('');
  };

  const handleCarryOver = async () => {
    const res = await window.stickerApi.carryOverPendingTasks(selectedDate, today);
    setSelectedDate(today);
    setSyncNotice(res.addedCount > 0 ? `已顺延 ${res.addedCount} 项到今天` : '无新增顺延任务');
  };

  const handleDailySummaryChange = (value: string) => {
    setDailyDraft(value);
    setSyncNotice('保存中...');
    if (dailySaveTimer.current) window.clearTimeout(dailySaveTimer.current);
    dailySaveTimer.current = window.setTimeout(async () => {
      const updated = await window.stickerApi.updateDailySummary(selectedDate, value);
      setDaily(updated);
      setMarkers(await window.stickerApi.listDateMarkers());
      setSyncNotice('日报已保存');
    }, 350);
  };

  const handleWeeklySummaryChange = (value: string) => {
    setWeeklyDraft(value);
    setSyncNotice('保存中...');
    if (weeklySaveTimer.current) window.clearTimeout(weeklySaveTimer.current);
    weeklySaveTimer.current = window.setTimeout(async () => {
      const updated = await window.stickerApi.writeWeekly(weekId, value);
      setWeekly(updated);
      setSyncNotice('周报已保存');
    }, 350);
  };

  const generateDailyDraftFromTasks = () => {
    const done = daily.tasks.filter((t) => t.completed);
    const todo = daily.tasks.filter((t) => !t.completed);
    const lines: string[] = [];
    if (done.length > 0) {
      lines.push('### 今日完成');
      done.forEach((t) => lines.push(`- ${t.text}`));
    }
    if (todo.length > 0) {
      if (lines.length > 0) lines.push('');
      lines.push('### 待跟进');
      todo.forEach((t) => lines.push(`- ${t.text}`));
    }
    if (lines.length === 0) {
      lines.push('今日暂无待办记录。');
    }
    handleDailySummaryChange(lines.join('\n'));
  };

  // Compute CSS custom properties for ultra-clear frosted glass & desaturated subtle glow
  const themeStyle = useMemo(() => {
    const bgHex = settings.bgColor || '#14161c';
    const iconHex = settings.iconColor || '#60a5fa';
    const alpha = Math.min(0.95, Math.max(0.05, settings.opacity ?? 0.28));
    const bgRgb = hexToRgb(bgHex);
    const iconRgb = hexToRgb(iconHex);
    const accentContrast = isLightColor(iconHex) ? '#0b1220' : '#ffffff';

    // Desaturate ambient glow by blending 30% icon tint with 70% soft neutral light
    const glowR = Math.round(iconRgb.r * 0.3 + 225 * 0.7);
    const glowG = Math.round(iconRgb.g * 0.3 + 230 * 0.7);
    const glowB = Math.round(iconRgb.b * 0.3 + 240 * 0.7);

    return {
      '--bg-surface': `rgba(${bgRgb.r}, ${bgRgb.g}, ${bgRgb.b}, ${alpha})`,
      '--icon-color': iconHex,
      '--icon-soft': `rgba(${iconRgb.r}, ${iconRgb.g}, ${iconRgb.b}, 0.14)`,
      '--icon-glow': `rgba(${glowR}, ${glowG}, ${glowB}, 0.075)`,
      '--icon-glow-subtle': `rgba(${glowR}, ${glowG}, ${glowB}, 0.038)`,
      '--accent-contrast': accentContrast
    } as React.CSSProperties;
  }, [settings.bgColor, settings.iconColor, settings.opacity]);

  const lightTheme = useMemo(
    () => isLightColor(settings.bgColor || '#14161c'),
    [settings.bgColor]
  );

  const { label: dateLabel, weekday } = formatDisplayDate(selectedDate);
  const completedCount = daily.tasks.filter((t) => t.completed).length;
  const totalCount = daily.tasks.length;
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const hasPendingInPast = selectedDate < today && daily.tasks.some((t) => !t.completed);

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.screenX;
    const startY = e.screenY;
    const startW = window.outerWidth;
    const startH = window.outerHeight;

    const onMove = (ev: MouseEvent) => {
      const nextW = startW + (ev.screenX - startX);
      const nextH = startH + (ev.screenY - startY);
      window.stickerApi.resizeWindow(nextW, nextH);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  if (dockState.collapsed) {
    return (
      <div
        className={`sticker-shell collapsed ${lightTheme ? 'light-theme' : ''}`}
        style={themeStyle}
        title="滑入展开便签"
      />
    );
  }

  return (
    <div className={`sticker-shell ${lightTheme ? 'light-theme' : ''}`} style={themeStyle}>
      {/* Top Drag Bar */}
      <div className="titlebar">
        <div className="title-left">
          <button
            className="nav-arrow-btn"
            onClick={() => setSelectedDate((d) => addDays(d, -1))}
            title="前一天"
          >
            <ChevronLeft size={14} />
          </button>
          <span className="date-heading">{dateLabel}</span>
          <span className="weekday-badge">{weekday}</span>
          <button
            className="nav-arrow-btn"
            onClick={() => setSelectedDate((d) => addDays(d, 1))}
            title="后一天"
          >
            <ChevronRight size={14} />
          </button>
          {selectedDate !== today && (
            <button
              className="today-pill"
              onClick={() => setSelectedDate(today)}
              title="回到今天"
            >
              今天
            </button>
          )}
        </div>

        <div className="title-actions">
          <button
            className={`icon-btn ${showCalendar ? 'active' : ''}`}
            onClick={() => {
              setShowCalendar((v) => !v);
              setShowAppearance(false);
              setShowGooglePanel(false);
            }}
            title="展开/收起日历"
          >
            <Calendar size={14} />
          </button>
          <button
            className={`icon-btn google-trigger-btn ${showGooglePanel ? 'active' : ''}`}
            onClick={() => {
              setShowGooglePanel((v) => !v);
              setShowAppearance(false);
              setShowCalendar(false);
            }}
            title={
              googleStatus.connected
                ? googleStatus.syncing
                  ? 'Google 日历同步中...'
                  : 'Google 日历已连接（点击管理或同步）'
                : '连接 Google 日历同步待办'
            }
          >
            <Cloud size={14} className={googleStatus.syncing ? 'pulse-icon' : ''} />
            {googleStatus.connected && <span className="google-btn-dot" />}
          </button>
          <button
            className={`icon-btn ${settings.alwaysOnTop ? 'active' : ''}`}
            onClick={() => window.stickerApi.updateSettings({ alwaysOnTop: !settings.alwaysOnTop })}
            title={settings.alwaysOnTop ? '取消置顶' : '总是置顶'}
          >
            <Pin size={14} />
          </button>
          <button
            className={`icon-btn ${settings.edgeAutoHide ? 'active' : ''}`}
            onClick={() =>
              window.stickerApi.updateSettings({ edgeAutoHide: !settings.edgeAutoHide })
            }
            title={settings.edgeAutoHide ? '关闭贴边自动隐藏' : '开启贴边自动隐藏（拖至屏幕边缘生效）'}
          >
            <Magnet size={14} />
          </button>
          <button
            className={`icon-btn ${showAppearance ? 'active' : ''}`}
            onClick={() => {
              setShowAppearance((v) => !v);
              setShowGooglePanel(false);
              setShowCalendar(false);
            }}
            title="外观设置（背景透明度 / 背景色 / 图标色）"
          >
            <Palette size={14} />
          </button>
          <button
            className="icon-btn"
            onClick={() => window.stickerApi.openDataDir()}
            title="打开 Markdown 日志目录"
          >
            <FolderOpen size={14} />
          </button>
          <button
            className="icon-btn"
            onClick={() => window.stickerApi.hideWindow()}
            title="隐藏到系统托盘 (Ctrl+Shift+S)"
          >
            <Minus size={14} />
          </button>
        </div>
      </div>

      {/* Appearance Panel (Background Opacity + Background Color + Icon Color) */}
      {showAppearance && (
        <div className="appearance-panel">
          <div className="appearance-row">
            <span className="appearance-label">背景透明</span>
            <input
              type="range"
              min={0.05}
              max={0.95}
              step={0.03}
              value={settings.opacity}
              onChange={(e) =>
                window.stickerApi.updateSettings({ opacity: parseFloat(e.target.value) })
              }
            />
            <span className="appearance-value">{Math.round(settings.opacity * 100)}%</span>
          </div>

          <div className="appearance-row">
            <span className="appearance-label">背景颜色</span>
            <div className="swatch-group">
              {BG_PRESETS.map((c) => (
                <button
                  key={c.hex}
                  className={`color-swatch ${settings.bgColor?.toLowerCase() === c.hex ? 'selected' : ''}`}
                  style={{ background: c.hex }}
                  title={c.name}
                  onClick={() => window.stickerApi.updateSettings({ bgColor: c.hex })}
                />
              ))}
              <label className="color-picker-wrap" title="自定义背景颜色">
                +
                <input
                  type="color"
                  value={settings.bgColor || '#14161c'}
                  onChange={(e) => window.stickerApi.updateSettings({ bgColor: e.target.value })}
                />
              </label>
            </div>
          </div>

          <div className="appearance-row">
            <span className="appearance-label">图标颜色</span>
            <div className="swatch-group">
              {ICON_PRESETS.map((c) => (
                <button
                  key={c.hex}
                  className={`color-swatch ${settings.iconColor?.toLowerCase() === c.hex ? 'selected' : ''}`}
                  style={{ background: c.hex }}
                  title={c.name}
                  onClick={() => window.stickerApi.updateSettings({ iconColor: c.hex })}
                />
              ))}
              <label className="color-picker-wrap" title="自定义图标颜色">
                +
                <input
                  type="color"
                  value={settings.iconColor || '#60a5fa'}
                  onChange={(e) => window.stickerApi.updateSettings({ iconColor: e.target.value })}
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Google Calendar Sync Panel */}
      {showGooglePanel && (
        <GoogleSyncPanel status={googleStatus} onStatusChange={setGoogleStatus} />
      )}

      {/* Expandable Calendar */}
      {showCalendar && (
        <CalendarDrawer
          selectedDate={selectedDate}
          markers={markers}
          onSelectDate={(d) => setSelectedDate(d)}
        />
      )}

      {/* Mode Tabs */}
      <div className="tabs-row">
        <button
          className={`tab-btn ${activeTab === 'tasks' ? 'active' : ''}`}
          onClick={() => setActiveTab('tasks')}
        >
          待办
          {totalCount > 0 && (
            <span className="tab-count">
              {completedCount}/{totalCount}
            </span>
          )}
        </button>
        <button
          className={`tab-btn ${activeTab === 'daily' ? 'active' : ''}`}
          onClick={() => setActiveTab('daily')}
        >
          日报
        </button>
        <button
          className={`tab-btn ${activeTab === 'weekly' ? 'active' : ''}`}
          onClick={() => setActiveTab('weekly')}
        >
          周报
        </button>
      </div>

      {/* Main Panel */}
      <div className="content-area">
        {activeTab === 'tasks' && (
          <>
            {(totalCount > 0 || hasPendingInPast) && (
              <div className="progress-row">
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
                <span className="progress-label">{progressPct}%</span>
                {hasPendingInPast && (
                  <button className="carry-btn" onClick={handleCarryOver}>
                    顺延未完成到今天
                  </button>
                )}
              </div>
            )}

            {googleEvents.length > 0 && (
              <div className="google-schedule-strip">
                {googleEvents.map((ev) => (
                  <button
                    key={`${ev.calendarId}-${ev.id}-${ev.startTime || 'all'}`}
                    type="button"
                    className="google-schedule-item"
                    onClick={() => {
                      if (ev.htmlLink) {
                        void window.stickerApi.openExternalUrl(ev.htmlLink);
                      }
                    }}
                    title={`${ev.calendarSummary} · ${ev.isAllDay ? '全天' : `${ev.startTime || ''}${ev.endTime ? `-${ev.endTime}` : ''}`}`}
                  >
                    <span
                      className="google-schedule-dot"
                      style={{ background: ev.backgroundColor || 'var(--icon-color)' }}
                    />
                    <span className="google-schedule-time">
                      {ev.isAllDay ? '全天' : ev.startTime}
                    </span>
                    <span className="google-schedule-title">{ev.summary}</span>
                    {ev.htmlLink && <ExternalLink size={10} className="google-schedule-ext" />}
                  </button>
                ))}
              </div>
            )}

            <div
              className="task-list"
              onDoubleClick={startInlineCreate}
              title="双击空白处添加待办"
            >
              {daily.tasks.length === 0 && !isCreatingTask ? (
                <div className="empty-state">
                  <span>{selectedDate === today ? '今天还没有待办事项' : '这一天没有记录待办'}</span>
                  <span className="empty-hint">双击此处快速添加待办，或让 AI 通过 MCP 写入</span>
                </div>
              ) : (
                <>
                  {daily.tasks.map((task, idx) => (
                    <div
                      key={`${task.id}-${idx}`}
                      className="task-item"
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <button
                        className={`task-checkbox ${task.completed ? 'checked' : ''}`}
                        onClick={() => handleToggleTask(idx)}
                        title={task.completed ? '标记为未完成' : '打勾完成'}
                      >
                        {task.completed && <Check size={12} strokeWidth={3} />}
                      </button>

                      {editingIndex === idx ? (
                        <input
                          className="task-edit-input"
                          value={editingText}
                          autoFocus
                          onChange={(e) => setEditingText(e.target.value)}
                          onBlur={() => commitTaskEdit(idx)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitTaskEdit(idx);
                            if (e.key === 'Escape') {
                              setEditingIndex(null);
                              setEditingText('');
                            }
                          }}
                        />
                      ) : (
                        <span
                          className={`task-text ${task.completed ? 'completed' : ''}`}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setIsCreatingTask(false);
                            setEditingIndex(idx);
                            setEditingText(task.text);
                          }}
                          title="双击编辑"
                        >
                          {task.text}
                        </span>
                      )}

                      <button
                        className="task-delete"
                        onClick={() => handleDeleteTask(idx)}
                        title="删除"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}

                  {isCreatingTask && (
                    <div
                      className="task-item creating"
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <span className="task-checkbox placeholder" />
                      <input
                        ref={newTaskInputRef}
                        className="task-edit-input"
                        placeholder="输入待办内容，回车保存 / Esc 取消..."
                        value={newTaskText}
                        onChange={(e) => setNewTaskText(e.target.value)}
                        onBlur={commitInlineCreate}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitInlineCreate();
                          }
                          if (e.key === 'Escape') {
                            setIsCreatingTask(false);
                            setNewTaskText('');
                          }
                        }}
                      />
                    </div>
                  )}

                  <div className="double-click-spacer" />
                </>
              )}
            </div>
          </>
        )}

        {activeTab === 'daily' && (
          <div className="log-panel">
            <div className="log-meta">
              <span>{selectedDate} 每日总结</span>
              <button
                className="log-action-btn"
                onClick={generateDailyDraftFromTasks}
                title="根据当前待办生成总结草稿"
              >
                <Sparkles size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} />
                从待办生成草稿
              </button>
            </div>
            <textarea
              className="log-textarea"
              value={dailyDraft}
              onChange={(e) => handleDailySummaryChange(e.target.value)}
              placeholder="记录今天的工作总结，或直接让 Antigravity / Codex 通过 MCP 帮你自动汇总写入..."
            />
          </div>
        )}

        {activeTab === 'weekly' && (
          <div className="log-panel">
            <div className="log-meta">
              <span>
                {weekly.weekId}（{weekly.startDate.slice(5)} ~ {weekly.endDate.slice(5)}）
              </span>
            </div>
            <textarea
              className="log-textarea"
              value={weeklyDraft}
              onChange={(e) => handleWeeklySummaryChange(e.target.value)}
              placeholder="记录本周工作日志，或直接让 Antigravity / Codex 读取本周日报并生成周报..."
            />
          </div>
        )}
      </div>

      <div
        className="resize-handle"
        onMouseDown={handleResizeStart}
        title="拖动调整便签大小"
      />
    </div>
  );
};
