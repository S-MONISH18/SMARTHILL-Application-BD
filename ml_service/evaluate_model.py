import os
import joblib
import pandas as pd
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix
from sklearn.model_selection import train_test_split

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATASET_PATH = os.path.join(BASE_DIR, 'crop_dataset.csv')
TARGET_COL = 'label'
MODEL_FILES = {
    'RandomForest': 'randomforest_model.pkl',
    'ExtraTrees': 'extratrees_model.pkl',
    'XGBoost': 'xgboost_model.pkl',
}


def main():
    meta = joblib.load(os.path.join(BASE_DIR, 'model_meta.pkl'))
    le = joblib.load(os.path.join(BASE_DIR, 'label_encoder.pkl'))
    best_model = joblib.load(os.path.join(BASE_DIR, 'best_model.pkl'))
    features = meta.get('features', ['N', 'P', 'K', 'temperature', 'humidity', 'ph'])

    df = pd.read_csv(DATASET_PATH)[features + [TARGET_COL]].dropna().reset_index(drop=True)
    X = df[features]
    y = le.transform(df[TARGET_COL])

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.20, random_state=42, stratify=y
    )

    print("=" * 60)
    print(f"MODEL EVALUATION — {meta['name']} (saved best_model.pkl)")
    print("=" * 60)
    print(f"Features ({len(features)}) : {', '.join(features)}")
    print(f"Total samples : {len(df)}")
    print(f"Training      : {len(X_train)}")
    print(f"Testing       : {len(X_test)}")

    print("\nSAVED MODEL COMPARISON (test split)")
    print("-" * 60)
    for name, fname in MODEL_FILES.items():
        fpath = os.path.join(BASE_DIR, fname)
        if not os.path.exists(fpath):
            continue
        model = joblib.load(fpath)
        preds = model.predict(X_test)
        acc = accuracy_score(y_test, preds)
        size_mb = os.path.getsize(fpath) / (1024 * 1024)
        print(f"{name:<14}: {acc*100:.2f}% ({int((preds == y_test).sum())}/{len(y_test)}) | {size_mb:.2f} MB")

    y_pred = best_model.predict(X_test)
    print(f"\nBest Model Accuracy : {accuracy_score(y_test, y_pred)*100:.2f}%")
    if 'cv_mean' in meta:
        print(f"5-Fold CV Accuracy  : {meta['cv_mean']*100:.2f}% ± {meta['cv_std']*100:.2f}%")

    print("\nCLASSIFICATION REPORT")
    print("=" * 60)
    print(classification_report(y_test, y_pred, target_names=le.classes_))

    print("MISCLASSIFIED SAMPLES")
    print("=" * 60)
    wrong_mask = y_pred != y_test
    wrong_count = int(wrong_mask.sum())
    print(f"Total misclassified: {wrong_count} / {len(y_test)}")
    if wrong_count > 0:
        wrong_df = X_test.loc[wrong_mask].copy()
        wrong_df['actual'] = le.inverse_transform(y_test[wrong_mask])
        wrong_df['predicted'] = le.inverse_transform(y_pred[wrong_mask])
        print(wrong_df.to_string())

    print("\nCONFUSION MATRIX")
    print("=" * 60)
    print(confusion_matrix(y_test, y_pred))


if __name__ == '__main__':
    main()