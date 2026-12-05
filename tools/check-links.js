#!/usr/bin/env node
/*
 * Cheap local link check for the static deliverables and docs.
 * Not a full crawler: verifies that relative files exist and that #anchors
 * resolve inside the same HTML document.
 */
'use strict';

import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const files = [
  'README.md',
  'report.html',
  'landing/index.html',
  'prototype/mobile.html',
  'docs/09-solo-mobile-plan.md',
  'docs/10-validation-kit.md',
];

const issues = [];

function isExternal(href) {
  return /^(https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(href);
}

function checkFile(relFile) {
  const absFile = path.join(root, relFile);
  if (!fs.existsSync(absFile)) {
    issues.push(`${relFile}: file is missing`);
    return;
  }
  const ext = path.extname(absFile).toLowerCase();
  const text = fs.readFileSync(absFile, 'utf8');
  const base = path.dirname(absFile);
  const isHtml = ext === '.html';
  const ids = new Set();

  if (isHtml) {
    for (const match of text.matchAll(/\sid=["']([^"']+)["']/g)) ids.add(match[1]);
  }

  const links = [];
  if (isHtml) {
    for (const match of text.matchAll(/\s(?:href|src)=["']([^"']+)["']/g)) links.push(match[1]);
  } else {
    for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) links.push(match[1]);
  }

  for (const raw of links) {
    const href = raw.trim();
    if (!href || isExternal(href)) continue;

    const [target, hash] = href.split('#');
    if (target === '' && hash) {
      if (isHtml && !ids.has(hash)) issues.push(`${relFile}: missing anchor #${hash}`);
      continue;
    }
    if (!target) continue;

    const clean = decodeURIComponent(target.split('?')[0]);
    if (clean.startsWith('/')) continue; // server-root links are out of scope here
    const resolved = path.resolve(base, clean);
    if (!fs.existsSync(resolved)) {
      issues.push(`${relFile}: broken link ${href}`);
    }
  }
}

for (const file of files) checkFile(file);

if (issues.length) {
  console.error(issues.join('\n'));
  console.error(`\n${issues.length} issue(s)`);
  process.exitCode = 1;
} else {
  console.log(`Checked ${files.length} files — all local links resolve.`);
}
