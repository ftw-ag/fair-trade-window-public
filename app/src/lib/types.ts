export type TradeItem = {
  objectId: string;
  type: string;
  name: string;
  image?: string;
  brand?: string;
  serial?: number;
  mintedMs?: number;
  slabScore?: number;
  coin?: {
    amount: string;
    decimals: number;
    fromBalance?: boolean;
    /** Optional Cetus-funded leg. These terms travel with the room item. */
    fund?: CetusFundTerms;
  };
  bundle?: number;
  unverified?: boolean;
};

export type CetusFundTerms = {
  venue: 'cetus';
  market: string;
  poolId: string;
  inputType: string;
  /** Maximum SUI atoms the depositor will spend on the swap. */
  maxIn: string;
  /** Price limit in basis points from the pool price at deposit time. */
  slippageBps: number;
};

export type OwnedItem = TradeItem & {
  image?: string;
};

export type Side = 'maker' | 'taker';
export type RfqTerms = {
  side: 'buy' | 'sell';
  assetId: string;
  quantity: string;
  priceUsdc: string;
  settlementDate: number;
  issuer?: string;
  note?: string;
  escrowId?: string;
  approvalId?: string;
  escrowTxDigest?: string;
  fundTxDigest?: string;
  approvalTxDigest?: string;
  settleTxDigest?: string;
  cancelTxDigest?: string;
};

export type Stage =
  | 'lobby'
  | 'confirm'
  | 'agreed'
  | 'session'
  | 'takerReady'
  | 'done'
  | 'cancelled';

export type Room = {
  id: string;
  maker: string;
  taker: string | null;
  access?: 'open' | 'allowlist';
  allowlistCount?: number;
  name?: string;
  description?: string;
  tags?: string[];
  assets?: string[];
  rfq?: RfqTerms | null;
  hostName?: string | null;
  listed?: boolean;
  items: { maker: TradeItem[]; taker: TradeItem[] };
  accepted: { maker: boolean; taker: boolean };
  acceptVersion: { maker: number; taker: number };
  confirmVersion: { maker: number; taker: number };
  seen: { maker: number; taker: number };
  stage: Stage;
  settlement?: 'v2' | 'canonical' | 'legacy';
  sessionId: string | null;
  deadlineMs?: number | null;
  settleDigest?: string | null;
  version: number;
  createdAt: number;
  updatedAt: number;
};

export type RoomStatus = 'idle' | 'connecting' | 'authing' | 'ready' | 'error';
