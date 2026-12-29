# PowerShell 7 / Windows. Run under the account that owns the local device key.
param(
  [Parameter(Mandatory)][ValidateSet('Enroll','Pair','Sign','Chat','Inventory','Peer')] [string]$Mode,
  [ValidateNotNullOrEmpty()][string]$KeyName = 'piNen Remote PC1 registry device 2026-12-15'
)
$ErrorActionPreference = 'Stop'
try {
  # Reuse only the interpreter, never an open key handle. The inherited
  # private pipe carries fixed-domain digests, not conversation payloads.
  $inventory = $Mode -eq 'Inventory'
  $peer = $Mode -eq 'Peer'
  $chat = ($Mode -eq 'Chat') -or $inventory -or $peer
  do {
  if ($chat) {
    $data = [Console]::In.ReadLine()
    if ($null -eq $data) { break }
    if ($inventory) {
      if ($data -cnotmatch '\A\["pinen-inventory-proof-v1","[a-zA-Z0-9_-]{43}"\]\z') { throw 'Invalid inventory digest' }
    } elseif ($peer) {
      if ($data -cnotmatch '\A\["pinen-peer-proof-v1","[a-zA-Z0-9_-]{43}"\]\z') { throw 'Invalid peer digest' }
    } elseif ($data -cnotmatch '\A\["pinen-window-(chat-answer|change)-v1","[a-zA-Z0-9_-]{43}"\]\z') { throw 'Invalid digest' }
  }
  $provider = [System.Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider
  $scope = [System.Security.Cryptography.CngKeyOpenOptions]::UserKey
  if ($Mode -eq 'Enroll' -or ($Mode -eq 'Pair' -and ![System.Security.Cryptography.CngKey]::Exists($KeyName, $provider, $scope))) {
    $p = [System.Security.Cryptography.CngKeyCreationParameters]::new()
    $p.Provider = $provider
    $p.ExportPolicy = [System.Security.Cryptography.CngExportPolicies]::None
    $p.KeyUsage = [System.Security.Cryptography.CngKeyUsages]::Signing
    $p.Parameters.Add([System.Security.Cryptography.CngProperty]::new('Length', [BitConverter]::GetBytes(2048), [System.Security.Cryptography.CngPropertyOptions]::None))
    try { $key = [System.Security.Cryptography.CngKey]::Create([System.Security.Cryptography.CngAlgorithm]::Rsa, $KeyName, $p) }
    catch {
      # A parallel Pair may have created it; never overwrite a named key.
      if ($Mode -ne 'Pair') { throw }
      $key = [System.Security.Cryptography.CngKey]::Open($KeyName, $provider, $scope)
    }
  } else {
    $key = [System.Security.Cryptography.CngKey]::Open($KeyName, $provider, $scope)
  }
  try {
    if ($key.ExportPolicy -ne [System.Security.Cryptography.CngExportPolicies]::None) { throw 'Export policy' }
    $rsa = [System.Security.Cryptography.RSACng]::new($key)
    try {
      if (!$chat -and $Mode -ne 'Sign') { $out = $rsa.ExportSubjectPublicKeyInfo() }
      else {
        if (!$chat) { $data = [Console]::In.ReadLine() }
        if (!$data -or $data.Length -gt 512) { throw 'Invalid challenge' }
        $out = $rsa.SignData([Text.Encoding]::UTF8.GetBytes($data), [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
      }
      $encoded = [Convert]::ToBase64String($out).TrimEnd('=').Replace('+','-').Replace('/','_')
      if ($Mode -eq 'Pair') {
        if ($rsa.KeySize -ne 2048 -or !($key.KeyUsage -band [System.Security.Cryptography.CngKeyUsages]::Signing)) { throw 'Signing key' }
        $code = [Convert]::ToHexString([System.Security.Cryptography.SHA256]::HashData($out)).Substring(0,12).ToLowerInvariant()
        [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject ([ordered]@{spki = $encoded; code = $code})))
      } elseif (!$chat) { [Console]::Out.Write($encoded) }
    } finally { $rsa.Dispose() }
  } finally { $key.Dispose() }
  if ($chat) { [Console]::Out.WriteLine($encoded) }
  } while ($chat)
} catch {
  # Do not echo exception input or proof data. An empty response is failure.
  [Console]::Error.WriteLine('Device key operation unavailable.')
}
