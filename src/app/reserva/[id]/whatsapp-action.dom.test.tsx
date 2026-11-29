// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WhatsAppAction } from "@/app/reserva/[id]/whatsapp-action";

/**
 * G10 + G13 — link de WhatsApp validado com DOM real (jsdom).
 *
 * Garante o contrato de acessibilidade e segurança do link: nome acessível,
 * abertura em nova aba sem `opener`, codificação do texto e ausência do botão
 * quando o telefone não é válido (nenhum link `wa.me` inválido é renderizado).
 */

describe("WhatsAppAction (jsdom)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(element: React.ReactElement) {
    act(() => root.render(element));
  }

  it("renderiza link wa.me com rel seguro e nome acessível padrão", () => {
    render(<WhatsAppAction phone="(11) 91234-5678" />);

    const link = container.querySelector("a");
    expect(link).not.toBeNull();
    expect(link?.getAttribute("href")).toBe("https://wa.me/5511912345678");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(link?.getAttribute("aria-label")).toBe("Conversar no WhatsApp");
    expect(link?.textContent).toBe("Conversar no WhatsApp");
  });

  it("codifica a mensagem no parâmetro text e respeita o rótulo customizado", () => {
    render(
      <WhatsAppAction
        phone="+55 47 99999-8888"
        message="Olá, sobre o agendamento de terça?"
        label="Falar com o cliente"
      />,
    );

    const link = container.querySelector("a");
    expect(link?.getAttribute("aria-label")).toBe("Falar com o cliente");
    const url = new URL(String(link?.getAttribute("href")));
    expect(url.origin).toBe("https://wa.me");
    expect(url.pathname).toBe("/5547999998888");
    expect(url.searchParams.get("text")).toBe("Olá, sobre o agendamento de terça?");
  });

  it("não renderiza nada para telefone ausente ou inválido", () => {
    render(<WhatsAppAction phone={null} />);
    expect(container.querySelector("a")).toBeNull();

    render(<WhatsAppAction phone="" />);
    expect(container.querySelector("a")).toBeNull();

    render(<WhatsAppAction phone="0000" />);
    expect(container.querySelector("a")).toBeNull();
  });
});
