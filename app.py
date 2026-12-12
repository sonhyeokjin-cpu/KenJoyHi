# Worker dispatch must precede Flask/DB/log initialization, including frozen builds.
import sys
import os
# PyInstaller windowed mode has no standard streams; libraries may still use them.
if getattr(sys, 'frozen', False):
    for name, mode in (('stdin', 'r'), ('stdout', 'w'), ('stderr', 'w')):
        if getattr(sys, name) is None:
            setattr(sys, name, open(os.devnull, mode, encoding='utf-8'))
if __name__ == '__main__' and len(sys.argv) == 4 and sys.argv[1] == '--wavelab-plot-worker':
    from backend.code_plotting import worker_main
    worker_main(sys.argv[2], sys.argv[3])
    raise SystemExit(0)

from flask import Flask, render_template, request, jsonify, send_from_directory, Response
from werkzeug.utils import secure_filename
from flask_cors import CORS
import os
import logging
import webbrowser
from threading import Timer
import sys
import shutil
import traceback
import stat
import time
from datetime import datetime
from backend.loader import process_file, validate_import_name_map, detect_file_type
from backend.csv_loader import parse_original_name_map
from backend.db import (init_db, get_parameters, get_timeseries_data, 
                      debug_database, save_timeseries_data, cleanup_database,
                      get_global_start_time, get_global_end_time, get_global_time,
                      set_global_time, save_time_segment, get_time_segments,
                      delete_time_segment, clear_time_segments, reset_database,
                      save_chart_layout, get_chart_layout, clear_chart_layout,
                      save_parameter_config, load_parameter_config)
from backend.db import DB_PATH
from backend.filters import apply_lowpass_filter, apply_bandpass_filter, apply_moving_average, get_filter_info
from backend.derived import execute_derived_parameter
from backend.bit_extractor import create_bit_extracted_parameter, get_bit_extractor_info
from backend.storage import all_metadata, metadata, statistics
from backend.analysis import derived_channel, fft_channel, filter_channel, unit_convert_channel
from backend.jobs import cancel_job, public_job, submit_job
import sqlite3
import re
import json
import csv

# numpy와 scipy는 필요할 때만 import (지연 로딩)
_numpy_loaded = False
_scipy_loaded = False

def get_numpy():
    """numpy를 지연 로딩으로 가져오기"""
    global _numpy_loaded
    if not _numpy_loaded:
        logger.info("Loading numpy...")
        import numpy as np
        _numpy_loaded = True
        return np
    else:
        import numpy as np
        return np

def get_scipy():
    """scipy를 지연 로딩으로 가져오기"""
    global _scipy_loaded
    if not _scipy_loaded:
        logger.info("Loading scipy...")
        import scipy
        _scipy_loaded = True
        return scipy
    else:
        import scipy
        return scipy

# 실행 파일 기준 상대 경로로 설정
if getattr(sys, 'frozen', False):
    # PyInstaller로 패키징된 경우 (특히 단일파일 모드)
    # 임시 폴더를 사용 (templates, static 등이 포함된 곳)
    application_path = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))
    # 데이터 저장용 경로는 실행 파일 폴더 사용
    data_path = os.path.dirname(sys.executable)
else:
    # 일반 Python 실행의 경우
    application_path = os.path.dirname(os.path.abspath(__file__))
    data_path = application_path

# Optional isolated data root for build smoke tests (never use production data).
if os.environ.get('WAVELAB_DATA_DIR'):
    data_path = os.path.abspath(os.environ['WAVELAB_DATA_DIR'])
    os.makedirs(data_path, exist_ok=True)

# 로그 파일 경로 설정
log_file = os.path.join(data_path, 'wavelab.log')

# 프로그램 시작 시 기존 로그 파일 삭제
try:
    if os.path.exists(log_file):
        os.remove(log_file)
        print(f"기존 로그 파일 삭제됨: {log_file}")
except Exception as e:
    print(f"로그 파일 삭제 중 오류 발생: {str(e)}")

# 로거 설정
logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

# 기존 핸들러 제거 (중복 방지)
for handler in logger.handlers[:]:
    logger.removeHandler(handler)

# 파일 핸들러 설정
file_handler = logging.FileHandler(log_file, encoding='utf-8')
file_handler.setLevel(logging.INFO)
file_formatter = logging.Formatter('%(asctime)s - %(levelname)s - %(message)s')
file_handler.setFormatter(file_formatter)

# 콘솔 핸들러 설정
console_handler = logging.StreamHandler()
console_handler.setLevel(logging.INFO)
console_formatter = logging.Formatter('%(asctime)s - %(levelname)s - %(message)s')
console_handler.setFormatter(console_formatter)

# 핸들러 추가
logger.addHandler(file_handler)
logger.addHandler(console_handler)

logger.info("=== WaveLab V2.8 시작 ===")
logger.info(f"Application path set to: {application_path}")
logger.info(f"Log file path: {log_file}")

# Flask 앱 초기화 시 static_folder 경로 명시적 설정
if getattr(sys, 'frozen', False):
    # PyInstaller로 패키징된 경우
    static_folder = os.path.join(application_path, 'static')
    template_folder = os.path.join(application_path, 'templates')
else:
    # 일반 Python 실행의 경우
    static_folder = os.path.join(application_path, 'static')
    template_folder = os.path.join(application_path, 'templates')

app = Flask(__name__,
           static_folder=static_folder,
           template_folder=template_folder)
CORS(app)
from backend.code_plotting import register_plotting
register_plotting(app)
from backend.ai_analysis import register_ai_analysis
register_ai_analysis(app)
from backend.extended_analysis import register_extended_analysis
register_extended_analysis(app)

# Serialize replacement/export/configuration requests within this local server.
from threading import Lock
from flask import g
_dataset_workflow_lock = Lock()
_dataset_workflow_epoch = 0
from backend.diagnostics_api import register_diagnostics
register_diagnostics(app, DB_PATH, _dataset_workflow_lock, lambda: _dataset_workflow_epoch)
from backend.flight_review_api import register_flight_review
register_flight_review(app, DB_PATH, _dataset_workflow_lock, lambda: _dataset_workflow_epoch)
from backend.flight_replay import register_flight_replay
register_flight_replay(app, DB_PATH, _dataset_workflow_lock, lambda: _dataset_workflow_epoch)
from backend.replay_assets import register_replay_assets
register_replay_assets(app)

@app.before_request
def guard_dataset_workflow():
    global _dataset_workflow_epoch
    if ((request.method == 'POST' and request.path in ('/api/upload', '/api/restore_database', '/api/config/apply', '/api/mrl/apply', '/api/mrl/preview', '/api/export_database', '/api/save_database', '/api/undo', '/api/workspace/resolve', '/api/workspace/descriptions', '/api/time_segment/batch', '/api/time_segment', '/api/filter', '/api/derived', '/api/bit_extractor'))
            or (request.method == 'GET' and request.path in ('/api/time_segment/clock','/api/workspace/descriptions','/api/mrl/library'))
            or (request.method in ('PUT','DELETE') and request.path.startswith('/api/time_segment/'))):
        if not _dataset_workflow_lock.acquire(blocking=False):
            return jsonify(error='Another database operation is in progress.'), 409
        g.dataset_workflow_locked = True
        if request.path in ('/api/upload','/api/restore_database'):
            _dataset_workflow_epoch += 1

@app.teardown_request
def release_dataset_workflow(error):
    if getattr(g, 'dataset_workflow_locked', False):
        g.dataset_workflow_locked = False
        _dataset_workflow_lock.release()

# 지연 로딩을 위한 모듈 캐시
_module_cache = {}

def get_backend_module(module_name):
    """백엔드 모듈을 지연 로딩으로 가져오기"""
    if module_name not in _module_cache:
        logger.info(f"Loading backend module: {module_name}")
        if module_name == 'loader':
            from backend.loader import process_file
            _module_cache[module_name] = {'process_file': process_file}
        elif module_name == 'db':
            from backend.db import (init_db, get_parameters, get_timeseries_data, 
                                  debug_database, save_timeseries_data, cleanup_database,
                                  get_global_start_time, get_global_end_time, get_global_time,
                                  set_global_time, save_time_segment, get_time_segments,
                                  delete_time_segment, clear_time_segments, reset_database,
                                  save_chart_layout, get_chart_layout, clear_chart_layout,
                                  save_parameter_config, load_parameter_config)
            _module_cache[module_name] = {
                'DB_PATH': DB_PATH,
                'init_db': init_db, 'get_parameters': get_parameters,
                'get_timeseries_data': get_timeseries_data, 'debug_database': debug_database,
                'save_timeseries_data': save_timeseries_data, 'cleanup_database': cleanup_database,
                'get_global_start_time': get_global_start_time, 'get_global_end_time': get_global_end_time,
                'get_global_time': get_global_time, 'set_global_time': set_global_time,
                'save_time_segment': save_time_segment, 'get_time_segments': get_time_segments,
                'delete_time_segment': delete_time_segment, 'clear_time_segments': clear_time_segments,
                'reset_database': reset_database, 'save_chart_layout': save_chart_layout,
                'get_chart_layout': get_chart_layout, 'clear_chart_layout': clear_chart_layout,
                'save_parameter_config': save_parameter_config, 'load_parameter_config': load_parameter_config
            }
        elif module_name == 'filters':
            from backend.filters import apply_lowpass_filter, apply_bandpass_filter, apply_moving_average, get_filter_info, apply_rms
            _module_cache[module_name] = {
                'apply_lowpass_filter': apply_lowpass_filter,
                'apply_bandpass_filter': apply_bandpass_filter,
                'apply_moving_average': apply_moving_average,
                'get_filter_info': get_filter_info,
                'apply_rms': apply_rms
            }
        elif module_name == 'derived':
            from backend.derived import execute_derived_parameter
            _module_cache[module_name] = {'execute_derived_parameter': execute_derived_parameter}
        elif module_name == 'bit_extractor':
            from backend.bit_extractor import create_bit_extracted_parameter, get_bit_extractor_info
            _module_cache[module_name] = {
                'create_bit_extracted_parameter': create_bit_extracted_parameter,
                'get_bit_extractor_info': get_bit_extractor_info
            }
    return _module_cache[module_name]

# 오류 핸들러 추가
@app.errorhandler(500)
def internal_error(error):
    logger.error(f"Internal Server Error: {str(error)}")
    logger.error(traceback.format_exc())
    return jsonify({'error': 'Internal Server Error', 'details': str(error)}), 500

@app.errorhandler(404)
def not_found_error(error):
    logger.error(f"Not Found Error: {str(error)}")
    return jsonify({'error': 'Not Found', 'details': str(error)}), 404

# 모든 요청 전에 실행되는 미들웨어
@app.before_request
def before_request():
    logger.info(f"Request: {request.method} {request.path}")
    # Avoid recording plotting tokens, user scripts or pasted sensitive data.
    if not request.path.startswith(('/api/code-plotting', '/api/ai', '/api/flight-review', '/api/extended-analysis', '/api/workspace', '/api/jobs', '/api/derived', '/api/mrl', '/api/time_segment/batch')):
        logger.info(f"Request Headers: {dict(request.headers)}")
        if request.is_json:
            logger.info(f"Request JSON: {request.get_json()}")

# 모든 응답 후에 실행되는 미들웨어
@app.after_request
def after_request(response):
    logger.info(f"Response: {response.status}")
    return response

def ensure_directory_with_permissions(directory_path):
    """디렉토리가 존재하는지 확인하고, 없다면 생성하며 쓰기 권한 확인"""
    try:
        if not os.path.exists(directory_path):
            os.makedirs(directory_path)
            logger.info(f"Created directory: {directory_path}")
        
        # 쓰기 권한 확인
        if not os.access(directory_path, os.W_OK):
            # 쓰기 권한 추가
            os.chmod(directory_path, stat.S_IWRITE | stat.S_IEXEC | stat.S_IREAD)
            logger.info(f"Added write permissions to directory: {directory_path}")
        
        # 테스트 파일 생성 시도
        test_file = os.path.join(directory_path, '.test_write')
        try:
            with open(test_file, 'w') as f:
                f.write('test')
            os.remove(test_file)
            logger.info(f"Write permission test successful for: {directory_path}")
        except Exception as e:
            logger.error(f"Write permission test failed for {directory_path}: {str(e)}")
            raise Exception(f"No write permission for directory: {directory_path}")
            
        return True
    except Exception as e:
        logger.error(f"Error ensuring directory permissions: {str(e)}")
        logger.error(traceback.format_exc())
        return False

# Ensure required directories exist with proper permissions
UPLOAD_FOLDER = os.path.join(data_path, 'uploads')
DATA_FOLDER = os.path.join(data_path, 'data')

try:
    if not ensure_directory_with_permissions(UPLOAD_FOLDER):
        raise Exception(f"Failed to create or set permissions for upload directory: {UPLOAD_FOLDER}")
    if not ensure_directory_with_permissions(DATA_FOLDER):
        raise Exception(f"Failed to create or set permissions for data directory: {DATA_FOLDER}")
except Exception as e:
    logger.error(f"Directory setup failed: {str(e)}")
    logger.error(traceback.format_exc())
    raise

app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER
app.config['MAX_CONTENT_LENGTH'] = 10 * 1024 * 1024 * 1024  # 10GB max file size

def cleanup_upload_folder():
    """업로드 폴더의 모든 파일 삭제"""
    try:
        if not os.path.exists(UPLOAD_FOLDER):
            logger.warning(f"Upload folder does not exist: {UPLOAD_FOLDER}")
            return
            
        for filename in os.listdir(UPLOAD_FOLDER):
            file_path = os.path.join(UPLOAD_FOLDER, filename)
            try:
                if os.path.isfile(file_path):
                    os.chmod(file_path, stat.S_IWRITE)  # 파일에 쓰기 권한 추가
                    os.remove(file_path)
            except Exception as e:
                logger.error(f"Error removing file {file_path}: {str(e)}")
                logger.error(traceback.format_exc())
                
        logger.info("Upload folder cleaned successfully")
    except Exception as e:
        logger.error(f"Error cleaning upload folder: {str(e)}")
        logger.error(traceback.format_exc())

# Initialize database (지연 로딩 적용)
def initialize_database():
    """데이터베이스 초기화를 지연 로딩으로 수행"""
    try:
        logger.info("Initializing database...")
        db_module = get_backend_module('db')
        db_module['init_db']()
        logger.info("Database initialized successfully")
    except Exception as e:
        logger.error(f"Failed to initialize database: {str(e)}")
        logger.error(traceback.format_exc())
        raise

# Heartbeat 관련 변수
last_heartbeat_time = time.time()
heartbeat_timeout = 10800  # 3시간 동안 heartbeat가 없으면 종료
heartbeat_check_interval = 300  # 5분마다 heartbeat 체크

@app.route('/')
def index():
    monaco_root = os.path.join(static_folder, 'js', 'monaco-editor', 'v0.52.2', 'min', 'vs')
    monaco_available = all(os.path.isfile(os.path.join(monaco_root, name)) for name in (
        'loader.js', 'editor/editor.main.js', 'editor/editor.main.css',
        'base/worker/workerMain.js', 'basic-languages/python/python.js',
        'base/browser/ui/codicons/codicon/codicon.ttf'))
    from backend.startup_assets import startup_assets_available
    return render_template('index.html', monaco_available=monaco_available,
                           startup_hd_available=startup_assets_available(os.path.join(static_folder, 'images')))

@app.route('/favicon.ico')
def favicon():
    if getattr(sys, 'frozen', False):
        # PyInstaller로 패키징된 경우
        static_path = os.path.join(application_path, 'static')
    else:
        # 일반 Python 실행의 경우
        static_path = os.path.join(app.root_path, 'static')
    
    icon_name = next((name for name in ('WaveLab_V3.0.ico', 'WaveLab_V3.ico', 'WaveLab_icon.ico')
                      if os.path.exists(os.path.join(static_path, name))), None)
    if not icon_name:
        return ('', 204)
    return send_from_directory(static_path, icon_name, mimetype='image/vnd.microsoft.icon')

@app.route('/api/upload', methods=['POST'])
def upload_file():
    if 'file' not in request.files:
        logger.error("No file part in request")
        return jsonify({'error': 'No file part'}), 400
    
    file = request.files['file']
    if not file.filename:
        logger.error("No selected file")
        return jsonify({'error': 'No selected file'}), 400
    
    # Ensure filename is string
    filename_str = secure_filename(file.filename)
    if not filename_str:
        return jsonify({'error': 'Invalid filename'}), 400
    
    # Get file type (regular or fixed-wing)
    file_type = request.form.get('file_type', 'regular')
    logger.info(f"Uploading file with type: {file_type}")
    
    # Check file extension
    file_ext = os.path.splitext(filename_str)[1].lower()
    if file_ext not in ['.mat', '.matlab', '.csv', '.db']:
        logger.error(f"Invalid file type: {filename_str}")
        return jsonify({'error': 'Invalid file type. Supported formats: .mat, .matlab, .csv, .db'}), 400
    
    try:
        original_name_map = parse_original_name_map(request.form.get('original_name_map', ''))
        if file_ext == '.db' and original_name_map:
            raise ValueError('Original name map applies to new CSV/MAT imports, not saved DB files')
    except (ValueError, TypeError, csv.Error) as e:
        return jsonify({'error': str(e)}), 400
    db_module = None
    
    try:
        # 업로드 폴더 정리
        cleanup_upload_folder()
        
        filename = os.path.join(app.config['UPLOAD_FOLDER'], filename_str)
        logger.info(f"Saving file to: {filename}")
        
        # 파일 저장 시도
        try:
            file.save(filename)
            # 파일에 쓰기 권한 추가
            os.chmod(filename, stat.S_IWRITE | stat.S_IREAD)
        except Exception as e:
            logger.error(f"Error saving file: {str(e)}")
            logger.error(traceback.format_exc())
            return jsonify({'error': f'Failed to save file: {str(e)}'}), 500
        
        # .db 파일인 경우 데이터베이스 교체
        if file_ext == '.db':
            try:
                # 새 데이터베이스로 교체
                current_db = os.path.join(data_path, 'data', 'timeseries.db')
                shutil.copy2(filename, current_db)
                logger.info(f"Replaced database with: {filename}")
                
                # .db 파일은 저장된 데이터베이스이므로 time segment를 초기화하지 않음
                # (저장된 데이터베이스에는 time segment 정보가 포함되어 있음)
                logger.info("Database replaced - time segments preserved from saved database")
                
                # 파라미터 목록 확인
                try:
                    db_module = get_backend_module('db')
                    parameters = db_module['get_parameters']()
                    if not parameters:
                        logger.warning("No parameters found in uploaded database")
                        return jsonify({'error': 'No parameters found in uploaded database'}), 500
                    
                    # 차트 레이아웃 정보 가져오기
                    chart_layout = db_module['get_chart_layout']()
                    logger.info(f"Retrieved chart layout with {len(chart_layout)} charts")
                        
                    logger.info(f"Successfully loaded database with parameters: {parameters}")
                    return jsonify({
                        'message': 'Database uploaded and loaded successfully', 
                        'parameters': parameters,
                        'chart_layout': chart_layout
                    })
                except Exception as e:
                    logger.error(f"Error getting parameters from uploaded database: {str(e)}")
                    logger.error(traceback.format_exc())
                    return jsonify({'error': f'Error loading database: {str(e)}'}), 500
                    
            except Exception as e:
                logger.error(f"Error replacing database: {str(e)}")
                logger.error(traceback.format_exc())
                return jsonify({'error': f'Error replacing database: {str(e)}'}), 500
        else:
            if file_type == 'auto':
                try:
                    file_type = detect_file_type(filename)
                except Exception as e:
                    try: os.remove(filename)
                    except OSError: pass
                    return jsonify({'error': str(e)}), 400
            # Validate explicit original names before resetting the active dataset.
            if original_name_map:
                try:
                    validate_import_name_map(filename, file_type, original_name_map)
                except Exception as e:
                    logger.warning('Original name map rejected before database reset: %s', e)
                    try:
                        os.remove(filename)
                    except OSError:
                        pass
                    return jsonify({'error': str(e)}), 400
            # 새로운 파일 업로드 시 기존 데이터베이스 초기화
            try:
                logger.info("Resetting database for new file upload...")
                db_module = get_backend_module('db')
                db_module['reset_database']()
                logger.info("Database reset successfully for new file")
            except Exception as e:
                logger.error(f"Error resetting database for new file: {str(e)}")
                logger.error(traceback.format_exc())
                return jsonify({'error': f'Error resetting database: {str(e)}'}), 500
            
            # Process the file (기존 .mat, .csv 처리)
            try:
                loader_module = get_backend_module('loader')
                source_names=loader_module['process_file'](filename, file_type=file_type, **({'original_name_map': original_name_map} if original_name_map else {}))
                name_audit=None
                if source_names is not None:
                    actual=db_module['get_parameters']()
                    missing=sorted(set(source_names)-set(actual));unexpected=sorted(set(actual)-set(source_names))
                    if missing or unexpected:
                        raise ValueError('Original channel name audit failed. Missing: '+repr(missing[:20])+'; unexpected: '+repr(unexpected[:20]))
                    separators='-‐‑‒–—−'
                    name_audit=dict(verified=True,source_count=len(source_names),db_count=len(actual),
                        explicit_map_count=sum(k!=v for k,v in original_name_map.items()),
                        dash_count=sum(any(ch in name for ch in separators) for name in source_names),
                        underscore_count=sum('_' in name for name in source_names))
                    logger.info('Exact channel name audit: %s',name_audit)
            except Exception as e:
                logger.error(f"Error processing file: {str(e)}")
                logger.error(traceback.format_exc())
                # 일부 파라미터만 저장된 불완전한 DB를 다음 업로드에 남기지 않는다.
                try:
                    db_module['reset_database']()
                    logger.info("Removed partially imported database after processing failure")
                except Exception:
                    logger.error("Failed to clean partial database after processing failure")
                    logger.error(traceback.format_exc())
                return jsonify({'error': f'Error processing file: {str(e)}'}), 500
            
            # Time segments 초기화
            try:
                db_module['clear_time_segments']()
                logger.info("Cleared time segments after file processing")
            except Exception as e:
                logger.error(f"Error clearing time segments: {str(e)}")
                logger.error(traceback.format_exc())
            
            # 차트 레이아웃 초기화 (새 파일이므로)
            try:
                db_module['clear_chart_layout']()
                logger.info("Cleared chart layout after file processing")
            except Exception as e:
                logger.error(f"Error clearing chart layout: {str(e)}")
                logger.error(traceback.format_exc())
            
            # 디버그 정보 출력
            try:
                db_module['debug_database']()
            except Exception as e:
                logger.error(f"Error debugging database: {str(e)}")
                logger.error(traceback.format_exc())
            
            # 파라미터 목록 확인
            try:
                parameters = db_module['get_parameters']()
                if not parameters:
                    logger.warning("No parameters found after processing file")
                    db_module['reset_database']()
                    return jsonify({'error': 'No parameters found in processed file'}), 500
                    
                logger.info(f"Successfully processed file with parameters: {parameters}")
                return jsonify({'message': 'File uploaded and processed successfully', 'parameters': parameters, 'channel_name_audit':name_audit})
            except Exception as e:
                logger.error(f"Error getting parameters: {str(e)}")
                logger.error(traceback.format_exc())
                return jsonify({'error': f'Error getting parameters: {str(e)}'}), 500
        
    except Exception as e:
        logger.error(f"Error processing file: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/parameters')
def get_parameters_list():
    try:
        logger.info("Fetching parameters list")
        # 디버그 정보 출력
        try:
            db_module = get_backend_module('db')
            db_module['debug_database']()
        except Exception as e:
            logger.error(f"Error debugging database: {str(e)}")
            logger.error(traceback.format_exc())
            
        parameters = db_module['get_parameters']()
        if not parameters:
            logger.warning("No parameters found in database")
            return jsonify([])
        logger.info(f"Found parameters: {parameters}")
        return jsonify(parameters)
    except Exception as e:
        logger.error(f"Error fetching parameters: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/data/binary')
def get_binary_data():
    """WL64 v1: 16-byte LE header followed by independent Float64 T and Y."""
    import struct
    from flask import Response
    from backend.storage import read_arrays
    from backend.db import DB_PATH as active_db_path
    from time import perf_counter
    try:
        parameter = request.args.get('parameter')
        if not parameter:
            return jsonify({'error': 'parameter is required'}), 400
        start = float(request.args.get('start', '-inf'))
        end = float(request.args.get('end', 'inf'))
        begun = perf_counter()
        t, y = read_arrays(active_db_path, parameter, start, end)
        read_ms = (perf_counter() - begun) * 1000
        begun = perf_counter()
        if t.size != y.size:
            raise ValueError('Time/value length mismatch')
        # Preserve the stored Float64 bit patterns; no resampling or time reconstruction.
        header = struct.pack('<4sIQ', b'WL64', 1, t.size)
        body = b''.join((header, t.astype('<f8', copy=False).tobytes(),
                         y.astype('<f8', copy=False).tobytes()))
        encode_ms = (perf_counter() - begun) * 1000
        return Response(body, mimetype='application/octet-stream', headers={
            'Cache-Control': 'no-store',
            'Server-Timing': f'db;dur={read_ms:.3f}, encode;dur={encode_ms:.3f}',
        })
    except ValueError as exc:
        return jsonify({'error': str(exc)}), 400
    except Exception as exc:
        logger.exception('Binary data read failed')
        return jsonify({'error': str(exc)}), 500


@app.route('/api/data')
def get_data():
    parameter = request.args.get('parameter')
    start = float(request.args.get('start', -float('inf')))
    end = float(request.args.get('end', float('inf')))
    
    try:
        logger.info(f"Fetching raw data for parameter: {parameter}, start: {start}, end: {end}")
        db_module = get_backend_module('db')
        data = db_module['get_timeseries_data'](parameter, start, end)
        logger.info(f"Retrieved data points: {len(data['time'])}")
        return jsonify(data)
    except Exception as e:
        logger.error(f"Error fetching data: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/filter', methods=['POST'])
def apply_filter():
    try:
        data = request.get_json(silent=True)
        if data is None:
            return jsonify({'error': 'Invalid JSON data'}), 400
            
        parameter = data.get('parameter')
        filter_type = data.get('filter_type')
        params = data.get('params', {})
        
        if not parameter or not filter_type:
            return jsonify({'error': 'Missing required parameters'}), 400
            
        if filter_type == 'rms':
            # Use the identical validated calculation as the GUI/background route.
            return jsonify(filter_channel(data))
        # Get numpy first
        np = get_numpy()
            
        # 필터 계산에도 전체 원본 샘플을 사용한다.
        db_module = get_backend_module('db')
        data_ts = db_module['get_timeseries_data'](parameter, -np.inf, np.inf)
        if not data_ts or not data_ts['time'] or not data_ts['value']:
            return jsonify({'error': 'No data available for filtering'}), 400
            
        # Convert data to numpy arrays (copy to avoid modifying original)
        time_array = np.array(data_ts['time'], dtype=np.float64).copy()
        value_array = np.array(data_ts['value'], dtype=np.float64).copy()
        
        # Calculate sampling frequency
        finite = np.isfinite(value_array) & np.isfinite(time_array)
        time_array, value_array = time_array[finite], value_array[finite]
        if time_array.size < 2:
            return jsonify({'error': 'At least two finite samples are required'}), 400
        time_diff = np.diff(time_array)
        logger.info(f"Time array stats: min={np.min(time_array)}, max={np.max(time_array)}, len={len(time_array)}")
        logger.info(f"Time differences: min={np.min(time_diff)}, max={np.max(time_diff)}, mean={np.mean(time_diff)}, std={np.std(time_diff)}")
        
        # Calculate sampling frequency from median time difference
        positive_dt = time_diff[np.isfinite(time_diff) & (time_diff > 0)]
        if positive_dt.size == 0:
            return jsonify({'error': 'Time axis must be strictly increasing'}), 400
        sampling_freq = 1.0 / np.median(positive_dt)
        logger.info(f"Calculated sampling frequency: {sampling_freq:.2f} Hz")
        
        filtered_data = None
        filtered_parameter = None

        # Apply filter based on type
        if filter_type == 'lpf':
            cutoff_freq = params['cutoff_freq']
            order = params['order']
            
            # Normalize cutoff frequency
            Wn = cutoff_freq / (sampling_freq / 2)
            logger.info(f"cutoff_freq(Hz): {cutoff_freq}, Wn: {Wn}, order: {order}")
            logger.info(f"Before filtering: min={np.min(value_array)}, max={np.max(value_array)}, mean={np.mean(value_array)}, std={np.std(value_array)}")
            filtered_data = get_backend_module('filters')['apply_lowpass_filter'](
                value_array,
                cutoff_freq,  # Hz 단위로 전달
                order,
                sampling_freq  # 샘플링 주파수 추가
            )
            logger.info(f"After filtering: min={np.min(filtered_data)}, max={np.max(filtered_data)}, mean={np.mean(filtered_data)}, std={np.std(filtered_data)}")
            if np.sum(np.isfinite(filtered_data)) > 0:
                valid_idx = np.where(np.isfinite(filtered_data))[0]
                filtered_data = filtered_data[valid_idx]
                time_array = time_array[valid_idx]
            
            filtered_parameter = f"{parameter}_LPF_{cutoff_freq}Hz_{order}order"
            
        elif filter_type == 'bpf':
            low_freq = params['low_freq']
            high_freq = params['high_freq']
            order = params['order']
            
            # Normalize cutoff frequencies
            Wn = [low_freq / (sampling_freq / 2), high_freq / (sampling_freq / 2)]
            logger.info(f"low_freq(Hz): {low_freq}, high_freq(Hz): {high_freq}, Wn: {Wn}")
            filtered_data = get_backend_module('filters')['apply_bandpass_filter'](
                value_array,
                low_freq,  # Hz 단위로 전달
                high_freq,  # Hz 단위로 전달
                order,
                sampling_freq  # 샘플링 주파수 추가
            )
            
            filtered_parameter = f"{parameter}_BPF_{low_freq}_{high_freq}Hz_{order}order"
            
        elif filter_type == 'ma':
            window_size = params['window_size']
            if window_size <= 0:
                return jsonify({'error': 'Invalid window size'}), 400
                
            filtered_data = get_backend_module('filters')['apply_moving_average'](
                value_array,
                window_size,
                sampling_freq  # 샘플링 주파수 추가
            )
            
            filtered_parameter = f"{parameter}_MA_{params['window_size']}window"

        elif filter_type == 'rms':
            window_size = params['window_size']
            if window_size <= 0:
                return jsonify({'error': 'Invalid window size'}), 400
                
            filtered_data = get_backend_module('filters')['apply_rms'](
                value_array,
                window_size,
                sampling_freq
            )
            
            filtered_parameter = f"{parameter}_RMS_{params['window_size']}window"
        else:
             return jsonify({'error': f'Unknown filter type: {filter_type}'}), 400

        if filtered_data is None:
             return jsonify({'error': 'Filtering failed'}), 500
            
        filtered_data = np.array(filtered_data, dtype=np.float64)
        filtered_data[~np.isfinite(filtered_data)] = 0
        
        # Save filtered data with a new parameter name
        db_module = get_backend_module('db')
        db_module['save_timeseries_data'](filtered_parameter, time_array, filtered_data, 0)
        
        # Get filter information
        filter_info = get_backend_module('filters')['get_filter_info'](filter_type, {
            **params,
            'time_data': time_array.tolist()  # 시간 데이터 추가
        })
        
        return jsonify({
            'parameter': filtered_parameter,
            'filter_info': {
                'type': filter_type,
                'parameters': params,
                'formula': filter_info['formula'],
                'description': filter_info['description'],
                'frequency_response': filter_info['frequency_response']
            },
            'refresh_parameters': True  # 파라미터 리스트 갱신을 위한 플래그 추가
        })
        
    except Exception as e:
        logger.error(f"Error applying filter: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/data_count')
def get_data_count():
    parameter = request.args.get('parameter')
    start = float(request.args.get('start', '-inf'))
    end = float(request.args.get('end', 'inf'))
    try:
        db_module = get_backend_module('db')
        info = metadata(db_module['DB_PATH'], parameter)
        if info['count'] == 0:
            return jsonify({'count': 0})
        # Count in a bounded range without reading values.
        from backend.storage import iter_chunks
        count = sum(len(t) for t, _ in iter_chunks(db_module['DB_PATH'], parameter, start, end))
        return jsonify({'count': count})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/statistics')
def get_statistics():
    """Exact chunk-wise statistics without materializing the channel."""
    parameter = request.args.get('parameter')
    try:
        if not parameter:
            return jsonify({'error': 'parameter is required'}), 400
        start = float(request.args.get('start', '-inf'))
        end = float(request.args.get('end', 'inf'))
        return jsonify(statistics(DB_PATH, parameter, start, end))
    except Exception as e:
        logger.error(f"Error calculating statistics: {e}")
        return jsonify({'error': str(e)}), 400


@app.get('/api/workspace/recipes')
def workspace_recipes():
    """Return stored calculation provenance, never sample data or undo receipts."""
    from backend.storage import all_recipes
    # Same-origin local UI only; imported recipe text is not executed by this route.
    if request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none'):
        return jsonify(error='Cross-origin request denied'),403
    if not _dataset_workflow_lock.acquire(blocking=False):
        return jsonify(error='Another database operation is in progress.'),409
    try:
        response=jsonify(recipes=all_recipes(DB_PATH))
        response.headers['Cache-Control']='no-store'
        return response
    except Exception as exc:
        return jsonify(error=str(exc)),400
    finally:
        _dataset_workflow_lock.release()


@app.post('/api/workspace/resolve')
def workspace_resolve():
    """Read-only AST dependency resolution and authoritative dataset identity."""
    from backend.configuration import resolve_workspace_inputs
    if (request.headers.get('Origin') not in (None,request.host_url.rstrip('/'))
            or request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none')):
        return jsonify(error='Cross-origin request denied'),403
    try:
        data=request.get_json(silent=True) or {}
        labels=data.get('labels',[])
        if not isinstance(labels,list) or len(labels)>1125 or any(not isinstance(n,str) or not n.strip() or len(n)>1024 for n in labels):
            raise ValueError('Invalid workspace channel labels.')
        available=get_backend_module('db')['get_parameters']()
        resolved=resolve_workspace_inputs(data.get('recipes',[]),set(available)|set(labels),available)
        return jsonify(inputs=resolved,available=available,epoch=_dataset_workflow_epoch)
    except Exception as exc:
        return jsonify(error=str(exc)),400


@app.route('/api/channel_quality')
def get_channel_quality():
    """Lightweight upload/data-quality summary for every stored channel."""
    try:
        return jsonify({'channels': all_metadata(DB_PATH)})
    except Exception as e:
        logger.error(f"Error loading channel quality: {e}")
        return jsonify({'error': str(e)}), 500


def workspace_rotor_job(payload):
    from backend.rotor_analysis import replay_rotor
    return replay_rotor(DB_PATH,payload)


_JOB_FUNCTIONS = {
    'rotor': workspace_rotor_job,
    'filter': filter_channel,
    'derived': derived_channel,
    'fft': fft_channel,
    'unit_convert': unit_convert_channel,
}


@app.route('/api/jobs/<kind>', methods=['POST'])
def create_analysis_job(kind):
    function = _JOB_FUNCTIONS.get(kind)
    if function is None:
        return jsonify({'error': f'Unknown job type: {kind}'}), 404
    payload = request.get_json(silent=True) or {}
    epoch = _dataset_workflow_epoch
    expected=payload.get('workspace_epoch')
    if expected is not None and (type(expected) is not int or expected!=epoch):
        return jsonify(error='Dataset changed before workspace generation.'),409
    def run_serialized(data):
        with _dataset_workflow_lock:
            if epoch != _dataset_workflow_epoch:
                raise ValueError('Dataset changed before the analysis job started.')
            return function(data)
    job = submit_job(kind, run_serialized, payload)
    return jsonify(job), 202


@app.route('/api/jobs/<job_id>', methods=['GET'])
def get_analysis_job(job_id):
    job = public_job(job_id)
    if job is None:
        return jsonify({'error': 'Job not found'}), 404
    return jsonify(job)


@app.route('/api/jobs/<job_id>', methods=['DELETE'])
def cancel_analysis_job(job_id):
    job = cancel_job(job_id)
    if job is None:
        return jsonify({'error': 'Job not found'}), 404
    return jsonify(job)

@app.route('/api/derived', methods=['POST'])
def create_derived_parameter():
    try:
        data = request.get_json(silent=True) or {}
        parameter_name = data.get('name')
        code = data.get('code')
        parameters = data.get('parameters', [])
        
        if not parameter_name or not code:
            return jsonify({'error': 'Missing required parameters'}), 400
            
        # Get data for all parameters
        parameter_data = {}
        np = get_numpy()
        db_module = get_backend_module('db')
        
        if not parameters:
            return jsonify({'error': 'Select at least one input parameter'}), 400
        reference_time = None
        for param_name in parameters:
            param_data = db_module['get_timeseries_data'](param_name, -np.inf, np.inf)
            if not param_data or not param_data['value']:
                return jsonify({'error': f'No data available for parameter: {param_name}'}), 400
            source_time = np.asarray(param_data['time'], dtype=float)
            source_values = np.asarray(param_data['value'], dtype=float)
            if reference_time is None:
                reference_time = source_time
                parameter_data[param_name] = source_values
            else:
                finite = np.isfinite(source_values)
                if finite.sum() < 2:
                    return jsonify({'error': f'Not enough finite data for {param_name}'}), 400
                parameter_data[param_name] = np.interp(
                    reference_time, source_time[finite], source_values[finite],
                    left=np.nan, right=np.nan)
        
        # Execute the code to generate the derived parameter
        try:
            result = get_backend_module('derived')['execute_derived_parameter'](code, parameter_data)
            
            # Save the derived parameter
            db_module = get_backend_module('db')
            result = np.asarray(result, dtype=np.float64)
            if reference_time is None or result.size != reference_time.size:
                raise ValueError('Derived result does not match the reference time axis')
            from backend.analysis import save_analysis_channel
            recipe=dict(kind='derived',output=parameter_name,code=code,inputs=list(parameters),alignment='linear')
            save_analysis_channel({},parameter_name,reference_time,result,recipe)
            
            return jsonify({
                'message': 'Derived parameter created successfully',
                'parameter': parameter_name
            })
            
        except Exception as e:
            logger.error(f"Error executing derived parameter code: {str(e)}")
            logger.error(traceback.format_exc())
            return jsonify({'error': str(e)}), 500
            
    except Exception as e:
        logger.error(f"Error creating derived parameter: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

def database_export_name(value):
    name = secure_filename(str(value or '').strip())
    if not name:
        raise ValueError('Enter a database filename.')
    return name if name.lower().endswith('.db') else name + '.db'


def create_database_snapshot(destination, charts_info):
    """SQLite backup includes committed WAL data; never overwrite the live DB."""
    if not isinstance(charts_info, list) or len(charts_info) > 25:
        raise ValueError('Invalid chart layout.')
    if not os.path.isfile(DB_PATH):
        raise ValueError('No database loaded.')
    from pathlib import Path
    from contextlib import closing
    with closing(sqlite3.connect(Path(DB_PATH).resolve().as_uri() + '?mode=ro', uri=True)) as source:
        with closing(sqlite3.connect(destination)) as target:
            source.backup(target)
    save_chart_layout(charts_info, db_path=destination)


@app.route('/api/export_database', methods=['POST'])
def export_database():
    import tempfile
    from urllib.parse import quote
    directory = None
    try:
        data = request.get_json(silent=True) or {}
        # The browser chooses the destination; no arbitrary server file path is accepted.
        name = str(data.get('file_name') or 'WaveLab.db').strip()
        if not name.lower().endswith('.db'):
            name += '.db'
        if any(c in name for c in ('/', chr(92), chr(0), chr(13), chr(10))) or len(name)>255:
            raise ValueError('Invalid database filename.')
        directory = tempfile.TemporaryDirectory(prefix='wavelab-export-')
        snapshot = os.path.join(directory.name, 'snapshot.db')
        create_database_snapshot(snapshot, data.get('charts_info', []))
        size = os.path.getsize(snapshot)
        def stream():
            try:
                with open(snapshot, 'rb') as file:
                    while True:
                        block = file.read(1024 * 1024)
                        if not block:
                            break
                        yield block
            finally:
                directory.cleanup()
        response = Response(stream(), mimetype='application/x-sqlite3', headers={
            'Content-Disposition': "attachment; filename*=UTF-8''" + quote(name, safe=''),
            'Content-Length': str(size), 'Cache-Control': 'no-store',
        })
        response.call_on_close(directory.cleanup)
        return response
    except Exception as exc:
        if directory is not None:
            directory.cleanup()
        logger.error("Database export failed: %s", exc)
        return jsonify(error=str(exc)), 400 if isinstance(exc, ValueError) else 500


@app.route('/api/save_database', methods=['POST'])
def save_database():
    # Retain legacy local-save API without copying an open SQLite file.
    import tempfile
    try:
        data = request.get_json(silent=True) or {}
        name = database_export_name(data.get('file_name'))
        directory = os.path.dirname(DB_PATH)
        destination = os.path.join(directory, name)
        if os.path.normcase(os.path.abspath(destination)) == os.path.normcase(os.path.abspath(DB_PATH)):
            raise ValueError('Cannot overwrite the active database.')
        with tempfile.TemporaryDirectory(dir=directory) as temp:
            snapshot = os.path.join(temp, 'snapshot.db')
            create_database_snapshot(snapshot, data.get('charts_info', []))
            os.replace(snapshot, destination)
        return jsonify(success=True, path='data/' + name)
    except Exception as exc:
        return jsonify(error=str(exc)), 400 if isinstance(exc, ValueError) else 500

@app.route('/api/download_database')
def download_database():
    db_path = os.path.join(data_path, 'data', 'timeseries.db')
    return send_from_directory(os.path.dirname(db_path), os.path.basename(db_path), as_attachment=True)

@app.route('/api/global_time')
def get_global_time_api():
    try:
        db_module = get_backend_module('db')
        # start/end remain the original source clock for the header display.
        start, end = db_module['get_global_time']()
        payload = {'start': start, 'end': end}
        try:
            from backend.workspace_metadata import source_clock
            payload['source_time_basis'] = source_clock(DB_PATH)[2]
        except ValueError:
            pass

        # Chart samples are stored relative to the earliest sample. Expose
        # that range separately so the frontend never uses display timestamps
        # as a query interval (which would produce an empty chart).
        try:
            data_start = db_module['get_global_start_time']()
            data_end = db_module['get_global_end_time']()
            if (data_start is not None and data_end is not None and
                    float(data_start) < float(data_end)):
                payload.update({
                    'data_start': float(data_start),
                    'data_end': float(data_end),
                    'data_time_basis': 'relative_seconds'
                })
        except Exception as metadata_error:
            logger.warning("Unable to derive chart data range: %s", metadata_error)

        return jsonify(payload)
    except Exception as e:
        logger.error(f"Error fetching global time: {str(e)}")
        return jsonify({'error': str(e)}), 500

@app.get('/api/time_segment/clock')
@app.post('/api/time_segment/batch')
def iads_log_batch():
    from backend.workspace_metadata import source_clock,save_log_batch
    from backend.db import ensure_time_segments_table
    if (request.headers.get('Origin') not in (None,request.host_url.rstrip('/')) or
            request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none')):
        return jsonify(error='Cross-origin request denied'),403
    try:
        if request.method=='GET':
            start,end,basis=source_clock(DB_PATH)
            return jsonify(start=start,end=end,basis=basis,epoch=_dataset_workflow_epoch)
        payload=request.get_json(silent=True) or {}
        if type(payload.get('epoch')) is not int or payload['epoch']!=_dataset_workflow_epoch:
            return jsonify(error='Dataset changed. Reopen batch input.'),409
        return jsonify(save_log_batch(DB_PATH,payload.get('rows'),payload.get('color','#808080'),payload.get('chart_ids'),ensure_time_segments_table))
    except (ValueError,TypeError,OverflowError) as exc:
        return jsonify(error=str(exc)),400


@app.route('/api/workspace/descriptions', methods=['GET','POST'])
def workspace_descriptions():
    from backend.workspace_metadata import descriptions,apply_descriptions
    from backend.db import ensure_parameter_config_table
    if (request.headers.get('Origin') not in (None,request.host_url.rstrip('/')) or
            request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none')):
        return jsonify(error='Cross-origin request denied'),403
    try:
        if request.method=='GET':
            return jsonify(descriptions=descriptions(DB_PATH))
        payload=request.get_json(silent=True) or {}
        if type(payload.get('epoch')) is not int or payload['epoch']!=_dataset_workflow_epoch:
            return jsonify(error='Dataset changed before description restoration.'),409
        return jsonify(apply_descriptions(DB_PATH,payload.get('descriptions'),ensure_parameter_config_table))
    except (ValueError,TypeError) as exc:
        return jsonify(error=str(exc)),400


@app.route('/api/time_segment', methods=['POST'])
def api_save_time_segment():
    try:
        data = request.get_json(silent=True) or {}
        name = data.get('name')
        start = data.get('start')
        end = data.get('end')
        if not name or start is None or end is None:
            return jsonify({'error': 'Missing required fields'}), 400
        db_module = get_backend_module('db')
        result = db_module['save_time_segment'](name, float(start), float(end), data.get('color', '#808080'), data.get('chart_ids'), track_undo=data.get('track_undo') is True, description=data.get('description',''), test_condition=data.get('test_condition',''), irig_time=data.get('irig_time',''))
        return jsonify({'success': True, **result})
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        logger.error(f"Error saving time segment: {str(e)}")
        return jsonify({'error': str(e)}), 500

@app.route('/api/time_segment', methods=['GET'])
def api_get_time_segments():
    try:
        db_module = get_backend_module('db')
        segments = db_module['get_time_segments']()
        return jsonify(segments)
    except Exception as e:
        logger.error(f"Error fetching time segments: {str(e)}")
        return jsonify({'error': str(e)}), 500

@app.put('/api/time_segment/<int:segment_id>')
def api_modify_time_segment(segment_id):
    from backend.db import modify_time_segment
    if (request.headers.get('Origin') not in (None,request.host_url.rstrip('/')) or
            request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none')):
        return jsonify(error='Cross-origin request denied'),403
    try:
        data=request.get_json(silent=True) or {}
        result=modify_time_segment(segment_id,data.get('name'),float(data.get('start')),float(data.get('end')),
                                   data.get('color','#808080'),data.get('chart_ids'),track_undo=data.get('track_undo') is True, description=data.get('description',''), test_condition=data.get('test_condition',''), irig_time=data.get('irig_time',''))
        if result is None:return jsonify(error='Time Log not found'),404
        return jsonify(success=True,**result)
    except (ValueError,TypeError,OverflowError) as exc:
        return jsonify(error=str(exc)),400
    except Exception as exc:
        logger.exception('Time Log modification failed')
        return jsonify(error=str(exc)),500


@app.route('/api/time_segment/<int:segment_id>', methods=['DELETE'])
def api_delete_time_segment(segment_id):
    try:
        db_module = get_backend_module('db')
        success = db_module['delete_time_segment'](segment_id, track_undo=request.args.get('track_undo') == '1')
        if success:
            return jsonify({'success': True, 'message': 'Time Log deleted successfully', **(success if isinstance(success,dict) else {})})
        else:
            return jsonify({'error': 'Time Log not found'}), 404
    except Exception as e:
        logger.error(f"Error deleting time segment: {str(e)}")
        return jsonify({'error': str(e)}), 500

@app.route('/api/undo', methods=['POST'])
def api_undo():
    import ipaddress
    from backend.undo import undo_database_action
    try:
        if (not ipaddress.ip_address(request.remote_addr or '').is_loopback
                or request.host not in ('localhost:9840','127.0.0.1:9840','[::1]:9840')
                or request.headers.get('Origin') not in (None, request.host_url.rstrip('/'))
                or request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none')
                or request.headers.get('X-WaveLab-Undo') != '1'):
            return jsonify(error='Local WaveLab browser required.'),403
        payload=request.get_json(silent=True) or {}
        return jsonify(success=True, **undo_database_action(DB_PATH,payload.get('token')))
    except ValueError as exc:
        return jsonify(error=str(exc)),409
    except Exception as exc:
        logger.exception('Undo failed')
        return jsonify(error=str(exc)),500

@app.route('/api/bit_extractor', methods=['POST'])
def create_bit_extracted_parameter_api():
    """
    BIT Extractor를 사용하여 새로운 파라미터를 생성합니다.
    """
    try:
        data = request.get_json(silent=True) or {}
        source_parameter = data.get('source_parameter')
        lsb = data.get('lsb')
        msb = data.get('msb')
        data_format = data.get('data_format', '32bit')
        signed = data.get('signed')
        legacy_sign_bit_index = data.get('sign_bit_index')
        if signed is None:
            signed = legacy_sign_bit_index is not None
        if not isinstance(signed, bool):
            return jsonify({'error': 'signed must be true or false'}), 400
        lsb_scale = data.get('lsb_scale', 1.0)
        parameter_name = data.get('parameter_name')
        
        # 필수 파라미터 검증
        if not source_parameter or lsb is None or msb is None:
            return jsonify({'error': 'Missing required parameters: source_parameter, lsb, msb'}), 400
        if not parameter_name:
            return jsonify({'error': 'Missing parameter_name'}), 400
        
        # 데이터 포맷 검증
        if data_format not in ['32bit', '16bit']:
            return jsonify({'error': 'Invalid data format. Must be 32bit or 16bit'}), 400
        
        # 비트 인덱스 검증
        max_bits = 32 if data_format == '32bit' else 16
        if lsb < 0 or msb < 0 or lsb >= max_bits or msb >= max_bits:
            return jsonify({'error': f'Bit indices must be between 0 and {max_bits-1}'}), 400
        
        # Signed 모드는 MSB 다음 방향의 한 비트를 추가로 사용한다.
        if signed:
            direction = 1 if msb >= lsb else -1
            sign_bit_index = msb + direction
            if sign_bit_index < 0 or sign_bit_index >= max_bits:
                return jsonify({'error': (
                    f'Signed extraction requires one bit beyond MSB; '
                    f'calculated sign bit {sign_bit_index} is outside 0..{max_bits-1}'
                )}), 400
        else:
            sign_bit_index = None
        
        # LSB와 MSB의 순서는 자유롭게 허용 (역순 추출 지원)
        
        logger.info(f"Creating bit extracted parameter:")
        logger.info(f"  Source parameter: {source_parameter}")
        logger.info(f"  LSB: {lsb}, MSB: {msb}")
        logger.info(f"  Data format: {data_format}")
        logger.info(f"  Signed: {signed}, sign bit index: {sign_bit_index}")
        logger.info(f"  LSB scale: {lsb_scale}")
        logger.info(f"  Parameter name: {parameter_name}")
        
        # BIT Extractor 실행
        new_parameter_name, progress_info = get_backend_module('bit_extractor')['create_bit_extracted_parameter'](
            source_parameter=source_parameter,
            lsb=lsb,
            msb=msb,
            data_format=data_format,
            signed=signed,
            lsb_scale=lsb_scale,
            parameter_name=parameter_name
        )
        
        # BIT Extractor 정보 가져오기
        bit_info = get_backend_module('bit_extractor')['get_bit_extractor_info'](
            source_parameter=source_parameter,
            lsb=lsb,
            msb=msb,
            data_format=data_format,
            signed=signed,
            lsb_scale=lsb_scale
        )
        
        return jsonify({
            'success': True,
            'parameter_name': new_parameter_name,
            'bit_info': {
                'formula': bit_info['formula'],
                'description': bit_info['description'],
                'parameters': bit_info['parameters']
            },
            'progress': progress_info['progress_percentage'],
            'progress_info': progress_info,
            'data_info': {
                'total_points': progress_info['total_points'],
                'estimated_time_ms': progress_info['total_points'] * 0.1  # 데이터 포인트당 0.1ms 예상
            },
            'refresh_parameters': True  # 파라미터 리스트 갱신을 위한 플래그
        })
        
    except Exception as e:
        logger.error(f"Error creating bit extracted parameter: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/session_notes', methods=['GET'])
def get_session_notes():
    """Session Notes를 데이터베이스에서 가져옵니다."""
    try:
        import sqlite3
        db_path = os.path.join(data_path, 'data', 'timeseries.db')
        
        if not os.path.exists(db_path):
            return jsonify({'success': True, 'notes': ''})
        
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()
        
        # session_notes 테이블이 없으면 생성
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS session_notes (
                id INTEGER PRIMARY KEY,
                notes TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        ''')
        
        # 최신 Session Notes 가져오기
        cursor.execute('SELECT notes FROM session_notes ORDER BY updated_at DESC LIMIT 1')
        result = cursor.fetchone()
        
        conn.close()
        
        notes = result[0] if result else ''
        return jsonify({'success': True, 'notes': notes})
        
    except Exception as e:
        logger.error(f"Error getting session notes: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/session_notes', methods=['POST'])
def save_session_notes():
    """Session Notes를 데이터베이스에 저장합니다."""
    try:
        data = request.get_json(silent=True) or {}
        notes = data.get('notes', '')
        
        import sqlite3
        db_path = os.path.join(data_path, 'data', 'timeseries.db')
        
        if not os.path.exists(db_path):
            return jsonify({'error': 'Database not found'}), 404
        
        conn = sqlite3.connect(db_path)
        cursor = conn.cursor()
        
        # session_notes 테이블이 없으면 생성
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS session_notes (
                id INTEGER PRIMARY KEY,
                notes TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        ''')
        
        # 기존 Session Notes가 있으면 업데이트, 없으면 새로 생성
        cursor.execute('SELECT id FROM session_notes ORDER BY updated_at DESC LIMIT 1')
        result = cursor.fetchone()
        
        if result:
            # 기존 노트 업데이트
            cursor.execute('''
                UPDATE session_notes 
                SET notes = ?, updated_at = CURRENT_TIMESTAMP 
                WHERE id = ?
            ''', (notes, result[0]))
        else:
            # 새 노트 생성
            cursor.execute('''
                INSERT INTO session_notes (notes) VALUES (?)
            ''', (notes,))
        
        conn.commit()
        conn.close()
        
        return jsonify({'success': True})
        
    except Exception as e:
        logger.error(f"Error saving session notes: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/shutdown', methods=['POST'])
def shutdown_server():
    """서버를 종료합니다."""
    try:
        logger.info("Received shutdown request from client")
        
        # 새로운 스레드에서 종료를 처리하여 응답을 먼저 보낼 수 있도록 함
        def shutdown():
            time.sleep(0.5)  # 응답이 전송될 시간을 줌
            logger.info("Shutting down server...")
            
            # 정리 작업 수행
            try:
                cleanup_database()
                cleanup_upload_folder()
                logger.info("Cleanup completed")
            except Exception as e:
                logger.error(f"Error during cleanup: {str(e)}")
            
            # 강제 종료
            app.extensions['code_plotting_stop']()
            os._exit(0)
        
        import threading
        shutdown_thread = threading.Thread(target=shutdown)
        shutdown_thread.daemon = True
        shutdown_thread.start()
        
        return jsonify({'success': True, 'message': 'Server shutting down...'})
    except Exception as e:
        logger.error(f"Error during shutdown: {str(e)}")
        return jsonify({'error': str(e)}), 500

@app.route('/api/heartbeat', methods=['POST'])
def heartbeat():
    """클라이언트 연결 상태를 확인하는 heartbeat 엔드포인트"""
    global last_heartbeat_time
    try:
        data = request.json or {}
        client_id = data.get('client_id', 'unknown')
        last_heartbeat_time = time.time()
        logger.info(f"Heartbeat received from client: {client_id}")
        return jsonify({'success': True, 'timestamp': time.time()})
    except Exception as e:
        logger.error(f"Error in heartbeat: {str(e)}")
        return jsonify({'error': str(e)}), 500

def check_heartbeat():
    """Heartbeat 체크 함수 - 클라이언트 연결이 끊어졌는지 확인"""
    global last_heartbeat_time
    while True:
        try:
            current_time = time.time()
            if current_time - last_heartbeat_time > heartbeat_timeout:
                logger.warning(f"No heartbeat received for {heartbeat_timeout} seconds, shutting down server...")
                
                # 정리 작업 수행
                try:
                    cleanup_database()
                    cleanup_upload_folder()
                    logger.info("Cleanup completed before shutdown")
                except Exception as e:
                    logger.error(f"Error during cleanup: {str(e)}")
                
                # 강제 종료
                app.extensions['code_plotting_stop']()
                os._exit(0)
            
            time.sleep(heartbeat_check_interval)
        except Exception as e:
            logger.error(f"Error in heartbeat check: {str(e)}")
            time.sleep(heartbeat_check_interval)

# Heartbeat 체크 스레드 시작
import threading
heartbeat_thread = threading.Thread(target=check_heartbeat, daemon=True)
heartbeat_thread.start()

# Configuration 관련 API 엔드포인트들
@app.route('/api/config/upload', methods=['POST'])
def upload_config_file():
    """Configuration 파일을 업로드하고 파싱합니다."""
    db_module = None # Initialize to avoid unbound variable warning
    try:
        if 'file' not in request.files:
            return jsonify({'error': 'No file part'}), 400
        
        file = request.files['file']
        if not file.filename:
            return jsonify({'error': 'No selected file'}), 400
        
        # 파일 확장자 확인
        filename = secure_filename(file.filename)
        if not filename:
            return jsonify({'error': 'Invalid filename'}), 400
        file_ext = os.path.splitext(filename)[1].lower()
        if file_ext not in ['.json', '.csv']:
            return jsonify({'error': 'Unsupported file format. Use .json or .csv'}), 400
        
        # 파일 내용 읽기
        file_content = file.read().decode('utf-8')
        
        config_data = []
        
        if file_ext == '.json':
            # JSON 파일 파싱
            try:
                config_data = json.loads(file_content)
                if not isinstance(config_data, list):
                    return jsonify({'error': 'Invalid JSON format. Expected array of configuration objects'}), 400
                
                # 기존 형식을 새 형식으로 변환
                for config in config_data:
                    # 기존 필드가 있으면 새 필드로 변환
                    if 'limit_line_hi' in config:
                        config['line1'] = config.pop('limit_line_hi', '')
                        config['line1_color'] = '#FF0000'
                    if 'limit_line_lo' in config:
                        config['line2'] = config.pop('limit_line_lo', '')
                        config['line2_color'] = '#00FF00'
                    
                    # 새 필드들이 없으면 기본값 설정
                    if 'line1' not in config:
                        config['line1'] = ''
                        config['line1_color'] = '#FF0000'
                    if 'line2' not in config:
                        config['line2'] = ''
                        config['line2_color'] = '#00FF00'
                    if 'line3' not in config:
                        config['line3'] = ''
                        config['line3_color'] = '#0000FF'
                    if 'line4' not in config:
                        config['line4'] = ''
                        config['line4_color'] = '#FFFF00'
                    if 'line5' not in config:
                        config['line5'] = ''
                        config['line5_color'] = '#FF00FF'
                    if 'line6' not in config:
                        config['line6'] = ''
                        config['line6_color'] = '#00FFFF'
                    
                    # lo, hi 순서 변경
                    if 'hi' in config and 'lo' in config:
                        # 순서만 변경 (값은 그대로)
                        pass
                    elif 'hi' in config:
                        config['lo'] = ''
                    elif 'lo' in config:
                        config['hi'] = ''
                    else:
                        config['lo'] = ''
                        config['hi'] = ''
                        
            except json.JSONDecodeError as e:
                return jsonify({'error': f'Invalid JSON format: {str(e)}'}), 400
                
        elif file_ext == '.csv':
            # CSV 파일 파싱
            try:
                import csv
                import io
                
                csv_file = io.StringIO(file_content)
                csv_reader = csv.DictReader(csv_file)
                
                for row in csv_reader:
                    config_row = {
                        'parameter_name': row.get('Parameter Name', ''),
                        'description': row.get('Description', ''),
                        'type': row.get('Type', 'Raw'),
                        'formula': row.get('Formula', ''),
                        'custom_py': row.get('Custom (.py)', ''),
                        'hi': row.get('Hi', ''),
                        'lo': row.get('Lo', ''),
                        'limit_line_hi': row.get('Limit Line (Hi)', ''),
                        'limit_line_lo': row.get('Limit Line (Lo)', '')
                    }
                    config_data.append(config_row)
                    
            except Exception as e:
                return jsonify({'error': f'Error parsing CSV file: {str(e)}'}), 400
        
        # Config 파일의 파라미터 이름들 추출
        config_parameters = [config.get('parameter_name', '') for config in config_data if config.get('parameter_name')]
        
        # Database의 파라미터 목록 가져오기
        db_module = get_backend_module('db')
        db_parameters = db_module['get_parameters']()
        
        # Database에 있지만 Config 파일에 없는 파라미터들 찾기
        missing_parameters = [param for param in db_parameters if param not in config_parameters]
        
        # 누락된 파라미터들을 Config 데이터에 추가
        for param in missing_parameters:
            config_data.append({
                'parameter_name': param,
                'description': '',
                'type': 'Raw',
                'formula': '',
                'custom_py': '',
                'lo': '',
                'hi': '',
                'line1': '',
                'line1_color': '#FF0000',
                'line2': '',
                'line2_color': '#00FF00',
                'line3': '',
                'line3_color': '#0000FF',
                'line4': '',
                'line4_color': '#FFFF00',
                'line5': '',
                'line5_color': '#FF00FF',
                'line6': '',
                'line6_color': '#00FFFF'
            })
        
        logger.info(f"Successfully parsed config file with {len(config_data)} parameters")
        logger.info(f"Config file had {len(config_parameters)} parameters, added {len(missing_parameters)} missing parameters from database")
        
        return jsonify({
            'config_data': config_data,
            'config_parameters': config_parameters,
            'db_parameters': db_parameters,
            'missing_parameters': missing_parameters
        })
        
    except Exception as e:
        logger.error(f"Error uploading config file: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/config/save', methods=['POST'])
def save_config_file():
    """Configuration 데이터를 파일로 저장합니다."""
    try:
        data = request.get_json(silent=True)
        if not data or 'config_data' not in data:
            return jsonify({'error': 'No configuration data provided'}), 400
        
        config_data = data['config_data']
        if not isinstance(config_data, list):
            return jsonify({'error': 'Invalid configuration data format'}), 400
        
        # 사용자가 지정한 파일명 또는 기본 파일명 사용
        custom_filename = data.get('filename', '')
        if custom_filename:
            # 파일명에 .json 확장자가 없으면 추가
            if not custom_filename.endswith('.json'):
                custom_filename += '.json'
            filename = custom_filename
        else:
            # 기본 파일명 생성 (현재 시간 기준)
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            filename = f'config_{timestamp}.json'
        
        filepath = os.path.join(data_path, 'data', filename)
        
        # JSON 파일로 저장
        with open(filepath, 'w', encoding='utf-8') as f:
            json.dump(config_data, f, indent=2, ensure_ascii=False)
        
        logger.info(f"Configuration saved to: {filepath}")
        logger.info(f"Application path: {application_path}")
        logger.info(f"Data folder: {os.path.join(data_path, 'data')}")
        return jsonify({'success': True, 'filename': filename, 'filepath': filepath})
        
    except Exception as e:
        logger.error(f"Error saving config file: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/config/apply', methods=['POST'])
def apply_config():
    from backend.configuration import apply_configuration
    try:
        payload = request.get_json(silent=True) or {}
        result = apply_configuration(payload.get('config_data'), payload.get('alignment', 'linear'),
                                     get_parameters, load_parameter_config, save_parameter_config, derived_channel)
        return jsonify(result), 200 if result['success'] else 422
    except ValueError as exc:
        return jsonify(success=False, error=str(exc)), 400
    except Exception as exc:
        logger.exception("Configuration apply failed")
        return jsonify(success=False, error=str(exc)), 500

@app.before_request
def guard_mrl_requests():
    if request.path.startswith('/api/mrl/'):
        if (request.headers.get('Origin') not in (None,request.host_url.rstrip('/'))
                or request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none')):
            return jsonify(error='Cross-origin request denied'),403
        if request.content_length is not None and request.content_length>26*1024*1024:
            return jsonify(error='MRL file exceeds size limit'),413


@app.post('/api/mrl/inspect')
@app.post('/api/mrl/convert')
def mrl_workbook():
    from backend.mrl import inspect_workbook,convert_workbook,MAX_FILE
    try:
        import json
        f=request.files.get('file')
        if f is None or not (f.filename or '').lower().endswith('.xlsx'):
            raise ValueError('XLSX 파일을 선택하세요.')
        raw=f.stream.read(MAX_FILE+1)
        if request.path.endswith('/inspect'):
            return jsonify(sheets=inspect_workbook(raw))
        return jsonify(rows=convert_workbook(raw,json.loads(request.form.get('mappings','[]')),keep_duplicates=True))
    except Exception as exc:
        return jsonify(error=str(exc)),400


@app.get('/api/mrl/library')
def parameter_library():
    from backend.workspace_metadata import descriptions
    from backend.db import ensure_parameter_config_table
    try:
        ensure_parameter_config_table()
        return jsonify(rows=descriptions(DB_PATH,include_empty=True),epoch=_dataset_workflow_epoch)
    except Exception as exc:
        logger.exception('Parameter Library load failed')
        return jsonify(error=str(exc)),400


@app.post('/api/mrl/preview')
def mrl_preview():
    from backend.mrl import review_file
    try:
        payload=request.get_json(silent=True) or {}
        return jsonify(**review_file(DB_PATH,payload.get('rows'),payload.get('first_separator_equivalent',True),payload.get('all_separators',True)),epoch=_dataset_workflow_epoch)
    except (ValueError,TypeError) as exc:
        return jsonify(error=str(exc)),400


@app.post('/api/mrl/apply')
def mrl_apply():
    from backend.mrl import apply_descriptions
    from backend.db import ensure_parameter_config_table
    try:
        payload=request.get_json(silent=True) or {}
        if 'epoch' in payload and payload['epoch']!=_dataset_workflow_epoch:
            return jsonify(error='Dataset changed; preview again.'),409
        return jsonify(apply_descriptions(DB_PATH,payload.get('rows'),ensure_parameter_config_table,payload.get('first_separator_equivalent',True),payload.get('all_separators',True)))
    except Exception as exc:
        return jsonify(error=str(exc)),400


@app.route('/api/config/load', methods=['GET'])
def load_config():
    """현재 적용된 Configuration을 로드합니다."""
    db_module = None # Initialize to avoid unbound variable warning
    try:
        db_module = get_backend_module('db')
        config_data = db_module['load_parameter_config']()
        
        logger.info(f"Loaded configuration for {len(config_data)} parameters")
        return jsonify({'config_data': config_data})
        
    except Exception as e:
        logger.error(f"Error loading config: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/config/export_csv', methods=['POST'])
def export_config_csv():
    """Configuration을 CSV 파일로 내보냅니다."""
    try:
        data = request.get_json(silent=True) or {}
        config_data = data.get('config_data', [])
        
        if not config_data:
            return jsonify({'error': 'No configuration data to export'}), 400
        
        # CSV 헤더 정의
        headers = [
            'parameter_name', 'description', 'type', 'formula', 'custom_py',
            'lo', 'hi', 'line1', 'line2', 'line3', 'line4', 'line5', 'line6'
        ]
        
        # CSV 데이터 생성
        csv_data = []
        csv_data.append(','.join(headers))  # 헤더 추가
        
        for config in config_data:
            row = []
            for header in headers:
                value = config.get(header, '')
                # CSV에서 쉼표와 따옴표 처리
                if ',' in str(value) or '"' in str(value) or '\n' in str(value):
                    value = f'"{str(value).replace('"', '""')}"'
                row.append(str(value))
            csv_data.append(','.join(row))
        
        csv_content = '\n'.join(csv_data)
        
        # 파일명 생성 (현재 시간 포함)
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        filename = f'parameter_config_{timestamp}.csv'
        
        # 파일 저장
        file_path = os.path.join(app.config['UPLOAD_FOLDER'], filename)
        with open(file_path, 'w', encoding='utf-8') as f:
            f.write(csv_content)
        
        logger.info(f"Exported configuration to CSV: {file_path}")
        
        return jsonify({
            'success': True,
            'message': 'Configuration exported to CSV successfully',
            'filename': filename,
            'file_path': file_path
        })
        
    except Exception as e:
        logger.error(f"Error exporting config to CSV: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/api/config/import_csv', methods=['POST'])
def import_config_csv():
    """CSV 파일에서 Configuration을 가져옵니다."""
    db_module = None # Initialize to avoid unbound variable warning
    try:
        if 'file' not in request.files:
            return jsonify({'error': 'No file uploaded'}), 400
        
        file = request.files['file']
        if not file.filename:
            return jsonify({'error': 'No file selected'}), 400
        
        filename = file.filename
        if not filename.endswith('.csv'):
            return jsonify({'error': 'File must be a CSV file'}), 400
        
        # 파일 내용을 바이트로 읽기
        file_bytes = file.read()
        
        # 여러 인코딩을 시도하여 CSV 파일 읽기
        encodings_to_try = ['utf-8', 'cp949', 'euc-kr', 'utf-8-sig', 'latin-1']
        csv_content = None
        
        for encoding in encodings_to_try:
            try:
                csv_content = file_bytes.decode(encoding)
                logger.info(f"Successfully decoded CSV file with encoding: {encoding}")
                break
            except UnicodeDecodeError as e:
                logger.warning(f"Failed to decode with {encoding}: {str(e)}")
                continue
        
        if csv_content is None:
            return jsonify({'error': 'Failed to decode CSV file. Please ensure the file is saved with UTF-8 encoding.'}), 400
        
        lines = csv_content.strip().split('\n')
        
        if len(lines) < 2:  # 헤더 + 최소 1개 데이터 행
            return jsonify({'error': 'CSV file must have at least header and one data row'}), 400
        
        # 헤더 파싱
        headers = [h.strip() for h in lines[0].split(',')]
        
        # 데이터 행 파싱
        config_data = []
        for line in lines[1:]:
            if not line.strip():
                continue
                
            # CSV 파싱 (쉼표와 따옴표 처리)
            values = []
            current_value = ''
            in_quotes = False
            
            for char in line:
                if char == '"':
                    in_quotes = not in_quotes
                elif char == ',' and not in_quotes:
                    values.append(current_value.strip())
                    current_value = ''
                else:
                    current_value += char
            
            values.append(current_value.strip())  # 마지막 값
            
            # 헤더와 값 매칭
            if len(values) >= len(headers):
                config = {}
                for i, header in enumerate(headers):
                    config[header] = values[i] if i < len(values) else ''
                config_data.append(config)
        
        # 데이터베이스 파라미터와 비교
        db_module = get_backend_module('db')
        db_parameters = db_module['get_parameters']()
        
        # CSV에 있는 파라미터 목록
        csv_parameters = [config.get('parameter_name', '') for config in config_data if config.get('parameter_name')]
        
        # CSV에 없지만 DB에 있는 파라미터 (누락된 파라미터)
        missing_parameters = [param for param in db_parameters if param not in csv_parameters]
        
        # CSV에 있지만 DB에 없는 파라미터 (Not in DB)
        not_in_db_parameters = [param for param in csv_parameters if param not in db_parameters]
        
        # 누락된 파라미터를 config_data에 추가
        for param in missing_parameters:
            config_data.append({
                'parameter_name': param,
                'description': '',
                'type': 'Raw',
                'formula': '',
                'custom_py': '',
                'lo': '',
                'hi': '',
                'line1': '',
                'line1_color': '#FF0000',
                'line2': '',
                'line2_color': '#00FF00',
                'line3': '',
                'line3_color': '#0000FF',
                'line4': '',
                'line4_color': '#FFFF00',
                'line5': '',
                'line5_color': '#FF00FF',
                'line6': '',
                'line6_color': '#00FFFF'
            })
        
        logger.info(f"Imported configuration from CSV: {len(config_data)} parameters")
        logger.info(f"Missing parameters from DB: {len(missing_parameters)}")
        logger.info(f"Parameters not in DB: {len(not_in_db_parameters)}")
        
        return jsonify({
            'success': True,
            'message': f'Configuration imported from CSV: {len(config_data)} parameters',
            'config_data': config_data,
            'missing_parameters': missing_parameters,
            'not_in_db_parameters': not_in_db_parameters,
            'config_parameters': csv_parameters,
            'db_parameters': db_parameters
        })
        
    except Exception as e:
        logger.error(f"Error importing config from CSV: {str(e)}")
        logger.error(traceback.format_exc())
        return jsonify({'error': str(e)}), 500

@app.route('/uploads/<filename>')
def download_file(filename):
    """업로드된 파일을 다운로드합니다."""
    try:
        return send_from_directory(app.config['UPLOAD_FOLDER'], filename, as_attachment=True)
    except Exception as e:
        logger.error(f"Error downloading file {filename}: {str(e)}")
        return jsonify({'error': 'File not found'}), 404

def open_browser():
    webbrowser.open('http://127.0.0.1:9840/')

def extract_parameters_from_custom_py(custom_py_content, available_params):
    """
    Custom .py 파일 내용에서 사용된 파라미터를 추출합니다.
    """
    try:
        # Python 키워드와 함수명 제외
        python_keywords = {'and', 'as', 'assert', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield', 'True', 'False', 'None'}
        common_functions = {'result', 'np', 'mean', 'std', 'min', 'max', 'sum', 'len', 'abs', 'round', 'int', 'float', 'str', 'list', 'dict', 'set', 'tuple', 'range', 'enumerate', 'zip', 'map', 'filter', 'sorted', 'reversed', 'any', 'all', 'print', 'input', 'open', 'close', 'read', 'write', 'append', 'extend', 'insert', 'remove', 'pop', 'clear', 'copy', 'count', 'index', 'reverse', 'sort', 'keys', 'values', 'items', 'get', 'update', 'setdefault', 'popitem', 'clear', 'copy', 'fromkeys', 'add', 'discard', 'union', 'intersection', 'difference', 'symmetric_difference', 'issubset', 'issuperset', 'isdisjoint'}
        
        # 변수명 패턴으로 추출 (단, 키워드나 함수명 제외)
        all_matches = re.findall(r'\b([a-zA-Z_][a-zA-Z0-9_]*)\b', custom_py_content)
        used_params = []
        
        for match in all_matches:
            if (match not in python_keywords and 
                match not in common_functions and 
                not match.startswith('__') and  # 내장 속성 제외
                match in available_params):  # 사용 가능한 파라미터만
                used_params.append(match)
        
        # 중복 제거
        return list(set(used_params))
        
    except Exception as e:
        logger.error(f"Error extracting parameters from custom .py: {str(e)}")
        return []

if __name__ == '__main__':
    # Generate once in a source checkout. Frozen builds already bundle the
    # prepared images; never run the upscaler on a deployment PC.
    if not getattr(sys, 'frozen', False):
        try:
            from backend.startup_assets import ensure_startup_assets
            if ensure_startup_assets(os.path.join(static_folder, 'images')):
                logger.info("Prepared high-resolution startup assets.")
        except Exception:
            logger.warning("Startup HD preparation failed; using original assets if necessary.", exc_info=True)
    # 데이터베이스 초기화를 앱 시작 시점에 수행 (필수 초기화)
    initialize_database()
    if os.environ.get('WAVELAB_NO_BROWSER') != '1':
        Timer(1, open_browser).start()
    try:
        app.run(debug=False, port=9840)  # 배포 시에는 debug=False로 설정, 포트 9840으로 변경
    finally:
        # 프로그램 종료 시 cleanup 실행
        cleanup_database()
        cleanup_upload_folder() 
