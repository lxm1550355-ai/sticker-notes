import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DateMarker } from '../../shared/types';
import { formatDate, getTodayDate, parseDate } from '../../shared/dateUtils';

interface CalendarDrawerProps {
  selectedDate: string;
  markers: DateMarker[];
  onSelectDate: (date: string) => void;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

export const CalendarDrawer: React.FC<CalendarDrawerProps> = ({
  selectedDate,
  markers,
  onSelectDate
}) => {
  const initial = parseDate(selectedDate);
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth()); // 0-11
  const today = getTodayDate();

  const markerMap = useMemo(() => {
    const map = new Map<string, DateMarker>();
    for (const m of markers) {
      map.set(m.date, m);
    }
    return map;
  }, [markers]);

  const cells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const startWeekday = (firstDay.getDay() + 6) % 7; // Monday = 0
    const startDate = new Date(viewYear, viewMonth, 1 - startWeekday);

    const list: { dateStr: string; day: number; inMonth: boolean }[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      list.push({
        dateStr: formatDate(d),
        day: d.getDate(),
        inMonth: d.getMonth() === viewMonth
      });
    }
    return list;
  }, [viewYear, viewMonth]);

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div className="calendar-drawer">
      <div className="calendar-header">
        <button className="icon-btn" onClick={prevMonth} title="上个月">
          <ChevronLeft size={14} />
        </button>
        <span className="calendar-month">
          {viewYear} 年 {viewMonth + 1} 月
        </span>
        <button className="icon-btn" onClick={nextMonth} title="下个月">
          <ChevronRight size={14} />
        </button>
      </div>

      <div className="calendar-weekdays">
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="calendar-grid">
        {cells.map((cell) => {
          const marker = markerMap.get(cell.dateStr);
          let dotClass = '';
          if (marker) {
            if (marker.totalTasks > 0 && marker.completedTasks === marker.totalTasks) {
              dotClass = 'done';
            } else if (marker.totalTasks > 0) {
              dotClass = 'pending';
            } else if (marker.hasSummary) {
              dotClass = 'summary-only';
            }
          }

          return (
            <button
              key={cell.dateStr}
              className={[
                'calendar-day',
                !cell.inMonth ? 'other-month' : '',
                cell.dateStr === today ? 'is-today' : '',
                cell.dateStr === selectedDate ? 'is-selected' : ''
              ].join(' ')}
              onClick={() => onSelectDate(cell.dateStr)}
              title={
                marker
                  ? `${cell.dateStr} · 完成 ${marker.completedTasks}/${marker.totalTasks}${marker.hasSummary ? ' · 有日报' : ''}`
                  : cell.dateStr
              }
            >
              <span>{cell.day}</span>
              {dotClass && <span className={`day-dot ${dotClass}`} />}
            </button>
          );
        })}
      </div>
    </div>
  );
};
