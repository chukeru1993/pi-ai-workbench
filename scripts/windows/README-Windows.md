# Pi AI Workbench — Windows 离线部署

本包只适用于 **Windows x64**，已内置 Node 运行时、生产依赖和构建产物，目标机不需要安装 Node、npm 或 Docker。版本号见根目录 `VERSION` 文件，界面左上角也会显示，后端 `/api/health` 返回 `version` 字段。

## 1. 解压

把整个目录放到例如：

```text
D:\pi-ai-workbench\
  node\
  bin\
  app\
  start-all.bat
  stop-all.bat
  README-Windows.md
  UPGRADE.txt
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
- `logs\workbench-YYYY-MM-DD.log`：后端文件日志（单行文本，服务器本地时间 + 时区偏移，包含请求与错误）

备份时请停止服务，或使用 `sqlite3 .backup`，不要只拷贝运行中的 `.db`。详见仓库 `docs\数据存储清单.md`。

### 从旧环境迁移数据

1. 停止旧环境服务；
2. 把旧环境的整个 `data\` 目录复制到本包的 `app\data\`（必须包含 `sessions\`、`uploads\`、`workspaces\`，不能只拷 `workbench.db`）；
3. 启动服务。数据库中的路径是相对 `WORKBENCH_DATA_ROOT` 存储的，旧版本留下的绝对路径会在启动时自动规范化；会话 JSONL 里的旧 Skill/项目路径也会同步重写；
4. 如果只迁移数据库、不拷附件/会话文件，历史会话与附件会显示缺失。

### grep / find 提示组件缺失

`grep` / `find` 依赖包根目录的 `bin\rg.exe`、`bin\fd.exe`；`start-server.bat` 已把 `bin\` 加到 `PATH`。如果对话里出现 `ripgrep (rg) is not available` 或 `fd is not available`：

1. 确认包根目录存在 `bin\rg.exe` 与 `bin\fd.exe`；
2. 确认是通过 `start-server.bat` / `start-all.bat` 启动（不要直接运行 `apps\server\dist\index.js`）；
3. 缺失时从同版本离线包复制 `bin\` 目录，重启服务。

## 5. sql-generator 技能

`resources/skills/sql-generator/` 未进入 Git，因此不在本包内。如果“自然语言转 SQL”能力需要使用它，请把该目录单独拷贝到：

```text
app\resources\skills\sql-generator\
```

否则该能力发布/使用时可能提示 Skill 不存在。

## 6. 其他成员访问 / 防火墙

Web 默认监听 `0.0.0.0:3000`（`start-web.bat` 里的 `HOSTNAME` 和 `PORT`）。其他成员访问：

```text
http://服务器IP:3000
```

如果本机可以访问、其他机器不行，通常是 Windows 防火墙未放行。以管理员身份运行：

```text
open-firewall.bat 3000
```

或手动执行：

```powershell
netsh advfirewall firewall add rule name="Pi Workbench Web 3000" dir=in action=allow protocol=TCP localport=3000
```

排查监听地址：

```powershell
netstat -ano | findstr :3000
```

- `0.0.0.0:3000`：监听所有网卡，正常；检查防火墙/网段。
- `127.0.0.1:3000`：只监听本机，确认是通过 `start-web.bat` 启动，且设置了 `HOSTNAME=0.0.0.0`。

如果 3000 端口被系统保留或占用，可以编辑 `start-web.bat` 改用 8080，并用 `open-firewall.bat 8080` 放行。后端 3001 仅本机访问，不要对外放行。

- 出站：模型调用需要访问 `api.deepseek.com:443`；若使用内网模型网关，可在 `models.json` 中改 `baseUrl`。

## 7. 停止

双击：

```text
stop-all.bat
```

## 8. 作为 Windows 服务运行（可选）

本包只提供前台启动脚本。生产环境可用 NSSM、WinSW 或“任务计划程序”托管 `start-server.bat` 与 `start-web.bat`，并设置开机自启。

## 9. 升级

每个升级包根目录都带 `UPGRADE.txt`，里面给出了本次升级的**替换范围**、**依赖指纹**和可复制的 `robocopy` 命令。核心规则：

| 范围 | 处理方式 |
| --- | --- |
| `bin\`、`app\apps\server\dist\`、`app\apps\web\`（不含 node_modules）、`app\node_modules\@workbench\`、`app\resources\`、启动脚本、`VERSION`、`README-Windows.md`、`UPGRADE.txt` | 每次必须替换 |
| `app\node_modules\`、`app\apps\web\node_modules\` | 对比新旧 `UPGRADE.txt` 的依赖指纹：相同就跳过，不同才替换 |
| `node\` | Node 运行时版本相同就跳过（比较 `UPGRADE.txt` 里的 Node 运行时） |
| `app\data\`、`app\.env` | **绝对不要动** |

升级步骤：

1. 停止服务（`stop-all.bat`）；
2. 备份 `app\data\`；
3. 把新包解压到另一个目录，按 `UPGRADE.txt` 第四节的命令覆盖旧安装目录（在旧安装目录打开 cmd 执行）；
4. 启动服务。版本号见新包 `VERSION`，界面左上角和 `/api/health` 也会显示。

注意：`app\resources\` 采用覆盖方式，不会删除服务器上额外添加的 skill（如 `sql-generator`）。

## 10. Oracle 数据库连接（可选）

Agent 的数据库工具连接 Oracle 11g 时必须使用 thick mode，需要 Oracle Instant Client；为了不让离线包膨胀，**包内不包含**，需要时手动放置：

1. 在服务器上建目录，例如 `D:\pi-ai-workbench\oracle\`，把 `instantclient-basiclite-windows.x64-19.33.0.0.0dbru.zip` 解压进去，得到：
   ```text
   D:\pi-ai-workbench\oracle\instantclient_19_33\oci.dll
   ```
2. 在 `app\.env` 增加（使用绝对路径）：
   ```dotenv
   ORACLE_CLIENT_LIB_DIR=D:\pi-ai-workbench\oracle\instantclient_19_33
   ```
3. 重启后端服务，在「管理后台 → 数据库连接」里测试 Oracle 连接。

说明：

- 使用 Instant Client 19.33 Basic Light，可连接 Oracle 11.2 及以上版本；`oracledb` 26.x 要求客户端 19c+。
- 如果服务器缺少 VC++ 运行库（提示找不到 `msvcp140.dll` / `vcruntime140.dll`），安装 `vc_redist.x64.exe` 后重试。
- 该目录不要放进 `app\data\`，也不要被升级覆盖命令删除；升级离线包后 `.env` 与 `oracle\` 目录保持不动即可。
