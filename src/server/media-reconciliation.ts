/**
 * Reconciliação de mídia (Issue #84).
 *
 * Garantia de consistência entre as referências de mídia no banco
 * (`services.image_path`, `providers.avatar_path`, `providers.cover_path`) e
 * os objetos do bucket `service-images`:
 *
 * - **referência quebrada**: caminho referenciado no banco sem objeto no
 *   Storage (ex.: objeto apagado por fora do pipeline);
 * - **órfão**: objeto no Storage sem referência no banco (ex.: falha de
 *   cleanup após substituição/remoção).
 *
 * A pipeline de upload/remoção (`src/server/media.ts`) já garante que falhas
 * de cleanup nunca produzam referência quebrada — a referência é
 * atualizada/removida antes da tentativa de apagar o objeto. A reconciliação
 * detecta os resíduos (órfãos) e qualquer referência quebrada introduzida por
 * operações fora do pipeline, orientando a limpeza corretiva.
 *
 * A lógica é pura e independente de Supabase para que possa ser testada em
 * unidade e reutilizada por harnesses de integração e, no futuro, por um
 * endpoint/script operacional.
 */

export interface MediaReconciliationReport {
  /** Objetos no Storage sem referência no banco. */
  orphans: string[];
  /** Referências no banco sem objeto no Storage. */
  brokenReferences: string[];
  /** true quando não há órfãos nem referências quebradas. */
  consistent: boolean;
}

function normalize(values: Iterable<string | null | undefined>): string[] {
  const set = new Set<string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) set.add(trimmed);
  }
  return [...set];
}

/** Referências no banco sem objeto correspondente no Storage. */
export function findBrokenReferences(
  references: Iterable<string | null | undefined>,
  objectNames: Iterable<string | null | undefined>,
): string[] {
  const objects = new Set(normalize(objectNames));
  return normalize(references)
    .filter((reference) => !objects.has(reference))
    .sort();
}

/** Objetos no Storage sem referência correspondente no banco. */
export function findOrphanObjects(
  references: Iterable<string | null | undefined>,
  objectNames: Iterable<string | null | undefined>,
): string[] {
  const refs = new Set(normalize(references));
  return normalize(objectNames)
    .filter((name) => !refs.has(name))
    .sort();
}

/** Relatório completo de consistência de mídia. */
export function reconcileMedia(
  references: Iterable<string | null | undefined>,
  objectNames: Iterable<string | null | undefined>,
): MediaReconciliationReport {
  const orphans = findOrphanObjects(references, objectNames);
  const brokenReferences = findBrokenReferences(references, objectNames);
  return {
    orphans,
    brokenReferences,
    consistent: orphans.length === 0 && brokenReferences.length === 0,
  };
}
