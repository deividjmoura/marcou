"use client";

import { useActionState, useId, useState } from "react";
import { clearPostMediaAction, savePostMediaAction } from "./actions";
import styles from "../social.module.css";

/** Mounts only after creating a real owned draft; demo never submits media. */
export function DraftMediaEditor({ postId }: { postId: string }) {
  const [files, setFiles] = useState<File[]>([]);
  const [saved, save, saving] = useActionState(savePostMediaAction, {
    status: "idle" as const,
    message: "",
  });
  const [removed, clear, removing] = useActionState(clearPostMediaAction, {
    status: "idle" as const,
    message: "",
  });
  const id = useId();
  const pending = saving || removing;

  return (
    <section aria-label="Imagens do rascunho" className={styles.formCard}>
      <h2>Imagens do rascunho</h2>
      <p className={styles.hint}>
        Até quatro imagens JPEG, PNG ou WebP, 5 MiB cada, de 240 a 4096 px por lado. O servidor
        inspeciona antes do envio público. Não inclua contato, preço ou dados de cliente.
      </p>
      <form action={save} aria-busy={saving}>
        <input type="hidden" name="postId" value={postId} />
        <fieldset disabled={pending} style={{ border: 0, padding: 0 }}>
          <legend className={styles.label}>Selecionar e substituir imagens</legend>
          <label className={styles.label} htmlFor={`${id}-files`}>
            Arquivos de imagem
          </label>
          <input
            id={`${id}-files`}
            type="file"
            name="images"
            accept="image/jpeg,image/png,image/webp"
            multiple
            required
            style={{ minHeight: 44 }}
            onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
          />
          {files.length === 0 ? <p role="status">Nenhuma nova imagem selecionada.</p> : null}
          {files.map((_, index) => (
            <div className={styles.field} key={index}>
              <label className={styles.label} htmlFor={`${id}-${index}`}>
                Descrição da imagem {index + 1}
              </label>
              <input
                id={`${id}-${index}`}
                name="alt"
                className={styles.input}
                style={{ minHeight: 44 }}
                minLength={6}
                maxLength={160}
                required
              />
            </div>
          ))}
          <button
            className={styles.primaryButton}
            style={{ minHeight: 44 }}
            disabled={pending || files.length < 1 || files.length > 4}
          >
            {saving
              ? "Inspecionando e enviando…"
              : saved.status === "error"
                ? "Tentar envio novamente"
                : "Inspecionar e salvar imagens"}
          </button>
        </fieldset>
        <p role={saved.status === "error" ? "alert" : "status"} aria-live="polite">
          {saved.message}
        </p>
      </form>
      <form action={clear} aria-busy={removing}>
        <input type="hidden" name="postId" value={postId} />
        <button className={styles.ghostButton} style={{ minHeight: 44 }} disabled={pending}>
          {removing ? "Removendo…" : "Remover imagens do rascunho"}
        </button>
        <p role={removed.status === "error" ? "alert" : "status"} aria-live="polite">
          {removed.message}
        </p>
      </form>
    </section>
  );
}
