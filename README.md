# 🗑️ GVP Monitoring System

**Government-Only Web-Based Monitoring System for Garbage Vulnerable Points**

## 📌 Quick Overview

A complete government portal for tracking, verifying, and analyzing cleanliness at designated Garbage Vulnerable Points (GVPs) across the city. Features role-based access, photo-based verification, and scheduled AI analysis.

### Key Features

✅ **Role-Based Access Control** (Field Worker, Officer, Admin)  
✅ **Photo-Based Cleaning Verification** (Before/After)  
✅ **Scheduled AI Analysis** (Not real-time, batch processing)  
✅ **Complete Audit Trail** for all actions  
✅ **Offline Support** for field workers  
✅ **OpenStreetMap Integration** (No paid APIs)  
✅ **3-Day Cleaning Cycle** tracking  
✅ **Deployable on NIC/SDC/Azure Gov**

---

## 🏗️ System Architecture

```
┌─────────────────┐
│  Frontend       │  HTML/CSS/JavaScript + OpenStreetMap
│  (Role-Based)   │  
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Backend API    │  Node.js + Express + JWT Auth
│  (REST)         │  
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Database       │  PostgreSQL with full schema
│  (Audit Safe)   │  
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Analysis       │  Python + OpenCV (Scheduled via Cron)
│  (Batch Mode)   │  
└─────────────────┘
```

---

## 📁 Project Structure

```
gvp-monitoring-system/
├── backend/
│   ├── server.js              # Main Express server
│   ├── routes.js              # Additional API routes
│   ├── package.json           # Node dependencies
│   └── .env                   # Configuration (not in git)
├── frontend/
│   ├── login.html             # Login page
│   ├── worker-dashboard.html  # Field worker interface
│   ├── officer-dashboard.html # Officer monitoring view
│   └── admin-dashboard.html   # Admin management panel
├── database/
│   └── schema.sql             # Complete PostgreSQL schema
├── scripts/
│   ├── image_analysis.py      # AI analysis script
│   └── requirements.txt       # Python dependencies
├── docs/
│   ├── DEPLOYMENT.md          # Deployment guide
│   └── API.md                 # API documentation
├── uploads/                   # Image storage (created at runtime)
└── README.md                  # This file
```

---

## 🚀 Quick Start

### Prerequisites

- PostgreSQL 13+
- Node.js 18+
- Python 3.9+
- 4GB+ RAM

### Installation

```bash
# 1. Clone repository
git clone <repository-url>
cd gvp-monitoring-system

# 2. Setup database
psql -U postgres -c "CREATE DATABASE gvp_monitoring;"
psql -U postgres -d gvp_monitoring -f database/schema.sql

# 3. Install backend dependencies
cd backend
npm install
cp ../.env.example .env
# Edit .env with your configuration
nano .env

# 4. Install Python dependencies
cd ../scripts
pip3 install -r requirements.txt --break-system-packages

# 5. Start backend server
cd ../backend
npm start

# 6. Deploy frontend
# Copy frontend/* to your web server directory
# OR use http-server for development:
npx http-server ../frontend -p 3001
```

### Default Login

```
Username: admin
Password: Admin@123
```

**⚠️ CHANGE THIS IMMEDIATELY AFTER FIRST LOGIN**

---

## 👥 User Roles and Permissions

### 1️⃣ Field Worker

**Can:**
- View assigned GVPs only
- Upload before/after photos
- See own cleaning history

**Cannot:**
- See other wards
- Access analytics
- Manage users

### 2️⃣ Officer / Supervisor

**Can:**
- View all GVPs in their ward/zone
- Monitor cleaning status
- View before/after photos
- Access basic analytics

**Cannot:**
- Upload photos
- Edit system settings
- Manage users

### 3️⃣ Admin

**Can:**
- Full system access
- Create/edit GVPs
- Manage users
- View all analytics
- Configure system settings
- Access audit logs

---

## 🔧 API Endpoints

### Authentication

```http
POST /api/auth/login
Content-Type: application/json

{
  "username": "admin",
  "password": "Admin@123",
  "device_id": "web-123456"
}

Response:
{
  "success": true,
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "uuid",
    "username": "admin",
    "role": "admin",
    "full_name": "System Administrator"
  }
}
```

### Get GVPs (Role-Based)

```http
GET /api/gvp
Authorization: Bearer <token>

Response:
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "gvp_code": "W12-GVP-001",
      "location_name": "Market Chowk",
      "status": "clean",
      "priority": "high",
      "trend_status": "improving"
    }
  ]
}
```

### Upload Photo (Workers Only)

```http
POST /api/images/upload
Authorization: Bearer <token>
Content-Type: multipart/form-data

Fields:
- photo: <file>
- gvp_id: "uuid"
- cycle_id: "uuid"
- image_type: "before" | "after"
- gps_latitude: 18.5204
- gps_longitude: 73.8567

Response:
{
  "success": true,
  "data": {
    "id": "uuid",
    "file_path": "uploads/before/img-123.jpg",
    "uploaded_at": "2026-01-31T10:30:00Z"
  }
}
```

### Get Dashboard Data

```http
GET /api/dashboard/worker
Authorization: Bearer <token>

GET /api/dashboard/officer
Authorization: Bearer <token>

GET /api/dashboard/admin
Authorization: Bearer <token>
```

See `docs/API.md` for complete API documentation.

---

## 🤖 AI Analysis Details

### How It Works

1. **Scheduled Execution**: Runs via cron job (not real-time)
2. **Batch Processing**: Processes 50 images per run
3. **No GPU Required**: Uses CPU-only OpenCV
4. **Multiple Metrics**: Edge density, color variance, texture analysis

### Analysis Metrics

- **Garbage Score**: 0-100 (higher = more garbage)
- **Cleaning Effectiveness**: Percentage improvement
- **Trend Status**: Improving / Stable / Worsening
- **Confidence Level**: Based on multiple cycles

### Running Analysis

```bash
# Manual run
python3 scripts/image_analysis.py --batch-size 50

# Check overdue cycles
python3 scripts/image_analysis.py --check-overdue

# Reanalyze specific cycle
python3 scripts/image_analysis.py --reanalyze <cycle-id>
```

### Automated Scheduling

```bash
# Add to crontab
crontab -e

# Every 6 hours
0 */6 * * * cd /path/to/scripts && python3 image_analysis.py >> /var/log/gvp-analysis.log 2>&1
```

---

## 🗺️ Map Integration (OpenStreetMap)

### Why OpenStreetMap?

- ✅ No cost
- ✅ No API limits
- ✅ Government-friendly
- ✅ Works offline (cached tiles)

### Implementation

```javascript
// Using Leaflet.js
const map = L.map('mapContainer').setView([18.5204, 73.8567], 13);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors'
}).addTo(map);

// Add GVP markers
gvps.forEach(gvp => {
    const marker = L.marker([gvp.latitude, gvp.longitude])
        .bindPopup(`<b>${gvp.gvp_code}</b><br>${gvp.location_name}`)
        .addTo(map);
});
```

---

## 📊 Database Schema Highlights

### Core Tables

1. **users** - All system users with roles
2. **gvp** - Garbage Vulnerable Points
3. **cleaning_cycle** - 3-day cleaning cycles
4. **images** - Before/after photos
5. **analysis_result** - AI analysis results
6. **audit_log** - Complete audit trail

### Key Features

- UUID primary keys
- Role-based row-level security
- Automated triggers for timestamps
- Views for reporting
- Stored procedures for cycle management

---

## 🔐 Security Features

### Application Security

- ✅ JWT-based authentication
- ✅ Role-based access control (RBAC)
- ✅ Password hashing (bcrypt)
- ✅ Rate limiting on all endpoints
- ✅ CORS protection
- ✅ Helmet.js security headers
- ✅ SQL injection prevention (parameterized queries)
- ✅ XSS protection

### Data Security

- ✅ Complete audit logging
- ✅ Encrypted passwords
- ✅ Secure file uploads
- ✅ Hash-based duplicate detection
- ✅ No public image URLs

### Infrastructure Security

- ✅ Deployable behind government firewall
- ✅ No external API dependencies
- ✅ Database connection pooling
- ✅ Session timeout management

---

## 📈 Performance Considerations

### Backend Optimization

- Connection pooling (max 20 connections)
- Indexed database queries
- Efficient image storage structure
- Batch processing for analysis

### Image Optimization

- Max 5MB per upload
- Automatic resizing if needed
- Hash-based duplicate prevention
- Efficient file system structure

### Scaling

- Stateless backend (can run multiple instances)
- Database read replicas supported
- CDN can serve static frontend
- Analysis script can run on separate server

---

## 🔄 Backup and Recovery

### Database Backup

```bash
# Daily automated backup
pg_dump -U gvp_admin gvp_monitoring | gzip > backup_$(date +%Y%m%d).sql.gz
```

### Image Backup

```bash
# Sync to backup location
rsync -av uploads/ /backup/gvp-images/
```

### Restore Procedure

```bash
# Restore database
gunzip < backup_20260131.sql.gz | psql -U gvp_admin gvp_monitoring

# Restore images
rsync -av /backup/gvp-images/ uploads/
```

---

## 🐛 Troubleshooting

### Common Issues

**Problem**: Backend won't start  
**Solution**: Check database connection in `.env`

**Problem**: Image upload fails  
**Solution**: Check upload directory permissions: `chmod 755 uploads/`

**Problem**: Analysis script errors  
**Solution**: Verify OpenCV installation: `python3 -c "import cv2"`

**Problem**: Login fails  
**Solution**: Verify JWT_SECRET is set in `.env`

See `docs/DEPLOYMENT.md` for detailed troubleshooting.

---

## 📝 Development Roadmap

### Phase 1 (Current)
- [x] Core backend API
- [x] Database schema
- [x] Image analysis script
- [x] Basic frontend

### Phase 2 (Future)
- [ ] Mobile app (React Native)
- [ ] SMS notifications
- [ ] Advanced reporting
- [ ] Predictive analytics
- [ ] Integration with existing municipal systems

---

## 📄 License

**Proprietary - City Municipal Corporation**

This system is developed exclusively for City Municipal Corporation. Unauthorized access, use, or distribution is strictly prohibited.

© 2026 City Municipal Corporation. All Rights Reserved.

---

## 📞 Support and Contact

**Technical Support**  
IT Helpdesk: helpdesk@municipal.gov.in  
Phone: +91-XXX-XXXXXXX

**System Administrator**  
Email: admin@municipal.gov.in

**Project Manager**  
Email: pm@municipal.gov.in

---

## 🙏 Acknowledgments

- OpenStreetMap contributors
- Open-source community
- City Municipal Corporation IT Team

---

**Built with ❤️ for cleaner cities**
