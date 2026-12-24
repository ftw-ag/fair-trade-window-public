import { useEffect, useState } from 'react';
import { USDC_COIN_TYPE } from '../config';
import { normalizeMoveType } from './sui';

export type TokenVerification = {
  verified: boolean;
  label: 'FTW recognized' | 'Unrecognized token';
  canonicalType?: string;
};

const CANONICAL: Record<string, string> = {
  '0x2::sui::sui': 'SUI',
  [normalizeMoveType(USDC_COIN_TYPE).toLowerCase()]: 'USDC',
  '0xdeeb7a4662eec9f2f3def03fb937a663dddaa2e215b8078a284d026b7946c270::deep::deep': 'DEEP',
  '0x356a26eb9e012a68958082340d4c4116e7f55615cf27affcff209cf0ae544f59::wal::wal': 'WAL',
  '0x41d587e5336f1c86cad50d38a7136db99333bb9bda91cea4ba69115defeb1402::sui_usde::sui_usde': 'SUIUSDE',
};

const BUILTIN: Record<string, string> = { ...CANONICAL };
let recognized: Record<string, string> = { ...BUILTIN };
let refreshPromise: Promise<void> | null = null;

/** Only a verifier-approved manifest may replace the compiled fallback. */
export async function refreshTokenRegistry(): Promise<void> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const response = await fetch('/.well-known/token-registry.json', { cache: 'no-store' });
        if (!response.ok) return;
        const body = await response.json();
        if (body?.governanceStatus !== 'signed' || !Array.isArray(body.entries)) return;
        const next: Record<string, string> = {};
        for (const entry of body.entries) {
          if (!entry?.coinType || entry.status === 'removed') continue;
          const key = normalizeMoveType(String(entry.coinType)).toLowerCase();
          if (entry.symbol) next[key] = String(entry.symbol);
        }
        recognized = next;
        window.dispatchEvent(new Event('ftw-token-registry'));
      } catch {}
    })().finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

export function useTokenRecognition(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((value) => value + 1);
    window.addEventListener('ftw-token-registry', bump);
    void refreshTokenRegistry();
    return () => window.removeEventListener('ftw-token-registry', bump);
  }, []);
  return version;
}

export function tokenVerification(type: string): TokenVerification {
  const normalized = normalizeMoveType(type);
  const key = normalized.toLowerCase();
  return recognized[key]
    ? { verified: true, label: 'FTW recognized', canonicalType: normalized }
    : { verified: false, label: 'Unrecognized token' };
}
