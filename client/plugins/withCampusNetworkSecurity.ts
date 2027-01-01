import fs from 'node:fs';
import path from 'node:path';
import { type ConfigPlugin, withAndroidManifest, withDangerousMod } from 'expo/config-plugins';

export interface CampusNetworkSecurityProps {
  isTrialIpHttp?: boolean;
}

export function buildNetworkSecurityXml(isTrial: boolean): string {
  if (isTrial) {
    return [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<network-security-config>',
      '  <base-config cleartextTrafficPermitted="false" />',
      '  <domain-config cleartextTrafficPermitted="true">',
      '    <domain includeSubdomains="false">43.136.53.73</domain>',
      '  </domain-config>',
      '</network-security-config>',
      '',
    ].join('\n');
  }

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<network-security-config>',
    '  <base-config cleartextTrafficPermitted="false" />',
    '</network-security-config>',
    '',
  ].join('\n');
}

const withCampusNetworkSecurity: ConfigPlugin<CampusNetworkSecurityProps | undefined> = (
  config,
  props
) => {
  const isTrial = Boolean(props?.isTrialIpHttp);

  let nextConfig = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const xmlDir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      const xmlFile = path.join(xmlDir, 'network_security_config.xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(xmlFile, buildNetworkSecurityXml(isTrial), 'utf8');
      return cfg;
    },
  ]);

  nextConfig = withAndroidManifest(nextConfig, (cfg) => {
    const applications = cfg.modResults.manifest.application;
    if (applications && applications.length > 0) {
      const mainApp = applications[0];
      if (!mainApp.$) {
        mainApp.$ = {} as typeof mainApp.$;
      }
      const attrs = mainApp.$ as Record<string, string>;
      attrs['android:usesCleartextTraffic'] = 'false';
      attrs['android:networkSecurityConfig'] = '@xml/network_security_config';
    }
    return cfg;
  });

  return nextConfig;
};

export default withCampusNetworkSecurity;
