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

import { CategoryRail, FeedFilters } from "./filters";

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

const CATEGORIES = [
  { slug: "cabelo", label: "Cabelo", count: 3 },
  { slug: "unhas", label: "Unhas", count: 5 },
];

describe("FeedFilters", () => {
  it("marca o filtro ativo com aria-current e mantém o estado na URL", () => {
    const el = mount(<FeedFilters filter="recentes" category={null} categories={CATEGORIES} />);
    const nav = el.querySelector("nav[aria-label='Filtrar publicações']");
    expect(nav).not.toBeNull();

    const links = Array.from(el.querySelectorAll("a"));
    const recentes = links.find((a) => a.textContent === "Recentes")!;
    const paraVoce = links.find((a) => a.textContent === "Para você")!;

    expect(recentes.getAttribute("aria-current")).toBe("true");
    expect(recentes.getAttribute("href")).toBe("/social?filtro=recentes");
    expect(paraVoce.getAttribute("aria-current")).toBeNull();
    expect(paraVoce.getAttribute("href")).toBe("/social");
  });

  it("separa filtros principais de categorias e oferece limpar filtro", () => {
    const el = mount(<FeedFilters filter="para_voce" category="cabelo" categories={CATEGORIES} />);
    const links = Array.from(el.querySelectorAll("a"));

    const cabelo = links.find((a) => a.textContent === "Cabelo")!;
    expect(cabelo.getAttribute("aria-current")).toBe("true");
    expect(cabelo.getAttribute("href")).toBe("/social?categoria=cabelo");

    const clear = links.find((a) => a.textContent === "Limpar filtro")!;
    expect(clear.getAttribute("href")).toBe("/social");

    // Separador decorativo entre os dois grupos de chips.
    expect(el.querySelector("nav > span[aria-hidden='true']")).not.toBeNull();
  });

  it("não mostra separador nem limpar filtro sem categorias ativas", () => {
    const el = mount(<FeedFilters filter="para_voce" category={null} categories={[]} />);
    expect(el.querySelector("nav > span[aria-hidden='true']")).toBeNull();
    expect(el.textContent).not.toContain("Limpar filtro");
  });
});

describe("CategoryRail", () => {
  it("marca a categoria ativa e alterna o link ao clicar na ativa", () => {
    const el = mount(<CategoryRail categories={CATEGORIES} activeCategory="unhas" />);
    const links = Array.from(el.querySelectorAll("a"));

    const unhas = links.find((a) => a.textContent?.includes("Unhas"))!;
    expect(unhas.getAttribute("aria-current")).toBe("true");
    // Clicar na ativa remove o filtro (volta ao feed sem categoria).
    expect(unhas.getAttribute("href")).toBe("/social");
    expect(unhas.textContent).toContain("5");

    const cabelo = links.find((a) => a.textContent?.includes("Cabelo"))!;
    expect(cabelo.getAttribute("aria-current")).toBeNull();
    expect(cabelo.getAttribute("href")).toBe("/social?categoria=cabelo");
  });
});
