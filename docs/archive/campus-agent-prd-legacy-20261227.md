# 校园 Agent（Campus Copilot）· 总体方案与 PRD

> 版本 v0.1 ｜ 2026-12 ｜ 状态：待评审
> 适用范围：西南政法大学先行验证，架构留通用化余地
> 关联设计：`D:\Projects\docs\planning\job-copilot-product-brief.md`

---

## 0. 一页纸结论

**一句话定位**：不是"校园信息大全"，是**"在正确的时间，把和你有关的那一条推给你，并且能指着文件第几条告诉你为什么"**。

三个决定架构的判断：

| # | 判断 | 直接后果 |
|---|---|---|
| 1 | 校园信息 90% 与学生无关，**聚合没有价值，过滤才有** | 必须有 User Profile，所有信息都要能 join 到"我" |
| 2 | 高频需求是**个人数据**（课表/成绩/一卡通），但它没有 API | 必须有账号绑定层，这是最大流失点，也是唯一护城河 |
| 3 | 政策类信息的价值在**引用**，不在回答 | 政策走条级 RAG + 强制出处；个人数据**绝不**走 LLM |

**MVP 只做四件事**：课表、DDL、成绩、政策问答（10 份核心文件）。

**对话框不是 MVP** —— 见 §7.2 的反直觉判断。

**已实测的硬约束**：`jwc / i / lib` 三个系统对当前出口直接返回 **412**，采集端必须部署在境内教育网可达环境（附录 C）。

---

## 1. 问题定义：校园信息的三层结构

学生不是"信息不够"，是"信息过载 + 无法判断相关性"。校园信息拆成三层，每层技术路径完全不同：

| 层 | 内容 | 特征 | 技术路径 | LLM 角色 |
|---|---|---|---|---|
| **A. 个人结构化数据** | 课表、成绩、学分、一卡通流水、图书借阅、网费、宿舍电费 | 高频、强个人相关、有唯一权威值 | 抓取 → 关系库 → SQL | **不参与计算**，只做自然语言 ↔ 查询翻译 |
| **B. 公共权威文档** | 培养方案、学籍管理规定、奖惩办法、毕业要求、报销流程 | 低频、高权威、需溯源、**有版本和时效** | 解析 → 条级切分 → 混合检索 | 只做检索增强的表述，**必须带引用** |
| **C. 半结构化动态信息** | 教务处通知、学院公告、讲座、社团活动、校车调整、停水停电 | 高频、易腐烂、受众窄 | 抓取 → 分类打标 → 相关性评分 | 摘要 + 受众匹配 |

**产品失败模式**：把三层全塞进一个向量库，做成一个"什么都能问"的聊天框。结果是课表问它算错周次，政策问它编条款，通知问它给去年的。这是 90% 校园 AI 项目的死法。

---

## 2. 三个关键判断（展开）

### 2.1 价值公式：相关性 × 时效性 × 可执行性

```
信息价值 = 相关性(是否影响我) × 时效性(还来不来得及) × 可执行性(我能不能做点什么)
```

学校官网每天发 20 条通知，对某一个学生的期望价值接近 0。产品动作是：

- **相关性**：拿 `专业 / 年级 / 已选课程 / 校区 / 是否法考 / 是否考研` 去 join 通知的受众标签
- **时效性**：DDL 倒数、选课窗口、报名截止，过期即降权
- **可执行性**：能做的给"一键"（加入日历、复制链接、导航到教室）；不能做的至少给"谁负责、电话多少"

所以：**信息架构的第一公民是 User Profile，不是 Document。**

### 2.2 护城河在"绑定"，不在"抓取"

课表/成绩/一卡通都在登录墙后面，没有开放 API。谁能让用户在 60 秒内完成绑定，谁就赢了一半。绑定之后切换成本极高（历史成绩、培养方案进度、DDL 沉淀都在你这）。

反之，公共通知抓取零门槛，任何人都能做，不能作为差异化。

**推论**：MVP 资源分配应是 **60% 数据接入与绑定体验 / 25% 前端 / 15% RAG**，而不是反过来。

### 2.3 政策问答的验收标准是"能不能拿去对线"

学生问"我能不能提前毕业"，不是为了聊天，是为了**拿这个答案去跟教务处争取**。所以：

- 答案必须指到 `《XX大学学分制管理办法》第十二条`
- 原文片段必须随答案一起返回，可展开
- 文档必须有 `生效日期 / 废止状态 / 适用年级`，因为培养方案每届不同
- 检索分数低于阈值时**拒答**，给教务处电话，而不是硬编一个答案

这三条决定 RAG 的设计，不是"把 PDF 丢进向量库"能覆盖的。

---

## 3. 非目标（明确不做）

| 不做 | 原因 |
|---|---|
| **校园版 ChatGPT（纯聊天框）** | 没有独占信息，用户问两次就不来了。对话是入口之一，不是产品本体 |
| **UGC 社区（第一版）** | 冷启动必死，需要审核人力。要等有流量后再导 |
| **自动选课 / 自动签到 / 代抢座位** | 学校明令禁止，账号封禁直接杀死产品；且"代做"性质有合规风险。只做**辅助**（准备好、你点确认） |
| **朋友圈/表白墙/二手交易** | 与核心价值无关，拉低定位，审核风险高 |
| **原生 App** | 学生不会为用 4 个月的工具装 App |
| **全量信息搬运** | "整合所有"是伪需求。只整合会改变用户行为的那部分 |

---

## 4. 总体架构

```
┌──────────────────────────────────────────────────────────┐
│  呈现层    微信群机器人(定时卡片) │ H5/PWA │ 小程序 │ Bot  │
├──────────────────────────────────────────────────────────┤
│  Agent 层   Planner(规则+小模型) → Tool Router → 记忆     │
│             · 意图分类 8 类        · 用户画像状态机        │
│             · 相关性打分            · 推送调度             │
├──────────────────────────────────────────────────────────┤
│  能力层     query_schedule  query_grades  check_graduation │
│ (Tools)     search_policy   list_ddl      search_notice    │
│             get_card_balance  get_library_loan  ...        │
├──────────────────────────────────────────────────────────┤
│  数据层     PostgreSQL(业务) + pgvector(向量) + Redis(缓存) │
│             采集器：Adapter × N ＋ 调度器 ＋ 变更检测       │
└──────────────────────────────────────────────────────────┘
```

关键设计：**能力层是唯一出口**。LLM 永远不直接碰数据库，它只能调用 Tools。这样每个能力都可以单测、限权、限频、审计。

### 4.1 为什么必须是 Router，不是单一 RAG

| 问题 | 纯 RAG | Router + 多后端 |
|---|---|---|
| "我下周三有几节课" | 70% 准确率，周次会算错 | SQL 100% |
| "提前毕业要什么条件" | 能答但会编条款 | 条级检索 + 引用 |
| "一卡通还剩多少钱" | 完全不行（数字在库里） | 直接查 |
| 可测试性 | 只能看"感觉" | 每个后端独立单测 + golden set |

Router 实现（不用大模型做路由，规则优先）：

```python
INTENTS = ["schedule", "grades", "ddl", "policy", "notice",
           "card", "library", "chitchat"]

def route(q: str, ctx: UserCtx) -> Intent:
    # 1) 强规则：命中关键词直接走对应后端（覆盖率 ~70%）
    for pat, intent in RULES:            # 编译好的正则表
        if pat.search(q):
            return Intent(intent, confidence=0.95, slots=extract_slots(q))
    # 2) 兜底：小模型 8 分类（qwen-turbo / glm-4-flash 级，<80ms）
    return small_model_classify(q, ctx)
```

规则优先的好处：快、免费、可解释、可回归测试。大模型只在长尾兜底。

---

## 5. 数据层设计

### 5.1 西政数据源清单（实测，见附录 C）

| 系统 | 入口 | 数据类型 | 采集难度 | 优先级 |
|---|---|---|---|---|
| 统一身份认证 | `i.swupl.edu.cn`（疑似 CAS） | 全校通行证 | 中（需处理 412） | **P0** |
| 教务系统 | 经 `i.` 门户跳转 | 课表、成绩、选课、考试、培养方案 | 高（可能 RSA 加密 + 验证码） | **P0** |
| 学工系统 | `xlxt.swupl.edu.cn/sso/caslogin.do` | 奖惩、资助、请假、宿舍 | 中（确认走 CAS） | P1 |
| 图书馆 | `lib.swupl.edu.cn` | 借阅、续借、座位预约、检索 | 中 | P1 |
| 一卡通/收费 | `finance.swupl.edu.cn:89`、`202.202.80.193/business/login.jsp` | 消费流水、缴费 | 中高 | P1 |
| 教务处公告 | `jwc.swupl.edu.cn` | 通知、考试安排、政策文件 | 中 | **P0** |
| 新闻网 | `news.swupl.edu.cn` | 综合新闻、媒体西政 | 低 | P2 |
| 校团委 | `xtw.swupl.edu.cn` | 活动、社团、讲座 | 低 | P2 |
| 科研系统 | `kyxt.swupl.edu.cn` | 项目、成果（研究生/教师向） | 中 | P3 |
| 邮箱 | `mail.swupl.edu.cn` | 通知邮件（可作兜底信源） | 中（IMAP） | P2 |
| 微信公众号 | 教务处/学院/团委号 | 大量一手通知只发在公众号 | 高（需合规方案） | P1 |

**关于微信公众号**：这是最大盲区——很多通知只发公众号不发官网。合规做法是校内组织者授权转载 / 使用已认证服务号的素材接口 / 人工审核后入库。**不做**无授权的批量搬运。

### 5.2 Adapter 模式（核心抽象）

新增一个系统只写一个 adapter，不改核心：

```python
from typing import Protocol, AsyncIterator
from dataclasses import dataclass
from datetime import datetime

@dataclass
class Credential:
    student_no: str
    secret: str            # 只在绑定瞬间存在于内存

@dataclass
class Record:
    kind: str              # "course" | "grade" | "ddl" | "doc" | "notice"
    payload: dict
    fetched_at: datetime
    source_key: str

class CampusSource(Protocol):
    key: str                                    # "swupl.jwc"
    requires_captcha: bool
    min_interval_sec: int                       # 单用户限频

    async def login(self, cred: Credential) -> "Session": ...
    async def fetch(self, sess: "Session",
                    since: datetime | None) -> AsyncIterator[Record]: ...
    def normalize(self, raw) -> Record: ...     # 各校字段差异收敛点
    async def healthcheck(self) -> bool: ...
```

**为什么必须 `normalize` 独立**：不同学校字段名完全不同（`kcmc` / `courseName` / `课程名称`），核心逻辑只认标准模型。这样第二个学校接入的成本从 4 周降到 1 周。

### 5.3 绑定流程（决定生死的一步）

```
用户点"绑定教务"
  → 跳转 SSO（i.swupl.edu.cn），用真实浏览器完成登录（含验证码/双因子）
  → 回调拿到 CAS Service Ticket
  → 用 ticket 换各子系统 session（一次登录，全校通行）
  → 只保留加密后的 session，**密码立即丢弃**
  → 首次全量同步（课表+成绩+培养方案），显示"已发现 6 门课 / 42 条成绩"
```

三个设计要点：

1. **绝不在自己的服务器上收密码**（能走 SSO 跳转就走跳转）。必须收时，仅内存使用、不落盘、不记日志。
2. **首次同步必须给"惊喜时刻"**：立刻展示"你这学期 6 门课、下周 3 个 DDL、还差 2 学分毕业"。第一次打开就看到价值，才有第二次。
3. **失败要可解释**："教务系统今天维护" ≠ "绑定失败"。区分 `网络错误 / 密码错误 / 验证码错误 / 系统维护 / 限频`，每种给不同文案和重试路径。

### 5.4 数据模型（核心表）

```sql
-- 用户与画像（第一公民）
CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  student_no    TEXT UNIQUE NOT NULL,
  name          TEXT,
  college       TEXT, major TEXT, grade INT, class_name TEXT,
  campus        TEXT,                    -- 渝北 / 沙坪坝
  enroll_year   INT, expected_grad INT,
  profile_json  JSONB DEFAULT '{}',      -- 法考/考研/四六级/社团 等标签
  created_at    TIMESTAMPTZ DEFAULT now()
);

-- 数据源绑定
CREATE TABLE sources (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT REFERENCES users(id) ON DELETE CASCADE,
  source_key   TEXT NOT NULL,
  status       TEXT NOT NULL,            -- ok | expired | error | disabled
  session_enc  BYTEA,                    -- AES-GCM(user_key)，绝不明文
  last_sync_at TIMESTAMPTZ,
  last_error   TEXT,
  UNIQUE (user_id, source_key)
);

-- 课表（周次是坑：单双周、1-16周、4-18周 都要支持）
CREATE TABLE course_sessions (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT REFERENCES users(id) ON DELETE CASCADE,
  term         TEXT NOT NULL,            -- "2026-2027-1"
  course_code  TEXT, course_name TEXT NOT NULL,
  teacher      TEXT, room TEXT, campus TEXT,
  weekday      SMALLINT NOT NULL,        -- 1..7
  period_start SMALLINT NOT NULL,        -- 第几节
  period_end   SMALLINT NOT NULL,
  weeks        INT[] NOT NULL,           -- {1,2,3,...,16} 展开存储
  credits      NUMERIC(3,1),
  category     TEXT                      -- 必修/选修/实践
);

-- 成绩
CREATE TABLE grades (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT REFERENCES users(id) ON DELETE CASCADE,
  term        TEXT, course_code TEXT, course_name TEXT NOT NULL,
  score       NUMERIC(5,1), score_text TEXT,   -- 百分制/五级制/通过
  credit      NUMERIC(3,1), gpa_point NUMERIC(3,2),
  exam_type   TEXT,                            -- 初修/重修/补考
  is_passed   BOOLEAN
);

-- 毕业要求树（培养方案解析产物，杀手功能的数据基础）
CREATE TABLE grad_requirements (
  id           BIGSERIAL PRIMARY KEY,
  college      TEXT NOT NULL, major TEXT NOT NULL, enroll_year INT NOT NULL,
  module       TEXT NOT NULL,            -- 公共必修/专业必修/专业选修/实践
  required_credits NUMERIC(4,1) NOT NULL,
  course_codes TEXT[],                   -- 定向课组
  rule_json    JSONB,                    -- "任选 4 门中 3 门" 这类复杂规则
  source_doc_id BIGINT REFERENCES documents(id)
);

-- 公共文档（含时效，这是校园特有坑）
CREATE TABLE documents (
  id            BIGSERIAL PRIMARY KEY,
  title         TEXT NOT NULL,
  doc_no        TEXT,                    -- 文号
  issuer        TEXT,                    -- 发文单位
  category      TEXT,                    -- 学籍/教学/奖惩/资助/毕业
  effective_date DATE, superseded_by BIGINT REFERENCES documents(id),
  applies_to    JSONB,                   -- {grade:[2023,2024], major:[...]}
  source_url    TEXT, checksum TEXT UNIQUE, parsed_at TIMESTAMPTZ
);

-- 文档切片：按"条"切，不按 token 切
CREATE TABLE doc_chunks (
  id          BIGSERIAL PRIMARY KEY,
  document_id BIGINT REFERENCES documents(id) ON DELETE CASCADE,
  article_no  TEXT,                      -- "第十二条"
  chapter     TEXT,                      -- "第三章 学制与学习年限"
  text        TEXT NOT NULL,
  embedding   VECTOR(1024),              -- bge-m3
  tsv         TSVECTOR                   -- jieba 分词后写入，用于 BM25
);

-- 通知 + 受众标签（相关性过滤的关键）
CREATE TABLE notices (
  id           BIGSERIAL PRIMARY KEY,
  source_key   TEXT NOT NULL,
  title        TEXT NOT NULL, url TEXT UNIQUE,
  published_at TIMESTAMPTZ, body TEXT,
  category     TEXT,                     -- 选课/考试/奖学金/活动/后勤
  audience     JSONB,                    -- {college:[], grade:[], major:[]}
  importance   SMALLINT DEFAULT 3,       -- 1..5
  expires_at   TIMESTAMPTZ
);

-- DDL 聚合（来自教务作业、通知、用户手动）
CREATE TABLE ddl_items (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL, due_at TIMESTAMPTZ NOT NULL,
  course_id   BIGINT, source TEXT,       -- jwc / notice / manual
  status      TEXT DEFAULT 'open',       -- open/done/snoozed
  reminded_at TIMESTAMPTZ[]
);

-- 推送订阅
CREATE TABLE push_subs (
  id       BIGSERIAL PRIMARY KEY,
  user_id  BIGINT REFERENCES users(id) ON DELETE CASCADE,
  channel  TEXT NOT NULL,                -- wechat_mp / webpush / email / group_bot
  token    TEXT, prefs JSONB,            -- 什么时间、推什么
  UNIQUE (user_id, channel)
);
```

两个容易被忽略但很关键的字段：

- **`weeks INT[]`**：中国高校课表的周次极其混乱（单周、双周、1-8 周、4-18 周、分前后半学期）。用 `INT[]` 展开存储，查询就是 `WHERE 6 = ANY(weeks)`，比任何字符串解析都可靠。
- **`documents.superseded_by`**：培养方案和规定会废止。RAG 检索时必须过滤 `effective_date <= today AND superseded_by IS NULL`，否则会拿 2021 级的老方案回答 2023 级的问题。

### 5.5 采集调度

```
全量同步：首次绑定、每周日 03:00（错峰）
增量同步：高频项（成绩/通知）每 30 min；课表每天 1 次
事件触发：选课期、成绩发布期、考试周 → 提高频率
限频：单用户单源 ≤ 20 次/小时，全局 QPS 上限，随机抖动 ±30%
变更检测：content hash 比对，只处理 diff，避免重复推送
```

**必须做的自我保护**：所有采集走同一出口 IP，一旦被判定爬虫，全体用户一起挂。所以限频、缓存、退避（指数 + 抖动）、失败熔断是核心功能不是优化项。

---

## 6. 检索与推理层（政策问答）

### 6.1 切分：按"条"，不按 token

中文学籍管理规定是 `第X章 / 第X条` 结构。按固定 512 token 切会把一条规定切成两半，检索时拿到的永远是残句。

```python
# 切分规则（按优先级）
# 1. 章标题  → chapter metadata
# 2. 第X条   → 一个 chunk（多数条款 50-300 字，正好）
# 3. 超长条款 → 按 (一)(二)(三) 项再切，但保留条号前缀
# 4. 表格 → 单独存为结构化 chunk，标注 "表格：XX学分要求"
```

### 6.2 检索：混合 + 重排

```
query
  ├─ BM25（jieba 分词，tsvector）  → top 30
  ├─ 向量（bge-m3, 1024 维）       → top 30
  └─ RRF 融合                       → top 20
       └─ bge-reranker-v2-m3        → top 5
            └─ 时效过滤（effective_date / superseded_by / applies_to）
```

**为什么必须混合**：法条类查询里"第十二条""学分""重修"这类精确词，BM25 比向量准得多；而"我能不能提前毕业"这种口语化问题，向量更好。单用任一种都会漏。

### 6.3 生成：强制引用 + 拒答

```python
PROMPT = """你是校园政策助手。规则：
1. 只能使用给定【资料】作答，不得引入外部知识
2. 每个结论后必须标注出处，格式：[《文档名》第X条]
3. 资料不足以回答时，直接说"没有找到明确规定"，并给出责任部门
4. 不要给法律意见，只陈述文件怎么写
【资料】{context}
【问题】{question}"""
```

返回结构（前端必须能展开原文）：

```json
{
  "answer": "可以。按《学分制管理办法》第十二条，提前修满学分且 GPA≥3.5 可申请提前毕业...",
  "citations": [
    {"doc": "西南政法大学学分制管理办法", "article": "第十二条",
     "text": "学生在标准学制年限内提前修完...", "effective_date": "2023-09-01",
     "url": "https://jwc.swupl.edu.cn/..."}
  ],
  "confidence": 0.82,
  "fallback": null
}
```

拒答时 `fallback` 给责任部门 + 电话 + 办公地点。这比编一个答案有价值得多。

### 6.4 评测集（唯一能防止"感觉变好了"的手段）

建 100 条 golden set，格式：

| question | 期望答案要点 | 必须命中的条款 | 类型 |
|---|---|---|---|
| 提前毕业要什么条件 | 修满学分 + GPA 门槛 + 申请时间 | 学分制管理办法 第十二条 | 可答 |
| 挂科了能保研吗 | 视学院细则，一般不行 | （应拒答 + 给学院教务办） | 应拒答 |
| 转专业什么时候申请 | 大一学年末 | 转专业管理办法 第五条 | 可答 |

每次改切分/模型/提示词，跑一遍，看 `命中率 / 引用准确率 / 误答率`。**没有这个集子之前，不要上线政策问答。**

---

## 7. Agent 能力分级：L0 → L4

| 级别 | 能力 | 例子 | 价值 | 做不做 |
|---|---|---|---|---|
| **L0** | 数据同步 | 把 8 个系统拉进一个库 | 基础设施 | 必做（60% 工作量） |
| **L1** | 查询 | "我下周三几节课" | 低（替代不了手动查几次） | 必做 |
| **L2** | **主动提醒** | "高数作业明晚 23:59 截止，你还没交" | **高** | **核心** |
| **L3** | **跨数据推理** | "你还差 2 学分专业选修，这学期只有 X/Y 能选，Y 和周三的课冲突" | **最高** | **核心** |
| **L4** | 代执行 | 自动选课、自动签到 | 高但**禁区** | 不做 |

### 7.1 产品甜蜜点在 L2 + L3

L1 是仪表盘，用户一学期查不了几次。
**L2 让产品活起来**（推送带来日活）。
**L3 让产品无法替代**（只有同时掌握课表 + 成绩 + 培养方案才能算出来）。

L3 的杀手功能：**毕业审核**

```
培养方案（PDF/Excel）→ 解析成毕业要求树
     ↓ join
成绩单 → 已修学分、已修课程、GPA
     ↓ 差集
输出："你还差 3 学分专业选修 + 社会实践 1 学分。
      本学期可选课程中，只有《X》《Y》能补专业选修，
      且《Y》与你周三 3-4 节的《Z》冲突。"
```

这个功能一旦准，学生会每天用。但它也最难：培养方案格式极不统一（有 PDF、有 Excel、有图片扫描），且每年变。

**工程对策**：先人工解析 3-5 个专业的方案做成模板，用户绑定时匹配模板；匹配不上就让用户上传自己那份 PDF，走半自动解析 + 人工校对。宁可慢，不可错——毕业审核算错是灾难级信任损失。

### 7.2 反直觉判断：对话框不是 MVP

用户想"做 agent"，第一反应是做聊天框。但在校园场景里：

- 查课表：卡片 1 次点击 vs 对话 2-3 轮 → 卡片赢
- 查 DDL：列表一眼看完 vs 逐条问 → 列表赢
- 只有"我能不能提前毕业""转专业什么条件"这类**开放式政策问题**才需要对话

所以：**MVP 用卡片 + 列表，对话作为 P2 的补充入口**。先把"每天主动推一条有用的"做对，比做一个能聊天的空壳有价值 10 倍。

真正的 agent 感来自：**它比你先知道**。

---

## 8. 呈现形式：五个方案对比

### 8.1 硬约束

1. 学生不会为用 4 个月的工具装 App（获客成本 > 价值）
2. 必须能**推送**（DDL、成绩、选课开放）
3. 微信小程序审核对"聚合第三方系统数据"敏感，可能要求学校授权文件
4. 校园网/教学楼信号差，首屏必须轻

### 8.2 对比

| 形态 | 获客成本 | 推送能力 | 能力上限 | 审核风险 | 开发成本 | 结论 |
|---|---|---|---|---|---|---|
| **微信群/QQ 群机器人** | 极低（群现成） | 强（直接 @ / 卡片） | 低（只读展示，无交互） | 无 | 极低 | ✅ **M0 首选** |
| **H5 / PWA** | 低（链接即开） | 弱（需服务号/邮件/日历） | 高（无包体限制） | 低 | 中 | ✅ **M1 主形态** |
| **微信小程序** | 中（分享/搜一搜） | 中（订阅消息，一次一授权） | 中（主包 2MB，无后台常驻） | **高** | 中高 | ⏳ M2 视情况 |
| **服务号（模板消息）** | 中 | 强 | 低（菜单交互弱） | 中（需企业主体认证） | 低 | 作为推送通道 |
| **原生 App** | 极高 | 强 | 最高 | 低 | 高 | ❌ 不做 |
| **桌面端（Tauri 托盘）** | 极高 | 强 | 高 | 无 | 中 | 自用/作品集 |

### 8.3 推荐阶梯：M0 → M1 → M2

**M0（2 周）：群机器人 + 每日定时卡片**

每天早上 7:30，群里一张卡片：

```
📅 今日 · 周三
1-2节  法理学        致理楼 A301  张老师
3-4节  民法总论      致理楼 B205  李老师  ⚠️ 带案例书
────────────────────────
⏰ 3 个 DDL
· 高数作业      明晚 23:59  (未提交)
· 宪法读书报告  周五 18:00
· 法考报名      12/28 截止  ⚠️ 最后 3 天
────────────────────────
📢 与你有关
· 2023级法学专业选课开放 12/25 10:00
· 致理楼今晚 22:00-24:00 停水
```

为什么先做这个：
- **零获客成本**：群本来就在
- **零审核**：不需要任何平台资质
- **一周内就能验证**："有没有人每天看、有没有人问'能不能加个 X'"
- 技术栈复用现成的 `job-auto-suite` 的 Playwright + 定时任务

**M1（4-6 周）：H5 Web App（Next.js + PWA）**

- 微信内打开，扫码/SSO 登录
- 完整功能：课表周视图、成绩、毕业审核、政策问答、DDL 管理
- "添加到主屏幕" → 接近 App 体验
- 推送降级方案：`.ics` 日历订阅（DDL 自动进系统日历，零成本、零权限）+ 邮件摘要

**M2：小程序**（仅当 M1 验证了留存）
- 优势：分享卡片、搜一搜入口、微信支付
- 风险：审核可能要求提供学校授权；"聚合第三方系统"描述要谨慎
- 对策：以"个人学业管理工具"定位，功能描述避开"抓取/聚合第三方系统"

**不推荐原生 App**：Android/iOS 双端 + 审核 + 更新，成本 3 倍，收益为负。

### 8.4 如果目标是作品集

考虑到你 2027 届在求职，**M1 的 Web App 是最佳选择**：简历里放一个能点开的链接，面试官 30 秒内能看到课表渲染 + 一次政策问答的引用溯源。这比"我做过一个校园 AI"有说服力得多。

建议做一个 **Demo 模式**：预置一个虚构学生的完整数据，任何人打开链接无需登录就能看到全部功能（只读）。这是作品集的关键——**降低体验门槛到零**。

---

## 9. 技术选型

| 层 | 选择 | 理由 |
|---|---|---|
| 前端 | Next.js 15 (App Router) + Tailwind + shadcn/ui | 与现有 `moo-daily` 的 React 经验一致；SSR 首屏快；PWA 成熟 |
| 移动端壳（可选） | Capacitor | 已有 `daily-todo-app` 经验，可复用 |
| 后端 | FastAPI (Python 3.12) | 与 `job-auto-suite` 同栈；Playwright 天然同进程 |
| 采集 | Playwright 1.66（已装）+ httpx | 412 场景必须真实浏览器（附录 C） |
| 数据库 | PostgreSQL 16 + pgvector | 一套库搞定业务 + 向量 + 全文，省运维 |
| 缓存/队列 | Redis + APScheduler（或 Celery） | 限频计数、session 缓存、定时任务 |
| Embedding | bge-m3（本地或 API） | 中文强、支持稀疏+稠密混合 |
| Reranker | bge-reranker-v2-m3 | 政策条款排序提升明显 |
| LLM | **国内模型**（Qwen / DeepSeek / GLM） | **数据不出境**，见 §10 |
| 部署 | 国内云（阿里云/腾讯云）**境内节点** | 412 已证明海外出口不可用 |
| 监控 | Sentry + 自建采集健康看板 | 采集失败率是生命线指标 |

**为什么不用 Supabase/Vercel**：Vercel 部署在海外，访问学校系统 412；Supabase 境外存储学生数据有出境合规问题。

---

## 10. 安全、隐私与合规

校园产品处理的是**学生个人信息 + 学籍数据**，这是敏感个人信息。这一节不是装饰，是产品能否存在的前提。

### 10.1 三条硬规则

1. **密码不落盘**。能走 SSO 跳转就不收密码；必须收时只在内存使用，用完即弃，只保留加密 session。
2. **只读**。所有 adapter 只有 GET。不做任何写操作（选课、缴费、提交）。这既是合规，也是防封号。
3. **数据不出境**。学生成绩/学籍发到 OpenAI/Anthropic 属于个人信息出境，需单独同意 + 安全评估。**直接用国内模型或本地部署**。西政是政法类院校，对这点尤其敏感。

### 10.2 用户可见的透明性

产品里必须有一个"我的数据"页面，明确列出：

```
✓ 已绑定：教务系统（只读，最后同步 12/26 08:12）
✓ 已绑定：图书馆（只读）
✗ 未绑定：一卡通

系统在过去 7 天用你的账号做了什么：
· 12/26 08:12  读取课表（1 次）
· 12/26 07:00  读取成绩（1 次）
· 12/25 22:00  读取通知（2 次）
共 4 次，全部为只读查询
────────────────────────
[ 撤销授权并删除我的全部数据 ]
```

"撤销并删除"必须真的删除（含备份，30 天内清理），不能只是标记。

### 10.3 合规清单

| 要求 | 落地 |
|---|---|
| 《个人信息保护法》告知同意 | 绑定前独立弹窗，逐项说明采集什么、为什么、存多久 |
| 最小必要 | 只采展示所需字段，不采身份证号、家庭住址、银行卡 |
| 可删除/可携带 | 一键导出 JSON + 一键删除 |
| 不得对外提供 | 不做任何形式的数据售卖/共享 |
| 等保 | 若做成校级服务需过等保二级；个人项目阶段至少做到：全站 HTTPS、密码哈希、会话隔离、访问日志 |
| 数据留存 | 原始 session ≤ 30 天滚动；成绩/课表保留至用户删除 |

### 10.4 与学校的关系

**不要站在学校的对立面**。现实的路径：

1. 先做**个人自用 + 小范围邀请**（20-50 人），验证价值
2. 拿着数据去找**信息化技术中心（`itc.swupl.edu.cn`）**或教务处：日活 X 人、平均每周节省 Y 分钟、零投诉
3. 争取**官方授权或数据接口**——学校通常乐意，因为能提升服务满意度、减少咨询电话
4. 最差情况也能拿到"不反对"的默许

这个顺序很重要：**先证明有用，再谈授权**。反过来做（先要授权再开发）永远推不动。

---

## 11. PRD · 用户与场景

### 11.1 用户画像

| 画像 | 特征 | 核心诉求 | 使用频率 |
|---|---|---|---|
| **大一新生** | 什么都不知道，信息焦虑最重 | 课表在哪、绩点怎么算、转专业条件、社团 | 每天 |
| **大三/大四** | 目标明确（法考/考研/实习/就业） | 学分够不够毕业、法考报名、实习备案、论文节点 | 每周 |
| **学生干部** | 要发通知、组织活动 | 快速生成通知文案、查受众、排期 | 每天 |
| **辅导员/教务**（潜在 B 端） | 重复回答同样问题 | 减少咨询量 | — |

### 11.2 核心用户旅程（大一新生 · 首次使用）

```
1. 群里看到每日卡片 → 点进来
2. 落地页：3 秒说清价值（"你的课表、DDL、毕业进度，一个页面"）
3. 点"绑定教务" → 跳 SSO → 登录（含验证码）
4. 同步 8 秒 → "已发现 6 门课、42 条成绩、3 个 DDL"
5. 立刻看到本周课表 + 最近 DDL  → ★惊喜时刻
6. 次日 7:30 收到群卡片 / 邮件摘要 → 回访
7. 某天问"转专业什么条件" → 得到带引用的答案 → ★信任建立
8. 期末问"我还差多少学分毕业" → 毕业审核 → ★无法替代
```

关键指标：**第 5 步的到达率**（绑定成功且完成首次有价值动作）。这一步掉了，后面全废。

### 11.3 典型场景清单

| 场景 | 触发 | 期望输出 |
|---|---|---|
| 早上出门前 | 定时 7:30 | 今日课表 + 教室 + 天气 + DDL |
| 作业快截止 | T-24h / T-3h | "还有 X 小时截止，未提交" |
| 成绩发布 | 采集到新成绩 | "《民法总论》出分了：87" |
| 选课开放 | 通知匹配到年级专业 | "你的选课 12/25 10:00 开放，预选清单已生成" |
| 学分不够 | 学期初 | "你还差 2 学分专业选修，这学期建议选 X" |
| 政策疑问 | 主动提问 | 带条款引用的答案 |
| 考试周 | 考前 3 天 | 考试时间地点 + 考场 + 冲突检查 |
| 两校区通勤 | 查校车 | 班次 + 下一班 + 步行时间 |

---

## 12. PRD · 功能需求

标注：**P0** = MVP 必须有；**P1** = 第二阶段；**P2** = 后续。

### M1 账号与绑定（P0）

| ID | 需求 | 验收标准 |
|---|---|---|
| M1-1 | SSO 跳转绑定教务 | 从点击到绑定成功 ≤ 60s，成功率 ≥ 85%（内测） |
| M1-2 | 绑定失败分类提示 | 5 类错误各有独立文案 + 重试按钮 |
| M1-3 | 首次同步"惊喜时刻" | 同步完成后首屏展示课程数/成绩数/DDL 数 |
| M1-4 | session 过期自动重登 | 过期时静默重试 1 次，失败则提示"重新绑定" |
| M1-5 | 解绑与数据删除 | 一键删除，7 日内清理备份，删除后账号不可恢复 |
| M1-6 | 采集行为透明页 | 展示近 7 天每次采集的时间/类型/条数 |

### M2 课表（P0）

| ID | 需求 | 验收标准 |
|---|---|---|
| M2-1 | 周视图课表 | 正确渲染单双周、非连续周次、多时段课程 |
| M2-2 | 今日/明日卡片 | 首页顶部，含教室、教师、连堂提示 |
| M2-3 | 导出 | 支持 `.ics` 订阅 + 图片分享 |
| M2-4 | 教室导航 | 点击教室 → 唤起地图/校园平面图 |
| M2-5 | 调停课 | 识别教务的调课通知并覆盖原课表 |

**难点**：周次解析。必须覆盖 `1-16周`、`1-8周`、`单周`、`双周`、`4-18周`、`1-16周(单)` 等写法，用 `INT[]` 存储。

### M3 DDL 与任务（P0）

| ID | 需求 | 验收标准 |
|---|---|---|
| M3-1 | DDL 聚合 | 来自教务作业 + 通知解析 + 手动添加，统一列表 |
| M3-2 | 倒数与分级 | 按紧急度着色（>3天/1-3天/<24h/已过期） |
| M3-3 | 提醒 | T-24h、T-3h 各一次，可关闭 |
| M3-4 | 完成标记与历史 | 打勾归档，可查看已完成 |

### M4 成绩与学业（P0 部分 / P1 完整）

| ID | 需求 | 优先级 | 验收标准 |
|---|---|---|---|
| M4-1 | 成绩列表与 GPA | P0 | 与教务显示一致，支持百分制/五级制换算 |
| M4-2 | 学分统计 | P0 | 按模块统计已修学分 |
| M4-3 | **毕业审核** | P0 | 输出"还差什么"，误差为 0（人工复核 5 个专业） |
| M4-4 | 成绩趋势 | P1 | 学期 GPA 折线，挂科高亮 |
| M4-5 | 重修/补考提醒 | P1 | 识别未通过课程，提示重修窗口 |

**M4-3 是产品最重要的功能，也是最容易出错的。** 上线前必须人工复核：取 5 个不同专业的学生，把系统算的"还差什么"和教务老师人工核对的答案逐条比对，一致率 100% 才能上线。

### M5 政策问答（P0，限 10 份核心文档）

| ID | 需求 | 验收标准 |
|---|---|---|
| M5-1 | 条级检索问答 | golden set 100 题，命中率 ≥ 80%，引用准确率 ≥ 90% |
| M5-2 | 强制引用展示 | 每条结论可展开原文，可跳原文链接 |
| M5-3 | 拒答与兜底 | 低置信度时给责任部门 + 电话，不编造 |
| M5-4 | 时效过滤 | 已废止文档不出现在答案中 |
| M5-5 | 追问 | 支持 3 轮内上下文 |

**10 份核心文档（P0 范围）**：
1. 学分制管理办法
2. 学籍管理规定
3. 转专业管理办法
4. 推免（保研）实施细则
5. 毕业审核办法
6. 学位授予细则
7. 考试管理规定（含违纪处理）
8. 重修/补考规定
9. 奖学金评定办法
10. 学生违纪处分规定

### M6 通知与相关性过滤（P1）

| ID | 需求 | 验收标准 |
|---|---|---|
| M6-1 | 多源通知抓取 | 教务处 + 学院 + 团委 + 新闻网，去重 |
| M6-2 | 受众匹配 | 按专业/年级/校区过滤，误推率 < 10% |
| M6-3 | 摘要 | 一句话说清"什么事 + 影响谁 + 什么时候截止" |
| M6-4 | 重要度分级 | 学分/毕业/处分类强制置顶 |

### M7 主动推送（P1）

| ID | 通道 | 验收标准 |
|---|---|---|
| M7-1 | 群机器人每日卡片 | 7:30 准点率 ≥ 99% |
| M7-2 | 邮件摘要 | 支持每日/每周 |
| M7-3 | `.ics` 日历订阅 | DDL 自动进系统日历 |
| M7-4 | 服务号模板消息 | 成绩/紧急 DDL（需企业主体） |

### M8 对话入口（P2）

| ID | 需求 | 验收标准 |
|---|---|---|
| M8-1 | 自然语言查询 | 覆盖 8 类意图，准确率 ≥ 85% |
| M8-2 | 多轮上下文 | 支持"那门课几点"这类指代 |
| M8-3 | 工具调用 | 只能调 Tools，不可直接生成数据 |

### M9 设置与隐私（P0 基础 / P1 完整）

| ID | 需求 | 优先级 |
|---|---|---|
| M9-1 | 推送偏好（时间/类型） | P0 |
| M9-2 | 数据透明页 | P0 |
| M9-3 | 导出/删除 | P0 |
| M9-4 | 深色模式/字号 | P1 |

---

## 13. 信息架构与页面清单

```
/ (首页)
├── 今日卡片      课表 + DDL + 相关通知（首屏即价值）
├── 快捷入口      课表 / 成绩 / 毕业 / 问答
│
/course (课表)
├── 周视图        横轴周一~周日，纵轴 1-12 节
├── 日视图        今日详情
└── 导出          .ics / 图片

/grade (成绩)
├── 学期列表
├── 成绩详情      单科分数、班级排名（若有）、学分
└── 学分统计      按模块的进度条

/progress (毕业审核)   ★ 核心差异页
├── 完成度总览    已修 128/160 学分
├── 模块明细      公共必修 ✓ / 专业必修 差 3 学分 / 实践 差 1 学分
└── 选课建议      本学期可补的课 + 冲突提示

/ask (政策问答)
├── 问题输入
├── 答案 + 引用卡片（可展开原文）
└── 常见问题（预置 20 条高频）

/notice (通知)
├── 与你有关       按相关性排序
└── 全部

/ddl (任务)
├── 进行中         按紧急度排序
└── 已完成

/me (我的)
├── 绑定管理      各系统状态 + 最后同步时间
├── 数据透明      采集日志
├── 推送设置
└── 撤销授权并删除
```

**首页设计原则**：打开即答案。不要做 dashboard 式的九宫格，把"今天要干什么"放在第一屏。

---

## 14. 非功能需求

| 类别 | 要求 |
|---|---|
| 性能 | 首页 TTFB < 300ms（含缓存）；课表页 < 1s；政策问答 < 4s |
| 可用性 | 采集失败不影响读已缓存数据；单源故障不阻塞其他功能 |
| 容量 | 1000 用户：约 20 万条课程记录、5 万条成绩、1 万条通知 → PG 单机足够 |
| 安全 | 全站 HTTPS；session AES-GCM 加密；密码不落盘；SQL 全参数化 |
| 限频 | 单用户单源 ≤ 20 次/小时；全局采集 QPS ≤ 5 |
| 日志 | 采集行为全记录（用户可见）；不记录密码、不记录完整 session |
| 兼容 | iOS Safari 15+、微信内置浏览器、Android Chrome 100+ |
| 无障碍 | 正文对比度 ≥ 4.5:1；支持系统字号缩放 |

---

## 15. 指标

### 15.1 北极星指标

**每周被主动触达且产生交互的用户数（WAU-engaged）**

不用 DAU，因为校园工具的使用节奏不是每天。不用"总用户数"，因为那是虚荣指标。

### 15.2 漏斗

| 环节 | 指标 | 目标（内测 50 人） |
|---|---|---|
| 打开落地页 | 页面 UV | — |
| 开始绑定 | 点击绑定率 | ≥ 70% |
| 绑定成功 | 绑定完成率 | ≥ 85% |
| **首次价值** | 绑定后 10s 内看到课表 | **≥ 95%** |
| 次日回访 | D1 留存 | ≥ 50% |
| 周留存 | W1 留存 | ≥ 40% |
| 绑定第二源 | 多源绑定率 | ≥ 30% |
| 政策问答使用 | 用过问答的比例 | ≥ 40% |

### 15.3 质量指标

- 采集成功率 ≥ 98%（按源统计，看板常驻）
- 数据准确率：抽查 50 条，与源站一致率 100%
- 政策问答：golden set 命中率 ≥ 80%，引用准确率 ≥ 90%
- 推送准点率 ≥ 99%
- 误推率（推给无关用户）< 10%

### 15.4 反指标（防止做歪）

- 日均查询次数过高（>10）→ 说明信息没做对，用户在反复确认
- 解绑率 > 5%/月 → 有严重体验或信任问题
- 推送打开率 < 20% → 内容不相关，宁可不推

---

## 16. 里程碑与排期（单人 4 周 MVP）

### W1 · 数据地基

- [ ] 打通 SSO（CAS 或统一认证），拿到可复用的 session
- [ ] 教务 adapter：课表（含周次解析）+ 成绩
- [ ] PG schema 落地，加密存储 session
- [ ] 采集限频、退避、失败记录

**验收**：脚本能把自己账号的课表和成绩拉进库，字段正确。

### W2 · 可用产品

- [ ] FastAPI 接口：`/schedule` `/grades` `/ddl`
- [ ] Next.js 前端：首页 + 课表周视图 + 成绩页
- [ ] 绑定流程（跳转 SSO + 回调 + 首次同步）
- [ ] `.ics` 导出

**验收**：手机浏览器打开能看到自己的真实课表。

### W3 · 政策 RAG

- [ ] 抓取 + 解析 10 份核心文档（PDF/Word → 条级切分）
- [ ] pgvector + BM25 混合检索 + reranker
- [ ] 引用式答案 + 拒答兜底
- [ ] 建 100 条 golden set，跑通评测

**验收**：golden set 命中率 ≥ 80%。

### W4 · 内测

- [ ] 群机器人每日卡片
- [ ] 毕业审核（先做 1 个专业）
- [ ] 部署到境内服务器 + 域名 + HTTPS
- [ ] 邀请 20-50 人内测，收集反馈

**验收**：连续 7 天有 ≥ 10 人每天打开。

### 后续（P1/P2）

| 阶段 | 内容 |
|---|---|
| M2（+4 周） | 图书馆、一卡通、通知相关性过滤、服务号推送 |
| M3（+4 周） | 多专业培养方案、对话入口、小程序 |
| M4 | 校级合作、多校适配 |

---

## 17. 风险登记册

| # | 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|---|
| R1 | **学校系统 412 / IP 封禁** | 高（已实测） | 致命 | 境内节点部署；Playwright 真浏览器；严格限频；单用户单 session；准备多出口 |
| R2 | **学生账号被封** | 中 | 致命 | 只读；单源 ≤20 次/小时；不并发；随机抖动；异常自动熔断 |
| R3 | **微信小程序审核被拒** | 高 | 中 | 主形态走 H5；小程序只做入口；描述避开"聚合第三方系统" |
| R4 | **毕业审核算错** | 中 | 致命（信任崩塌） | 5 专业人工复核 100% 一致才上线；页面标注"以教务为准"；提供纠错入口 |
| R5 | **政策 RAG 幻觉** | 中 | 高 | 强制引用；低分拒答；golden set 门槛；所有答案可溯源 |
| R6 | **培养方案格式不统一** | 高 | 中 | 模板化 + 人工校对 + 用户上传兜底；宁可慢不可错 |
| R7 | **冷启动没人用** | 中 | 高 | 群机器人零门槛切入；单点突破（自己学院）；先做自用 |
| R8 | **个人信息合规** | 中 | 高 | 数据不出境；只读；可删除；透明日志；不采超范围字段 |
| R9 | **学校找上门要求下线** | 低 | 高 | 提前准备：日活数据、零投诉、只读承诺、主动联系信息化中心 |
| R10 | **维护成本失控**（学校改版） | 高 | 中 | adapter 隔离；采集健康监控告警；DOM 选择器集中配置 |

**R1 是最高优先级**。实测已证明：`jwc / i / lib` 对当前出口返回 412，而 `www` 正常。这意味着**采集端不能跑在海外 VPS**，必须国内服务器（最好教育网）。这一条如果搞错，后面全白做。

---

## 18. 开放问题

1. **统一认证是 CAS 还是 OAuth2？** 需在境内网络实测 `i.swupl.edu.cn` 的跳转链路（`/cas/...` vs `/oauth/...`），决定是用 ticket 换 session 还是走 token。
2. **教务系统是哪家？** 正方 / 强智 / 其他。决定 adapter 的登录加密方式（RSA / base64 / 明文）。
3. **有没有验证码？** 有则必须真浏览器 + 人工介入一次，或无头 + OCR（成功率不稳）。这是绑定的最大摩擦点。
4. **培养方案以什么形式发布？** PDF / Excel / 网页。决定解析工作量。
5. **是否做多校？** 若做，`normalize` 层必须第一天就设计对。
6. **是否申请学校授权？** 建议内测有数据后再谈。
7. **商业化？** 不建议向学生收费。可能的路径：校级采购（B 端）、或纯作品集/公益。

---

## 附录 A · 采集探测器（可直接跑）

先探清楚目标系统的真实形态，再写 adapter。这个脚本输出：状态码、跳转链、是否有验证码、SSO 类型。

```python
# probe_campus.py  —  python probe_campus.py
import json, re, sys
from playwright.sync_api import sync_playwright

TARGETS = [
    ("portal",   "https://i.swupl.edu.cn/"),
    ("jwc",      "https://jwc.swupl.edu.cn/"),
    ("lib",      "https://lib.swupl.edu.cn/"),
    ("xlxt",     "http://xlxt.swupl.edu.cn/sso/caslogin.do"),
    ("news",     "https://news.swupl.edu.cn/"),
    ("finance",  "https://finance.swupl.edu.cn:89/SFP_cms/"),
]

def classify(url: str, html: str) -> dict:
    low = (url + html).lower()
    return {
        "sso": (
            "cas" if ("/cas/" in low or "caslogin" in low) else
            "oauth2" if ("oauth" in low or "authorize?" in low) else
            "shibboleth" if "shibboleth" in low else
            "unknown"
        ),
        "captcha": any(k in low for k in ("captcha", "verifycode", "checkcode", "vcode")),
        "rsa_login": any(k in low for k in ("getpublickey", "modulus", "exponent", "publickey")),
        "frontend": (
            "vue" if ("__vue__" in html or "vue.min.js" in low) else
            "react" if ("_reactroot" in low or "react-dom" in low) else
            "jquery" if "jquery" in low else
            "server-rendered"
        ),
    }

def main():
    out = []
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True)
        ctx = b.new_context(locale="zh-CN")
        page = ctx.new_page()
        for name, url in TARGETS:
            rec = {"name": name, "url": url}
            try:
                resp = page.goto(url, wait_until="domcontentloaded", timeout=25000)
                page.wait_for_timeout(1200)
                html = page.content()
                rec.update({
                    "status": resp.status if resp else None,
                    "final_url": page.url,
                    "title": page.title(),
                    "len": len(html),
                    **classify(page.url, html),
                })
            except Exception as e:
                rec.update({"status": None, "error": f"{type(e).__name__}: {e}"})
            out.append(rec)
            print(json.dumps(rec, ensure_ascii=False))
        b.close()
    with open("probe_result.json", "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)

if __name__ == "__main__":
    main()
```

---

## 附录 B · 周次解析（最容易写错的地方）

```python
import re
from typing import List

WEEK_MAX = 30

def parse_weeks(expr: str) -> List[int]:
    """把教务系统各种周次写法转成周次列表。

    >>> parse_weeks("1-16周")
    [1, 2, ..., 16]
    >>> parse_weeks("1-16周(单)")
    [1, 3, 5, ..., 15]
    >>> parse_weeks("1-8,10-16周")
    [1..8, 10..16]
    >>> parse_weeks("4-18周")
    [4, ..., 18]
    """
    if not expr:
        return []
    s = expr.replace(" ", "").replace("，", ",").replace("－", "-")
    s = s.replace("周", "").replace("第", "")

    parity = None
    if "(单)" in s or "单周" in s:
        parity, s = "odd", s.replace("(单)", "").replace("单周", "")
    elif "(双)" in s or "双周" in s:
        parity, s = "even", s.replace("(双)", "").replace("双周", "")

    weeks: set[int] = set()
    for part in filter(None, re.split(r"[,;、]", s)):
        m = re.fullmatch(r"(\d+)-(\d+)", part)
        if m:
            a, b = int(m.group(1)), int(m.group(2))
            weeks.update(range(min(a, b), min(max(a, b), WEEK_MAX) + 1))
            continue
        if re.fullmatch(r"\d+", part):
            n = int(part)
            if 1 <= n <= WEEK_MAX:
                weeks.add(n)

    if parity == "odd":
        weeks = {w for w in weeks if w % 2 == 1}
    elif parity == "even":
        weeks = {w for w in weeks if w % 2 == 0}
    return sorted(weeks)
```

配一套用例（必须全绿才上）：

```python
assert parse_weeks("1-16周") == list(range(1, 17))
assert parse_weeks("1-16周(单)") == [1,3,5,7,9,11,13,15]
assert parse_weeks("1-8,10-16周") == list(range(1,9)) + list(range(10,17))
assert parse_weeks("4-18周") == list(range(4, 19))
assert parse_weeks("2-16周(双)") == [2,4,6,8,10,12,14,16]
assert parse_weeks("") == []
```

---

## 附录 C · 西政数据源实测记录（2026-12）

用 Playwright 1.66 + Chromium 1260 真实浏览器探测，结果：

| 目标 | 状态 | 结论 |
|---|---|---|
| `https://www.swupl.edu.cn/` | **200** | 主页可访问，编码 GB18030 |
| `https://jwc.swupl.edu.cn/` | **412 Precondition Failed** | 教务处站点被拦 |
| `https://i.swupl.edu.cn/` | **412** | 门户/统一认证被拦 |
| `https://lib.swupl.edu.cn/` | **412** | 图书馆被拦 |

同时用 `Invoke-WebRequest` + 完整浏览器 UA 尝试，同样 412；**换真实 Chromium 渲染仍然 412**，说明不是 JS 挑战（瑞数类），而是**网络层/WAF 对当前出口的策略**。

当前环境网络出口：代理显示 `172.233.145.216 / AS63949 Akamai / Los Angeles`，本机直连出口 `223.104.83.108 / 中国广东深圳移动`。**判断**：412 高度可能与出口地域/机房属性有关（多数高校 WAF 只对境内、非机房 IP 放行）。

**由此得出的架构硬约束**：

1. 采集服务**必须部署在境内**（阿里云/腾讯云国内节点，或校园网可达主机）。
2. 部署后**第一件事是重跑附录 A 的探测器**，确认 412 消失，再写 adapter。
3. 若境内仍 412，说明有更强的反爬（瑞数 Botgate 类），此时才需要上浏览器指纹方案（真实 Chromium + stealth + 保留完整 cookie 链 + 单账号单浏览器上下文）。
4. 主页 `www` 与 `news` 可正常抓取，**公告类数据可以先从这里起步**，不阻塞开发。

页面里的系统入口（从主页提取，供后续探测）：

- 统一门户：`https://i.swupl.edu.cn`
- 教务处：`https://jwc.swupl.edu.cn/`
- 图书馆：`http://lib.swupl.edu.cn/`
- 学工系统（CAS 登录）：`http://xlxt.swupl.edu.cn/sso/caslogin.do`
- 收费平台：`https://finance.swupl.edu.cn:89/SFP_cms/`
- 新闻网：`https://news.swupl.edu.cn/`
- 校团委：`https://xtw.swupl.edu.cn/`
- 科研系统：`https://kyxt.swupl.edu.cn/login`
- 信息化技术中心：`https://itc.swupl.edu.cn/`（谈授权找这个部门）
- 邮箱：`http://mail.swupl.edu.cn/`

---

## 附录 D · 第一周就该做的三件小事

1. **把附录 A 的探测器放到境内服务器跑一遍**，把 `probe_result.json` 存下来。这决定了整个项目的可行性，不要靠猜。
2. **手动走一遍自己的绑定流程**，记录每一步的耗时和摩擦点（验证码？双因子？跳转几次？）。这直接决定 M1 的设计。
3. **找 5 个同学问同一句话**："如果有个东西每天早上告诉你今天几节课、有什么要到截止，你会用吗？" 如果 5 个人里 3 个说"我课表存手机相册了"，说明需求没你想的强，要重新想 L2/L3 的价值点。

---

*文档结束。下一步建议：先跑附录 A 的探测器拿到境内真实结果，再定 adapter 方案。*
