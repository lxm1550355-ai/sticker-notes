export interface TaskItem {
  id: string;
  text: string;
  completed: boolean;
}

export interface DailyRecord {
  date: string; // YYYY-MM-DD
  tasks: TaskItem[];
  summary: string;
  filePath: string;
}

export interface WeeklyRecord {
  weekId: string; // YYYY-Www
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  summary: string;
  filePath: string;
}

export interface DateMarker {
  date: string;
  totalTasks: number;
  completedTasks: number;
  hasSummary: boolean;
}

export interface AppSettings {
  alwaysOnTop: boolean;
  opacity: number; // 0.1 - 1.0 (background alpha only)
  bgColor: string; // hex color e.g. #14161c
  iconColor: string; // hex color e.g. #60a5fa
  edgeAutoHide: boolean;
  bounds?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}
