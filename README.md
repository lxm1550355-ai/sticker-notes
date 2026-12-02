# Sticker 轻便签

轻量级本地透明桌面便签，支持**总是置顶 / 贴屏幕边缘自动隐藏 / 透明度调节 / 展开式月历回溯 / 待办打勾 / 每日与每周工作日志**，并内置 **本地 MCP Server**，可直接与 **Antigravity** 和 **Codex** 联动填写日报与周报。

## 核心特性

- **极简透明悬浮**：无边框磨砂透明，支持 35%~100% 透明度调节，记住窗口位置与尺寸。
- **贴边自动隐藏**：开启贴边开关（磁铁图标）后，将便签拖到屏幕左/右/上边缘，鼠标离开自动缩起为边缘细条，鼠标滑入即弹出。
- **置顶 & 托盘 & 快捷键**：支持总是置顶、隐藏到系统托盘，全局快捷键 `Ctrl+Shift+S` 一键显隐。
- **展开式日历 & 待办打勾**：点击顶部日历图标展开月历，彩色圆点标记历史记录状态（绿=全完成，黄=有未完成，蓝=有日报）；支持双击编辑、回车速记、历史未完成任务一键顺延到今天。
- **纯本地 Markdown 存储**：所有数据保存在同目录 `data/` 下，桌面便签实时监听文件变化，AI 或手动编辑后秒级刷新：
  - 每日待办与总结：`data/daily/YYYY-MM-DD.md`
  - 每周工作日志：`data/weekly/YYYY-Www.md`

## 启动方式

```powershell
# 首次或修改代码后构建（包含渲染端、Electron 主进程、MCP Server）
pnpm build

# 启动桌面便签
pnpm start

# 或开发模式（带前端热更新）
pnpm dev
```

也可直接双击同目录下的 `start-sticker.bat` 启动。

## 联动 Antigravity 与 Codex（MCP 配置）

先执行一次 `pnpm build` 生成 `dist-mcp/mcp/server.js`。

### 1. Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.sticker-notes]
command = "node"
args = ["f:/sticker/dist-mcp/mcp/server.js"]
```

### 2. Antigravity / Claude Desktop / Cursor (`mcp_config.json`)

```json
{
  "mcpServers": {
    "sticker-notes": {
      "command": "node",
      "args": ["f:/sticker/dist-mcp/mcp/server.js"]
    }
  }
}
```

> 如需自定义数据目录，可在 `env` 中设置 `STICKER_DATA_DIR`。

### 可用 MCP 工具

| 工具名 | 作用 |
| :--- | :--- |
| `get_daily_log` | 读取指定日期（默认今天）的待办和日报 |
| `add_task` | 向指定日期添加待办 |
| `complete_task` | 按索引或关键词勾选完成待办 |
| `delete_task` | 删除指定待办 |
| `write_daily_summary` | 写入或追加今日工作总结 |
| `get_date_range_logs` | 批量读取日期区间内的待办与日报 |
| `get_weekly_log` | 读取本周周报及本周每日明细 |
| `write_weekly_summary` | 写入或追加每周工作日志 |
| `carry_over_tasks` | 将未完成待办顺延到今天 |

配置完成后，直接在 Antigravity 或 Codex 中说：
- “帮我把今天完成的工作总结一下，写进 sticker 便签的日报里”
- “读取我本周的便签记录，生成一份周报写入本周日志”
- “在今天便签里加一条待办：整理接口文档”
