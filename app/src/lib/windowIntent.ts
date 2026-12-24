export type WindowIntent = {
  version: 1;
  kind: 'barter';
  give: Array<Record<string, unknown>>;
  want: Record<string, unknown>;
  expiresMs: number;
  signer: string;
  nonce: string;
  createdAt: number;
  origin: string;
  parentId?: string;
  counterOf?: string;
};

/**
 * Browser-created offers carry the same origin binding as agent-approved
 * offers. The registry requires this field and the signature covers it.
 */
export function buildWindowIntent(draft: {
  give: WindowIntent['give'];
  want: WindowIntent['want'];
  signer: string;
  expiresMs: number;
  nonce: string;
  createdAt: number;
  origin: string;
  parentId?: string | null;
}): WindowIntent {
  return {
    version: 1,
    kind: 'barter',
    ...(draft.parentId ? { parentId: draft.parentId, counterOf: draft.parentId } : {}),
    give: draft.give,
    want: draft.want,
    expiresMs: draft.expiresMs,
    signer: draft.signer,
    nonce: draft.nonce,
    createdAt: draft.createdAt,
    origin: draft.origin,
  };
}
