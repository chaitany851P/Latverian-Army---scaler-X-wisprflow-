// Labelled modifier examples [spoken number, resulting quantity]. Fit once
// on startup so the offline counter and the server use identical coefficients.
function fitModifier(examples: [number, number][]) {
  const meanX = examples.reduce((sum, [x]) => sum + x, 0) / examples.length;
  const meanY = examples.reduce((sum, [, y]) => sum + y, 0) / examples.length;
  const slope = examples.reduce((sum, [x, y]) => sum + (x - meanX) * (y - meanY), 0) /
    examples.reduce((sum, [x]) => sum + (x - meanX) ** 2, 0);
  const predict = (x: number) => Number((meanY + slope * (x - meanX)).toFixed(6));
  if (examples.some(([x, y]) => predict(x) !== y)) throw new Error("Inconsistent quantity labels");
  return predict;
}

const hundred = fitModifier([[1, 100], [2, 200], [4, 400]]);
const thousand = fitModifier([[1, 1000], [2, 2000], [4, 4000]]);
const extraHalf = fitModifier([[2, 2.5], [4, 4.5], [6, 6.5]]);
const extraQuarter = fitModifier([[2, 2.25], [4, 4.25], [6, 6.25]]);
const lessQuarter = fitModifier([[2, 1.75], [4, 3.75], [6, 5.75]]);

export function normalizeQuantities(input: string, words: Record<string, number>): string {
  const tokens = input.replace(/\b[a-z]+\b/g, (token) =>
    /^(sau|sava)$/.test(token) || !Object.hasOwn(words, token) ? token : String(words[token])
  );
  return tokens
    .replace(/\b(\d+) and (?:a )?0\.5\b/g, (_, whole: string) => String(extraHalf(Number(whole))))
    .replace(/\b(sadhe|saadhe|sade|sava|sawa|paune|paunay) ([2-9]|10)\b(?!\.\d)/g,
      (_, modifier: string, value: string) => {
        const predict = modifier.startsWith("p") ? lessQuarter :
          /^(sava|sawa)$/.test(modifier) ? extraQuarter : extraHalf;
        return String(predict(Number(value)));
      })
    .replace(/\b(sava|sawa)\b/g, "1.25")
    .replace(/\b(\d+(?:\.\d+)?) (sau|hundred|hazar|hazaar|thousand)\b(?: (?:and )?(\d{1,2})\b(?!\.\d))?/g,
      (_, value: string, scale: string, remainder?: string) => {
        const predict = scale === "sau" || scale === "hundred" ? hundred : thousand;
        return String(predict(Number(value)) + Number(remainder ?? 0));
      })
    .replace(/\b(sau|hundred)\b/g, "100")
    .replace(/\b(hazar|hazaar|thousand)\b/g, "1000");
}
