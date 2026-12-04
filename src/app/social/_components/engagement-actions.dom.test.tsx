// @vitest-environment jsdom
import { act } from "react";

// React 19 exige o sinalizador explícito para `act` fora do runner de testes.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const likeAction = vi.fn();
const saveAction = vi.fn();
const followAction = vi.fn();
const submitComment = vi.fn();
const removeComment = vi.fn();
const reportAction = vi.fn();
const muteAction = vi.fn();

vi.mock("../actions", () => ({
  toggleLikeAction: (...args: unknown[]) => likeAction(...args),
  toggleSaveAction: (...args: unknown[]) => saveAction(...args),
  toggleFollowAction: (...args: unknown[]) => followAction(...args),
  submitCommentAction: (...args: unknown[]) => submitComment(...args),
  removeCommentAction: (...args: unknown[]) => removeComment(...args),
  reportAction: (...args: unknown[]) => reportAction(...args),
  setMuteAction: (...args: unknown[]) => muteAction(...args),
  toggleBlockAction: vi.fn(),
}));

import {
  CommentSection,
  FollowButton,
  LikeSaveBar,
  SafetyMenu,
} from "./engagement-actions";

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
  vi.clearAllMocks();
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("LikeSaveBar", () => {
  it("curte com otimismo e reconcilia com o contador devolvido pela RPC", async () => {
    likeAction.mockResolvedValue({ ok: true, state: { active: true, likeCount: 8 } });
    const el = mount(
      <LikeSaveBar postId="p1" initialLiked={false} initialLikeCount={7} initialSaved={false} />,
    );
    const like = Array.from(el.querySelectorAll("button") as NodeListOf<HTMLElement>).find((b) =>
      b.textContent?.includes("Curtir"),
    )!;
    expect(like.getAttribute("aria-pressed")).toBe("false");

    act(() => like.click());
    // Otimista antes da reconciliação.
    expect(like.getAttribute("aria-pressed")).toBe("true");
    await flush();

    expect(likeAction).toHaveBeenCalledWith("p1");
    expect(like.getAttribute("aria-pressed")).toBe("true");
    expect(like.textContent).toContain("8");
  });

  it("desfaz a curtida otimista quando a ação falha", async () => {
    likeAction.mockResolvedValue({ ok: false, message: "Entre na sua conta para interagir." });
    const el = mount(
      <LikeSaveBar postId="p1" initialLiked={false} initialLikeCount={7} initialSaved={false} />,
    );
    const like = Array.from(el.querySelectorAll("button") as NodeListOf<HTMLElement>).find((b) =>
      b.textContent?.includes("Curtir"),
    )!;

    act(() => like.click());
    await flush();

    expect(like.getAttribute("aria-pressed")).toBe("false");
    expect(like.textContent).toContain("7");
    const status = el.querySelector("[role='status']");
    expect(status?.textContent).toContain("Entre na sua conta");
  });

  it("salvar alterna aria-pressed com rótulo explícito", async () => {
    saveAction.mockResolvedValue({ ok: true, state: { saved: true } });
    const el = mount(
      <LikeSaveBar postId="p1" initialLiked={false} initialLikeCount={1} initialSaved={false} />,
    );
    const save = Array.from(el.querySelectorAll("button") as NodeListOf<HTMLElement>).find((b) =>
      b.textContent?.includes("Salvar"),
    )!;
    expect(save.getAttribute("aria-pressed")).toBe("false");

    act(() => save.click());
    await flush();

    expect(saveAction).toHaveBeenCalledWith("p1");
    expect(save.getAttribute("aria-pressed")).toBe("true");
    expect(save.textContent).toContain("Salvo");
  });
});

describe("FollowButton", () => {
  it("segue e reconcilia contagem devolvida pela RPC", async () => {
    followAction.mockResolvedValue({
      ok: true,
      state: { following: true, followerCount: 12 },
    });
    const el = mount(
      <FollowButton providerId="prov-1" initialFollowing={false} initialFollowerCount={11} />,
    );
    const button = el.querySelector("button")!;
    expect(button.textContent).toContain("Seguir");
    expect(button.textContent).toContain("11");

    act(() => button.click());
    await flush();

    expect(followAction).toHaveBeenCalledWith("prov-1");
    expect(button.textContent).toContain("Seguindo");
    expect(button.textContent).toContain("12");
  });
});

describe("CommentSection", () => {
  it("publica comentário e reconcilia a contagem", async () => {
    submitComment.mockResolvedValue({
      ok: true,
      state: { commentId: "c-2", commentCount: 2 },
    });
    const el = mount(
      <CommentSection
        postId="p1"
        initialItems={[{ id: "c-1", body: "Primeiro!", authorName: "Ana", mine: false }]}
        initialHasMore={false}
        initialCount={1}
      />,
    );
    const form = el.querySelector("form")!;
    const textarea = form.querySelector("textarea")!;
    const setValue = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    act(() => {
      setValue.call(textarea, "Que trabalho lindo!");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(submitComment).toHaveBeenCalledWith("p1", "Que trabalho lindo!");
    expect(el.textContent).toContain("Que trabalho lindo!");
    expect(el.querySelector("section")?.getAttribute("aria-label")).toContain("Comentários (2)");
  });

  it("só oferece Remover em comentários marcados como meus", async () => {
    removeComment.mockResolvedValue({ ok: true });
    const el = mount(
      <CommentSection
        postId="p1"
        initialItems={[
          { id: "c-1", body: "Meu comentário", authorName: "Você", mine: true },
          { id: "c-2", body: "Comentário alheio", authorName: "Bruno", mine: false },
        ]}
        initialHasMore={false}
        initialCount={2}
      />,
    );
    const removeButtons = Array.from(el.querySelectorAll("li button") as NodeListOf<HTMLElement>);
    expect(removeButtons.length).toBe(1);

    act(() => removeButtons[0].click());
    await flush();

    expect(removeComment).toHaveBeenCalledWith("c-1");
    expect(el.textContent).not.toContain("Meu comentário");
  });

  it("valida corpo vazio sem chamar a ação", async () => {
    const el = mount(
      <CommentSection postId="p1" initialItems={[]} initialHasMore={false} initialCount={0} />,
    );
    const form = el.querySelector("form")!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(submitComment).not.toHaveBeenCalled();
    expect(el.querySelector("[role='status']")?.textContent).toContain(
      "Escreva um comentário",
    );
  });
});

describe("SafetyMenu", () => {
  it("denuncia com motivo normalizado e informa status", async () => {
    reportAction.mockResolvedValue({ ok: true, state: { reportId: "r-1", status: "open" } });
    const el = mount(
      <SafetyMenu providerId="prov-1" reportTargetKind="post" reportTargetId="p1" />,
    );
    const form = el.querySelector("form")!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();

    expect(reportAction).toHaveBeenCalledWith("post", "p1", "spam", "");
    const status = el.querySelector("[role='status']");
    expect(status?.textContent).toContain("Denúncia registrada (open)");
  });

  it("silencia e explica o efeito do bloqueio", async () => {
    muteAction.mockResolvedValue({ ok: true, state: { muted: true } });
    const el = mount(
      <SafetyMenu providerId="prov-1" reportTargetKind="profile" reportTargetId="prov-1" />,
    );
    const mute = Array.from(el.querySelectorAll("button") as NodeListOf<HTMLElement>).find((b) =>
      b.textContent?.includes("Silenciar"),
    )!;
    act(() => mute.click());
    await flush();

    expect(muteAction).toHaveBeenCalledWith("prov-1", true);
    expect(el.querySelector("[role='status']")?.textContent).toContain("silenciado");
  });
});
