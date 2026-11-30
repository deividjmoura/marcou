// @vitest-environment jsdom
import { act } from "react";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { DemoBanner } from "./demo-banner";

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
});

describe("DemoBanner", () => {
  it("anuncia demonstração com role status e texto padrão", () => {
    const el = mount(<DemoBanner mode="deploy-preview" />);
    const banner = el.querySelector("[role='status']");
    expect(banner).not.toBeNull();
    expect(banner?.getAttribute("aria-label")).toMatch(/demonstração/i);
    expect(banner?.textContent).toMatch(/fictícios/i);
    expect(banner?.textContent).not.toMatch(/Ambiente local/);
  });

  it("marca ambiente local no aviso", () => {
    const el = mount(<DemoBanner mode="local" notice="Aviso customizado da demo." />);
    expect(el.textContent).toContain("Aviso customizado da demo.");
    expect(el.textContent).toMatch(/Ambiente local/);
  });
});
