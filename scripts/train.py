"""Treina o classificador de anúncios e exporta um modelo ONNX."""

import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
import numpy as np
import onnxruntime as ort
import pandas as pd
import requests
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.metrics import confusion_matrix, f1_score
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType, StringTensorType

NUMERIC = [
    "preco_venda", "preco_custo", "margem_pct", "margem_rs", "comissao_pct",
    "custo_frete", "frete_sobre_preco", "peso_kg", "cubagem_m3",
    "tamanho_titulo", "mes",
]
CATEGORICAL = ["categoria", "tipo_anuncio"]
FEATURES = {"numeric": NUMERIC, "categorical": CATEGORICAL}
ORDER = ["CAMPEAO", "POTENCIAL", "ALERTA", "PREJUIZO"]
LABEL = "label"
DATE = "snapshot_date"
UNKNOWN = "desconhecida"


def fetch_dataset(include_synthetic):
    base_url = os.environ.get("API_URL", "http://localhost:3333").rstrip("/")
    token = os.environ.get("ML_TOKEN", "").strip()
    if not token:
        raise ValueError("Configure ML_TOKEN com o token retornado por POST /api/login.")

    response = requests.get(
        f"{base_url}/api/internal/ml/dataset",
        headers={"Authorization": f"Bearer {token}"},
        params={"include_synthetic": "true"} if include_synthetic else None,
        timeout=60,
    )
    if response.status_code == 401:
        raise ValueError("ML_TOKEN recusado pela API. Obtenha um token atual em /api/login.")
    response.raise_for_status()
    data = response.json()
    rows = data.get("registros") if isinstance(data, dict) else data
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise ValueError("A API deve retornar uma lista de registros de treinamento.")
    if not include_synthetic and any(row.get("synthetic") for row in rows):
        raise ValueError("O dataset contém feedback sintético. Use --include-synthetic para testes.")
    return rows


def prepare_dataset(rows):
    data = pd.DataFrame(rows)
    fields = NUMERIC + CATEGORICAL + [LABEL, DATE]
    missing = [field for field in fields if field not in data]
    if missing:
        raise ValueError(f"Colunas ausentes no dataset: {missing}")

    data[DATE] = pd.to_datetime(data[DATE], format="ISO8601", utc=True, errors="coerce")
    if data[DATE].isna().any():
        raise ValueError("O dataset contém datas inválidas.")
    if not data[LABEL].isin(ORDER).all():
        raise ValueError(f"O dataset contém classes fora de {ORDER}.")

    for name in NUMERIC:
        numbers = pd.to_numeric(data[name], errors="coerce").astype("float32")
        data[name] = numbers.replace([np.inf, -np.inf], np.nan)

    for name in CATEGORICAL:
        data[name] = data[name].fillna("").astype(str).str.strip().replace("", UNKNOWN)

    return data.sort_values(DATE, kind="stable")


def time_split(data):
    cut = int(len(data) * 0.8)
    # Todos os registros do mesmo instante ficam no mesmo conjunto.
    cutoff = data[DATE].iloc[cut]
    return data[data[DATE] < cutoff], data[data[DATE] >= cutoff]


def build_pipeline():
    numeric = Pipeline([
        ("imputer", SimpleImputer(strategy="median", keep_empty_features=True)),
        ("scaler", StandardScaler()),
    ])
    preprocessor = ColumnTransformer([
        ("numeric", numeric, NUMERIC),
        ("categorical", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL),
    ])
    return Pipeline([
        ("preprocessor", preprocessor),
        ("mlp", MLPClassifier(
            hidden_layer_sizes=(16,),
            solver="lbfgs",
            alpha=1.0,
            tol=1e-3,
            max_iter=1000,
            random_state=42,
        )),
    ])


def evaluate(actual, predicted):
    matrix = confusion_matrix(actual, predicted, labels=ORDER)
    distances = np.abs(np.arange(len(ORDER))[:, None] - np.arange(len(ORDER)))
    return {
        "f1_macro": float(f1_score(actual, predicted, labels=ORDER, average="macro", zero_division=0)),
        "erro_grave": float(matrix[distances >= 2].sum() / len(actual)),
        "erro_extremo": float(matrix[distances == 3].sum() / len(actual)),
        "ordem": ORDER,
        "matriz_confusao": matrix.tolist(),
    }


def to_onnx(pipe):
    inputs = [(name, FloatTensorType([None, 1])) for name in NUMERIC]
    inputs += [(name, StringTensorType([None, 1])) for name in CATEGORICAL]
    model = convert_sklearn(
        pipe,
        initial_types=inputs,
        options={id(pipe.named_steps["mlp"]): {"zipmap": False}},
        target_opset={"": 17, "ai.onnx.ml": 3},
    )
    return model.SerializeToString()


def onnx_predictions(model, data, classes):
    session = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    inputs = {name: data[[name]].to_numpy(dtype=np.float32) for name in NUMERIC}
    inputs.update({name: data[[name]].to_numpy(dtype=object) for name in CATEGORICAL})
    probabilities, = session.run(["probabilities"], inputs)
    if (
        probabilities.shape != (len(data), len(classes))
        or not np.isfinite(probabilities).all()
        or not np.allclose(probabilities.sum(axis=1), 1, atol=1e-3)
    ):
        raise ValueError("O modelo ONNX retornou probabilidades inválidas.")
    # O servidor usa a mesma ordem de classes para interpretar as probabilidades.
    return np.asarray(classes)[probabilities.argmax(axis=1)], probabilities


def bucket_storage():
    variables = ["ML_BUCKET_NAME", "ML_ENDPOINT", "ML_REGION", "ML_ACCESS_KEY_ID", "ML_SECRET_ACCESS_KEY"]
    missing = [name for name in variables if not os.environ.get(name)]
    if missing:
        raise ValueError(f"Configure o bucket para publicar. Variáveis ausentes: {', '.join(missing)}.")
    url_style = os.environ.get("ML_S3_URL_STYLE") or "virtual"
    if url_style not in {"virtual", "path"}:
        raise ValueError("ML_S3_URL_STYLE deve ser virtual ou path.")
    client = boto3.client(
        "s3",
        endpoint_url=os.environ["ML_ENDPOINT"],
        region_name=os.environ["ML_REGION"],
        aws_access_key_id=os.environ["ML_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["ML_SECRET_ACCESS_KEY"],
        config=Config(s3={"addressing_style": url_style}, connect_timeout=5, read_timeout=30),
    )
    return client, os.environ["ML_BUCKET_NAME"]


def read_object(client, bucket, key):
    try:
        response = client.get_object(Bucket=bucket, Key=key)
    except ClientError as error:
        if error.response["Error"]["Code"] in ("NoSuchKey", "404", "NotFound"):
            return None
        raise
    with response["Body"] as body:
        return body.read()


def compare_model(client, bucket, previous, test):
    if not previous or previous.get("features") != FEATURES:
        return None
    classes = previous.get("classes", [])
    if len(classes) != len(ORDER) or set(classes) != set(ORDER):
        return None
    model = read_published_model(client, bucket, previous)
    predicted, _ = onnx_predictions(model, test, classes)
    return evaluate(test[LABEL], predicted)["f1_macro"]


def read_published_model(client, bucket, metadata):
    if not isinstance(metadata, dict):
        raise ValueError("latest.json precisa conter os metadados do modelo.")
    key = metadata.get("file")
    if not isinstance(key, str) or not key:
        raise ValueError("latest.json está sem o caminho do modelo.")
    model = read_object(client, bucket, key)
    if model is None or hashlib.sha256(model).hexdigest() != metadata.get("sha256"):
        raise ValueError("O arquivo do modelo publicado está ausente ou não confere com latest.json.")
    return model


def check_bucket():
    client, bucket = bucket_storage()
    # A listagem distingue um bucket inexistente de um bucket sem manifesto.
    client.list_objects_v2(Bucket=bucket, Prefix="latest.json", MaxKeys=1)
    raw_manifest = read_object(client, bucket, "latest.json")
    if raw_manifest is None:
        print("[treino] Bucket acessível. A primeira publicação ainda está pendente.")
        return
    metadata = json.loads(raw_manifest)
    model = read_published_model(client, bucket, metadata)
    ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    print(f"[treino] Bucket acessível. Modelo {metadata.get('version')} validado.")


def save_local(directory, metadata, model, manifest):
    model_path = directory / metadata["file"]
    model_path.parent.mkdir(parents=True, exist_ok=True)
    model_path.write_bytes(model)
    with NamedTemporaryFile(dir=directory, delete=False) as temp:
        temp.write(manifest)
    temp_path = Path(temp.name)
    try:
        temp_path.replace(directory / "latest.json")
    finally:
        temp_path.unlink(missing_ok=True)


def skipped(reason):
    print(f"[treino] Treinamento sem exportação. {reason}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    destination = parser.add_mutually_exclusive_group()
    destination.add_argument("--dry-run", action="store_true", help="Avalia o modelo sem salvar.")
    destination.add_argument("--output-dir", type=Path, help="Exporta para uma pasta local.")
    destination.add_argument("--check-bucket", action="store_true", help="Verifica o bucket e o modelo publicado.")
    parser.add_argument("--force", action="store_true", help="Ignora o mínimo de novos anúncios ao publicar.")
    parser.add_argument("--include-synthetic", action="store_true", help="Inclui dados do seed em teste local.")
    args = parser.parse_args()
    if args.check_bucket:
        check_bucket()
        return
    publish = not (args.dry_run or args.output_dir)
    if publish and args.include_synthetic:
        parser.error("--include-synthetic requer --dry-run ou --output-dir.")

    rows = fetch_dataset(args.include_synthetic)
    min_rows = max(2, int(os.environ.get("MIN_ROWS", "300")))
    if len(rows) < min_rows:
        return skipped(f"{len(rows)} registros recebidos. O mínimo é {min_rows}.")

    data = prepare_dataset(rows)
    train, test = time_split(data)
    min_per_class = max(1, int(os.environ.get("MIN_ROWS_PER_CLASS", "30")))
    print(f"[treino] {len(train)} registros de treino e {len(test)} de teste.")
    for label in ORDER:
        train_count = int((train[LABEL] == label).sum())
        test_count = int((test[LABEL] == label).sum())
        if train_count < min_per_class or test_count == 0:
            return skipped(f"{label} tem {train_count} registros no treino e {test_count} no teste. "
                           f"O mínimo por classe é {min_per_class} no treino e 1 no teste.")

    previous = None
    if publish:
        client, bucket = bucket_storage()
        manifest = read_object(client, bucket, "latest.json")
        previous = json.loads(manifest) if manifest is not None else None
        if previous and not args.force:
            new_rows = len(data) - previous.get("n_rows", 0)
            if new_rows < int(os.environ.get("MIN_NEW_ROWS", "50")):
                return skipped(f"Há apenas {new_rows} anúncios a mais que na publicação anterior.")

    pipe = build_pipeline()
    columns = NUMERIC + CATEGORICAL
    pipe.fit(train[columns], train[LABEL])
    predicted = pipe.predict(test[columns])
    metrics = evaluate(test[LABEL], predicted)
    print(f"[treino] F1 macro: {metrics['f1_macro']:.4f}")
    print(f"[treino] Matriz de confusão ({', '.join(ORDER)}): {metrics['matriz_confusao']}")

    model = to_onnx(pipe)
    classes = pipe.classes_.tolist()
    onnx_labels, probabilities = onnx_predictions(model, test, classes)
    agreement = float(np.mean(onnx_labels == predicted))
    print(f"[treino] Concordância ONNX: {agreement:.2%}")
    if agreement < 0.99 or not np.allclose(probabilities, pipe.predict_proba(test[columns]), atol=1e-4):
        raise ValueError("As previsões do ONNX divergiram do scikit-learn.")

    if args.dry_run:
        print("[treino] Dry-run concluído.")
        return
    if metrics["f1_macro"] < float(os.environ.get("MIN_F1", "0.45")):
        return skipped("F1 macro abaixo do mínimo configurado em MIN_F1.")

    old_f1 = compare_model(client, bucket, previous, test) if previous else None
    if old_f1 is not None:
        print(f"[treino] F1 macro do modelo publicado no mesmo teste: {old_f1:.4f}")
        if metrics["f1_macro"] < old_f1 + float(os.environ.get("MIN_GAIN", "0")):
            return skipped("O candidato ficou abaixo do ganho mínimo sobre o modelo publicado.")

    now = dt.datetime.now(dt.timezone.utc)
    version = now.strftime("%Y%m%d-%H%M%S-%f")
    metadata = {
        "version": version,
        "file": f"models/modelo-{version}.onnx",
        "sha256": hashlib.sha256(model).hexdigest(),
        "class_schema_version": 2,
        "classes": classes,
        "features": FEATURES,
        "metrics": metrics,
        "baseline_f1_anterior": old_f1,
        "n_rows": len(data),
        "n_train": len(train),
        "n_test": len(test),
        "trained_at": now.isoformat(),
        "synthetic": any(row.get("synthetic", False) for row in rows),
    }
    manifest = json.dumps(metadata, ensure_ascii=False, indent=2).encode("utf-8")
    if args.output_dir:
        save_local(args.output_dir, metadata, model, manifest)
        print(f"[treino] Modelo exportado para {args.output_dir}.")
    else:
        client.put_object(
            Bucket=bucket, Key=metadata["file"], Body=model,
            ContentType="application/octet-stream",
        )
        client.put_object(
            Bucket=bucket, Key=f"models/meta-{version}.json", Body=manifest,
            ContentType="application/json",
        )
        client.put_object(
            Bucket=bucket, Key="latest.json", Body=manifest,
            ContentType="application/json", CacheControl="no-cache",
        )
        print(f"[treino] Modelo {version} publicado. O servidor recarrega no próximo ciclo.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, requests.RequestException, BotoCoreError, ClientError) as error:
        sys.exit(f"[treino] Erro: {error}")
