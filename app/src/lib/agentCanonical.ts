const signatureEnv = ((import.meta as any).env ?? {}) as Record<string, string | undefined>;
const signatureChainId = signatureEnv.VITE_SUI_NETWORK === 'mainnet' ? 'sui:mainnet' : 'sui:testnet';
const signatureDeploymentId = String(
  signatureEnv.VITE_FTW_SIGNATURE_DEPLOYMENT_ID || 'ftw-agent-intents.onrender.com',
).trim();

export function signatureDomain(name: string): string {
  return `${name}:v2:${signatureChainId}:${signatureDeploymentId}`;
}

export function canonicalize(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Canonical JSON does not allow non-finite numbers.');
    return JSON.stringify(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => {
      if (record[key] === undefined) throw new Error(`Undefined field: ${key}`);
      return `${JSON.stringify(key)}:${canonicalize(record[key])}`;
    }).join(',')}}`;
  }
  throw new Error(`Unsupported canonical value: ${typeof value}`);
}

export function rfqQuoteMessage(quote: Record<string, unknown>): string {
  const payload = {
    version: quote.version,
    rfqId: String(quote.rfqId || '').toLowerCase(),
    signer: String(quote.signer || '').toLowerCase(),
    give: quote.give,
    want: quote.want,
    expiresMs: quote.expiresMs,
    nonce: quote.nonce,
    createdAt: quote.createdAt,
  };
  return `${signatureDomain('ftw-agent-rfq-quote')}:${canonicalize(payload)}`;
}


export function intentMessage(intent: Record<string, unknown>): string {
  return `${signatureDomain('ftw-agent-intent')}:${canonicalize(intent)}`;
}


export function manifestMessage(manifest: Record<string, unknown>): string {
  const payload = {
    version: manifest.version,
    name: manifest.name,
    operator: String(manifest.operator || '').toLowerCase(),
    org: manifest.org ? String(manifest.org).toLowerCase() : null,
    assets: manifest.assets,
    maxTrade: String(manifest.maxTrade),
    dailyLimit: String(manifest.dailyLimit),
    expiresMs: manifest.expiresMs,
    approvalMode: manifest.approvalMode,
    gasBudgetMist: String(manifest.gasBudgetMist),
    inventory: manifest.inventory,
    nonce: manifest.nonce,
    createdAt: manifest.createdAt,
  };
  return `${signatureDomain('ftw-agent-manifest')}:${canonicalize(payload)}`;
}


export async function manifestHash(manifest: Record<string, unknown>): Promise<string> {
  const bytes = new TextEncoder().encode(manifestMessage(manifest));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function sessionMessage(auth: Record<string, unknown>): string {
  const payload = {
    version: auth.version,
    operator: String(auth.operator || '').toLowerCase(),
    agent: String(auth.agent || '').toLowerCase(),
    agentPublicKey: auth.agentPublicKey,
    mandateHash: String(auth.mandateHash || '').toLowerCase(),
    expiresMs: auth.expiresMs,
    maxSpendMist: String(auth.maxSpendMist),
    assets: auth.assets,
    approvalMode: auth.approvalMode,
    nonce: auth.nonce,
    createdAt: auth.createdAt,
  };
  return `${signatureDomain('ftw-agent-session')}:${canonicalize(payload)}`;
}
