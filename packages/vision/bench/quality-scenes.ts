import type { Quad } from "../src/geometry";
import { HEIGHT, WIDTH, renderScene, type Camera, type Light, type RGB, type Scene } from "./scene";

export type Damage = {
  defocus?: number;
  /** Motion blur half-length in px. */
  motion?: number;
  gain?: number;
  glare?: { sigma: number; strength: number };
  /** Ink contrast as a share of a normal receipt's: faded thermal print is about 0.4. */
  ink?: number;
  /** Table tone behind the paper. */
  table?: RGB;
  /** One side of the paper in shadow, the other lit past white: text still reads on both. */
  uneven?: boolean;
  /** Paper width as a share of the frame's. */
  size?: number;
};

/** A receipt on a table with known damage; the paper's corners are `truth.quad`. */
export function qualityScene(damage: Damage, seed: number): Scene {
  const w = WIDTH * (damage.size ?? 0.7);
  const h = HEIGHT * 0.9;
  const x0 = (WIDTH - w) / 2;
  const y0 = (HEIGHT - h) / 2;
  const quad: Quad = [
    { x: x0, y: y0 },
    { x: x0 + w, y: y0 },
    { x: x0 + w, y: y0 + h },
    { x: x0, y: y0 + h },
  ];
  const light: Light = {
    gain: damage.gain ?? 1,
    vignette: 0,
    noise: 2,
    ...(damage.uneven
      ? {
          shadow: {
            kind: "half" as const,
            nx: 1,
            ny: 0,
            offset: WIDTH / 2,
            soft: 120,
            strength: 0.3,
          },
        }
      : {}),
    ...(damage.glare ? { glare: { x: WIDTH / 2, y: HEIGHT / 2, ...damage.glare } } : {}),
  };
  const camera: Camera = {
    defocus: damage.defocus ?? 0,
    ...(damage.motion ? { motion: { dx: 1, dy: 0.3, n: damage.motion } } : {}),
    sample: "area",
    jpeg: true,
  };
  const dark = 238 - 200 * (damage.ink ?? 1);
  return renderScene(
    {
      variant: "quality",
      bg: { kind: "flat", color: damage.table ?? [96, 72, 52] },
      shapes: [],
      papers: [
        {
          quad,
          main: true,
          tone: [238, 236, 230],
          inkColor: [dark, dark, dark],
          ink: 0.9,
          seed,
          bows: [0, 0, 0, 0],
          creases: [],
          curl: 0,
        },
      ],
      occluders: [],
      light,
      camera,
    },
    seed,
  );
}
