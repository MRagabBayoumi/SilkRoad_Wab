<#
.SYNOPSIS
    Phase 0 Technical Audit script for Silkroad Web (vSRO 1.188).
    Verifies PK2 archive headers, SQL Server databases, and runtime availability.
#>

$ErrorActionPreference = "Continue"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path

Write-Host "=== 1. PK2 Archives Check ===" -ForegroundColor Cyan
Get-ChildItem "$Root\03_Client\VSRO_Client\*.pk2" | ForEach-Object {
    $fs = [System.IO.File]::OpenRead($_.FullName)
    $buf = New-Object byte[] 32
    $null = $fs.Read($buf, 0, 32)
    $fs.Close()
    $sig = [System.Text.Encoding]::ASCII.GetString($buf).TrimEnd([char]0).Trim()
    Write-Host ("{0,-16} | {1,14:N0} bytes | {2}" -f $_.Name, $_.Length, $sig)
}

Write-Host "`n=== 2. SQL Server (.\SQLEXPRESS) Check ===" -ForegroundColor Cyan
$conn = New-Object System.Data.SqlClient.SqlConnection("Server=.\SQLEXPRESS;Integrated Security=True;Connection Timeout=5")
try {
    $conn.Open()
    $cmd = $conn.CreateCommand()
    $cmd.CommandText = "SELECT name, state_desc FROM sys.databases WHERE database_id > 4 ORDER BY name"
    $rdr = $cmd.ExecuteReader()
    while ($rdr.Read()) {
        Write-Host ("{0,-20} | {1}" -f $rdr["name"], $rdr["state_desc"])
    }
    $rdr.Close()
} catch {
    Write-Host "SQL Connection Error: $($_.Exception.Message)" -ForegroundColor Red
} finally {
    $conn.Close()
}

Write-Host "`n=== 3. Runtimes Check ===" -ForegroundColor Cyan
foreach ($cmd in @("node", "npm", "python", "php", "composer", "git")) {
    $found = Get-Command $cmd -ErrorAction SilentlyContinue
    if ($found) {
        Write-Host ("{0,-10} : {1}" -f $cmd, $found.Source)
    } else {
        Write-Host ("{0,-10} : NOT FOUND" -f $cmd) -ForegroundColor Yellow
    }
}
