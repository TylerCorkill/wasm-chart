import type { Label } from './layer';

/**
 * Keeps the `kind === 'text'` marks of a scene (JSON of WART-16, camelCase per X17) in scene
 * order and drops `kind`. A pure cast: nothing is validated.
 */
export function labelsFromScene(scene: { marks: ReadonlyArray<{ kind: string }> }): Label[] {
  const out: Label[] = [];
  for (const m of scene.marks) {
    if (m.kind !== 'text') continue;
    const { kind: _kind, ...label } = m as { kind: string } & Label;
    out.push(label as Label);
  }
  return out;
}
