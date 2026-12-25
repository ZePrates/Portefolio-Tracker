import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => join("src", f));

/** A escala está em `styles.css`; tamanhos soltos voltariam a desalinhar as páginas. */
describe("escala tipográfica", () => {
  it.each([
    ["tamanhos em píxeis", /\btext-\[[\d.]+(px|rem)\]/],
    ["tamanhos fora da escala", /\btext-(micro|lg|3xl|5xl)\b/],
  ])("não há %s nos componentes", (_, pattern) => {
    expect(files.filter((f) => pattern.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
