#!/bin/bash

# =====================================================
# GVP MONITORING SYSTEM - QUICK START SCRIPT
# Automated setup and verification
# =====================================================

set -e

echo "=========================================="
echo "🗑️  GVP Monitoring System"
echo "   Quick Start Setup"
echo "=========================================="
echo ""

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Get script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"

echo "📁 Project directory: $SCRIPT_DIR"
echo ""

# Function to check if command exists
command_exists() {
    command -v "$1" >/dev/null 2>&1
}

# Function to print status
print_status() {
    if [ $? -eq 0 ]; then
        echo -e "${GREEN}✓${NC} $1"
    else
        echo -e "${RED}✗${NC} $1"
        exit 1
    fi
}

# Check prerequisites
echo "🔍 Checking prerequisites..."
echo ""

# Check PostgreSQL
if command_exists psql; then
    echo -e "${GREEN}✓${NC} PostgreSQL installed"
    psql --version
else
    echo -e "${RED}✗${NC} PostgreSQL not found"
    echo "   Install: sudo apt install postgresql postgresql-contrib"
    exit 1
fi

# Check Node.js
if command_exists node; then
    echo -e "${GREEN}✓${NC} Node.js installed"
    node --version
else
    echo -e "${RED}✗${NC} Node.js not found"
    echo "   Install: https://nodejs.org/"
    exit 1
fi

# Check npm
if command_exists npm; then
    echo -e "${GREEN}✓${NC} npm installed"
    npm --version
else
    echo -e "${RED}✗${NC} npm not found"
    exit 1
fi

# Check Python
if command_exists python3; then
    echo -e "${GREEN}✓${NC} Python installed"
    python3 --version
else
    echo -e "${RED}✗${NC} Python not found"
    exit 1
fi

# Check pip
if command_exists pip3; then
    echo -e "${GREEN}✓${NC} pip installed"
    pip3 --version
else
    echo -e "${RED}✗${NC} pip not found"
    exit 1
fi

echo ""
echo "=========================================="
echo "📦 Installing Dependencies"
echo "=========================================="
echo ""

# Install Node.js dependencies
echo "Installing Node.js packages..."
cd "$SCRIPT_DIR/backend"
npm install
print_status "Node.js dependencies installed"

# Install Python dependencies
echo ""
echo "Installing Python packages..."
cd "$SCRIPT_DIR/scripts"
pip3 install -r requirements.txt --break-system-packages || pip3 install -r requirements.txt
print_status "Python dependencies installed"

echo ""
echo "=========================================="
echo "🗄️  Database Setup"
echo "=========================================="
echo ""

# Prompt for database credentials
read -p "Enter PostgreSQL username [postgres]: " DB_USER
DB_USER=${DB_USER:-postgres}

read -sp "Enter PostgreSQL password: " DB_PASSWORD
echo ""

read -p "Enter database name [gvp_monitoring]: " DB_NAME
DB_NAME=${DB_NAME:-gvp_monitoring}

# Test database connection
echo ""
echo "Testing database connection..."
PGPASSWORD=$DB_PASSWORD psql -U $DB_USER -h localhost -c "SELECT version();" > /dev/null 2>&1
print_status "Database connection successful"

# Create database
echo ""
echo "Creating database..."
PGPASSWORD=$DB_PASSWORD psql -U $DB_USER -h localhost -c "CREATE DATABASE $DB_NAME;" 2>/dev/null || echo "Database already exists"

# Run schema
echo "Running database schema..."
cd "$SCRIPT_DIR"
PGPASSWORD=$DB_PASSWORD psql -U $DB_USER -h localhost -d $DB_NAME -f database/schema.sql > /dev/null
print_status "Database schema applied"

echo ""
echo "=========================================="
echo "⚙️  Configuration"
echo "=========================================="
echo ""

# Create .env file
cd "$SCRIPT_DIR/backend"
if [ ! -f .env ]; then
    cp ../.env.example .env
    
    # Update .env with user input
    sed -i "s/DB_USER=.*/DB_USER=$DB_USER/" .env
    sed -i "s/DB_PASSWORD=.*/DB_PASSWORD=$DB_PASSWORD/" .env
    sed -i "s/DB_NAME=.*/DB_NAME=$DB_NAME/" .env
    
    # Generate random JWT secret
    JWT_SECRET=$(node -e "console.log(require('crypto').randomBytes(64).toString('hex'))")
    sed -i "s/JWT_SECRET=.*/JWT_SECRET=$JWT_SECRET/" .env
    
    print_status ".env file created"
else
    echo -e "${YELLOW}!${NC} .env file already exists, skipping"
fi

# Create upload directories
echo ""
echo "Creating upload directories..."
mkdir -p "$SCRIPT_DIR/backend/uploads/before"
mkdir -p "$SCRIPT_DIR/backend/uploads/after"
mkdir -p "$SCRIPT_DIR/backend/uploads/temp"
mkdir -p "$SCRIPT_DIR/backups"
mkdir -p "$SCRIPT_DIR/logs"
print_status "Upload directories created"

echo ""
echo "=========================================="
echo "🧪 Testing Setup"
echo "=========================================="
echo ""

# Test Python OpenCV
echo "Testing Python OpenCV..."
python3 -c "import cv2; print('OpenCV version:', cv2.__version__)" > /dev/null
print_status "OpenCV working"

# Test database connection from Python
echo "Testing Python database connection..."
cd "$SCRIPT_DIR/scripts"
python3 -c "
import psycopg2
import os
os.environ['DB_HOST'] = 'localhost'
os.environ['DB_PORT'] = '5432'
os.environ['DB_NAME'] = '$DB_NAME'
os.environ['DB_USER'] = '$DB_USER'
os.environ['DB_PASSWORD'] = '$DB_PASSWORD'
from image_analysis import get_db_connection
conn = get_db_connection()
conn.close()
print('Database connection successful')
" > /dev/null
print_status "Python database connection working"

echo ""
echo "=========================================="
echo "✅ Setup Complete!"
echo "=========================================="
echo ""

echo "📝 Next Steps:"
echo ""
echo "1. Start the backend server:"
echo "   cd $SCRIPT_DIR/backend"
echo "   npm start"
echo ""
echo "2. Open the frontend in a browser:"
echo "   cd $SCRIPT_DIR/frontend"
echo "   # Serve using any web server, e.g.:"
echo "   npx http-server -p 3001"
echo "   # Then open: http://localhost:3001/login.html"
echo ""
echo "3. Default login credentials:"
echo "   Username: admin"
echo "   Password: Admin@123"
echo "   ⚠️  CHANGE THIS IMMEDIATELY AFTER FIRST LOGIN!"
echo ""
echo "4. Setup automated analysis (optional):"
echo "   cd $SCRIPT_DIR/scripts"
echo "   ./setup_cron.sh"
echo ""
echo "📚 Documentation:"
echo "   - Deployment Guide: $SCRIPT_DIR/docs/DEPLOYMENT.md"
echo "   - API Documentation: $SCRIPT_DIR/docs/API.md"
echo "   - README: $SCRIPT_DIR/README.md"
echo ""
echo "🎉 Happy Monitoring!"
echo ""
