import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  acquireDataDirLock,
  claimDataDir,
  DataDirLockedError,
  lockFilePath,
} from "../src/runtime-file";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "agents-lounge-lock-"));
const children: ChildProcess[] = [];

afterAll(() => {
  for (const c of children) c.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

/** A live process that is not us, to stand in for "another Agents Lounge". */
function sleeper(): ChildProcess {
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"]);
  children.push(child);
  return child;
}

describe("data directory lock", () => {
  it("is exclusive, released by its owner, and replaces stale locks", async () => {
    const data = join(dir, "unit", "data");
    const release = acquireDataDirLock(data);
    expect(readFileSync(lockFilePath(data), "utf8").trim()).toBe(String(process.pid));

    const other = sleeper();
    expect(() => acquireDataDirLock(data, other.pid)).toThrow(DataDirLockedError);
    release();
    expect(existsSync(lockFilePath(data))).toBe(false);

    // Held by a live process: refused with its pid in the message.
    writeFileSync(lockFilePath(data), `${other.pid}\n`);
    expect(() => acquireDataDirLock(data)).toThrow(`pid ${other.pid}`);
    await expect(claimDataDir(data, 300)).rejects.toBeInstanceOf(DataDirLockedError);

    // Left behind by a dead process: taken over.
    const dead = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => dead.on("exit", r));
    writeFileSync(lockFilePath(data), `${dead.pid}\n`);
    const claim = await claimDataDir(data, 0);
    expect(claim.kind).toBe("locked");
    if (claim.kind === "locked") claim.release();
  });

  it("lets only one of two servers started at the same moment open the data dir", async () => {
    const data = join(dir, "race");
    const env = { ...process.env };
    delete env.DATABASE_URL;
    delete env.AGENTS_LOUNGE_DATA_DIR;
    const start = () => {
      const child = spawn(
        process.execPath,
        ["--import", "tsx", "src/cli.ts", "serve", "--port", "0", "--data", data],
        { cwd, env },
      );
      children.push(child);
      let out = "";
      child.stdout.on("data", (d) => {
        out += d;
      });
      child.stderr.on("data", (d) => {
        out += d;
      });
      const exited = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
      return { child, exited, output: () => out };
    };
    const a = start();
    const b = start();
    const deadline = Date.now() + 45_000;
    const running = () => [a, b].filter((s) => s.output().includes("Press Ctrl+C"));
    const failed = () => [a, b].filter((s) => s.output().includes("error:"));
    while (running().length + failed().length < 2 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(running()).toHaveLength(1);
    expect(failed()).toHaveLength(1);
    expect(failed()[0]?.output()).toContain("already running on this data directory");

    const winner = running()[0];
    winner?.child.kill("SIGINT");
    expect(await winner?.exited).toBe(0);
    expect(existsSync(lockFilePath(data))).toBe(false);
  }, 90_000);
});
