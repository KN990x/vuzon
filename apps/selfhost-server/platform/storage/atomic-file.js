import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Everything the panel keeps in its data directory is private to the process user. */
export const PRIVATE_FILE_MODE = 0o600;

/**
 * Flushes a directory entry (a rename or link) to disk. Not every platform lets a directory
 * be opened or fsync'd (Windows, some network filesystems): there the rename is still
 * atomic, just not guaranteed to survive a power cut, so failing here would be worse.
 *
 * @param {string} dir
 */
function syncDirectory(dir) {
  let fd;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch {
    // best effort, see above
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * Writes `content` to a fresh temp file next to `filePath` (mode 0600, flushed to disk),
 * hands its path to `commit` to move it into place, then flushes the directory. The temp
 * file is always removed afterwards, whatever `commit` did with it.
 *
 * - Unique temp name: a shared `${filePath}.tmp` let a second writer rmSync the file the
 *   first had just written, so its rename threw ENOENT; a leftover from a crash is never
 *   reused either, so its stale mode cannot apply to a new file.
 * - fsync before the rename: without it a power cut can leave the NEW name pointing at an
 *   empty file, which for `auth.json` reads as "no credentials" and reopens setup.
 * - The parent is created if missing: startup validates the data directory, but all the
 *   writers into it should fail or succeed alike if the volume goes away underneath.
 *
 * @template T
 * @param {string} filePath
 * @param {string} content
 * @param {(tmpPath: string) => T} commit
 * @returns {T}
 */
export function withDurableTempFile(filePath, content, commit) {
  const dir = path.dirname(filePath);
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    const fd = fs.openSync(tmpPath, 'wx', PRIVATE_FILE_MODE);
    try {
      fs.writeFileSync(fd, content);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // The umask may have narrowed or (with an odd one) the mode may differ: set it exactly.
    fs.chmodSync(tmpPath, PRIVATE_FILE_MODE);
    const result = commit(tmpPath);
    syncDirectory(dir);
    return result;
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

/**
 * Replaces `filePath` with `content` atomically: readers see the old file or the new one,
 * never a half-written one (rename() is atomic within a filesystem).
 *
 * @param {string} filePath
 * @param {string} content
 */
export function writeFileAtomically(filePath, content) {
  withDurableTempFile(filePath, content, (tmpPath) => fs.renameSync(tmpPath, filePath));
}
