import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildSignInMessage,
  SIGN_IN_PRIVACY_URL,
  SIGN_IN_TERMS_URL,
  SIGN_IN_TERMS_VERSION,
} from '../shared/signInMessage.js';

const fields = {
  address: '0x' + '11'.repeat(32),
  domain: 'ftw.ag',
  origin: 'https://ftw.ag',
  chain: 'sui:testnet',
  nonce: 'a1b2c3d4e5f60718',
  issuedAt: '2027-01-02T10:00:00.000Z',
  expiresAt: '2027-02-01T10:00:00.000Z',
  termsVersion: SIGN_IN_TERMS_VERSION,
};

test('the wallet message states identity, terms, domain and no-gas clearly', () => {
  const message = buildSignInMessage(fields);
  assert.match(message, /^ftw\.ag wants you to sign in with your Sui account:/);
  assert.match(message, new RegExp(fields.address));
  assert.match(message, /Welcome to FTW\.AG\./);
  assert.match(message, /Terms of Service/);
  assert.ok(message.includes(SIGN_IN_TERMS_URL));
  assert.ok(message.includes(SIGN_IN_PRIVACY_URL));
  assert.match(message, /will not trigger a blockchain transaction or cost any gas fees/);
  assert.ok(message.includes(`Domain: ${fields.domain}`));
  assert.ok(message.includes(`URI: ${fields.origin}`));
  assert.ok(message.includes(`Chain: ${fields.chain}`));
  assert.ok(message.includes(`Nonce: ${fields.nonce}`));
  assert.ok(message.includes(`Issued At: ${fields.issuedAt}`));
  assert.ok(message.includes(`Expires At: ${fields.expiresAt}`));
  assert.ok(message.includes(`Terms Version: ${SIGN_IN_TERMS_VERSION}`));
});

test('changing the nonce, domain or chain changes the signed message', () => {
  const base = buildSignInMessage(fields);
  assert.notEqual(base, buildSignInMessage({ ...fields, nonce: 'f1e2d3c4b5a69780' }));
  assert.notEqual(base, buildSignInMessage({ ...fields, domain: 'www.ftw.ag', origin: 'https://www.ftw.ag' }));
  assert.notEqual(base, buildSignInMessage({ ...fields, chain: 'sui:mainnet' }));
});

test('the message never pretends the signature is a transaction', () => {
  const message = buildSignInMessage(fields);
  assert.match(message, /signature|sign in/i);
  assert.match(message, /not trigger a blockchain transaction/);
});

test('the server entry imports the shared message as plain JavaScript', () => {
  const source = readFileSync(new URL('../api/sign-in.ts', import.meta.url), 'utf8');
  assert.match(source, /from '\.\.\/shared\/signInMessage\.js'/);
});
