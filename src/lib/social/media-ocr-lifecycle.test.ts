import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const workers = vi.hoisted(() => ({ instances: [] as unknown[] }));

vi.mock("node:worker_threads", () => ({
  Worker: class extends EventEmitter {
    stdout = { resume: vi.fn() };
    stderr = { resume: vi.fn() };
    postMessage = vi.fn();
    terminate = vi.fn(async () => { this.emit("exit", 1); return 1; });
    constructor() {
      super();
      workers.instances.push(this);
    }
  },
}));

import { recognizePostImage } from "./media-ocr";

type TestWorker = EventEmitter & {
  stdout: { resume: ReturnType<typeof vi.fn> };
  stderr: { resume: ReturnType<typeof vi.fn> };
  postMessage: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
};
const worker = () => workers.instances.at(-1) as TestWorker;
const bytes = new Uint8Array([1, 2, 3]);

async function reply(data: unknown = {}, status = "resolve") {
  const active = worker();
  const packet = active.postMessage.mock.lastCall![0];
  active.emit("message", { ...packet, status, data });
  // Drain promises until the next protocol phase has installed its handlers.
  await Promise.resolve();
  await Promise.resolve();
}

async function initialize() {
  for (let phase = 0; phase < 4; phase++) await reply();
}

beforeEach(() => {
  workers.instances = [];
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); });

describe("OCR worker lifecycle, no external runtime service", () => {
  it("bounds initialization time, terminates worker and admits a subsequent retry", async () => {
    const pending = recognizePostImage(bytes);
    const outcome = expect(pending).rejects.toThrow("ocr_timeout");
    expect(worker().postMessage.mock.lastCall![0].action).toBe("load");
    await vi.advanceTimersByTimeAsync(20_000);
    await outcome;
    expect(worker().terminate).toHaveBeenCalledOnce();
    expect(worker().stdout.resume).toHaveBeenCalledOnce();
    expect(worker().stderr.resume).toHaveBeenCalledOnce();

    const retry = recognizePostImage(bytes);
    const retryOutcome = expect(retry).rejects.toThrow("ocr_failed");
    await reply("private native diagnostic", "reject");
    await retryOutcome;
    expect(workers.instances).toHaveLength(2);
  });

  it("does not start another worker while an inspection is in progress", async () => {
    const pending = recognizePostImage(bytes);
    const outcome = expect(pending).rejects.toThrow("ocr_failed");
    await expect(recognizePostImage(bytes)).rejects.toThrow("ocr_busy");
    expect(workers.instances).toHaveLength(1);
    await reply("private native diagnostic", "reject");
    await outcome;
  });

  it("uses locally installed model, disables cache/logging and returns only recognition data", async () => {
    const pending = recognizePostImage(bytes);
    const active = worker();
    expect(active.postMessage.mock.calls[0][0].payload.options.logging).toBe(false);
    await initialize();
    const language = active.postMessage.mock.calls[1][0].payload;
    expect(language.options.langPath).not.toMatch(/^https?:/);
    expect(language.options.cacheMethod).toBe("none");
    expect(active.postMessage.mock.lastCall![0]).toMatchObject({ action: "recognize", payload: { image: bytes, output: { text: true } } });
    await reply({ text: "Corte finalizado", confidence: 92, ignored: "not exposed" });
    await expect(pending).resolves.toEqual({ text: "Corte finalizado", confidence: 92 });
    expect(active.terminate).toHaveBeenCalledOnce();
    expect(active.listenerCount("message")).toBe(0);
    expect(active.listenerCount("error")).toBe(0);
  });

  it.each(["error", "exit"])("holds on worker %s without forwarding diagnostics", async (event) => {
    const pending = recognizePostImage(bytes);
    const outcome = expect(pending).rejects.toThrow(event === "error" ? "ocr_failed" : "ocr_stopped");
    worker().emit(event, new Error("private worker data"));
    await outcome;
    expect(worker().terminate).toHaveBeenCalledOnce();
  });

  it("does not allow progress or an unrelated job to bypass timeout", async () => {
    const pending = recognizePostImage(bytes);
    const outcome = expect(pending).rejects.toThrow("ocr_timeout");
    const active = worker();
    active.emit("message", { jobId: "other-job", status: "resolve", data: {} });
    await reply({}, "progress");
    expect(active.postMessage).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(20_000);
    await outcome;
  });

  it.each([{ text: 12, confidence: 90 }, { text: "a".repeat(80_001), confidence: 90 }, { text: "test" }])("rejects malformed/oversized recognition output", async (data) => {
    const pending = recognizePostImage(bytes);
    const outcome = expect(pending).rejects.toThrow("ocr_invalid");
    await initialize();
    await reply(data);
    await outcome;
    expect(worker().terminate).toHaveBeenCalledOnce();
  });

  it("sanitizes termination failure and quarantines admission until confirmed exit", async () => {
    const pending = recognizePostImage(bytes);
    const outcome = expect(pending).rejects.toThrow("ocr_shutdown_failed");
    const active = worker();
    active.terminate.mockRejectedValueOnce(new Error("private termination diagnostic"));
    await reply("private initialization diagnostic", "reject");
    await outcome;
    await expect(recognizePostImage(bytes)).rejects.toThrow("ocr_busy");
    expect(workers.instances).toHaveLength(1);
    // A late worker failure must not turn into an unhandled raw diagnostic.
    expect(() => active.emit("error", new Error("private late diagnostic"))).not.toThrow();
    active.emit("exit", 1);
    const retry = recognizePostImage(bytes);
    const retryOutcome = expect(retry).rejects.toThrow("ocr_failed");
    await reply("private retry diagnostic", "reject");
    await retryOutcome;
    expect(workers.instances).toHaveLength(2);
  });

  it("bounds shutdown time without admitting an unbounded replacement worker", async () => {
    const pending = recognizePostImage(bytes);
    const outcome = expect(pending).rejects.toThrow("ocr_shutdown_failed");
    const active = worker();
    active.terminate.mockReturnValueOnce(new Promise(() => undefined));
    await reply("private initialization diagnostic", "reject");
    await vi.advanceTimersByTimeAsync(1_000);
    await outcome;
    await expect(recognizePostImage(bytes)).rejects.toThrow("ocr_busy");
    active.emit("exit", 1);
    expect(active.listenerCount("message")).toBe(0);
    expect(active.listenerCount("error")).toBe(0);
  });
});
