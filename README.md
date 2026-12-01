# Zero-Downtime Auto-Deployment System (Complete v4)

## 1. Run Locally in VS Code / PowerShell (100% Working)
```powershell
npm install
npm test
npm start
```
Open `http://localhost:3000` in your browser.
- **Admin Login:** `admin` / `admin123` (Deploy, Rollback, Clear Audit)
- **Viewer Login:** `viewer` / `viewer123` (Read-only; server enforces 403 RBAC)

## 2. Run with Local Docker (Optional)
```powershell
docker build -t zd-app:1.2.4 .
docker run -p 3000:3000 zd-app:1.2.4
```

## 3. Deploy to Local Kubernetes / Minikube / Docker Desktop (Optional)
```powershell
kubectl apply -f k8s/deployment.yaml
kubectl apply -f k8s/service.yaml
kubectl get pods
kubectl rollout status deployment/zd-app
```
