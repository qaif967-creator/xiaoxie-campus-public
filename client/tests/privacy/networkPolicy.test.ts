import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExpoConfig } from 'expo/config';
import appConfig from '../../app.config';
import { AndroidConfig } from 'expo/config-plugins';
import campusNetworkSecurityPlugin, {
  buildNetworkSecurityXml,
} from '../../plugins/withCampusNetworkSecurity';
import {
  getServerBaseUrlStore,
  resetServerBaseUrlStoreForTests,
  setServerBaseUrlStore,
  testAndSaveServerBaseUrl,
  validateServerBaseUrl,
} from '../../src/net/serverUrlPolicy';

const originalTrialEnv = process.env.CAMPUS_TRIAL_IP_HTTP;
const originalPublicTrialEnv = process.env.EXPO_PUBLIC_TRIAL_IP_HTTP;
const originalXhr = (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;

function extractCleartextDomains(xml: string): Set<string> {
  const result = new Set<string>();
  const blockPattern =
    /<domain-config\s+cleartextTrafficPermitted="true">([\s\S]*?)<\/domain-config>/g;
  const domainPattern = /<domain[^>]*>([^<]+)<\/domain>/g;

  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = blockPattern.exec(xml)) !== null) {
    const inner = blockMatch[1];
    let domainMatch: RegExpExecArray | null;
    while ((domainMatch = domainPattern.exec(inner)) !== null) {
      result.add(domainMatch[1].trim());
    }
  }
  return result;
}

const PROBE_ANDROID_DIR = path.resolve(__dirname, '../../.probe-android');
const PROBE_MANIFEST_XML = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET" />
  <application android:name=".MainApplication" android:label="probe">
  </application>
</manifest>
`;

/** 真实走一遍 Expo prebuild 的 manifest mod 链（真读真写 AndroidManifest.xml），读取插件写进 <application> 的属性。 */
async function applyPluginToManifest(
  cfg: ExpoConfig,
  props: { isTrialIpHttp: boolean }
): Promise<Record<string, string>> {
  fs.rmSync(PROBE_ANDROID_DIR, { recursive: true, force: true });
  const appDir = path.join(PROBE_ANDROID_DIR, 'app');
  fs.mkdirSync(appDir, { recursive: true });
  const manifestPath = path.join(appDir, 'src', 'main', 'AndroidManifest.xml');
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, PROBE_MANIFEST_XML, 'utf8');

  const projectRoot = path.resolve(__dirname, '../..');
  const withMods = campusNetworkSecurityPlugin(
    { ...cfg, _internal: { projectRoot } as ExpoConfig['_internal'] },
    props
  );
  const manifestMod = (withMods as unknown as {
    mods: { android: { manifest: CallableFunction } };
  }).mods.android.manifest;
  // 像真实 prebuild 一样：先读盘上的 manifest 作为 modResults，交给 mod 链，再把结果写回
  const { readAndroidManifestAsync, writeAndroidManifestAsync } = AndroidConfig.Manifest;
  const initial = await readAndroidManifestAsync(manifestPath);
  const final = await manifestMod(
    {
      ...({ name: 'probe', slug: 'probe' } as ExpoConfig),
      _internal: { projectRoot },
      modRequest: { platformProjectRoot: PROBE_ANDROID_DIR, platform: 'android', projectRoot },
      modResults: initial,
    } as never,
    {}
  );
  await writeAndroidManifestAsync(manifestPath, final.modResults ?? final);
  // withDangerousMod 注册的是 dangerous mod，和 manifest mod 是两条独立链，也要跑一遍
  const dangerousMod = (withMods as unknown as {
    mods: { android: { dangerous: CallableFunction } };
  }).mods.android.dangerous;
  await dangerousMod(
    {
      ...({ name: 'probe', slug: 'probe' } as ExpoConfig),
      _internal: { projectRoot },
      modRequest: { platformProjectRoot: PROBE_ANDROID_DIR, platform: 'android', projectRoot },
    } as never,
    {}
  );

  const written = fs.readFileSync(manifestPath, 'utf8') as string;
  const appTag = /<application\b([^>]*)>/.exec(written)?.[1] ?? '';
  const attrs: Record<string, string> = {};
  for (const m of appTag.matchAll(/(android:[\w-]+)="([^"]*)"/g)) {
    attrs[m[1]] = m[2];
  }
  const xmlFile = path.join(appDir, 'src', 'main', 'res', 'xml', 'network_security_config.xml');
  expect(fs.existsSync(xmlFile)).toBe(true);
  const diskXml = fs.readFileSync(xmlFile, 'utf8');
  expect(diskXml).toBe(buildNetworkSecurityXml(props.isTrialIpHttp));
  return attrs;
}

afterEach(() => {
  // 清掉插件探测时写出的临时 Android 目录
  fs.rmSync(PROBE_ANDROID_DIR, { recursive: true, force: true });
  if (originalTrialEnv === undefined) {
    delete process.env.CAMPUS_TRIAL_IP_HTTP;
  } else {
    process.env.CAMPUS_TRIAL_IP_HTTP = originalTrialEnv;
  }

  if (originalPublicTrialEnv === undefined) {
    delete process.env.EXPO_PUBLIC_TRIAL_IP_HTTP;
  } else {
    process.env.EXPO_PUBLIC_TRIAL_IP_HTTP = originalPublicTrialEnv;
  }

  if (originalXhr === undefined) {
    delete (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;
  } else {
    (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = originalXhr;
  }

  resetServerBaseUrlStoreForTests();
});

describe('network security policy & serverUrlPolicy', () => {
  it('试用模式明文例外严格等于 43.136.53.73', async () => {
    process.env.CAMPUS_TRIAL_IP_HTTP = '1';
    const cfg = appConfig({ config: {} as ExpoConfig });

    const ats = cfg.ios?.infoPlist?.NSAppTransportSecurity as {
      NSAllowsArbitraryLoads?: boolean;
      NSExceptionDomains?: Record<string, { NSExceptionAllowsInsecureHTTPLoads?: boolean; NSIncludesSubdomains?: boolean }>;
    };
    expect(ats.NSAllowsArbitraryLoads).toBe(false);
    expect(new Set(Object.keys(ats.NSExceptionDomains ?? {}))).toEqual(new Set(['43.136.53.73']));

    // Android 明文开关由 config plugin 写进 AndroidManifest：真实调用插件验证其输出
    expect(cfg.android?.package).toBe('cn.swupl.campusagent');
    expect(cfg.ios?.bundleIdentifier).toBe('cn.swupl.campusagent');
    const pluginEntry = cfg.plugins?.find(
      (p) => Array.isArray(p) && p[0] === './plugins/withCampusNetworkSecurity'
    );
    expect(pluginEntry).toBeDefined();
    expect(Array.isArray(pluginEntry) && pluginEntry[1]).toEqual({ isTrialIpHttp: true });
    const manifestAttrs = await applyPluginToManifest(cfg, { isTrialIpHttp: true });
    expect(manifestAttrs['android:usesCleartextTraffic']).toBe('false');
    expect(manifestAttrs['android:networkSecurityConfig']).toBe('@xml/network_security_config');

    const xml = buildNetworkSecurityXml(true);
    expect(xml).toContain('<base-config cleartextTrafficPermitted="false"');
    expect(xml).toContain('includeSubdomains="false"');
    expect(extractCleartextDomains(xml)).toEqual(new Set(['43.136.53.73']));

    const diskXmlPath = path.resolve(
      __dirname,
      '../../android/app/src/main/res/xml/network_security_config.xml'
    );
    if (fs.existsSync(diskXmlPath)) {
      const diskXml = fs.readFileSync(diskXmlPath, 'utf8');
      expect(diskXml).toContain('<base-config cleartextTrafficPermitted="false"');
      expect(extractCleartextDomains(diskXml)).toEqual(new Set(['43.136.53.73']));
    }
  });

  it('正式模式明文例外为 0 个', async () => {
    process.env.CAMPUS_TRIAL_IP_HTTP = '0';
    const cfgZero = appConfig({ config: {} as ExpoConfig });
    const atsZero = cfgZero.ios?.infoPlist?.NSAppTransportSecurity as {
      NSAllowsArbitraryLoads?: boolean;
      NSExceptionDomains?: Record<string, unknown>;
    };
    expect(atsZero.NSAllowsArbitraryLoads).toBe(false);
    expect(new Set(Object.keys(atsZero.NSExceptionDomains ?? {})).size).toBe(0);

    delete process.env.CAMPUS_TRIAL_IP_HTTP;
    const cfgUnset = appConfig({ config: {} as ExpoConfig });
    const atsUnset = cfgUnset.ios?.infoPlist?.NSAppTransportSecurity as {
      NSAllowsArbitraryLoads?: boolean;
      NSExceptionDomains?: Record<string, unknown>;
    };
    expect(atsUnset.NSAllowsArbitraryLoads).toBe(false);
    expect(new Set(Object.keys(atsUnset.NSExceptionDomains ?? {})).size).toBe(0);

    const xml = buildNetworkSecurityXml(false);
    expect(xml).toContain('<base-config cleartextTrafficPermitted="false"');
    expect(xml).not.toContain('<domain-config');

    // 真实跑插件：正式模式写出的 manifest 仍是 cleartext=false，且 XML 里零 domain-config
    const manifestAttrs = await applyPluginToManifest(cfgUnset, { isTrialIpHttp: false });
    expect(manifestAttrs['android:usesCleartextTraffic']).toBe('false');
    expect(manifestAttrs['android:networkSecurityConfig']).toBe('@xml/network_security_config');
  });

  it('serverUrlPolicy 拒绝非白名单明文地址', async () => {
    const rejectedCases: Array<{
      url: string;
      allowTrialIpHttp: boolean;
      code: string;
    }> = [
      { url: 'http://127.0.0.1:8011', allowTrialIpHttp: true, code: 'local_host_forbidden' },
      { url: 'http://127.0.0.1:8011', allowTrialIpHttp: false, code: 'local_host_forbidden' },
      { url: 'http://localhost:8011', allowTrialIpHttp: true, code: 'local_host_forbidden' },
      { url: 'http://192.168.1.100', allowTrialIpHttp: true, code: 'local_host_forbidden' },
      { url: 'http://10.0.2.2', allowTrialIpHttp: true, code: 'local_host_forbidden' },
      { url: 'http://43.136.53.73', allowTrialIpHttp: false, code: 'http_not_allowed' },
      { url: 'http://43.136.53.73:8080', allowTrialIpHttp: true, code: 'http_not_allowed' },
      { url: 'http://8.8.8.8', allowTrialIpHttp: true, code: 'http_not_allowed' },
      { url: 'https://43.136.53.73', allowTrialIpHttp: true, code: 'https_requires_domain' },
      { url: 'https://43.136.53.73', allowTrialIpHttp: false, code: 'https_requires_domain' },
      { url: 'javascript:alert(1)', allowTrialIpHttp: true, code: 'protocol_not_allowed' },
      { url: 'https://api.example.cn/api/v1', allowTrialIpHttp: false, code: 'url_syntax_invalid' },
      {
        url: 'https://user:pass@api.example.cn',
        allowTrialIpHttp: false,
        code: 'url_syntax_invalid',
      },
    ];

    for (const item of rejectedCases) {
      const res = validateServerBaseUrl(item.url, { allowTrialIpHttp: item.allowTrialIpHttp });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe(item.code);
      }
    }

    expect(validateServerBaseUrl('http://43.136.53.73', { allowTrialIpHttp: true })).toEqual({
      ok: true,
      normalized: 'http://43.136.53.73',
    });
    expect(validateServerBaseUrl('http://43.136.53.73/', { allowTrialIpHttp: true })).toEqual({
      ok: true,
      normalized: 'http://43.136.53.73',
    });
    expect(validateServerBaseUrl('https://api.example.cn', { allowTrialIpHttp: false })).toEqual({
      ok: true,
      normalized: 'https://api.example.cn',
    });
    expect(
      validateServerBaseUrl('https://API.Example.CN:443/', { allowTrialIpHttp: false })
    ).toEqual({
      ok: true,
      normalized: 'https://api.example.cn',
    });

    // 探活返回非校园助理服务时，绝不落盘、保留旧值
    let stored = 'http://43.136.53.73';
    const setSpy = vi.fn((_key: 'server_base_url', value: string) => {
      stored = value;
    });
    setServerBaseUrlStore({
      get: () => stored,
      set: setSpy,
    });

    class MockBadServiceXhr {
      readyState = 0;
      status = 0;
      responseText = '';
      timeout = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      ontimeout: (() => void) | null = null;
      onreadystatechange: (() => void) | null = null;
      openedMethod = '';
      openedUrl = '';
      headers: Record<string, string> = {};

      open(method: string, url: string) {
        this.openedMethod = method;
        this.openedUrl = url;
      }

      setRequestHeader(name: string, value: string) {
        this.headers[name] = value;
      }

      send() {
        this.readyState = 4;
        this.status = 200;
        this.responseText = JSON.stringify({ ok: true, service: 'not-campus-agent' });
        this.onload?.();
      }
    }

    (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = MockBadServiceXhr;
    const badRes = await testAndSaveServerBaseUrl('https://api.example.cn');
    expect(badRes.ok).toBe(false);
    expect(setSpy).not.toHaveBeenCalled();
    expect(getServerBaseUrlStore().get('server_base_url')).toBe('http://43.136.53.73');

    // 探活返回 campus-agent-cloud 且 ok: true 时落盘写入归一化域名
    class MockGoodServiceXhr extends MockBadServiceXhr {
      override send() {
        this.readyState = 4;
        this.status = 200;
        this.responseText = JSON.stringify({ ok: true, service: 'campus-agent-cloud' });
        this.onload?.();
      }
    }

    (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = MockGoodServiceXhr;
    const goodRes = await testAndSaveServerBaseUrl('https://api.example.cn');
    expect(goodRes.ok).toBe(true);
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(setSpy).toHaveBeenCalledWith('server_base_url', 'https://api.example.cn');
    expect(getServerBaseUrlStore().get('server_base_url')).toBe('https://api.example.cn');
  });
});

describe('正式域名 HTTPS 切换与明文例外清零（AC-23 / T-019）', () => {
  it('正式构建 iOS ATS 与 Android network_security_config 明文例外数为 0', async () => {
    process.env.CAMPUS_TRIAL_IP_HTTP = '0';
    const cfg = appConfig({ config: {} as ExpoConfig });
    const ats = cfg.ios?.infoPlist?.NSAppTransportSecurity as {
      NSAllowsArbitraryLoads?: boolean;
      NSExceptionDomains?: Record<string, unknown>;
    };
    expect(ats.NSAllowsArbitraryLoads).toBe(false);
    expect(Object.keys(ats.NSExceptionDomains ?? {}).length).toBe(0);

    const xml = buildNetworkSecurityXml(false);
    expect(xml).toContain('<base-config cleartextTrafficPermitted="false"');
    const domainConfigCount = (xml.match(/<domain-config/g) ?? []).length;
    expect(domainConfigCount).toBe(0);

    delete process.env.CAMPUS_TRIAL_IP_HTTP;
    const cfgUnset = appConfig({ config: {} as ExpoConfig });
    const atsUnset = cfgUnset.ios?.infoPlist?.NSAppTransportSecurity as { NSExceptionDomains?: Record<string, unknown> };
    expect(Object.keys(atsUnset.NSExceptionDomains ?? {}).length).toBe(0);
    expect((buildNetworkSecurityXml(false).match(/<domain-config/g) ?? []).length).toBe(0);
  });

  it('https 非域名地址被拒绝保存', () => {
    // https 只接受正式域名，IP 字面量一律拒绝
    for (const ipUrl of ['https://43.136.53.73', 'https://1.2.3.4', 'https://8.8.8.8:443']) {
      const res = validateServerBaseUrl(ipUrl, { allowTrialIpHttp: false });
      expect(res.ok, `${ipUrl} 应被拒绝`).toBe(false);
      if (!res.ok) expect(res.code).toBe('https_requires_domain');
    }
    // 正式域名 https 放行
    const okRes = validateServerBaseUrl('https://api.swupl.edu.cn', { allowTrialIpHttp: false });
    expect(okRes.ok).toBe(true);
  });
});
