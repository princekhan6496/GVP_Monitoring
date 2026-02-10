-- =====================================================
-- CITIZEN COMPLAINT SYSTEM - SCHEMA ADDITIONS
-- Run this after the main schema.sql
-- =====================================================

-- Table for OTP verification
CREATE TABLE IF NOT EXISTS otp_verification (
    phone VARCHAR(10) PRIMARY KEY,
    otp VARCHAR(6) NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_otp_expiry ON otp_verification(expires_at);

-- Table for citizen complaints
CREATE TABLE IF NOT EXISTS citizen_complaints (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    
    -- Citizen information
    citizen_name VARCHAR(100) NOT NULL,
    citizen_phone VARCHAR(10) NOT NULL,
    citizen_email VARCHAR(100),
    
    -- Location information
    location_name VARCHAR(200) NOT NULL,
    ward_id INTEGER REFERENCES wards(id),
    latitude DECIMAL(10, 7) NOT NULL,
    longitude DECIMAL(10, 7) NOT NULL,
    address TEXT,
    
    -- Complaint details
    description TEXT NOT NULL,
    
    -- Status tracking
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'approved', 'rejected')),
    is_verified BOOLEAN DEFAULT FALSE,
    
    -- Officer actions
    officer_notes TEXT,
    approved_by UUID REFERENCES users(id),
    approved_at TIMESTAMP,
    
    -- Associated GVP (if approved)
    gvp_id UUID REFERENCES gvp(id),
    
    -- Timestamps
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for citizen complaints
CREATE INDEX idx_complaints_ward ON citizen_complaints(ward_id);
CREATE INDEX idx_complaints_status ON citizen_complaints(status);
CREATE INDEX idx_complaints_phone ON citizen_complaints(citizen_phone);
CREATE INDEX idx_complaints_created ON citizen_complaints(created_at DESC);
CREATE INDEX idx_complaints_verified ON citizen_complaints(is_verified);

-- Table for complaint photos
CREATE TABLE IF NOT EXISTS complaint_photos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    complaint_id UUID REFERENCES citizen_complaints(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_complaint_photos_complaint ON complaint_photos(complaint_id);

-- Add flag to GVP table to mark citizen-reported GVPs
ALTER TABLE gvp ADD COLUMN IF NOT EXISTS is_citizen_reported BOOLEAN DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_gvp_citizen_reported ON gvp(is_citizen_reported);

-- Update trigger for citizen_complaints
CREATE OR REPLACE FUNCTION update_complaint_timestamp()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_update_complaint_timestamp
    BEFORE UPDATE ON citizen_complaints
    FOR EACH ROW
    EXECUTE FUNCTION update_complaint_timestamp();

-- View for complaint statistics
CREATE OR REPLACE VIEW complaint_stats AS
SELECT 
    w.id as ward_id,
    w.ward_name,
    w.zone_name,
    COUNT(*) as total_complaints,
    COUNT(*) FILTER (WHERE c.status = 'pending') as pending_complaints,
    COUNT(*) FILTER (WHERE c.status = 'verified') as verified_complaints,
    COUNT(*) FILTER (WHERE c.status = 'approved') as approved_complaints,
    COUNT(*) FILTER (WHERE c.status = 'rejected') as rejected_complaints,
    COUNT(*) FILTER (WHERE c.created_at >= CURRENT_DATE - INTERVAL '7 days') as complaints_this_week,
    COUNT(*) FILTER (WHERE c.created_at >= CURRENT_DATE - INTERVAL '30 days') as complaints_this_month
FROM citizen_complaints c
RIGHT JOIN wards w ON c.ward_id = w.id
WHERE w.is_active = TRUE
GROUP BY w.id, w.ward_name, w.zone_name
ORDER BY w.ward_number;

-- Sample data for testing (optional - remove in production)
-- INSERT INTO citizen_complaints (
--     citizen_name, citizen_phone, citizen_email,
--     location_name, ward_id, latitude, longitude,
--     description, status, is_verified
-- ) VALUES 
-- ('Rahul Sharma', '9876543210', 'rahul@example.com',
--  'Near ABC School, MG Road', 1, 18.5204, 73.8567,
--  'Regular garbage dumping near school gate', 'verified', TRUE),
-- ('Priya Patel', '9876543211', 'priya@example.com',
--  'Market Square, Station Road', 1, 18.5214, 73.8577,
--  'Overflowing dustbin causing health hazard', 'approved', TRUE);

-- Grant permissions (adjust as needed)
GRANT SELECT, INSERT ON citizen_complaints TO gvp_admin;
GRANT SELECT, INSERT ON complaint_photos TO gvp_admin;
GRANT ALL ON otp_verification TO gvp_admin;

-- Add audit log entry for complaint actions
INSERT INTO audit_log (user_id, username, role, action, entity_type, entity_id, ip_address, request_data, response_status)
SELECT NULL, 'SYSTEM', 'system', 'schema_update', 'database', NULL, '127.0.0.1', 
       '{"update": "citizen_complaint_schema_v1"}', 'success'
WHERE NOT EXISTS (
    SELECT 1 FROM audit_log 
    WHERE action = 'schema_update' 
    AND request_data::text LIKE '%citizen_complaint_schema_v1%'
);

-- Summary
SELECT 'Citizen Complaint System schema created successfully!' as message;
SELECT 'Tables created:' as info, 'citizen_complaints, complaint_photos, otp_verification' as tables;
