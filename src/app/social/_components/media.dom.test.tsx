// @vitest-environment jsdom
import { act } from "react";

// React 19 exige o sinalizador explícito para `act` fora do runner de testes.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element -- stub do next/image para jsdom
    <img src={src} alt={alt} />
  ),
}));

import { PostVisual } from "./media";
import type { SocialPost } from "@/lib/social/types";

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

const BASE: SocialPost = {
  id: "post-1",
  kind: "result",
  author: {
    slug: "rafael",
    displayName: "Rafael",
    category: { slug: "cabelo", label: "Cabelo" },
    city: "Itajaí",
  },
  caption: "Resultado do dia.",
  createdAt: "2026-11-01T12:00:00.000Z",
  media: [],
  metrics: { likes: 4, comments: 1 },
};

describe("PostVisual", () => {
  it("exibe a mídia com o texto alternativo declarado", () => {
    const el = mount(
      <PostVisual
        post={{
          ...BASE,
          media: [{ url: "/demo/a.jpg", alt: "Corte finalizado", aspect: "portrait" }],
        }}
      />,
    );
    const img = el.querySelector("img");
    expect(img?.getAttribute("src")).toBe("/demo/a.jpg");
    expect(img?.getAttribute("alt")).toBe("Corte finalizado");
  });

  it("rotula antes e depois como grupo de comparação", () => {
    const el = mount(
      <PostVisual
        post={{
          ...BASE,
          kind: "before_after",
          beforeAfter: {
            before: { url: "/demo/antes.jpg", alt: "Antes", aspect: "square" },
            after: { url: "/demo/depois.jpg", alt: "Depois", aspect: "square" },
          },
        }}
      />,
    );
    const group = el.querySelector("[role='group'][aria-label='Comparação antes e depois']");
    expect(group).not.toBeNull();
    expect(group?.textContent).toContain("Antes");
    expect(group?.textContent).toContain("Depois");
  });

  it("usa painel editorial decorativo quando a publicação é só de texto", () => {
    const el = mount(<PostVisual post={{ ...BASE, kind: "tip", media: [] }} />);
    expect(el.querySelector("img")).toBeNull();
    const fallback = el.querySelector("figure[aria-hidden='true']");
    expect(fallback).not.toBeNull();
    // Glifo e rótulo do tipo (✳ / Dica), sem inventar imagem.
    expect(fallback?.textContent).toContain("Dica");
    expect(fallback?.textContent).toContain("✳");
  });
});
