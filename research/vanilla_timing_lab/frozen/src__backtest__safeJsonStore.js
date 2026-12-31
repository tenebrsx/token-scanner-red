import fs from 'node:fs/promises';
import path from 'node:path';

// Per-file write queue so concurrent saves to the same JSON file never interleave or race
const writeQueues = new Map();
let tmpSeq = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function isValidJsonFile(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    if (!raw || !raw.trim()) return false;
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely reads a JSON store file.
 * - Returns null ONLY when the file genuinely does not exist (ENOENT).
 * - On transient empty/partial reads or JSON SyntaxError, retries briefly,
 *   then attempts recovery from `<storePath>.bak`.
 * - If both fail, quarantines the corrupt file instead of silently returning
 *   an empty store that would overwrite the user's history on the next tick.
 */
export async function readJsonStoreSafe(storePath) {
  const delays = [0, 30, 75, 150];
  let lastErr = null;

  for (const ms of delays) {
    if (ms > 0) await sleep(ms);
    let raw;
    try {
      raw = await fs.readFile(storePath, 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') {
        // Primary missing — check if a valid backup exists before starting fresh
        const bakPath = `${storePath}.bak`;
        try {
          const bakRaw = await fs.readFile(bakPath, 'utf8');
          const parsedBak = JSON.parse(bakRaw);
          console.warn(`[safeJsonStore] Restored missing ${path.basename(storePath)} from .bak`);
          await writeJsonStoreAtomic(storePath, parsedBak);
          return parsedBak;
        } catch {
          return null;
        }
      }
      lastErr = err;
      continue;
    }

    try {
      if (!raw || !raw.trim()) throw new SyntaxError('Empty file content');
      return JSON.parse(raw);
    } catch (err) {
      lastErr = err;
    }
  }

  // Primary remained unreadable/corrupt — attempt .bak recovery
  const bakPath = `${storePath}.bak`;
  try {
    const bakRaw = await fs.readFile(bakPath, 'utf8');
    const parsedBak = JSON.parse(bakRaw);
    const corruptPath = `${storePath}.corrupt.${Date.now()}`;
    await fs.copyFile(storePath, corruptPath).catch(() => {});
    console.warn(`[safeJsonStore] Recovered ${path.basename(storePath)} from .bak (saved corrupt copy to ${path.basename(corruptPath)})`);
    await writeJsonStoreAtomic(storePath, parsedBak);
    return parsedBak;
  } catch {
    const corruptPath = `${storePath}.corrupt.${Date.now()}`;
    await fs.copyFile(storePath, corruptPath).catch(() => {});
    throw new Error(
      `Refusing to reset ${path.basename(storePath)}: JSON read failed (${lastErr?.message || 'unknown'}). Corrupt copy saved to ${path.basename(corruptPath)}.`
    );
  }
}

/**
 * Atomically writes JSON to disk via temp-file + rename, serialized per path,
 * and maintains a rolling `<storePath>.bak` backup of the previous valid state.
 */
export async function writeJsonStoreAtomic(storePath, data) {
  const prev = writeQueues.get(storePath) || Promise.resolve();
  const next = prev.catch(() => {}).then(async () => {
    const dir = path.dirname(storePath);
    await fs.mkdir(dir, { recursive: true });

    const serialized = JSON.stringify(data, null, 2);
    const tmpPath = `${storePath}.tmp.${process.pid}.${++tmpSeq}`;
    const bakPath = `${storePath}.bak`;

    // Update rolling backup only if existing primary is intact JSON
    if (await isValidJsonFile(storePath)) {
      await fs.copyFile(storePath, bakPath).catch(() => {});
    }

    const handle = await fs.open(tmpPath, 'w');
    try {
      await handle.writeFile(serialized, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }

    await fs.rename(tmpPath, storePath);
  });

  writeQueues.set(storePath, next);
  try {
    await next;
  } finally {
    if (writeQueues.get(storePath) === next) {
      writeQueues.delete(storePath);
    }
  }
}
