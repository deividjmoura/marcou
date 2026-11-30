import styles from "../social.module.css";
import { DemoTag } from "./atoms";

/**
 * Aviso inequívoco de demonstração (obrigatório no ADR de travas da demo).
 * Fica visível em todas as telas que exibem conteúdo fictício.
 */
export function DemoBanner({ notice, mode }: { notice?: string; mode: "deploy-preview" | "local" }) {
  return (
    <aside className={styles.demoBanner} role="status" aria-label="Aviso de demonstração">
      <DemoTag />
      <span>
        {notice ??
          "Conteúdo demonstrativo do Marcou: pessoas, serviços e imagens são fictícios."}{" "}
        Nada aqui é salvo no banco e a publicação real depende do schema social aprovado.
        {mode === "local" ? " Ambiente local de desenvolvimento." : ""}
      </span>
    </aside>
  );
}
