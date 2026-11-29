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
      // Pisos reais medidos em 2026-11-29 (G9): linhas 59.45, statements 56.73,
      // funções 53.81, branches 46.35. Ficam ~1 ponto abaixo do medido para não
      // falhar por variação de instrumentação; subir os pisos é meta explícita,
      // nunca reduzir. Abaixo destes valores o CI falha.
      thresholds: {
        lines: 58,
        statements: 55,
        functions: 52,
        branches: 45,
      },
    },
  },
});
