import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { SUI_CHAIN_ID } from '../config';
import { buildSignInMessage, SIGN_IN_SESSION_DAYS, SIGN_IN_TERMS_VERSION } from '../../shared/signInMessage.js';
import { useWallet } from './wallet';
import {
  clearSignInProof,
  currentSignInContext,
  isSignInProofValid,
  readSignInProof,
  SIGN_IN_PROOF_VERSION,
  SIGN_IN_QA_KEY,
  storeSignInProof,
  type SignInProof,
} from './signInSession';

type SignInState = {
  signedIn: boolean;
  signing: boolean;
  error: string;
  proof: SignInProof | null;
  signIn: () => Promise<void>;
  signOut: () => void;
  clearError: () => void;
};

const SignInContext = createContext<SignInState | null>(null);

function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function friendlyError(reason: unknown): string {
  const raw = reason instanceof Error ? reason.message : String(reason);
  if (/reject|cancel|denied/i.test(raw)) return 'Signature request was cancelled. You can try again.';
  if (/unavailable|failed to fetch|network/i.test(raw)) return 'The sign-in service is unavailable right now. Try again.';
  return raw.length > 220 ? `${raw.slice(0, 220)}…` : raw;
}

export function SignInProvider({ children }: { children: ReactNode }) {
  const { account, signPersonalMessage, isTestWallet } = useWallet();
  const [proof, setProof] = useState<SignInProof | null>(null);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState('');
  const [autoAttempted, setAutoAttempted] = useState<string | null>(null);
  const address = account?.address?.toLowerCase() ?? '';

  useEffect(() => {
    setError('');
    setSigning(false);
    if (!address) {
      setProof(null);
      setAutoAttempted(null);
      return;
    }
    const stored = readSignInProof(address);
    setProof(stored && isSignInProofValid(stored, address, currentSignInContext(SUI_CHAIN_ID)) ? stored : null);
  }, [address]);

  const signIn = useCallback(async () => {
    if (!account) return;
    setError('');
    setSigning(true);
    try {
      const issued = new Date();
      const expires = new Date(issued.getTime() + SIGN_IN_SESSION_DAYS * 24 * 60 * 60 * 1000);
      const fields = {
        address: account.address.toLowerCase(),
        domain: window.location.host,
        origin: window.location.origin,
        chain: SUI_CHAIN_ID,
        nonce: randomNonce(),
        issuedAt: issued.toISOString(),
        expiresAt: expires.toISOString(),
        termsVersion: SIGN_IN_TERMS_VERSION,
      };
      const message = buildSignInMessage(fields);
      const { signature } = await signPersonalMessage(new TextEncoder().encode(message));
      const response = await fetch('/api/sign-in', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...fields, signature }),
      });
      const payload: any = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || 'Sign-in could not be verified. Try again.');
      }
      const next: SignInProof = {
        version: SIGN_IN_PROOF_VERSION,
        ...fields,
        message,
        signature,
        acceptedAt: new Date().toISOString(),
        verifiedAt: String(payload.verifiedAt || new Date().toISOString()),
      };
      storeSignInProof(next);
      setProof(next);
    } catch (reason) {
      setError(friendlyError(reason));
    } finally {
      setSigning(false);
    }
  }, [account, signPersonalMessage]);

  // Automated browsers have no approval dialog. Let a test wallet complete the
  // same API verification silently so previews and regression checks stay
  // useful. Manual test-wallet users still see the gate.
  useEffect(() => {
    if (!address || !isTestWallet || !navigator.webdriver || proof || signing || autoAttempted === address) return;
    try {
      if (window.localStorage.getItem(SIGN_IN_QA_KEY) === '1') return;
    } catch {}
    const stored = readSignInProof(address);
    if (stored && isSignInProofValid(stored, address, currentSignInContext(SUI_CHAIN_ID))) return;
    setAutoAttempted(address);
    void signIn();
  }, [address, isTestWallet, proof, signing, autoAttempted, signIn]);

  const signOut = useCallback(() => {
    if (address) clearSignInProof(address);
    setProof(null);
    setError('');
  }, [address]);

  const clearError = useCallback(() => setError(''), []);
  const value = useMemo<SignInState>(() => ({
    signedIn: Boolean(proof && proof.address.toLowerCase() === address),
    signing,
    error,
    proof,
    signIn,
    signOut,
    clearError,
  }), [proof, signing, error, signIn, signOut, clearError, address]);

  return <SignInContext.Provider value={value}>{children}</SignInContext.Provider>;
}

export function useSignIn(): SignInState {
  const context = useContext(SignInContext);
  if (!context) throw new Error('useSignIn must be used inside SignInProvider.');
  return context;
}
