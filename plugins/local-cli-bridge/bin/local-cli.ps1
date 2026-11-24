<#!
  local-cli.ps1 - drive the running DeepSeek Harness Host from a command line.

  Sessions list:
    .\local-cli.ps1 sessions

  Send one message into a live Session and print this turn's answer:
    .\local-cli.ps1 send -Session session-xxxx "继续"
    .\local-cli.ps1 send -Last "继续"

  The bridge plugin publishes $DSH_HOME\.local-cli-endpoint (this launch's
  origin) and $DSH_HOME\.local-cli-token (the shared secret). Both are read
  here, so no port or token needs to be typed.
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet('sessions', 'send')]
  [string]$Command = 'sessions',

  [string]$Session,

  [switch]$Last,

  [int]$TimeoutSec = 300,

  [Parameter(Position = 1, ValueFromRemainingArguments = $true)]
  [string[]]$Text
)

$ErrorActionPreference = 'Stop'

$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }

function Resolve-Endpoint {
  if ($env:DSH_WEB_URL) { return $env:DSH_WEB_URL.TrimEnd('/') }
  $file = Join-Path $dshHome '.local-cli-endpoint'
  if (Test-Path -LiteralPath $file) {
    $value = (Get-Content -LiteralPath $file -Raw).Trim()
    if ($value -ne '') { return $value.TrimEnd('/') }
  }
  return 'http://127.0.0.1:47111'
}

function Resolve-Token {
  $file = Join-Path $dshHome '.local-cli-token'
  if (-not (Test-Path -LiteralPath $file)) {
    throw "找不到令牌文件 $file。先在桌面端启用命令行桥接插件，让它生成一次。"
  }
  $value = (Get-Content -LiteralPath $file -Raw).Trim()
  if ($value -eq '') { throw "令牌文件 $file 是空的，删掉它再让插件重新生成。" }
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
      $first = $listed.items | Select-Object -First 1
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
