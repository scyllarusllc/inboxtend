#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const path = process.argv[2] || new URL('../static/styles.css', import.meta.url);
let css;
try {
  css = readFileSync(path, 'utf8');
} catch (error) {
  console.error(`Cannot read compiled CSS: ${error.message}`);
  process.exit(1);
}

const required = ['.site-header', '.page-shell', '.task-hero', '.task-overview', '.task-columns'];
const missing = required.filter(selector => !css.includes(selector));
if (missing.length) {
  console.error(`Compiled CSS is missing required styles: ${missing.join(', ')}`);
  process.exit(1);
}
console.log(`Compiled CSS checked (${Buffer.byteLength(css)} bytes).`);
