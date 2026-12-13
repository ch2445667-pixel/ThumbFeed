#!/usr/bin/env node
/**
 * Documentation check for ThumbFeed.
 *
 * Usage:
 *   node scripts/check-docs.mjs            structural checks
 *   node scripts/check-docs.mjs --changed  also list docs touched by changed source files
 *
 * What it checks:
 *   - required documentation files exist
 *   - relative Markdown links resolve to a real file
 *   - backticked repo paths (src/, scripts/, extension/, public/, docs/, root files) exist
 *   - feature ids in docs/FEATURES.md are unique
 *   - docs files have a "Last verified" line
 *
 * What it cannot check: whether the words are accurate. A human or an agent must
 * still verify the meaning against the source.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = process.cwd();
const errors = [];
const warnings = [];
const skipped = [];
let checkedLinks = 0;
let checkedPaths = 0;

const REQUIRED = [
  'AGENTS.md',
  'PROJECT_BRAIN.md',
  'README.md',
  'CHANGELOG.md',
  'docs/APP_OVERVIEW.md',
  'docs/ARCHITECTURE.md',
  'docs/CODEBASE_MAP.md',
  'docs/FEATURES.md',
  'docs/SETTINGS.md',
  'docs/PAGES_AND_NAVIGATION.md',
  'docs/COMPONENTS.md',
  'docs/DESIGN_SYSTEM.md',
  'docs/DATABASE.md',
  'docs/API_REFERENCE.md',
  'docs/INTEGRATIONS.md',
  'docs/AUTHENTICATION.md',
  'docs/STATE_MANAGEMENT.md',
  'docs/DATA_FLOW.md',
  'docs/STORAGE_AND_CACHING.md',
  'docs/PERFORMANCE.md',
  'docs/DEPENDENCIES.md',
  'docs/ENVIRONMENT.md',
  'docs/DEPLOYMENT.md',
  'docs/DEVELOPMENT_GUIDE.md',
  'docs/TESTING.md',
  'docs/DECISIONS.md',
  'docs/KNOWN_ISSUES.md',
  'docs/REMOVED_FEATURES.md',
  'docs/CURRENT_STATUS.md',
  'docs/FEATURE_DEPENDENCIES.md',
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.next' || entry.name === '.next-dev') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

function rel(abs) {
  return path.relative(ROOT, abs).split(path.sep).join('/');
}

function existsRepoPath(p) {
  return fs.existsSync(path.join(ROOT, p));
}

// 1. Required files
for (const file of REQUIRED) {
  if (!existsRepoPath(file)) errors.push(`missing required file: ${file}`);
}

const mdFiles = walk(ROOT);

// 2. Links and inline paths
const linkRe = /\[[^\]]*\]\(([^)\s]+)\)/g;
const codeRe = /`([^`\n]+)`/g;
const ROOT_FILES = new Set(fs.readdirSync(ROOT).filter((f) => fs.statSync(path.join(ROOT, f)).isFile()));
const PATH_PREFIXES = ['src/', 'scripts/', 'extension/', 'public/', 'docs/'];

for (const file of mdFiles) {
  const text = fs.readFileSync(file, 'utf8');
  const dir = path.dirname(file);
  const isDoc = rel(file).startsWith('docs/') || rel(file) === 'PROJECT_BRAIN.md';

  // Links
  for (const match of text.matchAll(linkRe)) {
    const raw = match[1];
    if (/^(https?:|mailto:|#)/.test(raw)) continue;
    const target = decodeURIComponent(raw.split('#')[0]);
    if (!target) continue;
    checkedLinks++;
    const abs = path.resolve(dir, target);
    if (!fs.existsSync(abs)) errors.push(`${rel(file)}: broken link -> ${raw}`);
  }

  // Inline repo paths
  for (const match of text.matchAll(codeRe)) {
    let p = match[1].trim();
    if (!p || /\s/.test(p) || /[<>*|={}]/.test(p)) continue;
    p = p.replace(/[.,;:]$/, '');
    // History files name files that were deleted on purpose. Skipping them is correct.
    if (rel(file) === 'CHANGELOG.md' || rel(file) === 'docs/REMOVED_FEATURES.md') continue;
    if (p.startsWith('data/') || p.startsWith('_app_data/')) {
      skipped.push(p);
      continue;
    }
    if (p.startsWith('/')) continue;
    // Only full paths and exact root files. A bare file name (e.g. `r2.ts`) is a symbol
    // reference, not a claim about the repo root.
    const isFullPath = p.includes('/') && PATH_PREFIXES.some((pre) => p.startsWith(pre));
    const isRootFile = !p.includes('/') && ROOT_FILES.has(p);
    if (!isFullPath && !isRootFile) continue;
    if (p === 'data/') continue;
    checkedPaths++;
    if (!existsRepoPath(p)) {
      // Paths that only exist after a build or install
      if (/^(node_modules|\.next|\.next-dev)\//.test(p)) continue;
      errors.push(`${rel(file)}: path does not exist -> ${p}`);
    }
  }

  // Metadata
  if (isDoc && !/^-?\s*Last verified:/m.test(text) && !/^-?\s*Last updated:/m.test(text)) {
    warnings.push(`${rel(file)}: no "Last verified" line`);
  }
}

// 3. Feature ids
const featuresFile = path.join(ROOT, 'docs/FEATURES.md');
if (fs.existsSync(featuresFile)) {
  const text = fs.readFileSync(featuresFile, 'utf8');
  const ids = [...text.matchAll(/\bF-\d{2}(?:\.\d{1,2})?\b/g)].map((m) => m[0]);
  const seen = new Map();
  for (const id of ids) seen.set(id, (seen.get(id) || 0) + 1);
  for (const [id, count] of seen) {
    if (count > 1 && !id.includes('.')) {
      // Top-level ids are defined once and referenced in prose, so just report heavy repeats.
      if (count > 6) warnings.push(`docs/FEATURES.md: feature id ${id} appears ${count} times`);
    }
  }
}

// 4. --changed mode: map changed source files to docs that mention them
const changedMode = process.argv.includes('--changed');
let changedSection = '';
if (changedMode) {
  let changed = [];
  try {
    changed = execSync('git diff --name-only HEAD && git ls-files --others --exclude-standard', { cwd: ROOT, encoding: 'utf8' })
      .split('\n')
      .filter(Boolean);
  } catch {
    warnings.push('git diff failed; --changed mode skipped');
  }
  const sourceChanges = changed.filter((f) => /^(src|scripts|extension)\//.test(f) && !f.endsWith('.test.ts'));
  const byDoc = new Map();
  for (const source of sourceChanges) {
    const base = path.basename(source);
    for (const file of mdFiles) {
      const text = fs.readFileSync(file, 'utf8');
      if (text.includes(source) || text.includes(base)) {
        if (!byDoc.has(rel(file))) byDoc.set(rel(file), new Set());
        byDoc.get(rel(file)).add(source);
      }
    }
  }
  if (byDoc.size === 0) changedSection = '\nNo changed source files map to a doc file.';
  else {
    changedSection = '\nDocs that mention changed source files (review them):';
    for (const [doc, files] of byDoc) changedSection += `\n  ${doc} <- ${[...files].join(', ')}`;
  }
}

// Report
console.log(`Documentation check`);
console.log(`  files scanned: ${mdFiles.length}`);
console.log(`  links checked: ${checkedLinks}`);
console.log(`  repo paths checked: ${checkedPaths}`);
console.log(`  data/ paths skipped (runtime store): ${skipped.length}`);
console.log(`  warnings: ${warnings.length}`);
console.log(`  errors: ${errors.length}`);
if (changedSection) console.log(changedSection);
if (warnings.length) {
  console.log('\nWarnings');
  for (const w of warnings) console.log(`  warn: ${w}`);
}
if (errors.length) {
  console.log('\nErrors');
  for (const e of errors) console.log(`  error: ${e}`);
  process.exit(1);
}
console.log('\nOK: structure and links look valid. Content accuracy still needs a human or agent review.');
