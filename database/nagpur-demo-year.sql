TRUNCATE TABLE citizen_complaints RESTART IDENTITY CASCADE;

INSERT INTO citizen_complaints (
    citizen_name,
    citizen_phone,
    citizen_email,
    location_name,
    ward_id,
    latitude,
    longitude,
    address,
    description,
    status,
    is_verified,
    created_at
)
SELECT
    'Nagpur Citizen ' || gs,
    '9' || FLOOR(100000000 + random()*899999999),
    'citizen' || gs || '@gvp.com',
    CASE
        WHEN random() < 0.2 THEN 'Sitabuldi Market'
        WHEN random() < 0.4 THEN 'Dharampeth Main Road'
        WHEN random() < 0.6 THEN 'Manish Nagar'
        WHEN random() < 0.8 THEN 'Mahal Area'
        ELSE 'Sadar Bazaar'
    END,
    1 + FLOOR(random()*5)::int,
    21.0700 + random() * (21.2100 - 21.0700),
    79.0300 + random() * (79.1700 - 79.0300),
    'Nagpur City',
    CASE
        WHEN random() < 0.3 THEN 'Garbage accumulated near public road'
        WHEN random() < 0.6 THEN 'Overflowing dustbin causing foul smell'
        ELSE 'Waste pile near residential area'
    END,
    CASE
        WHEN random() < 0.4 THEN 'pending'
        WHEN random() < 0.7 THEN 'approved'
        WHEN random() < 0.9 THEN 'rejected'
        ELSE 'verified'
    END,
    TRUE,
    DATE '2025-02-01' + FLOOR(random() * 365)::int
FROM generate_series(1,400) gs;

SELECT COUNT(*) AS total_complaints FROM citizen_complaints;

SELECT 
    MIN(created_at) AS earliest,
    MAX(created_at) AS latest
FROM citizen_complaints;

SELECT status, COUNT(*) 
FROM citizen_complaints
GROUP BY status;
