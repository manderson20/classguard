# Saves this Windows server's DHCP and DNS setup to one file on your desktop,
# for ClassGuard > Windows Import. It only reads; nothing on this server changes.
# Run it in PowerShell as administrator.
& {
  $export = [ordered]@{
    format = 'classguard-windows-export'; version = 1
    computer = "$env:COMPUTERNAME"; created = (Get-Date).ToUniversalTime().ToString('o')
    dhcp = $null; dns = $null; problems = @()
  }
  $iso = { param($d) if ($d) { ([datetime]$d).ToUniversalTime().ToString('o') } else { $null } }
  $options = {
    param($list)
    @($list | Where-Object { $_ } | ForEach-Object {
      [ordered]@{
        id = [int]$_.OptionId; name = "$($_.Name)"; value = @($_.Value | ForEach-Object { "$_" })
        policy = "$($_.PolicyName)"; vendorClass = "$($_.VendorClass)"; userClass = "$($_.UserClass)"
      }
    })
  }

  if (Get-Service DHCPServer -ErrorAction SilentlyContinue) {
    Write-Host 'Reading DHCP...'
    try {
      $scopes = @(Get-DhcpServerv4Scope -ErrorAction Stop | ForEach-Object {
        $id = $_.ScopeId
        Write-Host "  $id $($_.Name)"
        [ordered]@{
          scopeId = "$id"; mask = "$($_.SubnetMask)"; name = "$($_.Name)"; description = "$($_.Description)"
          state = "$($_.State)"; start = "$($_.StartRange)"; end = "$($_.EndRange)"
          leaseSeconds = [double]$_.LeaseDuration.TotalSeconds; superscope = "$($_.SuperscopeName)"
          exclusions = @(Get-DhcpServerv4ExclusionRange -ScopeId $id -ErrorAction Stop | ForEach-Object {
            [ordered]@{ start = "$($_.StartRange)"; end = "$($_.EndRange)" } })
          options = @(& $options (Get-DhcpServerv4OptionValue -ScopeId $id -All -ErrorAction SilentlyContinue))
          policies = @(Get-DhcpServerv4Policy -ScopeId $id -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name)" })
          reservations = @(Get-DhcpServerv4Reservation -ScopeId $id -ErrorAction Stop | ForEach-Object {
            [ordered]@{
              ip = "$($_.IPAddress)"; clientId = "$($_.ClientId)"; name = "$($_.Name)"; description = "$($_.Description)"
              options = @(& $options (Get-DhcpServerv4OptionValue -ReservedIP $_.IPAddress -All -ErrorAction SilentlyContinue))
            } })
          leases = @(Get-DhcpServerv4Lease -ScopeId $id -ErrorAction Stop | ForEach-Object {
            [ordered]@{ ip = "$($_.IPAddress)"; clientId = "$($_.ClientId)"; name = "$($_.HostName)"; state = "$($_.AddressState)"; expires = (& $iso $_.LeaseExpiryTime) } })
        }
      })
      $filters = Get-DhcpServerv4FilterList -ErrorAction SilentlyContinue
      $export.dhcp = [ordered]@{
        scopes = $scopes
        options = @(& $options (Get-DhcpServerv4OptionValue -All -ErrorAction SilentlyContinue))
        allowFilter = [bool]$filters.Allow; denyFilter = [bool]$filters.Deny
        ipv6Scopes = @(Get-DhcpServerv6Scope -ErrorAction SilentlyContinue).Count
      }
    } catch { $export.problems += "DHCP: $($_.Exception.Message)" }
  }

  if (Get-Service DNS -ErrorAction SilentlyContinue) {
    Write-Host 'Reading DNS...'
    try {
      $zones = @(Get-DnsServerZone -ErrorAction Stop | Where-Object { -not $_.IsAutoCreated -and $_.ZoneName -ne 'TrustAnchors' } | ForEach-Object {
        $zone = $_
        Write-Host "  $($zone.ZoneName)"
        $records = @()
        if ("$($zone.ZoneType)" -in 'Primary', 'Secondary') {
          try {
            $records = @(Get-DnsServerResourceRecord -ZoneName $zone.ZoneName -ErrorAction Stop | ForEach-Object {
              $r = [ordered]@{ name = "$($_.HostName)"; type = "$($_.RecordType)"; ttl = [int]$_.TimeToLive.TotalSeconds; dynamic = [bool]$_.Timestamp; value = $null }
              $d = $_.RecordData
              switch ($r.type) {
                'A'     { $r.value = "$($d.IPv4Address)" }
                'AAAA'  { $r.value = "$($d.IPv6Address)" }
                'CNAME' { $r.value = "$($d.HostNameAlias)" }
                'NS'    { $r.value = "$($d.NameServer)" }
                'PTR'   { $r.value = "$($d.PtrDomainName)" }
                'TXT'   { $r.value = "$($d.DescriptiveText)" }
                'MX'    { $r.value = "$($d.MailExchange)"; $r.priority = [int]$d.Preference }
                'SRV'   { $r.value = "$($d.DomainName)"; $r.priority = [int]$d.Priority; $r.weight = [int]$d.Weight; $r.port = [int]$d.Port }
              }
              $r
            })
          } catch { $export.problems += "DNS zone $($zone.ZoneName): $($_.Exception.Message)" }
        }
        [ordered]@{
          name = "$($zone.ZoneName)"; type = "$($zone.ZoneType)"; reverse = [bool]$zone.IsReverseLookupZone; paused = [bool]$zone.IsPaused
          servers = @($zone.MasterServers | Where-Object { $_ } | ForEach-Object { "$_" }); records = $records
        }
      })
      $export.dns = [ordered]@{
        zones = $zones
        forwarders = @((Get-DnsServerForwarder -ErrorAction SilentlyContinue).IPAddress | Where-Object { $_ } | ForEach-Object { "$_" })
      }
    } catch { $export.problems += "DNS: $($_.Exception.Message)" }
  }

  if (-not $export.dhcp -and -not $export.dns) { Write-Warning 'No DHCP or DNS could be read on this server.' }
  $export.problems | ForEach-Object { Write-Warning $_ }
  $file = Join-Path ([Environment]::GetFolderPath('Desktop')) "classguard-$($env:COMPUTERNAME).json"
  [IO.File]::WriteAllText($file, (ConvertTo-Json $export -Depth 10 -Compress))
  Write-Host "Saved $file. Upload it in ClassGuard under Windows Import."
}
