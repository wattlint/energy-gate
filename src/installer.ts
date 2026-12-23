import * as core from '@actions/core'
import * as tc from '@actions/tool-cache'
import * as fs from 'fs'
import * as crypto from 'crypto'
import * as path from 'path'

const BINARY_VERSION = '0.1.0'
// Checksums from the watt-sampler release. Update them together with BINARY_VERSION.
const SHA256: Partial<Record<string, string>> = {
  'linux-amd64':
    '36474a53a3553a7745f3c79ecb30559c15819d6ef8965feec9adce4d3779f0e5',
  'linux-arm64':
    '0cc46cfc5ebd06b77281901c5d4aa6c77a52f2b28ed14c5052314ef9ad2a1022'
}

export async function installWattSampler(): Promise<string> {
  if (process.platform !== 'linux') {
    throw new Error('Energy can only be measured on Linux runners.')
  }
  const arch = process.arch === 'arm64' ? 'linux-arm64' : 'linux-amd64'
  const expectedHash = SHA256[arch]
  if (!expectedHash) {
    throw new Error(
      `No checksum is recorded for watt-sampler v${BINARY_VERSION} (${arch}). Set sampler-path to a watt-sampler binary on the runner.`
    )
  }

  const binaryPath = tc.find('watt-sampler', BINARY_VERSION, arch)
  if (binaryPath) {
    core.info(`Found watt-sampler in tool cache: ${binaryPath}`)
    return path.join(binaryPath, 'watt-sampler')
  }

  const url = `https://github.com/wattlint/watt-sampler/releases/download/v${BINARY_VERSION}/watt-sampler-${arch}`
  core.info(`Downloading watt-sampler from ${url}`)

  const downloadPath = await tc.downloadTool(url)

  const actualHash = await computeSHA256(downloadPath)
  if (actualHash !== expectedHash) {
    throw new Error(
      `SHA256 mismatch. Expected ${expectedHash}, got ${actualHash}. Refusing to execute.`
    )
  }
  core.info('SHA256 checksum verified.')

  await fs.promises.chmod(downloadPath, 0o755)

  const cachedDir = await tc.cacheFile(
    downloadPath,
    'watt-sampler',
    'watt-sampler',
    BINARY_VERSION,
    arch
  )

  return path.join(cachedDir, 'watt-sampler')
}

async function computeSHA256(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256')
  const stream = fs.createReadStream(filePath)
  return new Promise((resolve, reject) => {
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}
