[CmdletBinding()]
param(
    [ValidateSet('GetStates', 'Transition')]
    [string]$Action = 'GetStates',

    [ValidateSet('NoBranch', 'BranchCreated', 'Committed', 'PreCommitPassed', 'Pushed', 'Merged')]
    [string]$State = 'NoBranch',

    [ValidateSet('StartTask', 'BranchCreated', 'Committed', 'PreCommitPassed', 'Pushed', 'MergeSucceeded')]
    [string]$Event,

    [string]$BranchName,
    [switch]$BranchConfirmed,
    [switch]$CommitConfirmed,
    [switch]$PushConfirmed,
    [switch]$MergeConfirmed,
    [switch]$Execute
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..')

function Test-TaskBranchName {
    param([string]$Name)
    return $Name -match '^(feat|fix|chore|docs)/[a-z0-9]+(?:-[a-z0-9]+)*$'
}

function New-Effect {
    param(
        [Parameter(Mandatory)][string]$Type,
        [hashtable]$Payload = @{}
    )
    [pscustomobject]@{
        type = $Type
        payload = $Payload
    }
}

function Invoke-PureTransition {
    param(
        [string]$CurrentState,
        [string]$CurrentEvent,
        [string]$CurrentBranchName,
        [bool]$ConfirmedBranch,
        [bool]$ConfirmedCommit,
        [bool]$ConfirmedPush,
        [bool]$ConfirmedMerge
    )

    $context = [ordered]@{
        state = $CurrentState
        branchName = $CurrentBranchName
        branchConfirmed = $ConfirmedBranch
        commitConfirmed = $ConfirmedCommit
        pushConfirmed = $ConfirmedPush
        mergeConfirmed = $ConfirmedMerge
    }
    $effects = @()

    switch ("$CurrentState/$CurrentEvent") {
        'NoBranch/StartTask' {
            if (-not $ConfirmedBranch -or -not (Test-TaskBranchName $CurrentBranchName)) {
                break
            }
            $effects += New-Effect 'CreateTaskBranch' @{ script = 'scripts/create-task-branch.ps1'; name = $CurrentBranchName }
        }
        'NoBranch/BranchCreated' {
            if (-not (Test-TaskBranchName $CurrentBranchName)) {
                break
            }
            $context.state = 'BranchCreated'
        }
        'BranchCreated/Committed' {
            if (-not $ConfirmedCommit) { break }
            $context.state = 'Committed'
            $effects += New-Effect 'RunPreCommit' @{ script = 'scripts/run-pre-commit.ps1'; arguments = @('run', '--all-files') }
        }
        'Committed/PreCommitPassed' {
            $context.state = 'PreCommitPassed'
        }
        'PreCommitPassed/Pushed' {
            if (-not $ConfirmedPush) { break }
            $context.state = 'Pushed'
            $effects += New-Effect 'MergeToBase' @{ requiresSeparateConfirmation = $true }
        }
        'Pushed/MergeSucceeded' {
            if (-not $ConfirmedMerge) { break }
            $context.state = 'Merged'
        }
        default {
            # Invalid state/event pairs leave context unchanged and emit no effect.
        }
    }

    [pscustomobject]@{
        context = [pscustomobject]$context
        effects = $effects
    }
}

function Invoke-ApprovedEffect {
    param([pscustomobject]$Effect)

    switch ($Effect.type) {
        'CreateTaskBranch' {
            & (Join-Path $root 'scripts/create-task-branch.ps1') `
                -Name $Effect.payload.name
        }
        'RunPreCommit' {
            & (Join-Path $root 'scripts/run-pre-commit.ps1') @($Effect.payload.arguments)
        }
        default {
            # Git commit/push/merge remain explicit effects; this thin layer does not
            # replace or silently execute the repository's Git workflow.
        }
    }
}

if ($Action -eq 'GetStates') {
    'NoBranch', 'BranchCreated', 'Committed', 'PreCommitPassed', 'Pushed', 'Merged'
    return
}

if (-not $Event) {
    throw 'Transition requires -Event.'
}

$result = Invoke-PureTransition `
    -CurrentState $State `
    -CurrentEvent $Event `
    -CurrentBranchName $BranchName `
    -ConfirmedBranch $BranchConfirmed.IsPresent `
    -ConfirmedCommit $CommitConfirmed.IsPresent `
    -ConfirmedPush $PushConfirmed.IsPresent `
    -ConfirmedMerge $MergeConfirmed.IsPresent

if ($Execute) {
    foreach ($effect in $result.effects) {
        Invoke-ApprovedEffect -Effect $effect
    }
}

$result | ConvertTo-Json -Depth 6 -Compress
