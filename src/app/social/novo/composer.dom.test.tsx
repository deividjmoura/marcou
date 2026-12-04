// @vitest-environment jsdom
import { act } from "react";

// React 19 exige o sinalizador explícito para `act` fora do runner de testes.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const createPost = vi.fn();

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

vi.mock("../actions", () => ({
  createPostAction: (...args: unknown[]) => createPost(...args),
  setPostStatusAction: vi.fn(),
}));

import { Composer } from "./composer";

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
  createPost.mockReset();
});

const SERVICES = [
  { id: "svc-1", name: "Corte feminino", durationMinutes: 60, priceCents: 8000 },
];

function submitForm(el: HTMLElement) {
  const form = el.querySelector("form")!;
  act(() => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

/** O kind padrão (result) exige mídia; os testes selecionam "Dica" primeiro. */
function pickKind(el: HTMLElement, label: string) {
  const button = Array.from(el.querySelectorAll("button")).find((b) =>
    b.textContent?.includes(label),
  )!;
  act(() => button.click());
}

function typeCaption(el: HTMLElement, text: string) {
  const textarea = el.querySelector("textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setValue.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Composer — modo demonstração (default)", () => {
  it("mantém upload de mídia e o aviso de demonstração em edição", () => {
    const el = mount(<Composer services={SERVICES} authorName="Helena" />);
    expect(el.querySelector("input[type='file']")).not.toBeNull();
    expect(el.textContent).toContain("revisão não grava nada");
    expect(el.textContent).toContain("Revisar e publicar");
  });

  it("sem interação com servidor, não chama a ação de criação", async () => {
    const el = mount(<Composer services={SERVICES} authorName="Helena" />);
    pickKind(el, "Dica");
    typeCaption(el, "Legenda de demonstração com mais de doze caracteres.");
    submitForm(el);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(createPost).not.toHaveBeenCalled();
    expect(el.textContent).toContain("nada foi enviado ao servidor");
  });
});

describe("Composer — modo real", () => {
  it("desabilita tipos com mídia e esconde o upload", () => {
    const el = mount(
      <Composer services={SERVICES} authorName="Helena" realMode profileSlug="helena-luz" />,
    );
    const buttons = Array.from(el.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Resultado"),
    );
    expect(buttons.length).toBe(1);
    expect(buttons[0].disabled).toBe(true);
    expect(el.querySelector("input[type='file']")).toBeNull();
    expect(el.textContent).toContain("pipeline de upload");
  });

  it("publica de verdade e confirma com link para o perfil", async () => {
    createPost.mockResolvedValue({ ok: true, state: { postId: "post-1", status: "published" } });
    const el = mount(
      <Composer services={SERVICES} authorName="Helena" realMode profileSlug="helena-luz" />,
    );
    pickKind(el, "Dica");
    typeCaption(el, "Dica real de manutenção publicada pelo profissional.");
    submitForm(el);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(createPost).toHaveBeenCalledWith("tip", "Dica real de manutenção publicada pelo profissional.", null, null);
    expect(el.textContent).toContain("Publicação criada");
    const profileLink = Array.from(el.querySelectorAll("a")).find((a) =>
      a.getAttribute("href")?.includes("/social/p/helena-luz"),
    );
    expect(profileLink).not.toBeNull();
  });

  it("reverte para edição e mostra mensagem acessível quando o servidor recusa", async () => {
    createPost.mockResolvedValue({
      ok: false,
      message: "perfil profissional não encontrado para esta conta",
    });
    const el = mount(
      <Composer services={SERVICES} authorName="Helena" realMode profileSlug={null} />,
    );
    pickKind(el, "Dica");
    typeCaption(el, "Dica real de manutenção publicada pelo profissional.");
    submitForm(el);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(el.querySelector("input[type='file']")).toBeNull();
    const alert = el.querySelector("[role='alert']");
    expect(alert?.textContent).toContain("perfil profissional não encontrado");
    expect(el.textContent).not.toContain("Publicação criada");
  });
});
