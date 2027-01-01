# T-001 专用 PRD 契约摘录（摘自 Frozen 1.0.0 原文，未删改）


---

## 来源：05 §2.3 云端 9 张新增表 DDL 与规则
### 2.3 云端 9 张新增表精简 DDL（仅写入 `cloud.db`，并入 `cloud/schema_cloud.sql`）

云端 `schema_cloud.sql` 首先包含与 §2.1 完全相同的 5 张公开基线表（`documents`、`doc_chunks`、`doc_fts`、`notices`、`campus_services`）建表语句，然后执行以下 9 张 `cloud_` 新表 DDL（**文件内绝不包含另外 12 张个人/本地基线表与任何本地新增表**）：

```sql

CREATE TABLE IF NOT EXISTS cloud_accounts (
  account_id  TEXT PRIMARY KEY,
  invite_id   TEXT REFERENCES cloud_invites(invite_id) ON DELETE SET NULL,
  auth_state  TEXT NOT NULL DEFAULT 'active' CHECK (auth_state IN ('active', 'revoked')),
  quota_daily INTEGER NOT NULL CHECK (quota_daily > 0),
  last_seen_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at  TEXT
);

CREATE TABLE IF NOT EXISTS cloud_invites (
  invite_id   TEXT PRIMARY KEY,
  code_sha256 TEXT NOT NULL UNIQUE,
  code_hint   TEXT NOT NULL,
  max_uses    INTEGER NOT NULL CHECK (max_uses > 0),
  used_count  INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  note        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cloud_devices (
  device_id        TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL REFERENCES cloud_accounts(account_id) ON DELETE CASCADE,
  token_sha256     TEXT NOT NULL UNIQUE,
  key_hint         TEXT NOT NULL,
  device_name      TEXT NOT NULL,
  platform         TEXT NOT NULL CHECK (platform IN ('android', 'ios', 'web_pwa', 'cloud_admin')),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  token_expires_at TEXT NOT NULL,
  last_seen_at     TEXT,
  revoked_at       TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cloud_quota_usage (
  account_id        TEXT NOT NULL REFERENCES cloud_accounts(account_id) ON DELETE CASCADE,
  usage_date        TEXT NOT NULL,
  chat_turns        INTEGER NOT NULL DEFAULT 0,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at        TEXT NOT NULL,
  PRIMARY KEY (account_id, usage_date)
);

CREATE TABLE IF NOT EXISTS cloud_kb_packs (
  version       INTEGER PRIMARY KEY,
  sha256        TEXT NOT NULL,
  doc_count     INTEGER NOT NULL,
  notice_count  INTEGER NOT NULL DEFAULT 0,
  window_count  INTEGER NOT NULL DEFAULT 0,
  pack_json     TEXT NOT NULL,
  published_by  TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cloud_time_windows (
  window_id    TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  category     TEXT NOT NULL,
  start_at     TEXT,
  end_at       TEXT,
  target_scope TEXT,
  source_url   TEXT NOT NULL,
  source_title TEXT,
  summary      TEXT,
  published    TEXT,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_calendar_events (
  event_id    TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  event_date  TEXT NOT NULL,
  end_date    TEXT,
  term        TEXT,
  category    TEXT,
  source_url  TEXT,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cloud_adapters (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  version            TEXT NOT NULL UNIQUE,
  sha256             TEXT NOT NULL,
  modules_spec_json  TEXT NOT NULL,
  bundle_js          TEXT,
  signature          TEXT,
  config_overrides   TEXT,
  min_app_version    TEXT,
  is_active          INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  published_by       TEXT NOT NULL,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cloud_adapters_active ON cloud_adapters(is_active) WHERE is_active = 1;

CREATE TABLE IF NOT EXISTS cloud_admin_audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  target      TEXT,
  detail_json TEXT,
  ip_hash     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
```

#### 云端新增表逐字段契约表

| 表名 | 字段 | 类型 | 必填/默认 | 枚举或约束 | 含义与关联 R 编号 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `cloud_accounts` | `account_id` | `TEXT` | 必填（NOT NULL），主键 | 服务端 secrets.token_hex / UUID 字符串 | 云端账号唯一 ID（R-08、R-21） |
| `cloud_accounts` | `invite_id` | `TEXT` | 可 NULL，默认 NULL | 外键 REFERENCES cloud_invites(invite_id) ON DELETE SET NULL | 来源邀请码 ID；内测设备自动激活时为 `NULL`（R-08、R-21） |
| `cloud_accounts` | `auth_state` | `TEXT` | 必填，默认 'active' | 服务端内部状态 'active' 或 'revoked'；API 对客户端映射为 auth_state 枚举 active/revoked | 账号是否被云端停用（revoked 后该账号全部设备请求返回 invite_revoked）（R-08、R-21） |
| `cloud_accounts` | `quota_daily` | `INTEGER` | 必填（NOT NULL），无数值列默认值 | > 0 整数，激活时按 06 RISK-08 默认值写入，管理员可调整 | 每自然日对话轮次配额（数值阈值唯一来源为 06 RISK-08，DDL 不硬编码默认配额数字）（R-08、R-21） |
| `cloud_accounts` | `last_seen_at` | `TEXT` | 可 NULL，默认 NULL | UTC ISO 时间字符串 | 最近一次鉴权通过时间（R-08、R-21） |
| `cloud_accounts` | `created_at` | `TEXT` | 必填，默认 datetime('now') | UTC datetime('now') | 账号创建时间（R-08、R-21） |
| `cloud_accounts` | `revoked_at` | `TEXT` | 可 NULL，默认 NULL | UTC ISO 时间或 NULL | 账号被吊销时间（R-08、R-21） |
| `cloud_invites` | `invite_id` | `TEXT` | 必填（NOT NULL），主键 | UUID 字符串 | 邀请码记录 ID（管理端吊销引用此 ID）（R-08、R-21） |
| `cloud_invites` | `code_sha256` | `TEXT` | 必填（NOT NULL） | 64 位十六进制 SHA-256，UNIQUE | 规范化大写邀请码的 SHA-256 哈希（R-08、R-21） |
| `cloud_invites` | `code_hint` | `TEXT` | 必填（NOT NULL） | 掩码字符串如 '****A2K9'（仅保留末 4 位） | 供管理员在列表里辨认是哪张码的安全提示（R-08、R-21） |
| `cloud_invites` | `max_uses` | `INTEGER` | 必填（NOT NULL） | > 0，默认有效值按 06 RISK-21 由服务端写入 | 该邀请码最大可激活次数（R-08、R-21） |
| `cloud_invites` | `used_count` | `INTEGER` | 必填，默认 0 | >= 0，事务内递增 | 已激活使用次数（R-08、R-21） |
| `cloud_invites` | `expires_at` | `TEXT` | 必填（NOT NULL） | UTC ISO 时间字符串 | 过期时间（有效期默认按 06 RISK-21）（R-08、R-21） |
| `cloud_invites` | `revoked_at` | `TEXT` | 可 NULL，默认 NULL | UTC ISO 时间或 NULL | 被管理员撤销时间（非空即不可用）（R-08、R-21） |
| `cloud_invites` | `note` | `TEXT` | 可 NULL，默认 NULL | 管理员备注 | 例如「内测第一批 10 人」用途备注，不写学生隐私（R-08、R-21） |
| `cloud_invites` | `created_at` | `TEXT` | 必填，默认 datetime('now') | UTC datetime('now') | 创建时间（R-08、R-21） |
| `cloud_devices` | `device_id` | `TEXT` | 必填（NOT NULL），主键 | UUID 字符串 | 设备记录唯一 ID（R-08、R-21、R-22） |
| `cloud_devices` | `account_id` | `TEXT` | 必填（NOT NULL） | 外键 REFERENCES cloud_accounts(account_id) ON DELETE CASCADE | 所属云端账号（R-08、R-21、R-22） |
| `cloud_devices` | `token_sha256` | `TEXT` | 必填（NOT NULL） | 64 位十六进制 SHA-256，UNIQUE | device_token 的 SHA-256 摘要（用 hmac.compare_digest 比对）（R-08、R-21、R-22） |
| `cloud_devices` | `key_hint` | `TEXT` | 必填（NOT NULL） | 仅令牌末 4 位字符 | 设置页或管理页安全展示用尾号提示（R-08、R-21、R-22） |
| `cloud_devices` | `device_name` | `TEXT` | 必填（NOT NULL） | 非空字符串，长度 ≤ 100 | 激活时客户端上报的设备名称（如「小廖的小米手机」）（R-08、R-21、R-22） |
| `cloud_devices` | `platform` | `TEXT` | 必填（NOT NULL） | 取全局 platforms 枚举值（激活接口接收 android/ios/web_pwa；cloud_admin 仅预留） | 客户端平台类型（R-08、R-21、R-22） |
| `cloud_devices` | `status` | `TEXT` | 必填，默认 'active' | CHECK 限 'active' 或 'revoked' | 设备令牌状态（revoked 时请求返回 invite_revoked）（R-08、R-21、R-22） |
| `cloud_devices` | `token_expires_at` | `TEXT` | 必填（NOT NULL） | UTC ISO 时间字符串 | 令牌过期时间（有效期按 06 RISK-21）（R-08、R-21、R-22） |
| `cloud_devices` | `last_seen_at` | `TEXT` | 可 NULL，默认 NULL | UTC ISO 时间或 NULL | 最近一次使用令牌时间（R-08、R-21、R-22） |
| `cloud_devices` | `revoked_at` | `TEXT` | 可 NULL，默认 NULL | UTC ISO 时间或 NULL | 解绑或被吊销时间（R-08、R-21、R-22） |
| `cloud_devices` | `created_at` | `TEXT` | 必填，默认 datetime('now') | UTC datetime('now') | 首次激活时间（R-08、R-21、R-22） |
| `cloud_quota_usage` | `account_id` | `TEXT` | 必填（NOT NULL） | 外键 REFERENCES cloud_accounts(account_id) ON DELETE CASCADE，与 usage_date 联合主键 | 云端账号 ID（R-08、R-22） |
| `cloud_quota_usage` | `usage_date` | `TEXT` | 必填（NOT NULL） | YYYY-MM-DD（UTC+8 自然日），与 account_id 联合主键 | 配额所属自然日（R-08、R-22） |
| `cloud_quota_usage` | `chat_turns` | `INTEGER` | 必填，默认 0 | >= 0 | 当日已预扣的对话轮次数（工具循环合并算 1 轮）（R-08、R-22） |
| `cloud_quota_usage` | `prompt_tokens` | `INTEGER` | 必填，默认 0 | >= 0 | 当日上游返回统计的输入 token 数累计（纯数字统计）（R-08、R-22） |
| `cloud_quota_usage` | `completion_tokens` | `INTEGER` | 必填，默认 0 | >= 0 | 当日上游返回统计的输出 token 数累计（R-08、R-22） |
| `cloud_quota_usage` | `updated_at` | `TEXT` | 必填 | UTC ISO 时间字符串 | 最近一次配额变更时间（R-08、R-22） |
| `cloud_kb_packs` | `version` | `INTEGER` | 必填（NOT NULL），主键 | 严格单调递增正整数（由服务端在事务内取 MAX(version)+1 分配，绝不回退改小） | 公开库版本号（客户端按整数比较新旧）（R-10、R-11、R-16） |
| `cloud_kb_packs` | `sha256` | `TEXT` | 必填（NOT NULL） | 64 位十六进制 SHA-256 | 规范化序列化后 pack_json 的 SHA-256（R-10、R-11、R-16） |
| `cloud_kb_packs` | `doc_count` | `INTEGER` | 必填（NOT NULL） | >= 0 整数（发布时须过 06 RISK-20 最小文档数门槛） | 本快照内公开制度文档数量（R-10、R-11、R-16） |
| `cloud_kb_packs` | `notice_count` | `INTEGER` | 必填，默认 0 | >= 0 | 公开通知条数（R-10、R-11、R-16） |
| `cloud_kb_packs` | `window_count` | `INTEGER` | 必填，默认 0 | >= 0 | 时间窗口条数（R-10、R-11、R-16） |
| `cloud_kb_packs` | `pack_json` | `TEXT` | 必填（NOT NULL） | 完整公开包快照 JSON 字符串（含 documents/doc_chunks/notices/campus_services/time_windows/calendar_events 与解析后的云端稳定 id） | 服务端算 since_version 增量与回滚的依据；超旧历史快照按 06 与 04 磁盘规则清理（R-10、R-11、R-16） |
| `cloud_kb_packs` | `published_by` | `TEXT` | 必填（NOT NULL） | 固定 'admin' 或管理员工具标识 | 发布来源标识（不存个人账号名）（R-10、R-11、R-16） |
| `cloud_kb_packs` | `created_at` | `TEXT` | 必填，默认 datetime('now') | UTC datetime('now') | 发布时间（R-10、R-11、R-16） |
| `cloud_time_windows` | `window_id` | `TEXT` | 必填（NOT NULL），主键 | 云端生成稳定字符串（如 slug+短哈希或 UUID） | 时间窗口唯一 ID（与手机本地 time_windows.window_id 一致）（R-11、R-16） |
| `cloud_time_windows` | `title` | `TEXT` | 必填（NOT NULL） | 非空字符串 | 窗口标题（R-11、R-16） |
| `cloud_time_windows` | `category` | `TEXT` | 必填（NOT NULL） | 中文窗口分类（见 02 F-11 11 类清单） | 窗口类别（R-11、R-16） |
| `cloud_time_windows` | `start_at` | `TEXT` | 可 NULL，默认 NULL | ISO 时间字符串或 NULL | 开始时间（R-11、R-16） |
| `cloud_time_windows` | `end_at` | `TEXT` | 可 NULL，默认 NULL | ISO 时间字符串或 NULL | 结束时间（R-11、R-16） |
| `cloud_time_windows` | `target_scope` | `TEXT` | 可 NULL，默认 NULL | 适用对象文本 | 适用人群说明（R-11、R-16） |
| `cloud_time_windows` | `source_url` | `TEXT` | 必填（NOT NULL） | 官方 URL，非空且域名须为 swupl.edu.cn 后缀（发布校验强制） | 来源官方链接（R-11、R-16） |
| `cloud_time_windows` | `source_title` | `TEXT` | 可 NULL，默认 NULL | 来源标题 | 依据通知标题（R-11、R-16） |
| `cloud_time_windows` | `summary` | `TEXT` | 可 NULL，默认 NULL | 摘要文本 | 补充摘要（R-11、R-16） |
| `cloud_time_windows` | `published` | `TEXT` | 可 NULL，默认 NULL | 发布日期字符串 | 通知发布日期（R-11、R-16） |
| `cloud_time_windows` | `updated_at` | `TEXT` | 必填 | 时间字符串 | 更新时间（R-11、R-16） |
| `cloud_calendar_events` | `event_id` | `TEXT` | 必填（NOT NULL），主键 | 云端稳定字符串主键 | 校历事件唯一 ID（R-10、R-11、R-16） |
| `cloud_calendar_events` | `title` | `TEXT` | 必填（NOT NULL） | 非空标题 | 事件标题（R-10、R-11、R-16） |
| `cloud_calendar_events` | `event_date` | `TEXT` | 必填（NOT NULL） | YYYY-MM-DD | 事件日期（R-10、R-11、R-16） |
| `cloud_calendar_events` | `end_date` | `TEXT` | 可 NULL，默认 NULL | YYYY-MM-DD 或 NULL | 结束日期（R-10、R-11、R-16） |
| `cloud_calendar_events` | `term` | `TEXT` | 可 NULL，默认 NULL | 学期字符串或 NULL | 关联学期（R-10、R-11、R-16） |
| `cloud_calendar_events` | `category` | `TEXT` | 可 NULL，默认 NULL | 中文分类字符串 | 事件分类（R-10、R-11、R-16） |
| `cloud_calendar_events` | `source_url` | `TEXT` | 可 NULL，默认 NULL | 官方 URL 或 NULL | 来源链接（R-10、R-11、R-16） |
| `cloud_calendar_events` | `updated_at` | `TEXT` | 必填 | 时间字符串 | 更新时间（R-10、R-11、R-16） |
| `cloud_adapters` | `id` | `INTEGER` | 主键自增 | PRIMARY KEY AUTOINCREMENT | 自增序号（大小顺序即发布时间先后顺序）（R-02、R-16、R-17） |
| `cloud_adapters` | `version` | `TEXT` | 必填（NOT NULL） | UNIQUE 语义版本字符串（如 1.0.0） | 适配包版本号字符串（请求 /adapters/package?version= 用此值；首次为服务端按已有最大版本递增生成）（R-02、R-16、R-17） |
| `cloud_adapters` | `sha256` | `TEXT` | 必填（NOT NULL） | 64 位十六进制 SHA-256 | modules_spec 规范化 JSON 与 bundle_js（若有）拼接内容的 SHA-256（R-02、R-16、R-17） |
| `cloud_adapters` | `modules_spec_json` | `TEXT` | 必填（NOT NULL） | 合法 JSON 对象/数组字符串，过 05 与 06 schema 白名单校验 | 声明式采集配置 JSON（模块 URL、参数、表头映射、parser_id 等）（R-02、R-16、R-17） |
| `cloud_adapters` | `bundle_js` | `TEXT` | 可 NULL，默认 NULL | 可空字符串 | 可选纯函数解析补丁代码（iOS 客户端强制不执行它）（R-02、R-16、R-17） |
| `cloud_adapters` | `signature` | `TEXT` | 可 NULL，默认 NULL | Ed25519 签名 Base64 字符串 | 对 sha256 字节串的签名（bundle_js 非空时强制非空且验签通过才允许入库）（R-02、R-16、R-17） |
| `cloud_adapters` | `config_overrides` | `TEXT` | 可 NULL，默认 NULL | JSON 对象字符串或 NULL | 按 06 第 1.1 节允许的安全微调配置（客户端只接受收紧不放宽）（R-02、R-16、R-17） |
| `cloud_adapters` | `min_app_version` | `TEXT` | 可 NULL，默认 NULL | 语义版本字符串或 NULL | 最低兼容 App 版本提示（R-02、R-16、R-17） |
| `cloud_adapters` | `is_active` | `INTEGER` | 必填，默认 0 | 0 历史版本 / 1 当前生效；部分唯一索引保证最多一行 is_active=1 | 当前生效标记（R-02、R-16、R-17） |
| `cloud_adapters` | `published_by` | `TEXT` | 必填（NOT NULL） | 固定 'admin' | 发布来源标识（R-02、R-16、R-17） |
| `cloud_adapters` | `created_at` | `TEXT` | 必填，默认 datetime('now') | UTC datetime('now') | 发布时间（R-02、R-16、R-17） |
| `cloud_admin_audit` | `id` | `INTEGER` | 主键自增 | PRIMARY KEY AUTOINCREMENT | 审计自增主键（R-16、R-21、R-22） |
| `cloud_admin_audit` | `actor` | `TEXT` | 必填（NOT NULL） | 固定 'admin' 或 'system' | 操作者角色标识（R-16、R-21、R-22） |
| `cloud_admin_audit` | `action` | `TEXT` | 必填（NOT NULL） | 动作字符串常量（如 kb_publish、invite_create、invite_revoke、device_revoke、adapter_publish、auth_rejected） | 管理或安全动作类型（R-16、R-21、R-22） |
| `cloud_admin_audit` | `target` | `TEXT` | 可 NULL，默认 NULL | 对象标识（如 invite_id、account_id、版本号，非完整令牌） | 操作目标标识（R-16、R-21、R-22） |
| `cloud_admin_audit` | `detail_json` | `TEXT` | 可 NULL，默认 NULL | JSON 对象字符串（只放非敏感元数据如 count、version、http_status、reason_code） | 审计详情摘要（R-16、R-21、R-22） |
| `cloud_admin_audit` | `ip_hash` | `TEXT` | 可 NULL，默认 NULL | 客户端 IP 加盐哈希前 16 位或 NULL（不落原始 IP 防敏感） | 来源 IP 匿名指纹（用于排查爆破）（R-16、R-21、R-22） |
| `cloud_admin_audit` | `created_at` | `TEXT` | 必填，默认 datetime('now') | UTC datetime('now') | 审计时间（R-16、R-21、R-22） |


---

## 来源：05 §3 全局枚举登记表（前 120 行核心枚举）
## 3. 全局枚举登记表（与 `00_manifest.json` 的 enums 一一对应）

> 权威规则：`enum_home = "05"` 的 8 类枚举（`platforms`、`task_status`、`manual_reason`、`sse_events`、`error_codes`、`tool_names`、`data_layers`、`auth_state`）的唯一正文定义在本节第 3.1 表；第 9 类 `risk_action` 的唯一定义在 06（本节末尾附交叉引用，改 `risk_action` 只改 06）。
> 代码落盘规则：客户端/服务端代码里定义常量数组时必须与 `00_manifest.json` 对应数组**元素集合完全一致**，UI 显示一律查中文映射表（03 第 4 节与各表「中文含义」列），绝不把英文枚举原值直接展示给学生（例如界面不出现 `paused_risk` 字样，而显示「风控保护暂停中」）。

### 3.1 全局枚举逐值定义表

| 枚举类别 | 合法值 | 中文含义与使用场景 |
| :--- | :--- | :--- |
| `platforms` | `android` | Android 原生 App（APK 内测包或后续应用商店包）；支持声明式 `modules_spec` 与经严格验签的可选纯函数 `bundle_js` |
| `platforms` | `ios` | iOS 原生 App（TestFlight / App Store）；只运行内置解析器与声明式 `modules_spec`，强制忽略 `bundle_js`（`R-16`） |
| `platforms` | `web_pwa` | 浏览器 / PWA 形态（Expo Web 新版 3 Tab 页面或手机浏览器访问）；无后台教务 WebView 保活能力，教务登录态依赖当前浏览器容器 Cookie |
| `platforms` | `cloud_admin` | 云端管理员简易后台页面标识（`/admin-ui/*` 仅回环/SSH 隧道可访问）；`platforms` 枚举齐全保留，但学生客户端上报平台值只用 `android`/`ios`/`web_pwa` |
| `task_status` | `idle` | 空闲未执行：模块或任务尚未开始，或初始化后的静止态；`jwxt_module_status.status` 初始默认值 |
| `task_status` | `queued` | 已入队等待：同步请求已登记在 `JwxtSerialScheduler` 队列中，等待互斥锁或节流间隔到点（02 §3.1） |
| `task_status` | `running` | 执行中：正在 WebView 内发出同源请求、解析 HTML 或执行落库事务；同一时刻教务采集只允许 1 个 `running` 批次 |
| `task_status` | `paused_risk` | 风控暂停：触发 HTTP 412、滑块/验证码挑战、HTTP 403/429 或多次风控升级而熔断冷却中；冷却截止时间持久化在 `jwxt_module_status.cooldown_until` 与 `meta_kv`（`RISK-12`、`RISK-13`） |
| `task_status` | `need_login` | 需要本人重新登录教务：预检失败且 CAS 静默续期未成功或返回密码表单页；`manual_reason` 给出具体原因，抑制窗口见 `RISK-11` |
| `task_status` | `partial_done` | 部分完成（终态）：一批多模块任务中部分模块 `success`、其余模块失败/跳过（未触发整轮风控熔断），成功模块已落库不回滚（`R-05`） |
| `task_status` | `success` | 全部成功（终态）：本次任务/模块目标全部完成并落本地 SQLite 事务提交（0 行真空结果同样可以是 `success`，前提是页面与表结构校验确认非异常页） |
| `task_status` | `failed` | 失败（终态）：非风控暂停类的明确失败（如网络断开、请求超时 `RISK-07`、响应 schema 非法、参数校验失败）；旧数据保留不被覆盖 |
| `task_status` | `cancelled` | 已取消（终态）：用户主动点「取消同步」或离开登录页终止任务，通过 `AbortSignal` 立即中断节流 sleep 与桥请求；已提交的事务保留，未执行模块不执行 |
| `manual_reason` | `cas_password_form` | CAS 登录或静默续期响应为 HTTP 200 且页面含 `type="password"` 密码输入框 → 需本人到 `jwxt_login` 页输密码（`RISK-10`） |
| `manual_reason` | `captcha_slider` | 采集中途（非 CAS 正常登录首屏）弹出滑块/图形验证码挑战容器 → 触发风控冷却与手动处理提示（`RISK-13`），绝不程序滑块破解 |
| `manual_reason` | `risk_412` | HTTP 状态码 `412` 或短正文瑞数 JS 挑战特征（如 `r='m'`）→ `risk_action = abort_round` + `cooldown`，冷却 `60` 分钟（`RISK-12`） |
| `manual_reason` | `http_403_429` | 教务响应 HTTP `403` 或 `429` → `risk_action = abort_round` + `cooldown`，冷却 `120` 分钟（`RISK-13`） |
| `manual_reason` | `session_expired_no_tgt` | CAS 会话已失效（无可用 `CASTGC` 票据，请求 CAS 未走 302 `ticket=ST-` 票据签发流程直接回落登录页）→ 需手动重新登录（`R-06`） |
| `sse_events` | `meta` | SSE 首帧元信息：每段 HTTP 200 流的第一条业务事件，携带 `turn_id`、`conversation_id`、`round_index`、`turn_token`、配额快照 `quota` 等（05 §5） |
| `sse_events` | `delta` | 模型正文增量文本：`{turn_id, text}`，`text` 为当次新增字符串（客户端按顺序拼接到当前助手气泡，不替换全文）；上游 `reasoning_content` 不转发 |
| `sse_events` | `tool_call` | 请求手机执行一个本地/白名单工具：`{turn_id, round_index, tool:{id, name, arguments}}`，`tool.name` 必须属于 9 个 `tool_names` 之一 |
| `sse_events` | `tool_result` | 服务端工具批次派发收尾控制帧：`{turn_id, round_index, await_results:true, tool_call_ids:[...]}`，表示本段工具已派完、随后服务端正常关闭该段 HTTP 流等手机回传（注意与请求体 `tool_results` 数组区分，见 05 §5.2） |
| `sse_events` | `refresh_notice` | 数据新鲜度/刷新提醒横幅（流内非终态事件）：告知用户部分个人数据来自本地旧缓存或同步有变化，可继续接收后续 `delta` 与 `done` |
| `sse_events` | `auth_required` | 登录/授权提醒（流内非终态事件，专指教务个人会话需本人重登）：携带 `reason` 与 `manual_reason`，手机弹出「去登录教务」卡片，流可继续用旧数据作答并以 `done` 结束；云端令牌 401 不走此事件而走流开启前 HTTP 401 错误信封 |
| `sse_events` | `done` | 整轮对话正常完成（终态）：含 `citations`、`usage`、`data_as_of`、`model_fallback_used`、`truncated`、`quota`；收到后服务端关闭 HTTP 流，之后绝不再发任何事件 |
| `sse_events` | `error` | 流内错误（终态）：`code` 取 `error_codes` 枚举内值，附中文 `message` 与 `retryable`；发出后服务端立即关闭流，绝不再发 `done`（已收到的 `delta` 文本由客户端保留） |
| `error_codes` | `invalid_params` | 请求参数/字段类型/JSON Schema 不合法、多余未知字段、`turn_token` 校验失败、发布包 schema 或阈值校验失败、`modules_spec` 白名单外键、适配包哈希/签名非法或请求的适配版本不存在（主要 HTTP `400`；未匹配路由 HTTP `404` 也用此 code 配对应中文 message） |
| `error_codes` | `unauthorized` | 缺少 `Authorization: Bearer` 头、`device_token` 不存在或已过期（`RISK-21`）、管理令牌 `X-Admin-Token` 缺失或错误（HTTP `401`；客户端收到后引导激活或重试管理令牌，不自动抹掉本地学业数据） |
| `error_codes` | `invite_invalid` | 邀请码不存在、已过期、超过 `max_uses` 使用次数或邀请码本身被撤销（HTTP `401`；为避免枚举有效码，四者统一返回同一文案「邀请码无效或已失效，请核对后重试」，不区分具体哪一种） |
| `error_codes` | `invite_revoked` | 云端账号 `cloud_accounts.auth_state='revoked'` 或设备 `cloud_devices.status='revoked'` 被管理员主动封禁（HTTP `401`；客户端将本地 `auth_state` 转 `revoked` 并停止一切自动云端 AI 请求，本地个人库照常可看，`R-21`） |
| `error_codes` | `quota_exceeded` | 当日 AI 对话轮次已达 `quota_daily` 上限（HTTP `429`；`retry_after_seconds` 为距 UTC+8 次日零点的秒数；客户端自动本地模板降级并显示「今日 AI 对话额度已用完」标签，`RISK-08`） |
| `error_codes` | `rate_limited` | 触发每分钟/IP 频率限流（`RISK-09`）或全局/单 IP SSE 并发连接达上限（`RISK-16`）、Nginx `limit_req`/`limit_conn` 拦截（HTTP `429`；必须带 `retry_after_seconds`；Nginx 429 非 JSON 空页时客户端按 HTTP 状态码本地映射此 code） |
| `error_codes` | `need_login` | **手机本地/桥/工具内部错误码**（云端 FastAPI 从不返回此 code）：教务会话失效需本人重新登录时，桥消息 `error_code` 与本地工具 `data.error_message` 对应原因码（教务侧对应 `manual_reason` 见 `cas_password_form`/`session_expired_no_tgt`） |
| `error_codes` | `risk_cooldown` | **手机本地/桥/调度器内部错误码**（云端不返回）：教务风控冷却期（`cooldown_until` 未到期）或队列被手动暂停时拒绝发起教务网络请求使用的错误码；本地工具遇到时返回 `ok:false` 并提示预计恢复时间 |
| `error_codes` | `jwxt_upstream` | **手机本地/桥内部错误码**（云端不返回）：教务服务器返回 5xx、连接超时、网络不可达或返回非预期 HTML 且不属于密码页/风控特征时使用（原始 HTTP 状态码保留在桥消息 `http_status` 中） |
| `error_codes` | `model_unavailable` | 云端模型上游不可用：首 token/总超时（`RISK-15`）、连接失败重试耗尽、主备模型均失败熔断、SSE 超过 `RISK-16` 45 秒无事件进展。流未开启时返回 HTTP `503` JSON 错误信封；流开启后发 SSE `error`（`code='model_unavailable'`）并关流 |
| `error_codes` | `payload_too_large` | 请求体字节数超过 `RISK-17` 64 KB 上限，或 `/kb/search` 的 `q` 参数超过 200 字符、`/agent/chat` 单条提问超 8000 字符且拒绝截断等超限场景（HTTP `413`；`RISK-17` 与 AC-22） |
| `tool_names` | `get_timetable` | 查询个人学期/周/日课表节次（只读本机 `courses`+`sessions`+`terms`，输出字段与 `analysis.sessions_in_week` 对齐） |
| `tool_names` | `get_exams` | 查询个人近期考试安排与倒计时（只读本机 `exams`，对应 `analysis.exams_upcoming`） |
| `tool_names` | `get_grades` | 查询个人成绩明细与 GPA 概览（只读本机 `grades`+`student_facts`，对应 `analysis.latest_effective_grades`/`gpa_summary`/`failed_courses`） |
| `tool_names` | `get_credits_progress` | 查询各模块已通过/在修/缺口学分进度概览（只读本机 `grad_requirements`/`plan_courses`/`grades`/`student_facts`） |
| `tool_names` | `get_graduation_check` | 查询完整毕业要求核对结果（模块达标状态、官方缺口差值、未修/未过/在修清单，严格对应 `analysis.graduation_check`） |
| `tool_names` | `get_ddl_list` | 查询个人 DDL 待办列表与紧急程度分级（只读本机 `ddl_items`，对应 `analysis.ddl_list`） |
| `tool_names` | `get_jwxt_status` | 查询 8 个教务同步模块状态、数据新鲜度与 A 组业务只读状态摘要（读本机 `jwxt_module_status`/`biz_status_items`，只传脱敏白名单摘要） |
| `tool_names` | `search_local_kb` | 检索手机本地已缓存公开制度知识库（查本机 `doc_fts`/`doc_chunks`/`documents` 中文二元组 FTS，断网可用） |
| `tool_names` | `search_cloud_kb` | 检索云端最新公开制度知识库（手机工具执行器携带 `device_token` 调云端 `GET /api/v1/kb/search`，返回最新发布版本检索结果） |
| `data_layers` | `public_cloud` | 公开云端层：云端公开制度、通知、时间窗口、校历、办事入口与 `modules_spec` 配置，存云端 `cloud.db`，可下发给所有已激活设备 |
| `data_layers` | `public_local_cache` | 公开本地缓存层：同步到手机 `campus_local.db` 的公开表区域（`documents`、`doc_chunks`、`doc_fts`、公开 `notices`、`campus_services`、`time_windows`、`calendar_events`）；一键清除个人数据默认保留（除非用户勾选同时清缓存） |
| `data_layers` | `personal_local` | 个人本地层：手机个人成绩、课表、学分、计划、考试、DDL、学籍摘要、`biz_status_items`、本地聊天记录与 Diff 流水；原始整表绝不上传云端，只在工具调用时把过滤+截断+脱敏后的最小结果放入 `tool_results` 临时转发 |
| `data_layers` | `session_local_only` | 会话与凭证禁区层：Cookie/`CASTGC`/`JSESSIONID`/`device_token`/教务密码/原始未脱敏 HTML 缓冲；存系统 WebView Cookie 沙盒、`expo-secure-store` 或瞬时内存；**绝不进入任何 HTTP 上云请求体（除 `Authorization: Bearer` 请求头本身携带 `device_token` 外）与模型 prompt** |
| `data_layers` | `model_context_transient` | 模型推理瞬时上下文层：单次请求装配的 system prompt、脱敏后 `messages` 与 `tool_results`、公开检索片段；只存在于云网关进程内存与手机当次对话内存，云端不落 SQLite、不写日志，`done`/`error` 后立即释放引用 |
| `auth_state` | `anonymous` | 未激活/已解绑/令牌过期清理后：本地 `expo-secure-store` 无有效 `campus_device_token`；可查看本地公开缓存与本地个人数据，可手动发起激活；调云端需令牌接口直接由本地拦截不发出（权限矩阵见 02 第 5 节） |
| `auth_state` | `invite_pending` | 激活填写中/提交中过渡态：正式模式用户在激活界面已输入邀请码、内测模式用户点 `开始内测`，正在提交 `/auth/activate`，尚未拿到 `device_token`；此状态下本地尚无云端凭证，不可调需 Bearer 的接口 |
| `auth_state` | `active` | 已激活可用：`device_token` 已存入 `expo-secure-store`（key `campus_device_token`）且云端 `cloud_accounts.auth_state='active'`、设备 `status='active'` 且令牌未过期；允许调 `/agent/chat` 与 `/kb/*`、`/adapters/*`（仍受配额与限流约束） |
| `auth_state` | `revoked` | 被云端停用/封禁：客户端收到 HTTP 401 `invite_revoked` 后进入；保留本地个人学业数据可离线查看，但停止一切非用户手动重新激活的云端请求，界面显示中文停用横幅与联系管理员说明 |

**第 9 类 `risk_action` 交叉引用（唯一定义在 06，此处只列值方便对照，规则解释以 06 为准）**：`abort_round`（中止本轮剩余模块）、`cooldown`（进入计时冷却）、`pause_queue`（暂停自动同步队列直到用户手动恢复）、`need_manual_login`（转本人手动登录教务）、`skip_item`（跳过当前 A 组子项继续下一子项）、`fallback_template`（降级使用本地模板引擎回答）。

### 3.2 局部字段固定取值集（代码常量白名单，不进 manifest 全局 enums，避免双处维护）

以下取值只服务于特定数据库列或子配置字段，与上表全局枚举严格区分（例如 `jwxt_module_status.status` 用上面的 `task_status` 全局枚举，而旧 `sources.status` 用基线注释里的局部集合）：

| 字段 / 作用域 | 固定合法取值（代码常量） | 说明与落库位置 |
| :--- | :--- | :--- |
| 同步模块 `module_key`（8 个） | `grades`、`xsxyqk`、`plan_courses`、`timetable`、`exams`、`warning`、`biz_status`、`notices` | 首次基线同步顺序严格按此从左到右执行（`R-04`，02 F-04）；用于 `jwxt_module_status.module_key`、`modules_spec.modules[].module_key`、工具 `get_jwxt_status` 入参筛选 |
| A 组自动只读子项 `item_key`（7 个） | `xkmd`、`yxkc_filter_result`、`textbook_detail`、`textbook_fee`、`xyyj`、`person_info`、`thesis_grade` | 02 表 2.1 A 组，`biz_status_items.item_key` 与 `modules_spec.biz_items[].item_key`；`mode` 恒为 `query_readonly` |
| B 组人工入口 `item_key`（8 个） | `course_pre_select`、`course_self_select`、`xk_confirm`、`bk_confirm`、`cx_apply`、`credit_apply`、`major_change_fx`、`thesis_flow` | 一一对应 02 表 2.1 B 组 8 行；`modules_spec.link_only` 数组长度固定为 **8** 且不重复 `item_key`；`credit_apply`（主 `N306010`，另含大英认定 `N306115`）、`major_change_fx`（主 `N106204`，另含辅修 `N1053`、学籍异动 `N102020`）、`thesis_flow`（主 `N532530`，另含题目修改 `N532520`、查重 `N532541`）为多入口子项：`link_only[].entry_path` 只写主入口路径，其余备选入口路径固定放在客户端常量 `B_GROUP_EXTRA_LINKS`（精确表见 §6.6.4）作为「打开官方页面」备选按钮，不在 `modules_spec` 中加任何额外键；所有主/备选路径的自动 fetch 与自动 POST 一律硬拒绝 `denied_hard`（AC-17） |
| 同步触发源 `trigger` | `app_open`、`manual`、`pre_ask`、`resume_after_login`、`first_baseline` | 02 F-04/F-05 与 `JwxtSerialScheduler` 入队触发类型；队列优先级顺序 `manual` > `resume_after_login` > `pre_ask` > `first_baseline` > `app_open`（04 §4.1） |
| Diff 变更类型 `change_type` | `added`、`updated`、`removed`、`status_changed` | `sync_diff_events.change_type` CHECK 约束值；首次空库基线灌入时为避免刷屏，每个模块最多合并写 1～5 条汇总型变更事件（如「已同步本学期课表共 28 节」），日常增量刷新才逐门/逐项写 `summary_cn` |
| 内置解析器 `parser_id`（6 个） | `grades_table`、`xsxyqk_tables_and_summary`、`timetable_grid_or_list`、`exams_table`、`simple_table`、`notice_list` | 06 §4.4 内置解析器枚举，`parser_id` 只允许这 6 个值，云端与手机双层校验 |
| 模块采集 `mode` | `query_readonly`、`link_only` | `query_readonly` 才允许自动 `fetch`；`link_only` 仅供用户本人手动打开官方页面（AC-17） |
| 时间窗口状态 `status`（实时计算，不落库） | `upcoming`、`open`、`closed` | 02 F-11 计算规则：起止时间齐全时 `now < start_at` → `upcoming`，`start_at <= now <= end_at` → `open`，其余 → `closed`；若起止不全则归为 `upcoming`（`start_at` 存在且未来未到）或 `closed`（`end_at` 已过）并在卡片注明「具体日期见通知原文」；UI 只显示中文「未开始 / 正在进行 / 已结束」 |
| DDL 紧急等级 `level`（实时计算） | `overdue`、`urgent`、`soon`、`normal`、`done` | `analysis.ddl_list` 原样值：`status=='done'` → `done`；`hours < 0` → `overdue`；`< 24` → `urgent`；`< 72` → `soon`；其余 → `normal`；UI 转中文「已逾期 / 紧急 / 临近 / 常规 / 已完成」 |
| 毕业模块达标状态 `status` | `met`、`projected`、`gap` | `analysis.graduation_check` 原样值（`gap<=0.005` → `met`，否则 `projected>=req-0.005` → `projected`，其余 → `gap`）；UI 转中文「已达标」「在修可覆盖」「仍有缺口」（07 门禁三第 6 条） |
| `sources.status`（基线列） | `ok`、`unverified`、`error`、`disabled` | 来自 `app/schema.sql` 列注释 `ok/unverified/error/disabled`；只写这四个值，绝不把 `need_login` 写进 `sources.status` |
| `sync_logs.status`（基线列） | `ok`、`failed` | 只写这两个字符串；每个完成的模块（或完成的批次，与 `sources.source_key` 对应）写一行日志，`message` 只写行数统计与错误码，不写 Cookie 或页面原文 |
| `sources.auth_mode`（基线列） | `cas`、`browser`、`manual`、`demo` | 新手机端真实教务登录统一写 `'cas'`；演示数据种子为 `'demo'`（新手机库不跑演示种子） |
| 本地会话消息 `role` | `user`、`assistant`、`system_notice` | `chat_messages.role` CHECK 约束值；发给云端的 `messages` 数组里只含 `user`/`assistant`（`system_notice` 只在本机展示，不发送给模型） |
| 桥消息响应 `type` | `jwxt_fetch_result`、`jwxt_probe_result`、`jwxt_dom_result` | 05 §6.7 WebView 桥回传消息 `type` 字段取值，与请求动作一一对应 |

| 回答模式标签 `mode_label`（`chat_messages.mode_label` 与 UI 徽标） | `null`（正常云端 AI 完成，不显示降级标签）、`离线模式`、`额度用尽·本地作答`、`服务繁忙·本地作答`、`AI 暂不可用·本地作答`、`已停止生成` | 闭合 5 个中文字符串 + `null`，除此之外不写任何其它值。具体中文原因句（如 AC-08 的「今日 AI 对话额度已用完」、04 的「AI 服务暂时开小差，已用本地数据作答」、限流「请求太频繁，已用本地数据作答」）显示在气泡下方独立副标题/横幅里，绝不塞进 `mode_label` 造成标签无限膨胀 |
| 云端审计动作 `cloud_admin_audit.action` | `publish_kb`、`publish_adapters`、`create_invites`、`revoke_invite`、`update_account` | 5 个管理动作代码值；回滚知识库/适配包本质是新版本号重发，分别复用 `publish_kb` / `publish_adapters`，并在 `detail_json` 内写 `{"rollback_of_version": <历史版本或 semver>, ...}`（07 §4.2.3 只要求审计记录 `rollback_of_version`，不新增 action 代码值） |
| 手动备注/非枚举短文本字段 | `jwxt_module_status.note`（任意中文短句 ≤200 字）、`jwxt_module_status.last_error`（`null` 或 `error_codes` 值，或 `status` 为 `need_login`/`paused_risk` 时存对应 `manual_reason` 代码） | `last_error` 在 `need_login`/`paused_risk` 时与 `manual_reason` 对齐，工具 `get_jwxt_status` 直接把该列原值透出为 `last_error`（并在 `manual_reason` 字段单独输出 5 枚举或 `null`，见 §6.3） |

### 3.3 `meta_kv` 预定义键登记表（手机本地非敏感键值，`key` 主键）

`meta_kv` 是本地通用键值表（`key TEXT PRIMARY KEY, value TEXT NOT NULL`）。除下表预定义键外不写其他键；**严禁**把 `device_token`、密码、`CASTGC`、Cookie 写进 `meta_kv`（`auth_state` 只存 `auth_state` 全局枚举字符串本身）：

| `key` | `value` 字符串内容与格式 | 写入与清除规则（关联 R 编号 / RISK） |
| :--- | :--- | :--- |
| `active_student_id` | 十进制整数字符串，如 `"3"`（`students.id`） | `person_info` 预步骤 UPSERT `students` 后写入（02 F-04）；一键清除个人数据时删除（AC-20） |
| `auth_state` | `auth_state` 全局枚举字符串（`anonymous`/`invite_pending`/`active`/`revoked`） | 仅镜像登录态标记供冷启动首帧同步读取；真正的 `device_token` 只从 `expo-secure-store` key `campus_device_token` 读（AC-21）；解绑置 `'anonymous'`（`R-21`） |
| `first_baseline_done` | `'0'` 或 `'1'`（默认无行视为 `'0'`） | 首次基线 8 模块跑完（允许 `partial_done` 至少 1 模块成功落库后按 02 F-04 规则，正式口径为基线流程完成无中断）写 `'1'`；一键清除删除（`R-04`） |
| `public_kb_version` | 非负整数字符串（如 `"12"`，初始 `"0"`） | 仅在 `/kb/sync` 事务成功提交且 `version` 变化时更新为 `String(resp.version)`（`R-10`） |
| `kb_synced_at` | 本地 ISO 时间 `YYYY-MM-DDTHH:MM:SS`（UTC+8） | 每次 `GET /api/v1/kb/sync` 返回 HTTP 200 且客户端 schema 校验通过并成功提交事务（含 `is_full:false` 空增量核对）时更新；用作 `RISK-19` 云端公开库最小检查间隔 `6` 小时门禁基准（§4.3.3） |
| `last_sync_at` | 本地 ISO 时间 `YYYY-MM-DDTHH:MM:SS` | 任意一轮同步结束（含 `partial_done`）写本轮结束时间（`R-05`） |
| `last_full_success_at` | 本地 ISO 时间 | 一轮 `first_baseline`/`manual`/`app_open` 全部计划模块 `success`（非 `partial_done`）时更新；供 `RISK-03` `app_open` 120 分钟间隔门禁判断 |
| `last_manual_batch_started_at` | 本地 ISO 时间 | 用户手动触发同步被受理（未被冷却拒绝）的那一刻写入；供 `RISK-04` 180 秒手动冷却判断（重启后仍有效） |
| `quota_daily` | 正整数字符串（数值阈值唯一来源为 06 `RISK-08`，当前默认 `"20"`） | 激活响应、`auth/status`、`meta.quota` 或 `done.quota` 返回时镜像更新（`RISK-08`） |
| `quota_used_today` | 非负整数字符串 | 同上镜像更新，同时本地记录对应 UTC+8 日期于内存（跨日显示前向服务端 `auth/status` 核对，服务端永远权威） |
| `cooldown_until` | 本地 ISO 时间或空字符串 `""` | 全局/队列级冷却截止时间镜像；与 `jwxt_module_status.cooldown_until` 双备份，App 冷启动恢复冷却，冷却内发教务请求数 `=== 0`（AC-07，`RISK-12/13`） |
| `risk_cooldown_until` | 本地 ISO 时间或空字符串 `""` | 06 §2.2 指定的风控冷却持久化备份键，与 `cooldown_until` 同事务写入同一值（AC-07 重启恢复依据） |
| `need_login_at` | 本地 ISO 时间或空字符串 `""` | 进入 `need_login` 时写入，用于 `RISK-11` 30 分钟自动重试抑制；重登成功清空 `""`（`R-06`） |
| `risk_queue_paused` | `'0'` 或 `'1'`（默认 `'0'`） | `RISK-13` 7 天内满 3 次风控事件时置 `'1'`（`pause_queue`）；用户手动确认「已了解，恢复同步」后才清 `'0'` 并清空 `risk_event_log`，程序绝不自动清零（AC-07） |
| `risk_event_log` | JSON 数组字符串，元素 `{"ts":"YYYY-MM-DDTHH:MM:SS","manual_reason":"<manual_reason 或 risk_412/http_403_429/captcha_slider 对应代码>"}` | 每次命中 412/滑块/403/429 风控时追加并裁剪掉 7 天前的元素；供 `RISK-13` 7 天 3 次升级判定（`RISK-13`） |
| `active_crawl_task` | JSON 对象字符串 `{"task_id":"...","trigger":"<trigger>","started_at":"...","current_module":"<module_key>"}` | 同步批次开始写、正常结束删；App 冷启动若发现残留该键，把上次中断的 `running` 模块状态置 `failed`、`last_error='jwxt_upstream'`、`note='上次同步因应用退出中断'`，然后删除本键，**绝不自动重发请求**（06 §3 残留锁清理） |
| `pending_wipe` | JSON 对象字符串 `{"in_progress":true,"done_steps":["step_01",...]}` | 一键清除开始前在独立事务写入，每完成一个清除子步骤立即追加记录；中途闪退/杀进程后下次冷启动在进 UI 前读取并**只执行未完成的剩余步骤**，全部完成后删除本键并 `VACUUM`（AC-20 崩溃恢复 100% 指标） |
| `notification_permission_denied` | `'0'` 或 `'1'`（默认无行当 `'0'`） | `expo-notifications` 请求权限被用户拒绝时置 `'1'`；冷启动自动排程前读到此键为 `'1'` 时**只静默重排已授权状态检查、绝不自动调 `requestPermissionsAsync` 弹系统权限框**（AC-18：拒绝后冷启动自动弹框 `=== 0`），仅用户在设置页主动点「开启本地提醒」时才重新请求权限 |
| `sync_daily_counter` | JSON 对象字符串 `{"date":"YYYY-MM-DD","rounds":0,"manual_total":0,"module_manual":{}}` | `RISK-06` 指定键名：每天首次读取若 `date` 不等于手机本地今天日期（Asia/Shanghai）则重置为 `{"date":今天,"rounds":0,"manual_total":0,"module_manual":{}}`；整轮/多模块批次开始时 `rounds + 1` 原子写回（`rounds > daily_round_cap`（默认 8）则拒绝整轮）；手动单模块补刷同时 `manual_total + 1` 与 `module_manual[module_key] + 1`（强制 `manual_total <= 24` 且各模块 `module_manual[k] <= 24`）；一键清除 `step_04` 删除本键 |
| `server_base_url` | 合法 origin 字符串，默认 `"http://43.136.53.73"` | 仅由 `serverUrlPolicy` 校验 + `/health` 自检通过后写入（§4.1、§6.7.7，`R-23`） |
| `active_adapter_version` | 语义版本字符串如 `"1.0.3"` 或固定字符串 `"builtin"` | 适配包验签+schema+静态扫描通过并原子落盘 `active_adapter.json` 后更新；回退内置默认时写 `"builtin"`（`R-16`） |
| `adapter_reject_reason` | 短原因代码字符串（如 `"sha256_mismatch"`、`"signature_invalid"`、`"static_scan_blocked"`、`"schema_invalid"`、`"ios_bundle_skipped"`）或 `""` | `adapterLoader` 拒载原因本地记录（不含代码正文、URL 或敏感串），用于设置页「适配规则状态」展示与单测断言（`R-16`） |


---

## 来源：05 §4.1 接口总则
### 4.1 通用约定（Base URL、鉴权、编码、超时、跨域）

1. **Base URL 与路径前缀**：
   - 试用期直连 IP：`http://43.136.53.73`（Nginx `80` 端口对外，反代到服务器回环 `127.0.0.1:8011`）。客户端明文 HTTP 白名单例外**只允许 `43.136.53.73` 这一个 IP**（Android `networkSecurityConfig` 的 `<domain>` 与 iOS `NSExceptionDomains` 严格配置，正式切换 HTTPS 后删除该例外，`R-23`）。
   - 正式期备案域名：`https://api.<主域名>`（ICP 备案通过并签发证书后启用，80 跳转 443）。
   - 所有新版云端 API 路径统一以 `/api/v1` 开头（下表路径均为完整服务端路径）；`server_base_url` 存储在 `meta_kv`（非敏感配置，默认值 `http://43.136.53.73`），用户在设置页修改地址时必须通过 `serverUrlPolicy`（`client/src/net/serverUrlPolicy.ts`）校验：规范化去掉末尾 `/` 后，① 内测包（`app.config.ts` 的 `extra.trialHttpIpEnabled === true`）仅额外放行**精确等于 `http://43.136.53.73`**；② 任意构建放行 `https://<非 IP 字面量域名>`（hostname 非 IPv4 点分数字、非 `localhost`、非 IPv6 环回）。**任何构建都拒绝 `http://127.0.0.1`、`http://localhost`、局域网 IP 或其它公网 IP 的 `http://` 地址**——手机上的 `127.0.0.1` 是手机自己不是云服务器，AC-23 实测保存 `http://192.168.x.x` 一律拒绝并保留旧 URL。除字符串白名单外，候选地址还须先通过 `GET <候选 origin>/api/v1/health`（超时 `15` 秒、返回 JSON 满足 `ok === true && service === 'campus-agent-cloud'`）自检才写入 `meta_kv.server_base_url`，自检失败保持旧地址不变并提示「新服务器地址连不上，已保留原地址」（与 02 F-23 一致）。原生层明文配置同步收口：试用期 Android `networkSecurityConfig` `<domain includeSubdomains="false">43.136.53.73</domain>` 与 iOS `NSAppTransportSecurity.NSExceptionDomains` 仅含 `43.136.53.73`（全局 `usesCleartextTraffic: false`、`NSAllowsArbitraryLoads: false`），AC-23 断言原生明文 IP 集合在试用包严格 `=== {"43.136.53.73"}`、正式包 `=== 0` 个（`R-23`）。
2. **鉴权方式（三档严格区分）**：
   - **公开免令牌**：仅 `GET /api/v1/health`（供 Nginx/运维探活，不泄露任何业务或配置数据）。
   - **激活接口**：`POST /api/v1/auth/activate` 不带 Bearer 令牌；正式模式凭请求体 `invite_code` 鉴权，内测阶段 `invite_code` 可缺省（设备自动激活）；按客户端 IP 限流（`RISK-09`：正式模式 `5` 次/10 分钟/IP；内测免邀请码自动激活 `60` 次/10 分钟/IP）。
   - **学生设备令牌（Bearer）**：其余全部学生侧接口（`/auth/status`、`/auth/unbind`、`/agent/chat`、`/kb/*`、`/adapters/*`）必须带请求头 `Authorization: Bearer <device_token>`（`device_token` 从 `expo-secure-store` 读取，**绝不出现在 URL query**）。按 02 第 5 节权限矩阵：未激活（`anonymous`）设备调这些接口返回 HTTP `401` `unauthorized`（手机客户端在未激活时本地直接拦截不发出请求并引导激活/展示本地缓存，E2E 直接测云端接口时无令牌同样 401）。
   - **管理员令牌（X-Admin-Token）**：`/api/v1/admin/*` 必须带请求头 `X-Admin-Token: <CAMPUS_ADMIN_TOKEN>`（只接受请求头，不接受 query/cookie 传令牌，防止日志泄露）。Nginx 对 `/api/v1/admin/*` 与 `/admin-ui/*` 配置 `allow 127.0.0.1; deny all;`：外网直接访问一律返回 HTTP `403`（纯 Nginx 拦截，不进入 FastAPI）；管理员在 IP 试用阶段只能通过 SSH 本地端口转发（`ssh -L 18011:127.0.0.1:8011 ubuntu@43.136.53.73` 后连 `http://127.0.0.1:18011`）或直接在服务器本机调用。正式域名 HTTPS 阶段如需公网访问管理接口，仍须保持「Nginx 管理来源 IP 白名单 + `X-Admin-Token`」双条件。
   - **CSRF 与跨域（CORS）**：接口鉴权全部走自定义请求头（`Authorization` / `X-Admin-Token`），**不使用 Cookie 鉴权**，天然免疫浏览器跨站请求伪造（CSRF），因此不设置 CSRF Cookie、不需要 CSRF token 字段。CORS 默认关闭跨源放行（`allow_origins` 由环境变量 `CAMPUS_CORS_ORIGINS` 逗号分隔显式给出，默认空字符串即仅同源可访问；绝不配置 `allow_origins=["*"]` 与 `allow_credentials=True` 组合）。管理简易页面 HTML 由 FastAPI `FileResponse` 提供，但管理数据请求必须另带 `X-Admin-Token`；管理令牌在管理页内只存 `sessionStorage` 或 JS 内存，绝不写 Cookie 或 `localStorage`。
3. **请求与响应编码 / 时间格式 / 超时**：
   - JSON 一律 `Content-Type: application/json; charset=utf-8`（UTF-8 编码）。客户端普通 JSON 请求默认超时 `15` 秒（`RISK-15` `gateway.client_http_timeout_seconds`）。
   - 时间字段格式约定（字符串或 `null`）：带 `Z` 或 `+08:00` 偏移的 ISO 8601 用于云端跨端时间戳（如 `token_expires_at`、`quota_reset_at`、`server_time`、`token_expires_at`）；`YYYY-MM-DD` 用于自然日（如 `usage_date`）；手机本地无时区 `YYYY-MM-DDTHH:MM[:SS]` 用于教务本地时间（如 `exam_at`、`last_success_at`、`cooldown_until`），解析统一按 `Asia/Shanghai` 处理。`start_at`/`end_at` 在云端窗口表中使用 `YYYY-MM-DDTHH:MM` 或 `YYYY-MM-DDTHH:MM:SS` 本地时间格式（无偏移，按 `Asia/Shanghai` 解释），客户端 `new Date(str.replace(' ', 'T'))` 前统一规范分隔符再比较。
4. **统一错误响应信封（非 SSE 的 HTTP 非 2xx 响应一律用此 JSON 结构，包括 FastAPI `HTTPException`、Pydantic `RequestValidationError` 与 404 路由未找到的全局 exception handler）**：

```json
{
  "error": {
    "code": "invalid_params",
    "message": "中文可读错误说明（不含堆栈、SQL、文件路径、密钥或原始输入正文）",
    "retry_after_seconds": null,
    "details": null
  }
}
```

   - `code`：字符串，**只允许取 `error_codes` 11 个枚举值之一**（绝不自造 `not_found`、`internal_error` 等枚举外 code；路由不存在时 HTTP 状态码 `404` 但 `code` 填 `invalid_params`；未预期服务端内部异常捕获后返回 HTTP `500` 与通用兜底 code——非对话接口返回 `invalid_params` 且 `message` 写「服务暂时处理失败，请稍后再试」，对话接口未开流前返回 `model_unavailable` 或 HTTP `503`）。
   - `message`：字符串，中文面向用户或管理员的可读说明；HTTP `401` `invite_invalid` 固定文案「邀请码无效或已失效，请核对后重试」。
   - `retry_after_seconds`：整数秒或 `null`。凡 `code` 为 `rate_limited` 或 `quota_exceeded` 时必须为正整数（`rate_limited` 给限流窗口剩余秒数或建议值——SSE 并发满建议 `5`，分钟限流建议窗口剩余秒数；`quota_exceeded` 给距 UTC+8 次日零点的秒数，`RISK-08`）。
   - `details`：对象或 `null`；只允许放安全的结构化补充信息（如 `{"field": "q", "max_length": 200}` 或发布包校验的字段路径列表 `{"invalid_fields": ["documents.0.source_url"]}`），**严禁**回显完整请求体、`tool_results` 原文、令牌或 SQL。
   - `details.reason` 闭集登记表（客户端确定性分支只认下表 6 个 `reason` 值，其余字段仅作展示辅助）：

| HTTP 状态码 | `error.code` | `details.reason` | 其它 `details` 键 | 触发条件与客户端动作 |
| :--- | :--- | :--- | :--- | :--- |
| 400 | `invalid_params` | `credential_detected` | `{}`（无额外必填键） | 云端检出递归凭证键或原文残留 `CASTGC=`/`JSESSIONID=`/`Authorization: Bearer`/`ST-` 票据模式（AC-13）；客户端**绝不自动重发**，切 `R-14` 本地模板作答 |
| 400 | `invalid_params` | `forbidden_key` | `{"field_path": "client_context.student_no"}`（只给键路径不回显值） | 请求体含禁用 JSON 键名（规则见 §4.3.1）；客户端**绝不自动重发**，切本地模板作答（`R-13`） |
| 400 | `invalid_params` | `turn_token_invalid` | `{}` | 续传 `turn_token` 缺失/格式错/HMAC 或日期（今、昨两日容差）不匹配；客户端仅允许自动重发 **1 次**全新首轮（新 `turn_id`、`tool_results=[]`） |
| 400 | `invalid_params` | `schema_invalid` | `{"invalid_fields": ["messages.2.role"]}`（字段路径数组 ≤20 项） | Pydantic 结构/类型/`extra="forbid"`/`stream!=true`/末条非 user 等校验失败；自动重发 `0` 次，本地模板兜底 |
| 413 | `payload_too_large` | `question_too_long` | `{"max_length": 8000}` | 最后一条 user 提问长度 `> 8000` 字符（`RISK-17`）；提示用户缩短问题，本次用本地模板尝试作答 |
| 413 | `payload_too_large` | `request_body_too_large` | `{"max_bytes": 65536}` | `/agent/chat` 原始请求体字节数 `> 65536`（`RISK-17`）；客户端裁剪非必要上下文后本次直接走本地模板，不盲目重发 |

   - **客户端解析铁律**：客户端收到非 2xx 响应时先看 HTTP 状态码与 `Content-Type`：只有 JSON 才尝试 `JSON.parse`；若遇到 Nginx 直接返回的 HTTP `429`/`502`/`503`/`504` HTML 错误页，客户端按状态码本地映射 `rate_limited`（429）或 `model_unavailable`（502/503/504，非对话接口映射为网络繁忙中文提示）处理，绝不因解析 HTML 抛未捕获异常导致闪退。


---

## 来源：05 §4.2 `/api/v1/health` 行
| `GET /api/v1/health` | 低风险只读探活；免令牌公开；CSRF 不适用（无 Cookie 鉴权） | 无请求体；无 Query 参数 | `ok`（布尔，恒 `true`）、`service`（字符串 `"campus-agent-cloud"`）、`version`（字符串，云端应用版本如 `"1.0.0"`）、`kb_version`（整数，当前公开库最大 `version`，未发布过为 `0`）、`time`（字符串，UTC ISO 时间）；另含两个版本提示字段：`min_app_version`（字符串，默认 `"1.0.0"`，服务端 `.env` `MIN_APP_VERSION` 注入，客户端 `app_version` 低于它时按 02 F-19 非阻断提示升级）、`android_apk_url`（字符串或 `null`，服务端 `.env` `ANDROID_APK_URL` 注入的外部对象存储/网盘 https 下载页链接，**严禁填本服务器 `43.136.53.73` 地址**） | 正常 200；极端过载 `rate_limited`（429） | R-22、R-23、R-19 |

---

## 来源：05 §7.3 与 §7.4 前 2 条
### 7.3 云端 `cloud/.env` 环境变量契约表（仅服务器 `/opt/campus-agent/cloud/.env` 持有，`R-14`、`R-15`、`R-16`、`R-22`）

- **文件位置与权限**：服务器路径固定 `/opt/campus-agent/cloud/.env`；属主与权限固定 `chown ubuntu:ubuntu /opt/campus-agent/cloud/.env && chmod 0600 /opt/campus-agent/cloud/.env`；systemd 服务单元 `campus-agent.service` 通过 `EnvironmentFile=/opt/campus-agent/cloud/.env` 加载（应用内再用 `os.environ` 读取，**不需要** `python-dotenv` 依赖）。`.env` **严禁提交 Git、严禁下发到手机、严禁写入任何日志**。修改 `.env` 后重启只执行 `systemctl restart campus-agent`（**绝不碰 `job-auto` 服务与 `8012` 端口**）。

| 变量名 | 是否必填 | 默认值 / 格式要求 | 读取位置、作用与安全自检（关联 R 编号 / RISK） |
| :--- | :--- | :--- | :--- |
| `CAMPUS_MODEL_BASE_URL` | 可选 | 默认 `https://dashscope.aliyuncs.com/compatible-mode/v1`（阿里云百炼 OpenAI 兼容接口根地址） | `cloud/model_gateway.py` 启动读取，`rstrip('/')` 后使用；**启动自检硬拒绝**：`urlparse` 后的 `hostname` 若为 `localhost`、`127.0.0.1`、`0.0.0.0`、`::1` 或协议不是 `https:`（除非显式测试环境覆盖——生产配置强制 https）则直接抛 `RuntimeError` 拒绝启动，防止误配成家里电脑的 `127.0.0.1:3000`（`R-14`、云端永不依赖家里电脑代理红线） |
| `CAMPUS_MODEL_API_KEY` | 生产对话必填（未填时允许启动探活但不允许对话） | 阿里云百炼 API Key 字符串（形如 `sk-...`），无默认明文值 | 只在服务端构造上游 HTTP 请求头 `Authorization: Bearer <key>` 时读取，**永不打印、永不放进 SSE `meta`/`done` 或错误 `details`**。若进程启动时本变量为空：`/api/v1/health` 仍正常返回 `ok:true`（方便服务器刚初始化时先联调激活与公开库），但任何需要调用上游模型的 `POST /agent/chat` 在进入模型调用前直接返回 HTTP `503` `error.code='model_unavailable'`（`details.retryable=true` 或按 §4.2 错误格式），客户端按 §5 降级到本地作答（`R-09`、`R-14`） |
| `CAMPUS_MODEL_NAME` | 可选 | 默认 `qwen-plus` | 主模型名（非空字符串，长度 `<= 64`，仅允许字母数字与 `._-`）；写入 SSE `meta.model` 初值（`R-14`） |
| `CAMPUS_MODEL_FALLBACK_NAME` | 可选 | 默认 `qwen-turbo` | 回退模型名（同字符约束，且不得与主模型名形成空回退循环）；`RISK-15` 规定仅在尚未发出任何 `delta` 或 `tool_call` 且满足首 token `30` 秒/上游异常条件时最多回退 `1` 次 |
| `CAMPUS_ADMIN_TOKEN` | **必填（缺失或强度不足拒绝启动）** | 高强度随机字符串，长度 **`>= 32`** 字符（建议服务器上执行 `python3 -c "import secrets; print(secrets.token_urlsafe(32))"` 生成 43 位随机串） | 两个且仅两个用途（`cloud/auth.py`、`cloud/turn_token.py`）：① 用 `hmac.compare_digest` 常量时间比对 `/api/v1/admin/*` 的 `X-Admin-Token` 请求头；② 派生 `turn_token` 的 HMAC 根密钥 `HMAC_SHA256(key=CAMPUS_ADMIN_TOKEN.encode(), msg=b'campus-agent-turn-token-v1')`（见 §5）。启动自检 `len(value.strip()) < 32` 或为常见占位词（`admin`、`changeme`、`123456` 等）直接抛错拒绝启动（`R-21`） |
| `QUOTA_DAILY_DEFAULT` | 可选 | 默认字符串 `'20'`（整数范围 `1..1000`） | `/auth/activate` 给新激活 `cloud_accounts.quota_daily` 列写入的默认值；非整数或越界时启动自检报错拒绝启动（`RISK-08`） |
| `CLOUD_DB_PATH` | 可选 | 默认 `/opt/campus-agent/cloud/data/cloud.db` | 云端 SQLite 文件路径；**启动安全自检**：解析绝对路径后若等于旧本地 MVP 库路径（仓库 `data/campus.db` 或 `/opt/campus-agent/current/data/campus.db`）或位于 `/opt/job-auto` 目录之下，立即抛 `RuntimeError` 拒绝启动（防云端误开个人库，守住云端 0 个人表与 JobAuto 隔离红线，`R-15`） |
| `ADAPTER_PUBLIC_KEY_HEX` | 可选（含 `bundle_js` 的适配包发布前必须配） | 64 位小写 hex Ed25519 **公钥**字符串，默认空串 `""` | 必须与手机端 `client/constants/adapterPubkey.ts` 的 `ADAPTER_PUBLIC_KEY_HEX` **逐字符相等**（单测/部署核查脚本比对）；服务端 `POST /admin/adapters/publish` 验签 `signature` 时使用，当请求带非空 `bundle_js` 而本变量未配置成合法 64 hex 时返回 `400 invalid_params`。**公钥不是机密；Ed25519 私钥 seed 永不写入 `.env`**（`R-16`） |
| `CAMPUS_CORS_ORIGINS` | 可选 | 默认 `""`（空串表示不开启任何跨域 `CORS` 头） | 需要浏览器跨域访问管理 API 时才填逗号分隔的精确来源（如 `https://admin.example.com`）；**严禁填 `*`**（启动自检发现 `*` 直接拒绝启动）；手机原生 App `fetch` 与同源管理页面 `/admin-ui` 均不依赖宽松 CORS（`R-22`） |
| `MIN_APP_VERSION` | 可选 | 默认 `'1.0.0'`（`X.Y.Z` 格式） | 注入公开 `GET /api/v1/health` 响应的 `min_app_version` 字段，供客户端 `APP_VERSION` 比对做 F-19 非阻断升级提示（格式不符回退 `'1.0.0'`，`R-19`） |
| `ANDROID_APK_URL` | 可选 | 默认 `""`（空串 → `/health` 返回 `android_apk_url: null`） | 外部对象存储（COS/OSS）或网盘的 **https 下载页链接**；注入 `/health` 前自检：必须以 `https://` 开头且 `hostname` 不等于 `'43.136.53.73'`，否则置为 `null` 不返回（硬保证 APK 下载不走本服务器 5M 带宽，AC-19，`R-19`） |

- **与旧本地 MVP 环境变量严格隔离**：家里 Windows PC 上旧本地 MVP（`app/config.py`）读的是 `CAMPUS_LLM_*` 前缀的模型变量（如 `CAMPUS_LLM_BASE_URL` 指向本机 `http://127.0.0.1:3000/v1`），那是家里电脑的本地配置文件，**与服务器 `/opt/campus-agent/cloud/.env` 的 `CAMPUS_MODEL_*` 完全分开、互不同步、互不覆盖**。服务器上任何进程都不访问家里 PC 的 `127.0.0.1:3000`。

### 7.4 编码、原子写盘与 Node ↔ Python 子进程调用契约（防编码乱码、半截文件与命令注入）

1. **统一编码与换行**：所有脚本读 JSON/文本文件显式指定 `encoding='utf-8'`（禁止依赖 Windows 默认 GBK）；写文件统一 `open(path, 'w', encoding='utf-8', newline='\n')` 或 `Path.write_text(..., encoding='utf-8', newline='\n')`——**UTF-8 无 BOM、换行统一 LF `\n`**，中文不转义为 `\uXXXX`（`ensure_ascii=False`）保证人工可直接审阅 fixture 与草稿。参与哈希比对/快照比对的规范化 JSON 一律用 `json.dumps(obj, sort_keys=True, separators=(',', ':'), ensure_ascii=False)`。
2. **原子写盘（防中途断电/强杀留下半截 JSON）**：写目标文件 `F` 时，先写**同目录**临时文件 `F.parent / f'.{F.name}.tmp.{os.getpid()}'`，写完调用 `f.flush()` 与 `os.fsync(f.fileno())`，关闭后用 `json.loads` 重新读回临时文件确认可解析且顶层键集合正确，最后 `os.replace(tmp_path, F)` 原子替换（同目录保证同一磁盘分区，`os.replace` 在 Windows 与 Linux 上均可原子覆盖已存在的目标）；任何异常都在 `finally` 清理残留的 `.tmp` 文件而不触碰旧目标 `F`。

---

## 来源：04 关于 Nginx / 云进程隔离的条款
> 负向不变量：受保护的 25 个既有文件与 17 张基线表结构严禁改动，旧本地 MVP 功能与测试原样复用；云端绝不监听公网端口（统一走回环 `127.0.0.1:8011` 经 Nginx 反代），绝不调用或暴露本机 `127.0.0.1` 模型网关；技术选型以「2核4G 单机可稳跑、双端合规可上架、无原生编译大坑」为硬约束。
| Nginx | Ubuntu 22.04 apt 源默认版本（`1.18.x`，只用基础模块） | `80`（试用）/`443`（正式）反向代理到 `127.0.0.1:8011`，限速限连共享内存区，管理路径回环限制 | 系统 apt 直接安装稳定维护，零额外依赖；`limit_req` 与 `limit_conn` 的 zone 是 Nginx 各 worker 间**共享内存**，天然解决 2 个 uvicorn worker 各自计数不准的问题（详见 3.3 节） | 否（服务器尚未安装，初始化部署任务安装） |
| Nginx 反向代理 | 同服务器系统服务 `nginx.service`（systemd 管理，配置独立文件 `/etc/nginx/sites-available/campus-agent`） | 试用期对外 `0.0.0.0:80`（绑定公网 `43.136.53.73` 可达），正式期增加 `443` SSL 与跳转 | 把公网请求反代给 `127.0.0.1:8011`；限制外网访问 `/api/v1/admin/*` 与 `/admin-ui/*` 一律 `403`（仅放行 `127.0.0.1` 供 SSH 隧道使用）；执行共享内存限流与 SSE 并发连接上限 | 不缓存 `/agent/chat`（SSE 必须 `proxy_buffering off` 逐条直推）；access log 不记录 query string 中的 `q` 原文（日志格式自定义，不含 `$request_uri` 全串或改写为 `$uri` 仅记路径模板） | R-22、R-23、R-16 |
2. **SSE 流开启与 `meta` 首帧**：校验全过后返回 `HTTP 200`、`Content-Type: text/event-stream; charset=utf-8`、`Cache-Control: no-cache`、`X-Accel-Buffering: no`（告诉 Nginx 不要缓冲 SSE）。第一帧固定发 `meta`，包含 `turn_id`、`conversation_id`、`round_index`、`turn_token`（服务端用 HMAC-SHA256 对 `account_id + turn_id + UTC+8 当日日期` 签名的防伪令牌）与最新 `quota` 用量。
| 心跳与空闲断流保护 | 等待上游首 token 或长间隔无 token 时，服务端 SSE 每 `RISK-16` 指定心跳周期发送 `: ping\n\n` 注释行防 Nginx/运营商空闲断连；超过 SSE 空闲总上限仍无上游进展则主动关闭上游并发 SSE `error` 后结束 | `RISK-16` |
| 每分钟限流（双层落地） | **第一层 Nginx `limit_req_zone`（共享内存跨 worker 精确）**：按 `$binary_remote_addr` 对 `/api/v1/auth/activate` 设独立 zone，对 `/api/v1/agent/chat` 与普通轻量接口分别设 zone，`limit_req_status 429;`；Nginx 返回 429 时默认是 HTML 空页，客户端 `cloudClient` 与 `sseClient` **必须先看 HTTP 状态码再决定解析 JSON 还是按状态码映射**：遇 HTTP 429 且响应非 JSON 时本地直接构造 `{code:'rate_limited', message:'操作有点快，请稍等片刻再试'}` 处理（不会因 `JSON.parse` HTML 报错而闪退！）。**第二层 FastAPI 应用内兜底令牌桶**：带 `Authorization` 的请求按令牌 SHA-256 前 16 位分桶（`auth/activate` 按 IP 分桶）做进程内滑动窗口兜底检查，命中返回标准 JSON `error` 信封（`error.code="rate_limited"`，附 `retry_after_seconds`） | `RISK-09` |
| SSE 并发硬上限（跨 2 个 worker 不超总数） | ① Nginx 层用**固定常量键** `limit_conn_zone $server_name zone=sse_global:1m;`（所有请求 `$server_name` 相同即构成全局共享计数器）在 `/api/v1/agent/chat` location 配置 `limit_conn sse_global 32;` 与单 IP 上限 `limit_conn_zone $binary_remote_addr zone=sse_per_ip:10m;` + `limit_conn sse_per_ip 4;`，`limit_conn_status 429;`——从 Nginx 入口把全校同时活跃 SSE 流总数精确卡在 `RISK-16` 上限，2 个 uvicorn worker 加起来也不会超；② FastAPI 内部再加进程内 `asyncio.Semaphore` 作为二级保险（单 worker 上限取全局上限的一半即 `16`），非阻塞获取失败立即在发 SSE 头前返回 HTTP 429 `rate_limited` JSON（`retry_after_seconds` 按 06 约定） | `RISK-16` |
| 磁盘空间（60 GB SSD） | 代码与 venv `< 500 MB`；`cloud.db` 预计 `< 200 MB`（公开 29+ 篇制度与若干窗口 + 账号配额表，历史公开包只保留最近 3 个版本快照，更老的删除正文快照或归档——`cloud_kb_packs` 清理时保留最近 `3` 个 `version` 行及一行「历史初始基线」供增量对比，超出的旧行删除，避免无限膨胀）；`cloud_admin_audit` 保留最近 90 天记录定期清理；Nginx 访问日志用系统 logrotate 按天轮转保留 `7` 天且单文件上限压缩 | 绝不在服务器上存放学生 APK 安装包大文件（单个 APK 约 40–80 MB，5 Mbps 带宽下几十个人同时下载就会把带宽打满并拖慢 SSE；按 02 F-19 安装包放对象存储/CDN 或网盘外链，服务器 `/api/v1` 不提供大文件下载路由） |
| 带宽（5 Mbps ≈ 625 KB/s） | `/agent/chat` SSE 单路文本流每秒输出通常 `< 4 KB`，32 路并发约 `128 KB/s`（约 `1 Mbps`），加上 `/kb/sync` 增量小 JSON 完全在 5 Mbps 内；`kb/sync` 若返回全量（约几百 KB JSON）在 Nginx 开启 `gzip on; gzip_types application/json;`（注意：**SSE `text/event-stream` 不开 gzip 防缓冲**——Nginx 默认只对声明类型压缩，显式 `gzip_types` 不含 `text/event-stream` 且 `/agent/chat` location 内 `gzip off;`） | 限制单个请求速率与响应大小上限，避免异常客户端用大 `limit` 反复拉全量包：轻量接口受 `RISK-09` 每分钟频率限制保护带宽 |
| 全新新增 | `cloud/routers/`（`health.py`、`auth.py`、`agent.py`、`kb.py`、`adapters.py`、`admin.py`） | `/api/v1` 全部 HTTP 与 SSE 路由（R-08、R-09、R-10、R-11、R-13、R-14、R-16、R-19、R-21、R-23） | 路径、字段、错误码与 05 §4、§5 100% 一致；管理路由校验 `X-Admin-Token` 且依赖 Nginx 回环限制 |
| 全新新增 | `cloud/admin_ui/`（`overview.html`、`invites.html`、`kb.html`） | 管理员简易网页（`/admin-ui/overview`、`/admin-ui/invites`、`/admin-ui/kb`）（R-08、R-16） | 纯静态 HTML+原生 JS 无构建步骤，由 FastAPI 以 `FileResponse` 提供（路径同样受 Nginx `allow 127.0.0.1; deny all;` 限制）；管理令牌只存页面内存或 `sessionStorage`，不写 Cookie 防 CSRF |
| 全新新增 | `deploy/`（`campus-agent.service`、`nginx-campus-agent.conf`、`logrotate-campus-agent`、`README_DEPLOY.md`） | 服务器 systemd、Nginx 反代/限流/回环管理保护、日志轮转与部署说明（R-22、R-23） | 仓库内存放配置模板供审查（不含密钥值）；部署到 `/opt/campus-agent` 后 `.env` 权限 `0600` 由服务器本机写入，`.env` 加进根 `.gitignore` 永不提交 |