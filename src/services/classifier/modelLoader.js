
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import ort from "onnxruntime-node";

import { config } from "../../config/env.js";

const { modelBaseUrl: BASE_URL, bucket, endpoint, region, accessKeyId, secretAccessKey, s3UrlStyle } =
  config.classifier;
const CACHE_DIR = path.resolve(config.classifier.cacheDir);
const POLL_MS = config.classifier.pollMs;
const storage = !BASE_URL && bucket ? new S3Client({
  endpoint,
  region,
  credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
  forcePathStyle: s3UrlStyle === "path",
}) : null;

const UNKNOWN = "desconhecida";

let current = null;
let refreshing = null;
let timer = null;

// ==========================================
// HTTP
// ==========================================

async function fetchOk(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30000),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} em ${url}`);
  }

  return response;
}

async function fetchModelFile(key) {
  if (storage) {
    if (s3UrlStyle !== "virtual" && s3UrlStyle !== "path") {
      throw new Error("ML_S3_URL_STYLE deve ser virtual ou path.");
    }
    const response = await storage.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(30000),
    });
    return Buffer.from(await response.Body.transformToByteArray());
  }
  const suffix = key === "latest.json" ? `?t=${Date.now()}` : "";
  const response = await fetchOk(`${BASE_URL}/${key}${suffix}`);
  return Buffer.from(await response.arrayBuffer());
}

function sha256(buffer) {
  return crypto
    .createHash("sha256")
    .update(buffer)
    .digest("hex");
}

// ==========================================
// VALIDAÇÃO DOS METADADOS
// ==========================================

function validateMetadata(meta) {
  if (!meta || typeof meta !== "object") {
    throw new Error("Metadados do modelo inválidos.");
  }

  if (
    !meta.version ||
    !meta.file ||
    !meta.sha256 ||
    !Array.isArray(meta.classes) ||
    !meta.features?.numeric ||
    !meta.features?.categorical
  ) {
    throw new Error("Metadados incompletos.");
  }

  if (
    !Array.isArray(meta.features.numeric) ||
    !Array.isArray(meta.features.categorical)
  ) {
    throw new Error("Esquema de features inválido.");
  }

  if (meta.classes.length < 2) {
    throw new Error("O modelo precisa ter pelo menos duas classes.");
  }
  if (typeof meta.file !== "string" || !/^(?:models\/)?[\w.-]+\.onnx$/.test(meta.file)) {
    throw new Error("Caminho do modelo inválido.");
  }
}

// ==========================================
// PREPARAÇÃO DAS ENTRADAS ONNX
// ==========================================

function buildFeeds(meta, row) {
  const feeds = {};

  for (const name of meta.features.numeric) {
    const value = row[name];

    const number =
      value === null || value === undefined || value === ""
        ? NaN
        : Number(value);

    feeds[name] = new ort.Tensor(
      "float32",
      Float32Array.of(
        Number.isFinite(number) ? number : NaN
      ),
      [1, 1]
    );
  }

  for (const name of meta.features.categorical) {
    const value = row[name];

    const text = String(value ?? "").trim() || UNKNOWN;

    feeds[name] = new ort.Tensor(
      "string",
      [text],
      [1, 1]
    );
  }

  return feeds;
}

// ==========================================
// INFERÊNCIA
// ==========================================

async function runSession(model, row) {
  const output = await model.session.run(
    buildFeeds(model.meta, row)
  );

  if (!output.probabilities) {
    throw new Error(
      "Saída probabilities não encontrada no modelo ONNX."
    );
  }

  const probabilities = Array.from(
    output.probabilities.data
  );

  if (
    probabilities.length !== model.meta.classes.length ||
    probabilities.some((probability) => !Number.isFinite(probability))
  ) {
    throw new Error("Probabilidades inválidas para as classes do modelo.");
  }

  let best = 0;

  probabilities.forEach((probability, index) => {
    if (probability > probabilities[best]) {
      best = index;
    }
  });

  return {
    classe: model.meta.classes[best],

    probabilidades: Object.fromEntries(
      model.meta.classes.map((classe, index) => [
        classe,
        Math.round(probabilities[index] * 10000) / 10000,
      ])
    ),

    versao: model.meta.version,
  };
}

export async function classify(row) {
  if (!current) {
    throw Object.assign(
      new Error("Modelo indisponível."),
      { status: 503 }
    );
  }

  // Mantém a referência do modelo durante a inferência.
  return runSession(current, row || {});
}

// ==========================================
// CARREGAMENTO DO MODELO
// ==========================================

async function createCandidate(buffer, meta) {
  validateMetadata(meta);

  const session = await ort.InferenceSession.create(buffer);

  const candidate = {
    session,
    meta,
  };

  // Inferência de teste antes da ativação.
  await runSession(candidate, {});

  return candidate;
}

// ==========================================
// CACHE LOCAL
// ==========================================

async function saveCache(buffer, meta) {
  const modelPath = path.join(CACHE_DIR, meta.file);
  const metaPath = path.join(CACHE_DIR, "latest.json");
  const suffix = `.${crypto.randomUUID()}.tmp`;
  await fs.mkdir(path.dirname(modelPath), { recursive: true });
  try {
    await fs.writeFile(modelPath + suffix, buffer);
    await fs.rename(modelPath + suffix, modelPath);
    await fs.writeFile(metaPath + suffix, JSON.stringify(meta));
    await fs.rename(metaPath + suffix, metaPath);
  } finally {
    await Promise.all([modelPath, metaPath].map((file) => fs.rm(file + suffix, { force: true })));
  }
}

async function loadFromCache() {
  const meta = JSON.parse(
    await fs.readFile(
      path.join(CACHE_DIR, "latest.json"),
      "utf8"
    )
  );
  validateMetadata(meta);
  const buffer = await fs.readFile(path.join(CACHE_DIR, meta.file)).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return fs.readFile(path.join(CACHE_DIR, "model.onnx"));
  });

  if (sha256(buffer) !== meta.sha256) {
    throw new Error("SHA-256 do cache não confere.");
  }

  current = await createCandidate(buffer, meta);

  console.log(
    `[ml] modelo ${meta.version} carregado do cache`
  );
}

// ==========================================
// ATUALIZAÇÃO REMOTA
// ==========================================

export function refresh() {
  if (!BASE_URL && !storage) {
    return Promise.reject(
      new Error("Origem remota do modelo não configurada.")
    );
  }

  if (refreshing) return refreshing;

  refreshing = (async () => {
    try {
      const meta = JSON.parse(await fetchModelFile("latest.json"));

      validateMetadata(meta);

      if (
        current &&
        current.meta.version === meta.version
      ) {
        return {
          updated: false,
          version: meta.version,
        };
      }

      const buffer = await fetchModelFile(meta.file);

      if (sha256(buffer) !== meta.sha256) {
        throw new Error("SHA-256 do modelo não confere.");
      }

      const candidate = await createCandidate(
        buffer,
        meta
      );

      // Troca atômica: o modelo antigo continua válido
      // até que o novo passe em todas as validações.
      current = candidate;

      await saveCache(buffer, meta).catch((error) => {
        console.warn(
          "[ml] falha ao salvar cache:",
          error.message
        );
      });

      console.log(
        `[ml] modelo ${meta.version} carregado.`
      );

      return {
        updated: true,
        version: meta.version,
      };
    } finally {
      refreshing = null;
    }
  })();

  return refreshing;
}

// ==========================================
// INICIALIZAÇÃO
// ==========================================

export async function init() {
  if (!BASE_URL && !storage) {
    await loadFromCache().catch((error) => {
      if (error.code !== "ENOENT") console.warn("[ml] falha ao carregar modelo local:", error.message);
    });
    return;
  }
  try {
    await refresh();
  } catch (error) {
    console.warn(
      "[ml] falha ao carregar modelo remoto:",
      error.message
    );

    if (!current) {
      await loadFromCache().catch((cacheError) => {
        console.warn(
          "[ml] modelo não disponível no cache:",
          cacheError.message
        );
      });
    }
  }

  if (!timer) {
    timer = setInterval(() => {
      refresh().catch((error) => {
        console.warn(
          "[ml] atualização automática falhou:",
          error.message
        );
      });
    }, POLL_MS);

    timer.unref();
  }
}

// ==========================================
// INFORMAÇÕES DO MODELO
// ==========================================

export function info() {
  if (!current) return null;

  const { meta } = current;

  return {
    versao: meta.version,
    classes: meta.classes,
    treinado_em: meta.trained_at,
    metricas: meta.metrics,
    linhas: meta.n_rows,
  };
}

export default {
  init,
  refresh,
  classify,
  info,
};
