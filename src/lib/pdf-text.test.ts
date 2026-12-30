import { describe, expect, it } from "vitest";
import { linesFromItems } from "./pdf-text";

describe("linhas de um PDF", () => {
  it("lê de cima para baixo e da esquerda para a direita, seja qual for a ordem interna", () => {
    expect(
      linesFromItems([
        { str: "Valor €", x: 137, y: 477 },
        { str: " ", x: 171, y: 477 },
        { str: "2,00", x: 196, y: 477.4 },
        { str: "10.03.2026", x: 154, y: 535.9 },
        { str: "-", x: 139, y: 536.7 },
      ]),
    ).toEqual(["- 10.03.2026", "Valor € 2,00"]);
  });
});
