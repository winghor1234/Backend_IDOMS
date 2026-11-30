sudo -u postgres psql

-- 1. Create user
CREATE USER hankha WITH PASSWORD 'HankhA2026abc!';

-- ALTER USER hankha WITH PASSWORD 'HankhA2026abc!';

-- 2. Create database and set owner
CREATE DATABASE hankha_schema OWNER hankha;

-- Connect to the new database
\c hankha_schema

-- 3. Grant database and schema permissions
GRANT ALL PRIVILEGES ON DATABASE hankha_schema TO hankha;

GRANT USAGE, CREATE ON SCHEMA public TO hankha;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO hankha;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO hankha;
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO hankha;

-- 4. Automatically grant permissions for future tables
ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT ALL PRIVILEGES ON TABLES TO hankha;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT ALL PRIVILEGES ON SEQUENCES TO hankha;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT ALL PRIVILEGES ON FUNCTIONS TO hankha;