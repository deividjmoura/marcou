import "server-only";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";

const require = createRequire(import.meta.url);
let busy = false;

/**
 * Local OCR, Portuguese model (also recognizes Latin text/digits).
 * Own the worker lifecycle, including model initialization: the public factory
 * cannot terminate a worker whose initialization has stalled. stdout/stderr are
 * captured and discarded so native decoder diagnostics cannot leak image text.
 * Protocol is pinned to the installed tesseract.js version and integration-tested.
 */
export async function recognizePostImage(
  bytes: Uint8Array,
): Promise<{ text: string; confidence: number }> {
  if (busy) throw new Error("ocr_busy");
  busy = true;
  let worker: Worker | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const markStopped = () => {
    stopped = true;
  };
  const discardWorkerError = () => undefined;
  try {
    worker = new Worker(require.resolve("tesseract.js/src/worker-script/node/index.js"), {
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    worker.once("exit", markStopped);
    worker.on("error", discardWorkerError);
    worker.stdout.resume();
    worker.stderr.resume();
    const active = worker;
    const operation = (async () => {
      let sequence = 0;
      const send = (action: string, payload: object): Promise<unknown> =>
        new Promise((resolve, reject) => {
          const jobId = String(sequence++);
          const clean = () => {
            active.off("message", onMessage);
            active.off("error", onError);
            active.off("exit", onExit);
          };
          const onError = () => {
            clean();
            reject(new Error("ocr_failed"));
          };
          const onExit = () => {
            clean();
            reject(new Error("ocr_stopped"));
          };
          const onMessage = (message: { jobId: string; status: string; data: unknown }) => {
            if (message.jobId !== jobId || message.status === "progress") return;
            clean();
            if (message.status === "resolve") resolve(message.data);
            else reject(new Error("ocr_failed"));
          };
          active.on("message", onMessage);
          active.once("error", onError);
          active.once("exit", onExit);
          active.postMessage({ workerId: "post-inspection", jobId, action, payload });
        });
      await send("load", { options: { lstmOnly: true, logging: false } });
      const { langPath } = require("@tesseract.js-data/por") as { langPath: string };
      await send("loadLanguage", {
        langs: "por",
        options: { langPath, cacheMethod: "none", gzip: true, lstmOnly: true },
      });
      await send("initialize", { langs: "por", oem: 1, config: {} });
      await send("setParameters", { params: { tessedit_pageseg_mode: "11" } });
      const data = (await send("recognize", {
        image: bytes,
        options: {},
        output: { text: true },
      })) as { text?: unknown; confidence?: unknown };
      if (
        typeof data.text !== "string" ||
        data.text.length > 80_000 ||
        typeof data.confidence !== "number"
      ) {
        throw new Error("ocr_invalid");
      }
      return { text: data.text, confidence: data.confidence };
    })();
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("ocr_timeout")), 20_000);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (!worker) {
      busy = false;
    } else {
      const active = worker;
      let shutdownTimer: ReturnType<typeof setTimeout> | undefined;
      const release = () => {
        active.off("exit", markStopped);
        active.off("error", discardWorkerError);
        busy = false;
      };
      try {
        await Promise.race([
          active.terminate(),
          new Promise<never>((_, reject) => {
            shutdownTimer = setTimeout(() => reject(new Error("ocr_shutdown_failed")), 1_000);
          }),
        ]);
        release();
      } catch {
        // Do NOT admit a new worker until the old one is confirmed stopped.
        if (stopped) release();
        else active.once("exit", release);
        throw new Error("ocr_shutdown_failed");
      } finally {
        if (shutdownTimer) clearTimeout(shutdownTimer);
      }
    }
  }
}
