# Rolling update with automatic rollback if the new version never becomes healthy
param([Parameter(Mandatory)][string]$Version, [string]$Broken = "none")
docker build --build-arg APP_VERSION=$Version --build-arg BROKEN=$Broken -t zd-app:$Version .
kubectl set image deployment/zd-app app=zd-app:$Version
kubectl rollout status deployment/zd-app --timeout=60s
if ($LASTEXITCODE -ne 0) {
  Write-Host "Rollout failed. Rolling back to the previous version." -ForegroundColor Red
  kubectl rollout undo deployment/zd-app
  kubectl rollout status deployment/zd-app
} else { Write-Host "Version $Version is live." -ForegroundColor Green }
