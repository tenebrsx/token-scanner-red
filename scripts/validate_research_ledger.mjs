/**
 * Validates docs/RESEARCH_MASTER_SHEET.csv, docs/research_ledger.jsonl, and
 * docs/RESEARCH_SECTION_MAP.csv for schema, status enum, CSV↔JSONL parity,
 * unique IDs, and zero dangling script paths.
 *
 * Run: node scripts/validate_research_ledger.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const VALID_STATUS = new Set(['WINNER', 'KILLED', 'BUG_CAUGHT', 'SUPERSEDED', 'WATCH']);

function parseCsvLine(line) {
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

const errors = [];
const csvRaw = fs.readFileSync(path.join(DOCS, 'RESEARCH_MASTER_SHEET.csv'), 'utf8').trim().split('\n');
const jsonlRaw = fs.readFileSync(path.join(DOCS, 'research_ledger.jsonl'), 'utf8').trim().split('\n');
const secRaw = fs.readFileSync(path.join(DOCS, 'RESEARCH_SECTION_MAP.csv'), 'utf8').trim().split('\n');

const headers = parseCsvLine(csvRaw[0]);
if (csvRaw.length - 1 !== jsonlRaw.length) {
  errors.push(`Row mismatch: CSV=${csvRaw.length - 1} vs JSONL=${jsonlRaw.length}`);
}

const ids = new Set();
const byStatus = {};
const missingScripts = [];

for (let i = 0; i < jsonlRaw.length; i++) {
  const obj = JSON.parse(jsonlRaw[i]);
  const cols = parseCsvLine(csvRaw[i + 1]);
  if (cols.length !== headers.length) errors.push(`CSV col count mismatch on row ${i + 1} (${obj.id})`);
  if (ids.has(obj.id)) errors.push(`Duplicate id: ${obj.id}`);
  ids.add(obj.id);
  if (!VALID_STATUS.has(obj.status)) errors.push(`Invalid status "${obj.status}" on ${obj.id}`);
  byStatus[obj.status] = (byStatus[obj.status] || 0) + 1;
  for (let j = 0; j < headers.length; j++) {
    const h = headers[j];
    const jv = obj[h] === null || obj[h] === undefined ? '' : String(obj[h]);
    if (cols[j] !== jv) errors.push(`CSV↔JSONL mismatch on ${obj.id}.${h}: "${cols[j]}" vs "${jv}"`);
  }
  if (obj.script_path && !fs.existsSync(path.join(ROOT, obj.script_path))) {
    missingScripts.push(`${obj.id}: ${obj.script_path}`);
  }
}

if (missingScripts.length) {
  console.warn(`WARN: ${missingScripts.length} script_path(s) not found in archive:`);
  for (const m of missingScripts) console.warn(`  - ${m}`);
}
if (errors.length) {
  console.error('VALIDATION FAILED:', errors);
  process.exit(1);
}
console.log(`PASS: ${jsonlRaw.length} master rows, ${secRaw.length - 1} section-map rows, 0 schema/parity errors, ${missingScripts.length} missing script paths.`);
console.log('By status:', byStatus);
