$ErrorActionPreference = 'Stop'
$fixture = Join-Path ([System.IO.Path]::GetTempPath()) "domus-aspire-start-$([guid]::NewGuid().ToString('N'))"
$apphost = Join-Path $fixture 'dev\AppHost'
$fake = Join-Path $fixture 'fake'
$project = Join-Path $apphost 'AppHost.csproj'
$startedPid = $null
$locationPushed = $false
$names = @('DOMUS_ASPIRE_CONTROL', 'DOMUS_DEV_CONFIG', 'ASPIRE_CLI_START_TIMEOUT')
$previous = @{}
foreach ($name in $names) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

try {
    New-Item -ItemType Directory -Path $apphost, $fake, (Join-Path $fixture 'frontend\node_modules\vite') -Force | Out-Null
    Push-Location $fixture
    $locationPushed = $true
    Copy-Item (Join-Path $PSScriptRoot '*.cs') $apphost
    Copy-Item (Join-Path $PSScriptRoot 'AppHost.csproj') $apphost
    Copy-Item (Join-Path $PSScriptRoot 'packages.lock.json') $apphost
    Copy-Item (Join-Path $PSScriptRoot 'global.json') $apphost
    @'
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
</Project>
'@ | Set-Content -LiteralPath (Join-Path $fake 'FakeControl.csproj')
    @'
await System.Threading.Tasks.Task.Delay(System.TimeSpan.FromSeconds(120));
System.Console.WriteLine("""{"validation":{"errors":[]},"configuration":{"active":{"environment":"single_user","origin":"http://127.0.0.1:49191","production_worker":null}}}""");
'@ | Set-Content -LiteralPath (Join-Path $fake 'Program.cs')
    dotnet build (Join-Path $fake 'FakeControl.csproj') --nologo --verbosity quiet
    if ($LASTEXITCODE -ne 0) { throw 'The generated control helper failed to build.' }
    dotnet build $project --nologo --verbosity quiet
    if ($LASTEXITCODE -ne 0) { throw 'The generated AppHost failed to build.' }

    $exe = if ($IsWindows) { 'FakeControl.exe' } else { 'FakeControl' }
    $env:DOMUS_ASPIRE_CONTROL = Join-Path $fake "bin\Debug\net10.0\$exe"
    $env:DOMUS_DEV_CONFIG = Join-Path $fixture 'config.json'
    $env:ASPIRE_CLI_START_TIMEOUT = '15'
    $elapsed = [System.Diagnostics.Stopwatch]::StartNew()
    $output = (aspire run --apphost $project --no-build --detach --isolated --non-interactive --format json 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) {
        $detail = ($output -split "`n" | Where-Object { $_ -match 'error|exception|failed|timed out' }) -join '; '
        $detail = $detail -replace '(?i)([?&]t=)[^&\s]+', '$1[redacted]'
        throw "The dashboard did not start while validation was delayed. $detail"
    }
    $jsonStart = $output.IndexOf('{')
    if ($jsonStart -lt 0) { throw 'Aspire did not return its startup result.' }
    $startedPid = ($output.Substring($jsonStart) | ConvertFrom-Json).appHostPid
    if (-not $startedPid) { throw 'Aspire did not return the generated AppHost process ID.' }

    $output = (aspire describe --apphost $project --non-interactive --format json 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the generated resources.' }
    $resources = ($output | ConvertFrom-Json).resources
    if ($elapsed.Elapsed -ge [TimeSpan]::FromSeconds(100)) {
        throw 'The generated validation delay did not last long enough for this check.'
    }
    foreach ($name in @('frontend', 'domus')) {
        $resource = @($resources | Where-Object { $_.displayName -eq $name })
        if ($resource.Count -ne 1 -or $null -ne $resource[0].properties.'executable.pid') {
            throw "$name started before validation finished."
        }
    }
    Write-Output 'The dashboard started while validation was delayed; frontend and domus did not start.'
}
finally {
    $stopped = $true
    if ($startedPid) {
        aspire stop --apphost $project --pid $startedPid --non-interactive | Out-Null
        $stopped = $LASTEXITCODE -eq 0
    }
    elseif (Test-Path -LiteralPath $project) {
        $running = (aspire ps --format json --non-interactive 2>&1 | Out-String)
        if ($LASTEXITCODE -ne 0) {
            $stopped = $false
        }
        else {
            $stopped = -not @($running | ConvertFrom-Json | Where-Object { $_.appHostPath -eq $project }).Count
        }
    }
    foreach ($name in $names) {
        [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
    }
    if ($locationPushed) { Pop-Location }
    if ($stopped -and (Test-Path -LiteralPath $fixture)) {
        for ($attempt = 0; $attempt -lt 20; $attempt++) {
            try {
                Remove-Item -LiteralPath $fixture -Recurse -Force -ErrorAction Stop
                break
            }
            catch [System.IO.IOException] {
                if ($attempt -eq 19) { throw }
                Start-Sleep -Milliseconds 250
            }
        }
    }
    if (-not $stopped) { throw "The generated AppHost may still be running. Inspect $project before cleanup." }
}
