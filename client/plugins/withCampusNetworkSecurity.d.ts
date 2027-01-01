import type { ConfigPlugin } from 'expo/config-plugins';

export interface CampusNetworkSecurityProps {
  isTrialIpHttp?: boolean;
}

export declare function buildNetworkSecurityXml(isTrial: boolean): string;

declare const withCampusNetworkSecurity: ConfigPlugin<
  CampusNetworkSecurityProps | undefined
>;
export default withCampusNetworkSecurity;
