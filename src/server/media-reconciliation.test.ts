import { describe, expect, it } from "vitest";
import {
  findBrokenReferences,
  findOrphanObjects,
  reconcileMedia,
} from "./media-reconciliation";

describe("media-reconciliation: garantia de consistência de mídia (#84)", () => {
  const references = [
    "providers/provider-a/services/service-1/aaaa1111-1111-4111-8111-111111111111.png",
    "providers/provider-a/avatar/bbbb2222-2222-4222-8222-222222222222.jpg",
    "providers/provider-a/cover/cccc3333-3333-4333-8333-333333333333.webp",
  ];

  it("reporta estado consistente quando todas as referências têm objeto", () => {
    const report = reconcileMedia(references, references);

    expect(report.orphans).toEqual([]);
    expect(report.brokenReferences).toEqual([]);
    expect(report.consistent).toBe(true);
  });

  it("detecta objeto órfão (no Storage sem referência no banco)", () => {
    const orphan = "providers/provider-a/services/service-1/dddd4444-4444-4444-8444-444444444444.png";

    const orphans = findOrphanObjects(references, [...references, orphan]);

    expect(orphans).toEqual([orphan]);
  });

  it("detecta referência quebrada (no banco sem objeto no Storage)", () => {
    const [broken] = references;

    const brokenReferences = findBrokenReferences(
      references,
      references.filter((reference) => reference !== broken),
    );

    expect(brokenReferences).toEqual([broken]);
  });

  it("ignora null, vazio e duplicatas dos dois lados", () => {
    const report = reconcileMedia(
      [...references, null, "", "   ", references[0]],
      [...references, null, "", references[1]],
    );

    expect(report.consistent).toBe(true);
  });

  it("ordena órfãos e referências quebradas de forma estável", () => {
    const orphans = findOrphanObjects(
      [],
      [
        "providers/p/cover/zzzz9999-9999-4999-8999-999999999999.webp",
        "providers/p/avatar/aaaa1111-1111-4111-8111-111111111111.jpg",
      ],
    );

    expect(orphans).toEqual([
      "providers/p/avatar/aaaa1111-1111-4111-8111-111111111111.jpg",
      "providers/p/cover/zzzz9999-9999-4999-8999-999999999999.webp",
    ]);
  });

  it("reconhece estado inconsistente quando há resíduos dos dois tipos", () => {
    const report = reconcileMedia(
      references,
      references.slice(1),
    );

    expect(report.consistent).toBe(false);
    expect(report.brokenReferences).toEqual([references[0]]);
    expect(report.orphans).toEqual([]);
  });
});
