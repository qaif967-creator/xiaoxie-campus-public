# Campus Agent 开发规范
1. **入口**：改前读 `docs/SPEC_CORE.md` 与 `docs/BACKLOG.md`（缺少则先建）。
2. **保护**：默认首页（`assistant`）及既有入口（`today`、`study`、`service`、`me`、「问一句」抽屉）未经确认禁隐藏/挪位。
3. **隐私安全**：成绩/课表/Cookie/密码只留手机本地，云端禁代登教务或建成绩库；禁破验证码/滑块/瑞数，禁代提交选课/抢课/申请等写操作；禁提交 `.env`、`*.db`、`data/raw/`、`data/state/`、`docs/screenshots/real_*.png`；禁未授权 `git push`。
4. **运行与安卓验收**：本地启动 `python run.py`（`127.0.0.1:8010`，公共网络勿加 `--lan`）；安卓端通过 ADB（`D:\Android\Sdk\platform-tools\adb.exe`）连 USB 调试真机或 AVD `kairo`（`emulator-5584`）安装、启动、截图看界面并查 `logcat` 无 FATAL/ReactNativeJS 崩溃；独立分发包须把 JS 打进包（`debuggableVariants = []` 或 `assembleRelease`）。
5. **软件界面禁放面向开发者的说明（长期记忆）**：任何面向用户的 App/网页界面中，严禁出现面向开发者的技术说明、内部实现细节或架构自夸文案（如「已建离线向量索引 · 664 条条款」「本机安全区」「只读同步」等）。所有界面文字必须面向普通用户，简洁直白、零冗余。
