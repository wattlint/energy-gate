import { MeasurementResult } from './baseline'

/** Parse an input that must be a number of 0 or more. */
export function parseNumber(name: string, input: string): number {
  const value = Number(input)
  if (input.trim() === '' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a number of 0 or more, got "${input}"`)
  }
  return value
}

/** Emissions of the electricity in gCO2eq, for a grid intensity in gCO2eq/kWh. */
export function emissions(joules: number, gridIntensity: number): number {
  return (joules / 3_600_000) * gridIntensity
}

/** Change of total energy in percent. Throws if the runs cannot be compared. */
export function compare(
  baseline: MeasurementResult,
  current: MeasurementResult
): number {
  const before = baseline.benchmark.domains_measured.join(',')
  const after = current.benchmark.domains_measured.join(',')
  if (before !== after) {
    throw new Error(
      `The baseline measured "${before}" but this run measured "${after}", so they cannot be compared.`
    )
  }
  for (const result of [baseline, current]) {
    if (!(result.summary.median_total_joules > 0)) {
      throw new Error('A measurement contains no energy reading.')
    }
  }
  return percentChange(
    baseline.summary.median_total_joules,
    current.summary.median_total_joules
  )
}

export function percentChange(before: number, after: number): number {
  return ((after - before) / before) * 100
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
