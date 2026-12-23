import { describe, expect, it } from 'vitest'
import { buildPRComment, emissions, MARKER, parseNumber } from '../src/reporter'
import { compareArgs, Comparison, Measurement, SamplerConfig } from '../src/sampler'

describe('parseNumber', () => {
  it('rejects values that would make the gate always pass', () => {
    expect(parseNumber('threshold-pct', '7.5')).toBe(7.5)
    for (const bad of ['10%', 'abc', '', '-1']) {
      expect(() => parseNumber('threshold-pct', bad)).toThrow('threshold-pct')
    }
  })
})

describe('compareArgs', () => {
  const config: SamplerConfig = {
    binaryPath: 'watt-sampler',
    benchmarkCommand: `./bench --name "two words" | grep 'a b'`,
    baselineDir: '/tmp/base dir',
    currentDir: '/work',
    iterations: '5',
    warmup: '2',
    pause: '0',
    domains: '',
    pinCpu: true,
    threshold: '10',
    metric: ''
  }
  const value = (args: string[], name: string): string | undefined =>
    args.includes(name) ? args[args.indexOf(name) + 1] : undefined

  it('hands the command to a shell unchanged, in each checkout', () => {
    const args = compareArgs(config)
    expect(value(args, '--baseline')).toBe(
      `'env' 'GITHUB_WORKSPACE=/tmp/base dir' 'bash' '-eo' 'pipefail' '-c' './bench --name "two words" | grep '\\''a b'\\'''`
    )
    expect(value(args, '--baseline-dir')).toBe('/tmp/base dir')
    expect(value(args, '--current')).toContain('GITHUB_WORKSPACE=/work')
    expect(value(args, '--current-dir')).toBe('/work')
  })

  it('leaves the defaults to watt-sampler', () => {
    const args = compareArgs(config)
    for (const name of ['--domains', '--metric', '--no-affinity']) {
      expect(args).not.toContain(name)
    }
    const other = compareArgs({ ...config, domains: 'none', metric: 'instructions', pinCpu: false })
    expect(value(other, '--domains')).toBe('none')
    expect(value(other, '--metric')).toBe('instructions')
    expect(other).toContain('--no-affinity')
  })
})

describe('buildPRComment', () => {
  const measurement = (joules: number | null, warnings: string[] = []): Measurement => ({
    schema_version: '1',
    host: { cpu_model: 'Test CPU', rapl_method: 'powercap', gpu: [] },
    benchmark: {
      iterations_requested: 1,
      warmup_iters: 2,
      domains_measured: joules === null ? [] : ['pkg']
    },
    measurements: [
      { duration_s: 1, energy: { total_joules: joules }, resources: { user_s: 1, system_s: 0.5 } }
    ],
    summary: { noise_pct: 1, valid: true, warnings }
  })
  const comparison = (
    joules: [number, number] | null,
    changes: Record<string, [delta: number, p: number | null]> = {},
    warnings: string[] = []
  ): Comparison => {
    const metrics = Object.fromEntries(
      Object.entries(changes).map(([key, [delta_pct, p_value]]) => [
        key,
        { baseline: 1, current: 1 + delta_pct / 100, delta_pct, p_value }
      ])
    )
    return {
      baseline: measurement(joules && joules[0], warnings),
      current: measurement(joules && joules[1], warnings),
      diff: {
        metric: joules ? 'energy' : 'cpu_time',
        baseline: 1,
        current: 1.2,
        delta_pct: 20,
        p_value: 0.01,
        verdict: 'regression',
        regression: true,
        baseline_joules: joules && joules[0],
        current_joules: joules && joules[1],
        metrics
      }
    }
  }
  const comment = (result: Comparison, gridIntensity: number | null = null): string =>
    buildPRComment(`${MARKER}\nTABLE\n`, result, 'main', gridIntensity)

  it('keeps the marker and the table', () => {
    const body = comment(comparison([36, 72]))
    expect(body.startsWith(`${MARKER}\nTABLE\n`)).toBe(true)
    expect(body).toContain('| 1 | 36.000 J | 72.000 J |')
    expect(body).not.toContain('warning')
  })

  it('shows emissions only if energy and the grid intensity are known', () => {
    // 36 J are 0.00001 kWh
    expect(emissions(36, 400)).toBeCloseTo(0.004, 12)
    expect(comment(comparison([36, 72]), 400)).toContain(
      '4.000 mg → 8.000 mg CO2eq per run at 400 gCO2eq/kWh'
    )
    expect(comment(comparison([36, 72]))).not.toContain('CO2eq')
    expect(comment(comparison(null), 400)).not.toContain('CO2eq')
  })

  it('lists CPU time if energy was not measured', () => {
    expect(comment(comparison(null))).toContain('| 1 | 1.500 s | 1.500 s |')
  })

  it('lists each warning once', () => {
    const body = comment(comparison([1, 2], {}, ['High measurement noise']))
    expect(body.split('High measurement noise')).toHaveLength(2)
    expect(body).toContain('1 warning<')
  })

  it('explains a regression only with changes that are not noise', () => {
    const explain = (changes: Record<string, [number, number | null]>): string =>
      comment(comparison([1, 2], changes))
    expect(explain({ instructions: [30, 0.01] })).toContain('30% more instructions')
    expect(explain({ instructions: [1, 0.01], busy_cores: [80, 0.01] })).toContain('80% more CPU cores')
    expect(explain({ instructions: [0, 0.6], duration: [20, 0.01] })).toContain('20% longer without')
    // Without an instruction count there is no telling.
    expect(explain({ duration: [20, 0.01] })).not.toContain('longer')
    expect(explain({ instructions: [30, 0.3] })).not.toContain('more instructions')
  })
})
