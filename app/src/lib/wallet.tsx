import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import {
  DAppKitProvider,
  useCurrentAccount,
  useCurrentWallet,
  useDAppKit,
  useWalletConnection,
  useWallets,
} from '@mysten/dapp-kit-react';
import { dAppKit } from './dappKit';
import { IS_MAINNET, SUI_CHAIN_ID, SUI_NETWORK } from '../config';
import { roomHttpOrigin } from './roomHttp';
import { trackEvent } from './analytics';
import { clearAllSignInProofs } from './signInSession';

const TEST_KEY = 'ftw-ag:test-wallet:v1';
const TEST_PROFILES_KEY = 'ftw-ag:test-wallets:v1';
const TEST_NAME = 'FTW.AG Test Wallet';
let memorySecret: string | null = null;

function readTestProfiles(create = true): string[] {
  try {
    const raw = window.localStorage.getItem(TEST_PROFILES_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((secret) => typeof secret === 'string');
      if (valid.length) {
        if (!create || valid.length >= 10) return valid.slice(0, 10);
        const expanded = [...valid, ...Array.from({ length: 10 - valid.length }, () => Ed25519Keypair.generate().getSecretKey())];
        try { window.localStorage.setItem(TEST_PROFILES_KEY, JSON.stringify(expanded)); } catch {}
        return expanded;
      }
    }
  } catch {}
  if (!create) return [];
  const secrets = Array.from({ length: 10 }, () => Ed25519Keypair.generate().getSecretKey());
  try { window.localStorage.setItem(TEST_PROFILES_KEY, JSON.stringify(secrets)); } catch {}
  return secrets;
}

function readTestSecret(): string | null {
  if (IS_MAINNET) return null;
  if (memorySecret) return memorySecret;
  try {
    const v = window.localStorage.getItem(TEST_KEY);
    if (v) return v;
  } catch {}
  try {
    const v = window.sessionStorage.getItem(TEST_KEY);
    if (v) return v;
  } catch {}
  return null;
}

function writeTestSecret(secret: string) {
  memorySecret = secret;
  try { window.localStorage.setItem(TEST_KEY, secret); } catch {}
  try { window.sessionStorage.setItem(TEST_KEY, secret); } catch {}
}

function clearAuthTokens() {
  try {
    const roomHttp = roomHttpOrigin();
    const revoke = (token: string) => { if (token) void fetch(`${roomHttp}/api/session/revoke`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => {}); };
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith('ftw-ag:room-session:') || key.startsWith('ftw-ag:chat-token:')) {
        revoke(window.localStorage.getItem(key) || '');
        window.localStorage.removeItem(key);
      }
    }
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith('ftw-ag:room-session:') || key.startsWith('ftw-ag:chat-token:')) {
        const value = window.sessionStorage.getItem(key) || '';
        let token = value;
        if (key.startsWith('ftw-ag:chat-token:')) { try { token = JSON.parse(value)?.token || ''; } catch {} }
        revoke(token);
        window.sessionStorage.removeItem(key);
      }
    }
  } catch {}
}

function clearTestSecret() {
  memorySecret = null;
  try { window.localStorage.removeItem(TEST_PROFILES_KEY); } catch {}
  try { window.localStorage.removeItem(TEST_KEY); } catch {}
  try { window.sessionStorage.removeItem(TEST_KEY); } catch {}
}

function loadTestKeypair(index = 0): Ed25519Keypair {
  const profiles = readTestProfiles(true);
  const stored = readTestSecret();
  const secret = profiles[index] ?? stored ?? profiles[0];
  if (secret) {
    try {
      const keypair = Ed25519Keypair.fromSecretKey(secret);
      writeTestSecret(keypair.getSecretKey());
      return keypair;
    } catch {}
  }
  const keypair = Ed25519Keypair.generate();
  writeTestSecret(keypair.getSecretKey());
  return keypair;
}

type WalletState = {
  wallets: any[];
  wallet: any | null;
  account: any | null;
  connecting: boolean;
  error: string;
  isTestWallet: boolean;
  connect: (wallet: any) => Promise<void>;
  connectTestWallet: (index?: number) => void;
  testWallets: { address: string; index: number }[];
  rescan: () => void;
  disconnect: () => Promise<void>;
  signAndExecute: (tx: Transaction) => Promise<{ digest: string }>;
  signPersonalMessage: (message: Uint8Array) => Promise<{ signature: string }>;
  signTransaction: (tx: Transaction) => Promise<{ signature: string; bytes: string }>;
};

const WalletContext = createContext<WalletState | null>(null);

function WalletBridge({ children }: { children: ReactNode }) {
  const wallets = useWallets() as any[];
  const connection = useWalletConnection();
  const currentAccount = useCurrentAccount();
  const currentWallet = useCurrentWallet();
  const kit = useDAppKit();
  const [testKeypair, setTestKeypair] = useState<Ed25519Keypair | null>(() => (readTestSecret() ? loadTestKeypair() : null));

  // Test-wallet sessions survive a hard reload (including Discover room links).
  useEffect(() => {
    if (testKeypair || currentAccount || !readTestSecret()) return;
    setTestKeypair(loadTestKeypair());
  }, [currentAccount, testKeypair]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!currentAccount || !testKeypair) return;
    clearTestSecret();
    setTestKeypair(null);
  }, [currentAccount, testKeypair]);

  const connect = useCallback(async (nextWallet: any) => {
    setError('');
    try {
      await kit.connectWallet({ wallet: nextWallet });
      clearTestSecret();
      clearAuthTokens();
      setTestKeypair(null);
      trackEvent('wallet_connected');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [kit]);

  const connectTestWallet = useCallback((index = 0) => {
    if (IS_MAINNET) return;
    const keypair = loadTestKeypair(index);
    setTestKeypair(keypair);
    setError('');
    trackEvent('wallet_connected');
  }, []);

  const disconnect = useCallback(async () => {
    clearAuthTokens();
    clearAllSignInProofs();
    if (testKeypair) {
      clearTestSecret();
      setTestKeypair(null);
      return;
    }
    await kit.disconnectWallet().catch(() => {});
    setError('');
  }, [kit, testKeypair]);

  const account = testKeypair
    ? {
        address: testKeypair.toSuiAddress(),
        publicKey: testKeypair.getPublicKey().toRawBytes(),
        chains: [SUI_CHAIN_ID],
        features: ['sui:signPersonalMessage', 'sui:signAndExecuteTransaction'],
      }
    : currentAccount;

  const wallet = testKeypair
    ? {
        name: TEST_NAME,
        version: '1.0.0',
        icon: '',
        chains: [SUI_CHAIN_ID],
        accounts: account ? [account] : [],
        features: {},
      }
    : currentWallet;

  const signAndExecute = useCallback(async (tx: Transaction) => {
    if (testKeypair) {
      tx.setSenderIfNotSet(testKeypair.toSuiAddress());
      const bytes = await tx.build({ client: dAppKit.getClient(SUI_NETWORK) as any });
      const { signature } = await testKeypair.signTransaction(bytes);
      const res: any = await dAppKit
        .getClient(SUI_NETWORK)
        .executeTransaction({
          transaction: bytes,
          signatures: [signature],
          include: { effects: true, events: true, objectTypes: true },
        });
      if (res?.$kind !== 'Transaction') {
        throw new Error(JSON.stringify(res?.FailedTransaction?.status ?? res));
      }
      const status = res.Transaction?.effects?.status;
      if (status && status.success === false) throw new Error(status.error ?? 'Transaction failed.');
      return { digest: res.Transaction.digest as string };
    }
    const res: any = await kit.signAndExecuteTransaction({ transaction: tx });
    if (res?.FailedTransaction) {
      throw new Error(JSON.stringify(res.FailedTransaction.status ?? res));
    }
    const digest = res?.Transaction?.digest;
    if (!digest) throw new Error('The wallet returned no digest.');
    return { digest };
  }, [kit, testKeypair]);

  const signTransaction = useCallback(async (tx: Transaction) => {
    if (testKeypair) {
      tx.setSenderIfNotSet(testKeypair.toSuiAddress());
      const bytes = await tx.build({ client: dAppKit.getClient(SUI_NETWORK) as any });
      const { signature } = await testKeypair.signTransaction(bytes);
      return { signature, bytes: btoa(String.fromCharCode(...bytes)) };
    }
    const res: any = await kit.signTransaction({ transaction: tx });
    if (!res?.signature) throw new Error('The wallet returned no transaction signature.');
    return { signature: res.signature as string, bytes: res.bytes as string };
  }, [kit, testKeypair]);

  const signPersonalMessage = useCallback(async (message: Uint8Array) => {
    if (testKeypair) {
      const { signature } = await testKeypair.signPersonalMessage(message);
      return { signature };
    }
    const res: any = await kit.signPersonalMessage({ message });
    if (!res?.signature) throw new Error('The wallet returned no signature.');
    return { signature: res.signature as string };
  }, [kit, testKeypair]);

  const testWallets = useMemo(() => readTestProfiles(false).map((secret, index) => ({ index, address: Ed25519Keypair.fromSecretKey(secret).toSuiAddress() })), []);

  const value = useMemo<WalletState>(() => ({
    wallets,
    testWallets,
    wallet,
    account,
    connecting: connection.isConnecting,
    error: error || (connection.status === 'disconnected' ? '' : ''),
    isTestWallet: Boolean(testKeypair),
    connect,
    connectTestWallet,
    rescan: () => {},
    disconnect,
    signAndExecute,
    signPersonalMessage,
    signTransaction,
  }), [wallets, testWallets, wallet, account, connection.isConnecting, connection.status, error, testKeypair, connect, connectTestWallet, disconnect, signAndExecute, signPersonalMessage, signTransaction]);

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  return (
    <DAppKitProvider dAppKit={dAppKit}>
      <WalletBridge>{children}</WalletBridge>
    </DAppKitProvider>
  );
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet must be used inside WalletProvider.');
  return ctx;
}
