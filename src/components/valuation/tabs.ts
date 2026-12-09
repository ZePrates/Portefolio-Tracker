// Fora de valuation-view.tsx: a rota lê estes separadores no validateSearch, que
// fica no bundle de entrada; importá-los do componente arrastava toda a análise.
export const VALUATION_TABS = [
  "resumo",
  "valor",
  "saude",
  "gestao",
  "reit",
  "macro",
  "contas",
  "noticias",
] as const;
export type ValuationTab = (typeof VALUATION_TABS)[number];
