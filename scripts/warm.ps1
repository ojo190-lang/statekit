[CmdletBinding()]
param()

$ErrorActionPreference = 'Continue'
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..'))

Write-Host "==> warm.ps1 start (root: $PWD)"

function Invoke-Step {
    param(
        [Parameter(Mandatory)]
        [string]$Name,
        [Parameter(Mandatory)]
        [scriptblock]$Action
    )

    Write-Host "  -> $Name"
    try {
        & $Action
        if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
            throw "$Name failed with exit code $LASTEXITCODE"
        }
        Write-Host '     OK'
    }
    catch {
        Write-Warning "$($_.Exception.Message); skipped, continuing"
    }
    finally {
        $LASTEXITCODE = 0
    }
}

Write-Host '==> detected Node.js'
if (-not (Test-Path node_modules)) {
    Invoke-Step 'npm ci' { npm ci }
}

Invoke-Step 'tsc --noEmit' { npx tsc --noEmit }
Invoke-Step 'npm test' { npm test }
Invoke-Step 'npm run build' { npm run build }

Write-Host '==> warm.ps1 done'
