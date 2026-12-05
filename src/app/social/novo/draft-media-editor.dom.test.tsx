// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({
  savePostMediaAction: vi.fn(),
  clearPostMediaAction: vi.fn(),
}));

import { DraftMediaEditor } from "./draft-media-editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe("draft media editor accessibility contract", () => {
  it("has labeled keyboard-native fields, empty state and >=44px controls", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<DraftMediaEditor postId="draft-id" />));
    expect(container.textContent).toContain("Nenhuma nova imagem");
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    expect(container.querySelector(`label[for='${input.id}']`)).not.toBeNull();
    expect(container.querySelector<HTMLButtonElement>("button")!.disabled).toBe(true);
    for (const button of container.querySelectorAll("button")) {
      expect(button.style.minHeight).toBe("44px");
    }
    expect(container.querySelectorAll("[aria-live=polite]").length).toBe(2);
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new File(["data"], "image.png", { type: "image/png" })],
    });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const alternative = container.querySelector<HTMLInputElement>("input[name=alt]")!;
    expect(alternative.required).toBe(true);
    expect(alternative.minLength).toBe(6);
    expect(container.querySelector(`label[for='${alternative.id}']`)).not.toBeNull();
    expect(container.querySelector<HTMLButtonElement>("button")!.disabled).toBe(false);
  });
});
