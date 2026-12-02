import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool
} from '@modelcontextprotocol/sdk/types.js';
import { MarkdownStorage } from '../shared/storage';
import { addDays, getIsoWeekId, getTodayDate, getWeekDateRange } from '../shared/dateUtils';

const dataDir = process.env.STICKER_DATA_DIR
  ? path.resolve(process.env.STICKER_DATA_DIR)
  : path.basename(__dirname) === 'resources'
    ? path.resolve(__dirname, '../data')
    : path.resolve(__dirname, '../../data');

const storage = new MarkdownStorage(dataDir);

const TOOLS: Tool[] = [
  {
    name: 'get_daily_log',
    description: '读取指定日期（默认今天）的便签待办事项与每日工作总结',
    inputSchema: {
      type: 'object',
      properties: {
        date: {
          type: 'string',
          description: '日期 YYYY-MM-DD，默认今天'
        }
      }
    }
  },
  {
    name: 'add_task',
    description: '向便签指定日期（默认今天）添加一条待办事项，桌面便签会实时同步显示',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '待办内容' },
        date: { type: 'string', description: '日期 YYYY-MM-DD，默认今天' }
      },
      required: ['text']
    }
  },
  {
    name: 'complete_task',
    description: '勾选完成或取消完成某条待办（支持按索引 index 或关键词 matchText 匹配）',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: '日期 YYYY-MM-DD，默认今天' },
        index: { type: 'number', description: '待办索引（从 0 开始）' },
        matchText: { type: 'string', description: '按关键词模糊匹配待办内容' },
        completed: { type: 'boolean', description: 'true=打勾完成，false=取消完成，默认 true' }
      }
    }
  },
  {
    name: 'delete_task',
    description: '删除指定日期的某条待办事项',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: '日期 YYYY-MM-DD，默认今天' },
        index: { type: 'number', description: '待办索引（从 0 开始）' }
      },
      required: ['index']
    }
  },
  {
    name: 'write_daily_summary',
    description: '写入或追加指定日期（默认今天）的每日工作总结，保存后桌面便签实时刷新',
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: '每日工作总结内容（支持 Markdown）' },
        date: { type: 'string', description: '日期 YYYY-MM-DD，默认今天' },
        append: { type: 'boolean', description: 'true=追加到现有总结后，false=覆盖，默认 false' }
      },
      required: ['summary']
    }
  },
  {
    name: 'get_date_range_logs',
    description: '批量读取一段日期区间内的所有每日待办与总结，适合汇总周报或阶段复盘',
    inputSchema: {
      type: 'object',
      properties: {
        startDate: { type: 'string', description: '开始日期 YYYY-MM-DD' },
        endDate: { type: 'string', description: '结束日期 YYYY-MM-DD' }
      },
      required: ['startDate', 'endDate']
    }
  },
  {
    name: 'get_weekly_log',
    description: '读取指定 ISO 周（默认本周，如 2026-W49）的周报，并附带该周每日记录便于汇总',
    inputSchema: {
      type: 'object',
      properties: {
        weekId: { type: 'string', description: 'ISO 周编号如 2026-W49，默认本周' }
      }
    }
  },
  {
    name: 'write_weekly_summary',
    description: '写入或追加指定周（默认本周）的每周工作日志，保存后桌面便签实时刷新',
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: '周报内容（支持 Markdown）' },
        weekId: { type: 'string', description: 'ISO 周编号如 2026-W49，默认本周' },
        append: { type: 'boolean', description: 'true=追加，false=覆盖，默认 false' }
      },
      required: ['summary']
    }
  },
  {
    name: 'carry_over_tasks',
    description: '将某一天的未完成待办顺延到目标日期（默认昨天 -> 今天）',
    inputSchema: {
      type: 'object',
      properties: {
        fromDate: { type: 'string', description: '源日期 YYYY-MM-DD，默认昨天' },
        toDate: { type: 'string', description: '目标日期 YYYY-MM-DD，默认今天' }
      }
    }
  }
];

function formatDailyText(date: string): string {
  const rec = storage.readDaily(date);
  const doneCount = rec.tasks.filter((t) => t.completed).length;
  const tasksText =
    rec.tasks.length > 0
      ? rec.tasks.map((t, i) => `${i}. [${t.completed ? 'x' : ' '}] ${t.text}`).join('\n')
      : '(暂无待办)';
  const summaryText = rec.summary.trim() || '(暂无每日总结)';

  return [
    `日期: ${rec.date}`,
    `文件路径: ${rec.filePath}`,
    `进度: ${doneCount}/${rec.tasks.length}`,
    '',
    '## 待办事项',
    tasksText,
    '',
    '## 今日总结',
    summaryText
  ].join('\n');
}

const server = new Server(
  { name: 'sticker-notes', version: '0.1.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: rawArgs } = request.params;
  const args = (rawArgs ?? {}) as Record<string, unknown>;

  try {
    switch (name) {
      case 'get_daily_log': {
        const targetDate = typeof args.date === 'string' ? args.date : getTodayDate();
        return { content: [{ type: 'text', text: formatDailyText(targetDate) }] };
      }

      case 'add_task': {
        const text = String(args.text ?? '').trim();
        if (!text) throw new Error('text 不能为空');
        const targetDate = typeof args.date === 'string' ? args.date : getTodayDate();
        storage.addTask(targetDate, text);
        return {
          content: [{ type: 'text', text: `已添加待办到 ${targetDate}。\n\n${formatDailyText(targetDate)}` }]
        };
      }

      case 'complete_task': {
        const targetDate = typeof args.date === 'string' ? args.date : getTodayDate();
        const completed = typeof args.completed === 'boolean' ? args.completed : true;
        const rec = storage.readDaily(targetDate);
        let targetIndex = typeof args.index === 'number' ? args.index : undefined;

        if (targetIndex === undefined && typeof args.matchText === 'string') {
          const needle = args.matchText.trim().toLowerCase();
          targetIndex = rec.tasks.findIndex((t) => t.text.toLowerCase().includes(needle));
        }

        if (targetIndex === undefined || targetIndex < 0 || targetIndex >= rec.tasks.length) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: `未找到匹配的待办事项。当前 ${targetDate} 的记录：\n\n${formatDailyText(targetDate)}`
              }
            ]
          };
        }

        storage.setTaskCompleted(targetDate, targetIndex, completed);
        return {
          content: [{ type: 'text', text: `已更新待办状态。\n\n${formatDailyText(targetDate)}` }]
        };
      }

      case 'delete_task': {
        const targetDate = typeof args.date === 'string' ? args.date : getTodayDate();
        const index = Number(args.index);
        if (!Number.isInteger(index) || index < 0) throw new Error('index 必须为非负整数');
        storage.deleteTask(targetDate, index);
        return {
          content: [{ type: 'text', text: `已删除索引 ${index} 的待办。\n\n${formatDailyText(targetDate)}` }]
        };
      }

      case 'write_daily_summary': {
        const summary = String(args.summary ?? '').trim();
        if (!summary) throw new Error('summary 不能为空');
        const targetDate = typeof args.date === 'string' ? args.date : getTodayDate();
        const append = Boolean(args.append);
        storage.updateDailySummary(targetDate, summary, append);
        return {
          content: [
            {
              type: 'text',
              text: `已${append ? '追加' : '写入'} ${targetDate} 的每日总结。\n\n${formatDailyText(targetDate)}`
            }
          ]
        };
      }

      case 'get_date_range_logs': {
        const startDate = String(args.startDate ?? '');
        const endDate = String(args.endDate ?? '');
        const logs = storage.getRangeLogs(startDate, endDate);
        if (logs.length === 0) {
          return { content: [{ type: 'text', text: `${startDate} 至 ${endDate} 期间暂无记录。` }] };
        }
        const body = logs
          .map((rec) => {
            const tasks = rec.tasks.map((t) => `- [${t.completed ? 'x' : ' '}] ${t.text}`).join('\n');
            return [
              `# ${rec.date}`,
              tasks ? `## 待办\n${tasks}` : '',
              rec.summary.trim() ? `## 总结\n${rec.summary.trim()}` : ''
            ]
              .filter(Boolean)
              .join('\n');
          })
          .join('\n\n---\n\n');
        return { content: [{ type: 'text', text: body }] };
      }

      case 'get_weekly_log': {
        const targetWeek =
          typeof args.weekId === 'string' ? args.weekId : getIsoWeekId(getTodayDate());
        const weekly = storage.readWeekly(targetWeek);
        const { startDate, endDate } = getWeekDateRange(targetWeek);
        const dailyLogs = storage.getRangeLogs(startDate, endDate);

        const dailySection =
          dailyLogs.length > 0
            ? dailyLogs
                .map((d) => {
                  const tasks = d.tasks
                    .map((t) => `  - [${t.completed ? 'x' : ' '}] ${t.text}`)
                    .join('\n');
                  return [
                    `### ${d.date}`,
                    tasks || '  (无待办)',
                    d.summary.trim() ? `总结: ${d.summary.trim()}` : ''
                  ]
                    .filter(Boolean)
                    .join('\n');
                })
                .join('\n\n')
            : '(本周暂无每日记录)';

        const text = [
          `周次: ${weekly.weekId} (${weekly.startDate} ~ ${weekly.endDate})`,
          `文件路径: ${weekly.filePath}`,
          '',
          '## 当前周报内容',
          weekly.summary.trim() || '(暂未填写周报)',
          '',
          '## 本周每日明细',
          dailySection
        ].join('\n');
        return { content: [{ type: 'text', text }] };
      }

      case 'write_weekly_summary': {
        const summary = String(args.summary ?? '').trim();
        if (!summary) throw new Error('summary 不能为空');
        const targetWeek =
          typeof args.weekId === 'string' ? args.weekId : getIsoWeekId(getTodayDate());
        const append = Boolean(args.append);
        const saved = storage.writeWeeklySummary(targetWeek, summary, append);
        return {
          content: [
            {
              type: 'text',
              text: `已${append ? '追加' : '写入'}周报 ${saved.weekId} (${saved.startDate} ~ ${saved.endDate})。\n文件: ${saved.filePath}`
            }
          ]
        };
      }

      case 'carry_over_tasks': {
        const today = getTodayDate();
        const src = typeof args.fromDate === 'string' ? args.fromDate : addDays(today, -1);
        const dst = typeof args.toDate === 'string' ? args.toDate : today;
        const res = storage.carryOverPendingTasks(src, dst);
        return {
          content: [
            {
              type: 'text',
              text: `已从 ${src} 顺延 ${res.addedCount} 项未完成待办到 ${dst}。\n\n${formatDailyText(dst)}`
            }
          ]
        };
      }

      default:
        return {
          isError: true,
          content: [{ type: 'text', text: `未知工具: ${name}` }]
        };
    }
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text', text: `执行失败: ${(err as Error).message}` }]
    };
  }
});

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('Sticker MCP server failed to start:', err);
  process.exit(1);
});
