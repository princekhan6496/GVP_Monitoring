const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs/promises');

const crypto = require('crypto');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;

const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
// =====================================================
// DATABASE CONNECTION
// =====================================================
const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 5432,
    database: process.env.DB_NAME || 'gvp_monitoring',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
});

// Test database connection
pool.query('SELECT NOW()', (err, res) => {
    if (err) {
        console.error('❌ Database connection failed:', err);
        process.exit(1);
    }
    console.log('✅ Database connected:', res.rows[0].now);
});

// =====================================================
// MIDDLEWARE CONFIGURATION
// =====================================================

app.use(helmet());
app.use(cors({
    origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3001', 'http://127.0.0.1:3001'],
    credentials: true
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Rate limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100
});
app.use('/api/', limiter);

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5
});

app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    next();
});

// ✅ SERVE STATIC FILES FOR UPLOADED IMAGES
app.use('/uploads', (req, res, next) => {
    // Add CORS headers
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type');
    next();
}, express.static('./uploads', {
    // Handle different path separators
    redirect: false,
    fallthrough: false,
    dotfiles: 'deny'
}));

// =====================================================
// FILE UPLOAD CONFIGURATION - SIMPLIFIED
// =====================================================

const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';

const ensureDirectories = async () => {
    const dirs = [`${UPLOAD_DIR}/before`, `${UPLOAD_DIR}/after`, `${UPLOAD_DIR}/complaints`, `${UPLOAD_DIR}/contractor`];
    for (const dir of dirs) {
        await fs.mkdir(dir, { recursive: true }).catch(() => {});
    }
};

ensureDirectories().catch(console.error);

// Single flexible multer instance
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        // Default to complaints folder
        let folder = `${UPLOAD_DIR}/complaints`;
        
        // Determine folder based on body parameter
        if (req.body && req.body.image_type === 'before') {
            folder = `${UPLOAD_DIR}/before`;
        } else if (req.body && req.body.image_type === 'after') {
            folder = `${UPLOAD_DIR}/after`;
        }
        
        cb(null, folder);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, `img-${uniqueSuffix}${path.extname(file.originalname)}`);
    }
});

const fileFilter = (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png'];
    if (allowedTypes.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error('Invalid file type. Only JPEG and PNG allowed.'));
    }
};

const upload = multer({
    storage: storage,
    fileFilter: fileFilter,
    limits: { fileSize: 5 * 1024 * 1024 }
}).any();

// Multer error handling middleware wrapper
const handleUploadErrors = (err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        console.error('Multer error:', err.message);
        return res.status(400).json({ error: `Upload error: ${err.message}` });
    } else if (err) {
        console.error('Upload middleware error:', err.message);
        return res.status(400).json({ error: err.message || 'Upload failed' });
    }
    next();
};

// =====================================================
// AUTHENTICATION MIDDLEWARE
// =====================================================

const JWT_SECRET = process.env.JWT_SECRET || 'change-this-in-production';
const JWT_EXPIRY = '8h';

const authenticateToken = async (req, res, next) => {
    try {
        const authHeader = req.headers['authorization'];
        const token = authHeader && authHeader.split(' ')[1];

        if (!token) {
            return res.status(401).json({ error: 'Access token required' });
        }

        jwt.verify(token, JWT_SECRET, async (err, decoded) => {
            if (err) {
                return res.status(403).json({ error: 'Invalid or expired token' });
            }

            const userResult = await pool.query(
                'SELECT id, username, role, ward_id, full_name, is_active FROM users WHERE id = $1',
                [decoded.userId]
            );

            if (userResult.rows.length === 0 || !userResult.rows[0].is_active) {
                return res.status(403).json({ error: 'User not found or inactive' });
            }

            req.user = userResult.rows[0];
            next();
        });
    } catch (error) {
        console.error('Auth error:', error);
        res.status(500).json({ error: 'Authentication failed' });
    }
};

const requireRole = (...allowedRoles) => {
    return (req, res, next) => {
        const userRole = req.user?.role?.trim().toLowerCase();

        if (!userRole || !allowedRoles.includes(userRole)) {
            console.log("❌ Role mismatch:", userRole, allowedRoles);
            return res.status(403).json({ error: 'Insufficient permissions' });
        }

        next();
    };
};

const logAudit = async (userId, action, entityType, entityId, requestData, ipAddress) => {
    try {
        await pool.query(
            `INSERT INTO audit_log (user_id, username, role, action, entity_type, entity_id, 
             ip_address, request_data, response_status)
             SELECT $1, username, role, $2, $3, $4, $5, $6, 'success'
             FROM users WHERE id = $1`,
            [userId, action, entityType, entityId, ipAddress, requestData ? JSON.stringify(requestData) : null]
        );
    } catch (error) {
        console.error('Audit log failed:', error);
    }
};

// =====================================================
// AUTHENTICATION ROUTES
// =====================================================

app.post('/api/auth/login', loginLimiter, async (req, res) => {
    const client = await pool.connect();
    try {
        const { username, password, device_id } = req.body;

        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password required' });
        }

        const result = await client.query(
            'SELECT id, username, password_hash, role, ward_id, full_name, is_active FROM users WHERE username = $1',
            [username.toLowerCase()]
        );

        if (result.rows.length === 0) {
            await logAudit(null, 'login_failed', 'user', null, { username }, req.ip);
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        const user = result.rows[0];

        if (!user.is_active) {
            return res.status(403).json({ error: 'Account is inactive' });
        }

        const passwordMatch = await bcrypt.compare(password, user.password_hash);

        if (!passwordMatch) {
            await logAudit(user.id, 'login_failed', 'user', user.id, null, req.ip);
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        await client.query(
            'UPDATE users SET last_login = NOW(), device_id = $1 WHERE id = $2',
            [device_id, user.id]
        );

        const token = jwt.sign(
            { userId: user.id, username: user.username, role: user.role, ward_id: user.ward_id },
            JWT_SECRET,
            { expiresIn: JWT_EXPIRY }
        );

        await logAudit(user.id, 'login_success', 'user', user.id, null, req.ip);

        res.json({
            success: true,
            token,
            user: {
                id: user.id,
                username: user.username,
                full_name: user.full_name,
                role: user.role,
                ward_id: user.ward_id
            }
        });

    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ error: 'Login failed' });
    } finally {
        client.release();
    }
});

app.post('/api/auth/logout', authenticateToken, async (req, res) => {
    try {
        await logAudit(req.user.id, 'logout', 'user', req.user.id, null, req.ip);
        res.json({ success: true, message: 'Logged out successfully' });
    } catch (error) {
        res.status(500).json({ error: 'Logout failed' });
    }
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, username, full_name, role, ward_id, phone, email, created_at, last_login
             FROM users WHERE id = $1`,
            [req.user.id]
        );

        res.json({ success: true, user: result.rows[0] });
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch profile' });
    }
});

// =====================================================
// GVP ROUTES
// =====================================================
app.get('/api/gvp', authenticateToken, async (req, res) => {
    try {
        const { ward_id, status } = req.query;

        let query = `
            SELECT 
                g.*, 
                w.ward_name, 
                w.zone_name, 
                u.full_name as worker_name,

                ar.trend_status, 
                ar.cleaning_effectiveness,

                lc.last_cleaned_at

            FROM gvp g

            LEFT JOIN wards w 
                ON g.ward_id = w.id

            LEFT JOIN users u 
                ON g.assigned_worker_id = u.id

            LEFT JOIN LATERAL (
                SELECT trend_status, cleaning_effectiveness
                FROM analysis_result
                WHERE gvp_id = g.id
                ORDER BY analysis_date DESC
                LIMIT 1
            ) ar ON TRUE

            LEFT JOIN LATERAL (
                SELECT actual_completion_date AS last_cleaned_at
                FROM cleaning_cycle
                WHERE gvp_id = g.id 
                AND status = 'completed'
                ORDER BY actual_completion_date DESC
                LIMIT 1
            ) lc ON TRUE

            WHERE g.is_active = TRUE
        `;

        const params = [];
        let paramIndex = 1;

        if (req.user.role === 'field_worker') {
            query += ` AND g.assigned_worker_id = $${paramIndex}`;
            params.push(req.user.id);
            paramIndex++;
        } 
        else if (req.user.role === 'officer' && req.user.ward_id) {
            query += ` AND g.ward_id = $${paramIndex}`;
            params.push(req.user.ward_id);
            paramIndex++;
        }

        if (ward_id) {
            query += ` AND g.ward_id = $${paramIndex}`;
            params.push(ward_id);
            paramIndex++;
        }

        if (status) {
            query += ` AND g.status = $${paramIndex}`;
            params.push(status);
            paramIndex++;
        }

        query += ` ORDER BY g.priority DESC, g.gvp_code`;

        const result = await pool.query(query, params);

        res.json({
            success: true,
            data: result.rows
        });

    } catch (error) {
        console.error('Fetch GVPs error:', error);
        res.status(500).json({
            error: 'Failed to fetch GVPs'
        });
    }
});

app.get('/api/gvp/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        console.log(`[GVP Details] User: ${req.user.username}, Role: ${req.user.role}, Ward: ${req.user.ward_id}, Requested GVP: ${id}`);

        let query = `
            SELECT g.*, w.ward_name, w.zone_name, u.full_name as worker_name, u.phone as worker_phone
            FROM gvp g
            LEFT JOIN wards w ON g.ward_id = w.id
            LEFT JOIN users u ON g.assigned_worker_id = u.id
            WHERE g.id = $1 AND g.is_active = TRUE
        `;
        
        const params = [id];

        if (req.user.role === 'field_worker') {
            query += ' AND g.assigned_worker_id = $2';
            params.push(req.user.id);
        } else if (req.user.role === 'officer' && req.user.ward_id) {
            query += ' AND g.ward_id = $2';
            params.push(req.user.ward_id);
        }

        console.log(`[GVP Details] Query: ${query.substring(0, 100)}...`);
        console.log(`[GVP Details] Params:`, params);

        const result = await pool.query(query, params);
        console.log(`[GVP Details] Query returned ${result.rows.length} rows`);

        if (result.rows.length === 0) {
            console.log(`[GVP Details] GVP not found - no rows returned`);
            return res.status(404).json({ error: 'GVP not found' });
        }

        console.log(`[GVP Details] GVP found:`, result.rows[0].gvp_code);

        const cyclesResult = await pool.query(
            `SELECT cc.*, ar.trend_status, ar.cleaning_effectiveness, ar.before_score, ar.after_score,
                    before_img.file_path as before_photo_path, after_img.file_path as after_photo_path
             FROM cleaning_cycle cc
             LEFT JOIN analysis_result ar ON cc.id = ar.cycle_id
             LEFT JOIN images before_img ON cc.before_photo_id = before_img.id
             LEFT JOIN images after_img ON cc.after_photo_id = after_img.id
             WHERE cc.gvp_id = $1
             ORDER BY cc.cycle_number DESC
             LIMIT 5`,
            [id]
        );

        console.log(`[GVP Details] Found ${cyclesResult.rows.length} cycles`);

        // Normalize image paths in cycles
        const normalizedCycles = cyclesResult.rows.map(cycle => ({
            ...cycle,
            before_photo_path: cycle.before_photo_path ? getUrlPath(cycle.before_photo_path) : null,
            after_photo_path: cycle.after_photo_path ? getUrlPath(cycle.after_photo_path) : null
        }));

        const response = { 
            success: true, 
            data: { ...result.rows[0], recent_cycles: normalizedCycles } 
        };

        console.log(`[GVP Details] Sending response with success:true, gvp_code: ${result.rows[0].gvp_code}`);
        res.json(response);
    } catch (error) {
        console.error('[GVP Details] Error details:', error.message);
        console.error('[GVP Details] Stack:', error.stack);
        res.status(500).json({ error: 'Failed to fetch GVP', details: error.message });
    }
});

// ✅ GET IMAGES FOR A CYCLE
app.get('/api/cycles/:cycleId/images', authenticateToken, async (req, res) => {
    try {
        const { cycleId } = req.params;

        // Verify user has access to this cycle
        const cycleCheck = await pool.query(
            `SELECT cc.gvp_id, g.ward_id 
             FROM cleaning_cycle cc
             JOIN gvp g ON cc.gvp_id = g.id
             WHERE cc.id = $1`,
            [cycleId]
        );

        if (cycleCheck.rows.length === 0) {
            return res.status(404).json({ error: 'Cycle not found' });
        }

        const wardId = cycleCheck.rows[0].ward_id;

        // Check permissions
        if (req.user.role === 'officer' && req.user.ward_id && req.user.ward_id !== wardId) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const imagesResult = await pool.query(
            `SELECT id, gvp_id, cycle_id, image_type, file_path, file_name, 
                    uploaded_at, uploaded_by, gps_latitude, gps_longitude
             FROM images
             WHERE cycle_id = $1
             ORDER BY uploaded_at DESC`,
            [cycleId]
        );

        res.json({ success: true, data: imagesResult.rows });
    } catch (error) {
        console.error('Fetch images error:', error);
        res.status(500).json({ error: 'Failed to fetch images' });
    }
});

app.post('/api/gvp', authenticateToken, requireRole('admin', 'officer'), async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        let {
            gvp_code, ward_id, location_name, latitude, longitude,
            address, landmark, gvp_type, assigned_worker_id, priority
        } = req.body;

        // Officer ward override - force their assigned ward
        if (req.user.role === 'officer') {
            ward_id = req.user.ward_id;
        }

        if (!gvp_code || !ward_id || !location_name || !latitude || !longitude) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        const result = await client.query(
            `INSERT INTO gvp (gvp_code, ward_id, location_name, latitude, longitude, 
             address, landmark, gvp_type, assigned_worker_id, priority)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING *`,
            [gvp_code, ward_id, location_name, latitude, longitude, 
             address, landmark, gvp_type, assigned_worker_id, priority || 'medium']
        );

        const newGvp = result.rows[0];

        await client.query(
            `INSERT INTO cleaning_cycle (gvp_id, cycle_number, start_date, end_date, expected_completion_date, worker_id)
             VALUES ($1, 1, CURRENT_DATE, CURRENT_DATE + INTERVAL '2 days', CURRENT_DATE + INTERVAL '2 days', $2)`,
            [newGvp.id, assigned_worker_id]
        );

        await logAudit(req.user.id, 'create_gvp', 'gvp', newGvp.id, req.body, req.ip);
        await client.query('COMMIT');

        res.status(201).json({ success: true, data: newGvp });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Create GVP error:', error);
        res.status(500).json({ error: 'Failed to create GVP' });
    } finally {
        client.release();
    }
});

// =====================================================
// DASHBOARD ROUTES
// =====================================================

app.get('/api/dashboard/worker', authenticateToken, requireRole('field_worker'), async (req, res) => {
    try {
        const gvpsResult = await pool.query(`
            SELECT g.id, g.gvp_code, g.location_name, g.status, g.priority,
                   w.ward_name, cc.cycle_number, cc.status as cycle_status,
                   cc.expected_completion_date, cc.before_photo_id, cc.after_photo_id
            FROM gvp g
            JOIN wards w ON g.ward_id = w.id
            LEFT JOIN LATERAL (
                SELECT * FROM cleaning_cycle 
                WHERE gvp_id = g.id 
                ORDER BY cycle_number DESC 
                LIMIT 1
            ) cc ON TRUE
            WHERE g.assigned_worker_id = $1 AND g.is_active = TRUE
            ORDER BY g.priority DESC, cc.expected_completion_date
        `, [req.user.id]);

        const statsResult = await pool.query(`
            SELECT 
                COUNT(DISTINCT g.id) as total_assigned,
                COUNT(DISTINCT CASE WHEN g.status = 'clean' THEN g.id END) as cleaned,
                COUNT(DISTINCT CASE WHEN g.status = 'overdue' THEN g.id END) as overdue,
                COUNT(DISTINCT CASE WHEN cc.status = 'completed' 
                    AND cc.actual_completion_date >= CURRENT_DATE - INTERVAL '7 days' 
                    THEN cc.id END) as completed_this_week
            FROM gvp g
            LEFT JOIN cleaning_cycle cc ON g.id = cc.gvp_id
            WHERE g.assigned_worker_id = $1 AND g.is_active = TRUE
        `, [req.user.id]);

        res.json({
            success: true,
            data: {
                assigned_gvps: gvpsResult.rows,
                stats: statsResult.rows[0]
            }
        });
    } catch (error) {
        console.error('Worker dashboard error:', error);
        res.status(500).json({ error: 'Failed to load dashboard' });
    }
});

app.get('/api/dashboard/officer', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        console.log('USER:', req.user);

        const wardFilter = req.user.role === 'officer' && req.user.ward_id 
            ? `WHERE w.id = ${req.user.ward_id}` 
            : '';

        const summaryResult = await pool.query(`
            SELECT w.ward_name, w.zone_name,
                   COUNT(DISTINCT g.id) as total_gvps,
                   COUNT(DISTINCT CASE WHEN g.status = 'clean' THEN g.id END) as clean_gvps,
                   COUNT(DISTINCT CASE WHEN g.status = 'overdue' THEN g.id END) as overdue_gvps,
                   COUNT(DISTINCT CASE WHEN cc.status = 'completed' AND cc.end_date >= CURRENT_DATE - INTERVAL '7 days' THEN cc.id END) as completed_last_week,
                   AVG(ar.cleaning_effectiveness) as avg_cleaning_effectiveness
            FROM wards w
            LEFT JOIN gvp g ON w.id = g.ward_id AND g.is_active = TRUE
            LEFT JOIN cleaning_cycle cc ON g.id = cc.gvp_id
            LEFT JOIN LATERAL (
                SELECT cleaning_effectiveness FROM analysis_result 
                WHERE gvp_id = g.id 
                ORDER BY analysis_date DESC 
                LIMIT 1
            ) ar ON TRUE
            ${wardFilter}
            GROUP BY w.id, w.ward_name, w.zone_name
        `);

        const overdueResult = await pool.query(`
            SELECT g.id, g.gvp_code, g.location_name, w.ward_name,
                   cc.expected_completion_date,
                   (CURRENT_DATE - cc.end_date) AS days_overdue
            FROM gvp g
            JOIN wards w ON g.ward_id = w.id
            JOIN cleaning_cycle cc ON g.id = cc.gvp_id
            WHERE g.status = 'overdue'
            ${req.user.role === 'officer' && req.user.ward_id ? `AND w.id = ${req.user.ward_id}` : ''}
            ORDER BY days_overdue DESC
            LIMIT 10
        `);

        const activityResult = await pool.query(`
            SELECT cc.id, g.gvp_code, g.location_name, w.ward_name,
                   cc.status, cc.actual_completion_date, u.full_name as worker_name
            FROM cleaning_cycle cc
            JOIN gvp g ON cc.gvp_id = g.id
            JOIN wards w ON g.ward_id = w.id
            LEFT JOIN users u ON cc.worker_id = u.id
            WHERE cc.actual_completion_date >= CURRENT_DATE - INTERVAL '7 days'
            ${req.user.role === 'officer' && req.user.ward_id ? `AND w.id = ${req.user.ward_id}` : ''}
            ORDER BY cc.actual_completion_date DESC
            LIMIT 20
        `);

        res.json({
            success: true,
            data: {
                summary: summaryResult.rows,
                overdue_gvps: overdueResult.rows,
                recent_activities: activityResult.rows
            }
        });
    } catch (error) {
    console.error('Officer dashboard FULL error:', error);
    res.status(500).json({
        error: error.message,
        detail: error.detail,
        hint: error.hint
    });
}
});

app.get('/api/dashboard/admin', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const statsResult = await pool.query(`
            SELECT 
                (SELECT COUNT(*) FROM gvp WHERE is_active = TRUE) as total_gvps,
                (SELECT COUNT(*) FROM users WHERE is_active = TRUE AND role = 'field_worker') as total_workers,
                (SELECT COUNT(*) FROM wards WHERE is_active = TRUE) as total_wards,
                (SELECT COUNT(*) FROM gvp WHERE status = 'overdue') as overdue_count,
                (SELECT COUNT(*) FROM cleaning_cycle WHERE status = 'completed' 
                    AND actual_completion_date >= CURRENT_DATE - INTERVAL '7 days') as completed_this_week,
                (SELECT COUNT(*) FROM images WHERE uploaded_at >= CURRENT_DATE - INTERVAL '7 days') as images_uploaded_this_week
        `);

        const wardSummary = await pool.query(`
            SELECT w.ward_name, w.zone_name,
                   COUNT(DISTINCT g.id) as total_gvps,
                   COUNT(DISTINCT CASE WHEN g.status = 'clean' THEN g.id END) as clean_count,
                   COUNT(DISTINCT CASE WHEN g.status = 'overdue' THEN g.id END) as overdue_count,
                   AVG(ar.cleaning_effectiveness)::float as avg_effectiveness
            FROM wards w
            LEFT JOIN gvp g ON w.id = g.ward_id AND g.is_active = TRUE
            LEFT JOIN LATERAL (
                SELECT cleaning_effectiveness FROM analysis_result 
                WHERE gvp_id = g.id 
                ORDER BY analysis_date DESC 
                LIMIT 1
            ) ar ON TRUE
            WHERE w.is_active = TRUE
            GROUP BY w.id, w.ward_name, w.zone_name
            ORDER BY w.ward_number
        `);

        const trendResult = await pool.query(`
            SELECT trend_status, COUNT(*) as count
            FROM (
                SELECT DISTINCT ON (gvp_id) gvp_id, trend_status
                FROM analysis_result
                WHERE analysis_date >= CURRENT_DATE - INTERVAL '30 days' AND trend_status IS NOT NULL
                ORDER BY gvp_id, analysis_date DESC
            ) latest_trends
            GROUP BY trend_status
        `);

        const workerPerf = await pool.query(`
            SELECT u.id as worker_id, u.full_name,
                   COUNT(DISTINCT cc.id) as total_cleanings,
                   COUNT(DISTINCT CASE WHEN cc.status = 'completed' THEN cc.id END) as completed_cleanings,
                   AVG(ar.cleaning_effectiveness)::float as avg_effectiveness
            FROM users u
            LEFT JOIN cleaning_cycle cc ON u.id = cc.worker_id
            LEFT JOIN analysis_result ar ON cc.id = ar.cycle_id
            WHERE u.role = 'field_worker' AND u.is_active = TRUE
            GROUP BY u.id, u.full_name
            ORDER BY avg_effectiveness DESC NULLS LAST
            LIMIT 10
        `);

        res.json({
            success: true,
            data: {
                system_stats: statsResult.rows[0],
                ward_summary: wardSummary.rows,
                trend_distribution: trendResult.rows,
                top_workers: workerPerf.rows
            }
        });
    } catch (error) {
        console.error('Admin dashboard error:', error);
        res.status(500).json({ error: 'Failed to load dashboard' });
    }
});

// =====================================================
// USER MANAGEMENT
// =====================================================

app.get('/api/users', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { role, ward_id } = req.query;
        let query = `
            SELECT u.id, u.username, u.full_name, u.role, u.ward_id, 
                   u.phone, u.email, u.is_active, u.created_at, u.last_login,
                   w.ward_name
            FROM users u
            LEFT JOIN wards w ON u.ward_id = w.id
            WHERE 1=1
        `;

        const params = [];
        let paramIndex = 1;

        if (role) {
            query += ` AND u.role = $${paramIndex}`;
            params.push(role);
            paramIndex++;
        }

        if (ward_id) {
            query += ` AND u.ward_id = $${paramIndex}`;
            params.push(ward_id);
            paramIndex++;
        }

        query += ' ORDER BY u.created_at DESC';

        const result = await pool.query(query, params);
        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch users error:', error);
        res.status(500).json({ error: 'Failed to fetch users' });
    }
});

// Get field workers - accessible by officers to assign workers in their ward
app.get('/api/workers', authenticateToken, requireRole('admin', 'officer'), async (req, res) => {
    try {
        let query = `
            SELECT u.id, u.username, u.full_name, u.ward_id, w.ward_name
            FROM users u
            LEFT JOIN wards w ON u.ward_id = w.id
            WHERE u.role = 'field_worker' AND u.is_active = TRUE
        `;
        
        const params = [];
        
        // Officers can only see workers in their ward
        if (req.user.role === 'officer') {
            query += ' AND u.ward_id = $1';
            params.push(req.user.ward_id);
        }
        
        query += ' ORDER BY u.full_name';
        
        const result = await pool.query(query, params);
        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch workers error:', error);
        res.status(500).json({ error: 'Failed to fetch workers' });
    }
});

app.post('/api/users', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { username, password, full_name, role, ward_id, phone, email } = req.body;

        if (!username || !password || !full_name || !role) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        const validRoles = ['field_worker', 'officer', 'admin'];
        if (!validRoles.includes(role)) {
            return res.status(400).json({ error: 'Invalid role' });
        }

        const password_hash = await bcrypt.hash(password, 10);

        const result = await pool.query(
            `INSERT INTO users (username, password_hash, full_name, role, ward_id, phone, email)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, username, full_name, role, ward_id, phone, email, is_active`,
            [username.toLowerCase(), password_hash, full_name, role, ward_id, phone, email]
        );

        await logAudit(req.user.id, 'create_user', 'user', result.rows[0].id, { username, role }, req.ip);

        res.status(201).json({ success: true, data: result.rows[0] });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(400).json({ error: 'Username already exists' });
        }
        console.error('Create user error:', error);
        res.status(500).json({ error: 'Failed to create user' });
    }
});

app.post('/api/users/:id/reset-password', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;
        const { new_password } = req.body;

        if (!new_password || new_password.length < 8) {
            return res.status(400).json({ error: 'Password must be at least 8 characters' });
        }

        const password_hash = await bcrypt.hash(new_password, 10);

        await pool.query(
            'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2',
            [password_hash, id]
        );

        await logAudit(req.user.id, 'reset_password', 'user', id, null, req.ip);

        res.json({ success: true, message: 'Password reset successfully' });
    } catch (error) {
        console.error('Password reset error:', error);
        res.status(500).json({ error: 'Failed to reset password' });
    }
});

// SOFT deactivate user
app.delete('/api/users/:id', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;

        const result = await pool.query(
            `UPDATE users 
             SET is_active = FALSE, updated_at = NOW()
             WHERE id = $1
             RETURNING id`,
            [id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        await logAudit(req.user.id, 'deactivate_user', 'user', id, null, req.ip);

        res.json({ success: true, message: 'User deactivated successfully' });
    } catch (error) {
        console.error('Deactivate user error:', error);
        res.status(500).json({ error: 'Failed to deactivate user' });
    }
});
// Activate user
app.post('/api/users/:id/activate', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;

        const result = await pool.query(
            `UPDATE users 
             SET is_active = TRUE, updated_at = NOW()
             WHERE id = $1
             RETURNING id`,
            [id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        await logAudit(req.user.id, 'activate_user', 'user', id, null, req.ip);

        res.json({ success: true, message: 'User activated successfully' });
    } catch (error) {
        console.error('Activate user error:', error);
        res.status(500).json({ error: 'Failed to activate user' });
    }
});

//edit user
app.put('/api/users/:id', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;
        const { full_name, phone, ward_name, role } = req.body;

        if (!full_name || !role) {
            return res.status(400).json({ error: 'Full name and role are required' });
        }

        await pool.query(
            `UPDATE users 
             SET full_name = $1, phone = $2, ward_name = $3, role = $4, updated_at = NOW()
             WHERE id = $5`,
            [full_name, phone, ward_name, role, id]
        );

        await logAudit(req.user.id, 'edit_user', 'user', id, null, req.ip);

        res.json({ success: true, message: 'User updated successfully' });
    } catch (error) {
        console.error('Edit user error:', error);
        res.status(500).json({ error: 'Failed to update user' });
    }
});

// =====================================================
// WARDS
// =====================================================

app.get('/api/wards', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT w.*, u.full_name as officer_name,
                   COUNT(DISTINCT g.id) as total_gvps
            FROM wards w
            LEFT JOIN users u ON w.officer_id = u.id
            LEFT JOIN gvp g ON w.id = g.ward_id AND g.is_active = TRUE
            WHERE w.is_active = TRUE
            GROUP BY w.id, u.full_name
            ORDER BY w.ward_number
        `);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch wards error:', error);
        res.status(500).json({ error: 'Failed to fetch wards' });
    }
});

// =====================================================
// AUDIT LOG
// =====================================================

app.get('/api/audit', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { user_id, action, start_date, limit = 100 } = req.query;

        let query = 'SELECT * FROM audit_log WHERE 1=1';
        const params = [];
        let paramIndex = 1;

        if (user_id) {
            query += ` AND user_id = $${paramIndex}`;
            params.push(user_id);
            paramIndex++;
        }

        if (action) {
            query += ` AND action = $${paramIndex}`;
            params.push(action);
            paramIndex++;
        }

        if (start_date) {
            query += ` AND timestamp >= $${paramIndex}`;
            params.push(start_date);
            paramIndex++;
        }

        query += ` ORDER BY timestamp DESC LIMIT $${paramIndex}`;
        params.push(limit);

        const result = await pool.query(query, params);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch audit logs error:', error);
        res.status(500).json({ error: 'Failed to fetch audit logs' });
    }
});

// Normalize file path to URL-friendly format
const getUrlPath = (filePath) => {
    if (!filePath) return null;
    // Convert filesystem path to URL path (convert ALL backslashes to forward slashes)
    let urlPath = filePath.replace(/\\/g, '/').replace(/\\\\/g, '/');
    // Remove leading ./
    if (urlPath.startsWith('./')) {
        urlPath = urlPath.substring(2);
    }
    // Ensure path starts with uploads/
    if (!urlPath.startsWith('uploads/')) {
        // If it has uploads somewhere, extract from there
        const uploadsIndex = urlPath.indexOf('uploads/');
        if (uploadsIndex !== -1) {
            urlPath = urlPath.substring(uploadsIndex);
        }
    }
    return urlPath;
};

// =====================================================
// IMAGE UPLOAD (kept from original server.js)
// =====================================================

app.post('/api/images/upload', authenticateToken, requireRole('field_worker'), 
    upload, async (req, res) => {
    
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const { gvp_id, cycle_id, image_type, gps_latitude, gps_longitude } = req.body;
        let cycleIdToUse = null;

        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const file = req.files[0]; // ✅ USE THIS EVERYWHERE

        if (!gvp_id || !image_type || !['before', 'after'].includes(image_type)) {
            return res.status(400).json({ error: 'Invalid parameters' });
        }

        const gvpCheck = await client.query(
            'SELECT id FROM gvp WHERE id = $1 AND assigned_worker_id = $2',
            [gvp_id, req.user.id]
        );

        if (gvpCheck.rows.length === 0) {
            await client.query('ROLLBACK');
            await fs.unlink(file.path); // ✅ FIXED
            return res.status(403).json({ error: 'GVP not assigned to you' });
        }

        const fileBuffer = await fs.readFile(file.path); // ✅ FIXED
        const imageHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

        const dupCheck = await client.query(
            'SELECT id FROM images WHERE image_hash = $1',
            [imageHash]
        );

        if (dupCheck.rows.length > 0) {
            await fs.unlink(file.path); // ✅ FIXED
            return res.status(400).json({ error: 'Duplicate image detected' });
        }

        if (!cycleIdToUse) {
            const cycleResult = await client.query(
                `SELECT id FROM cleaning_cycle 
                 WHERE gvp_id = $1 AND status IN ('pending', 'in_progress')
                 ORDER BY cycle_number DESC LIMIT 1`,
                [gvp_id]
            );

            if (cycleResult.rows.length > 0) {
                cycleIdToUse = cycleResult.rows[0].id;
            } else {
                const newCycle = await client.query(
                `INSERT INTO cleaning_cycle (gvp_id, cycle_number, status)
                 VALUES (
                    $1,
                    COALESCE(
                        (SELECT MAX(cycle_number) FROM cleaning_cycle WHERE gvp_id = $1),
                        0
                    ) + 1,
                    'pending'
                )
                RETURNING id`,
                [gvp_id]
                );

                cycleIdToUse = newCycle.rows[0].id;
            }
        }

        const imageResult = await client.query(
            `INSERT INTO images (gvp_id, cycle_id, image_type, file_path, file_name, 
             file_size_kb, image_hash, mime_type, uploaded_by, gps_latitude, gps_longitude, device_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             RETURNING *`,
            [
                gvp_id,
                cycleIdToUse,
                image_type,
                getUrlPath(file.path), // ✅ FIXED
                file.filename,         // ✅ FIXED
                Math.round(file.size / 1024), // ✅ FIXED
                imageHash,
                file.mimetype,         // ✅ FIXED
                req.user.id,
                gps_latitude,
                gps_longitude,
                req.user.device_id || null
            ]
        );

        const newImage = imageResult.rows[0];

        if (image_type === 'before') {
            await client.query(
                `UPDATE cleaning_cycle SET before_photo_id = $1, status = 'in_progress'
                 WHERE id = $2`,
                [newImage.id, cycleIdToUse]
            );
        } else if (image_type === 'after') {
            const cycleCheck = await client.query(
                'SELECT before_photo_id FROM cleaning_cycle WHERE id = $1',
                [cycleIdToUse]
            );

            if (!cycleCheck.rows[0].before_photo_id) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Before photo must be uploaded first' });
            }

            const timeGapResult = await client.query(
                `SELECT EXTRACT(EPOCH FROM (NOW() - i.uploaded_at))/60 as minutes
                 FROM images i
                 WHERE i.id = $1`,
                [cycleCheck.rows[0].before_photo_id]
            );

            const minGap = 5;
            if (timeGapResult.rows[0].minutes < minGap) {
                await client.query('ROLLBACK');
                return res.status(400).json({ 
                    error: `Minimum ${minGap} minutes gap required between photos` 
                });
            }

            await client.query(
                `UPDATE cleaning_cycle 
                 SET after_photo_id = $1, status = 'completed', actual_completion_date = NOW()
                 WHERE id = $2`,
                [newImage.id, cycleIdToUse]
            );

            await client.query(
                `UPDATE gvp SET status = 'clean', updated_at = NOW() WHERE id = $1`,
                [gvp_id]
            );
        }

        await logAudit(req.user.id, 'upload_photo', 'image', newImage.id, 
                      { gvp_id, image_type }, req.ip);

        await client.query('COMMIT');

        res.status(201).json({ 
            success: true, 
            data: newImage,
            message: 'Photo uploaded successfully'
        });

    } catch (error) {
        await client.query('ROLLBACK');

        if (req.files && req.files[0]) { // ✅ FIXED
            await fs.unlink(req.files[0].path).catch(console.error);
        }

        console.error('Upload error:', error);
        res.status(500).json({ error: 'Failed to upload photo' });

    } finally {
        client.release();
    }
});
// =====================================================
//compliance report
//======================================================
app.get('/api/analytics/compliance', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT 
                COUNT(*) AS total_cycles,
                COUNT(*) FILTER (WHERE cleaning_effectiveness >= 50) AS excellent,
                COUNT(*) FILTER (WHERE cleaning_effectiveness BETWEEN 30 AND 49) AS good,
                COUNT(*) FILTER (WHERE cleaning_effectiveness BETWEEN 10 AND 29) AS fair,
                COUNT(*) FILTER (WHERE cleaning_effectiveness < 10) AS poor
            FROM analysis_result
        `);

        res.json({ success: true, data: result.rows[0] });
    } catch (error) {
        console.error('Compliance analytics error:', error);
        res.status(500).json({ error: 'Failed to load compliance report' });
    }
});
// worker performance
app.get('/api/analytics/workers', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT 
                u.full_name,
                COUNT(ar.id) AS total_cycles,
                ROUND(AVG(ar.cleaning_effectiveness), 2) AS avg_effectiveness
            FROM analysis_result ar
            JOIN cleaning_cycle cc ON ar.cycle_id = cc.id
            JOIN users u ON cc.worker_id = u.id
            GROUP BY u.full_name
            ORDER BY avg_effectiveness DESC
            LIMIT 10
        `);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Worker analytics error:', error);
        res.status(500).json({ error: 'Failed to load worker analytics' });
    }
});


// =====================================================
// PUBLIC ROUTES (No Authentication Required)
// =====================================================

// Get public statistics
app.get('/api/public/stats', async (req, res) => {
    try {
        const statsResult = await pool.query(`
            SELECT 
                (SELECT COUNT(*) FROM gvp WHERE is_active = TRUE) as total_gvps,
                (SELECT COUNT(*) FROM gvp WHERE status = 'clean' AND is_active = TRUE) as clean_gvps,
                (SELECT COUNT(*) FROM citizen_complaints) as total_complaints,
                (SELECT COUNT(*) FROM citizen_complaints WHERE status = 'approved') as resolved_complaints
        `);

        res.json({ success: true, data: statsResult.rows[0] });
    } catch (error) {
        console.error('Public stats error:', error);
        res.json({ success: true, data: { total_gvps: 0, clean_gvps: 0, total_complaints: 0, resolved_complaints: 0 } });
    }
});

// Get public wards list
app.get('/api/public/wards', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT id, ward_number, ward_name, zone_name
            FROM wards
            WHERE is_active = TRUE
            ORDER BY ward_number
        `);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Public wards error:', error);
        res.status(500).json({ error: 'Failed to fetch wards' });
    }
});

// Get recent public complaints (without sensitive data)
app.get('/api/public/complaints/recent', async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT id,street_area,landmark, status, created_at
            FROM citizen_complaints
            WHERE status IN ('verified', 'approved')
            ORDER BY created_at DESC
            LIMIT 20
        `);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Recent complaints error:', error);
        res.json({ success: true, data: [] });
    }
});

// Send OTP for complaint verification
app.post('/api/public/complaints/send-otp', async (req, res) => {
    try {
        const { phone } = req.body;

        if (!phone || !/^[0-9]{10}$/.test(phone)) {
            return res.status(400).json({ error: 'Invalid phone number' });
        }

        // Generate 6-digit OTP
        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

        // Store OTP in database
        await pool.query(`
            INSERT INTO otp_verification (phone, otp, expires_at)
            VALUES ($1, $2, $3)
            ON CONFLICT (phone) 
            DO UPDATE SET otp = $2, expires_at = $3, created_at = NOW()
        `, [phone, otp, expiresAt]);

        // In production, send SMS via Twilio/MSG91/etc
        console.log(`📱 OTP for ${phone}: ${otp}`);

        // For development, return OTP in response (REMOVE IN PRODUCTION)
        res.json({ 
            success: true, 
            message: 'OTP sent successfully',
            // Remove this in production:
            dev_otp: process.env.NODE_ENV === 'development' ? otp : undefined
        });
    } catch (error) {
        console.error('Send OTP error:', error);
        res.status(500).json({ error: 'Failed to send OTP' });
    }
});

// Submit citizen complaint with OTP verification
app.post('/api/public/complaints', upload, async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const {
            first_name,
            last_name,
            citizen_phone,
            citizen_email,
            street_area,
            landmark,
            ward_id,
            latitude,
            longitude,
            problems,
            waste_types,
            additional_notes,
            otp
        } = req.body;


        // Validate required fields
        if (
            !first_name ||
            !last_name ||
            !citizen_phone ||
            !street_area ||
            !ward_id ||
            !latitude ||
            !longitude ||
            !otp
        ) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Missing required fields' });
        }


        // Verify OTP
        const otpResult = await client.query(`
            SELECT * FROM otp_verification
            WHERE phone = $1 AND otp = $2 AND expires_at > NOW()
        `, [citizen_phone, otp]);

        if (otpResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Invalid or expired OTP' });
        }

        // Create complaint
        const complaintResult = await client.query(`
    INSERT INTO citizen_complaints (
        first_name,
        last_name,
        citizen_phone,
        citizen_email,
        street_area,
        landmark,
        ward_id,
        latitude,
        longitude,
        problems,
        waste_types,
        additional_notes,
        status,
        is_verified
    )
    VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9,
        $10::text[],
        $11::text[],
        $12,
        'verified',
        TRUE
    )
    RETURNING *
`, [
    first_name,
    last_name,
    citizen_phone,
    citizen_email,
    street_area,
    landmark,
    ward_id,
    latitude,
    longitude,
    JSON.parse(problems || '[]'),
    JSON.parse(waste_types || '[]'),
    additional_notes || null
]);

const complaint = complaintResult.rows[0];

        // Store photos if uploaded
        if (req.files && req.files.length > 0) {
            for (const file of req.files) {
                await client.query(`
                    INSERT INTO complaint_photos (complaint_id, file_path, file_name)
                    VALUES ($1, $2, $3)
                `, [complaint.id, getUrlPath(file.path), file.filename]);
            }
        }

        // Delete used OTP
        await client.query('DELETE FROM otp_verification WHERE phone = $1', [citizen_phone]);

        await client.query('COMMIT');

        res.status(201).json({
            success: true,
            message: 'Complaint submitted successfully',
            data: {
                id: complaint.id,
                tracking_id: complaint.id.substring(0, 8),
                status: complaint.status
            }
        });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Submit complaint error:', error);
        res.status(500).json({ error: 'Failed to submit complaint' });
    } finally {
        client.release();
    }
});

// Get complaint status by tracking ID (public)
app.get('/api/public/complaints/track/:trackingId', async (req, res) => {
    try {
        const { trackingId } = req.params;

        const result = await pool.query(`
            SELECT 
                id,
                street_area,
                landmark,
                status,
                created_at,
                updated_at,
                officer_notes,
                CASE 
                    WHEN status = 'pending' THEN 'Under Review'
                    WHEN status = 'verified' THEN 'Verified - Pending Approval'
                    WHEN status = 'approved' THEN 'Approved - GVP Created'
                    WHEN status = 'rejected' THEN 'Rejected'
                END as status_text
            FROM citizen_complaints
            WHERE id::text LIKE $1 || '%'
            LIMIT 1
        `, [trackingId]);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Complaint not found' });
        }

        res.json({ success: true, data: result.rows[0] });
    } catch (error) {
        console.error('Track complaint error:', error);
        res.status(500).json({ error: 'Failed to fetch complaint status' });
    }
});

// =====================================================
// OFFICER ROUTES - Manage Citizen Complaints
// =====================================================

// Get complaints for officer's ward
app.get('/api/complaints', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const { status, ward_id } = req.query;

        let query = `
            SELECT 
                c.*,
                CONCAT(c.first_name, ' ', c.last_name) as citizen_name,
                w.ward_name,
                w.zone_name,
                (SELECT COUNT(*) FROM complaint_photos WHERE complaint_id = c.id) as photo_count
            FROM citizen_complaints c
            JOIN wards w ON c.ward_id = w.id
            WHERE 1=1
        `;

        const params = [];
        let paramIndex = 1;

        // Officer can only see their ward's complaints
        if (req.user.role === 'officer' && req.user.ward_id) {
            query += ` AND c.ward_id = $${paramIndex}`;
            params.push(req.user.ward_id);
            paramIndex++;
        } else if (ward_id) {
            query += ` AND c.ward_id = $${paramIndex}`;
            params.push(ward_id);
            paramIndex++;
        }

        if (status) {
            query += ` AND c.status = $${paramIndex}`;
            params.push(status);
            paramIndex++;
        }

        query += ' ORDER BY c.created_at DESC LIMIT 100';

        const result = await pool.query(query, params);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch complaints error:', error);
        res.status(500).json({ error: 'Failed to fetch complaints' });
    }
});

// =====================================================
// COMPLAINT MAP DATA
// =====================================================

app.get('/api/complaints/map', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {

        let query = `
            SELECT 
                c.id,
                c.street_area as location_name,
                c.landmark,
                c.latitude,
                c.longitude,
                c.status,
                c.created_at,
                CONCAT(c.first_name, ' ', c.last_name) as citizen_name,
                w.ward_name,
                (SELECT COUNT(*) FROM complaint_photos WHERE complaint_id = c.id) as photo_count
            FROM citizen_complaints c
            JOIN wards w ON c.ward_id = w.id
            WHERE c.latitude IS NOT NULL 
            AND c.longitude IS NOT NULL
        `;

        const params = [];
        let paramIndex = 1;

        // Officer can only see their ward complaints
        if (req.user.role === 'officer' && req.user.ward_id) {
            query += ` AND c.ward_id = $${paramIndex}`;
            params.push(req.user.ward_id);
            paramIndex++;
        }

        query += ` ORDER BY c.created_at DESC`;

        const result = await pool.query(query, params);

        res.json({
            success: true,
            data: result.rows
        });

    } catch (error) {
        console.error('Complaint map error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch complaint map data'
        });
    }
});


// Get single complaint details
app.get('/api/complaints/:id', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const { id } = req.params;

        const complaintResult = await pool.query(`
            SELECT c.*, w.ward_name, w.zone_name
            FROM citizen_complaints c
            JOIN wards w ON c.ward_id = w.id
            WHERE c.id = $1
        `, [id]);

        if (complaintResult.rows.length === 0) {
            return res.status(404).json({ error: 'Complaint not found' });
        }

        const complaint = complaintResult.rows[0];

        // Get photos
        const photosResult = await pool.query(`
            SELECT id, file_path, file_name, uploaded_at
            FROM complaint_photos
            WHERE complaint_id = $1
        `, [id]);

        // Normalize all image paths
        complaint.photos = photosResult.rows.map(p => ({
            ...p,
            file_path: getUrlPath(p.file_path)
        }));

        res.json({ success: true, data: complaint });
    } catch (error) {
        console.error('Fetch complaint error:', error);
        res.status(500).json({ error: 'Failed to fetch complaint' });
    }
});

// Approve complaint and create GVP
app.post('/api/complaints/:id/approve', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const { id } = req.params;
        const { gvp_code, assigned_worker_id, priority, notes } = req.body;

        // Get complaint details
        const complaintResult = await client.query(
            'SELECT * FROM citizen_complaints WHERE id = $1',
            [id]
        );

        if (complaintResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Complaint not found' });
        }

        const complaint = complaintResult.rows[0];

        // Create GVP
        const gvpResult = await client.query(`
            INSERT INTO gvp (
                gvp_code, ward_id, location_name, latitude, longitude,
                gvp_type, assigned_worker_id, priority, status,
                address, is_citizen_reported
            )
            VALUES ($1, $2, $3, $4, $5, 'citizen_reported', $6, $7, 'pending', $8, TRUE)
            RETURNING *
        `, [
            gvp_code || `CR-${Date.now()}`,
            complaint.ward_id,
            complaint.street_area,
            complaint.latitude,
            complaint.longitude,
            assigned_worker_id,
            priority || 'medium',
            complaint.additional_notes
        ]);

        const newGvp = gvpResult.rows[0];

        // Update complaint status
        await client.query(`
            UPDATE citizen_complaints
            SET status = 'approved', 
                officer_notes = $1,
                gvp_id = $2,
                approved_by = $3,
                approved_at = NOW()
            WHERE id = $4
        `, [notes, newGvp.id, req.user.id, id]);

        // Create initial cleaning cycle
        await client.query(`
            INSERT INTO cleaning_cycle (gvp_id, cycle_number, start_date, end_date, expected_completion_date, worker_id)
            VALUES ($1, 1, CURRENT_DATE, CURRENT_DATE + INTERVAL '2 days', CURRENT_DATE + INTERVAL '2 days', $2)
        `, [newGvp.id, assigned_worker_id]);

        await logAudit(req.user.id, 'approve_complaint', 'complaint', id, { gvp_id: newGvp.id }, req.ip);
        await client.query('COMMIT');

        res.json({
            success: true,
            message: 'Complaint approved and GVP created',
            data: { complaint_id: id, gvp_id: newGvp.id }
        });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Approve complaint error:', error);
        res.status(500).json({ error: 'Failed to approve complaint' });
    } finally {
        client.release();
    }
});

// Reject complaint
app.post('/api/complaints/:id/reject', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const { id } = req.params;
        const { notes } = req.body;

        await pool.query(`
            UPDATE citizen_complaints
            SET status = 'rejected',
                officer_notes = $1,
                approved_by = $2,
                approved_at = NOW()
            WHERE id = $3
        `, [notes, req.user.id, id]);

        await logAudit(req.user.id, 'reject_complaint', 'complaint', id, { notes }, req.ip);

        res.json({ success: true, message: 'Complaint rejected' });
    } catch (error) {
        console.error('Reject complaint error:', error);
        res.status(500).json({ error: 'Failed to reject complaint' });
    }
});

// Advanced analytics for charts
app.get('/api/analytics/advanced', authenticateToken, requireRole('admin'), async (req, res) => {
    try {

        // Ward performance
        const wardPerformance = await pool.query(`
            SELECT 
                w.ward_name as ward,
                ROUND(AVG(ar.cleaning_effectiveness),2) as performance
            FROM wards w
            LEFT JOIN gvp g ON w.id = g.ward_id
            LEFT JOIN analysis_result ar ON g.id = ar.gvp_id
            WHERE w.is_active = TRUE
            GROUP BY w.id, w.ward_name
            ORDER BY performance DESC NULLS LAST
            LIMIT 10
        `);

        // Complaint status
        const complaintStatus = await pool.query(`
            SELECT status, COUNT(*) as count
            FROM citizen_complaints
            GROUP BY status
        `);

        // Trend timeline (last 30 days)
        const trendTimeline = await pool.query(`
            SELECT 
                TO_CHAR(DATE_TRUNC('week', analysis_date), 'DD Mon') as date,
                COUNT(CASE WHEN trend_status = 'improving' THEN 1 END) as improving,
                COUNT(CASE WHEN trend_status = 'worsening' THEN 1 END) as worsening
            FROM analysis_result
            WHERE analysis_date >= CURRENT_DATE - INTERVAL '30 days'
            GROUP BY DATE_TRUNC('week', analysis_date)
            ORDER BY DATE_TRUNC('week', analysis_date)
        `);

        res.json({
            success: true,
            data: {
                ward_performance: wardPerformance.rows,
                complaint_status: complaintStatus.rows,
                trend_timeline: trendTimeline.rows
            }
        });

    } catch (error) {
        console.error('Advanced analytics error:', error);
        res.status(500).json({ error: 'Failed to load advanced analytics' });
    }
});

app.get('/api/officer/alerts', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        let query = `
            SELECT c.*, w.ward_name
            FROM citizen_complaints c
            JOIN wards w ON c.ward_id = w.id
            WHERE c.status = 'approved'
            AND c.contractor_status IS DISTINCT FROM 'completed'
            AND c.contractor_assigned_at IS NOT NULL
            AND NOW() - c.contractor_assigned_at >= INTERVAL '3 days'
        `;

        const params = [];

        // 🔥 Officer sees only their ward
        if (req.user.role === 'officer' && req.user.ward_id) {
            query += ` AND c.ward_id = $1`;
            params.push(req.user.ward_id);
        }

        query += ` ORDER BY c.contractor_assigned_at ASC`;

        const result = await pool.query(query, params);

        console.log("ALERTS FOUND:", result.rows.length); // debug

        res.json({
            success: true,
            data: result.rows
        });

    } catch (error) {
        console.error('Alert API error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch alerts'
        });
    }
});
// =====================================================
// CONTRACTOR PORTAL ROUTES
// Add these routes to server-complete.js
// =====================================================

// Middleware to check contractor role
const requireContractor = (req, res, next) => {
    if (req.user.role !== 'contractor') {
        return res.status(403).json({ error: 'Contractor access required' });
    }
    next();
};

// =====================================================
// CONTRACTOR TASK MANAGEMENT
// =====================================================

// Get all tasks assigned to contractor
app.get('/api/contractor/tasks', authenticateToken, requireContractor, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT 
                cc.id,
                cc.street_area as location_name,
                cc.landmark,
                cc.latitude,
                cc.longitude,
                cc.additional_notes as description,
                cc.created_at,
                cc.contractor_id,
                cc.contractor_status,
                cc.contractor_started_at,
                cc.contractor_completed_at,
                cc.completion_notes,
                w.ward_name,
                w.zone_name,
                (SELECT COUNT(*) FROM complaint_photos WHERE complaint_id = cc.id) as photo_count,
                (SELECT file_path FROM complaint_photos WHERE complaint_id = cc.id LIMIT 1) as complaint_photo
            FROM citizen_complaints cc
            JOIN wards w ON cc.ward_id = w.id
            WHERE cc.contractor_id = $1
            AND cc.status = 'approved'
            ORDER BY 
                CASE cc.contractor_status
                    WHEN 'assigned' THEN 1
                    WHEN 'in_progress' THEN 2
                    WHEN 'completed' THEN 3
                    WHEN 'verified' THEN 4
                END,
                cc.created_at DESC
        `, [req.user.id]);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Contractor tasks error:', error);
        res.status(500).json({ error: 'Failed to fetch tasks' });
    }
});

// Get single task details
app.get('/api/contractor/tasks/:id', authenticateToken, requireContractor, async (req, res) => {
    try {
        const { id } = req.params;

        // Get task details
        const taskResult = await pool.query(`
            SELECT 
                cc.id,
                cc.street_area as location_name,
                cc.landmark,
                cc.latitude,
                cc.longitude,
                cc.additional_notes as description,
                cc.created_at,
                cc.contractor_status,
                cc.contractor_started_at,
                cc.contractor_completed_at,
                cc.completion_notes,
                w.ward_name,
                w.zone_name
            FROM citizen_complaints cc
            JOIN wards w ON cc.ward_id = w.id
            WHERE cc.id = $1 AND cc.contractor_id = $2
        `, [id, req.user.id]);

        if (taskResult.rows.length === 0) {
            return res.status(404).json({ error: 'Task not found' });
        }

        const task = taskResult.rows[0];

        // Get complaint photos (citizen uploaded)
        const photosResult = await pool.query(`
            SELECT id, file_path, file_name, uploaded_at
            FROM complaint_photos
            WHERE complaint_id = $1
            ORDER BY uploaded_at
        `, [id]);

        task.photos = photosResult.rows;

        // Get completion photos (contractor uploaded)
        const completionPhotosResult = await pool.query(`
            SELECT id, file_path, file_name, uploaded_at
            FROM contractor_completion_photos
            WHERE complaint_id = $1
            ORDER BY uploaded_at
        `, [id]);

        task.completion_photos = completionPhotosResult.rows;

        res.json({ success: true, data: task });
    } catch (error) {
        console.error('Contractor task details error:', error);
        res.status(500).json({ error: 'Failed to fetch task details' });
    }
});

// Start task
app.post('/api/contractor/tasks/:id/start', authenticateToken, requireContractor, async (req, res) => {
    try {
        const { id } = req.params;

        const result = await pool.query(`
            UPDATE citizen_complaints
            SET contractor_status = 'in_progress',
                contractor_started_at = NOW()
            WHERE id = $1 AND contractor_id = $2 AND contractor_status = 'assigned'
            RETURNING id
        `, [id, req.user.id]);

        if (result.rows.length === 0) {
            return res.status(400).json({ error: 'Task not found or already started' });
        }

        await logAudit(req.user.id, 'start_contractor_task', 'complaint', id, null, req.ip);

        res.json({ success: true, message: 'Task started' });
    } catch (error) {
        console.error('Start task error:', error);
        res.status(500).json({ error: 'Failed to start task' });
    }
});

// Complete task with photos
app.post('/api/contractor/tasks/:id/complete', authenticateToken, requireContractor, 
    upload, async (req, res) => {
    
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const { id } = req.params;
        const { notes } = req.body;

        if (!req.files || req.files.length < 2) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'At least 2 photos required' });
        }

        if (!notes) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Completion notes required' });
        }

        // Update complaint status
        const updateResult = await client.query(`
            UPDATE citizen_complaints
            SET contractor_status = 'completed',
                contractor_completed_at = NOW(),
                completion_notes = $1
            WHERE id = $2 AND contractor_id = $3 
            AND contractor_status IN ('assigned', 'in_progress')
            RETURNING id
        `, [notes, id, req.user.id]);

        if (updateResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Task not found or invalid status' });
        }

        // Save completion photos
        for (const file of req.files) {
            await client.query(`
                INSERT INTO contractor_completion_photos (complaint_id, file_path, file_name, uploaded_by)
                VALUES ($1, $2, $3, $4)
            `, [id, getUrlPath(file.path), file.filename, req.user.id]);
        }

        await logAudit(req.user.id, 'complete_contractor_task', 'complaint', id, 
                      { photo_count: req.files.length }, req.ip);

        await client.query('COMMIT');

        res.json({ 
            success: true, 
            message: 'Task completed. Awaiting officer verification.' 
        });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Complete task error:', error);
        res.status(500).json({ error: 'Failed to complete task' });
    } finally {
        client.release();
    }
});

// =====================================================
// OFFICER ROUTES - Verify Contractor Work
// =====================================================

// Get completed tasks awaiting verification
app.get('/api/officer/contractor-tasks', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        let query = `
            SELECT 
                cc.id,
                cc.street_area as location_name,
                cc.landmark,
                cc.latitude,
                cc.longitude,
                cc.additional_notes as description,
                cc.contractor_status,
                cc.contractor_completed_at,
                cc.completion_notes,
                w.ward_name,
                u.full_name as contractor_name,
                (SELECT COUNT(*) FROM contractor_completion_photos WHERE complaint_id = cc.id) as completion_photo_count
            FROM citizen_complaints cc
            JOIN wards w ON cc.ward_id = w.id
            LEFT JOIN users u ON cc.contractor_id = u.id
            WHERE cc.contractor_status = 'completed'
        `;

        const params = [];
        let paramIndex = 1;

        // Officers see only their ward
        if (req.user.role === 'officer' && req.user.ward_id) {
            query += ` AND cc.ward_id = $${paramIndex}`;
            params.push(req.user.ward_id);
            paramIndex++;
        }

        query += ' ORDER BY cc.contractor_completed_at DESC';

        const result = await pool.query(query, params);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Officer contractor tasks error:', error);
        res.status(500).json({ error: 'Failed to fetch contractor tasks' });
    }
});

// Verify and close contractor task
app.post('/api/officer/contractor-tasks/:id/verify', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const { id } = req.params;
        const { verified, officer_notes } = req.body;

        if (verified) {
            // Mark as verified and close
            await client.query(`
                UPDATE citizen_complaints
                SET contractor_status = 'verified',
                    status = 'closed',
                    officer_verification_notes = $1,
                    verified_by = $2,
                    verified_at = NOW()
                WHERE id = $3
            `, [officer_notes, req.user.id, id]);

            await logAudit(req.user.id, 'verify_contractor_work', 'complaint', id, 
                          { action: 'approved' }, req.ip);

            await client.query('COMMIT');

            res.json({ success: true, message: 'Work verified and complaint closed' });
        } else {
            // Reject - send back to contractor
            await client.query(`
                UPDATE citizen_complaints
                SET contractor_status = 'assigned',
                    contractor_completed_at = NULL,
                    completion_notes = NULL,
                    officer_verification_notes = $1
                WHERE id = $2
            `, [officer_notes, id]);

            // Delete completion photos
            await client.query(`
                DELETE FROM contractor_completion_photos WHERE complaint_id = $1
            `, [id]);

            await logAudit(req.user.id, 'reject_contractor_work', 'complaint', id, 
                          { reason: officer_notes }, req.ip);

            await client.query('COMMIT');

            res.json({ success: true, message: 'Work rejected. Task reassigned to contractor.' });
        }
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Verify contractor work error:', error);
        res.status(500).json({ error: 'Failed to verify work' });
    } finally {
        client.release();
    }
});

// =====================================================
// ADMIN ROUTES - Assign Complaints to Contractors
// =====================================================

// Assign approved complaint to contractor
app.post('/api/complaints/:id/assign-contractor', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const { id } = req.params;
        const { contractor_id } = req.body;

        if (!contractor_id) {
            return res.status(400).json({ error: 'Contractor ID required' });
        }

        const result = await pool.query(`
            UPDATE citizen_complaints
            SET contractor_id = $1,
                contractor_status = 'assigned',
                contractor_assigned_at = NOW(),
                status = 'approved'
            WHERE id = $2
            RETURNING id
        `, [contractor_id, id]);

        if (result.rows.length === 0) {
            return res.status(400).json({ error: 'Complaint not found' });
        }

        res.json({ success: true, message: 'Complaint approved and assigned' });

    } catch (error) {
        res.status(500).json({ error: 'Failed to assign contractor' });
    }
});


// Get list of contractors
app.get('/api/contractors', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT id, username, full_name, phone, email, is_active
            FROM users
            WHERE role = 'contractor' AND is_active = TRUE
            ORDER BY full_name
        `);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch contractors error:', error);
        res.status(500).json({ error: 'Failed to fetch contractors' });
    }
});

// =====================================================
// GLOBAL ERROR HANDLERS
// =====================================================

// Handle multer errors
app.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
        console.error('Multer error:', error);
        return res.status(400).json({ error: `Upload error: ${error.message}` });
    } else if (error) {
        console.error('Middleware error:', error);
        return res.status(500).json({ error: 'An error occurred' });
    }
    next();
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({ error: 'Route not found' });
});

// Global uncaught error handler
process.on('uncaughtException', (error) => {
    console.error('❌ UNCAUGHT EXCEPTION:', error);
    process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ UNHANDLED REJECTION:', reason);
});
// =====================================================
// GOVERNMENT REPORT GENERATION MODULE - CORRECTED
// Replace your existing report generation section with this
// =====================================================

// =====================================================
// HELPER FUNCTIONS FOR REPORT GENERATION
// =====================================================

/**
 * Calculate distance between two coordinates in meters
 */
function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371e3; // Earth radius in meters
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lon2 - lon1) * Math.PI / 180;

    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
        Math.cos(φ1) * Math.cos(φ2) *
        Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c; // Distance in meters
}

/**
 * Detect reappearing GVPs - CORRECTED
 */
async function detectReappearingGVPs(pool, startDate, endDate, wardId = null) {
    const PROXIMITY_THRESHOLD = 50; // 50 meters
    const TIME_THRESHOLD = 90; // 90 days

    let wardFilter = '';
    let params = [startDate, endDate];
    
    if (wardId && wardId !== 'all') {
        wardFilter = 'AND new_gvp.ward_id = $3';
        params.push(parseInt(wardId)); // FIXED: Parse to integer
    }

    // FIXED: Uses is_active instead of removal_date, gvp_code instead of street_area
    const query = `
        WITH inactive_gvps AS (
            SELECT 
                id,
                latitude,
                longitude,
                ward_id,
                updated_at as deactivation_date,
                gvp_code
            FROM gvp
            WHERE is_active = false 
            AND updated_at IS NOT NULL
        ),
        new_gvps AS (
            SELECT 
                id,
                latitude,
                longitude,
                ward_id,
                created_at,
                gvp_code
            FROM gvp
            WHERE created_at BETWEEN $1 AND $2
            AND is_active = true
            ${wardFilter}
        )
        SELECT 
            new_gvp.id::text as new_gvp_id,
            new_gvp.gvp_code as location,
            new_gvp.ward_id,
            new_gvp.created_at as reappeared_date,
            inactive_gvp.id::text as original_gvp_id,
            inactive_gvp.deactivation_date,
            new_gvp.latitude as new_lat,
            new_gvp.longitude as new_lng,
            inactive_gvp.latitude as old_lat,
            inactive_gvp.longitude as old_lng
        FROM new_gvps new_gvp
        CROSS JOIN inactive_gvps inactive_gvp
        WHERE inactive_gvp.deactivation_date < new_gvp.created_at
        AND new_gvp.created_at - inactive_gvp.deactivation_date <= INTERVAL '${TIME_THRESHOLD} days'
    `;

    const result = await pool.query(query, params);
    
    // Filter by distance
    const reappearingGVPs = result.rows.filter(row => {
        const distance = calculateDistance(
            parseFloat(row.old_lat), 
            parseFloat(row.old_lng),
            parseFloat(row.new_lat), 
            parseFloat(row.new_lng)
        );
        return distance <= PROXIMITY_THRESHOLD;
    });

    return reappearingGVPs;
}

/**
 * Generate executive summary
 */
function generateExecutiveSummary(reportData) {
    const { gvpData, cleaningData, recurrenceData, complaintData } = reportData;

    let summary = `During the selected period, a total of ${gvpData.totalGVPs} GVPs were identified across ${gvpData.wardCount} wards. `;

    if (cleaningData.completionRate >= 80) {
        summary += `Cleaning efficiency is commendable at ${cleaningData.completionRate.toFixed(1)}%. `;
    } else if (cleaningData.completionRate >= 60) {
        summary += `Cleaning efficiency stands at ${cleaningData.completionRate.toFixed(1)}%, showing room for improvement. `;
    } else {
        summary += `Cleaning efficiency requires urgent attention at ${cleaningData.completionRate.toFixed(1)}%. `;
    }

    if (recurrenceData.recurrenceRate > 0) {
        summary += `However, recurrence rate remains at ${recurrenceData.recurrenceRate.toFixed(1)}%, `;
        
        if (recurrenceData.topWards.length > 0) {
            const topWardNames = recurrenceData.topWards.slice(0, 2).map(w => w.ward_name).join(' and ');
            summary += `particularly concentrated in ${topWardNames}. `;
        }
    }

    if (cleaningData.overdueCount > 0) {
        summary += `Currently, ${cleaningData.overdueCount} GVPs are overdue for cleaning. `;
    }

    if (complaintData.totalComplaints > 0) {
        summary += `Citizens filed ${complaintData.totalComplaints} complaints with a resolution rate of ${complaintData.resolutionRate.toFixed(1)}%. `;
    }

    if (gvpData.monthlyTrend.length > 1) {
        const firstMonth = parseInt(gvpData.monthlyTrend[0].count) || 0;
        const lastMonth = parseInt(gvpData.monthlyTrend[gvpData.monthlyTrend.length - 1].count) || 0;
        const change = firstMonth > 0 ? ((lastMonth - firstMonth) / firstMonth * 100) : 0;
        
        if (change > 10) {
            summary += `GVP discovery trend shows an increase of ${change.toFixed(1)}%, requiring strategic intervention.`;
        } else if (change < -10) {
            summary += `GVP discovery trend shows a positive decrease of ${Math.abs(change).toFixed(1)}%.`;
        } else {
            summary += `GVP discovery trend remains stable.`;
        }
    }

    return summary;
}

// =====================================================
// MAIN REPORT GENERATION ENDPOINT
// =====================================================

app.get('/api/dashboard/admin/generate-report', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { startDate, endDate, wardId, reportType, format = 'excel' } = req.query;

        if (!startDate || !endDate) {
            return res.status(400).json({ error: 'Start date and end date are required' });
        }

        const userId = req.user.userId;

        // FIXED: Correct audit_log insert
        await pool.query(
            `INSERT INTO audit_log (user_id, action, entity_type, request_data) 
             VALUES ($1, $2, $3, $4)`,
            [userId, 'GENERATE_REPORT', 'report', 
             JSON.stringify({ startDate, endDate, wardId, reportType, format })]
        );

        // =====================================================
        // SECTION 1: GVP DISCOVERY DATA
        // =====================================================

        let wardFilter = '';
        let params = [startDate, endDate];
        
        if (wardId && wardId !== 'all') {
            wardFilter = 'AND g.ward_id = $3';
            params.push(parseInt(wardId)); // FIXED: Parse to integer
        }

        // FIXED: Added is_active filter
        const totalGVPsQuery = await pool.query(`
            SELECT COUNT(*) as total
            FROM gvp g
            WHERE g.created_at BETWEEN $1 AND $2
            AND g.is_active = TRUE
            ${wardFilter}
        `, params);

        // FIXED: Added is_active filter
        const monthlyGVPQuery = await pool.query(`
            SELECT 
                TO_CHAR(created_at, 'YYYY-MM') as month,
                COUNT(*) as count
            FROM gvp
            WHERE created_at BETWEEN $1 AND $2
            AND is_active = TRUE
            ${wardFilter}
            GROUP BY TO_CHAR(created_at, 'YYYY-MM')
            ORDER BY month
        `, params);

        // FIXED: Added is_active filter
        const wardGVPQuery = await pool.query(`
            SELECT 
                w.ward_name,
                w.ward_number,
                COUNT(g.id) as count
            FROM wards w
            LEFT JOIN gvp g ON w.id = g.ward_id 
                AND g.created_at BETWEEN $1 AND $2
                AND g.is_active = TRUE
            ${wardId && wardId !== 'all' ? 'WHERE w.id = $3' : ''}
            GROUP BY w.id, w.ward_name, w.ward_number
            ORDER BY count DESC
        `, wardId && wardId !== 'all' ? [startDate, endDate, parseInt(wardId)] : [startDate, endDate]);

        // FIXED: Handle NULL values
        const typeDistQuery = await pool.query(`
            SELECT 
                COALESCE(gvp_type, 'Not Specified') as gvp_type,
                COUNT(*) as count
            FROM gvp
            WHERE created_at BETWEEN $1 AND $2
            AND is_active = TRUE
            ${wardFilter}
            GROUP BY gvp_type
            ORDER BY count DESC
        `, params);

        // ADDED: Priority distribution instead of non-existent location_type
        const priorityDistQuery = await pool.query(`
            SELECT 
                priority,
                COUNT(*) as count
            FROM gvp
            WHERE created_at BETWEEN $1 AND $2
            AND is_active = TRUE
            ${wardFilter}
            GROUP BY priority
            ORDER BY 
                CASE priority 
                    WHEN 'critical' THEN 1 
                    WHEN 'high' THEN 2 
                    WHEN 'medium' THEN 3 
                    WHEN 'low' THEN 4 
                END
        `, params);

        // FIXED: Removed non-existent fields, added priorityDistribution
        const gvpData = {
            totalGVPs: parseInt(totalGVPsQuery.rows[0].total) || 0,
            monthlyTrend: monthlyGVPQuery.rows,
            wardDistribution: wardGVPQuery.rows,
            typeDistribution: typeDistQuery.rows,
            priorityDistribution: priorityDistQuery.rows,
            wardCount: wardGVPQuery.rows.filter(w => parseInt(w.count) > 0).length
        };

        // =====================================================
        // SECTION 2: CLEANING PERFORMANCE
        // =====================================================

        // FIXED: Removed non-existent columns
        const cleaningStatsQuery = await pool.query(`
            SELECT 
                COUNT(*) FILTER (WHERE status = 'clean') as cleaned_count,
                COUNT(*) FILTER (WHERE status = 'overdue') as overdue_count,
                COUNT(*) as total_gvps
            FROM gvp
            WHERE created_at BETWEEN $1 AND $2
            AND is_active = TRUE
            ${wardFilter}
        `, params);

        // FIXED: Get data from cleaning_cycle table
        const completedCyclesQuery = await pool.query(`
            SELECT 
                COUNT(*) as cycles,
                AVG(time_taken_minutes) as avg_time_minutes
            FROM cleaning_cycle cc
            JOIN gvp g ON cc.gvp_id = g.id
            WHERE cc.actual_completion_date BETWEEN $1 AND $2
            AND cc.status = 'completed'
            AND g.is_active = TRUE
            ${wardFilter}
        `, params);

        // FIXED: Pull from cleaning_cycle table
        const workerPerfQuery = await pool.query(`
            SELECT 
                u.id::text as worker_id,
                u.full_name,
                u.ward_id,
                COUNT(cc.id) as assigned_cycles,
                COUNT(cc.id) FILTER (WHERE cc.status = 'completed') as completed_cycles,
                ROUND(
                    COUNT(cc.id) FILTER (WHERE cc.status = 'completed')::numeric / 
                    NULLIF(COUNT(cc.id), 0) * 100, 2
                ) as completion_rate,
                AVG(cc.time_taken_minutes) FILTER (WHERE cc.status = 'completed') as avg_time_minutes
            FROM users u
            LEFT JOIN cleaning_cycle cc ON u.id = cc.worker_id 
                AND cc.start_date BETWEEN $1 AND $2
            LEFT JOIN gvp g ON cc.gvp_id = g.id
            WHERE u.role = 'field_worker' AND u.is_active = TRUE
            ${wardFilter}
            GROUP BY u.id, u.full_name, u.ward_id
            HAVING COUNT(cc.id) > 0
            ORDER BY completion_rate DESC NULLS LAST
            LIMIT 20
        `, params);

        // FIXED: Added is_active filter
        const wardEfficiencyQuery = await pool.query(`
            SELECT 
                w.ward_name,
                w.ward_number,
                COUNT(g.id) as total_gvps,
                COUNT(g.id) FILTER (WHERE g.status = 'clean') as cleaned,
                ROUND(
                    COUNT(g.id) FILTER (WHERE g.status = 'clean')::numeric / 
                    NULLIF(COUNT(g.id), 0) * 100, 2
                ) as efficiency
            FROM wards w
            LEFT JOIN gvp g ON w.id = g.ward_id 
                AND g.created_at BETWEEN $1 AND $2
                AND g.is_active = TRUE
            ${wardId && wardId !== 'all' ? 'WHERE w.id = $3' : ''}
            GROUP BY w.id, w.ward_name, w.ward_number
            HAVING COUNT(g.id) > 0
            ORDER BY efficiency DESC NULLS LAST
        `, wardId && wardId !== 'all' ? [startDate, endDate, parseInt(wardId)] : [startDate, endDate]);

        const cleaningStats = cleaningStatsQuery.rows[0];
        const cycleStats = completedCyclesQuery.rows[0];
        const totalGVPs = parseInt(cleaningStats.total_gvps) || 1;

        // FIXED: Changed avgCleaningTime from days to minutes, removed totalRemoved
        const cleaningData = {
            totalCleaned: parseInt(cleaningStats.cleaned_count) || 0,
            completionRate: ((parseInt(cleaningStats.cleaned_count) || 0) / totalGVPs) * 100,
            avgCleaningTime: parseFloat(cycleStats.avg_time_minutes) || 0,
            overdueCount: parseInt(cleaningStats.overdue_count) || 0,
            completedCycles: parseInt(cycleStats.cycles) || 0,
            workerPerformance: workerPerfQuery.rows,
            wardEfficiency: wardEfficiencyQuery.rows
        };

        // =====================================================
        // SECTION 3: REAPPEARING GVP ANALYSIS
        // =====================================================

        const reappearingGVPs = await detectReappearingGVPs(pool, startDate, endDate, wardId !== 'all' ? wardId : null);

        // Top wards with recurrence
        const wardRecurrence = {};
        reappearingGVPs.forEach(gvp => {
            wardRecurrence[gvp.ward_id] = (wardRecurrence[gvp.ward_id] || 0) + 1;
        });

        // FIXED: Handle empty wardRecurrence
        let topWards = [];
        if (Object.keys(wardRecurrence).length > 0) {
            const topRecurringWardsQuery = await pool.query(`
                SELECT id, ward_name, ward_number
                FROM wards
                WHERE id = ANY($1::int[])
            `, [Object.keys(wardRecurrence).map(id => parseInt(id))]);

            topWards = topRecurringWardsQuery.rows.map(ward => ({
                ...ward,
                recurrence_count: wardRecurrence[ward.id]
            })).sort((a, b) => b.recurrence_count - a.recurrence_count);
        }

        // Locations with highest recurrence
        const locationRecurrence = {};
        reappearingGVPs.forEach(gvp => {
            const key = gvp.location || 'Unknown';
            locationRecurrence[key] = (locationRecurrence[key] || 0) + 1;
        });

        const topLocations = Object.entries(locationRecurrence)
            .map(([location, count]) => ({ location, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);

        const recurrenceData = {
            totalReappearing: reappearingGVPs.length,
            recurrenceRate: totalGVPs > 0 ? (reappearingGVPs.length / totalGVPs) * 100 : 0,
            topWards: topWards,
            topLocations: topLocations,
            details: reappearingGVPs.slice(0, 50)
        };

        // =====================================================
        // SECTION 4: CITIZEN COMPLAINT ANALYTICS
        // =====================================================

        const complaintStatsQuery = await pool.query(`
            SELECT 
                COUNT(*) as total,
                COUNT(*) FILTER (WHERE status = 'approved') as resolved,
                AVG(
                    CASE 
                        WHEN updated_at IS NOT NULL AND status = 'approved'
                        THEN EXTRACT(EPOCH FROM (updated_at - created_at)) / 86400
                    END
                ) as avg_resolution_days
            FROM citizen_complaints
            WHERE created_at BETWEEN $1 AND $2
            ${wardFilter.replace('g.ward_id', 'ward_id')}
        `, params);

        // FIXED: Use unnest for text arrays, not jsonb
        const complaintProblemsQuery = await pool.query(`
            SELECT 
                unnest(problems) as problem,
                COUNT(*) as count
            FROM citizen_complaints
            WHERE created_at BETWEEN $1 AND $2
            ${wardFilter.replace('g.ward_id', 'ward_id')}
            AND problems IS NOT NULL
            GROUP BY problem
            ORDER BY count DESC
            LIMIT 10
        `, params).catch(() => ({ rows: [] }));

        // FIXED: Use unnest for text arrays
        const wasteTypeQuery = await pool.query(`
            SELECT 
                unnest(waste_types) as waste_type,
                COUNT(*) as count
            FROM citizen_complaints
            WHERE created_at BETWEEN $1 AND $2
            ${wardFilter.replace('g.ward_id', 'ward_id')}
            AND waste_types IS NOT NULL
            GROUP BY waste_type
            ORDER BY count DESC
            LIMIT 10
        `, params).catch(() => ({ rows: [] }));

        const complaintStats = complaintStatsQuery.rows[0];
        const complaintData = {
            totalComplaints: parseInt(complaintStats.total) || 0,
            resolvedComplaints: parseInt(complaintStats.resolved) || 0,
            resolutionRate: ((parseInt(complaintStats.resolved) || 0) / (parseInt(complaintStats.total) || 1)) * 100,
            avgResolutionTime: parseFloat(complaintStats.avg_resolution_days) || 0,
            topProblems: complaintProblemsQuery.rows || [],
            wasteTypes: wasteTypeQuery.rows || []
        };

        // =====================================================
        // SECTION 5: IMAGE & EVIDENCE RECORDS
        // =====================================================

        // FIXED: Correct table and column names
        const imageStatsQuery = await pool.query(`
            SELECT 
                COUNT(DISTINCT gvp_id) FILTER (WHERE image_type = 'before') as before_images,
                COUNT(DISTINCT gvp_id) FILTER (WHERE image_type = 'after') as after_images,
                AVG(analysis_score) as avg_analysis_score
            FROM images
            WHERE uploaded_at BETWEEN $1 AND $2
        `, [startDate, endDate]);

        // FIXED: Get from analysis_result table
        const trendDistQuery = await pool.query(`
            SELECT 
                trend_status,
                COUNT(*) as count
            FROM analysis_result ar
            JOIN gvp g ON ar.gvp_id = g.id
            WHERE ar.analysis_date BETWEEN $1 AND $2
            AND g.is_active = TRUE
            ${wardFilter}
            GROUP BY trend_status
        `, params).catch(() => ({ rows: [] }));

        const imageStats = imageStatsQuery.rows[0];
        const imageData = {
            totalBeforeImages: parseInt(imageStats.before_images) || 0,
            totalAfterImages: parseInt(imageStats.after_images) || 0,
            avgAnalysisScore: parseFloat(imageStats.avg_analysis_score) || 0,
            trendDistribution: trendDistQuery.rows || []
        };

        // =====================================================
        // SECTION 6: MONTHLY TREND ANALYSIS
        // =====================================================

        // FIXED: Added is_active filter
        const monthlyTrendsQuery = await pool.query(`
            SELECT 
                TO_CHAR(date_trunc('month', created_at), 'YYYY-MM') as month,
                COUNT(*) as gvp_count,
                COUNT(*) FILTER (WHERE status = 'clean') as cleaned_count,
                COUNT(*) FILTER (WHERE status = 'overdue') as overdue_count
            FROM gvp
            WHERE created_at BETWEEN $1 AND $2
            AND is_active = TRUE
            ${wardFilter}
            GROUP BY date_trunc('month', created_at)
            ORDER BY month
        `, params);

        const monthlyComplaintsQuery = await pool.query(`
            SELECT 
                TO_CHAR(date_trunc('month', created_at), 'YYYY-MM') as month,
                COUNT(*) as count
            FROM citizen_complaints
            WHERE created_at BETWEEN $1 AND $2
            ${wardFilter.replace('g.ward_id', 'ward_id')}
            GROUP BY date_trunc('month', created_at)
            ORDER BY month
        `, params);

        const trendData = {
            monthlyGVP: monthlyTrendsQuery.rows,
            monthlyComplaints: monthlyComplaintsQuery.rows
        };

        // =====================================================
        // SECTION 7: EXECUTIVE SUMMARY
        // =====================================================

        const reportData = {
            gvpData,
            cleaningData,
            recurrenceData,
            complaintData,
            imageData,
            trendData
        };

        const executiveSummary = generateExecutiveSummary(reportData);

        // =====================================================
        // GENERATE EXCEL OR PDF
        // =====================================================

        if (format === 'excel') {
            const workbook = new ExcelJS.Workbook();
            workbook.creator = 'Nagpur Municipal Corporation';
            workbook.created = new Date();

            // Sheet 1: Executive Summary
            const summarySheet = workbook.addWorksheet('Executive Summary');
            summarySheet.getCell('A1').value = 'Government Report - GVP Monitoring System';
            summarySheet.getCell('A1').font = { bold: true, size: 16 };
            summarySheet.getCell('A2').value = `Period: ${startDate} to ${endDate}`;
            summarySheet.getCell('A2').font = { italic: true };
            summarySheet.getCell('A4').value = 'Executive Summary';
            summarySheet.getCell('A4').font = { bold: true, size: 14 };
            summarySheet.getCell('A5').value = executiveSummary;
            summarySheet.getCell('A5').alignment = { wrapText: true };
            summarySheet.getColumn(1).width = 100;
            summarySheet.getRow(5).height = 100;

            // Sheet 2: GVP Summary
            const gvpSheet = workbook.addWorksheet('GVP Summary');
            gvpSheet.columns = [
                { header: 'Metric', key: 'metric', width: 30 },
                { header: 'Value', key: 'value', width: 20 }
            ];
            gvpSheet.addRows([
                { metric: 'Total GVPs Identified', value: gvpData.totalGVPs },
                { metric: 'Total Wards Covered', value: gvpData.wardCount },
                { metric: 'Report Period', value: `${startDate} to ${endDate}` }
            ]);
            gvpSheet.addRow({});
            gvpSheet.addRow({ metric: 'Monthly Breakdown', value: '' });
            gvpData.monthlyTrend.forEach(row => {
                gvpSheet.addRow({ metric: row.month, value: row.count });
            });

            // Sheet 3: Cleaning Performance
            const cleaningSheet = workbook.addWorksheet('Cleaning Performance');
            cleaningSheet.columns = [
                { header: 'Metric', key: 'metric', width: 30 },
                { header: 'Value', key: 'value', width: 20 }
            ];
            cleaningSheet.addRows([
                { metric: 'Total GVPs Cleaned', value: cleaningData.totalCleaned },
                { metric: 'Completion Rate', value: `${cleaningData.completionRate.toFixed(2)}%` },
                { metric: 'Average Cleaning Time (minutes)', value: cleaningData.avgCleaningTime.toFixed(2) },
                { metric: 'Overdue Count', value: cleaningData.overdueCount },
                { metric: 'Completed Cycles', value: cleaningData.completedCycles }
            ]);

            // Sheet 4: Recurrence Analysis
            const recurrenceSheet = workbook.addWorksheet('Recurrence Analysis');
            recurrenceSheet.columns = [
                { header: 'Metric', key: 'metric', width: 30 },
                { header: 'Value', key: 'value', width: 20 }
            ];
            recurrenceSheet.addRows([
                { metric: 'Total Reappearing GVPs', value: recurrenceData.totalReappearing },
                { metric: 'Recurrence Rate', value: `${recurrenceData.recurrenceRate.toFixed(2)}%` }
            ]);
            if (recurrenceData.topWards.length > 0) {
                recurrenceSheet.addRow({});
                recurrenceSheet.addRow({ metric: 'Top Recurring Wards', value: '' });
                recurrenceData.topWards.forEach(ward => {
                    recurrenceSheet.addRow({ metric: ward.ward_name, value: ward.recurrence_count });
                });
            }

            // Sheet 5: Complaint Analytics
            const complaintSheet = workbook.addWorksheet('Complaint Analytics');
            complaintSheet.columns = [
                { header: 'Metric', key: 'metric', width: 30 },
                { header: 'Value', key: 'value', width: 20 }
            ];
            complaintSheet.addRows([
                { metric: 'Total Complaints', value: complaintData.totalComplaints },
                { metric: 'Resolved Complaints', value: complaintData.resolvedComplaints },
                { metric: 'Resolution Rate', value: `${complaintData.resolutionRate.toFixed(2)}%` },
                { metric: 'Avg Resolution Time (days)', value: complaintData.avgResolutionTime.toFixed(2) }
            ]);

            // Sheet 6: Ward Comparison
            const wardSheet = workbook.addWorksheet('Ward Comparison');
            wardSheet.columns = [
                { header: 'Ward Name', key: 'ward_name', width: 20 },
                { header: 'Ward Number', key: 'ward_number', width: 15 },
                { header: 'Total GVPs', key: 'count', width: 15 }
            ];
            wardSheet.addRows(gvpData.wardDistribution);

            // Sheet 7: Worker Performance
            const workerSheet = workbook.addWorksheet('Worker Performance');
            workerSheet.columns = [
                { header: 'Worker Name', key: 'full_name', width: 25 },
                { header: 'Assigned Cycles', key: 'assigned_cycles', width: 18 },
                { header: 'Completed', key: 'completed_cycles', width: 15 },
                { header: 'Completion Rate %', key: 'completion_rate', width: 18 },
                { header: 'Avg Time (min)', key: 'avg_time_minutes', width: 18 }
            ];
            workerSheet.addRows(cleaningData.workerPerformance);

            // Generate and send
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename=GVP_Report_${startDate}_to_${endDate}.xlsx`);
            
            await workbook.xlsx.write(res);
            res.end();

        } else if (format === 'pdf') {
            const doc = new PDFDocument({ margin: 50 });
            
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename=GVP_Report_${startDate}_to_${endDate}.pdf`);
            
            doc.pipe(res);

            // Header
            doc.fontSize(20).text('Nagpur Municipal Corporation', { align: 'center' });
            doc.fontSize(16).text('GVP Monitoring System - Official Report', { align: 'center' });
            doc.moveDown();
            doc.fontSize(12).text(`Period: ${startDate} to ${endDate}`, { align: 'center' });
            doc.moveDown(2);

            // Executive Summary
            doc.fontSize(14).text('Executive Summary', { underline: true });
            doc.moveDown(0.5);
            doc.fontSize(11).text(executiveSummary, { align: 'justify' });
            doc.moveDown(2);

            // GVP Discovery Data
            doc.fontSize(14).text('Section 1: GVP Discovery Data', { underline: true });
            doc.moveDown(0.5);
            doc.fontSize(11);
            doc.text(`Total GVPs Identified: ${gvpData.totalGVPs}`);
            doc.text(`Total Wards: ${gvpData.wardCount}`);
            doc.moveDown(1.5);

            // Cleaning Performance
            doc.fontSize(14).text('Section 2: Cleaning Performance', { underline: true });
            doc.moveDown(0.5);
            doc.fontSize(11);
            doc.text(`Total Cleaned: ${cleaningData.totalCleaned}`);
            doc.text(`Completion Rate: ${cleaningData.completionRate.toFixed(2)}%`);
            doc.text(`Average Cleaning Time: ${cleaningData.avgCleaningTime.toFixed(2)} minutes`);
            doc.text(`Overdue Count: ${cleaningData.overdueCount}`);
            doc.moveDown(1.5);

            // Recurrence Analysis
            doc.fontSize(14).text('Section 3: Reappearing GVP Analysis', { underline: true });
            doc.moveDown(0.5);
            doc.fontSize(11);
            doc.text(`Total Reappearing GVPs: ${recurrenceData.totalReappearing}`);
            doc.text(`Recurrence Rate: ${recurrenceData.recurrenceRate.toFixed(2)}%`);
            if (recurrenceData.topWards.length > 0) {
                doc.moveDown(0.5);
                doc.text('Top Wards with Recurrence:');
                recurrenceData.topWards.slice(0, 5).forEach(ward => {
                    doc.text(`  - ${ward.ward_name}: ${ward.recurrence_count} cases`);
                });
            }
            doc.moveDown(1.5);

            // Complaint Analytics
            doc.fontSize(14).text('Section 4: Citizen Complaint Analytics', { underline: true });
            doc.moveDown(0.5);
            doc.fontSize(11);
            doc.text(`Total Complaints: ${complaintData.totalComplaints}`);
            doc.text(`Resolution Rate: ${complaintData.resolutionRate.toFixed(2)}%`);
            doc.text(`Average Resolution Time: ${complaintData.avgResolutionTime.toFixed(2)} days`);
            doc.moveDown(1.5);

            // Footer
            doc.fontSize(9).text('Developed by The Metropolitan Institute', {
                align: 'center'
            });

            doc.end();
        } else {
            // Return JSON data
            res.json({
                success: true,
                data: {
                    reportData,
                    executiveSummary
                }
            });
        }

    } catch (error) {
        console.error('Report generation error:', error);
        res.status(500).json({ error: 'Failed to generate report', details: error.message });
    }
});
//landing page
app.get('/api/gvp/public', async (req, res) => {
    try {
        const query = `
            SELECT g.id, g.gvp_code, g.location_name, g.latitude, g.longitude, 
                   g.status, g.priority, g.created_at,
                   w.ward_name, w.zone_name
            FROM gvp g
            LEFT JOIN wards w ON g.ward_id = w.id
            WHERE g.is_active = TRUE
            ORDER BY g.created_at DESC
            LIMIT 100
        `;
        
        const result = await pool.query(query);
        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch public GVPs error:', error);
        res.status(500).json({ error: 'Failed to fetch GVPs' });
    }
});

// =====================================================
// START SERVER
// =====================================================

app.listen(PORT, () => {
    console.log('========================================');
    console.log('🗑️  GVP Monitoring System - Backend');
    console.log('========================================');
    console.log(`✅ Server running on port ${PORT}`);
    console.log(`📡 API: http://localhost:${PORT}/api`);
    console.log(`🔐 Auth endpoint: http://localhost:${PORT}/api/auth/login`);
    console.log('========================================');
});

module.exports = app;