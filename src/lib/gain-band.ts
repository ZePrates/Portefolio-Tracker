/**
 * Faixa entre o valor de mercado e o capital investido num gráfico: geometria
 * pura, em coordenadas de ecrã (o `y` cresce para baixo). Devolve dois
 * caminhos SVG, um com os troços em ganho e outro com os troços em perda,
 * cortados no ponto exato em que as linhas se cruzam.
 */
export interface BandPoint {
  x: number;
  /** `null` quando não há valor nesse dia. */
  y: number | null;
}

interface Pair {
  x: number;
  value: number;
  invested: number;
}

/**
 * Junta as duas linhas por posição. Um valor em falta entre dois conhecidos
 * fica na reta que os une (é assim que a linha é desenhada); antes do primeiro
 * e depois do último não se inventa nada.
 */
function pairUp(value: readonly BandPoint[], invested: readonly BandPoint[]): Pair[] {
  const known = value.flatMap((p, i) => (p.y == null ? [] : [i]));
  const pairs: Pair[] = [];
  let next = 0;
  for (let i = known[0] ?? value.length; i <= (known.at(-1) ?? -1); i++) {
    while (known[next]! < i) next++;
    const p = value[i]!;
    const floor = invested[i]?.y;
    if (floor == null) continue;
    if (p.y != null) {
      pairs.push({ x: p.x, value: p.y, invested: floor });
      continue;
    }
    const a = value[known[next - 1]!]!;
    const b = value[known[next]!]!;
    const t = b.x === a.x ? 0 : (p.x - a.x) / (b.x - a.x);
    pairs.push({ x: p.x, value: a.y! + (b.y! - a.y!) * t, invested: floor });
  }
  return pairs;
}

const n = (v: number) => Number(v.toFixed(2));

function polygon(run: readonly Pair[]): string {
  if (run.length < 2) return "";
  const top = run.map((p) => `${n(p.x)} ${n(p.value)}`);
  const bottom = [...run].reverse().map((p) => `${n(p.x)} ${n(p.invested)}`);
  return `M${[...top, ...bottom].join("L")}Z`;
}

export function gainBandPaths(
  value: readonly BandPoint[],
  invested: readonly BandPoint[],
): { gain: string; loss: string } {
  const out = { gain: "", loss: "" };
  let run: Pair[] = [];
  let sign = 0;
  const close = () => {
    out[sign < 0 ? "loss" : "gain"] += polygon(run);
  };
  for (const p of pairUp(value, invested)) {
    const gap = p.invested - p.value;
    const s = Math.sign(gap);
    const prev = run.at(-1);
    if (prev && s !== 0 && sign !== 0 && s !== sign) {
      const before = prev.invested - prev.value;
      const t = before / (before - gap);
      const y = prev.value + (p.value - prev.value) * t;
      const cross = { x: prev.x + (p.x - prev.x) * t, value: y, invested: y };
      run.push(cross);
      close();
      run = [cross];
    }
    run.push(p);
    if (s !== 0) sign = s;
  }
  close();
  return out;
}

/**
 * Afasta verticalmente duas etiquetas que ficariam sobrepostas, mantendo a
 * ordem e sem sair de `[min, max]`.
 */
export function spreadLabels(
  a: number,
  b: number,
  gap: number,
  min: number,
  max: number,
): [number, number] {
  const flip = a > b;
  let hi = Math.min(a, b);
  let lo = Math.max(a, b);
  const missing = gap - (lo - hi);
  if (missing > 0) {
    hi -= missing / 2;
    lo += missing / 2;
  }
  const shift = Math.max(0, min - hi) || Math.min(0, max - lo);
  hi += shift;
  lo += shift;
  return flip ? [lo, hi] : [hi, lo];
}
