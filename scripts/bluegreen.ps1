# Blue-green: start the idle color, check health, switch the Service, retire the old color
param([Parameter(Mandatory)][string]$Version, [string]$Broken = "none")
$active = kubectl get svc zd-bg -o jsonpath='{.spec.selector.slot}'
$idle = if ($active -eq "blue") { "green" } else { "blue" }
Write-Host "Active: $active. Deploying $Version to $idle."
docker build --build-arg APP_VERSION=$Version --build-arg BROKEN=$Broken -t zd-app:$Version .
kubectl set image deployment/zd-$idle app=zd-app:$Version
kubectl scale deployment/zd-$idle --replicas=3
kubectl rollout status deployment/zd-$idle --timeout=60s
if ($LASTEXITCODE -ne 0) {
  Write-Host "$idle is not healthy. Traffic stays on $active." -ForegroundColor Red
  kubectl scale deployment/zd-$idle --replicas=0; exit 1
}
kubectl set selector service zd-bg "app=zd-bg,slot=$idle"
Write-Host "Traffic switched to $idle." -ForegroundColor Green
Start-Sleep 10
kubectl scale deployment/zd-$active --replicas=0
Write-Host "To roll back: kubectl scale deployment/zd-$active --replicas=3, then kubectl set selector service zd-bg app=zd-bg,slot=$active"
