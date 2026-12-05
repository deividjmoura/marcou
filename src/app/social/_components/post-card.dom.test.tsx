// @vitest-environment jsdom
import { act } from "react";

// React 19 exige o sinalizador explícito para `act` fora do runner de testes.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    scroll,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
    scroll?: boolean;
    [key: string]: unknown;
  }) => {
    void scroll;
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // eslint-disable-next-line @next/next/no-img-element -- stub do next/image para jsdom
    <img src={src} alt={alt} />
  ),
}));

vi.mock("../actions", () => ({
  toggleLikeAction: vi.fn(),
  toggleSaveAction: vi.fn(),
  toggleFollowAction: vi.fn(),
  submitCommentAction: vi.fn(),
  removeCommentAction: vi.fn(),
  reportAction: vi.fn(),
  setMuteAction: vi.fn(),
  toggleBlockAction: vi.fn(),
}));

import { SocialPostCard } from "./post-card";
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

const POST: SocialPost = {
  id: "post-9",
  kind: "result",
  author: {
    slug: "helena",
    displayName: "Helena",
    category: { slug: "unhas", label: "Unhas" },
    city: "Itajaí",
  },
  caption: "Unhas em gel finalizadas hoje.",
  createdAt: "2026-11-02T12:00:00.000Z",
  media: [{ url: "/demo/unhas.jpg", alt: "Unhas em gel", aspect: "square" }],
  service: {
    id: "svc-1",
    name: "Unhas em gel",
    durationMinutes: 90,
    priceCents: 15000,
    bookableProviderSlug: "helena",
  },
  metrics: { likes: 7, comments: 2 },
};

const NOW = new Date("2026-11-03T12:00:00.000Z");

describe("SocialPostCard", () => {
  it("separa cabeçalho, mídia, corpo e ações com hierarquia de links", () => {
    const el = mount(
      <SocialPostCard post={POST} now={NOW} shareUrl="https://exemplo.test/social/post/post-9" />,
    );
    const card = el.querySelector("article");
    expect(card?.getAttribute("aria-label")).toContain("Helena");

    const links = Array.from(el.querySelectorAll("a"));
    const byText = (text: string) => links.find((a) => a.textContent?.trim() === text)!;

    // Autor e mídia levam ao destino; a mídia não entra na ordem de tabulação
    // (o link "Abrir" cobre a mesma ação por teclado).
    expect(byText("Helena").getAttribute("href")).toBe("/social/p/helena");
    const mediaLink = links.find((a) => a.querySelector("img"))!;
    expect(mediaLink.getAttribute("href")).toBe("/social/post/post-9");
    expect(mediaLink.getAttribute("tabindex")).toBe("-1");

    // Agendar é a ação primária do serviço (pré-selecionando ?service=<id>); conhecer o profissional é terciária.
    expect(byText("Agendar").getAttribute("href")).toBe("/p/helena?service=svc-1");
    expect(byText("Abrir").getAttribute("href")).toBe("/social/post/post-9");
    expect(byText("Conhecer o profissional").getAttribute("href")).toBe("/social/p/helena");

    // Legenda e metadados do serviço aparecem no corpo.
    expect(el.textContent).toContain("Unhas em gel finalizadas hoje.");
    expect(el.textContent).toContain("Serviço relacionado");
    expect(el.textContent).toContain("R$ 150,00");
  });

  it("exibe painel textual em publicação sem mídia", () => {
    const el = mount(
      <SocialPostCard
        post={{ ...POST, kind: "tip", media: [], service: null }}
        now={NOW}
        shareUrl="https://exemplo.test/social/post/post-9"
      />,
    );
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector("figure[aria-hidden='true']")?.textContent).toContain("Dica");
    expect(el.textContent).not.toContain("Agendar");
  });
});
