# M7 团队接入与 Windows 分发

## 首次接入

在「集成与插件」打开「配置参数」。先用只读令牌测试连接，再按需要授权写入。保存会启用插件并绑定当前团队空间，每个插件只有一套配置。跨空间使用前要重新核对绑定。附加参数用分号或换行分隔，令牌放在专门的密码栏。Windows 桌面版通过 Electron safeStorage 加密保存插件令牌，旧版令牌下次写入设置时迁移。地址、附加参数、日志和知识库是可读文本，避免写入密钥。

建议从 L1 和专用测试项目开始。用「AI 自治中控台 → 立即巡检工作项」检查待认领清单，从工作项详情启动流程。确认仓库映射、知识库范围、编审引擎与部署目标后再开启后台巡检。**首次巡检会处理匹配的历史工作项**，请先用项目视图或标签限制范围。

## 工作项和腾讯文档

| 插件 | 服务地址与令牌 | 附加参数示例 |
| --- | --- | --- |
| 云效 Projex | 中心版 `https://openapi-rdc.aliyuncs.com`，云效个人访问令牌 | `orgId=组织ID;projectId=项目ID;viewIdentifier=待开发视图ID;category=Req,Task,Bug` |
| 自建 GitLab | 实例根地址或以 `/api/v4` 结尾的地址，Personal Access Token | `projectId=group/web;repo=web;labels=待开发` |
| 腾讯文档 | `https://docs.qq.com/openapi/mcp`，填写完整 Authorization 值 | 工作项解析无需参数。手动拉取基线时填写 `fileId=文档ID` |

- 工作项和 CI 接口使用 HTTPS，开发调试允许本机 HTTP 回环地址。云效 Region 版请使用区域接入点并设置 `region=true`。Projex 视图和 GitLab 标签可选。GitLab 只拉取打开的 Issue，Projex 以视图筛选条件为准。
- 云效搜索后获取详情，读取正文和自定义字段中的链接。GitLab 读取 Issue 标题、描述和标签。云效分类或标签含生产缺陷特征时映射为生产缺陷，普通 Bug 映射为工单，保留外部编号和原分类。通过来源、空间、项目和外部编号去重，已入库的任务不跟随远端覆盖本地修改。
- 工作台只从腾讯文档链接提取文件 ID，固定请求官方 MCP 的 `get_content`。可在[腾讯文档授权页](https://docs.qq.com/open/auth/mcp.html)配置令牌。单项最多 10 个链接，每份正文最多 20 万字符。工作项缺少读取权限时保留原文并暂停自动认领，修正权限后重新巡检。手工新建任务启用插件后，在登记节点拉取正文。检查 `items/{id}/00-intake.md` 后再用外部模型。
- 在任务详情的「来源操作」填写评论或状态后确认回写。云效填写目标状态 ID，GitLab 使用 `close` 或 `reopen`。GitLab MR 需要配置匹配的 `repo`、完成审核且源分支已推送。查询和创建都会查找同一源、目标分支的开放 MR，不自动合并。
- 主进程按中控台周期巡检，默认 120 秒，修改周期在下一次调度生效。单轮每个来源最多新增或重试 100 个工作项。并发请求合并为一轮。L1 等待人工认领。开启后台巡检后，L2/L3 按矩阵对新增任务自动认领，需要空间已绑仓库、三类引擎均为有效 API 配置、工作流在部署前包含代码审核。已占满并发名额的任务留待后续轮次。切换等级不会自动启动之前手动导入的任务。

接口依据见云效[工作项搜索](https://help.aliyun.com/zh/yunxiao/developer-reference/searchworkitems)、[详情](https://help.aliyun.com/zh/yunxiao/developer-reference/getworkitem)、[更新](https://help.aliyun.com/zh/yunxiao/developer-reference/updateworkitem)、[评论](https://help.aliyun.com/zh/yunxiao/developer-reference/createworkitemcomment)，GitLab [Issues](https://docs.gitlab.com/api/issues/)、[Notes](https://docs.gitlab.com/api/notes/)、[Merge requests](https://docs.gitlab.com/api/merge_requests/) 和[腾讯文档 MCP 工具说明](https://developer.cloud.tencent.com/mcp/server/11803)。

## 发布适配器

- **云效 Flow**　地址与令牌类型同 Projex。示例为 `orgId=组织ID;dev=101;test=102;staging=103;prod=104;repo.web=https://codeup.aliyun.com/org/web.git`。每仓配置 `repo.本地仓库名` 对应的流水线源地址，才能显式指定该源运行的分支或 Tag。未配置源地址时请在流水线内使用下述环境变量选择提交。可选 `pipelineId` 是共用的回退流水线，请确认不会把验证环境指向生产。可选 `logUrl` 支持 `{pipelineId}` 和 `{runId}`，未提供时展示运行详情 API 地址。参考云效[运行](https://help.aliyun.com/zh/yunxiao/developer-reference/createpipelinerun)和[查询结果](https://help.aliyun.com/zh/yunxiao/developer-reference/getpipelinerun)。
- **Jenkins**　填写完整 Job 地址，例如 `https://ci.example.org/jenkins/job/team/job/deploy`，密码栏填 API Token，附加参数填 `user=发布账号;crumb=true`。按实例需求开启 Crumb，默认关闭。工作台调用 `buildWithParameters`，跟踪同站点 Queue 和 Build，按偏移量获取控制台输出。请保证外部访问地址与 Jenkins 返回的 Queue 地址一致。参考 [Jenkins Remote Access API](https://www.jenkins.io/doc/book/using/remote-access-api/)。
- 两种适配器传递 `ENV`、`BRANCH`、`TAG`、`ORCA_BRANCHES`、`ORCA_RELEASE_ID`、`ORCA_WORK_ITEM`。多仓按 JSON 清单部署，单一分支参数取第一仓。生产前优先使用已确认的 Tag 和提交号。需要远端可见的分支、Tag 时先确认已完成推送。只有成功终态才放行。超时或停止等待后远端任务可能仍在运行，重试前先核实结果。生产仍经过 M6 安全锁。

## 知识库

1. **Git**　将空间的知识库目录设为独立仓库根目录，提前配置 Codeup 或 GitLab 的 origin 和 Git 凭据。地址填 `origin/main` 或实际分支，测试连接后可手动同步。仅纳入 items、releases、_meta、workflows 下的 Markdown、JSON 和 YAML。拒绝已有暂存项。推送会包含该分支上尚未推送的提交，先确认仓库专用于共享资料，尤其注意反馈、截图路径及缺陷日志。
2. **腾讯文档**　手动「拉取基线」将指定文档更新到 `_meta/tencent-{fileId}.md`，该文件由同步任务维护。没有向腾讯文档自动写入的操作。
3. **云效知识库**　当前提供团队 HTTPS 转接协议。配置团队自行部署的转接地址、Bearer 令牌和 `spaceId=目标空间`。GET 测试连接，POST 发送 `{spaceId, files:[{path,content}]}`，服务需返回 `{"ok":true}`。转接服务需按路径幂等更新 Markdown。尚未验证原生写入 API。
4. Git 和转接服务仅在选为主同步插件、已启用且显式配置 `autoPush=true` 时随后台巡检自动同步。未配置时仅手动触发。同步结果在中控台显示。

## Windows 构建和发布

在 Windows x64 的仓库根目录运行以下命令。

```powershell
pnpm --dir workbench install --frozen-lockfile
pnpm --dir workbench run typecheck
pnpm --dir workbench run test
pnpm --dir workbench run dist:win
pnpm --dir workbench run verify:win
```

产物位于 `workbench/dist`。Setup 为 NSIS 安装向导，Portable 为免安装程序。默认均与开发版使用同一 Windows 账户下的 `%APPDATA%\orcaflow-workbench`，避免同时打开同一数据目录。自动打包不上传产物。SHA256SUMS.txt 可用于核对传输完整性，不能证明发布者身份。

正式发布前须使用团队代码签名证书构建。将受信任的发布者证书指纹设为环境变量 `ORCA_SIGNER_THUMBPRINT`，执行 `pnpm --dir workbench run verify:release`。安装包、免安装包和应用程序都必须版本匹配且通过 Windows 签名校验。发布页使用匹配的 `v{version}` 标签和 `OrcaFlow-Setup-{version}-x64.exe` 文件名。客户端只检测版本和安装包信息，不静默安装。

**升级与回退验收**　在隔离 Windows 虚拟机中使用专用账户。关闭工作台并备份用户数据、各空间知识库和未提交的工作树。保留上一版已签名安装包。用带有待验证任务的旧版数据完成升级，检查任务、插件凭据、知识库和终端。分别模拟安装中断与空间不足，检查旧版是否仍能启动。如需回退，关闭新版本，重新安装前一已签名版本，按备份恢复匹配的数据并复查任务。回退期间关闭巡检，核实远端操作后再启用。此流程需在正式签名版本上执行。

## 多用户反馈服务评估

共享目录模式适合小团队和单维护机。当前客户端没有可信的跨设备身份和原子认领机制。两台维护机同时轮询同一目录仍有重复建单风险。

建议集中服务接入团队 OIDC，客户端仅持本人访问令牌。以组织和反馈 UUID 为唯一键，重复提交返回同一记录。维护机使用独立服务身份，通过数据库事务领取有时限的租约，续租或回写必须携带当前租约版本。建单时对组织和反馈 UUID 再设唯一约束，外部平台写入前后记录幂等键和任务编号。租约过期后先查询已建单记录再补偿，禁止仅凭超时重建。

提交者仅能查看本人状态、更新时间、对外说明和已发布版本。维护端可查看项目内队列，审计记录保留操作者与状态迁移。客户端离线时沿用本机排队，联网后以原反馈编号补发。上线前应覆盖两台维护机并发、建单后断电、重放、撤销凭据、跨组织隔离和旧客户端迁移。目前只完成方案评估，未部署集中服务。
