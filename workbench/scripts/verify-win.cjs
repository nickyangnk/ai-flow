const { execFileSync } = require('node:child_process')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { version } = require('../package.json')

const dir = join(__dirname, '..', 'dist')
const hashes = []
const invalid = []
for (const name of [`OrcaFlow-Setup-${version}-x64.exe`, `OrcaFlow-Portable-${version}-x64.exe`, 'win-unpacked/OrcaFlow.exe']) {
  const check = `
    $ErrorActionPreference = 'Stop'
    $env:PSModulePath = "$PSHOME\\Modules"
    Import-Module Microsoft.PowerShell.Security
    Import-Module Microsoft.PowerShell.Utility
    $file = Get-Item -LiteralPath $env:ORCA_CHECK_FILE
    $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
    [PSCustomObject]@{
      version = $file.VersionInfo.ProductVersion
      status = [string]$signature.Status
      signer = $signature.SignerCertificate.Thumbprint
      sha = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    } | ConvertTo-Json -Compress`
  const info = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', check], {
    env: { ...process.env, ORCA_CHECK_FILE: join(dir, name) }, windowsHide: true, encoding: 'utf8'
  }))
  if (![version, version + '.0'].includes(info.version)) throw new Error('Wrong application version in ' + name)
  console.log(name, info.version, info.status, info.sha)
  if (!name.includes('/')) hashes.push(info.sha + '  ' + name)
  if (info.status !== 'Valid' || !info.signer || info.signer !== process.env.ORCA_SIGNER_THUMBPRINT?.toUpperCase()) invalid.push(name)
}
if (invalid.length) {
  console.warn('Not approved for distribution. Require valid signatures matching ORCA_SIGNER_THUMBPRINT on', invalid.join(', '))
  if (process.argv.includes('--require-signature')) process.exitCode = 1
}
writeFileSync(join(dir, 'SHA256SUMS.txt'), hashes.join('\n') + '\n')
