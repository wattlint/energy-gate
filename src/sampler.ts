import * as core from '@actions/core'
import * as exec from '@actions/exec'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

/** The parts of a `watt-sampler` measurement that the Action uses. */
export interface Measurement {
  schema_version: string
  host: {
    cpu_model: string
    rapl_method: string
    gpu: Array<{ name: string }>
  }
  benchmark: {
    iterations_requested: number
    warmup_iters: number
    domains_measured: string[]
  }
  measurements: Array<{
    duration_s: number
    energy: { total_joules: number | null }
    resources: { user_s: number; system_s: number }
  }>
  summary: { noise_pct: number; valid: boolean; warnings: string[] }
}

export interface Change {
  baseline: number
  current: number
  delta_pct: number | null
  p_value: number | null
}

export interface Comparison {
  baseline: Measurement
  current: Measurement
  diff: Change & {
    metric: string
    verdict: 'regression' | 'inconclusive' | 'within_threshold' | 'improvement'
    regression: boolean
    baseline_joules: number | null
    current_joules: number | null
    metrics: Partial<Record<string, Change>>
  }
}

export interface SamplerConfig {
  binaryPath: string
  benchmarkCommand: string
  baselineDir: string
  currentDir: string
  iterations: string
  warmup: string
  pause: string
  domains: string
  pinCpu: boolean
  threshold: string
  metric: string
}

/** Run a command line the way a workflow `run:` step does, so quotes and pipes work. */
export function shell(command: string): string[] {
  return ['bash', '-eo', 'pipefail', '-c', command]
}

/** One word for `watt-sampler`, which splits commands like a shell. */
function quote(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`
}

export function compareArgs(config: SamplerConfig): string[] {
  // Otherwise a command that uses $GITHUB_WORKSPACE would measure the pull request twice.
  const command = (dir: string): string =>
    ['env', `GITHUB_WORKSPACE=${dir}`, ...shell(config.benchmarkCommand)]
      .map(quote)
      .join(' ')
  return [
    'compare',
    '--baseline', command(config.baselineDir),
    '--baseline-dir', config.baselineDir,
    '--current', command(config.currentDir),
    '--current-dir', config.currentDir,
    '--iterations', config.iterations,
    '--warmup', config.warmup,
    '--pause', config.pause,
    ...(config.domains ? ['--domains', config.domains] : []),
    ...(config.pinCpu ? [] : ['--no-affinity']),
    ...gateArgs(config),
    '--output', 'json'
  ]
}

function gateArgs(config: SamplerConfig): string[] {
  return [
    '--threshold', config.threshold,
    ...(config.metric ? ['--metric', config.metric] : [])
  ]
}

async function run(binaryPath: string, args: string[]): Promise<string> {
  const { exitCode, stdout, stderr } = await exec.getExecOutput(
    binaryPath,
    args,
    { ignoreReturnCode: true, silent: true }
  )
  core.info(stderr)
  if (exitCode !== 0) {
    const reason = stderr.trim().split('\n').pop()
    throw new Error(`watt-sampler failed (exit code ${exitCode}): ${reason}`)
  }
  return stdout
}

/** Measure both versions in turns. */
export async function compare(config: SamplerConfig): Promise<Comparison> {
  const result: Comparison = JSON.parse(
    await run(config.binaryPath, compareArgs(config))
  )
  const version = result.current.schema_version
  if (version !== '1') {
    throw new Error(`Unexpected schema_version: ${version}. Expected "1".`)
  }
  return result
}

/** The table that `watt-sampler` prints for pull requests. */
export async function markdown(
  result: Comparison,
  config: SamplerConfig
): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'energy-gate-'))
  try {
    const save = (name: 'baseline' | 'current'): string => {
      const file = path.join(dir, `${name}.json`)
      fs.writeFileSync(file, JSON.stringify(result[name]))
      return file
    }
    return await run(config.binaryPath, [
      'diff',
      '--baseline', save('baseline'),
      '--current', save('current'),
      ...gateArgs(config),
      '--output', 'markdown'
    ])
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
}
