// .sql 资产以 vite/vitest 的 ?raw 后缀作为纯文本导入（运行时由 expo-asset 打包同一份文件）。
declare module '*.sql?raw' {
  const content: string;
  export default content;
}