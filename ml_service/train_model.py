import os
import time
import joblib
import numpy as np
import pandas as pd
import xgboost as xgb
from sklearn.ensemble import ExtraTreesClassifier, RandomForestClassifier
from sklearn.metrics import accuracy_score, classification_report
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.preprocessing import LabelEncoder

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATASET_PATH = os.path.join(BASE_DIR, 'crop_dataset.csv')
REQUIRED_FEATURES = ['N', 'P', 'K', 'temperature', 'humidity', 'ph']
TARGET_COL = 'label'
RANDOM_STATE = 42
TEST_SIZE = 0.2
CV_SPLITS = 5
JOBLIB_COMPRESS = 3


def load_or_create_dataset():
    """Load crop_dataset.csv using only REQUIRED_FEATURES + TARGET_COL (excludes rainfall)."""
    if os.path.exists(DATASET_PATH):
        print(f"📂 Loading dataset from: {DATASET_PATH}")
        df = pd.read_csv(DATASET_PATH)
        missing_cols = [c for c in REQUIRED_FEATURES + [TARGET_COL] if c not in df.columns]
        if missing_cols:
            raise ValueError(f"Dataset missing required columns: {missing_cols}")
        dropped = [c for c in df.columns if c not in REQUIRED_FEATURES + [TARGET_COL]]
        if dropped:
            print(f"🧹 Excluding unused columns: {', '.join(dropped)}")
        df = df[REQUIRED_FEATURES + [TARGET_COL]].dropna().reset_index(drop=True)
        return df

    print("⚠️  crop_dataset.csv not found. Generating synthetic dataset fallback...")
    rng = np.random.default_rng(RANDOM_STATE)

    crops = {
        'rice':        {'N': (60, 100), 'P': (40, 60),  'K': (35, 50),  'temp': (20, 27), 'hum': (80, 90), 'ph': (5.5, 6.5)},
        'maize':       {'N': (75, 110), 'P': (45, 70),  'K': (35, 50),  'temp': (18, 27), 'hum': (55, 75), 'ph': (5.5, 7.0)},
        'chickpea':    {'N': (35, 65),  'P': (55, 80),  'K': (70, 100), 'temp': (15, 23), 'hum': (14, 25), 'ph': (6.0, 7.5)},
        'kidneybeans': {'N': (15, 35),  'P': (55, 80),  'K': (15, 30),  'temp': (15, 22), 'hum': (18, 25), 'ph': (5.5, 6.5)},
        'pigeonpeas':  {'N': (15, 35),  'P': (55, 80),  'K': (55, 80),  'temp': (22, 30), 'hum': (40, 65), 'ph': (5.5, 6.5)},
        'mothbeans':   {'N': (15, 35),  'P': (40, 60),  'K': (15, 30),  'temp': (24, 32), 'hum': (40, 55), 'ph': (3.5, 5.5)},
        'mungbean':    {'N': (15, 35),  'P': (40, 60),  'K': (15, 30),  'temp': (25, 35), 'hum': (75, 90), 'ph': (6.0, 7.5)},
        'blackgram':   {'N': (35, 55),  'P': (55, 75),  'K': (15, 30),  'temp': (25, 35), 'hum': (60, 75), 'ph': (5.5, 7.5)},
        'lentil':      {'N': (15, 35),  'P': (55, 75),  'K': (15, 25),  'temp': (15, 25), 'hum': (55, 70), 'ph': (6.0, 7.5)},
        'pomegranate': {'N': (15, 35),  'P': (40, 55),  'K': (35, 50),  'temp': (18, 25), 'hum': (85, 95), 'ph': (5.5, 7.5)},
        'banana':      {'N': (95, 120), 'P': (70, 100), 'K': (45, 60),  'temp': (25, 35), 'hum': (75, 90), 'ph': (5.5, 6.5)},
        'mango':       {'N': (15, 35),  'P': (15, 35),  'K': (15, 35),  'temp': (25, 35), 'hum': (45, 55), 'ph': (5.5, 7.5)},
        'grapes':      {'N': (20, 40),  'P': (120, 145),'K': (195, 230),'temp': (8, 17),  'hum': (80, 95), 'ph': (5.5, 6.5)},
        'watermelon':  {'N': (95, 115), 'P': (10, 20),  'K': (45, 55),  'temp': (24, 30), 'hum': (80, 95), 'ph': (6.0, 7.0)},
        'muskmelon':   {'N': (95, 115), 'P': (10, 20),  'K': (45, 55),  'temp': (25, 35), 'hum': (90, 100),'ph': (6.5, 7.5)},
        'apple':       {'N': (0, 20),   'P': (120, 145),'K': (195, 230),'temp': (20, 28), 'hum': (88, 100),'ph': (5.5, 6.5)},
        'orange':      {'N': (0, 20),   'P': (5, 20),   'K': (5, 15),   'temp': (10, 20), 'hum': (90, 100),'ph': (6.0, 7.5)},
        'papaya':      {'N': (45, 65),  'P': (40, 65),  'K': (40, 55),  'temp': (32, 44), 'hum': (88, 100),'ph': (6.5, 7.5)},
        'coconut':     {'N': (18, 35),  'P': (5, 25),   'K': (25, 45),  'temp': (25, 35), 'hum': (82, 100),'ph': (5.0, 6.5)},
        'cotton':      {'N': (108, 140),'P': (35, 55),  'K': (165, 200),'temp': (23, 30), 'hum': (75, 85), 'ph': (6.0, 7.5)},
        'jute':        {'N': (68, 95),  'P': (40, 65),  'K': (35, 55),  'temp': (22, 30), 'hum': (65, 90), 'ph': (6.5, 7.5)},
        'coffee':      {'N': (95, 115), 'P': (15, 35),  'K': (25, 40),  'temp': (22, 29), 'hum': (52, 70), 'ph': (6.0, 6.9)},
    }

    samples_per_crop = 100
    rows = [
        {
            'N':           round(rng.uniform(*ranges['N']), 2),
            'P':           round(rng.uniform(*ranges['P']), 2),
            'K':           round(rng.uniform(*ranges['K']), 2),
            'temperature': round(rng.uniform(*ranges['temp']), 2),
            'humidity':    round(rng.uniform(*ranges['hum']), 2),
            'ph':          round(rng.uniform(*ranges['ph']), 2),
            'label':       crop,
        }
        for crop, ranges in crops.items()
        for _ in range(samples_per_crop)
    ]

    df = pd.DataFrame(rows).sample(frac=1, random_state=RANDOM_STATE).reset_index(drop=True)
    df.to_csv(DATASET_PATH, index=False)
    print("✅ Synthetic fallback dataset saved: crop_dataset.csv")
    return df


def build_models():
    """Return candidate tree-based classifiers."""
    return {
        'RandomForest': RandomForestClassifier(
            n_estimators=200,
            max_depth=None,
            min_samples_split=2,
            random_state=RANDOM_STATE,
            n_jobs=-1,
        ),
        'ExtraTrees': ExtraTreesClassifier(
            n_estimators=200,
            random_state=RANDOM_STATE,
            n_jobs=-1,
        ),
        'XGBoost': xgb.XGBClassifier(
            n_estimators=200,
            max_depth=6,
            learning_rate=0.1,
            eval_metric='mlogloss',
            tree_method='hist',
            random_state=RANDOM_STATE,
            n_jobs=-1,
        ),
    }


def save_artifact(obj, filename):
    path = os.path.join(BASE_DIR, filename)
    joblib.dump(obj, path, compress=JOBLIB_COMPRESS)
    size_mb = os.path.getsize(path) / (1024 * 1024)
    return path, size_mb


def main():
    print("🌱 Starting Crop Prediction Model Training (without rainfall)...")
    print("=" * 60)

    df = load_or_create_dataset()
    print(f"📊 Dataset shape: {df.shape}")
    print(f"🧪 Features ({len(REQUIRED_FEATURES)}): {', '.join(REQUIRED_FEATURES)}")
    print(f"🌾 Crops ({df[TARGET_COL].nunique()}): {', '.join(sorted(df[TARGET_COL].unique()))}")
    print(f"\n{df.head()}\n")

    # Encode target labels
    le = LabelEncoder()
    y = le.fit_transform(df[TARGET_COL])
    X = df[REQUIRED_FEATURES]

    _, le_mb = save_artifact(le, 'label_encoder.pkl')
    print(f"✅ Label Encoder saved: label_encoder.pkl ({le_mb:.3f} MB)")

    # Stratified train / test split
    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=TEST_SIZE, random_state=RANDOM_STATE, stratify=y
    )
    print(f"\n📦 Train size: {len(X_train)}  |  Test size: {len(X_test)}")

    cv = StratifiedKFold(n_splits=CV_SPLITS, shuffle=True, random_state=RANDOM_STATE)
    models = build_models()
    results = {}

    print("\n🏋️  Training & cross-validating models...")
    for name, model in models.items():
        t0 = time.perf_counter()
        cv_scores = cross_val_score(model, X_train, y_train, cv=cv, scoring='accuracy', n_jobs=-1)
        model.fit(X_train, y_train)
        y_pred = model.predict(X_test)
        test_acc = accuracy_score(y_test, y_pred)
        elapsed = time.perf_counter() - t0

        results[name] = {
            'model': model,
            'accuracy': float(test_acc),
            'cv_mean': float(cv_scores.mean()),
            'cv_std': float(cv_scores.std()),
            'y_pred': y_pred,
            'train_sec': elapsed,
        }
        print(
            f"   ✅ {name:<13} | CV: {cv_scores.mean()*100:.2f}% ± {cv_scores.std()*100:.2f}% "
            f"| Test: {test_acc*100:.2f}% | Time: {elapsed:.2f}s"
        )

    # Select best model by mean CV accuracy, tie-breaking on held-out test accuracy
    best_name = max(results, key=lambda k: (results[k]['cv_mean'], results[k]['accuracy']))
    best = results[best_name]
    best_model = best['model']

    print(f"\n🏆 Best Model: {best_name}  →  CV: {best['cv_mean']*100:.2f}% | Test: {best['accuracy']*100:.2f}%")
    print(f"\n📋 Classification Report for {best_name}:")
    print(classification_report(y_test, best['y_pred'], target_names=le.classes_))

    # Save best model & metadata (single source of truth for features)
    _, best_mb = save_artifact(best_model, 'best_model.pkl')
    meta = {
        'name': best_name,
        'accuracy': best['accuracy'],
        'cv_mean': best['cv_mean'],
        'cv_std': best['cv_std'],
        'features': REQUIRED_FEATURES,
        'n_samples': int(len(df)),
        'n_classes': int(len(le.classes_)),
    }
    save_artifact(meta, 'model_meta.pkl')
    print(f"✅ Best model saved: best_model.pkl ({best_name}, {best_mb:.2f} MB)")

    # Save all individual models with compression
    for name, res in results.items():
        fname = f"{name.lower()}_model.pkl"
        _, size_mb = save_artifact(res['model'], fname)
        print(f"✅ Saved {fname:<24} (acc: {res['accuracy']*100:.2f}%, {size_mb:.2f} MB)")

    # Feature importance
    if hasattr(best_model, 'feature_importances_'):
        print(f"\n📊 Feature Importances ({best_name}):")
        for feat, imp in sorted(zip(REQUIRED_FEATURES, best_model.feature_importances_), key=lambda x: -x[1]):
            print(f"   {feat:<12}: {imp:.4f} ({imp*100:.2f}%)")

    print("\n🎉 Training Complete! Run `python app.py` to start the prediction API.")


if __name__ == '__main__':
    main()
