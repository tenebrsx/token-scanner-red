#!/usr/bin/env node
/**
 * Offline post-pilot data-quality audit CLI v2 (READ-ONLY on runDir, ZERO network).
 * - Refuses running pilots (pilot.lock present), incomplete/corrupt manifests, hash/parity mismatches.
 * - Resolves realpaths + ancestor symlinks to guarantee --out can NEVER target inside --run-dir.
 * - Defers cleanly on host resource pressure.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { auditCompletedPilotRun } from './lib/qc_core.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_RULES = path.join(__dirname, 'ADMISSIBILITY_RULES_V2.json');

function parseArgs(argv) {
  const out = { runDir: null, outPath: null, rulesPath: DEFAULT_RULES };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--run-dir') out.runDir = argv[++i] || null;
    else if (argv[i] === '--out') out.outPath = argv[++i] || null;
    else if (argv[i] === '--rules') out.rulesPath = argv[++i] || DEFAULT_RULES;
  }
  return out;
}

export function resolveOutputRealPath(outPath) {
  const abs = path.resolve(outPath);
  const tail = [];
  let cur = abs;
  while (true) {
    try {
      fs.lstatSync(cur);
      const realBase = fs.realpathSync(cur);
      return tail.length ? path.join(realBase, ...tail.reverse()) : realBase;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

function checkLightHostGuard() {
  try {
    const dfOut = execFileSync('df', ['-k', '/System/Volumes/Data'], { encoding: 'utf8', timeout: 3000 });
    const cols = dfOut.trim().split(/\r?\n/).at(-1).trim().split(/\s+/);
    const freeDiskGiB = (Number(cols[3]) * 1024) / (1024 ** 3);
    const swOut = execFileSync('sysctl', ['-n', 'vm.swapusage'], { encoding: 'utf8', timeout: 3000 });
    const sm = swOut.match(/free\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*([KMGT]?)/i);
    const unit = sm ? (sm[2] || 'M').toUpperCase() : 'M';
    const mult = unit === 'T' ? 1024 : unit === 'G' ? 1 : unit === 'M' ? 1 / 1024 : 1 / (1024 * 1024);
    const freeSwapGiB = sm ? Number(sm[1]) * mult : null;
    const mpOut = execFileSync('memory_pressure', [], { encoding: 'utf8', timeout: 4000 });
    const mm = mpOut.match(/System-wide memory free percentage:\s*([0-9]+(?:\.[0-9]+)?)\s*%/i);
    const memFreePct = mm ? Number(mm[1]) : null;
    if (!(freeDiskGiB > 10.0) || !(memFreePct >= 30) || !(freeSwapGiB >= 1.0)) {
      return { ok: false, freeDiskGiB, memFreePct, freeSwapGiB };
    }
    return { ok: true, freeDiskGiB, memFreePct, freeSwapGiB };
  } catch (e) {
    return { ok: false, err: e.message };
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.runDir) {
    console.error(JSON.stringify({ status: 'USAGE_ERROR', usage: 'node audit_pilot.mjs --run-dir <completedRunDir> [--out <report.json>] [--rules <rules.json>]' }));
    process.exit(2);
  }
  const runDirAbs = path.resolve(args.runDir);
  const runDirReal = fs.existsSync(runDirAbs) ? fs.realpathSync(runDirAbs) : runDirAbs;
  if (args.outPath) {
    const outReal = resolveOutputRealPath(args.outPath);
    if (outReal === runDirReal || outReal.startsWith(runDirReal + path.sep)) {
      console.error(JSON.stringify({ status: 'REFUSED_WRITE_INSIDE_RUN_DIR', outPath: args.outPath, resolvedOut: outReal, runDir: runDirReal }));
      process.exit(4);
    }
    // Also reject if --out itself is a symlink whose target resolves inside runDir
    try {
      if (fs.lstatSync(path.resolve(args.outPath)).isSymbolicLink()) {
        const targetReal = fs.realpathSync(path.resolve(args.outPath));
        if (targetReal === runDirReal || targetReal.startsWith(runDirReal + path.sep)) {
          console.error(JSON.stringify({ status: 'REFUSED_SYMLINK_OUT_INSIDE_RUN_DIR', outPath: args.outPath, targetReal, runDir: runDirReal }));
          process.exit(4);
        }
      }
    } catch {}
  }

  const guard = checkLightHostGuard();
  if (!guard.ok) {
    console.error(JSON.stringify({ status: 'DEFERRED_RESOURCE_PRESSURE', guard }));
    process.exit(5);
  }

  const rules = JSON.parse(fs.readFileSync(args.rulesPath, 'utf8'));
  const result = await auditCompletedPilotRun({
    runDir: runDirReal,
    rules,
    maxHeapBytes: rules.limits?.maxQcHeapBytes ?? 64_000_000,
    maxRssBytes: rules.limits?.maxQcRssBytes ?? 128_000_000
  });
  const text = JSON.stringify(result, null, 2) + '\n';
  if (args.outPath) {
    const outReal = resolveOutputRealPath(args.outPath);
    fs.mkdirSync(path.dirname(outReal), { recursive: true });
    fs.writeFileSync(outReal, text, 'utf8');
  } else {
    process.stdout.write(text);
  }
  process.exit(result.ok ? 0 : 3);
}

if (path.resolve(process.argv[1] || '') === __filename) {
  main().catch((err) => {
    console.error(JSON.stringify({ status: 'FATAL', err: err.message }));
    process.exit(1);
  });
}
