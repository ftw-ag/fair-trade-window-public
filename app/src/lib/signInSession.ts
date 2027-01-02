import { buildSignInMessage, SIGN_IN_TERMS_VERSION } from '../../shared/signInMessage.js';

export const SIGN_IN_PROOF_VERSION = 1;
export const SIGN_IN_QA_KEY = 'ftw-ag:signin-qa';
const SIGN_IN_STORAGE_PREFIX = 'ftw-ag:signin:v1:';

export type SignInMessageFields = {
  address: string;
  domain: string;
  origin: string;
  chain: string;
  nonce: string;
  issuedAt: string;
  expiresAt: string;
  termsVersion: string;
};

export type SignInProof = SignInMessageFields & {
  version: 1;
  message: string;
  signature: string;
  acceptedAt: string;
  verifiedAt: string;
};

type ProofContext = {
  domain?: string;
  origin?: string;
  chain?: string;
};

export function signInStorageKey(address: string): string {
  return `${SIGN_IN_STORAGE_PREFIX}${address.toLowerCase()}`;
}

export function isSignInProofValid(proof: unknown, address: string, context: ProofContext = {}): proof is SignInProof {
  if (!proof || typeof proof !== 'object') return false;
  const value = proof as Partial<SignInProof>;
  if (value.version !== SIGN_IN_PROOF_VERSION) return false;
  if (typeof value.address !== 'string' || value.address.toLowerCase() !== address.toLowerCase()) return false;
  if (value.termsVersion !== SIGN_IN_TERMS_VERSION) return false;
  if (typeof value.message !== 'string' || !value.message || typeof value.signature !== 'string' || !value.signature) return false;
  if (typeof value.expiresAt !== 'string') return false;
  const expires = Date.parse(value.expiresAt);
  if (!Number.isFinite(expires) || expires <= Date.now()) return false;
  if (context.domain && value.domain !== context.domain) return false;
  if (context.origin && value.origin !== context.origin) return false;
  if (context.chain && value.chain !== context.chain) return false;
  if (
    typeof value.domain !== 'string'
    || typeof value.origin !== 'string'
    || typeof value.chain !== 'string'
    || typeof value.nonce !== 'string'
    || typeof value.issuedAt !== 'string'
  ) return false;
  return value.message === buildSignInMessage({
    address: value.address,
    domain: value.domain,
    origin: value.origin,
    chain: value.chain,
    nonce: value.nonce,
    issuedAt: value.issuedAt,
    expiresAt: value.expiresAt,
    termsVersion: value.termsVersion,
  });
}

export function readSignInProof(address: string): SignInProof | null {
  try {
    const raw = window.localStorage.getItem(signInStorageKey(address));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isSignInProofValid(parsed, address) ? parsed : null;
  } catch {
    return null;
  }
}

export function storeSignInProof(proof: SignInProof) {
  window.localStorage.setItem(signInStorageKey(proof.address), JSON.stringify(proof));
}

export function clearSignInProof(address: string) {
  try {
    window.localStorage.removeItem(signInStorageKey(address));
  } catch {}
}

export function clearAllSignInProofs() {
  try {
    for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith(SIGN_IN_STORAGE_PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {}
}

export function currentSignInContext(chain: string): ProofContext {
  return { domain: window.location.host, origin: window.location.origin, chain };
}
