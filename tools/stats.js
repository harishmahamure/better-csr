export const modes = ['off', 'analyze', 'explicit']

export function seeded(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 4294967296
  }
}

export function order(random) {
  const values = modes.slice()
  for (let i = values.length - 1; i; i--) {
    const j = Math.floor(random() * (i + 1))
    const tmp = values[j]
    values[j] = values[i]
    values[i] = tmp
  }
  return values
}

function quantile(values, p) {
  return values.slice().sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]
}

export function summarize(pairs) {
  if (
    !pairs.length ||
    pairs.some((row) => modes.some((k) => !Number.isFinite(row[k]) || row[k] <= 0))
  )
    throw new Error('Each trial needs three positive timings')
  const byMode = Object.fromEntries(
    modes.map((mode) => {
      const values = pairs.map((row) => row[mode])
      return [
        mode,
        { p50: quantile(values, 0.5), p75: quantile(values, 0.75), p95: quantile(values, 0.95) },
      ]
    }),
  )
  const random = seeded(42)
  const comparisons = {}
  for (const baseline of ['off', 'analyze']) {
    const reduction = (rows) =>
      100 *
      (1 -
        quantile(
          rows.map((row) => row.explicit),
          0.75,
        ) /
          quantile(
            rows.map((row) => row[baseline]),
            0.75,
          ))
    const samples = Array.from({ length: 1000 }, () =>
      reduction(pairs.map(() => pairs[Math.floor(random() * pairs.length)])),
    )
    comparisons[baseline] = {
      reductionPercent: reduction(pairs),
      paired95PercentInterval: [quantile(samples, 0.025), quantile(samples, 0.975)],
    }
  }
  return { count: pairs.length, byMode, comparisons }
}
