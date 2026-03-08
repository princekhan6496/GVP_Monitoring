-- =====================================================
-- GVP MONITORING SYSTEM
-- REPORTING & AUDIT SUPPORT SCHEMA
-- Compatible with existing database
-- =====================================================

-- =====================================================
-- 1️⃣ REPORT METADATA TABLE
-- =====================================================

CREATE TABLE IF NOT EXISTS report_metadata (
    id SERIAL PRIMARY KEY,
    generated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    report_type VARCHAR(50) NOT NULL,
    start_date DATE,
    end_date DATE,
    ward_id INTEGER REFERENCES wards(id) ON DELETE SET NULL,
    format VARCHAR(10) CHECK (format IN ('excel', 'pdf', 'json')),
    file_size_bytes INTEGER,
    record_count INTEGER,
    generated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_report_metadata_generated_by 
    ON report_metadata(generated_by);

CREATE INDEX IF NOT EXISTS idx_report_metadata_generated_at 
    ON report_metadata(generated_at);

CREATE INDEX IF NOT EXISTS idx_report_metadata_ward 
    ON report_metadata(ward_id);

COMMENT ON TABLE report_metadata IS 
'Stores metadata about generated reports in GVP Monitoring System';

-- =====================================================
-- 2️⃣ VERIFICATION QUERIES
-- =====================================================

-- Check if tables exist
SELECT 
    table_name,
    table_type
FROM information_schema.tables
WHERE table_schema = 'public'
AND table_name IN ('audit_log', 'report_metadata');

-- Show table structure
\d audit_log
\d report_metadata

-- Verify audit_log has required columns
SELECT column_name, data_type 
FROM information_schema.columns 
WHERE table_name = 'audit_log' 
AND column_name IN ('id', 'timestamp', 'user_id', 'username', 'role', 'action', 'entity_type', 'request_data')
ORDER BY ordinal_position;

-- =====================================================
-- 3️⃣ SAMPLE QUERY - Test Report Generation Log
-- =====================================================

-- This shows what a report generation log entry will look like
SELECT 
    'Sample Log Entry' as info,
    'INSERT INTO audit_log (user_id, action, entity_type, request_data)' as query,
    'VALUES (user_uuid, ''GENERATE_REPORT'', ''report'', ''{"format":"excel"}'')' as example;

-- Count existing report logs
SELECT COUNT(*) as report_generations
FROM audit_log 
WHERE action = 'GENERATE_REPORT';

-- =====================================================
-- DONE - Setup Complete
-- =====================================================

SELECT 'Database setup complete!' as status;
SELECT 'report_metadata table is ready' as info;
SELECT 'audit_log table exists and will be used for logging' as info2;