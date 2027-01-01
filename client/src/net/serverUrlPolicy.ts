import { buildApiUrl, HEALTH_PATH } from './cloudClient';

export const DEFAULT_SERVER_BASE_URL = 'http://43.136.53.73';

export type ValidateServerBaseUrlResult =
  | { ok: true; normalized: string }
  | { ok: false; code: string; message: string };

export interface ServerBaseUrlStore {
  get(key: 'server_base_url'): string | null;
  set(key: 'server_base_url', value: string): void;
}

function createMemoryStore(initialValue: string | null): ServerBaseUrlStore {
  let value: string | null = initialValue;
  return {
    get(key: 'server_base_url'): string | null {
      return key === 'server_base_url' ? value : null;
    },
    set(key: 'server_base_url', nextValue: string): void {
      if (key === 'server_base_url') {
        value = nextValue;
      }
    },
  };
}

let currentStore: ServerBaseUrlStore = createMemoryStore(DEFAULT_SERVER_BASE_URL);

export function setServerBaseUrlStore(store: ServerBaseUrlStore): void {
  currentStore = store;
}

export function getServerBaseUrlStore(): ServerBaseUrlStore {
  return currentStore;
}

export function resetServerBaseUrlStoreForTests(): void {
  currentStore = createMemoryStore(DEFAULT_SERVER_BASE_URL);
}

export function getServerBaseUrl(): string | null {
  return currentStore.get('server_base_url');
}

export function isTrialIpHttpEnabled(): boolean {
  return process.env.EXPO_PUBLIC_TRIAL_IP_HTTP === '1';
}

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

function isPrivateOrLocalHost(host: string): boolean {
  if (LOCAL_HOSTS.has(host)) {
    return true;
  }

  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) {
    return true;
  }

  const ipv4Match = IPV4_PATTERN.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10) {
      return true;
    }
    if (a === 192 && b === 168) {
      return true;
    }
    if (a === 172 && b >= 16 && b <= 31) {
      return true;
    }
    if (a === 169 && b === 254) {
      return true;
    }
  }

  return false;
}

export function validateServerBaseUrl(
  raw: string,
  opts: { allowTrialIpHttp: boolean }
): ValidateServerBaseUrlResult {
  const s = raw.trim();
  if (s.length === 0 || s.length > 200) {
    return {
      ok: false,
      code: 'url_syntax_invalid',
      message: '地址格式不对，请填根地址（如 https://api.你的域名），不要带路径或账号密码',
    };
  }

  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return {
      ok: false,
      code: 'url_syntax_invalid',
      message: '地址格式不对，请填根地址（如 https://api.你的域名），不要带路径或账号密码',
    };
  }

  // 非 http/https 协议直接按第 5 步拒绝（避免 javascript:alert(1) 因 pathname 误判为语法错误）
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return {
      ok: false,
      code: 'protocol_not_allowed',
      message: '服务器地址只支持 http/https 协议',
    };
  }

  // 1. 基础清洗与解析
  if (
    u.username !== '' ||
    u.password !== '' ||
    u.search !== '' ||
    u.hash !== '' ||
    (u.pathname !== '/' && u.pathname !== '')
  ) {
    return {
      ok: false,
      code: 'url_syntax_invalid',
      message: '地址格式不对，请填根地址（如 https://api.你的域名），不要带路径或账号密码',
    };
  }

  // 2. 本机与内网主机硬拒绝（不论协议，优先于协议判断）
  const host = u.hostname.toLowerCase();
  if (isPrivateOrLocalHost(host)) {
    return {
      ok: false,
      code: 'local_host_forbidden',
      message: '不能填本机回环地址或局域网地址，手机必须访问服务器公网地址',
    };
  }

  // 3. http: 试用 IP 白名单特例
  if (u.protocol === 'http:') {
    if (
      opts.allowTrialIpHttp === true &&
      host === '43.136.53.73' &&
      (u.port === '' || u.port === '80')
    ) {
      return {
        ok: true,
        normalized: 'http://43.136.53.73',
      };
    }

    return {
      ok: false,
      code: 'http_not_allowed',
      message: '正式环境只允许 https 域名地址；HTTP 仅限内测指定的 43.136.53.73 服务器',
    };
  }

  // 4. https: 正式域名规则
  if (u.protocol === 'https:') {
    const isIpv4Literal = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
    const isIpv6Literal = host.includes(':');
    const isPortValid = u.port === '' || u.port === '443';

    if (!isIpv4Literal && !isIpv6Literal && isPortValid && host.length > 0) {
      return {
        ok: true,
        normalized: `https://${host}`,
      };
    }

    return {
      ok: false,
      code: 'https_requires_domain',
      message: 'https 地址请填写正式域名（如 https://api.你的域名），不要填 IP 地址',
    };
  }

  // 5. 其它协议拒绝
  return {
    ok: false,
    code: 'protocol_not_allowed',
    message: '服务器地址只支持 http/https 协议',
  };
}

interface XhrLike {
  readyState: number;
  status: number;
  responseText: string;
  timeout: number;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  ontimeout: (() => void) | null;
  onreadystatechange: (() => void) | null;
  open(method: string, url: string, async?: boolean): void;
  send(body?: unknown): void;
}

export async function testAndSaveServerBaseUrl(
  raw: string
): Promise<{ ok: boolean; message: string }> {
  const allowTrialIpHttp = isTrialIpHttpEnabled();
  const validation = validateServerBaseUrl(raw, { allowTrialIpHttp });
  if (!validation.ok) {
    return {
      ok: false,
      message: validation.message,
    };
  }

  const healthUrl = buildApiUrl(validation.normalized, HEALTH_PATH);

  const probePassed = await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (result: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };

    try {
      const XhrCtor = (globalThis as { XMLHttpRequest?: new () => XhrLike }).XMLHttpRequest;
      if (!XhrCtor) {
        finish(false);
        return;
      }

      const xhr = new XhrCtor();

      const verifyResponse = () => {
        if (xhr.status !== 200) {
          finish(false);
          return;
        }
        try {
          const parsed = JSON.parse(xhr.responseText) as {
            ok?: unknown;
            service?: unknown;
          } | null;
          finish(Boolean(parsed && parsed.ok === true && parsed.service === 'campus-agent-cloud'));
        } catch {
          finish(false);
        }
      };

      xhr.onload = verifyResponse;
      xhr.onreadystatechange = () => {
        if (xhr.readyState === 4) {
          verifyResponse();
        }
      };
      xhr.onerror = () => finish(false);
      xhr.ontimeout = () => finish(false);

      xhr.open('GET', healthUrl, true);
      xhr.timeout = 15000;
      xhr.send();
    } catch {
      finish(false);
    }
  });

  if (probePassed) {
    getServerBaseUrlStore().set('server_base_url', validation.normalized);
    return {
      ok: true,
      message: '服务器连接正常，地址已保存',
    };
  }

  return {
    ok: false,
    message: '新服务器地址连不上或不是校园助理服务器，已保留原地址',
  };
}
