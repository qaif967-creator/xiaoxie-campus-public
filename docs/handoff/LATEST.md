---
prd_version: "2.5.1"
涉及需求: R-17 / R-31 / R-32 / R-33
更新: 2026-12-31
---

# 会话交接 LATEST

## 未解 / 待真机确认（先亮缺口）
- **真机安装限制**：真机 `<device-serial>` 仍返回 `INSTALL_FAILED_USER_RESTRICTED`（USB 静默安装受系统限制，未绕过），已将 [小獬-v2.5.1-正式版.apk](file:///D:/Projects/apps/campus-agent/deploy/小獬-v2.5.1-正式版.apk)（`49,730,311` bytes）推送至手机 `/sdcard/Download/小獬-v2.5.1-正式版.apk`，待用户在文件管理一键安装并实登教务验证 3 项同步数据回流。
- **任务签收**：`T-042` 停在 `待验收`（`user_approved=false`），未执行 `git push`。

## 代码进度（T-042 / v2.5.1）
- **Fix 1 — 空教室真实接口（`N2155`）**：
  - `client/src/jwxt/webLoginScripts.ts`：`READONLY_EMPTY_ROOMS_INDEX_URL` 从失效 404 的 `cdjy_cxKxcdIndex.html` 切换为真实页 `/jwglxt/cdjy/cdjy_cxKxcdlb.html?gnmkdm=N2155`；新增 `extractInputVal` 提取隐藏 `<input>` `xnm`/`xqm`（兜底 `<select id="dm_cx">`）；校区 `xqh_id` 无 `<select>` 时回退 `['2', '1']`；透传 `seats`（`zws`）、`roomType`（`cdlbmc`）、`floor`（`lch`）。
  - `campusData.ts`、`JwxtLoginScreen.tsx`、`EmptyRoomsScreen.tsx`：兼容 `roomDetails` 展示教室类型与座位数（保留 `rooms: string[]` 向后兼容）。
- **Fix 2 — 考试真实接口（`N358105`）**：
  - `READONLY_EXAM_URL` 切换至 `/jwglxt/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105`，请求体携带 `xnm=&xqm=&_search=false&queryModel.showCount=100&queryModel.currentPage=1`；`parseExamResponse` 兼容 `cdmc`/`jxdd`/`ksdd`/`cdxqmc` 与 `ksmc`，`applyJwxtExamSnapshot` 呈现考试类型与校区。
- **Fix 3 — 教材费查询（`N759025`）+ 教务首页通知与常用模板**：
  - 新增 `READONLY_TEXTBOOK_FEE_URL`、`parseTextbookFeeResponse`、`buildReadonlyTextbookFeeFetchScript` 与本机快照 `campus_jwxt_textbook_fee_snapshot`；接入 `localAnswer.ts`（未同步诚实提示、已同步精确报数）与 `assistantBrain.ts`。
  - 升级 `buildReadonlyNoticesFetchScript` 直接抓登录首页 `a[href*="xwck_ckXw.html"]` 并只读 GET `xwck_cxMoreXwList.html` 与 `xwck_cxMoreWjList.html`（禁用被西政 `jquery.extends.contact-min.js` 破坏的 `Array.prototype.filter`）。
- **版本与包**：`2.5.1` / `versionCode 16`，[小獬-v2.5.1-正式版.apk](file:///D:/Projects/apps/campus-agent/deploy/小獬-v2.5.1-正式版.apk)（`49,730,311` bytes，SHA-256 `45EBC15E140C59A4BD3800D582987BF3C8DF4EE12DF574AA038DC2E1EE34FB8D`）。

## 测试结果
- `verify_prd.py`（PRD `2.5.1`）：`RESULT: PASS (0 errors, 0 warnings)`。
- `tsc --noEmit`：**0 错误**。
- `client/tests/v251Features.test.ts`：**4/4 通过**。
- Playwright E2E：**30/30 通过**。
- `tools/run_legacy_tests_isolated.py`：**27/27 PASS**，原库 `data/campus.db` SHA-256 一致。
- HTTPS 网关（`https://<your-gateway-host>/v1/models`）：**HTTP 200（6 个模型）**。
- **模拟器验收（`xiaoxie` / `emulator-5584`）**：实装 `v2.5.1` APK，截取并目视核验 4 张画面（`docs/tasks/evidence/T-042/android/and-01..04.png`），`PID_END=1604` 存活，`logcat` **0 条崩溃**。
