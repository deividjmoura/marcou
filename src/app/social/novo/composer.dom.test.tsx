// @vitest-environment jsdom
import { act } from "react";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const createPost = vi.fn();
const setPostStatus = vi.fn();
const savePostMedia = vi.fn();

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
  setPostStatusAction: (...args: unknown[]) => setPostStatus(...args),
}));

vi.mock("./actions", () => ({
  savePostMediaAction: (...args: unknown[]) => savePostMedia(...args),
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
  setPostStatus.mockReset();
  savePostMedia.mockReset();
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
  it("publica uma dica diretamente via createPostAction", async () => {
    createPost.mockResolvedValue({
      ok: true,
      state: { id: "post-1", status: "published" },
    });
    const el = mount(
      <Composer services={SERVICES} authorName="Helena" realMode profileSlug="helena-luz" />,
    );
    typeCaption(el, "Dica prática sobre hidratação entre agendamentos.");
    await act(async () => {
      submitForm(el);
      await Promise.resolve();
    });
    expect(createPost).toHaveBeenCalledWith(
      "tip",
      "Dica prática sobre hidratação entre agendamentos.",
      null,
      null,
      null,
    );
    expect(el.textContent).toContain("Publicação criada");
    expect(el.querySelector("a[href='/social/p/helena-luz']")).not.toBeNull();
  });

  it("exige seleção de serviço para o tipo Serviço", () => {
    const el = mount(
      <Composer services={SERVICES} authorName="Helena" realMode profileSlug="helena-luz" />,
    );
    pickKind(el, "Serviço");
    typeCaption(el, "Divulgação completa do corte feminino autoral.");
    submitForm(el);
    expect(createPost).not.toHaveBeenCalled();
    expect(el.textContent).toContain("Selecione o serviço");
  });
});
