"""
🌱 SmartHill Crop Prediction API
Flask service that loads the trained ML models into memory and serves predictions.
Endpoint: POST /predict
Body:    { N, P, K, temperature, humidity, ph }
"""

import os
import sys
import joblib
import numpy as np
import pandas as pd
from flask import Flask, jsonify, request
from flask_cors import CORS

app = Flask(__name__)
CORS(app)

# ============================================================
# LOAD & CACHE MODELS IN MEMORY
# ============================================================
BASE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_FEATURES = ['N', 'P', 'K', 'temperature', 'humidity', 'ph']
MODEL_FILES = {
    'RandomForest': 'randomforest_model.pkl',
    'ExtraTrees':   'extratrees_model.pkl',
    'XGBoost':      'xgboost_model.pkl',
}


def load_artifacts():
    model_path = os.path.join(BASE, 'best_model.pkl')
    le_path = os.path.join(BASE, 'label_encoder.pkl')
    meta_path = os.path.join(BASE, 'model_meta.pkl')

    if not all(os.path.exists(p) for p in (model_path, le_path, meta_path)):
        print("❌ Model artifacts missing! Run: python train_model.py", file=sys.stderr)
        return None, None, None, DEFAULT_FEATURES, {}

    best = joblib.load(model_path)
    label_enc = joblib.load(le_path)
    metadata = joblib.load(meta_path)
    features = list(metadata.get('features', DEFAULT_FEATURES))

    # Cache all individual models once at startup to avoid disk I/O per request
    cached = {}
    for name, fname in MODEL_FILES.items():
        if name == metadata.get('name'):
            cached[name] = best
            continue
        fpath = os.path.join(BASE, fname)
        if os.path.exists(fpath):
            cached[name] = joblib.load(fpath)

    print(
        f"✅ Model loaded: {metadata['name']} "
        f"(accuracy: {metadata['accuracy']*100:.2f}%, features: {features})"
    )
    print(f"📦 Cached models in memory: {', '.join(cached.keys())}")
    return best, label_enc, metadata, features, cached


model, le, meta, FEATURES, cached_models = load_artifacts()
CROP_CLASSES = le.classes_ if le is not None else []

# ============================================================
# CROP INFO MAP  (emoji + tips returned to the app)
# ============================================================
DEFAULT_CROP_INFO = {'emoji': '🌱', 'season': 'N/A', 'tip': ''}
CROP_INFO = {
    'rice':        {'emoji': '🌾', 'season': 'Kharif',  'tip': 'Needs flooded fields and high humidity.'},
    'maize':       {'emoji': '🌽', 'season': 'Kharif',  'tip': 'Grows best with moderate rain and warm weather.'},
    'chickpea':    {'emoji': '🫘', 'season': 'Rabi',    'tip': 'Drought tolerant, prefers cool dry climate.'},
    'kidneybeans': {'emoji': '🫘', 'season': 'Kharif',  'tip': 'Needs well-drained loamy soil.'},
    'pigeonpeas':  {'emoji': '🌿', 'season': 'Kharif',  'tip': 'Drought resistant legume.'},
    'mothbeans':   {'emoji': '🌿', 'season': 'Kharif',  'tip': 'Very drought tolerant, sandy soils.'},
    'mungbean':    {'emoji': '🌿', 'season': 'Kharif',  'tip': 'Short duration, high protein crop.'},
    'blackgram':   {'emoji': '🌿', 'season': 'Kharif',  'tip': 'Thrives in hot and humid climates.'},
    'lentil':      {'emoji': '🫘', 'season': 'Rabi',    'tip': 'Cool-season crop, shallow roots.'},
    'pomegranate': {'emoji': '🍎', 'season': 'Annual',  'tip': 'Drought tolerant once established.'},
    'banana':      {'emoji': '🍌', 'season': 'Annual',  'tip': 'High water needs, tropical crop.'},
    'mango':       {'emoji': '🥭', 'season': 'Annual',  'tip': 'Prefers hot dry weather during flowering.'},
    'grapes':      {'emoji': '🍇', 'season': 'Annual',  'tip': 'Needs well-drained soils and plenty of sun.'},
    'watermelon':  {'emoji': '🍉', 'season': 'Summer',  'tip': 'High water needs, warm sandy soil.'},
    'muskmelon':   {'emoji': '🍈', 'season': 'Summer',  'tip': 'Prefers hot dry climate with irrigation.'},
    'apple':       {'emoji': '🍎', 'season': 'Annual',  'tip': 'Requires cold winters for dormancy.'},
    'orange':      {'emoji': '🍊', 'season': 'Annual',  'tip': 'Subtropical tree, needs mild winters.'},
    'papaya':      {'emoji': '🍈', 'season': 'Annual',  'tip': 'Tropical fruit, very sensitive to frost.'},
    'coconut':     {'emoji': '🥥', 'season': 'Annual',  'tip': 'Coastal crop needing high humidity.'},
    'cotton':      {'emoji': '🪴', 'season': 'Kharif',  'tip': 'Needs warm climate and well-drained soil.'},
    'jute':        {'emoji': '🌿', 'season': 'Kharif',  'tip': 'Grows in warm and humid conditions.'},
    'coffee':      {'emoji': '☕', 'season': 'Annual',  'tip': 'Shade grown, needs high altitude.'},
    # zenodo extras
    'pepper':      {'emoji': '🌶️', 'season': 'Kharif',  'tip': 'Needs well-drained fertile soil.'},
    'soybean':     {'emoji': '🫘', 'season': 'Kharif',  'tip': 'Nitrogen-fixing legume.'},
    'beans':       {'emoji': '🫘', 'season': 'Kharif',  'tip': 'Rich in protein, needs moderate water.'},
    'guineacorn':  {'emoji': '🌾', 'season': 'Kharif',  'tip': 'Drought tolerant cereal grain.'},
    'cassava':     {'emoji': '🍠', 'season': 'Annual',  'tip': 'Drought tolerant root crop.'},
    'tomatoes':    {'emoji': '🍅', 'season': 'Annual',  'tip': 'Warm season crop, needs staking.'},
    'yam':         {'emoji': '🍠', 'season': 'Annual',  'tip': 'Tropical tuber, needs rich organic soil.'},
}


# ============================================================
# SHARED INPUT PARSER
# ============================================================
def parse_features(data):
    """Validate JSON payload and return a single-row DataFrame matching training columns."""
    if not isinstance(data, dict):
        return None, (jsonify({'success': False, 'error': 'Invalid JSON payload'}), 400)

    missing = [f for f in FEATURES if f not in data or data[f] == '' or data[f] is None]
    if missing:
        return None, (jsonify({'success': False, 'error': f"Missing fields: {', '.join(missing)}"}), 400)

    try:
        values = {f: [float(data[f])] for f in FEATURES}
    except (ValueError, TypeError) as e:
        return None, (jsonify({'success': False, 'error': f"Invalid numeric value: {e}"}), 400)

    return pd.DataFrame(values, columns=FEATURES), None


# ============================================================
# ROUTES
# ============================================================
@app.route('/health', methods=['GET'])
def health():
    if model is None:
        return jsonify({'status': 'error', 'message': 'Model not loaded. Run train_model.py first.'}), 500
    return jsonify({
        'status': 'ok',
        'model': meta['name'],
        'accuracy': f"{meta['accuracy']*100:.2f}%",
        'features': FEATURES,
        'cached_models': list(cached_models.keys()),
        'crops': list(CROP_CLASSES),
    })


@app.route('/predict', methods=['POST'])
def predict():
    if model is None:
        return jsonify({'success': False, 'error': 'Model not loaded. Run train_model.py first.'}), 500

    data = request.get_json(silent=True)
    features_df, err_resp = parse_features(data)
    if err_resp is not None:
        return err_resp

    pred_proba = model.predict_proba(features_df)[0]
    top3_idx = np.argsort(pred_proba)[::-1][:3]
    best_idx = int(top3_idx[0])

    crop_name = str(CROP_CLASSES[best_idx])
    confidence = round(float(pred_proba[best_idx]) * 100, 2)
    info = CROP_INFO.get(crop_name, DEFAULT_CROP_INFO)

    alternatives = [
        {'crop': str(CROP_CLASSES[i]), 'confidence': round(float(pred_proba[i]) * 100, 1)}
        for i in top3_idx
    ]

    return jsonify({
        'success': True,
        'crop': crop_name,
        'emoji': info['emoji'],
        'season': info['season'],
        'tip': info['tip'],
        'confidence': confidence,
        'model_used': meta['name'],
        'alternatives': alternatives,
    })


@app.route('/predict-all-models', methods=['POST'])
def predict_all():
    """Compare predictions across all cached models without reloading from disk."""
    if not cached_models:
        return jsonify({'success': False, 'error': 'Models not loaded. Run train_model.py first.'}), 500

    data = request.get_json(silent=True)
    features_df, err_resp = parse_features(data)
    if err_resp is not None:
        return err_resp

    results = {}
    for name, m in cached_models.items():
        proba = m.predict_proba(features_df)[0]
        idx = int(np.argmax(proba))
        results[name] = {
            'crop': str(CROP_CLASSES[idx]),
            'confidence': round(float(proba[idx]) * 100, 2),
        }

    return jsonify({'success': True, 'results': results})


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5001))
    print(f"🚀 SmartHill ML Service starting on http://0.0.0.0:{port}")
    app.run(host='0.0.0.0', port=port, debug=False)
