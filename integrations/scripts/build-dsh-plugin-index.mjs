#!/usr/bin/env node
/**
 * Build the FTW.AG plugin index for DeepSeek Harness Discover.
 *
 * The git source is pinned to an exact public commit. Run this after the plugin
 * package is present in the public repository, then deploy app/public with the
 * committed index.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const pluginDir = resolve(root, 'integrations/deepseek-harness/ftw-mcp');
const defaultOutput = resolve(root, 'app/public/.well-known/dsh-plugin-index.json');
const defaultSourceUrl = 'https://github.com/ftw-ag/fair-trade-window-public';

function usage() {
  return [
    'Usage:',
    '  node integrations/scripts/build-dsh-plugin-index.mjs --commit <40-char-sha> [options]',
    '',
    'Options:',
    '  --commit <sha>         Public commit containing the plugin package (required)',
    '  --source-url <url>     Public git repository URL',
    '  --publish-time <unix>  Integer publish timestamp in seconds (default: now)',
    `  --output <path>        Output path (default: app/public/.well-known/dsh-plugin-index.json)`,
    '  --help                 Show this help',
  ].join('\n');
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    options[key] = value;
    index += 1;
  }
  return options;
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (!options.commit || !/^[0-9a-f]{40}$/.test(options.commit)) {
    throw new Error('A lowercase 40-character public commit SHA is required: --commit <sha>');
  }

  const sourceUrl = options['source-url'] || defaultSourceUrl;
  let parsedSource;
  try {
    parsedSource = new URL(sourceUrl);
  } catch {
    throw new Error('--source-url must be an absolute HTTPS repository URL.');
  }
  if (parsedSource.protocol !== 'https:' || parsedSource.search || parsedSource.hash || parsedSource.username) {
    throw new Error('--source-url must be an HTTPS repository URL without credentials, query, or fragment.');
  }
  const sourceUrlCanonical = sourceUrl.replace(/\/$/, '');

  const publishTimestamp = options['publish-time'] === undefined
    ? Math.floor(Date.now() / 1000)
    : Number(options['publish-time']);
  if (!Number.isInteger(publishTimestamp) || publishTimestamp < 0 || publishTimestamp >= 1e11) {
    throw new Error('--publish-time must be an integer number of Unix seconds below 10^11.');
  }

  const output = resolve(root, options.output || defaultOutput);
  const manifest = await readJson(resolve(pluginDir, 'package.json'));
  const en = await readJson(resolve(pluginDir, 'locale/en.json'));
  const zh = await readJson(resolve(pluginDir, 'locale/zh-CN.json'));

  if (!manifest.dsh?.bundle?.patch) throw new Error('Plugin manifest does not declare a DSH bundle patch.');
  if (!manifest.engines?.dsh) throw new Error('Plugin manifest does not declare engines.dsh.');

  const index = {
    format: 1,
    title: {
      en: 'FTW.AG agent tools',
      'zh-cn': 'FTW.AG 智能体工具',
    },
    description: {
      en: 'FTW.AG plugins for DeepSeek Harness.',
      'zh-cn': '适用于 DeepSeek Harness 的 FTW.AG 插件。',
    },
    metadata: {
      categories: {
        finance: {
          title: { en: 'Finance', 'zh-cn': '金融' },
        },
      },
      labels: {
        mcp: {
          title: { en: 'MCP', 'zh-cn': 'MCP' },
        },
        sui: {
          title: { en: 'Sui', 'zh-cn': 'Sui' },
        },
        testnet: {
          title: { en: 'Testnet', 'zh-cn': '测试网' },
        },
      },
      sortKeys: {},
    },
    plugins: [
      {
        name: manifest.name,
        title: {
          en: en.meta.title,
          'zh-cn': zh.meta.title,
        },
        description: {
          en: en.meta.description,
          'zh-cn': zh.meta.description,
        },
        icon: 'https://ftw.ag/brand/ftw-mark-nav.png',
        author: 'FTW.AG',
        homepage: 'https://ftw.ag/agents',
        repository: {
          url: sourceUrlCanonical,
          directory: 'integrations/deepseek-harness/ftw-mcp',
        },
        metadata: {
          category: 'finance',
          keywords: [
            'ftw',
            'sui',
            'mcp',
            'offers',
            'trades',
            'settlement',
            'testnet',
            'deepseek harness',
          ],
          labels: ['mcp', 'sui', 'testnet'],
          sortKeys: {},
        },
        versions: [
          {
            version: manifest.version,
            publishTimestamp,
            source: {
              type: 'git',
              url: sourceUrlCanonical,
              commit: options.commit,
              path: 'integrations/deepseek-harness/ftw-mcp',
            },
            engines: {
              dsh: manifest.engines.dsh,
            },
          },
        ],
      },
    ],
  };

  await writeFile(output, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  process.stdout.write(`${output}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
