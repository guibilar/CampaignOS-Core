// Pure, framework-free dice roll: `count` independent uniform draws from
// 1..sides, in rolled order. This is deliberately generic (no
// notion of success) — a plugin's roll kind reads these raw results rather than this function computing them.
//
// By default each die is drawn from the Web Crypto API (globalThis.crypto),
// a CSPRNG-backed source available in both Node and the browser without
// pulling in the node:crypto built-in — that import gets externalized (and
// throws on use) when this module reaches a browser bundle. Rejection
// sampling over a Uint32 keeps the draw free of modulo/float bias, the same
// guarantee node:crypto's randomInt gave.
//
// `rng` stays injectable so tests can pin the sequence with a deterministic
// function returning a float in [0, 1); when supplied it is scaled the old
// way (`Math.floor(rng() * sides) + 1`). Production callers omit it and get
// the CSPRNG.
function randomDieFace(sides: number): number {
  const range = sides;
  const maxUint32 = 0xffffffff;
  const rejectionCeiling = maxUint32 - (maxUint32 % range);
  const buffer = new Uint32Array(1);

  let value: number;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0];
  } while (value >= rejectionCeiling);

  return (value % range) + 1;
}

export function rollDice(
  sides: number,
  count: number,
  rng?: () => number,
): number[] {
  const draw = rng
    ? () => Math.floor(rng() * sides) + 1
    : () => randomDieFace(sides);

  return Array.from({ length: count }, draw);
}
