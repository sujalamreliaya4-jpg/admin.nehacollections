// The reference charts use the CSS "ease" curve: cubic-bezier(.25, .1, .25, 1).
export function customerChartEase(progress: number) {
  const x = Math.max(0, Math.min(1, progress));
  if (x === 0 || x === 1) return x;
  const bezier = (t: number, a: number, b: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 20; step++) {
    const t = (low + high) / 2;
    if (bezier(t, .25, .25) < x) low = t;
    else high = t;
  }
  return bezier((low + high) / 2, .1, 1);
}

export function interpolateCustomerSeries(from: number[], to: number[], progress: number) {
  const t = Math.max(0, Math.min(1, progress));
  return to.map((value, index) => {
    if (!from.length || t === 1) return value;
    const position = index * (from.length - 1) / Math.max(1, to.length - 1);
    const left = Math.floor(position);
    const start = from[left] + (from[Math.min(left + 1, from.length - 1)] - from[left]) * (position - left);
    return start + (value - start) * t;
  });
}

export function customerCurve(values: number[], width: number, height: number, type: "natural" | "monotone" = "natural") {
  if (!values.length) return "";
  const y = values.map((value) => height * (1 - value));
  const dx = width / Math.max(1, y.length - 1);
  const slopes = Array<number>(y.length).fill(0);
  if (type === "natural") {
    const second = Array<number>(y.length).fill(0);
    const diagonal: number[] = [];
    const rhs: number[] = [];
    for (let index = 1; index < y.length - 1; index++) {
      const factor = index > 1 ? 1 / diagonal[index - 1] : 0;
      diagonal[index] = 4 - factor;
      rhs[index] = 6 * (y[index + 1] - 2 * y[index] + y[index - 1]) - (index > 1 ? factor * rhs[index - 1] : 0);
    }
    for (let index = y.length - 2; index > 0; index--) second[index] = (rhs[index] - second[index + 1]) / diagonal[index];
    let path = `M0,${y[0]}`;
    for (let index = 0; index < y.length - 1; index++) {
      const delta = y[index + 1] - y[index];
      path += ` C${index * dx + dx / 3},${y[index] + delta / 3 - (2 * second[index] + second[index + 1]) / 18} ${(index + 1) * dx - dx / 3},${y[index + 1] - delta / 3 - (second[index] + 2 * second[index + 1]) / 18} ${(index + 1) * dx},${y[index + 1]}`;
    }
    return path;
  }
  const deltas = y.slice(1).map((value, index) => (value - y[index]) / dx);
  for (let index = 1; index < y.length - 1; index++) {
    const a = deltas[index - 1];
    const b = deltas[index];
    slopes[index] = (Math.sign(a) + Math.sign(b)) * Math.min(Math.abs(a), Math.abs(b), Math.abs((a + b) / 4));
  }
  if (y.length > 1) {
    slopes[0] = y.length === 2 ? deltas[0] : (3 * deltas[0] - slopes[1]) / 2;
    slopes[y.length - 1] = y.length === 2 ? deltas[0] : (3 * deltas[deltas.length - 1] - slopes[y.length - 2]) / 2;
  }
  return y.slice(1).reduce((path, value, index) => `${path} C${index * dx + dx / 3},${y[index] + slopes[index] * dx / 3} ${(index + 1) * dx - dx / 3},${value - slopes[index + 1] * dx / 3} ${(index + 1) * dx},${value}`, `M0,${y[0]}`);
}
