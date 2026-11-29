import { describe, expect, it, vi } from "vitest";
import { shareFeedback, shareOrCopy, type ShareTarget } from "@/lib/social/share";

const target: ShareTarget = {
  title: "Rafael Barbearia no Marcou",
  text: "Fade baixo com acabamento na navalha.",
  url: "https://marcoou.netlify.app/social/post/demo_post_corte_01",
};

describe("social/share", () => {
  it("usa a Web Share API quando disponível", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const copy = vi.fn();

    const outcome = await shareOrCopy(target, { share, copy });

    expect(outcome).toEqual({ status: "shared" });
    expect(share).toHaveBeenCalledWith(target);
    expect(copy).not.toHaveBeenCalled();
  });

  it("copia o link quando não há Web Share API", async () => {
    const copy = vi.fn().mockResolvedValue(undefined);

    const outcome = await shareOrCopy(target, { copy });

    expect(outcome).toEqual({ status: "copied" });
    expect(copy).toHaveBeenCalledWith(target.url);
  });

  it("trata cancelamento do usuário como cancelamento, sem forçar cópia", async () => {
    const abort = Object.assign(new Error("cancelado"), { name: "AbortError" });
    const share = vi.fn().mockRejectedValue(abort);
    const copy = vi.fn();

    const outcome = await shareOrCopy(target, { share, copy });

    expect(outcome).toEqual({ status: "cancelled" });
    expect(copy).not.toHaveBeenCalled();
  });

  it("cai no fallback de cópia quando a Web Share API falha de verdade", async () => {
    const share = vi.fn().mockRejectedValue(new Error("not allowed"));
    const copy = vi.fn().mockResolvedValue(undefined);

    const outcome = await shareOrCopy(target, { share, copy });

    expect(outcome).toEqual({ status: "copied" });
  });

  it("informa falha quando a cópia é bloqueada", async () => {
    const copy = vi.fn().mockRejectedValue(new Error("denied"));

    const outcome = await shareOrCopy(target, { copy });

    expect(outcome).toEqual({ status: "failed", reason: "copy_blocked" });
  });

  it("informa indisponibilidade quando não existe nenhum recurso", async () => {
    const outcome = await shareOrCopy(target, {});
    expect(outcome).toEqual({ status: "failed", reason: "unavailable" });
  });

  it("devolve mensagem acessível para cada resultado", () => {
    expect(shareFeedback({ status: "shared" })).toBe("Compartilhado.");
    expect(shareFeedback({ status: "copied" })).toContain("Link copiado");
    expect(shareFeedback({ status: "cancelled" })).toContain("cancelado");
    expect(shareFeedback({ status: "failed", reason: "copy_blocked" })).toContain(
      "Não foi possível copiar",
    );
    expect(shareFeedback({ status: "failed", reason: "unavailable" })).toContain(
      "não permite compartilhar",
    );
  });
});
