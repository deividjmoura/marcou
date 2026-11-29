// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "./theme-provider";
import { ThemeSwitcher } from "./theme-switcher";

/**
 * G10 — primeiro teste de componente com DOM real (jsdom).
 *
 * Cobre o que `renderToStaticMarkup` não vê: o `select` acessível, a troca de
 * tema por evento de usuário e a persistência em cookie/documentElement.
 */

function stubMatchMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches,
      media: "(prefers-color-scheme: dark)",
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      addListener: (listener: () => void) => listeners.add(listener),
      removeListener: (listener: () => void) => listeners.delete(listener),
      dispatchEvent: () => false,
    })),
  );
}

describe("ThemeSwitcher (jsdom)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    document.cookie = "marcou-theme=; Max-Age=0; Path=/";
    delete document.documentElement.dataset.themeMode;
    stubMatchMedia(false);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function render(initialMode: "light" | "dark" | "system") {
    act(() => {
      root.render(
        <ThemeProvider initialMode={initialMode}>
          <ThemeSwitcher />
        </ThemeProvider>,
      );
    });
    const select = container.querySelector("select");
    if (!select) throw new Error("select não renderizado");
    return select;
  }

  it("expõe um select com nome acessível e as três opções de tema", () => {
    const select = render("system");

    expect(select.getAttribute("aria-label")).toBe("Tema da interface");
    expect([...select.options].map((option) => option.value)).toEqual([
      "system",
      "light",
      "dark",
    ]);
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Automático",
      "Claro",
      "Escuro",
    ]);
    // O rótulo visível está associado ao controle.
    expect(container.querySelector("label")?.textContent).toContain("Tema");
  });

  it("aplica o tema inicial resolvido para o sistema (claro)", () => {
    render("system");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.themeMode).toBe("system");
    expect(document.cookie).toContain("marcou-theme=system");
  });

  it("troca para escuro por interação, refletindo no DOM e no cookie", () => {
    const select = render("light");
    expect(document.documentElement.dataset.theme).toBe("light");

    act(() => {
      select.value = "dark";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themeMode).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(document.cookie).toContain("marcou-theme=dark");
  });

  it("respeita a preferência do sistema quando o modo é automático e o sistema é escuro", () => {
    stubMatchMedia(true);
    render("system");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.themeMode).toBe("system");
  });
});
