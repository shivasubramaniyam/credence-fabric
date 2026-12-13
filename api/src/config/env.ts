import path from 'node:path';
import type { OrgMSP } from '../types/invoice';

export interface OrgConnectionConfig {
  mspId: OrgMSP;
  label: string;
  peerEndpoint: string;
  peerHostAlias: string;
  tlsCertPath: string;
  certDirectoryPath: string;
  keyDirectoryPath: string;
}

export type FabricMode = 'gateway' | 'mock';

const defaultTestNetworkPath = path.resolve(
  process.cwd(),
  process.env.FABRIC_TEST_NETWORK_PATH ?? '../../fabric-samples/test-network',
);

function buildOrgConfig(
  mspId: OrgMSP,
  label: string,
  domain: string,
  peerEndpoint: string,
  envPrefix: string,
): OrgConnectionConfig {
  const orgRoot = path.join(defaultTestNetworkPath, 'organizations/peerOrganizations', domain);
  return {
    mspId,
    label,
    peerEndpoint: process.env[`${envPrefix}_PEER_ENDPOINT`] ?? peerEndpoint,
    peerHostAlias: process.env[`${envPrefix}_PEER_HOST_ALIAS`] ?? `peer0.${domain}`,
    tlsCertPath:
      process.env[`${envPrefix}_TLS_CERT_PATH`] ??
      path.join(orgRoot, `peers/peer0.${domain}/tls/ca.crt`),
    certDirectoryPath:
      process.env[`${envPrefix}_CERT_DIR`] ??
      path.join(orgRoot, `users/User1@${domain}/msp/signcerts`),
    keyDirectoryPath:
      process.env[`${envPrefix}_KEY_DIR`] ??
      path.join(orgRoot, `users/User1@${domain}/msp/keystore`),
  };
}

const rawMode = (process.env.FABRIC_MODE ?? 'gateway').toLowerCase();
export const fabricMode: FabricMode = rawMode === 'mock' ? 'mock' : 'gateway';

export const env = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  logLevel: (process.env.LOG_LEVEL ?? 'info') as 'debug' | 'info' | 'warn' | 'error',
  fabricMode,
  channelName: process.env.FABRIC_CHANNEL ?? 'mychannel',
  chaincodeName: process.env.FABRIC_CHAINCODE ?? 'factoring',
  orgs: {
    Org1MSP: buildOrgConfig('Org1MSP', 'Supplier (Org1)', 'org1.example.com', 'localhost:7051', 'ORG1'),
    Org2MSP: buildOrgConfig('Org2MSP', 'Bank A (Org2)', 'org2.example.com', 'localhost:9051', 'ORG2'),
    Org3MSP: buildOrgConfig('Org3MSP', 'Bank B (Org3)', 'org3.example.com', 'localhost:11051', 'ORG3'),
  } satisfies Record<OrgMSP, OrgConnectionConfig>,
};
