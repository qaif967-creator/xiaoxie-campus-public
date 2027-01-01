# 开发任务清单（施工派工板）

- 对应 PRD 版本：`prd_version: 2.5.1`（`status: Frozen`，唯一产品规矩见 `../prd/00_INDEX.md`）
- 机器账本（权威）：`task_state.json`（脚本 `verify_tasks.py` 以它为准校验）
- 说明：**“已完成”必须由用户点头（`user_approved=true`）**；AI 最多推进到 `待验收`。测试报告在 `reports/<任务ID>/`。

## 状态总览

| 状态 | 数量 | 含义 |
| :--- | :--- | :--- |
| 待开发 | 1 | 还没开工 |
| 开发中 | 0 | 当前正在做（同一时刻最多 1 个） |
| 待测试 | 0 | 代码改完，正在/等待跑自动化测试 |
| 测试失败 | 0 | 自动测试有失败，待回 开发中 修 |
| 待验收 | 39 | 自动测试全绿，等用户验收确认 |
| 已完成 | 0 | 用户已验收通过 |

## 任务列表

| 任务ID | 状态 | 优先级 | 里程碑 | 标题 | 关联 R / AC | 依赖 | 自动化测试（层级：文件） | 报告/证据 | 备注 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| T-001 | 待验收 | P0 | M1 | 云端骨架、14 张云端表 DDL、健康检查与启动自检（零个人表上云） | R-03/R-22 / AC-03/AC-22 | 无 | python_unit：cloud/tests/test_bootstrap.py；static：cloud/tests/test_schema_guard.py | — | 新建独立 cloud/ 云端包（FastAPI + uvicorn）：confi… |
| T-002 | 待验收 | P0 | M1 | 云端内测免邀请码设备自动激活、正式邀请码、令牌与每日 20 轮配额 | R-08/R-21 / AC-08/AC-21 | T-001 | integration：cloud/tests/test_auth.py；integration：cloud/tests/test_quota.py | docs/tasks/reports/T-002/task.json、docs/tasks/reports/T-002/full_regression.json | 新增 cloud/protocol.py 错误信封与 CloudError 业务… |
| T-003 | 待验收 | P0 | M1 | 云端 OpenAI 兼容流式模型网关、SSE 8 事件与本地工具轮中继 | R-09/R-13 / AC-09/AC-13 | T-002 | integration：cloud/tests/test_chat_sse.py；integration：cloud/tests/test_privacy.py | docs/tasks/reports/T-003/task.json、docs/tasks/reports/T-003/full_regression.json | 新增 cloud/model_gateway.py OpenAI 兼容流式网关（… |
| T-004 | 待验收 | P0 | M1 | 云端公开知识库发布/增量同步与纯标准库 Ed25519 适配包管理 | R-10/R-16 / AC-10/AC-16 | T-001 | integration：cloud/tests/test_kb.py；python_unit：cloud/tests/test_ed25519.py；python_unit：cloud/tests/test_adapters.py | docs/tasks/reports/T-004/task.json、docs/tasks/reports/T-004/full_regression.json | 新增 cloud/ed25519.py 纯标准库 RFC 8032 Ed2551… |
| T-005 | 待验收 | P0 | M1 | 客户端 Expo 工程骨架、3 Tab 导航、视觉 Token 与 IP 明文白名单 | R-01/R-23 / AC-01/AC-23 | 无 | unit：client/tests/navigation.test.ts；static：client/tests/privacy/networkPolicy.test.ts；e2e：client/e2e/navigation.spec.ts | docs/tasks/evidence/T-005/AC01_01_assistant_initial.png、docs/tasks/evidence/T-005/AC01_02_settings_hidden_tabs.png | 新建 client/ Expo 52 + React Native Web 工程… |
| T-006 | 待验收 | P0 | M1 | 手机本地 SQLite 27 表初始化、只读工具执行器与 9 工具白名单 | R-03/R-09 / AC-03/AC-09 | T-005 | integration：client/tests/db/localSchema.test.ts；unit：client/tests/tools/registry.test.ts | docs/tasks/reports/T-006/task.json、docs/tasks/reports/T-006/full_regression.json | 新增 client/src/db/ 本地 campus_local.db 结构契… |
| T-007 | 待验收 | P0 | M1 | 教务 CAS 登录 WebView 桥、只读同源采集与 8 模块解析器 | R-02 / AC-02 | T-006 | unit：client/tests/parsers/modules.test.ts；static：client/tests/privacy/bridgeProtocol.test.ts | docs/tasks/reports/T-007/task.json、docs/tasks/reports/T-007/full_regression.json | 新增 client/src/jwxt/ 教务采集契约层：bridgeProtoc… |
| T-008 | 待验收 | P0 | M1 | 旧版 MVP 测试隔离执行器与 data/campus.db 字节级恢复 | R-15 / AC-15 | 无 | python_unit：cloud/tests/test_legacy_isolation.py | docs/tasks/reports/T-008/task.json、docs/tasks/reports/full_regression.json | 新增 tools/run_legacy_tests_isolated.py 隔离… |
| T-009 | 待验收 | P0 | M2 | 教务风控分类器、HTTP 412 与滑块熔断冷却持久化 | R-07 / AC-07 | T-007 | unit：client/tests/risk/riskGuard.test.ts | docs/tasks/reports/T-009/task.json、docs/tasks/reports/T-009/full_regression.json | 新增 client/src/jwxt/riskGuard.ts 风控分类器纯函数… |
| T-010 | 待验收 | P0 | M2 | 首次全量基线串行调度、RISK 间隔与 CAS 静默续期/重登恢复 | R-04/R-06 / AC-04/AC-06 | T-009 | integration：client/tests/sync/baseline.test.ts | docs/tasks/reports/T-010/task.json、docs/tasks/reports/T-010/full_regression.json | 新增 client/src/jwxt/syncScheduler.ts 首次全量… |
| T-011 | 待验收 | P0 | M2 | 智能刷新门禁、本地 Diff 事件与助手新动态卡片 | R-05 / AC-05 | T-010 | unit：client/tests/db/diffEvents.test.ts | docs/tasks/reports/T-011/task.json、docs/tasks/reports/T-011/full_regression.json | 新增 client/src/jwxt/diffEvents.ts 本地 Diff… |
| T-012 | 待验收 | P0 | M2 | 跨语言 GPA/学分黄金基准生成与 TS 计算引擎逐字段一致 | R-12 / AC-12 | T-006, T-008 | python_unit：tests/fixtures/golden_check.py；unit：client/tests/analysis-golden.test.ts | docs/tasks/reports/T-012/task.json、docs/tasks/reports/T-012/full_regression.json | 跨语言 GPA/学分黄金基准与 TS 计算引擎（PRD 05 §7.2.1/§7… |
| T-013 | 待验收 | P0 | M2 | 手机出站 7 条 PII 脱敏、SSE 字节流解析与离线模板降级 | R-13/R-14 / AC-13/AC-14 | T-003, T-006 | unit：client/tests/privacy/piiScrub.test.ts；unit：client/tests/sse/sseStreamParser.test.ts；unit：client/tests/sse/fallback.test.ts | docs/tasks/reports/T-013/task.json、docs/tasks/reports/T-013/full_regression.json | 新增手机出站隐私与流式解析三件套（PRD 06 §4.2 + 05 §5.2/§… |
| T-014 | 待验收 | P1 | M2 | 公开通知时间窗口雷达、本地幂等提醒与只读业务状态扩展 | R-11/R-17/R-18 / AC-11/AC-17/AC-18 | T-007, T-011 | unit：client/tests/notify/reminders.test.ts | docs/tasks/reports/T-014/task.json、docs/tasks/reports/T-014/full_regression.json | 新增本地通知排程器与 B 组只读守卫（PRD 05 §6.5.5 + §6.6.… |
| T-015 | 待验收 | P1 | M3 | 数据导出、一键清除确认词与本地密码自动填充开关 | R-20 / AC-20 | T-006 | integration：client/tests/data/wipeAndExport.test.ts | docs/tasks/reports/T-015/task.json、docs/tasks/reports/T-015/full_regression.json | 新增数据导出/一键清除/密码开关三模块（PRD 05 §4.6.2/§4.6.4… |
| T-016 | 待验收 | P1 | M3 | 管理员 8 子命令 CLI、公开采集草稿与 SSH 隧道发布工具链 | R-16 / AC-16 | T-004 | python_unit：cloud/tests/test_admin_cli.py | docs/tasks/reports/T-016/task.json、docs/tasks/reports/T-016/full_regression.json | 新增管理员 8 子命令 CLI 工具链（PRD 05 §7.2.5/§7.2.4… |
| T-017 | 待验收 | P0 | M3 | 真浏览器几何 E2E 与全模块自动化矩阵门禁汇总 | R-24 / AC-24 | T-008, T-012, T-013 | e2e：client/e2e/acceptance.spec.ts；static：client/tests/fullMatrixGate.test.ts | docs/tasks/reports/T-017/task.json、docs/tasks/evidence/T-017/keyboard_geometry.json | 真浏览器几何 E2E 与全模块自动化矩阵门禁（PRD 07 AC-24 / R-… |
| T-018 | 待验收 | P0 | M3 | Android release APK 构建、明文例外核验与分发通道隔离 | R-19 / AC-19 | T-005, T-017 | static：client/tests/privacy/apkMeta.test.ts | docs/tasks/reports/T-018/task.json、docs/tasks/reports/T-018/full_regression.json | Android APK 元数据与分发通道隔离（PRD 05 §6.7.7 / A… |
| T-019 | 待验收 | P1 | M4 | 正式域名 HTTPS 切换与 App 明文 IP 例外清零 | R-23 / AC-23 | T-018 | static：client/tests/privacy/networkPolicy.test.ts | docs/tasks/reports/T-019/task.json、docs/tasks/reports/T-019/full_regression.json | 正式域名 HTTPS 切换与 App 明文 IP 例外清零的契约门禁（PRD 0… |
| T-020 | 待验收 | P1 | M4 | 自带 API 网关（BYO-API）手机直连核心 | R-28 / AC-28 | T-003, T-013 | unit：client/tests/net/byoGateway.test.ts | docs/tasks/reports/T-020/task.json、docs/tasks/reports/T-020/full_regression.json | BYO-API 手机直连核心（PRD 1.1.0 R-28 / 02 F-27 … |
| T-021 | 待验收 | P1 | M4 | 整体 UI 深红日间重设计（朱砂红金公文纸，Kairo 交互排版） | R-29 / AC-29 | T-005 | unit：client/tests/theme/tokens.test.ts | docs/tasks/reports/T-021/task.json、docs/tasks/reports/T-021/full_regression.json | 整体 UI 深红日间重设计（PRD 03 §4 1.2.0）：tokens.ts… |
| T-022 | 待验收 | P1 | M4 | 红笔学习引擎核心（导入切块/考点提炼/本地规划/原文挖空出题判分/错题本） | R-29 / AC-29 | T-006 | unit：client/tests/study/studyEngine.test.ts | docs/tasks/reports/T-022/task.json、docs/tasks/reports/T-022/full_regression.json | 红笔学习引擎核心（PRD 1.2.0 R-29/F-28/AC-29）：stud… |
| T-023 | 待验收 | P1 | M4 | 红笔学习模式三屏接线（日程备考/资料库导入/助手挖空题）+ 模拟器真跑验收 | R-29 / AC-29 | T-021, T-022 | unit：client/tests/study/studyStore.test.ts；e2e：client/e2e/redpen.spec.ts | docs/tasks/reports/T-023/task.json、docs/tasks/reports/T-023/full_regression.json | 红笔学习模式三屏接线（R-29/F-28/AC-29）+ 深红日间整体 UI 落… |
| T-024 | 待验收 | P0 | M5 | 三页结构改版（助手默认聊天框 / 今日 / 资料库）+ 恢复旧网页版「公文纸+法条引用」视觉 | R-30 / AC-30 | T-005, T-021 | unit：client/tests/theme/paperTheme.test.ts；e2e：client/e2e/publicpaper.spec.ts | docs/tasks/reports/T-024/task.json、docs/tasks/reports/T-024/full_regression.json | 三页公文纸风改版（PRD 1.3.0 §0，代码全部由 Gemini 分块产出、… |
| T-025 | 待验收 | P0 | M5 | 内置官方/个人双包落库 + 今日页关键真实摘要（无今日备考）+ 助手接网关AI/本地分类查询与结构化卡片 | R-30 / AC-30 | T-024, T-006, T-015 | unit：client/tests/today/todayData.test.ts；e2e：client/e2e/today-data.spec.ts | docs/tasks/reports/T-025/task.json、docs/tasks/reports/T-025/full_regression.json | PRD 1.3.0 R-30/R-34（Gemini 分块产出、本地审核落盘）：… |
| T-026 | 待验收 | P1 | M5 | 公开制度/通知/校园服务库内置离线可搜（29 篇 / 664 条文 / 3 通知 / 9 服务） | R-33 / AC-33 | T-024, T-006 | unit：client/tests/kb/publicKb.test.ts；e2e：client/e2e/public-paper.spec.ts | docs/tasks/reports/T-026/task.json、docs/tasks/reports/T-026/full_regression.json | 公开制度通知库离线可搜 + 制度详情页（R-33，Gemini 写码）：Libr… |
| T-027 | 待验收 | P0 | M5 | 学习资料 PDF/PPT/PPTX 本地解析与考点提炼（页码/幻灯片溯源，0 上传） | R-31 / AC-31 | T-024, T-022 | unit：client/tests/study/fileParsers.test.ts；e2e：client/e2e/study-upload.spec.ts | docs/tasks/reports/T-027/task.json、docs/tasks/evidence/T-027/web-study-upload-idle.png | 学习资料上传本地解析（R-31，0 网络 0 上传）：新增 client/src… |
| T-028 | 待验收 | P0 | M5 | 手机端教务内嵌 WebView 真登录 + 同步设置页入口与本地密码保存/一键填充无感续期 | R-32 / AC-32 | T-024, T-007, T-009, T-010 | unit：client/tests/jwxt/webLoginScripts.test.ts；e2e：client/e2e/jwxt-login.spec.ts | docs/tasks/reports/T-028/task.json、docs/tasks/evidence/T-028/web-jwxt-settings.png | 教务内嵌 WebView 真登录（R-32，子代理实现）：新增 client/s… |
| T-029 | 待开发 | P0 | M5 | PRD 1.3.0 真机级整包验收与交付（三页公文纸截图 / 数据导入 / 上传解析 / 教务页） | R-30/R-31/R-32/R-33 / AC-30/AC-31/AC-32/AC-33 | T-024, T-025, T-026, T-027, T-028 | e2e：client/e2e/acceptance.spec.ts | — | 模拟器 kairo 装新 APK 逐张核对截图（助手首屏聊天框 / 今日公文纸版式含真实数据 / 资料库三分段 / 上传解析 / 教务登录页），并产出交付包。 |
| T-030 | 待验收 | P0 | M5 | App 图标高清完整重做 + 输入法上浮回落 + 三页左右滑动切换 | R-30 / AC-30 | T-024 | unit：client/tests/theme/iconAndSwipe.test.ts；e2e：client/e2e/swipe.spec.ts | docs/tasks/reports/T-030/task.json、docs/tasks/evidence/T-030/web-swipe.png | 主三页与资料库分段左右滑动（子代理实现，R-30 补充）：新增 swipeNav… |
| T-031 | 待验收 | P0 | M5 | 课表查询（今日/周课表/助手问答）+ 空教室按需实时查询 | R-34 / AC-34 | T-025, T-028 | unit：client/tests/timetable/timetable.test.ts；e2e：client/e2e/timetable.spec.ts | docs/tasks/reports/T-031/task.json、docs/tasks/evidence/T-031/web-timetable.png | 今日页课程表只显示当天课程（每天按日期自动更新）；空教室不做独立页面，助手对话直… |
| T-032 | 待验收 | P0 | M4 | 朱砂红主色与政字方印 + 今日页原图复刻 + 备考自动抓取 + 助手首屏纯空白聊天界面与输入框留白 + 学习资料只保留导入卡（题库暂缓） | R-35/R-29/R-30/R-31/R-32 / AC-35/AC-29/AC-30/AC-31/AC-32 | 无 | e2e：client/e2e/red-palette-seal.spec.ts；unit：client/tests/theme/tokens.test.ts；unit：client/tests/study/autoQuiz.test.ts | — | PRD 1.5.4 用户最新拍板：朱砂红主色与「政」字方印、今日页三区块原图复刻、登录后只读自动抓考试且不手填、第 1 页只要纯空白聊天界面（删「你可以问」及「课程/成绩/学分/制度」四项、底部输入框删占位留白，发第一条消息后才出现对话）、导入资料一屏呈现；学习资料只保留导入学习资料卡，题库暂缓展示待用户后续分析后另立版本 |
| T-033 | 待验收 | P0 | M4 | 真机自检修复：安全区状态栏、按压与切页动画、资料库搜索优先分类分组 | R-30/R-33/R-35 / AC-30/AC-33/AC-35 | 无 | e2e：client/e2e/safearea-library-category.spec.ts；static：client/tests/navigation/transitionAndSafeArea.test.ts | docs/tasks/reports/T-033/task.json、docs/tasks/reports/T-033/full_regression.json | PRD 1.6.0 真机自检四条：所有页面顶栏加 insets.top 且状态栏 #F3F4F1 底色深色图标、底部加 insets.bottom；所有 Pressable 按压反馈与 hitSlop、禁 PanResponder 吞点击；栈页面恢复系统侧滑与右入过渡（废止 animation:'none'）、Tab/按钮轻反馈动画；资料库改顶部大搜索框 + 7 类制度折叠分组显示数量 + 通知/服务独立折叠，学习资料仍只留导入卡、题库暂缓 |

| T-034 | 待验收 | P0 | M4 | 根治横滑吞点击、三栏点击切换、温润圆角微动效、BYO-API 真流式与动态检索、教务快照回流 | R-28/R-30/R-32/R-35 / AC-28/AC-30/AC-32/AC-35 | 无 | unit：client/tests/navigation/touchNoSwallow.test.ts；unit：client/tests/net/openAiStream.test.ts；unit：client/tests/data/jwxtRuntimeSync.test.ts；e2e：client/e2e/v170-touch-stream-motion.spec.ts | docs/tasks/reports/T-034/task.json、docs/tasks/evidence/T-034/android/and-01-assistant-blank.png | PRD 1.7.0 v1.7.0 正式版 APK 已通过 emulator-5554 4px 微抖真触控验收，待用户真机手测真实教务与 API |

| T-035 | 待验收 | P0 | M4 | 统一顶栏「小獬」、纯点击触控、平衡圆角动效、资料库重构、双通道每日推送与待办、教务无感重登及预填个人网关 | R-18/R-28/R-30/R-32/R-33/R-35 / AC-18/AC-28/AC-30/AC-32/AC-33/AC-35 | 无 | unit：client/tests/assistant/proactiveTodo.test.ts；unit：client/tests/jwxt/seamlessLogin.test.ts；unit：client/tests/net/reasoningStream.test.ts；e2e：client/e2e/v180-unified-ui-push-touch.spec.ts | docs/tasks/reports/T-035/task.json、docs/tasks/evidence/T-035/android/and-07b-assistant-streamed.png | v1.8.1 正式版 APK 已通过 emulator-5554 实机验收（含系统通知推送与个人 HTTPS 网关真流式回复），待用户真机手测 |
| T-036 | 待开发 | P0 | M4 | 三处真机回归最小修复：教务手输不被覆盖与清除本机账密、资料库分类展开去卡顿、键盘弹起收起今日推送卡 | R-32/R-33/R-35 / AC-32/AC-33/AC-35 | 无 | static：client/tests/navigation/v181Regression.test.ts；e2e：client/e2e/v181-regression.spec.ts | 待生成 | PRD 1.8.1 真机反馈三处最小修复 |

| T-037 | 待验收 | P0 | M4 | v2.0.0：教务真实 SSO 闭环与自动跳回 + 成绩/调课变动通知 + 成绩与学分详情 + 今日/本周课表与空教室 + 课前15分钟提醒 | R-05/R-12/R-31/R-32/R-35 / AC-05/AC-12/AC-31/AC-32/AC-35 | 无 | unit：casSameWindow.test.ts、v200Features.test.ts；e2e：v200-features.spec.ts | docs/tasks/reports/T-037/task.json、docs/tasks/evidence/T-037/android/and-02-schedule-today.png | v2.0.0 正式版 APK 已通过 emulator-5554 7 图验收（0 崩溃），待用户真机验证真实 CAS SSO 回跳与通知 |
| T-038 | 待验收 | P0 | M5 | v2.0.1：六项真机回归修复（键盘收推送卡/学分双标签/学期容错/本周无课/删粘贴入口与修导入/切页去闪）+ 原生本地库真落盘 + Hermes 纯 JS PDF 解析 | R-05/R-12/R-29/R-31/R-32/R-35 / AC-05/AC-12/AC-29/AC-31/AC-32/AC-35 | 无 | unit：webRuntime.test.ts、fileParsers.test.ts、importFileFlow.test.ts；e2e：v200-features.spec.ts、study-upload.spec.ts、redpen.spec.ts | docs/tasks/reports/T-038/task.json、docs/tasks/reports/T-038/full_regression.json、docs/tasks/evidence/T-038/device_db_report.txt | PRD 2.0.1：模拟器真点 14 项 + SAF 真实导入 + 杀进程冷启动挖空判分闭环 + 拉库核验（0 乱码 0 FATAL）；待用户真机签收第 6 条闪帧观感与真实教务登录 |

| T-039 | 待验收 | P0 | M5 | v2.1.0：单行推送条防弹跳、通知收归首页看正文、成绩页签动画与滑选学期、空教室真参数同步、4选1选择题（原题直出）与资料闭环 | R-12/R-29/R-31/R-33/R-35 / AC-12/AC-29/AC-31/AC-33/AC-35 | 无 | unit：client/tests/v210Features.test.ts；e2e：client/e2e/v210-ux-choice-notice.spec.ts | docs/tasks/reports/T-039/task.json、docs/tasks/evidence/T-039/android/and-03-assistant-keyboard-compact.png | v2.1.0 正式版 APK 已通过 emulator-5554 7 图验收（0 崩溃），待用户真机验证空教室同步、键盘防弹跳与真实选择题导入 |

| T-040 | 待验收 | P0 | M5 | v2.2.0：通知/资料原文详情页、240ms平滑推送条、周次全链路过滤、原生横滑翻页、全校区全周空教室、多选题与多选/大文件流式导入 | R-12/R-29/R-31/R-32/R-33/R-35 / AC-12/AC-29/AC-31/AC-32/AC-33/AC-35 | 无 | unit：client/tests/v220Features.test.ts；e2e：client/e2e/v220-ux-detail-multi.spec.ts | docs/tasks/reports/T-040/task.json、docs/tasks/evidence/T-040/android/and-04-notice-detail.png | v2.2.0 正式版 APK 已通过 emulator-5554 7 图验收（0 崩溃），待用户真机验证全校区空教室、真实通知、240ms 键盘收起及大文件多选导入 |

| T-041 | 待验收 | P0 | M5 | v2.5.0：路线 A 移除学习资料界面/路由/上传入口 + 官方知识库预计算 Int8 向量与西政同义词 BM25 混合检索 + 资料库单视图顶部搜索 | R-29/R-33/R-35 / AC-29/AC-33/AC-35 | 无 | unit：client/tests/v250Features.test.ts；e2e：client/e2e/v250-focus-vector-search.spec.ts | docs/tasks/reports/T-041/task.json、deploy/小獬-v2.5.0-正式版.apk | v2.5.0 正式版 APK（49,725,683 bytes）已构建，待模拟器实装截图验收与用户确认；凌晨校网维护期间教务空教室与额外接口抓包暂挂起 |

## 最近验收记录（只写已由用户确认通过的）

| 任务ID | 验收时间 | 用户确认原话摘要 | 提交哈希 |
| :--- | :--- | :--- | :--- |
| T-042 | 待验收 | P0 | M5 | v2.5.1 西政正方教务三项实测正式修复（空教室/考试/教材费与通知模板） | R-17/R-31/R-32/R-33 / AC-17/AC-31/AC-32/AC-33 | T-041 | unit：client/tests/v251Features.test.ts | docs/tasks/reports/T-042/task.json、deploy/小獬-v2.5.1-正式版.apk、docs/tasks/evidence/T-042/android/and-03-empty-rooms.png | 模拟器零崩溃验收通过，已推送真机 /sdcard/Download/ |
