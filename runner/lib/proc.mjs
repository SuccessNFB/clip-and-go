// Exécution de processus externes (ffmpeg, ffprobe, binaires locaux) avec capture stdout/stderr.

import { spawn } from "node:child_process";
import path from "node:path";

export function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env || process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d.toString();
      if (opts.echo) process.stdout.write(d);
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
      if (opts.echo) process.stderr.write(d);
    });
    const timer = opts.timeoutMs
      ? setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {}
        }, opts.timeoutMs)
      : null;
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0 || opts.allowFail) resolve({ code, stdout, stderr });
      else {
        const err = new Error(
          `${path.basename(cmd)} a échoué (code ${code}) : ${stderr.trim().split("\n").slice(-6).join(" | ").slice(0, 700)}`,
        );
        err.stderr = stderr;
        err.stdout = stdout;
        reject(err);
      }
    });
  });
}
