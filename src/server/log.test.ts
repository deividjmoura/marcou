import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { errorSummary, logError, logEvent, redactFields } from "./log";

function capture() {
  const lines: string[] = [];
  return {
    lines,
    sink: {
      info: (line: string) => lines.push(line),
      warn: (line: string) => lines.push(line),
      error: (line: string) => lines.push(line),
    },
  };
}

describe("redactFields", () => {
  it("redige chaves sensíveis sem alterar campos operacionais", () => {
    const safe = redactFields({
      bucket: "auth.login",
      limit: 10,
      email: "pessoa@exemplo.com",
      authorization: "Bearer abc",
      subject_hash: "deadbeef",
      nested: { phone: "11999999999", code: "PGRST001" },
    });

    expect(safe.bucket).toBe("auth.login");
    expect(safe.limit).toBe(10);
    expect(safe.email).toBe("[redacted]");
    expect(safe.authorization).toBe("[redacted]");
    expect(safe.subject_hash).toBe("[redacted]");
    expect(safe.nested).toEqual({ phone: "[redacted]", code: "PGRST001" });
  });

  it("trunca strings longas para não despejar payloads no log", () => {
    const safe = redactFields({ detail: "x".repeat(500) });
    expect(String(safe.detail)).toHaveLength(201);
    expect(String(safe.detail).endsWith("…")).toBe(true);
  });
});

describe("errorSummary", () => {
  it("não expõe a mensagem do erro", () => {
    const summary = errorSummary(new Error("falha com token=abc123"));
    expect(summary).toEqual({ errorName: "Error" });
    expect(JSON.stringify(summary)).not.toContain("abc123");
  });

  it("preserva apenas o digest quando existir", () => {
    const error = Object.assign(new Error("boom"), { digest: "12345" });
    expect(errorSummary(error)).toEqual({ errorName: "Error", digest: "12345" });
  });

  it("descreve valores que não são Error sem serializar o conteúdo", () => {
    expect(errorSummary("string solta")).toEqual({ errorName: "string" });
    expect(errorSummary(undefined)).toEqual({ errorName: "undefined" });
  });
});

describe("logEvent", () => {
  it("emite uma linha JSON com ts, level, event e campos redigidos", () => {
    const { lines, sink } = capture();
    logEvent("warn", "rate_limit_blocked", { bucket: "auth.login", email: "a@b.c" }, sink);

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]);
    expect(parsed.level).toBe("warn");
    expect(parsed.event).toBe("rate_limit_blocked");
    expect(parsed.bucket).toBe("auth.login");
    expect(parsed.email).toBe("[redacted]");
    expect(Number.isNaN(Date.parse(parsed.ts))).toBe(false);
  });

  it("logError nunca vaza a mensagem original", () => {
    const { lines, sink } = capture();
    const error = new Error("senha do usuário a@b.c");
    const spy = vi.spyOn(console, "error").mockImplementation((line: string) => {
      sink.error(line);
    });

    logError("cron_failed", error, { job: "reminders" });

    spy.mockRestore();
    const joined = lines.join("\n");
    expect(joined).toContain("cron_failed");
    expect(joined).toContain('"errorName":"Error"');
    expect(joined).not.toContain("senha do usuário");
  });
});
