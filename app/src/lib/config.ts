import deployment from '../../../deployments/testnet.json';

export type Fund = {
  code: string;
  contract: string;
  mirrors: string;
  mainnetFeed: string;
  issuer: string;
  redemptionDays: number;
};

export const dep = deployment as typeof deployment & { funds: Fund[]; window: string };
export const EXPLORER = 'https://stellar.expert/explorer/testnet';
export const MAINNET_RPC = 'https://mainnet.sorobanrpc.com';
export const REDSTONE_SEP40 = 'CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF';
export const ORACLE_DECIMALS = 8;
export const DECIMALS = 7;
export const FEE_BPS = 5;
