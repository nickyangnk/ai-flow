const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { mkdtempSync, copyFileSync, existsSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const { version } = require('../package.json')

// Exercise the distributed EXE outside the source tree with a fresh Electron profile.
async function smoke() {
  const dir = mkdtempSync(join(tmpdir(), 'OrcaFlow-Smoke-'))
  const name = 'OrcaFlow-Portable-' + version + '-x64.exe'
  const profile = join(dir, 'profile')
  copyFileSync(join(__dirname, '..', 'dist', name), join(dir, name))
  const wrapper = spawn(join(dir, name), ['--user-data-dir=' + profile], { cwd: dir, windowsHide: true })
  const exit = once(wrapper, 'exit')
  await once(wrapper, 'spawn')
  console.log('Isolated test directory:', dir)
  const end = Date.now() + 90000
  while (wrapper.exitCode === null && Date.now() < end) {
    await delay(500)
    if (!existsSync(join(profile, 'data', 'runtime.json'))) continue
    // Close only our own child with a responsive top-level workbench window.
    const result = execFileSync('powershell.exe', ['-NoProfile', '-Command', `
      $ErrorActionPreference = 'Stop'
      $env:PSModulePath = "$PSHOME\\Modules"
      $child = Get-CimInstance Win32_Process -Filter "ParentProcessId=$env:ORCA_PARENT AND Name='OrcaFlow.exe'" |
        Where-Object { $_.CommandLine.Contains($env:ORCA_PROFILE) } | Select-Object -First 1
      if ($child) {
        $window = Get-Process -Id $child.ProcessId
        if ($window.MainWindowTitle -like 'OrcaFlow*' -and $window.Responding) { $window.CloseMainWindow() }
      }`], { windowsHide: true, encoding: 'utf8', env: { ...process.env, ORCA_PARENT: String(wrapper.pid), ORCA_PROFILE: profile } })
    if (result.trim() !== 'True') continue
    const status = await Promise.race([exit, delay(30000, null, { ref: false })])
    if (status?.[0] !== 0) throw new Error('Portable did not close normally')
    rmSync(dir, { recursive: true, maxRetries: 3 })
    console.log('OrcaFlow', version, 'started and closed normally')
    return
  }
  wrapper.unref()
  throw new Error('Portable startup failed or timed out. Exit code: ' + wrapper.exitCode)
}

smoke().catch(error => { console.error(error); process.exitCode = 1 })
