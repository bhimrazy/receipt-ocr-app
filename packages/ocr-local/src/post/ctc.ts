export type DecodedLine = { text: string; conf: number; minConf: number };

/** The other case of a one-character class, or "" when it has none. */
function otherCase(ch: string): string {
  const lower = ch.toLowerCase();
  const swapped = ch !== lower ? lower : ch.toUpperCase();
  return swapped !== ch ? swapped : "";
}

/**
 * Greedy CTC decoding, ported from SumoOCR's `CTCDecoder`. `spaceBias` multiplies the space
 * class's probability before the argmax (the recogniser drops spaces more often than it invents
 * them). Confidences stay unbiased, but a letter's also counts its other case (C and c look alike)
 * and a space's also counts the blank (a biased space can win a frame at 0.5 or less).
 */
export class CtcDecoder {
  readonly space: number;
  private readonly casePair: Int32Array;

  constructor(
    readonly classes: string[],
    private readonly opts: { blank: number; spaceBias: number },
  ) {
    this.space = classes.at(-1) === " " ? classes.length - 1 : classes.indexOf(" ");
    const index = new Map<string, number>();
    classes.forEach((ch, i) => {
      if (i !== opts.blank) index.set(ch, i);
    });
    this.casePair = Int32Array.from(classes, (ch, i) => {
      if (i === opts.blank || [...ch].length !== 1) return -1;
      const other = otherCase(ch);
      return other ? (index.get(other) ?? -1) : -1;
    });
  }

  /** One line: `probs` is `steps x classes` softmax; frames from `valid` on are padding. */
  decode(probs: Float32Array, steps: number, valid = steps): DecodedLine {
    const n = this.classes.length;
    const { blank, spaceBias } = this.opts;
    const space = this.space;
    let text = "";
    let sum = 0;
    let min = Infinity;
    let count = 0;
    let prev = -1;
    for (let t = 0; t < Math.min(steps, valid); t++) {
      const row = t * n;
      let idx = 0;
      let p = probs[row]!;
      for (let c = 1; c < n; c++) {
        if (probs[row + c]! > p) {
          p = probs[row + c]!;
          idx = c;
        }
      }
      if (spaceBias !== 1 && space >= 0 && probs[row + space]! * spaceBias > p) {
        idx = space;
        p = probs[row + space]!;
      }
      const pair = this.casePair[idx]!;
      if (pair >= 0) p = Math.min(1, p + probs[row + pair]!);
      if (idx === space && space > 0) p = Math.min(1, p + probs[row + blank]!);
      if (idx !== prev && idx !== blank) {
        text += this.classes[idx];
        sum += p;
        if (p < min) min = p;
        count++;
      }
      prev = idx;
    }
    return count ? { text, conf: sum / count, minConf: min } : { text: "", conf: 0, minConf: 0 };
  }
}
