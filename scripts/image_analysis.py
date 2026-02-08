#!/usr/bin/env python3
"""
=====================================================
GVP MONITORING SYSTEM - IMAGE ANALYSIS SCRIPT
Scheduled batch processing for garbage detection
No real-time AI - runs as cron job
=====================================================
"""
from dotenv import load_dotenv
import os
load_dotenv(os.path.join(os.path.dirname(__file__), '../backend/.env'))
import sys
import cv2
import numpy as np
import psycopg2
import psycopg2.extras
from datetime import datetime, timedelta
import json
import logging
from typing import Dict, List, Tuple, Optional
import argparse

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
BACKEND_DIR = os.path.join(PROJECT_ROOT, 'backend')

# =====================================================
# CONFIGURATION
# =====================================================

DB_CONFIG = {
    'host': os.getenv('DB_HOST', 'localhost'),
    'port': os.getenv('DB_PORT', '5432'),
    'database': os.getenv('DB_NAME', 'gvp_monitoring'),
    'user': os.getenv('DB_USER', 'postgres'),
    'password': os.getenv('DB_PASSWORD', 'your_password')
}

ANALYSIS_VERSION = '1.0'
BATCH_SIZE = 50  # Process 50 images per run
MIN_IMAGE_SIZE = (100, 100)
MAX_IMAGE_SIZE = (2000, 2000)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s',
    handlers=[
        logging.FileHandler('image_analysis.log'),
        logging.StreamHandler(sys.stdout)
    ]
)
logger = logging.getLogger(__name__)

# =====================================================
# DATABASE CONNECTION
# =====================================================

def get_db_connection():
    """Create database connection"""
    try:
        conn = psycopg2.connect(**DB_CONFIG)
        return conn
    except Exception as e:
        logger.error(f"Database connection failed: {e}")
        sys.exit(1)

# =====================================================
# IMAGE PROCESSING FUNCTIONS
# =====================================================

def load_and_validate_image(file_path: str) -> Optional[np.ndarray]:
    """Load image and validate it"""
    try:
        # Resolve relative paths from backend directory
        resolved_path = file_path
        if not os.path.isabs(file_path):
            resolved_path = os.path.join(BACKEND_DIR, file_path)

        if not os.path.exists(resolved_path):
            logger.warning(f"Image file not found: {resolved_path}")
            return None

        # Read image
        img = cv2.imread(resolved_path)

        if img is None:
            logger.warning(f"Failed to read image: {resolved_path}")
            return None

        # Validate dimensions
        h, w = img.shape[:2]
        if h < MIN_IMAGE_SIZE[0] or w < MIN_IMAGE_SIZE[1]:
            logger.warning(f"Image too small: {resolved_path} ({w}x{h})")
            return None

        # Resize if too large
        if h > MAX_IMAGE_SIZE[0] or w > MAX_IMAGE_SIZE[1]:
            scale = min(MAX_IMAGE_SIZE[0] / h, MAX_IMAGE_SIZE[1] / w)
            new_w = int(w * scale)
            new_h = int(h * scale)
            img = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)
            logger.info(f"Resized image: {resolved_path} to {new_w}x{new_h}")

        return img

    except Exception as e:
        logger.error(f"Error loading image {file_path}: {e}")
        return None


def calculate_garbage_score(img: np.ndarray) -> Dict[str, float]:
    """
    Calculate garbage score based on multiple features
    Returns score from 0-100 (higher = more garbage)
    """
    try:
        # Convert to different color spaces
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
        
        # ===============================================
        # 1. EDGE DENSITY (garbage areas have more edges)
        # ===============================================
        edges = cv2.Canny(gray, 50, 150)
        edge_density = (np.sum(edges > 0) / edges.size) * 100
        
        # More sophisticated edge detection
        sobel_x = cv2.Sobel(gray, cv2.CV_64F, 1, 0, ksize=3)
        sobel_y = cv2.Sobel(gray, cv2.CV_64F, 0, 1, ksize=3)
        edge_magnitude = np.sqrt(sobel_x**2 + sobel_y**2)
        edge_density_advanced = (np.mean(edge_magnitude) / 255) * 100
        
        # ===============================================
        # 2. COLOR VARIANCE (garbage has varied colors)
        # ===============================================
        # Calculate color histogram variance
        color_variance = 0
        for i in range(3):  # BGR channels
            hist = cv2.calcHist([img], [i], None, [256], [0, 256])
            hist = hist.flatten() / hist.sum()  # Normalize
            color_variance += np.std(hist) * 100
        
        color_variance /= 3  # Average across channels
        
        # ===============================================
        # 3. TEXTURE ANALYSIS (garbage has rough texture)
        # ===============================================
        # Calculate local binary patterns-like feature
        gray_normalized = gray.astype(float) / 255.0
        texture_score = np.std(gray_normalized) * 100
        
        # Calculate entropy (disorder in image)
        hist_gray = cv2.calcHist([gray], [0], None, [256], [0, 256])
        hist_gray = hist_gray.flatten() / hist_gray.sum()
        hist_gray = hist_gray[hist_gray > 0]  # Remove zeros
        entropy = -np.sum(hist_gray * np.log2(hist_gray))
        entropy_score = (entropy / 8) * 100  # Normalize to 0-100
        
        # ===============================================
        # 4. BRIGHTNESS AND CONTRAST
        # ===============================================
        brightness = np.mean(gray)
        contrast = np.std(gray)
        brightness_score = abs(brightness - 127) / 127 * 100  # Distance from mid-gray
        contrast_score = (contrast / 128) * 100
        
        # ===============================================
        # 5. COLOR DISTRIBUTION (garbage has specific colors)
        # ===============================================
        # Look for common garbage colors (dark, brown, gray)
        # HSV color analysis
        lower_dark = np.array([0, 0, 0])
        upper_dark = np.array([180, 255, 80])
        dark_mask = cv2.inRange(hsv, lower_dark, upper_dark)
        dark_percentage = (np.sum(dark_mask > 0) / dark_mask.size) * 100
        
        # ===============================================
        # 6. SPATIAL FREQUENCY (clutter has high frequency)
        # ===============================================
        # FFT analysis
        dft = cv2.dft(np.float32(gray), flags=cv2.DFT_COMPLEX_OUTPUT)
        dft_shift = np.fft.fftshift(dft)
        magnitude_spectrum = 20 * np.log(cv2.magnitude(dft_shift[:,:,0], dft_shift[:,:,1]) + 1)
        spatial_freq_score = (np.mean(magnitude_spectrum) / 100) * 100
        
        # ===============================================
        # WEIGHTED COMBINATION
        # ===============================================
        # Weights tuned for garbage detection
        weights = {
            'edge_density': 0.20,
            'edge_density_advanced': 0.15,
            'color_variance': 0.15,
            'texture_score': 0.15,
            'entropy_score': 0.15,
            'contrast_score': 0.10,
            'dark_percentage': 0.10
        }
        
        garbage_score = (
            edge_density * weights['edge_density'] +
            edge_density_advanced * weights['edge_density_advanced'] +
            color_variance * weights['color_variance'] +
            texture_score * weights['texture_score'] +
            entropy_score * weights['entropy_score'] +
            contrast_score * weights['contrast_score'] +
            dark_percentage * weights['dark_percentage']
        )
        
        # Normalize to 0-100 range
        garbage_score = min(max(garbage_score, 0), 100)
        
        return {
            'garbage_score': round(garbage_score, 2),
            'edge_density': round(edge_density, 2),
            'color_variance': round(color_variance, 2),
            'texture_score': round(texture_score, 2),
            'entropy_score': round(entropy_score, 2),
            'brightness': round(brightness, 2),
            'contrast': round(contrast, 2),
            'dark_percentage': round(dark_percentage, 2)
        }
    
    except Exception as e:
        logger.error(f"Error calculating garbage score: {e}")
        return None

def analyze_cleaning_effectiveness(before_score: float, after_score: float) -> Dict[str, float]:
    """Calculate cleaning effectiveness metrics"""
    try:
        # Simple effectiveness calculation
        effectiveness = ((before_score - after_score) / max(before_score, 1)) * 100
        effectiveness = min(max(effectiveness, -100), 100)  # Clamp to -100 to 100
        
        # Categorize
        if effectiveness >= 50:
            category = 'excellent'
        elif effectiveness >= 30:
            category = 'good'
        elif effectiveness >= 10:
            category = 'fair'
        elif effectiveness >= 0:
            category = 'poor'
        else:
            category = 'worsened'
        
        return {
            'cleaning_effectiveness': round(effectiveness, 2),
            'category': category,
            'before_score': before_score,
            'after_score': after_score,
            'score_reduction': round(before_score - after_score, 2)
        }
    
    except Exception as e:
        logger.error(f"Error calculating effectiveness: {e}")
        return None

def analyze_trend(scores: List[float], window: int = 4) -> Dict[str, any]:
    """
    Analyze trend over multiple cycles
    scores: list of garbage scores (after-cleaning) from recent cycles
    """
    try:
        if len(scores) < 2:
            return {
                'trend_status': 'insufficient_data',
                'trend_confidence': 0,
                'slope': 0,
                'cycles_analyzed': len(scores)
            }
        
        # Use only the most recent 'window' cycles
        recent_scores = scores[-window:] if len(scores) > window else scores
        
        # Calculate trend using linear regression
        x = np.arange(len(recent_scores))
        y = np.array(recent_scores)
        
        # Simple linear regression
        if len(x) > 1:
            coeffs = np.polyfit(x, y, 1)
            slope = coeffs[0]
            
            # Calculate R-squared for confidence
            y_pred = np.polyval(coeffs, x)
            ss_res = np.sum((y - y_pred) ** 2)
            ss_tot = np.sum((y - np.mean(y)) ** 2)
            r_squared = 1 - (ss_res / (ss_tot + 1e-10))
            confidence = abs(r_squared) * 100
        else:
            slope = 0
            confidence = 0
        
        # Determine trend status
        # Positive slope = worsening (score increasing)
        # Negative slope = improving (score decreasing)
        threshold = 2  # Minimum slope to consider significant
        
        if abs(slope) < threshold:
            trend_status = 'stable'
        elif slope > 0:
            trend_status = 'worsening'
        else:
            trend_status = 'improving'
        
        return {
            'trend_status': trend_status,
            'trend_confidence': round(confidence, 2),
            'slope': round(slope, 2),
            'cycles_analyzed': len(recent_scores),
            'mean_score': round(np.mean(recent_scores), 2),
            'std_deviation': round(np.std(recent_scores), 2)
        }
    
    except Exception as e:
        logger.error(f"Error analyzing trend: {e}")
        return {
            'trend_status': 'insufficient_data',
            'trend_confidence': 0,
            'slope': 0,
            'cycles_analyzed': 0
        }

# =====================================================
# MAIN ANALYSIS FUNCTIONS
# =====================================================
def to_python_types(obj):
    """Convert numpy types to native Python types"""
    if isinstance(obj, dict):
        return {k: to_python_types(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [to_python_types(v) for v in obj]
    elif isinstance(obj, np.generic):
        return obj.item()
    else:
        return obj


def process_single_image(image_id: str, file_path: str) -> Optional[Dict]:
    """Process a single image and return analysis results"""
    start_time = datetime.now()
    
    try:
        # Load and validate image
        img = load_and_validate_image(file_path)
        if img is None:
            return None
        
        # Calculate garbage score
        analysis = calculate_garbage_score(img)
        if analysis is None:
            return None
        
        processing_time = (datetime.now() - start_time).total_seconds()
        
        analysis_clean = to_python_types(analysis)

        return {
            'image_id': image_id,
            'analysis_score': float(analysis_clean['garbage_score']),
            'garbage_density': float(analysis_clean['edge_density']),
            'color_variance': float(analysis_clean['color_variance']),
            'edge_density': float(analysis_clean['edge_density']),
            'raw_data': json.dumps(analysis_clean),
            'processing_time': float(processing_time),
            'analysis_version': ANALYSIS_VERSION
        }

    
    except Exception as e:
        logger.error(f"Error processing image {image_id}: {e}")
        return None

def process_cycle_analysis(conn, cycle_id: str, gvp_id: str):
    """Analyze a complete cleaning cycle (before + after)"""
    try:
        cursor = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        
        # Get before and after images for this cycle
        cursor.execute("""
            SELECT id, image_type, file_path, analysis_score
            FROM images
            WHERE cycle_id = %s AND image_type IN ('before', 'after')
            ORDER BY image_type
        """, (cycle_id,))
        
        images = cursor.fetchall()
        
        if len(images) < 2:
            logger.warning(f"Cycle {cycle_id} doesn't have both before/after images")
            return
        
        before_img = next((img for img in images if img['image_type'] == 'before'), None)
        after_img = next((img for img in images if img['image_type'] == 'after'), None)
        
        if not before_img or not after_img:
            logger.warning(f"Cycle {cycle_id} missing before or after image")
            return
        
        # Process images if not already analyzed
        before_score = before_img['analysis_score']
        if before_score is None:
            before_analysis = process_single_image(before_img['id'], before_img['file_path'])
            if before_analysis:
                cursor.execute("""
                    UPDATE images 
                    SET analysis_score = %s, is_analyzed = TRUE
                    WHERE id = %s
                """, (before_analysis['analysis_score'], before_img['id']))
                before_score = before_analysis['analysis_score']
        
        after_score = after_img['analysis_score']
        if after_score is None:
            after_analysis = process_single_image(after_img['id'], after_img['file_path'])
            if after_analysis:
                cursor.execute("""
                    UPDATE images 
                    SET analysis_score = %s, is_analyzed = TRUE
                    WHERE id = %s
                """, (after_analysis['analysis_score'], after_img['id']))
                after_score = after_analysis['analysis_score']
        
        if before_score is None or after_score is None:
            logger.warning(f"Failed to analyze images for cycle {cycle_id}")
            return
        
        # Calculate cleaning effectiveness
        effectiveness = analyze_cleaning_effectiveness(before_score, after_score)
        
        # Get historical scores for trend analysis
        cursor.execute("""
            SELECT i.analysis_score
            FROM images i
            JOIN cleaning_cycle cc ON i.cycle_id = cc.id
            WHERE i.gvp_id = %s 
            AND i.image_type = 'after'
            AND i.analysis_score IS NOT NULL
            ORDER BY cc.cycle_number
        """, (gvp_id,))
        
        historical_scores = [row['analysis_score'] for row in cursor.fetchall()]
        
        # Analyze trend
        trend = analyze_trend(historical_scores)
        
        # Insert analysis result
        cursor.execute("""
            INSERT INTO analysis_result (
                gvp_id, cycle_id, before_score, after_score, 
                cleaning_effectiveness, trend_status, trend_confidence,
                cycles_analyzed, garbage_density_before, garbage_density_after,
                analysis_version, raw_data
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (cycle_id) 
            DO UPDATE SET
                before_score = EXCLUDED.before_score,
                after_score = EXCLUDED.after_score,
                cleaning_effectiveness = EXCLUDED.cleaning_effectiveness,
                trend_status = EXCLUDED.trend_status,
                trend_confidence = EXCLUDED.trend_confidence,
                analysis_date = NOW()
        """, (
            gvp_id, cycle_id, before_score, after_score,
            effectiveness['cleaning_effectiveness'], trend['trend_status'],
            trend['trend_confidence'], trend['cycles_analyzed'],
            before_score, after_score,  # Using scores as density proxy
            ANALYSIS_VERSION, json.dumps({**effectiveness, **trend})
        ))
        
        conn.commit()
        logger.info(f"Analyzed cycle {cycle_id}: effectiveness={effectiveness['cleaning_effectiveness']:.2f}%, trend={trend['trend_status']}")
        
    except Exception as e:
        conn.rollback()
        logger.error(f"Error analyzing cycle {cycle_id}: {e}")

def process_batch(limit: int = BATCH_SIZE):
    """Process a batch of unanalyzed images"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        
        # Get unanalyzed cycles with complete image sets
        cursor.execute("""
                    SELECT DISTINCT 
            cc.id AS cycle_id,
            cc.gvp_id,
            cc.actual_completion_date
        FROM cleaning_cycle cc
        WHERE cc.status = 'completed'
        AND cc.before_photo_id IS NOT NULL
        AND cc.after_photo_id IS NOT NULL
        AND NOT EXISTS (
            SELECT 1 FROM analysis_result ar 
            WHERE ar.cycle_id = cc.id
        )
        ORDER BY cc.actual_completion_date DESC
        LIMIT %s

        """, (limit,))
        
        cycles = cursor.fetchall()
        
        logger.info(f"Found {len(cycles)} cycles to analyze")
        
        for cycle in cycles:
            process_cycle_analysis(conn, cycle['cycle_id'], cycle['gvp_id'])
        
        logger.info(f"Batch processing complete: {len(cycles)} cycles analyzed")
        
    except Exception as e:
        logger.error(f"Batch processing error: {e}")
    
    finally:
        conn.close()

def check_overdue_cycles():
    """Check and update overdue cleaning cycles"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # Call stored procedure
        cursor.execute("SELECT check_overdue_cycles()")
        conn.commit()
        
        logger.info("Checked for overdue cycles")
        
    except Exception as e:
        logger.error(f"Error checking overdue cycles: {e}")
    
    finally:
        conn.close()

# =====================================================
# MAIN EXECUTION
# =====================================================

def main():
    parser = argparse.ArgumentParser(description='GVP Image Analysis Script')
    parser.add_argument('--batch-size', type=int, default=BATCH_SIZE,
                       help='Number of images to process')
    parser.add_argument('--check-overdue', action='store_true',
                       help='Check for overdue cycles')
    parser.add_argument('--reanalyze', type=str,
                       help='Reanalyze specific cycle ID')
    
    args = parser.parse_args()
    
    logger.info("=" * 60)
    logger.info("GVP Image Analysis Script Started")
    logger.info(f"Analysis Version: {ANALYSIS_VERSION}")
    logger.info(f"Batch Size: {args.batch_size}")
    logger.info("=" * 60)
    
    # Check overdue cycles if requested
    if args.check_overdue:
        check_overdue_cycles()
    
    # Reanalyze specific cycle if requested
    if args.reanalyze:
        conn = get_db_connection()
        cursor = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        cursor.execute("SELECT gvp_id FROM cleaning_cycle WHERE id = %s", (args.reanalyze,))
        result = cursor.fetchone()
        if result:
            process_cycle_analysis(conn, args.reanalyze, result['gvp_id'])
        conn.close()
    else:
        # Normal batch processing
        process_batch(args.batch_size)
    
    logger.info("Script execution completed")

if __name__ == "__main__":
    main()
