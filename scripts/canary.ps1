# Canary: 1 canary pod next to 9 stable pods (about 10 percent of users)
param([string]$Version, [switch]$Promote, [switch]$Abort, [string]$Broken = "none")
if ($Abort) { kubectl scale deployment/zd-canary --replicas=0; Write-Host "Canary removed."; exit }
if ($Promote) {
  $img = kubectl get deployment zd-canary -o jsonpath='{.spec.template.spec.containers[0].image}'
  kubectl set image deployment/zd-stable app=$img
  kubectl rollout status deployment/zd-stable --timeout=120s
  kubectl scale deployment/zd-canary --replicas=0
  Write-Host "Promoted $img to all users." -ForegroundColor Green; exit
}
docker build --build-arg APP_VERSION=$Version --build-arg BROKEN=$Broken -t zd-app:$Version .
kubectl set image deployment/zd-canary app=zd-app:$Version
kubectl scale deployment/zd-canary --replicas=1
kubectl rollout status deployment/zd-canary --timeout=60s
Write-Host "Canary $Version is running on 1 of 10 pods. Then run -Promote or -Abort." -ForegroundColor Yellow
