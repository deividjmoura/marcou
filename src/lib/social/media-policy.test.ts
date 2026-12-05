import { describe, expect, it } from "vitest";
import { inspectRecognizedText } from "./media-policy";

describe("post OCR text policy", () => {
  it.each([
    "(47) 99999-0000",
    "+55 47 99999 0000",
    "4 7 9 9 9 9 9 0 0 0 0",
    "fale no WhatsApp",
    "a@example.test",
    "wa.me",
    "TELEFONE",
  ])("holds contact text", (text) => {
    expect(inspectRecognizedText(text)).toEqual({ approved: false, reason: "contact_detected" });
  });

  it.each([
    "R$ 90",
    "R $ 90",
    "19,90",
    "19.90",
    "120 reais",
    "$ 50",
    "Preço: 40",
    "a partir de 30",
  ])("holds price", (text) => {
    expect(inspectRecognizedText(text)).toEqual({ approved: false, reason: "price_detected" });
  });

  it.each(["pornografia", "COCAÍNA", "venda de armas", "nazismo"])(
    "holds prohibited text",
    (text) => {
      expect(inspectRecognizedText(text)).toEqual({
        approved: false,
        reason: "prohibited_text",
      });
    },
  );

  it.each(["", "Resultado final do corte", "Antes e depois", "Serviço concluído em 2026"])(
    "allows ordinary text (%s)",
    (text) => {
      expect(inspectRecognizedText(text)).toEqual({ approved: true });
    },
  );

  it("never returns extracted text", () => {
    expect(Object.keys(inspectRecognizedText("(47) 99999-0000"))).toEqual([
      "approved",
      "reason",
    ]);
  });
});
