/**
 * Canonical wallet sign-in message used by the app and the server verifier.
 * Bump SIGN_IN_TERMS_VERSION whenever the Terms page changes.
 *
 * @typedef {Object} SignInMessageFields
 * @property {string} address
 * @property {string} domain
 * @property {string} origin
 * @property {string} chain
 * @property {string} nonce
 * @property {string} issuedAt
 * @property {string} expiresAt
 * @property {string} termsVersion
 */
export const SIGN_IN_TERMS_VERSION = '2026-12-10';
export const SIGN_IN_TERMS_URL = 'https://ftw.ag/terms';
export const SIGN_IN_PRIVACY_URL = 'https://ftw.ag/privacy';
export const SIGN_IN_SESSION_DAYS = 30;
export const SIGN_IN_MAX_SESSION_DAYS = 31;

/**
 * @param {SignInMessageFields} input
 * @returns {string}
 */
export function buildSignInMessage(input) {
  return [
    `${input.domain} wants you to sign in with your Sui account:`,
    input.address,
    '',
    'Welcome to FTW.AG.',
    '',
    'Sign in to continue. By signing, you accept the FTW.AG Terms of Service and acknowledge the Privacy Policy.',
    `Terms: ${SIGN_IN_TERMS_URL}`,
    `Privacy: ${SIGN_IN_PRIVACY_URL}`,
    '',
    'This request will not trigger a blockchain transaction or cost any gas fees.',
    '',
    `Domain: ${input.domain}`,
    `URI: ${input.origin}`,
    `Chain: ${input.chain}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt}`,
    `Expires At: ${input.expiresAt}`,
    `Terms Version: ${input.termsVersion}`,
  ].join('\n');
}
