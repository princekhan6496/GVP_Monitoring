// =====================================================
// GVP MONITORING SYSTEM - BACKEND SERVER
// =====================================================
require('dotenv').config()

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs').promises;
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 5000;


// =====================================================
// DATABASE CONNECTION
// =====================================================
require('dotenv').config()

const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
})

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

// Security headers
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            scriptSrc: ["'self'"],
            imgSrc: ["'self'", "data:", "https:"],
        }
    }
}));

// CORS configuration (restrict in production)
app.use(cors({
    origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3001'],
    credentials: true
}));

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Rate limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // limit each IP to 100 requests per windowMs
    message: 'Too many requests from this IP, please try again later.'
});
app.use('/api/', limiter);

// Login rate limiting (stricter)
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: 'Too many login attempts, please try again after 15 minutes.'
});

// Request logging
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    next();
});

// =====================================================
// FILE UPLOAD CONFIGURATION
// =====================================================

// Ensure upload directories exist
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const ensureDirectories = async () => {
    const dirs = [
        `${UPLOAD_DIR}/before`,
        `${UPLOAD_DIR}/after`,
        `${UPLOAD_DIR}/temp`
    ];
    for (const dir of dirs) {
        await fs.mkdir(dir, { recursive: true });
    }
};
ensureDirectories().catch(console.error);

// Multer configuration
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const imageType = req.body.image_type || 'temp';
        const dir = `${UPLOAD_DIR}/${imageType}`;
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname);
        cb(null, `img-${uniqueSuffix}${ext}`);
    }
});

const fileFilter = (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png'];
    if (allowedTypes.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error('Invalid file type. Only JPEG and PNG allowed.'), false);
    }
};

const upload = multer({
    storage: storage,
    fileFilter: fileFilter,
    limits: {
        fileSize: 5 * 1024 * 1024 // 5MB
    }
});

// =====================================================
// AUTHENTICATION MIDDLEWARE
// =====================================================

const JWT_SECRET = process.env.JWT_SECRET || 'change-this-secret-in-production-use-env-variable';
const JWT_EXPIRY = '8h';

// Verify JWT token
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

            // Fetch fresh user data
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
        console.error('Auth middleware error:', error);
        res.status(500).json({ error: 'Authentication failed' });
    }
};

// Role-based access control
const requireRole = (...allowedRoles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({ 
                error: 'Insufficient permissions',
                required: allowedRoles,
                current: req.user.role
            });
        }

        next();
    };
};

// Audit logging function
const logAudit = async (userId, action, entityType = null, entityId = null, requestData = null, ipAddress = null) => {
    try {
        await pool.query(
            `INSERT INTO audit_log (user_id, username, role, action, entity_type, entity_id, 
             ip_address, request_data, response_status)
             SELECT $1, username, role, $2, $3, $4, $5, $6, 'success'
             FROM users WHERE id = $1`,
            [userId, action, entityType, entityId, ipAddress, requestData ? JSON.stringify(requestData) : null]
        );
    } catch (error) {
        console.error('Audit logging failed:', error);
    }
};

// =====================================================
// AUTHENTICATION ROUTES
// =====================================================

// Login
app.post('/api/auth/login', loginLimiter, async (req, res) => {
    const client = await pool.connect();
    try {
        const { username, password, device_id } = req.body;

        if (!username || !password) {
            return res.status(400).json({ error: 'Username and password required' });
        }

        // Fetch user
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

        // Verify password (assuming bcrypt hash stored in DB)
        const passwordMatch = await bcrypt.compare(password, user.password_hash);

        if (!passwordMatch) {
            await logAudit(user.id, 'login_failed', 'user', user.id, null, req.ip);
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        // Update last login and device ID
        await client.query(
            'UPDATE users SET last_login = NOW(), device_id = $1 WHERE id = $2',
            [device_id, user.id]
        );

        // Generate JWT token
        const token = jwt.sign(
            { 
                userId: user.id, 
                username: user.username, 
                role: user.role,
                ward_id: user.ward_id
            },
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

// Logout
app.post('/api/auth/logout', authenticateToken, async (req, res) => {
    try {
        await logAudit(req.user.id, 'logout', 'user', req.user.id, null, req.ip);
        res.json({ success: true, message: 'Logged out successfully' });
    } catch (error) {
        console.error('Logout error:', error);
        res.status(500).json({ error: 'Logout failed' });
    }
});

// Get current user profile
app.get('/api/auth/me', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, username, full_name, role, ward_id, phone, email, created_at, last_login
             FROM users WHERE id = $1`,
            [req.user.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        res.json({ success: true, user: result.rows[0] });
    } catch (error) {
        console.error('Profile fetch error:', error);
        res.status(500).json({ error: 'Failed to fetch profile' });
    }
});

// =====================================================
// GVP ROUTES
// =====================================================

// Get all GVPs (with role-based filtering)
app.get('/api/gvp', authenticateToken, async (req, res) => {
    try {
        const { ward_id, status } = req.query;
        let query = `
            SELECT g.*, w.ward_name, w.zone_name, u.full_name as worker_name,
                   ar.trend_status, ar.cleaning_effectiveness
            FROM gvp g
            LEFT JOIN wards w ON g.ward_id = w.id
            LEFT JOIN users u ON g.assigned_worker_id = u.id
            LEFT JOIN LATERAL (
                SELECT trend_status, cleaning_effectiveness
                FROM analysis_result
                WHERE gvp_id = g.id
                ORDER BY analysis_date DESC
                LIMIT 1
            ) ar ON TRUE
            WHERE g.is_active = TRUE
        `;
        
        const params = [];
        let paramIndex = 1;

        // Role-based filtering
        if (req.user.role === 'field_worker') {
            // Workers only see their assigned GVPs
            query += ` AND g.assigned_worker_id = $${paramIndex}`;
            params.push(req.user.id);
            paramIndex++;
        } else if (req.user.role === 'officer' && req.user.ward_id) {
            // Officers see their ward
            query += ` AND g.ward_id = $${paramIndex}`;
            params.push(req.user.ward_id);
            paramIndex++;
        }

        // Additional filters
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

        query += ' ORDER BY g.priority DESC, g.gvp_code';

        const result = await pool.query(query, params);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch GVPs error:', error);
        res.status(500).json({ error: 'Failed to fetch GVPs' });
    }
});

// Get single GVP details
app.get('/api/gvp/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;

        let query = `
            SELECT g.*, w.ward_name, w.zone_name, u.full_name as worker_name, u.phone as worker_phone
            FROM gvp g
            LEFT JOIN wards w ON g.ward_id = w.id
            LEFT JOIN users u ON g.assigned_worker_id = u.id
            WHERE g.id = $1 AND g.is_active = TRUE
        `;
        
        const params = [id];

        // Role-based access check
        if (req.user.role === 'field_worker') {
            query += ' AND g.assigned_worker_id = $2';
            params.push(req.user.id);
        } else if (req.user.role === 'officer' && req.user.ward_id) {
            query += ' AND g.ward_id = $2';
            params.push(req.user.ward_id);
        }

        const result = await pool.query(query, params);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'GVP not found or access denied' });
        }

        // Get recent cleaning cycles
        const cyclesResult = await pool.query(
            `SELECT cc.*, ar.trend_status, ar.cleaning_effectiveness, ar.before_score, ar.after_score
             FROM cleaning_cycle cc
             LEFT JOIN analysis_result ar ON cc.id = ar.cycle_id
             WHERE cc.gvp_id = $1
             ORDER BY cc.cycle_number DESC
             LIMIT 5`,
            [id]
        );

        const gvpData = {
            ...result.rows[0],
            recent_cycles: cyclesResult.rows
        };

        res.json({ success: true, data: gvpData });
    } catch (error) {
        console.error('Fetch GVP error:', error);
        res.status(500).json({ error: 'Failed to fetch GVP details' });
    }
});

// Create new GVP (admin only)
app.post('/api/gvp', authenticateToken, requireRole('admin'), async (req, res) => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const {
            gvp_code, ward_id, location_name, latitude, longitude,
            address, landmark, gvp_type, assigned_worker_id, priority
        } = req.body;

        // Validate required fields
        if (!gvp_code || !ward_id || !location_name || !latitude || !longitude) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        // Insert GVP
        const result = await client.query(
            `INSERT INTO gvp (gvp_code, ward_id, location_name, latitude, longitude, 
             address, landmark, gvp_type, assigned_worker_id, priority)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING *`,
            [gvp_code, ward_id, location_name, latitude, longitude, 
             address, landmark, gvp_type, assigned_worker_id, priority || 'medium']
        );

        const newGvp = result.rows[0];

        // Create initial cleaning cycle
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

// Update GVP (admin only)
app.put('/api/gvp/:id', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;
        const allowedFields = ['location_name', 'address', 'landmark', 'priority', 
                              'assigned_worker_id', 'status', 'notes'];
        
        const updates = [];
        const values = [];
        let index = 1;

        for (const [key, value] of Object.entries(req.body)) {
            if (allowedFields.includes(key) && value !== undefined) {
                updates.push(`${key} = $${index}`);
                values.push(value);
                index++;
            }
        }

        if (updates.length === 0) {
            return res.status(400).json({ error: 'No valid fields to update' });
        }

        values.push(id);
        const result = await pool.query(
            `UPDATE gvp SET ${updates.join(', ')}, updated_at = NOW()
             WHERE id = $${index} AND is_active = TRUE
             RETURNING *`,
            values
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'GVP not found' });
        }

        await logAudit(req.user.id, 'update_gvp', 'gvp', id, req.body, req.ip);

        res.json({ success: true, data: result.rows[0] });
    } catch (error) {
        console.error('Update GVP error:', error);
        res.status(500).json({ error: 'Failed to update GVP' });
    }
});

// =====================================================
// IMAGE UPLOAD ROUTES
// =====================================================

// Upload photo (field workers only)
app.post('/api/images/upload', authenticateToken, requireRole('field_worker'), 
    upload.single('photo'), async (req, res) => {
    
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const { gvp_id, cycle_id, image_type, gps_latitude, gps_longitude } = req.body;

        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        if (!gvp_id || !image_type || !['before', 'after'].includes(image_type)) {
            return res.status(400).json({ error: 'Invalid parameters' });
        }

        // Verify GVP is assigned to this worker
        const gvpCheck = await client.query(
            'SELECT id FROM gvp WHERE id = $1 AND assigned_worker_id = $2',
            [gvp_id, req.user.id]
        );

        if (gvpCheck.rows.length === 0) {
            await fs.unlink(req.file.path); // Delete uploaded file
            return res.status(403).json({ error: 'GVP not assigned to you' });
        }

        // Calculate file hash for duplicate detection
        const fileBuffer = await fs.readFile(req.file.path);
        const imageHash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

        // Check for duplicate
        const dupCheck = await client.query(
            'SELECT id FROM images WHERE image_hash = $1',
            [imageHash]
        );

        if (dupCheck.rows.length > 0) {
            await fs.unlink(req.file.path);
            return res.status(400).json({ error: 'Duplicate image detected' });
        }

        // Get or create current cycle
        let cycleIdToUse = cycle_id;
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
                // Create new cycle if none exists
                const newCycleResult = await client.query(
                    'SELECT create_next_cycle($1) as cycle_id',
                    [gvp_id]
                );
                cycleIdToUse = newCycleResult.rows[0].cycle_id;
            }
        }

        // Insert image record
        const imageResult = await client.query(
            `INSERT INTO images (gvp_id, cycle_id, image_type, file_path, file_name, 
             file_size_kb, image_hash, mime_type, uploaded_by, gps_latitude, gps_longitude, device_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             RETURNING *`,
            [gvp_id, cycleIdToUse, image_type, req.file.path, req.file.filename,
             Math.round(req.file.size / 1024), imageHash, req.file.mimetype,
             req.user.id, gps_latitude, gps_longitude, req.user.device_id]
        );

        const newImage = imageResult.rows[0];

        // Update cycle status
        if (image_type === 'before') {
            await client.query(
                `UPDATE cleaning_cycle SET before_photo_id = $1, status = 'in_progress'
                 WHERE id = $2`,
                [newImage.id, cycleIdToUse]
            );
        } else if (image_type === 'after') {
            // Check if before photo exists
            const cycleCheck = await client.query(
                'SELECT before_photo_id FROM cleaning_cycle WHERE id = $1',
                [cycleIdToUse]
            );

            if (!cycleCheck.rows[0].before_photo_id) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Before photo must be uploaded first' });
            }

            // Check time gap
            const timeGapResult = await client.query(
                `SELECT EXTRACT(EPOCH FROM (NOW() - i.uploaded_at))/60 as minutes
                 FROM images i
                 WHERE i.id = $1`,
                [cycleCheck.rows[0].before_photo_id]
            );

            const minGap = 5; // Get from settings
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

            // Update GVP status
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
        if (req.file) {
            await fs.unlink(req.file.path).catch(console.error);
        }
        console.error('Upload error:', error);
        res.status(500).json({ error: 'Failed to upload photo' });
    } finally {
        client.release();
    }
});

// Get images for a GVP
app.get('/api/images/gvp/:gvp_id', authenticateToken, async (req, res) => {
    try {
        const { gvp_id } = req.params;
        const { cycle_id, image_type } = req.query;

        let query = `
            SELECT i.*, cc.cycle_number, cc.status as cycle_status,
                   u.full_name as uploaded_by_name
            FROM images i
            LEFT JOIN cleaning_cycle cc ON i.cycle_id = cc.id
            LEFT JOIN users u ON i.uploaded_by = u.id
            WHERE i.gvp_id = $1
        `;
        
        const params = [gvp_id];
        let paramIndex = 2;

        // Role-based access check
        if (req.user.role === 'field_worker') {
            const gvpCheck = await pool.query(
                'SELECT id FROM gvp WHERE id = $1 AND assigned_worker_id = $2',
                [gvp_id, req.user.id]
            );
            if (gvpCheck.rows.length === 0) {
                return res.status(403).json({ error: 'Access denied' });
            }
        }

        if (cycle_id) {
            query += ` AND i.cycle_id = $${paramIndex}`;
            params.push(cycle_id);
            paramIndex++;
        }

        if (image_type) {
            query += ` AND i.image_type = $${paramIndex}`;
            params.push(image_type);
            paramIndex++;
        }

        query += ' ORDER BY i.uploaded_at DESC';

        const result = await pool.query(query, params);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch images error:', error);
        res.status(500).json({ error: 'Failed to fetch images' });
    }
});

// Serve image file (with access control)
app.get('/api/images/file/:image_id', authenticateToken, async (req, res) => {
    try {
        const { image_id } = req.params;

        const result = await pool.query(
            `SELECT i.file_path, i.mime_type, g.assigned_worker_id, g.ward_id
             FROM images i
             JOIN gvp g ON i.gvp_id = g.id
             WHERE i.id = $1`,
            [image_id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Image not found' });
        }

        const image = result.rows[0];

        // Access control
        if (req.user.role === 'field_worker' && image.assigned_worker_id !== req.user.id) {
            return res.status(403).json({ error: 'Access denied' });
        }

        if (req.user.role === 'officer' && req.user.ward_id && image.ward_id !== req.user.ward_id) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Check if file exists
        const fileExists = await fs.access(image.file_path)
            .then(() => true)
            .catch(() => false);

        if (!fileExists) {
            return res.status(404).json({ error: 'Image file not found on server' });
        }

        res.setHeader('Content-Type', image.mime_type);
        res.sendFile(path.resolve(image.file_path));

    } catch (error) {
        console.error('Serve image error:', error);
        res.status(500).json({ error: 'Failed to serve image' });
    }
});

// Continued in next file...
module.exports = app;
// =====================================================
// START SERVER
// =====================================================
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
});
