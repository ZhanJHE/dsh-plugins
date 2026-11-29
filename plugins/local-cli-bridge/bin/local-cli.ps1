<#!
  local-cli.ps1 - drive the running DeepSeek Harness Host from a command line.

  Sessions list:
    .\local-cli.ps1 sessions

  Send one message into a live Session and print this turn's answer:
    .\local-cli.ps1 send -Session session-xxxx "继续"
    .\local-cli.ps1 send -Last "继续"

  The bridge plugin publishes $DSH_HOME\.local-cli-endpoint (this launch's
  origin) and stores the shared secret as credential record
  local-cli-bridge/token in $DSH_HOME\.credentials.yaml. Both are read here,
  so no port or token needs to be typed.
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet('sessions', 'send')]
  [string]$Command = 'sessions',

  [string]$Session,

  [switch]$Last,

  # HTTP client timeout only. The Host wait stays at its 180s default; passing
  # this value as the server timeoutMs would stretch the server wait to 295s.
  [int]$TimeoutSec = 300,

  [Parameter(Position = 1, ValueFromRemainingArguments = $true)]
  [string[]]$Text
)

$ErrorActionPreference = 'Stop'

$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }

function Assert-Loopback {
  param([string]$Endpoint)
  $uri = [Uri]$Endpoint
  # DnsSafeHost drops IPv6 brackets: Uri.Host for http://[::1]/ is '[::1]',
  # which would falsely reject the loopback whitelist entry '::1'.
  $hostName = $uri.DnsSafeHost.ToLowerInvariant()
  if ($hostName -notin @('127.0.0.1', '::1', 'localhost')) {
    throw "命令行桥只接受回环地址，当前端点为 $Endpoint。"
  }
}

function Resolve-Endpoint {
  $value = ''
  if ($env:DSH_WEB_URL) { $value = $env:DSH_WEB_URL.Trim() }
  if (-not $value) {
    $file = Join-Path $dshHome '.local-cli-endpoint'
    if (Test-Path -LiteralPath $file) { $value = (Get-Content -LiteralPath $file -Raw).Trim() }
  }
  if (-not $value) { $value = 'http://127.0.0.1:47111' }
  $value = $value.TrimEnd('/')
  Assert-Loopback $value
  return $value
}

function Resolve-Token {
  $override = $env:DSH_LOCAL_CLI_TOKEN_FILE
  if ($override -and (Test-Path -LiteralPath $override)) {
    $value = (Get-Content -LiteralPath $override -Raw).Trim()
    if ($value -ne '') { return $value }
    throw "令牌文件 $override 是空的。"
  }

  $file = Join-Path $dshHome '.credentials.yaml'
  if (-not (Test-Path -LiteralPath $file)) {
    throw "找不到凭据文件 $file。先在桌面端启用命令行桥接插件，让它生成一次令牌。"
  }
  $lines = Get-Content -LiteralPath $file
  $inRecord = $false
  $value = ''
  foreach ($line in $lines) {
    if ($line -match '^\s{2}(.+):\s*$') {
      $inRecord = ($matches[1] -eq 'local-cli-bridge/token')
      continue
    }
    if (-not $inRecord) { continue }
    if ($line -match '^\s{2}\S') { $inRecord = $false; continue }
    if ($line -match '^\s{4}key:\s*(.+?)\s*$') {
      $value = $matches[1].Trim('"', "'")
      break
    }
  }
  if ($value -eq '') {
    throw "凭据文件里没有 local-cli-bridge/token。启用一次命令行桥接插件后重试。"
  }
  return $value
}

function Invoke-Bridge {
  param(
    [string]$Path,
    [string]$Method = 'GET',
    $Body
  )
  $headers = @{ 'x-local-cli-token' = (Resolve-Token) }
  $uri = "$(Resolve-Endpoint)$Path"
  $params = @{
    Uri         = $uri
    Method      = $Method
    Headers     = $headers
    TimeoutSec  = $TimeoutSec
    ErrorAction = 'Stop'
  }
  if ($null -ne $Body) {
    $params.ContentType = 'application/json; charset=utf-8'
    $params.Body = ($Body | ConvertTo-Json -Depth 5 -Compress)
  }
  try {
    return Invoke-RestMethod @params
  } catch {
    $detail = $_.ErrorDetails.Message
    if ($detail) { throw "$uri 返回：$detail" }
    throw "$uri 调用失败：$($_.Exception.Message)"
  }
}

switch ($Command) {
  'sessions' {
    $listed = Invoke-Bridge -Path '/local-cli/sessions'
    if (-not $listed.items -or $listed.items.Count -eq 0) {
      Write-Output '没有可用的会话。'
      break
    }
    $listed.items |
      Select-Object `
        @{ n = 'sessionId'; e = { $_.sessionId } },
        @{ n = 'running'; e = { $_.running } },
        @{ n = 'updated'; e = { ([DateTimeOffset]::FromUnixTimeMilliseconds([int64]$_.updatedAt)).ToLocalTime().ToString('yyyy-MM-dd HH:mm:ss') } },
        @{ n = 'cwd'; e = { $_.cwd } } |
      Format-Table -AutoSize
    break
  }

  'send' {
    # A separate name: `$text` would be the same variable as the `[string[]]$Text`
    # parameter, so the assignment would coerce the joined message back into an array.
    $message = if ($null -ne $Text) { ($Text -join ' ').Trim() } else { '' }
    if ($message -eq '') { throw '要发的内容不能为空。' }

    $target = $Session
    if (-not $target -and $Last) {
      $listed = Invoke-Bridge -Path '/local-cli/sessions'
      $first = $listed.items | Sort-Object -Property updatedAt -Descending | Select-Object -First 1
      if (-not $first) { throw '没有可用的会话。' }
      $target = $first.sessionId
    }
    if (-not $target) { throw '指定 -Session <id>，或用 -Last 取最近更新的会话。' }

    $result = Invoke-Bridge -Path '/local-cli/prompt' -Method 'POST' -Body @{
      sessionId = $target
      text      = $message
    }
    if ($result.reason -ne 'idle') {
      [Console]::Error.WriteLine("dsh-cli: 本轮未正常结束（$($result.reason)）")
    }
    if ($result.answer) { Write-Output $result.answer }
    else { [Console]::Error.WriteLine('dsh-cli: 本轮没有产生助手文本。') }
    break
  }
}
