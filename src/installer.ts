import * as core from '@actions/core'
import * as tc from '@actions/tool-cache'
import * as fs from 'fs'
import * as crypto from 'crypto'
import * as path from 'path'

const BINARY_VERSION = '0.2.0'
// Checksums from the watt-sampler release. Update them together with BINARY_VERSION.
const SHA256: Partial<Record<string, string>> = {
  'linux-amd64':
    '4a194263c5464b560fb1e72a0ea5154fec36ed03f33533a892e9873214d080ed',
  'linux-arm64':
    '52a77073ab12184f86a20285f6ee6d67d64de6fbe6ffe1db8bf304984b24f7eb',
  'macos-arm64':
    '4d8c2b0fe637ac5fc8657520c5893d3e371ce729913bd4b914be19327bb2d514'
}

export async function installWattSampler(): Promise<string> {
  const system = process.platform === 'darwin' ? 'macos' : process.platform
  const arch = `${system}-${process.arch === 'x64' ? 'amd64' : process.arch}`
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
