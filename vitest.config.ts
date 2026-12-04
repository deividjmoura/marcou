import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // Ambiente padrão: Node (domínio, servidor, roteadores). Testes de DOM
    // declaram `// @vitest-environment jsdom` no topo do arquivo (G10).
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.ts",
        "src/**/*.test.tsx",
        "src/**/*.d.ts",
        // Arquivos de estilo/tokens não têm execução lógica.
        "src/styles/**",
      ],
      // Pisos reais medidos em 2026-12-04 (G9): linhas 60.46, statements 57.9,
      // funções 54.43, branches 47.32. Ficam ~1,3–1,5 ponto abaixo do medido
      // para não falhar por variação de instrumentação; subir os pisos é meta
      // explícita, nunca reduzir. Abaixo destes valores o CI falha.
      thresholds: {
        lines: 59,
        statements: 56.5,
        functions: 53,
        branches: 46,
      },
    },
  },
});
