import { defineConfig } from "vitest/config";

// Separado do vite.config.ts de propósito: o plugin do TanStack Start troca o corpo
// das server functions por chamadas HTTP, e assim não se conseguiam testar. Os testes
// só precisam do atalho "@". (De caminho, arrancam mais depressa.)
export default defineConfig({
  resolve: { alias: { "@": `${process.cwd()}/src` } },
  test: { include: ["src/**/*.test.{ts,tsx}", "supabase/**/*.test.ts"] },
});
