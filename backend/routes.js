// =====================================================
// ADDITIONAL API ROUTES - Analytics, Admin, Dashboard
// =====================================================

const express = require('express');
const router = express.Router();

// Import from main server
// Assuming pool, authenticateToken, requireRole, logAudit are exported

// =====================================================
// DASHBOARD ROUTES
// =====================================================

// Officer Dashboard
router.get('/dashboard/officer', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const wardFilter = req.user.role === 'officer' && req.user.ward_id 
            ? `WHERE w.id = ${req.user.ward_id}` 
            : '';

        const result = await pool.query(`
            SELECT * FROM officer_dashboard ${wardFilter}
        `);

        // Get overdue GVPs
        const overdueResult = await pool.query(`
            SELECT g.id, g.gvp_code, g.location_name, w.ward_name,
                   cc.expected_completion_date,
                   EXTRACT(DAY FROM (CURRENT_DATE - cc.expected_completion_date)) as days_overdue
            FROM gvp g
            JOIN wards w ON g.ward_id = w.id
            JOIN cleaning_cycle cc ON g.id = cc.gvp_id
            WHERE g.status = 'overdue'
            ${req.user.role === 'officer' && req.user.ward_id ? `AND w.id = ${req.user.ward_id}` : ''}
            ORDER BY days_overdue DESC
            LIMIT 10
        `);

        // Get recent activities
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
                summary: result.rows,
                overdue_gvps: overdueResult.rows,
                recent_activities: activityResult.rows
            }
        });
    } catch (error) {
        console.error('Dashboard error:', error);
        res.status(500).json({ error: 'Failed to load dashboard' });
    }
});

// Worker Dashboard
router.get('/dashboard/worker', authenticateToken, requireRole('field_worker'), async (req, res) => {
    try {
        // Get assigned GVPs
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

        // Get worker stats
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

// Admin Dashboard
router.get('/dashboard/admin', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        // System-wide statistics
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

        // Ward-wise summary
        const wardSummary = await pool.query(`
            SELECT w.ward_name, w.zone_name,
                   COUNT(DISTINCT g.id) as total_gvps,
                   COUNT(DISTINCT CASE WHEN g.status = 'clean' THEN g.id END) as clean_count,
                   COUNT(DISTINCT CASE WHEN g.status = 'overdue' THEN g.id END) as overdue_count,
                   AVG(ar.cleaning_effectiveness) as avg_effectiveness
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

        // Trend analysis
        const trendResult = await pool.query(`
            SELECT trend_status, COUNT(*) as count
            FROM (
                SELECT DISTINCT ON (gvp_id) gvp_id, trend_status
                FROM analysis_result
                WHERE analysis_date >= CURRENT_DATE - INTERVAL '30 days'
                ORDER BY gvp_id, analysis_date DESC
            ) latest_trends
            GROUP BY trend_status
        `);

        // Worker performance
        const workerPerf = await pool.query(`
            SELECT * FROM worker_performance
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
        res.status(500).json({ error: 'Failed to load admin dashboard' });
    }
});

// =====================================================
// ANALYTICS ROUTES
// =====================================================

// Get analysis results for a GVP
router.get('/analytics/gvp/:gvp_id', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const { gvp_id } = req.params;
        const { limit = 10 } = req.query;

        const result = await pool.query(`
            SELECT ar.*, cc.cycle_number, cc.actual_completion_date
            FROM analysis_result ar
            LEFT JOIN cleaning_cycle cc ON ar.cycle_id = cc.id
            WHERE ar.gvp_id = $1
            ORDER BY ar.analysis_date DESC
            LIMIT $2
        `, [gvp_id, limit]);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Analytics fetch error:', error);
        res.status(500).json({ error: 'Failed to fetch analytics' });
    }
});

// Get trend report
router.get('/analytics/trends', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const { ward_id, zone, days = 30 } = req.query;

        let query = `
            SELECT g.gvp_code, g.location_name, w.ward_name, w.zone_name,
                   ar.trend_status, ar.trend_confidence, ar.cleaning_effectiveness,
                   ar.analysis_date, ar.cycles_analyzed
            FROM analysis_result ar
            JOIN gvp g ON ar.gvp_id = g.id
            JOIN wards w ON g.ward_id = w.id
            WHERE ar.analysis_date >= CURRENT_DATE - INTERVAL '${days} days'
        `;

        const params = [];
        let paramIndex = 1;

        if (ward_id) {
            query += ` AND g.ward_id = $${paramIndex}`;
            params.push(ward_id);
            paramIndex++;
        }

        if (zone) {
            query += ` AND w.zone_name = $${paramIndex}`;
            params.push(zone);
            paramIndex++;
        }

        query += ' ORDER BY ar.analysis_date DESC';

        const result = await pool.query(query, params);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Trends fetch error:', error);
        res.status(500).json({ error: 'Failed to fetch trends' });
    }
});

// Get cleaning effectiveness report
router.get('/analytics/effectiveness', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const { start_date, end_date, ward_id } = req.query;

        let query = `
            SELECT g.gvp_code, g.location_name, w.ward_name,
                   AVG(ar.cleaning_effectiveness) as avg_effectiveness,
                   AVG(ar.before_score) as avg_before_score,
                   AVG(ar.after_score) as avg_after_score,
                   COUNT(ar.id) as total_analyses
            FROM analysis_result ar
            JOIN gvp g ON ar.gvp_id = g.id
            JOIN wards w ON g.ward_id = w.id
            WHERE 1=1
        `;

        const params = [];
        let paramIndex = 1;

        if (start_date) {
            query += ` AND ar.analysis_date >= $${paramIndex}`;
            params.push(start_date);
            paramIndex++;
        }

        if (end_date) {
            query += ` AND ar.analysis_date <= $${paramIndex}`;
            params.push(end_date);
            paramIndex++;
        }

        if (ward_id) {
            query += ` AND g.ward_id = $${paramIndex}`;
            params.push(ward_id);
            paramIndex++;
        }

        query += ' GROUP BY g.id, g.gvp_code, g.location_name, w.ward_name';
        query += ' ORDER BY avg_effectiveness DESC NULLS LAST';

        const result = await pool.query(query, params);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Effectiveness report error:', error);
        res.status(500).json({ error: 'Failed to generate effectiveness report' });
    }
});

// =====================================================
// USER MANAGEMENT ROUTES (Admin only)
// =====================================================

// Get all users
router.get('/users', authenticateToken, requireRole('admin'), async (req, res) => {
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

// Create new user
router.post('/users', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { username, password, full_name, role, ward_id, phone, email } = req.body;

        if (!username || !password || !full_name || !role) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        const validRoles = ['field_worker', 'officer', 'admin'];
        if (!validRoles.includes(role)) {
            return res.status(400).json({ error: 'Invalid role' });
        }

        // Hash password
        const password_hash = await bcrypt.hash(password, 10);

        const result = await pool.query(
            `INSERT INTO users (username, password_hash, full_name, role, ward_id, phone, email)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, username, full_name, role, ward_id, phone, email, is_active`,
            [username.toLowerCase(), password_hash, full_name, role, ward_id, phone, email]
        );

        await logAudit(req.user.id, 'create_user', 'user', result.rows[0].id, 
                      { username, role }, req.ip);

        res.status(201).json({ success: true, data: result.rows[0] });
    } catch (error) {
        if (error.code === '23505') { // Unique violation
            return res.status(400).json({ error: 'Username already exists' });
        }
        console.error('Create user error:', error);
        res.status(500).json({ error: 'Failed to create user' });
    }
});

// Update user
router.put('/users/:id', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params;
        const allowedFields = ['full_name', 'ward_id', 'phone', 'email', 'is_active'];
        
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
            `UPDATE users SET ${updates.join(', ')}, updated_at = NOW()
             WHERE id = $${index}
             RETURNING id, username, full_name, role, ward_id, phone, email, is_active`,
            values
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }

        await logAudit(req.user.id, 'update_user', 'user', id, req.body, req.ip);

        res.json({ success: true, data: result.rows[0] });
    } catch (error) {
        console.error('Update user error:', error);
        res.status(500).json({ error: 'Failed to update user' });
    }
});

// Reset user password
router.post('/users/:id/reset-password', authenticateToken, requireRole('admin'), async (req, res) => {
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

// =====================================================
// WARD MANAGEMENT ROUTES
// =====================================================

// Get all wards
router.get('/wards', authenticateToken, async (req, res) => {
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
// REPORTS ROUTES
// =====================================================

// Generate compliance report
router.get('/reports/compliance', authenticateToken, requireRole('officer', 'admin'), async (req, res) => {
    try {
        const { start_date, end_date, ward_id } = req.query;

        let query = `
            SELECT w.ward_name, w.zone_name,
                   COUNT(DISTINCT g.id) as total_gvps,
                   COUNT(DISTINCT cc.id) as total_cycles,
                   COUNT(DISTINCT CASE WHEN cc.status = 'completed' THEN cc.id END) as completed_cycles,
                   COUNT(DISTINCT CASE WHEN cc.status = 'overdue' THEN cc.id END) as overdue_cycles,
                   COUNT(DISTINCT CASE WHEN cc.status = 'missed' THEN cc.id END) as missed_cycles,
                   ROUND(100.0 * COUNT(DISTINCT CASE WHEN cc.status = 'completed' THEN cc.id END) / 
                         NULLIF(COUNT(DISTINCT cc.id), 0), 2) as compliance_percentage
            FROM wards w
            LEFT JOIN gvp g ON w.id = g.ward_id AND g.is_active = TRUE
            LEFT JOIN cleaning_cycle cc ON g.id = cc.gvp_id
            WHERE w.is_active = TRUE
        `;

        const params = [];
        let paramIndex = 1;

        if (start_date) {
            query += ` AND cc.start_date >= $${paramIndex}`;
            params.push(start_date);
            paramIndex++;
        }

        if (end_date) {
            query += ` AND cc.end_date <= $${paramIndex}`;
            params.push(end_date);
            paramIndex++;
        }

        if (ward_id) {
            query += ` AND w.id = $${paramIndex}`;
            params.push(ward_id);
            paramIndex++;
        }

        query += ' GROUP BY w.id, w.ward_name, w.zone_name';
        query += ' ORDER BY compliance_percentage DESC';

        const result = await pool.query(query, params);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Compliance report error:', error);
        res.status(500).json({ error: 'Failed to generate compliance report' });
    }
});

// =====================================================
// SYSTEM SETTINGS ROUTES
// =====================================================

// Get system settings
router.get('/settings', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT setting_key, setting_value, setting_type, description, category, is_editable
            FROM system_settings
            ORDER BY category, setting_key
        `);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Fetch settings error:', error);
        res.status(500).json({ error: 'Failed to fetch settings' });
    }
});

// Update system setting
router.put('/settings/:key', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const { key } = req.params;
        const { value } = req.body;

        const result = await pool.query(
            `UPDATE system_settings 
             SET setting_value = $1, updated_by = $2, updated_at = NOW()
             WHERE setting_key = $3 AND is_editable = TRUE
             RETURNING *`,
            [value, req.user.id, key]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Setting not found or not editable' });
        }

        await logAudit(req.user.id, 'update_setting', 'setting', key, { value }, req.ip);

        res.json({ success: true, data: result.rows[0] });
    } catch (error) {
        console.error('Update setting error:', error);
        res.status(500).json({ error: 'Failed to update setting' });
    }
});

// =====================================================
// AUDIT LOG ROUTES
// =====================================================

// Get audit logs
router.get('/audit', authenticateToken, requireRole('admin'), async (req, res) => {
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

// Get compliance summary
router.get('/analytics/compliance', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT 
                COUNT(*) as total_cycles,
                COUNT(CASE WHEN compliance_percentage >= 90 THEN 1 END) as excellent,
                COUNT(CASE WHEN compliance_percentage BETWEEN 70 AND 89 THEN 1 END) as good,
                COUNT(CASE WHEN compliance_percentage BETWEEN 50 AND 69 THEN 1 END) as fair,
                COUNT(CASE WHEN compliance_percentage < 50 THEN 1 END) as poor
            FROM (
                SELECT 
                    ROUND(100.0 * COUNT(CASE WHEN cc.status = 'completed' THEN 1 END) /
                          NULLIF(COUNT(cc.id),0),2) as compliance_percentage
                FROM cleaning_cycle cc
                GROUP BY cc.gvp_id
            ) sub
        `);

        res.json({ success: true, data: result.rows[0] });
    } catch (error) {
        console.error('Compliance analytics error:', error);
        res.status(500).json({ error: 'Failed to load compliance analytics' });
    }
});

// Get worker analytics
router.get('/analytics/workers', authenticateToken, requireRole('admin'), async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT 
                u.full_name,
                COUNT(cc.id) as total_cycles,
                ROUND(AVG(ar.cleaning_effectiveness),2) as avg_effectiveness
            FROM users u
            LEFT JOIN cleaning_cycle cc ON u.id = cc.worker_id
            LEFT JOIN analysis_result ar ON cc.id = ar.cycle_id
            WHERE u.role = 'field_worker'
            GROUP BY u.id, u.full_name
            ORDER BY avg_effectiveness DESC NULLS LAST
            LIMIT 10
        `);

        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Worker analytics error:', error);
        res.status(500).json({ error: 'Failed to load worker analytics' });
    }
});

// Advanced analytics for charts
router.get('/analytics/advanced', authenticateToken, requireRole('admin'), async (req, res) => {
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

        // Trend timeline (last 4 weeks)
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


module.exports = router;
