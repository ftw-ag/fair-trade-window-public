import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const skillUrl = new URL('../qwen/ftw-offer-desk/SKILL.md', import.meta.url);
const skill = readFileSync(skillUrl, 'utf8');

test('Qwen Skill has the required metadata and production endpoint', () => {
  const frontmatter = skill.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(frontmatter, 'SKILL.md starts with YAML frontmatter');
  assert.match(frontmatter[1], /^name: ftw-offer-desk$/m);
  const description = frontmatter[1].match(/^description: (.+)$/m)?.[1] ?? '';
  assert.ok(description.length > 80);
  assert.ok(description.length < 1024);
  assert.match(skill, /https:\/\/ftw\.ag\/mcp/);
  assert.match(skill, /Never ask for a private key, seed phrase, or wallet secret/);
});
