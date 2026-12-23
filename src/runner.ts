import * as core from '@actions/core'
import * as exec from '@actions/exec'
import { MeasurementResult } from './baseline'

export interface RunnerConfig {
  binaryPath: string
  benchmarkCommand: string
  iterations: string
  warmup: string
  domains: string
  pinCpu: boolean
}

/** Run a command line the way a workflow `run:` step does, so quotes and pipes work. */
function shell(command: string): string[] {
  return ['bash', '-eo', 'pipefail', '-c', command]
}

export async function runBuild(command: string): Promise<void> {
  if (!command) return
  const [bash, ...args] = shell(command)
  await exec.exec(bash, args)
}

export function samplerArgs(config: RunnerConfig): string[] {
  return [
    'run',
    '--iterations', config.iterations,
    '--warmup', config.warmup,
    '--domains', config.domains,
    '--output', 'json',
    ...(config.pinCpu ? [] : ['--no-affinity']),
    '--',
    ...shell(config.benchmarkCommand)
  ]
}

export async function runWattSampler(
  config: RunnerConfig
): Promise<MeasurementResult> {
  const { exitCode, stdout, stderr } = await exec.getExecOutput(
    config.binaryPath,
    samplerArgs(config),
    { ignoreReturnCode: true, silent: true }
  )
  core.info(stderr)

  // 0: valid, 1: measured but not valid, anything else: nothing was measured.
  if (exitCode !== 0 && exitCode !== 1) {
    const reason = stderr.trim().split('\n').pop()
    throw new Error(`watt-sampler failed (exit code ${exitCode}): ${reason}`)
  }

  const result: MeasurementResult = JSON.parse(stdout)
  if (result.schema_version !== '1') {
    throw new Error(
      `Unexpected schema_version: ${result.schema_version}. Expected "1".`
    )
  }
  if (!result.summary.valid) {
    core.warning(
      `The measurement is not reliable: ${result.summary.warnings.join('; ')}`
    )
  }
  return result
}
