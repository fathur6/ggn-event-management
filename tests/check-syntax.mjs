#!/usr/bin/env node
/**
 * check-syntax.mjs — parses every .js/.gs file and every inline <script> block
 * in the Apps Script HTML files. Catches a stray brace before clasp push does.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'gas');
let failures = 0;
let checked = 0;

function check(name, code) {
  try {
    new vm.Script(code, { filename: name });
    checked += 1;
  } catch (error) {
    failures += 1;
    console.error(`✗ ${name}: ${error.message}`);
  }
}

for (const entry of readdirSync(ROOT)) {
  if (/\.(js|gs)$/.test(entry)) {
    check(entry, readFileSync(join(ROOT, entry), 'utf8'));
  } else if (entry.endsWith('.html')) {
    const html = readFileSync(join(ROOT, entry), 'utf8');
    // Skip GAS scriptlets (<? ?>) before parsing, but keep their line count.
    const withoutScriptlets = html.replace(/<\?[\s\S]*?\?>/g, match => 'null' + '\n'.repeat((match.match(/\n/g) || []).length));
    const blocks = [...withoutScriptlets.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    blocks.forEach((block, index) => check(`${entry}#script${index + 1}`, block[1]));
    if (!blocks.length) checked += 1;
  }
}

console.log(`${checked} script blocks parsed, ${failures} failure(s).`);
process.exit(failures ? 1 : 0);
