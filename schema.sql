-- =====================================================
-- GVP MONITORING SYSTEM - DATABASE SCHEMA
-- Government-only monitoring system for waste management
-- =====================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =====================================================
-- TABLE: users
-- Purpose: Store all system users with role-based access
-- =====================================================
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    role VARCHAR(20) NOT NULL CHECK (role IN ('field_worker', 'officer', 'admin')),
    ward_id INTEGER,
    zone_id INTEGER,
    phone VARCHAR(15),
    email VARCHAR(100),
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_login TIMESTAMP,
    device_id VARCHAR(100),
    CONSTRAINT valid_phone CHECK (phone ~ '^[0-9]{10,15}$')
);

-- Index for faster login queries
CREATE INDEX idx_users_username ON users(username);
CREATE INDEX idx_users_role ON users(role);
CREATE INDEX idx_users_ward ON users(ward_id);

-- =====================================================
-- TABLE: wards
-- Purpose: City administrative divisions
-- =====================================================
CREATE TABLE wards (
    id SERIAL PRIMARY KEY,
    ward_number INTEGER UNIQUE NOT NULL,
    ward_name VARCHAR(100) NOT NULL,
    zone_name VARCHAR(50),
    population INTEGER,
    area_sqkm DECIMAL(10, 2),
    officer_id UUID REFERENCES users(id),
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_wards_zone ON wards(zone_name);

-- =====================================================
-- TABLE: gvp (Garbage Vulnerable Points)
-- Purpose: All GVP locations in the city
-- =====================================================
CREATE TABLE gvp (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    gvp_code VARCHAR(50) UNIQUE NOT NULL, -- e.g., "W12-GVP-001"
    ward_id INTEGER NOT NULL REFERENCES wards(id),
    location_name VARCHAR(200) NOT NULL,
    latitude DECIMAL(10, 8) NOT NULL,
    longitude DECIMAL(11, 8) NOT NULL,
    address TEXT,
    landmark VARCHAR(200),
    gvp_type VARCHAR(50), -- e.g., "road corner", "market area", "residential"
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('clean', 'dirty', 'overdue', 'pending')),
    priority VARCHAR(10) DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
    assigned_worker_id UUID REFERENCES users(id),
    cleaning_frequency_days INTEGER DEFAULT 3,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    notes TEXT,
    CONSTRAINT valid_coords CHECK (
        latitude BETWEEN -90 AND 90 AND 
        longitude BETWEEN -180 AND 180
    )
);

CREATE INDEX idx_gvp_ward ON gvp(ward_id);
CREATE INDEX idx_gvp_status ON gvp(status);
CREATE INDEX idx_gvp_worker ON gvp(assigned_worker_id);
CREATE INDEX idx_gvp_location ON gvp(latitude, longitude);

-- =====================================================
-- TABLE: cleaning_cycle
-- Purpose: Track each cleaning cycle (3-day period)
-- =====================================================
CREATE TABLE cleaning_cycle (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    gvp_id UUID NOT NULL REFERENCES gvp(id) ON DELETE CASCADE,
    cycle_number INTEGER NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    expected_completion_date DATE NOT NULL,
    actual_completion_date TIMESTAMP,
    worker_id UUID REFERENCES users(id),
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'overdue', 'missed')),
    before_photo_id UUID,
    after_photo_id UUID,
    time_taken_minutes INTEGER,
    is_verified BOOLEAN DEFAULT FALSE,
    verified_by UUID REFERENCES users(id),
    verified_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT valid_dates CHECK (end_date >= start_date),
    CONSTRAINT unique_gvp_cycle UNIQUE (gvp_id, cycle_number)
);

CREATE INDEX idx_cycle_gvp ON cleaning_cycle(gvp_id);
CREATE INDEX idx_cycle_status ON cleaning_cycle(status);
CREATE INDEX idx_cycle_dates ON cleaning_cycle(start_date, end_date);
CREATE INDEX idx_cycle_worker ON cleaning_cycle(worker_id);

-- =====================================================
-- TABLE: images
-- Purpose: Store all before/after photos
-- =====================================================
CREATE TABLE images (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    gvp_id UUID NOT NULL REFERENCES gvp(id) ON DELETE CASCADE,
    cycle_id UUID REFERENCES cleaning_cycle(id) ON DELETE CASCADE,
    image_type VARCHAR(10) NOT NULL CHECK (image_type IN ('before', 'after')),
    file_path VARCHAR(500) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_size_kb INTEGER,
    image_hash VARCHAR(64) UNIQUE, -- SHA-256 hash for duplicate detection
    mime_type VARCHAR(50),
    width INTEGER,
    height INTEGER,
    uploaded_by UUID NOT NULL REFERENCES users(id),
    uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    device_id VARCHAR(100),
    gps_latitude DECIMAL(10, 8),
    gps_longitude DECIMAL(11, 8),
    is_analyzed BOOLEAN DEFAULT FALSE,
    analysis_score DECIMAL(5, 2), -- 0-100 garbage score
    metadata JSONB, -- Store EXIF data, device info, etc.
    CONSTRAINT valid_score CHECK (analysis_score BETWEEN 0 AND 100)
);

CREATE INDEX idx_images_gvp ON images(gvp_id);
CREATE INDEX idx_images_cycle ON images(cycle_id);
CREATE INDEX idx_images_type ON images(image_type);
CREATE INDEX idx_images_hash ON images(image_hash);
CREATE INDEX idx_images_analyzed ON images(is_analyzed);
CREATE INDEX idx_images_uploaded ON images(uploaded_at);

-- =====================================================
-- TABLE: analysis_result
-- Purpose: Store AI analysis results and trends
-- =====================================================
CREATE TABLE analysis_result (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    gvp_id UUID NOT NULL REFERENCES gvp(id) ON DELETE CASCADE,
    cycle_id UUID REFERENCES cleaning_cycle(id),
    analysis_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    -- Single cycle analysis
    before_score DECIMAL(5, 2), -- 0-100
    after_score DECIMAL(5, 2), -- 0-100
    cleaning_effectiveness DECIMAL(5, 2), -- Percentage improvement
    
    -- Cross-cycle analysis
    trend_status VARCHAR(20) CHECK (trend_status IN ('improving', 'stable', 'worsening', 'insufficient_data')),
    trend_confidence DECIMAL(5, 2), -- 0-100
    cycles_analyzed INTEGER,
    
    -- Detailed metrics
    garbage_density_before DECIMAL(5, 2),
    garbage_density_after DECIMAL(5, 2),
    color_variance_before DECIMAL(5, 2),
    color_variance_after DECIMAL(5, 2),
    edge_density_before DECIMAL(5, 2),
    edge_density_after DECIMAL(5, 2),
    
    -- Flags and alerts
    potential_duplicate BOOLEAN DEFAULT FALSE,
    suspicious_timing BOOLEAN DEFAULT FALSE,
    quality_issues BOOLEAN DEFAULT FALSE,
    
    analysis_version VARCHAR(10), -- Track AI model version
    processing_time_seconds DECIMAL(6, 2),
    error_message TEXT,
    raw_data JSONB, -- Store complete analysis output
    
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_analysis_gvp ON analysis_result(gvp_id);
CREATE INDEX idx_analysis_cycle ON analysis_result(cycle_id);
CREATE INDEX idx_analysis_trend ON analysis_result(trend_status);
CREATE INDEX idx_analysis_date ON analysis_result(analysis_date);

-- =====================================================
-- TABLE: audit_log
-- Purpose: Complete audit trail for all system actions
-- =====================================================
CREATE TABLE audit_log (
    id BIGSERIAL PRIMARY KEY,
    timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    user_id UUID REFERENCES users(id),
    username VARCHAR(50),
    role VARCHAR(20),
    action VARCHAR(100) NOT NULL, -- e.g., "upload_photo", "create_gvp", "login"
    entity_type VARCHAR(50), -- e.g., "gvp", "image", "user"
    entity_id UUID,
    ip_address INET,
    user_agent TEXT,
    request_data JSONB,
    response_status VARCHAR(20),
    error_message TEXT,
    session_id VARCHAR(100),
    device_id VARCHAR(100)
);

CREATE INDEX idx_audit_timestamp ON audit_log(timestamp DESC);
CREATE INDEX idx_audit_user ON audit_log(user_id);
CREATE INDEX idx_audit_action ON audit_log(action);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);

-- =====================================================
-- TABLE: system_settings
-- Purpose: Configurable system parameters
-- =====================================================
CREATE TABLE system_settings (
    id SERIAL PRIMARY KEY,
    setting_key VARCHAR(100) UNIQUE NOT NULL,
    setting_value TEXT NOT NULL,
    setting_type VARCHAR(20) CHECK (setting_type IN ('string', 'integer', 'boolean', 'json')),
    description TEXT,
    category VARCHAR(50),
    is_editable BOOLEAN DEFAULT TRUE,
    updated_by UUID REFERENCES users(id),
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Default system settings
INSERT INTO system_settings (setting_key, setting_value, setting_type, description, category) VALUES
('cleaning_cycle_days', '3', 'integer', 'Default cleaning frequency in days', 'cleaning'),
('min_photo_gap_minutes', '5', 'integer', 'Minimum time gap between before/after photos', 'validation'),
('overdue_alert_hours', '6', 'integer', 'Hours after deadline to mark as overdue', 'alerts'),
('max_image_size_mb', '5', 'integer', 'Maximum image file size in MB', 'upload'),
('allowed_image_types', '["jpg", "jpeg", "png"]', 'json', 'Allowed image file types', 'upload'),
('analysis_batch_size', '50', 'integer', 'Number of images to process per batch', 'analysis'),
('trend_analysis_cycles', '4', 'integer', 'Number of past cycles to analyze for trends', 'analysis'),
('session_timeout_minutes', '120', 'integer', 'Session timeout in minutes', 'security'),
('password_min_length', '8', 'integer', 'Minimum password length', 'security'),
('enable_offline_mode', 'true', 'boolean', 'Allow offline photo capture and sync', 'features');

-- =====================================================
-- TABLE: notifications
-- Purpose: System notifications and alerts
-- =====================================================
CREATE TABLE notifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    recipient_id UUID NOT NULL REFERENCES users(id),
    notification_type VARCHAR(50) NOT NULL, -- e.g., "overdue_alert", "assignment", "verification_needed"
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    related_entity_type VARCHAR(50),
    related_entity_id UUID,
    priority VARCHAR(10) DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
    is_read BOOLEAN DEFAULT FALSE,
    read_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP
);

CREATE INDEX idx_notif_recipient ON notifications(recipient_id);
CREATE INDEX idx_notif_read ON notifications(is_read);
CREATE INDEX idx_notif_created ON notifications(created_at DESC);

-- =====================================================
-- TABLE: offline_sync_queue
-- Purpose: Manage offline data synchronization
-- =====================================================
CREATE TABLE offline_sync_queue (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id),
    device_id VARCHAR(100) NOT NULL,
    sync_type VARCHAR(50) NOT NULL, -- e.g., "photo_upload", "status_update"
    data JSONB NOT NULL,
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
    attempts INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    processed_at TIMESTAMP,
    error_message TEXT
);

CREATE INDEX idx_sync_status ON offline_sync_queue(status);
CREATE INDEX idx_sync_user ON offline_sync_queue(user_id);

-- =====================================================
-- VIEWS FOR REPORTING
-- =====================================================

-- Dashboard view for officers
CREATE VIEW officer_dashboard AS
SELECT 
    w.ward_name,
    w.zone_name,
    COUNT(DISTINCT g.id) as total_gvps,
    COUNT(DISTINCT CASE WHEN g.status = 'clean' THEN g.id END) as clean_gvps,
    COUNT(DISTINCT CASE WHEN g.status = 'overdue' THEN g.id END) as overdue_gvps,
    COUNT(DISTINCT CASE WHEN cc.status = 'completed' AND cc.end_date >= CURRENT_DATE - INTERVAL '7 days' THEN cc.id END) as completed_last_week,
    AVG(ar.cleaning_effectiveness) as avg_cleaning_effectiveness,
    COUNT(DISTINCT CASE WHEN ar.trend_status = 'worsening' THEN ar.gvp_id END) as worsening_gvps
FROM wards w
LEFT JOIN gvp g ON w.id = g.ward_id AND g.is_active = TRUE
LEFT JOIN cleaning_cycle cc ON g.id = cc.gvp_id
LEFT JOIN analysis_result ar ON g.id = ar.gvp_id 
    AND ar.analysis_date >= CURRENT_DATE - INTERVAL '7 days'
GROUP BY w.id, w.ward_name, w.zone_name;

-- Worker performance view
CREATE VIEW worker_performance AS
SELECT 
    u.id as worker_id,
    u.full_name,
    u.ward_id,
    COUNT(DISTINCT cc.id) as total_cleanings,
    COUNT(DISTINCT CASE WHEN cc.status = 'completed' THEN cc.id END) as completed_cleanings,
    COUNT(DISTINCT CASE WHEN cc.status = 'overdue' THEN cc.id END) as overdue_cleanings,
    AVG(cc.time_taken_minutes) as avg_time_minutes,
    AVG(ar.cleaning_effectiveness) as avg_effectiveness,
    MAX(cc.actual_completion_date) as last_cleaning_date
FROM users u
LEFT JOIN cleaning_cycle cc ON u.id = cc.worker_id
LEFT JOIN analysis_result ar ON cc.id = ar.cycle_id
WHERE u.role = 'field_worker' AND u.is_active = TRUE
GROUP BY u.id, u.full_name, u.ward_id;

-- GVP status summary
CREATE VIEW gvp_status_summary AS
SELECT 
    g.id as gvp_id,
    g.gvp_code,
    g.location_name,
    g.ward_id,
    g.status,
    g.assigned_worker_id,
    u.full_name as worker_name,
    cc.cycle_number as current_cycle,
    cc.status as cycle_status,
    cc.expected_completion_date,
    cc.actual_completion_date,
    ar.trend_status,
    ar.cleaning_effectiveness as last_effectiveness,
    CASE 
        WHEN cc.expected_completion_date < CURRENT_DATE THEN TRUE 
        ELSE FALSE 
    END as is_overdue,
    EXTRACT(DAY FROM (CURRENT_DATE - cc.expected_completion_date)) as days_overdue
FROM gvp g
LEFT JOIN users u ON g.assigned_worker_id = u.id
LEFT JOIN LATERAL (
    SELECT * FROM cleaning_cycle 
    WHERE gvp_id = g.id 
    ORDER BY cycle_number DESC 
    LIMIT 1
) cc ON TRUE
LEFT JOIN LATERAL (
    SELECT * FROM analysis_result 
    WHERE gvp_id = g.id 
    ORDER BY analysis_date DESC 
    LIMIT 1
) ar ON TRUE
WHERE g.is_active = TRUE;

-- =====================================================
-- FUNCTIONS AND TRIGGERS
-- =====================================================

-- Function to update timestamp
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply to relevant tables
CREATE TRIGGER update_users_timestamp BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER update_gvp_timestamp BEFORE UPDATE ON gvp
    FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Function to check for overdue cycles
CREATE OR REPLACE FUNCTION check_overdue_cycles()
RETURNS void AS $$
BEGIN
    UPDATE cleaning_cycle
    SET status = 'overdue'
    WHERE status IN ('pending', 'in_progress')
    AND expected_completion_date < CURRENT_DATE
    AND status != 'overdue';
    
    -- Update GVP status
    UPDATE gvp g
    SET status = 'overdue'
    FROM cleaning_cycle cc
    WHERE g.id = cc.gvp_id
    AND cc.status = 'overdue'
    AND g.status != 'overdue';
END;
$$ LANGUAGE plpgsql;

-- Function to create next cleaning cycle
CREATE OR REPLACE FUNCTION create_next_cycle(p_gvp_id UUID)
RETURNS UUID AS $$
DECLARE
    v_cycle_id UUID;
    v_last_cycle_num INTEGER;
    v_start_date DATE;
    v_frequency INTEGER;
BEGIN
    -- Get last cycle number and frequency
    SELECT COALESCE(MAX(cycle_number), 0), g.cleaning_frequency_days
    INTO v_last_cycle_num, v_frequency
    FROM cleaning_cycle cc
    RIGHT JOIN gvp g ON g.id = cc.gvp_id
    WHERE g.id = p_gvp_id
    GROUP BY g.cleaning_frequency_days;
    
    -- Determine start date
    SELECT COALESCE(MAX(end_date) + 1, CURRENT_DATE)
    INTO v_start_date
    FROM cleaning_cycle
    WHERE gvp_id = p_gvp_id;
    
    -- Create new cycle
    INSERT INTO cleaning_cycle (
        gvp_id, 
        cycle_number, 
        start_date, 
        end_date, 
        expected_completion_date,
        status
    ) VALUES (
        p_gvp_id,
        v_last_cycle_num + 1,
        v_start_date,
        v_start_date + v_frequency - 1,
        v_start_date + v_frequency - 1,
        'pending'
    )
    RETURNING id INTO v_cycle_id;
    
    RETURN v_cycle_id;
END;
$$ LANGUAGE plpgsql;

-- =====================================================
-- INITIAL DATA SETUP
-- =====================================================

-- Create default admin user (password: Admin@123 - MUST BE CHANGED)
INSERT INTO users (username, password_hash, full_name, role, email)
VALUES (
    'admin',
    crypt('Admin@123', gen_salt('bf')),
    'System Administrator',
    'admin',
    'admin@gvp.gov.in'
);

-- Create sample wards (adjust based on your city)
INSERT INTO wards (ward_number, ward_name, zone_name) VALUES
(1, 'Ward 1 - Central', 'Zone A'),
(2, 'Ward 2 - North', 'Zone A'),
(3, 'Ward 3 - South', 'Zone B'),
(4, 'Ward 4 - East', 'Zone B'),
(5, 'Ward 5 - West', 'Zone C');

COMMENT ON DATABASE CURRENT_DATABASE IS 'GVP Monitoring System - Government Use Only';
