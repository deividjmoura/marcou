/**
 * Reconciliação pura de mídia (Issue #84 / PR #199).
 *
 * Compara as referências de mídia no banco (`services.image_path`,
 * `providers.avatar_path`, `providers.cover_path`) com os objetos presentes no
 * bucket `service-images`, identificando órfãos e referências quebradas.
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

export function findBrokenReferences(
  references: Iterable<string | null | undefined>,
  objectNames: Iterable<string | null | undefined>,
): string[] {
  const objects = new Set(normalize(objectNames));
  return normalize(references)
    .filter((reference) => !objects.has(reference))
    .sort();
}

export function findOrphanObjects(
  references: Iterable<string | null | undefined>,
  objectNames: Iterable<string | null | undefined>,
): string[] {
  const refs = new Set(normalize(references));
  return normalize(objectNames)
    .filter((name) => !refs.has(name))
    .sort();
}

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
