import { describe, expect, it } from "vitest";
import { gainBandPaths, spreadLabels } from "./gain-band";

const pts = (...ys: Array<number | null>) => ys.map((y, i) => ({ x: i * 10, y }));

describe("gainBandPaths", () => {
  it("só tem faixa de ganho quando o valor está sempre acima (y menor)", () => {
    const { gain, loss } = gainBandPaths(pts(10, 5), pts(20, 20));
    expect(gain).toBe("M0 10L10 5L10 20L0 20Z");
    expect(loss).toBe("");
  });

  it("só tem faixa de perda quando o valor está sempre abaixo", () => {
    const { gain, loss } = gainBandPaths(pts(30, 25), pts(20, 20));
    expect(gain).toBe("");
    expect(loss).toBe("M0 30L10 25L10 20L0 20Z");
  });

  it("corta a faixa no ponto em que as linhas se cruzam", () => {
    const { gain, loss } = gainBandPaths(pts(10, 30), pts(20, 20));
    expect(gain).toBe("M0 10L5 20L5 20L0 20Z");
    expect(loss).toBe("M5 20L10 30L10 20L5 20Z");
  });

  it("começar em zero não troca o ganho pela perda", () => {
    const { gain, loss } = gainBandPaths(pts(20, 30), pts(20, 20));
    expect(gain).toBe("");
    expect(loss).toBe("M0 20L10 30L10 20L0 20Z");
  });

  it("um dia sem valor fica na reta entre os vizinhos", () => {
    const { gain } = gainBandPaths(pts(10, null, 0), pts(20, 18, 16));
    expect(gain).toBe("M0 10L10 5L20 0L20 16L10 18L0 20Z");
  });

  it("não inventa valor antes do primeiro nem depois do último", () => {
    const { gain } = gainBandPaths(pts(null, 10, 5, null), pts(20, 20, 20, 20));
    expect(gain).toBe("M10 10L20 5L20 20L10 20Z");
  });

  it("aguenta séries vazias, sem valores ou com um só ponto", () => {
    const none = { gain: "", loss: "" };
    expect(gainBandPaths([], [])).toEqual(none);
    expect(gainBandPaths(pts(null, null), pts(1, 2))).toEqual(none);
    expect(gainBandPaths(pts(5), pts(9))).toEqual(none);
  });
});

describe("spreadLabels", () => {
  it("não mexe em etiquetas já afastadas", () => {
    expect(spreadLabels(20, 80, 30, 0, 200)).toEqual([20, 80]);
  });

  it("afasta as sobrepostas e mantém a ordem", () => {
    expect(spreadLabels(50, 52, 30, 0, 200)).toEqual([36, 66]);
    expect(spreadLabels(52, 50, 30, 0, 200)).toEqual([66, 36]);
  });

  it("não sai do gráfico", () => {
    expect(spreadLabels(2, 4, 30, 10, 200)).toEqual([10, 40]);
    expect(spreadLabels(198, 199, 30, 10, 200)).toEqual([170, 200]);
  });
});
