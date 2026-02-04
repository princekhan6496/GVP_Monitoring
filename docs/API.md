# GVP Monitoring System - API Documentation

**Base URL**: `http://localhost:3000/api`  
**Authentication**: JWT Bearer Token  
**Version**: 1.0

---

## Table of Contents

1. [Authentication](#authentication)
2. [GVP Management](#gvp-management)
3. [Image Upload](#image-upload)
4. [Dashboard](#dashboard)
5. [Analytics](#analytics)
6. [User Management](#user-management)
7. [Reports](#reports)
8. [System Settings](#system-settings)

---

## Authentication

### Login

```http
POST /api/auth/login
```

**Request Body:**
```json
{
  "username": "admin",
  "password": "Admin@123",
  "device_id": "web-12345"
}
```

**Response (200 OK):**
```json
{
  "success": true,
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "username": "admin",
    "full_name": "System Administrator",
    "role": "admin",
    "ward_id": null
  }
}
```

**Error Response (401 Unauthorized):**
```json
{
  "error": "Invalid credentials"
}
```

### Logout

```http
POST /api/auth/logout
Authorization: Bearer <token>
```

**Response (200 OK):**
```json
{
  "success": true,
  "message": "Logged out successfully"
}
```

### Get Current User Profile

```http
GET /api/auth/me
Authorization: Bearer <token>
```

**Response (200 OK):**
```json
{
  "success": true,
  "user": {
    "id": "uuid",
    "username": "worker1",
    "full_name": "Field Worker One",
    "role": "field_worker",
    "ward_id": 1,
    "phone": "9876543210",
    "email": "worker1@example.com",
    "created_at": "2026-01-01T00:00:00Z",
    "last_login": "2026-01-31T10:30:00Z"
  }
}
```

---

## GVP Management

### Get All GVPs (Role-Based Access)

```http
GET /api/gvp
Authorization: Bearer <token>
```

**Query Parameters:**
- `ward_id` (optional): Filter by ward
- `status` (optional): Filter by status (clean, dirty, overdue, pending)

**Response (200 OK):**
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "gvp_code": "W12-GVP-001",
      "ward_id": 12,
      "ward_name": "Ward 12 - Central",
      "zone_name": "Zone A",
      "location_name": "Market Chowk",
      "latitude": 18.5204,
      "longitude": 73.8567,
      "address": "Near City Hospital",
      "landmark": "Bus Stop",
      "gvp_type": "market area",
      "status": "clean",
      "priority": "high",
      "assigned_worker_id": "uuid",
      "worker_name": "John Doe",
      "trend_status": "improving",
      "cleaning_effectiveness": 75.5,
      "is_active": true,
      "created_at": "2026-01-15T00:00:00Z"
    }
  ]
}
```

### Get Single GVP Details

```http
GET /api/gvp/:id
Authorization: Bearer <token>
```

**Response (200 OK):**
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "gvp_code": "W12-GVP-001",
    "location_name": "Market Chowk",
    "ward_name": "Ward 12 - Central",
    "worker_name": "John Doe",
    "worker_phone": "9876543210",
    "recent_cycles": [
      {
        "id": "cycle-uuid",
        "cycle_number": 45,
        "status": "completed",
        "actual_completion_date": "2026-01-30T14:30:00Z",
        "trend_status": "improving",
        "cleaning_effectiveness": 82.3,
        "before_score": 75.2,
        "after_score": 13.3
      }
    ]
  }
}
```

### Create New GVP (Admin Only)

```http
POST /api/gvp
Authorization: Bearer <token>
```

**Request Body:**
```json
{
  "gvp_code": "W12-GVP-005",
  "ward_id": 12,
  "location_name": "New Market Area",
  "latitude": 18.5205,
  "longitude": 73.8568,
  "address": "Near Railway Station",
  "landmark": "Main Road Junction",
  "gvp_type": "commercial area",
  "assigned_worker_id": "worker-uuid",
  "priority": "medium"
}
```

**Response (201 Created):**
```json
{
  "success": true,
  "data": {
    "id": "new-gvp-uuid",
    "gvp_code": "W12-GVP-005",
    "status": "pending",
    "created_at": "2026-01-31T10:45:00Z"
  }
}
```

### Update GVP (Admin Only)

```http
PUT /api/gvp/:id
Authorization: Bearer <token>
```

**Request Body (partial update):**
```json
{
  "location_name": "Updated Market Area",
  "priority": "high",
  "assigned_worker_id": "new-worker-uuid"
}
```

**Response (200 OK):**
```json
{
  "success": true,
  "data": {
    "id": "gvp-uuid",
    "updated_at": "2026-01-31T10:50:00Z"
  }
}
```

---

## Image Upload

### Upload Photo (Field Workers Only)

```http
POST /api/images/upload
Authorization: Bearer <token>
Content-Type: multipart/form-data
```

**Form Data:**
- `photo` (file): Image file (JPEG/PNG, max 5MB)
- `gvp_id` (string): GVP UUID
- `cycle_id` (string, optional): Cleaning cycle UUID
- `image_type` (string): "before" or "after"
- `gps_latitude` (number, optional): GPS latitude
- `gps_longitude` (number, optional): GPS longitude

**Response (201 Created):**
```json
{
  "success": true,
  "data": {
    "id": "image-uuid",
    "gvp_id": "gvp-uuid",
    "cycle_id": "cycle-uuid",
    "image_type": "before",
    "file_path": "uploads/before/img-1706693400000-abc123.jpg",
    "file_name": "img-1706693400000-abc123.jpg",
    "file_size_kb": 2048,
    "uploaded_at": "2026-01-31T11:00:00Z"
  },
  "message": "Photo uploaded successfully"
}
```

**Error Responses:**

**400 Bad Request - Duplicate Image:**
```json
{
  "error": "Duplicate image detected"
}
```

**400 Bad Request - Before Photo Required:**
```json
{
  "error": "Before photo must be uploaded first"
}
```

**400 Bad Request - Minimum Time Gap:**
```json
{
  "error": "Minimum 5 minutes gap required between photos"
}
```

**403 Forbidden - Not Assigned:**
```json
{
  "error": "GVP not assigned to you"
}
```

### Get Images for GVP

```http
GET /api/images/gvp/:gvp_id
Authorization: Bearer <token>
```

**Query Parameters:**
- `cycle_id` (optional): Filter by cycle
- `image_type` (optional): Filter by type (before/after)

**Response (200 OK):**
```json
{
  "success": true,
  "data": [
    {
      "id": "image-uuid",
      "gvp_id": "gvp-uuid",
      "cycle_id": "cycle-uuid",
      "cycle_number": 45,
      "cycle_status": "completed",
      "image_type": "before",
      "file_path": "uploads/before/img-123.jpg",
      "file_size_kb": 2048,
      "uploaded_by": "worker-uuid",
      "uploaded_by_name": "John Doe",
      "uploaded_at": "2026-01-30T10:00:00Z",
      "is_analyzed": true,
      "analysis_score": 75.2
    }
  ]
}
```

### Get Image File

```http
GET /api/images/file/:image_id
Authorization: Bearer <token>
```

**Response (200 OK):**
Returns the actual image file with appropriate `Content-Type` header.

**Error Response (403 Forbidden):**
```json
{
  "error": "Access denied"
}
```

---

## Dashboard

### Worker Dashboard

```http
GET /api/dashboard/worker
Authorization: Bearer <token>
Role: field_worker
```

**Response (200 OK):**
```json
{
  "success": true,
  "data": {
    "assigned_gvps": [
      {
        "id": "gvp-uuid",
        "gvp_code": "W12-GVP-001",
        "location_name": "Market Chowk",
        "status": "pending",
        "priority": "high",
        "ward_name": "Ward 12",
        "cycle_number": 46,
        "cycle_status": "pending",
        "expected_completion_date": "2026-02-01",
        "before_photo_id": null,
        "after_photo_id": null
      }
    ],
    "stats": {
      "total_assigned": 15,
      "cleaned": 10,
      "overdue": 2,
      "completed_this_week": 5
    }
  }
}
```

### Officer Dashboard

```http
GET /api/dashboard/officer
Authorization: Bearer <token>
Role: officer, admin
```

**Response (200 OK):**
```json
{
  "success": true,
  "data": {
    "summary": [
      {
        "ward_name": "Ward 12 - Central",
        "zone_name": "Zone A",
        "total_gvps": 50,
        "clean_gvps": 35,
        "overdue_gvps": 5,
        "completed_last_week": 42,
        "avg_cleaning_effectiveness": 78.5,
        "worsening_gvps": 3
      }
    ],
    "overdue_gvps": [
      {
        "id": "gvp-uuid",
        "gvp_code": "W12-GVP-003",
        "location_name": "Bus Stand",
        "ward_name": "Ward 12",
        "expected_completion_date": "2026-01-28",
        "days_overdue": 3
      }
    ],
    "recent_activities": [
      {
        "id": "cycle-uuid",
        "gvp_code": "W12-GVP-001",
        "location_name": "Market Chowk",
        "ward_name": "Ward 12",
        "status": "completed",
        "actual_completion_date": "2026-01-30T14:30:00Z",
        "worker_name": "John Doe"
      }
    ]
  }
}
```

### Admin Dashboard

```http
GET /api/dashboard/admin
Authorization: Bearer <token>
Role: admin
```

**Response (200 OK):**
```json
{
  "success": true,
  "data": {
    "system_stats": {
      "total_gvps": 500,
      "total_workers": 50,
      "total_wards": 25,
      "overdue_count": 25,
      "completed_this_week": 420,
      "images_uploaded_this_week": 840
    },
    "ward_summary": [
      {
        "ward_name": "Ward 1 - Central",
        "zone_name": "Zone A",
        "total_gvps": 20,
        "clean_count": 15,
        "overdue_count": 2,
        "avg_effectiveness": 82.5
      }
    ],
    "trend_distribution": [
      { "trend_status": "improving", "count": 250 },
      { "trend_status": "stable", "count": 200 },
      { "trend_status": "worsening", "count": 50 }
    ],
    "top_workers": [
      {
        "worker_id": "uuid",
        "full_name": "John Doe",
        "total_cleanings": 150,
        "completed_cleanings": 145,
        "avg_effectiveness": 85.2
      }
    ]
  }
}
```

---

## Analytics

### Get Analysis Results for GVP

```http
GET /api/analytics/gvp/:gvp_id
Authorization: Bearer <token>
Role: officer, admin
```

**Query Parameters:**
- `limit` (optional, default: 10): Number of results

**Response (200 OK):**
```json
{
  "success": true,
  "data": [
    {
      "id": "analysis-uuid",
      "gvp_id": "gvp-uuid",
      "cycle_id": "cycle-uuid",
      "cycle_number": 45,
      "analysis_date": "2026-01-30T15:00:00Z",
      "before_score": 75.2,
      "after_score": 13.3,
      "cleaning_effectiveness": 82.3,
      "trend_status": "improving",
      "trend_confidence": 85.0,
      "cycles_analyzed": 4
    }
  ]
}
```

### Get Trend Report

```http
GET /api/analytics/trends
Authorization: Bearer <token>
Role: officer, admin
```

**Query Parameters:**
- `ward_id` (optional): Filter by ward
- `zone` (optional): Filter by zone
- `days` (optional, default: 30): Number of days to analyze

**Response (200 OK):**
```json
{
  "success": true,
  "data": [
    {
      "gvp_code": "W12-GVP-001",
      "location_name": "Market Chowk",
      "ward_name": "Ward 12",
      "zone_name": "Zone A",
      "trend_status": "improving",
      "trend_confidence": 85.0,
      "cleaning_effectiveness": 82.3,
      "analysis_date": "2026-01-30T15:00:00Z",
      "cycles_analyzed": 4
    }
  ]
}
```

### Get Cleaning Effectiveness Report

```http
GET /api/analytics/effectiveness
Authorization: Bearer <token>
Role: officer, admin
```

**Query Parameters:**
- `start_date` (optional): Start date (YYYY-MM-DD)
- `end_date` (optional): End date (YYYY-MM-DD)
- `ward_id` (optional): Filter by ward

**Response (200 OK):**
```json
{
  "success": true,
  "data": [
    {
      "gvp_code": "W12-GVP-001",
      "location_name": "Market Chowk",
      "ward_name": "Ward 12",
      "avg_effectiveness": 82.5,
      "avg_before_score": 72.3,
      "avg_after_score": 12.7,
      "total_analyses": 30
    }
  ]
}
```

---

## User Management

### Get All Users (Admin Only)

```http
GET /api/users
Authorization: Bearer <token>
Role: admin
```

**Query Parameters:**
- `role` (optional): Filter by role
- `ward_id` (optional): Filter by ward

**Response (200 OK):**
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "username": "worker1",
      "full_name": "John Doe",
      "role": "field_worker",
      "ward_id": 12,
      "ward_name": "Ward 12",
      "phone": "9876543210",
      "email": "john@example.com",
      "is_active": true,
      "created_at": "2026-01-01T00:00:00Z",
      "last_login": "2026-01-31T10:00:00Z"
    }
  ]
}
```

### Create New User (Admin Only)

```http
POST /api/users
Authorization: Bearer <token>
Role: admin
```

**Request Body:**
```json
{
  "username": "newworker",
  "password": "SecurePass123!",
  "full_name": "New Worker",
  "role": "field_worker",
  "ward_id": 12,
  "phone": "9876543211",
  "email": "newworker@example.com"
}
```

**Response (201 Created):**
```json
{
  "success": true,
  "data": {
    "id": "new-user-uuid",
    "username": "newworker",
    "full_name": "New Worker",
    "role": "field_worker",
    "ward_id": 12,
    "is_active": true
  }
}
```

### Update User (Admin Only)

```http
PUT /api/users/:id
Authorization: Bearer <token>
Role: admin
```

**Request Body (partial update):**
```json
{
  "full_name": "Updated Name",
  "phone": "9876543212",
  "is_active": false
}
```

### Reset User Password (Admin Only)

```http
POST /api/users/:id/reset-password
Authorization: Bearer <token>
Role: admin
```

**Request Body:**
```json
{
  "new_password": "NewSecurePass123!"
}
```

**Response (200 OK):**
```json
{
  "success": true,
  "message": "Password reset successfully"
}
```

---

## Reports

### Compliance Report

```http
GET /api/reports/compliance
Authorization: Bearer <token>
Role: officer, admin
```

**Query Parameters:**
- `start_date` (optional): Start date (YYYY-MM-DD)
- `end_date` (optional): End date (YYYY-MM-DD)
- `ward_id` (optional): Filter by ward

**Response (200 OK):**
```json
{
  "success": true,
  "data": [
    {
      "ward_name": "Ward 12 - Central",
      "zone_name": "Zone A",
      "total_gvps": 50,
      "total_cycles": 150,
      "completed_cycles": 135,
      "overdue_cycles": 10,
      "missed_cycles": 5,
      "compliance_percentage": 90.0
    }
  ]
}
```

---

## System Settings

### Get All Settings (Admin Only)

```http
GET /api/settings
Authorization: Bearer <token>
Role: admin
```

**Response (200 OK):**
```json
{
  "success": true,
  "data": [
    {
      "setting_key": "cleaning_cycle_days",
      "setting_value": "3",
      "setting_type": "integer",
      "description": "Default cleaning frequency in days",
      "category": "cleaning",
      "is_editable": true
    }
  ]
}
```

### Update Setting (Admin Only)

```http
PUT /api/settings/:key
Authorization: Bearer <token>
Role: admin
```

**Request Body:**
```json
{
  "value": "5"
}
```

**Response (200 OK):**
```json
{
  "success": true,
  "data": {
    "setting_key": "min_photo_gap_minutes",
    "setting_value": "5",
    "updated_at": "2026-01-31T11:30:00Z"
  }
}
```

---

## Error Responses

### Standard Error Format

```json
{
  "error": "Error message description"
}
```

### Common HTTP Status Codes

- `200 OK`: Request successful
- `201 Created`: Resource created successfully
- `400 Bad Request`: Invalid request parameters
- `401 Unauthorized`: Authentication required
- `403 Forbidden`: Insufficient permissions
- `404 Not Found`: Resource not found
- `500 Internal Server Error`: Server error

---

## Rate Limiting

- **General API**: 100 requests per 15 minutes per IP
- **Login Endpoint**: 5 requests per 15 minutes per IP

**Rate Limit Headers:**
```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 95
X-RateLimit-Reset: 1706693400
```

---

## Pagination (Future Enhancement)

Currently not implemented. All list endpoints return full results.

Future format:
```http
GET /api/gvp?page=1&limit=20
```

---

## Webhooks (Future Enhancement)

Planned for future versions to notify external systems of events.

---

**API Version**: 1.0  
**Last Updated**: January 31, 2026  
**Contact**: api-support@municipal.gov.in
