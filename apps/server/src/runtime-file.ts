/**
 * PGlite lets only one process open a data directory. Two files next to it
 * coordinate that:
 *
 * - `<dataDir>.lock` holds the pid of the one process that has the directory
 *   open. It is created atomically (`wx`), so two commands started at the
 *   same moment cannot both open the database. A lock left behind by a dead
 *   process is detected by its pid and replaced.
 * - While `agents-lounge serve` runs it also writes `<dataDir>-server.json`
 *   (mode 0600) with its URL and a session token for the admin, so other CLI
 *   commands (`agent add`, `login`, …) talk to the running server instead of
 *   opening the database.
 */
import {
  chmodSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, resolve } from "node:path";

export interface RuntimeInfo {
  pid: number;
  /** Base URL reachable from this machine, e.g. http://127.0.0.1:4747 */
  url: string;
  dataDir: string;
  /** Admin session token (als_…), sent as a bearer token by the CLI. */
  sessionToken: string;
  startedAt: string;
}

export const runtimeFilePath = (dataDir: string): string => `${resolve(dataDir)}-server.json`;

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Info about a live server on this data dir, or null (stale files are removed). */
export function readRuntimeInfo(dataDir: string): RuntimeInfo | null {
  const file = runtimeFilePath(dataDir);
  let info: RuntimeInfo;
  try {
    info = JSON.parse(readFileSync(file, "utf8")) as RuntimeInfo;
  } catch {
    return null;
  }
  if (!info || typeof info.pid !== "number" || !isAlive(info.pid)) {
    rmSync(file, { force: true });
    return null;
  }
  return info;
}

export function writeRuntimeInfo(info: RuntimeInfo): void {
  const file = runtimeFilePath(info.dataDir);
  writeFileSync(file, `${JSON.stringify(info, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}

export function removeRuntimeInfo(dataDir: string, pid = process.pid): void {
  const file = runtimeFilePath(dataDir);
  try {
    const info = JSON.parse(readFileSync(file, "utf8")) as RuntimeInfo;
    if (info.pid !== pid) return;
  } catch {
    return;
  }
  rmSync(file, { force: true });
}

// ---- data directory lock -------------------------------------------------------

export const lockFilePath = (dataDir: string): string => `${resolve(dataDir)}.lock`;

export class DataDirLockedError extends Error {
  constructor(
    readonly dataDir: string,
    readonly pid: number,
  ) {
    super(
      `Another Agents Lounge process${pid ? ` (pid ${pid})` : ""} is using the data directory ${dataDir}. ` +
        "Stop it, or wait for it to finish, and try again.",
    );
    this.name = "DataDirLockedError";
  }
}

const readLockPid = (file: string): number | null => {
  try {
    const pid = Number.parseInt(readFileSync(file, "utf8").trim(), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
};

/**
 * Takes the exclusive lock on a PGlite data directory, or throws
 * `DataDirLockedError` if a live process holds it. Returns a release function
 * (idempotent; only removes the lock if this process still owns it).
 */
export function acquireDataDirLock(dataDir: string, pid = process.pid): () => void {
  const file = lockFilePath(dataDir);
  mkdirSync(dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const fd = openSync(file, "wx", 0o600);
      try {
        writeSync(fd, `${pid}\n`);
      } finally {
        closeSync(fd);
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (readLockPid(file) === pid) rmSync(file, { force: true });
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const holder = readLockPid(file);
    if (holder === null) {
      // Being written right now (no pid yet), or garbage left by a crash.
      const age = Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      if (age < 5_000) throw new DataDirLockedError(resolve(dataDir), 0);
      rmSync(file, { force: true });
      continue;
    }
    if (holder !== pid && isAlive(holder)) throw new DataDirLockedError(resolve(dataDir), holder);
    // Stale (dead pid) or our own leftover: remove it and try again.
    rmSync(file, { force: true });
  }
  throw new Error(`Could not lock the data directory ${resolve(dataDir)}`);
}

export type DataDirClaim =
  { kind: "locked"; release: () => void } | { kind: "running"; info: RuntimeInfo };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Gets exclusive use of a data directory, or finds the server that has it.
 * If another process holds the lock but has not published its runtime file
 * yet (it is still starting), waits up to `waitMs` for the file to appear.
 * Throws `DataDirLockedError` if the holder never turns out to be a server.
 */
export async function claimDataDir(dataDir: string, waitMs = 15_000): Promise<DataDirClaim> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const running = readRuntimeInfo(dataDir);
    if (running) return { kind: "running", info: running };
    try {
      return { kind: "locked", release: acquireDataDirLock(dataDir) };
    } catch (err) {
      if (!(err instanceof DataDirLockedError) || Date.now() >= deadline) throw err;
    }
    await sleep(150);
  }
}
