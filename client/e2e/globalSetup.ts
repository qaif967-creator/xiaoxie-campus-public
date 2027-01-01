import fs from 'node:fs';

const CHROMIUM_EXE =
  'C:\\Users\\<user>\\AppData\\Local\\ms-playwright\\chromium-1260\\chrome-win64\\chrome.exe';

export default async function globalSetup() {
  if (!fs.existsSync(CHROMIUM_EXE)) {
    throw new Error(
      `未找到本机 Chromium 可执行文件：${CHROMIUM_EXE}，请先安装 Playwright 浏览器`
    );
  }
}
