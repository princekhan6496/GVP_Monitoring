-- =====================================================
-- CONTRACTOR SYSTEM - DATABASE SCHEMA
-- Add contractor role and task management
-- =====================================================

-- Add contractor columns to citizen_complaints
ALTER TABLE citizen_complaints 
ADD COLUMN IF NOT EXISTS contractor_id UUID REFERENCES users(id),
ADD COLUMN IF NOT EXISTS contractor_status VARCHAR(20) DEFAULT 'assigned' 
    CHECK (contractor_status IN ('assigned', 'in_progress', 'completed', 'verified')),
ADD COLUMN IF NOT EXISTS contractor_assigned_at TIMESTAMP,
ADD COLUMN IF NOT EXISTS contractor_started_at TIMESTAMP,
ADD COLUMN IF NOT EXISTS contractor_completed_at TIMESTAMP,
ADD COLUMN IF NOT EXISTS completion_notes TEXT,
ADD COLUMN IF NOT EXISTS officer_verification_notes TEXT,
ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES users(id),
ADD COLUMN IF NOT EXISTS verified_at TIMESTAMP;

-- Create indexes for contractor queries
CREATE INDEX IF NOT EXISTS idx_complaints_contractor ON citizen_complaints(contractor_id);
CREATE INDEX IF NOT EXISTS idx_complaints_contractor_status ON citizen_complaints(contractor_status);
CREATE INDEX IF NOT EXISTS idx_complaints_contractor_completed ON citizen_complaints(contractor_completed_at);

-- Create table for contractor completion photos
CREATE TABLE IF NOT EXISTS contractor_completion_photos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    complaint_id UUID REFERENCES citizen_complaints(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    uploaded_by UUID REFERENCES users(id),
    uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_contractor_photos_complaint ON contractor_completion_photos(complaint_id);
CREATE INDEX idx_contractor_photos_uploaded ON contractor_completion_photos(uploaded_by);

-- Update users table to allow contractor role
-- Note: You may need to drop and recreate the constraint if it exists
DO $$
BEGIN
    -- Try to drop existing constraint if it exists
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    
    -- Add new constraint with contractor role
    ALTER TABLE users ADD CONSTRAINT users_role_check 
        CHECK (role IN ('field_worker', 'officer', 'admin', 'contractor'));
EXCEPTION
    WHEN OTHERS THEN
        NULL; -- Ignore if constraint doesn't exist
END $$;

-- Create view for contractor task statistics
CREATE OR REPLACE VIEW contractor_task_stats AS
SELECT 
    u.id as contractor_id,
    u.full_name as contractor_name,
    COUNT(DISTINCT cc.id) as total_tasks,
    COUNT(DISTINCT CASE WHEN cc.contractor_status = 'assigned' THEN cc.id END) as assigned_tasks,
    COUNT(DISTINCT CASE WHEN cc.contractor_status = 'in_progress' THEN cc.id END) as in_progress_tasks,
    COUNT(DISTINCT CASE WHEN cc.contractor_status = 'completed' THEN cc.id END) as completed_tasks,
    COUNT(DISTINCT CASE WHEN cc.contractor_status = 'verified' THEN cc.id END) as verified_tasks,
    AVG(
        EXTRACT(EPOCH FROM (cc.contractor_completed_at - cc.contractor_assigned_at)) / 3600
    )::numeric(10,2) as avg_completion_hours
FROM users u
LEFT JOIN citizen_complaints cc ON u.id = cc.contractor_id
WHERE u.role = 'contractor' AND u.is_active = TRUE
GROUP BY u.id, u.full_name;

-- Create sample contractor users (for testing)
DO $$
DECLARE
    contractor_password_hash TEXT;
BEGIN
    -- Generate password hash for 'Contractor@123'
    -- Note: In production, use proper bcrypt hashing
    contractor_password_hash := crypt('Contractor@123', gen_salt('bf'));
    
    -- Insert sample contractors
    INSERT INTO users (username, password_hash, full_name, role, phone, email, is_active)
    VALUES 
        ('contractor1', contractor_password_hash, 'ABC Cleaning Services', 'contractor', '9876543220', 'abc@contractor.com', TRUE),
        ('contractor2', contractor_password_hash, 'XYZ Waste Management', 'contractor', '9876543221', 'xyz@contractor.com', TRUE)
    ON CONFLICT (username) DO NOTHING;
END $$;

-- Update audit log to include contractor actions
-- (No schema changes needed - existing audit_log table handles all roles)

-- Create trigger to update complaint status when verified
CREATE OR REPLACE FUNCTION update_complaint_on_verification()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.contractor_status = 'verified' AND OLD.contractor_status = 'completed' THEN
        -- Update main status to closed
        NEW.status := 'closed';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_complaint_verification
    BEFORE UPDATE ON citizen_complaints
    FOR EACH ROW
    WHEN (NEW.contractor_status = 'verified')
    EXECUTE FUNCTION update_complaint_on_verification();

-- Summary view for officer dashboard
CREATE OR REPLACE VIEW officer_contractor_summary AS
SELECT 
    w.id as ward_id,
    w.ward_name,
    COUNT(DISTINCT cc.id) as total_contractor_tasks,
    COUNT(DISTINCT CASE WHEN cc.contractor_status = 'assigned' THEN cc.id END) as pending_tasks,
    COUNT(DISTINCT CASE WHEN cc.contractor_status = 'in_progress' THEN cc.id END) as in_progress_tasks,
    COUNT(DISTINCT CASE WHEN cc.contractor_status = 'completed' THEN cc.id END) as awaiting_verification,
    COUNT(DISTINCT CASE WHEN cc.contractor_status = 'verified' THEN cc.id END) as verified_tasks
FROM wards w
LEFT JOIN citizen_complaints cc ON w.id = cc.ward_id AND cc.contractor_id IS NOT NULL
WHERE w.is_active = TRUE
GROUP BY w.id, w.ward_name;

-- Grant permissions
GRANT SELECT, INSERT, UPDATE ON citizen_complaints TO gvp_admin;
GRANT SELECT, INSERT, DELETE ON contractor_completion_photos TO gvp_admin;
GRANT SELECT ON contractor_task_stats TO gvp_admin;
GRANT SELECT ON officer_contractor_summary TO gvp_admin;

-- Summary
SELECT 'Contractor system schema created successfully!' as message;
SELECT 'New tables: contractor_completion_photos' as info;
SELECT 'New columns in citizen_complaints: contractor_id, contractor_status, etc.' as info2;
SELECT 'New views: contractor_task_stats, officer_contractor_summary' as info3;
SELECT 'Sample contractors created: contractor1, contractor2' as info4;
SELECT 'Default password: Contractor@123' as info5;
