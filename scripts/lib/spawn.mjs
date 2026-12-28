import { spawn } from "node:child_process";

/**
 * One command to run: what to execute, what to feed it, where and for how long.
 * @typedef {object} SpawnCall
 * @property {string} command
 * @property {string[]} args
 * @property {string} input Written to the command's stdin.
 * @property {NodeJS.ProcessEnv} env
 * @property {string} cwd
 * @property {number} timeoutMs
 * @property {AbortSignal} [signal]
 */

/**
 * @typedef {object} SpawnResult
 * @property {string} stdout
 */

/**
 * Runs a command; `spawnRun` is the real one.
 * @typedef {(call: SpawnCall) => Promise<SpawnResult>} SpawnRunner
 */

/**
 * What a run that failed carries besides the error message.
 * @typedef {Error & { stdout: string }} SpawnFailure
 */

/**
 * @param {import("node:child_process").ChildProcess} child
 * @returns {void}
 */
function killGroup(child) {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

/**
 * Runs a command with `input` on stdin; resolves with its stdout. The command
 * leads its own process group, killed when the command ends, when the timeout
 * passes and when `signal` aborts. A process that left the group survives, and
 * delays the result until the timeout at most. A rejection is a `SpawnFailure`,
 * except when the command does not start.
 * @param {SpawnCall} call
 * @returns {Promise<SpawnResult>}
 */
export function spawnRun({
  command,
  args,
  input,
  env,
  cwd,
  timeoutMs,
  signal,
}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    /** @type {Buffer[]} */
    const out = [];
    /** @type {Buffer[]} */
    const err = [];
    /** @type {string | undefined} */
    let stopped;
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      child.stdout.destroy();
      child.stderr.destroy();
      const stdout = Buffer.concat(out).toString("utf8");
      if (child.exitCode === 0) return resolve({ stdout });
      const tail = Buffer.concat(err).toString("utf8").trim().slice(-400);
      const reason =
        stopped ?? `exited with ${child.exitCode ?? child.signalCode}`;
      /** @type {SpawnFailure} */
      const failure = Object.assign(
        new Error(`${command} ${reason}: ${tail}`),
        { stdout },
      );
      reject(failure);
    };
    /** @param {string} reason */
    const stop = (reason) => {
      if (child.exitCode !== null || child.signalCode !== null) return finish();
      stopped = reason;
      killGroup(child);
    };
    const onAbort = () => stop("was interrupted");
    const timer = setTimeout(
      () => stop(`timed out after ${timeoutMs} ms`),
      timeoutMs,
    );
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on(
      "data",
      /** @param {Buffer} chunk */ (chunk) => out.push(chunk),
    );
    child.stderr.on(
      "data",
      /** @param {Buffer} chunk */ (chunk) => err.push(chunk),
    );
    child.on("error", reject);
    child.on("exit", () => {
      killGroup(child);
      if (stopped) finish();
    });
    child.on("close", finish);
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}
