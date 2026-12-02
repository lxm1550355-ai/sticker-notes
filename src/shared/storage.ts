import fs from 'node:fs';
import path from 'node:path';
import { DailyRecord, DateMarker, TaskItem, WeeklyRecord } from './types';
import { enumerateDates, getIsoWeekId, getTodayDate, getWeekDateRange, isValidDateStr } from './dateUtils';

export class MarkdownStorage {
  public readonly dataDir: string;
  public readonly dailyDir: string;
  public readonly weeklyDir: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.dailyDir = path.join(this.dataDir, 'daily');
    this.weeklyDir = path.join(this.dataDir, 'weekly');
    this.ensureDirs();
  }

  public ensureDirs(): void {
    fs.mkdirSync(this.dailyDir, { recursive: true });
    fs.mkdirSync(this.weeklyDir, { recursive: true });
  }

  public getDailyFilePath(date: string): string {
    if (!isValidDateStr(date)) {
      throw new Error(`Invalid date format: ${date}. Expected YYYY-MM-DD.`);
    }
    return path.join(this.dailyDir, `${date}.md`);
  }

  public getWeeklyFilePath(weekId: string): string {
    if (!/^\d{4}-W\d{2}$/.test(weekId)) {
      throw new Error(`Invalid weekId format: ${weekId}. Expected YYYY-Www.`);
    }
    return path.join(this.weeklyDir, `${weekId}.md`);
  }

  public readDaily(date: string = getTodayDate()): DailyRecord {
    const filePath = this.getDailyFilePath(date);
    if (!fs.existsSync(filePath)) {
      return { date, tasks: [], summary: '', filePath };
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    return this.parseDailyMarkdown(date, raw, filePath);
  }

  public writeDaily(record: DailyRecord): DailyRecord {
    this.ensureDirs();
    const filePath = this.getDailyFilePath(record.date);
    const md = this.serializeDailyMarkdown(record);
    fs.writeFileSync(filePath, md, 'utf-8');
    return {
      ...record,
      filePath,
      tasks: record.tasks.map((t, idx) => ({ ...t, id: String(idx) }))
    };
  }

  public addTask(date: string, text: string): DailyRecord {
    const trimmed = text.trim();
    if (!trimmed) {
      return this.readDaily(date);
    }
    const record = this.readDaily(date);
    record.tasks.push({
      id: String(record.tasks.length),
      text: trimmed,
      completed: false
    });
    return this.writeDaily(record);
  }

  public toggleTask(date: string, index: number): DailyRecord {
    const record = this.readDaily(date);
    if (index >= 0 && index < record.tasks.length) {
      record.tasks[index].completed = !record.tasks[index].completed;
      return this.writeDaily(record);
    }
    return record;
  }

  public setTaskCompleted(date: string, index: number, completed: boolean): DailyRecord {
    const record = this.readDaily(date);
    if (index >= 0 && index < record.tasks.length) {
      record.tasks[index].completed = completed;
      return this.writeDaily(record);
    }
    return record;
  }

  public updateTaskText(date: string, index: number, text: string): DailyRecord {
    const record = this.readDaily(date);
    const trimmed = text.trim();
    if (index >= 0 && index < record.tasks.length && trimmed) {
      record.tasks[index].text = trimmed;
      return this.writeDaily(record);
    }
    return record;
  }

  public deleteTask(date: string, index: number): DailyRecord {
    const record = this.readDaily(date);
    if (index >= 0 && index < record.tasks.length) {
      record.tasks.splice(index, 1);
      return this.writeDaily(record);
    }
    return record;
  }

  public updateDailySummary(date: string, summary: string, append: boolean = false): DailyRecord {
    const record = this.readDaily(date);
    const clean = summary.trim();
    if (append && record.summary.trim()) {
      record.summary = `${record.summary.trim()}\n\n${clean}`;
    } else {
      record.summary = clean;
    }
    return this.writeDaily(record);
  }

  public carryOverPendingTasks(fromDate: string, toDate: string = getTodayDate()): {
    addedCount: number;
    target: DailyRecord;
  } {
    if (fromDate === toDate) {
      return { addedCount: 0, target: this.readDaily(toDate) };
    }
    const source = this.readDaily(fromDate);
    const target = this.readDaily(toDate);
    const existingTexts = new Set(target.tasks.map((t) => t.text.trim()));

    let addedCount = 0;
    for (const task of source.tasks) {
      if (!task.completed && !existingTexts.has(task.text.trim())) {
        target.tasks.push({
          id: String(target.tasks.length),
          text: task.text.trim(),
          completed: false
        });
        existingTexts.add(task.text.trim());
        addedCount++;
      }
    }

    const saved = addedCount > 0 ? this.writeDaily(target) : target;
    return { addedCount, target: saved };
  }

  public readWeekly(weekId: string = getIsoWeekId(getTodayDate())): WeeklyRecord {
    const filePath = this.getWeeklyFilePath(weekId);
    const { startDate, endDate } = getWeekDateRange(weekId);
    if (!fs.existsSync(filePath)) {
      return { weekId, startDate, endDate, summary: '', filePath };
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    return this.parseWeeklyMarkdown(weekId, startDate, endDate, raw, filePath);
  }

  public writeWeeklySummary(
    weekId: string,
    summary: string,
    append: boolean = false
  ): WeeklyRecord {
    this.ensureDirs();
    const existing = this.readWeekly(weekId);
    const clean = summary.trim();
    const nextSummary =
      append && existing.summary.trim() ? `${existing.summary.trim()}\n\n${clean}` : clean;

    const md = [
      `# ${existing.weekId} (${existing.startDate} ~ ${existing.endDate})`,
      '',
      '## 本周总结',
      nextSummary,
      ''
    ].join('\n');

    fs.writeFileSync(existing.filePath, md, 'utf-8');
    return { ...existing, summary: nextSummary };
  }

  public listDateMarkers(): DateMarker[] {
    this.ensureDirs();
    const files = fs.readdirSync(this.dailyDir);
    const markers: DateMarker[] = [];

    for (const file of files) {
      const match = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(file);
      if (!match) continue;
      const date = match[1];
      const rec = this.readDaily(date);
      if (rec.tasks.length > 0 || rec.summary.trim().length > 0) {
        markers.push({
          date,
          totalTasks: rec.tasks.length,
          completedTasks: rec.tasks.filter((t) => t.completed).length,
          hasSummary: rec.summary.trim().length > 0
        });
      }
    }

    return markers.sort((a, b) => a.date.localeCompare(b.date));
  }

  public getRangeLogs(startDate: string, endDate: string): DailyRecord[] {
    const dates = enumerateDates(startDate, endDate);
    const results: DailyRecord[] = [];
    for (const d of dates) {
      const rec = this.readDaily(d);
      if (rec.tasks.length > 0 || rec.summary.trim().length > 0) {
        results.push(rec);
      }
    }
    return results;
  }

  private parseDailyMarkdown(date: string, raw: string, filePath: string): DailyRecord {
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const tasks: TaskItem[] = [];
    const summaryLines: string[] = [];

    let section: 'none' | 'tasks' | 'summary' = 'none';

    for (const line of lines) {
      const heading = /^##\s+(.+)$/.exec(line.trim());
      if (heading) {
        const title = heading[1].trim().toLowerCase();
        if (title.includes('待办') || title.includes('task') || title.includes('todo')) {
          section = 'tasks';
          continue;
        }
        if (title.includes('总结') || title.includes('日志') || title.includes('summary') || title.includes('log')) {
          section = 'summary';
          continue;
        }
      }

      if (section === 'tasks' || section === 'none') {
        const taskMatch = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line);
        if (taskMatch) {
          tasks.push({
            id: String(tasks.length),
            completed: taskMatch[1].toLowerCase() === 'x',
            text: taskMatch[2].trim()
          });
          continue;
        }
      }

      if (section === 'summary') {
        summaryLines.push(line);
      }
    }

    return {
      date,
      tasks,
      summary: summaryLines.join('\n').trim(),
      filePath
    };
  }

  private serializeDailyMarkdown(record: DailyRecord): string {
    const taskLines = record.tasks.map((t) => `- [${t.completed ? 'x' : ' '}] ${t.text}`);
    const parts: string[] = [
      `# ${record.date}`,
      '',
      '## 待办事项',
      ...(taskLines.length > 0 ? taskLines : []),
      '',
      '## 今日总结'
    ];

    if (record.summary.trim()) {
      parts.push(record.summary.trim());
    }
    parts.push('');
    return parts.join('\n');
  }

  private parseWeeklyMarkdown(
    weekId: string,
    startDate: string,
    endDate: string,
    raw: string,
    filePath: string
  ): WeeklyRecord {
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const summaryLines: string[] = [];
    let inSummary = false;

    for (const line of lines) {
      if (/^#\s+/.test(line.trim()) && !inSummary) {
        continue;
      }
      if (/^##\s+/.test(line.trim()) && !inSummary) {
        inSummary = true;
        continue;
      }
      if (inSummary) {
        summaryLines.push(line);
      }
    }

    const summary = (inSummary ? summaryLines : lines.filter((l) => !/^#\s+/.test(l.trim())))
      .join('\n')
      .trim();

    return { weekId, startDate, endDate, summary, filePath };
  }
}
