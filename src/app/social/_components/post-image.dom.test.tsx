// @vitest-environment jsdom
import { act, type ImgHTMLAttributes } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({
  default: ({ src, alt, onLoad, onError }: ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} onLoad={onLoad} onError={onError} />
  ),
}));

import { PostImage } from "./post-image";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe("post image fallback", () => {
  it("announces load, failure and offers keyboard-native retry without motion", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<PostImage src="/test.webp" alt="Resultado completo" sizes="100vw" />));
    expect(container.textContent).toContain("Carregando");
    act(() => {
      container.querySelector("img")!.dispatchEvent(new Event("error"));
    });
    expect(container.textContent).toContain("Imagem indisponível: Resultado completo");
    const retry = container.querySelector("button")!;
    expect(retry.style.minHeight).toBe("44px");
    act(() => retry.click());
    expect(container.textContent).toContain("Carregando");
    act(() => {
      container.querySelector("img")!.dispatchEvent(new Event("load"));
    });
    expect(container.querySelector("[role=status]")).toBeNull();
    expect(container.querySelector("img")!.alt).toBe("Resultado completo");
  });
});
