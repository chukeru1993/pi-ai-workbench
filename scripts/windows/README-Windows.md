# Pi AI Workbench — Windows 离线部署

本包只适用于 **Windows x64**，已内置 Node 运行时、生产依赖和构建产物，目标机不需要安装 Node、npm 或 Docker。

## 1. 解压

把整个目录放到例如：

```text
D:\pi-ai-workbench\
  node\
  app\
  start-all.bat
  stop-all.bat
  README-Windows.md
```

## 2. 配置 `.env`

```bat
copy app\.env.example app\.env
notepad app\.env
```

至少填写：

```dotenv
WORKBENCH_MODEL_PROVIDER=deepseek
WORKBENCH_MODEL_ID=deepseek-flash
DEEPSEEK_API_KEY=你的密钥
WORKBENCH_DEV_AUTH=false
```

说明：

- `.env` 只放在服务器，不要提交到 Git。
- 修改 `.env` 后需要重启服务；登录后也可在 `/debug → 设置 → 模型凭证` 刷新。
- 默认 API 端口 3001、Web 端口 3000；Web 的生产代理在构建时固定指向 `127.0.0.1:3001`，不要随意改 API 端口。

## 3. 首次启动

双击：

```text
start-all.bat
```

会打开两个最小化窗口：`Pi AI Workbench API` 和 `Pi AI Workbench Web`。

首次启动会在控制台打印初始管理员密码（也可在 `.env` 里设置 `WORKBENCH_ADMIN_PASSWORD`）。首次登录后必须修改密码。

浏览器打开：

```text
http://服务器IP:3000
```

## 4. 数据目录

运行数据全部在 `app\data\`：

- `workbench.db`：业务数据库
- `sessions\`：会话 JSONL
- `uploads\`：上传附件
- `workspaces\`：Agent 工作目录

备份时请停止服务，或使用 `sqlite3 .backup`，不要只拷贝运行中的 `.db`。详见仓库 `docs\数据存储清单.md`。

### 从旧环境迁移数据

1. 停止旧环境服务；
2. 把旧环境的整个 `data\` 目录复制到本包的 `app\data\`（必须包含 `sessions\`、`uploads\`、`workspaces\`，不能只拷 `workbench.db`）；
3. 启动服务。数据库中的路径是相对 `WORKBENCH_DATA_ROOT` 存储的，旧版本留下的绝对路径会在启动时自动规范化；会话 JSONL 里的旧 Skill/项目路径也会同步重写；
4. 如果只迁移数据库、不拷附件/会话文件，历史会话与附件会显示缺失。

## 5. sql-generator 技能

`resources/skills/sql-generator/` 未进入 Git，因此不在本包内。如果“自然语言转 SQL”能力需要使用它，请把该目录单独拷贝到：

```text
app\resources\skills\sql-generator\
```

否则该能力发布/使用时可能提示 Skill 不存在。

## 6. 防火墙与网络

- 入站：只需放行 **3000/tcp**（建议只允许办公网段）。
- 后端 3001 仅本机访问，不要对外放行。
- 出站：模型调用需要访问 `api.deepseek.com:443`；若使用内网模型网关，可在 `models.json` 中改 `baseUrl`。

## 7. 停止

双击：

```text
stop-all.bat
```

## 8. 作为 Windows 服务运行（可选）

本包只提供前台启动脚本。生产环境可用 NSSM、WinSW 或“任务计划程序”托管 `start-server.bat` 与 `start-web.bat`，并设置开机自启。

## 9. 升级

1. 停止服务；
2. 备份 `app\data\`；
3. 用新包覆盖 `node\`、`app\`（保留 `app\data\` 和 `app\.env`）；
4. 启动服务，后端会自动补齐数据库结构。
