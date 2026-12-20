<#
.SYNOPSIS
    Starts FluentFlyout when you sign in to Windows, or stops it from doing so.
.DESCRIPTION
    Adds or removes the "FluentFlyout" entry for the current user only, so no administrator rights are needed.
    It's the same entry that FluentFlyout's own startup setting uses, so it never starts twice.
    Run it again if you move the folder.
.EXAMPLE
    .\Install-Startup.ps1
    Start FluentFlyout at sign-in.
.EXAMPLE
    .\Install-Startup.ps1 -Remove
    Stop starting FluentFlyout at sign-in.
.EXAMPLE
    .\Install-Startup.ps1 -WhatIf
    Show what would change without changing anything.
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [switch]$Remove
)

$ErrorActionPreference = 'Stop'

$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$name = 'FluentFlyout'
$exe = Join-Path $PSScriptRoot 'FluentFlyout\FluentFlyout.exe'

if ($Remove) {
    if ($null -eq (Get-ItemProperty -Path $runKey -Name $name -ErrorAction SilentlyContinue)) {
        Write-Host 'FluentFlyout is not set to start at sign-in.'
    }
    elseif ($PSCmdlet.ShouldProcess($name, 'Remove from sign-in startup')) {
        Remove-ItemProperty -Path $runKey -Name $name
        Write-Host 'FluentFlyout will no longer start at sign-in.'
    }
    return
}

if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw "FluentFlyout.exe was not found at $exe. Keep this script next to the FluentFlyout folder."
}

if ($PSCmdlet.ShouldProcess($exe, 'Start at sign-in')) {
    if (-not (Test-Path -Path $runKey)) { New-Item -Path $runKey | Out-Null }
    Set-ItemProperty -Path $runKey -Name $name -Value "`"$exe`"" -Type String
    Write-Host "FluentFlyout will start at sign-in from $exe"
}
