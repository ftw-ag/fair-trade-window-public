// Signed-message domains include the chain and the registry deployment so a
// signature made for one deployment cannot be replayed on another.
export const SIGNATURE_DOMAIN_VERSION = 'v2';
export const SIGNATURE_CHAIN_ID = String(process.env.FTW_SIGNATURE_CHAIN_ID || 'sui:testnet').trim();
export const SIGNATURE_DEPLOYMENT_ID = String(
  process.env.FTW_SIGNATURE_DEPLOYMENT_ID || 'ftw-agent-intents.onrender.com',
).trim();

export function signatureDomain(name, options = {}) {
  const chain = String(options.chainId ?? SIGNATURE_CHAIN_ID).trim();
  const deployment = String(options.deploymentId ?? SIGNATURE_DEPLOYMENT_ID).trim();
  if (!name || !chain || !deployment) throw new Error('signature domain context is incomplete');
  return `${name}:${SIGNATURE_DOMAIN_VERSION}:${chain}:${deployment}`;
}
