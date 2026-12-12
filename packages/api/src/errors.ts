/**
 * Thrown when a chart spec or its data is malformed. `path` names the exact place, for example
 * `series[1].data.ms[5]`, and `detail` says what is wrong; `message` is `${path}: ${detail}`.
 */
export class ChartSpecError extends Error {
  override readonly name = 'ChartSpecError';

  constructor(
    /** Where the problem is, such as `series[0].data.t[5]`. */
    readonly path: string,
    /** What is wrong at `path`. */
    readonly detail: string,
  ) {
    super(`${path}: ${detail}`);
  }
}
