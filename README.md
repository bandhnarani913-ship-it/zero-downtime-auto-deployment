# Zero-Downtime CI/CD System with Monitoring

A Node.js app deployed on Kubernetes with rolling, blue-green and canary releases, a CI/CD pipeline,
Prometheus and Grafana monitoring, automatic rollback and autoscaling.

```mermaid
flowchart LR
  Dev[Developer] -->|git push| GH[GitHub]
  GH --> CI[GitHub Actions: test, build, push image]
  CI --> CD[Deploy job: kubectl set image]
  CD --> K8S[Kubernetes]
  K8S --> SVC[Service] --> PODS[Pods: old and new version]
  PODS -->|/metrics| PROM[Prometheus] --> GRAF[Grafana dashboard]
  PROM --> RB[Rollback watcher]
  RB -->|kubectl rollout undo| K8S
```

| Phase | What | Where |
|---|---|---|
| 1 | Real Kubernetes rolling update with probes | `k8s/rolling`, `scripts/deploy.ps1` |
| 2 | CI/CD pipeline | `.github/workflows/ci-cd.yml` |
| 3 | Blue-green and canary | `k8s/bluegreen`, `k8s/canary`, `scripts/bluegreen.ps1`, `scripts/canary.ps1` |
| 4 | Monitoring and automatic rollback | `k8s/monitoring`, `scripts/watch-rollback.ps1` |
| 5 | Autoscaling and failure proof | `k8s/rolling/hpa.yaml`, `scripts/probe.js` |

## Requirements
Docker Desktop with Kubernetes enabled (Settings, Kubernetes, Enable), Node.js, PowerShell.
Check: `kubectl get nodes` shows one node with status Ready.

## Start
```
npm install
npm test
.\scripts\setup.ps1
```
App http://localhost:8080, Grafana http://localhost:3001 (dashboard "Zero Downtime Deployment"), Prometheus http://localhost:9090.
If PowerShell blocks scripts: `Set-ExecutionPolicy -Scope Process Bypass`

## Demo 1: rolling update, no failed requests
Terminal A: `node scripts/probe.js`
Terminal B: `.\scripts\deploy.ps1 -Version 2.0.0`
Watch `failed=0` while the version count changes from 1.0.0 to 2.0.0. `kubectl get pods -w` shows pods being replaced one at a time.

## Demo 2: automatic rollback
Version that never becomes healthy (old pods keep serving, so no downtime):
`.\scripts\deploy.ps1 -Version 3.0.0 -Broken health`
The script detects the stalled rollout and runs `kubectl rollout undo`.

Version that is healthy but returns errors (caught by monitoring):
Terminal A: `node scripts/probe.js`   Terminal B: `.\scripts\watch-rollback.ps1`
Terminal C: `.\scripts\deploy.ps1 -Version 4.0.0 -Broken errors`
Grafana shows the error rate rising, then the watcher rolls back.

## Demo 3: blue-green (port 8081)
`kubectl apply -f k8s/bluegreen`
`node scripts/probe.js http://localhost:8081/api/info`
`.\scripts\bluegreen.ps1 -Version 2.0.0`

## Demo 4: canary (port 8082)
`kubectl apply -f k8s/canary`
`node scripts/probe.js http://localhost:8082/api/info`
`.\scripts\canary.ps1 -Version 2.0.0`  (about 10 percent of requests show 2.0.0)
`.\scripts\canary.ps1 -Promote` or `.\scripts\canary.ps1 -Abort`

## Demo 5: autoscaling
```
kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml
kubectl patch deployment metrics-server -n kube-system --type=json --patch-file k8s/optional/metrics-server-patch.json
kubectl apply -f k8s/rolling/hpa.yaml
node scripts/probe.js http://localhost:8080/api/info 40 10
kubectl get hpa -w
```

## CI/CD setup
1. Push this folder to your own GitHub repository (branch main).
2. The `build` job runs tests and pushes an image to GitHub Container Registry. Make the package public (Package settings, Change visibility) so the cluster can pull it.
3. The `deploy` job needs a self-hosted runner on your laptop (Repo Settings, Actions, Runners, New self-hosted runner), because GitHub cannot reach a cluster on your laptop. Without it, the build and test part still works.

## Troubleshooting
- Pod in ImagePullBackOff: the image is not on the cluster. With Docker Desktop, rebuild with `docker build`. With Minikube run `minikube image load zd-app:1.0.0`.
- LoadBalancer stays pending on Minikube: run `minikube tunnel`, or use `minikube service zd-app`.
- Prometheus shows no data: `kubectl get pods` and check that pods have the annotation prometheus.io/scrape.
