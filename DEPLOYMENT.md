# GVP MONITORING SYSTEM - DEPLOYMENT GUIDE

## 📋 System Overview

<<<<<<< HEAD
This is a government-only web-based monitoring system for tracking Garbage Vulnerable Points (GVPs). The system features.:
=======
This is a government-only web-based monitoring system for tracking Garbage Vulnerable Points (GVPs). The system features:
>>>>>>> 26cee276abe4358bf9891aa95e5dc58188155143

- **Role-based access** (Field Worker, Officer, Admin)
- **Photo-based verification** (Before/After cleaning)
- **Scheduled AI analysis** (No real-time processing)
- **Audit trail** for all actions
- **Deployable on NIC/SDC/Azure Gov** infrastructure

---

## 🏗️ Architecture

```
Frontend (HTML/CSS/JS)
    ↓
Backend API (Node.js + Express)
    ↓
Database (PostgreSQL)
    ↓
Analysis Script (Python + OpenCV)
```

---

## 📦 Prerequisites

### Software Requirements

1. **PostgreSQL** 13 or higher
2. **Node.js** 18 or higher
3. **Python** 3.9 or higher
4. **OpenCV** system dependencies

### System Requirements

- **CPU**: 2+ cores
- **RAM**: 4GB minimum (8GB recommended)
- **Storage**: 50GB+ (for images)
- **OS**: Ubuntu 20.04+ / RHEL 8+ / Windows Server 2019+

---

## 🚀 Installation Steps

### 1. Database Setup

```bash
# Install PostgreSQL (Ubuntu/Debian)
sudo apt update
sudo apt install postgresql postgresql-contrib

# Start PostgreSQL service
sudo systemctl start postgresql
sudo systemctl enable postgresql

# Create database and user
sudo -u postgres psql

-- Inside psql:
CREATE DATABASE gvp_monitoring;
CREATE USER gvp_admin WITH ENCRYPTED PASSWORD 'your_secure_password';
GRANT ALL PRIVILEGES ON DATABASE gvp_monitoring TO gvp_admin;
\q

# Run schema
cd /path/to/gvp-monitoring-system
psql -U gvp_admin -d gvp_monitoring -f database/schema.sql
```

### 2. Backend Setup

```bash
# Navigate to backend directory
cd backend

# Install Node.js dependencies
npm install

# Copy environment file
cp ../.env.example .env

# Edit .env with your configuration
nano .env

# Test the server
npm start
```

### 3. Python Environment Setup

```bash
# Navigate to scripts directory
cd ../scripts

# Install Python dependencies
pip3 install -r requirements.txt --break-system-packages

# OR use virtual environment (recommended)
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt

# Test analysis script
python3 image_analysis.py --help
```

### 4. Frontend Deployment

```bash
# Copy frontend files to web server
sudo cp -r frontend/* /var/www/html/gvp-monitoring/

# OR configure Nginx
sudo nano /etc/nginx/sites-available/gvp-monitoring

# Sample Nginx config:
server {
    listen 80;
    server_name gvp.yourdomain.gov.in;
    root /var/www/html/gvp-monitoring;
    index login.html;

    location /api {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}

# Enable site and restart Nginx
sudo ln -s /etc/nginx/sites-available/gvp-monitoring /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl restart nginx
```

---

## 🔧 Configuration

### Environment Variables (.env)

```bash
# Database
DB_HOST=localhost
DB_PORT=5432
DB_NAME=gvp_monitoring
DB_USER=gvp_admin
DB_PASSWORD=your_secure_password

# Server
PORT=3000
NODE_ENV=production

# Security
JWT_SECRET=generate_a_very_long_random_string_here
```

### Generate JWT Secret

```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

---

## ⏰ Scheduled Tasks

### Setup Cron Jobs

```bash
# Edit crontab
crontab -e

# Add these lines:

# Run image analysis every 6 hours
0 */6 * * * cd /path/to/gvp-monitoring-system/scripts && /usr/bin/python3 image_analysis.py --batch-size 50 >> /var/log/gvp-analysis.log 2>&1

# Check overdue cycles daily at 6 AM
0 6 * * * cd /path/to/gvp-monitoring-system/scripts && /usr/bin/python3 image_analysis.py --check-overdue >> /var/log/gvp-overdue.log 2>&1
```

---

## 🔐 Security Hardening

### 1. Database Security

```sql
-- Restrict network access
-- Edit /etc/postgresql/*/main/pg_hba.conf
host    gvp_monitoring    gvp_admin    127.0.0.1/32    md5

-- Set strong password policy
ALTER USER gvp_admin WITH PASSWORD 'ComplexPassword123!@#';

-- Enable SSL
ALTER SYSTEM SET ssl = on;
```

### 2. Application Security

```bash
# Set proper file permissions
chmod 600 .env
chmod 700 uploads/

# Run backend as non-root user
sudo useradd -r -s /bin/false gvp-service
sudo chown -R gvp-service:gvp-service /path/to/gvp-monitoring-system
```

### 3. Firewall Configuration

```bash
# Allow only necessary ports
sudo ufw allow 22/tcp   # SSH
sudo ufw allow 80/tcp   # HTTP
sudo ufw allow 443/tcp  # HTTPS
sudo ufw enable
```

---

## 🔄 Process Management (systemd)

### Backend Service

Create `/etc/systemd/system/gvp-backend.service`:

```ini
[Unit]
Description=GVP Monitoring Backend
After=network.target postgresql.service

[Service]
Type=simple
User=gvp-service
WorkingDirectory=/path/to/gvp-monitoring-system/backend
Environment=NODE_ENV=production
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=10
StandardOutput=syslog
StandardError=syslog
SyslogIdentifier=gvp-backend

[Install]
WantedBy=multi-user.target
```

```bash
# Enable and start service
sudo systemctl daemon-reload
sudo systemctl enable gvp-backend
sudo systemctl start gvp-backend

# Check status
sudo systemctl status gvp-backend
```

---

## 📊 Monitoring and Logs

### Log Files

```bash
# Backend logs
tail -f /var/log/syslog | grep gvp-backend

# Analysis logs
tail -f /var/log/gvp-analysis.log

# Nginx logs
tail -f /var/log/nginx/access.log
tail -f /var/log/nginx/error.log
```

### Database Monitoring

```sql
-- Active connections
SELECT count(*) FROM pg_stat_activity WHERE datname = 'gvp_monitoring';

-- Database size
SELECT pg_size_pretty(pg_database_size('gvp_monitoring'));

-- Table sizes
SELECT 
    tablename,
    pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename)) AS size
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY pg_total_relation_size(schemaname||'.'||tablename) DESC;
```

---

## 🔄 Backup Strategy

### Database Backup

```bash
#!/bin/bash
# /usr/local/bin/backup-gvp-db.sh

BACKUP_DIR="/var/backups/gvp-monitoring"
DATE=$(date +%Y%m%d_%H%M%S)
BACKUP_FILE="$BACKUP_DIR/gvp_db_$DATE.sql.gz"

# Create backup directory
mkdir -p $BACKUP_DIR

# Dump database
pg_dump -U gvp_admin gvp_monitoring | gzip > $BACKUP_FILE

# Keep only last 30 days
find $BACKUP_DIR -name "gvp_db_*.sql.gz" -mtime +30 -delete

echo "Backup completed: $BACKUP_FILE"
```

```bash
# Add to crontab (daily at 2 AM)
0 2 * * * /usr/local/bin/backup-gvp-db.sh
```

### Image Backup

```bash
# Sync images to backup location
rsync -av --progress /path/to/uploads/ /backup/gvp-images/
```

---

## 🔍 Troubleshooting

### Backend won't start

```bash
# Check logs
journalctl -u gvp-backend -n 50

# Check port availability
sudo netstat -tlnp | grep 3000

# Test database connection
psql -U gvp_admin -d gvp_monitoring -c "SELECT NOW();"
```

### Image upload fails

```bash
# Check upload directory permissions
ls -la uploads/

# Check disk space
df -h

# Check file size limits
grep "client_max_body_size" /etc/nginx/nginx.conf
```

### Analysis script errors

```bash
# Check Python dependencies
pip3 list | grep opencv

# Test OpenCV
python3 -c "import cv2; print(cv2.__version__)"

# Check database connectivity
python3 scripts/image_analysis.py --check-overdue
```

---

## 📈 Performance Optimization

### Database Optimization

```sql
-- Analyze tables
ANALYZE;

-- Vacuum tables
VACUUM ANALYZE;

-- Create additional indexes if needed
CREATE INDEX CONCURRENTLY idx_images_uploaded_at ON images(uploaded_at DESC);
```

### Backend Optimization

```bash
# Use PM2 for clustering
npm install -g pm2
pm2 start backend/server.js -i max --name gvp-backend
pm2 save
pm2 startup
```

---

## 🌐 Azure Government Deployment

### Azure Database for PostgreSQL

```bash
# Create PostgreSQL server
az postgres server create \
  --resource-group gvp-rg \
  --name gvp-db-server \
  --location centralindia \
  --admin-user gvpadmin \
  --admin-password 'SecurePassword123!' \
  --sku-name GP_Gen5_2

# Create database
az postgres db create \
  --resource-group gvp-rg \
  --server-name gvp-db-server \
  --name gvp_monitoring

# Configure firewall (allow Azure services)
az postgres server firewall-rule create \
  --resource-group gvp-rg \
  --server-name gvp-db-server \
  --name AllowAzureServices \
  --start-ip-address 0.0.0.0 \
  --end-ip-address 0.0.0.0
```

### Azure App Service

```bash
# Create App Service
az webapp create \
  --resource-group gvp-rg \
  --plan gvp-service-plan \
  --name gvp-backend \
  --runtime "NODE|18-lts"

# Configure environment variables
az webapp config appsettings set \
  --resource-group gvp-rg \
  --name gvp-backend \
  --settings DB_HOST=gvp-db-server.postgres.database.azure.com \
             DB_USER=gvpadmin@gvp-db-server \
             DB_PASSWORD=SecurePassword123! \
             DB_NAME=gvp_monitoring
```

---

## 👥 User Management

### Create Admin User (First Time)

```sql
-- Already created by schema.sql
-- Default: username='admin', password='Admin@123'
-- CHANGE IMMEDIATELY AFTER FIRST LOGIN
```

### Add New Users via Admin Dashboard

1. Login as admin
2. Navigate to User Management
3. Click "Add User"
4. Fill in details and assign role
5. User will receive credentials

---

## 📞 Support

For technical support:
- IT Helpdesk: helpdesk@municipal.gov.in
- System Admin: admin@municipal.gov.in

---

## 📄 License

This system is developed for exclusive use by City Municipal Corporation.
Unauthorized access or distribution is prohibited.

**© 2026 City Municipal Corporation. All Rights Reserved.**
