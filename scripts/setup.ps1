# Builds the first image and starts rolling deployment + monitoring
docker build -t zd-app:1.0.0 .
kubectl apply -f k8s/rolling
kubectl apply -f k8s/monitoring
kubectl get pods
Write-Host "App: http://localhost:8080  Grafana: http://localhost:3001  Prometheus: http://localhost:9090"
