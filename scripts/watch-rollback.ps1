# Watches the error rate in Prometheus and rolls back automatically when it is too high
param([string]$Deployment = "zd-app", [double]$Threshold = 5)
$q = [uri]::EscapeDataString('100 * sum(rate(http_requests_total{status=~"5.."}[30s])) / sum(rate(http_requests_total[30s]))')
Write-Host "Watching error rate. Rollback above $Threshold percent. Press Ctrl+C to stop."
while ($true) {
  try { $r = Invoke-RestMethod "http://localhost:9090/api/v1/query?query=$q"; $v = [double]($r.data.result[0].value[1]) } catch { $v = 0 }
  if ([double]::IsNaN($v)) { $v = 0 }
  Write-Host ("Error rate: {0:N1} percent" -f $v)
  if ($v -gt $Threshold) {
    Write-Host "Threshold exceeded. Rolling back." -ForegroundColor Red
    kubectl rollout undo deployment/$Deployment
    kubectl rollout status deployment/$Deployment
    break
  }
  Start-Sleep 5
}
