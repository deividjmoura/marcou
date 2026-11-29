// @vitest-environment jsdom
import { act } from "react";

// React 19 exige o sinalizador explícito para `act` fora do runner de testes.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LikeButton, ShareButton } from "./interactions";

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(node));
  return container;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  vi.restoreAllMocks();
  // @ts-expect-error -- remove o stub entre testes
  delete navigator.clipboard;
  // @ts-expect-error -- remove o stub entre testes
  delete navigator.share;
});

describe("Social · interações", () => {
  it("curte de forma efêmera e sinaliza que não é salvo", () => {
    const el = mount(<LikeButton baseLikes={12} />);
    const button = el.querySelector("button")!;

    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.textContent).toContain("12");
    expect(button.textContent).toContain("não é salvo");
    expect(button.getAttribute("title")).toContain("demonstração");

    act(() => button.click());
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.textContent).toContain("13");

    act(() => button.click());
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.textContent).toContain("12");
  });

  it("copia o link e anuncia no aria-live quando não há Web Share API", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const el = mount(
      <ShareButton title="Rafael no Marcou" text="Corte" url="https://exemplo.test/social/post/1" />,
    );
    const button = el.querySelector("button")!;
    const status = el.querySelector("[role='status']")!;

    await act(async () => {
      button.click();
    });
    await act(async () => {});

    expect(writeText).toHaveBeenCalledWith("https://exemplo.test/social/post/1");
    expect(status.textContent).toContain("Link copiado");
  });

  it("usa navigator.share quando disponível e anuncia sucesso", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: share });

    const el = mount(
      <ShareButton title="Helena no Marcou" url="https://exemplo.test/social/post/2" />,
    );

    await act(async () => {
      el.querySelector("button")!.click();
    });
    await act(async () => {});

    expect(share).toHaveBeenCalledTimes(1);
    expect(el.querySelector("[role='status']")!.textContent).toContain("Compartilhado");
  });

  it("mostra falha quando não há recurso de compartilhamento", async () => {
    const el = mount(<ShareButton title="Sem API" url="https://exemplo.test/social/post/3" />);

    await act(async () => {
      el.querySelector("button")!.click();
    });
    await act(async () => {});

    expect(el.querySelector("[role='status']")!.textContent).toContain("não permite compartilhar");
  });
});
