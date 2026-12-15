// Fails CI if any JS file has a syntax error
const { execFileSync } = require('child_process')
const fs = require('fs'), path = require('path')
const skip = new Set(['node_modules', '.git'])
;(function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    if (skip.has(f)) continue
    const p = path.join(dir, f)
    if (fs.statSync(p).isDirectory()) walk(p)
    else if (p.endsWith('.js')) execFileSync(process.execPath, ['--check', p], { stdio: 'inherit' })
  }
})(path.join(__dirname, '..'))
console.log('syntax ok')
