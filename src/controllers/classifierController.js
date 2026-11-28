import prisma from "../config/prisma.js";
import { buildFeatures } from "../services/classifier/features.js";
import ml from "../services/classifier/modelLoader.js";
import { getBusinessRules } from "../services/rulesService.js";

import {
    classificarItem,
    buscarItensParaClassificar,
} from "../services/classifier/classifierService.js";

import {
    CLASSES,
    registrarFeedback,
} from "../services/classifier/feedbackService.js";

const NUMERIC = [
  "preco_venda", "preco_custo", "margem_pct", "margem_rs", "comissao_pct",
  "custo_frete", "frete_sobre_preco", "peso_kg", "cubagem_m3",
  "tamanho_titulo", "mes",
];
const CATEGORICAL = ["categoria", "tipo_anuncio"];
const SYNTHETIC_PREFIX = "synthetic-seed-";
const SYNTHETIC_ITEM_PREFIX = "MLBSEED-";

export async function obterDatasetTreinamento(req, res) {
  const usuarioId = req.user?.id;
  if (!usuarioId) {
    return res.status(401).json({ error: "Usuário não autenticado." });
  }

  const feedbacks = await prisma.classificacaoFeedback.findMany({
    where: {
      usuarioId,
      ...(req.query.include_synthetic === "true"
        ? {}
        : { NOT: { OR: [
          { versaoModelo: { startsWith: SYNTHETIC_PREFIX } },
          { item: { mlb: { startsWith: SYNTHETIC_ITEM_PREFIX } } },
        ] } }),
    },
    orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
    select: {
      itemId: true,
      features: true,
      classeCorreta: true,
      criadoEm: true,
      versaoModelo: true,
      item: { select: { mlb: true } },
    },
  });

  // Um anúncio fica em apenas um dos conjuntos de treino e teste.
  const porAnuncio = new Map();
  for (const feedback of feedbacks) {
    if (porAnuncio.has(feedback.itemId) || !CLASSES.includes(feedback.classeCorreta)) {
      continue;
    }

    let features;
    try {
      features = JSON.parse(feedback.features);
    } catch {
      continue;
    }
    if (!features || typeof features !== "object" || Array.isArray(features)) {
      continue;
    }

    const registro = {};
    for (const campo of NUMERIC) {
      const valor = features[campo];
      const numero = typeof valor === "string" && valor.trim() ? Number(valor) : valor;
      registro[campo] = Number.isFinite(numero) ? numero : null;
    }
    for (const campo of CATEGORICAL) {
      const valor = features[campo];
      registro[campo] = typeof valor === "string" ? valor.trim() || null : null;
    }

    porAnuncio.set(feedback.itemId, {
      ...registro,
      label: feedback.classeCorreta,
      snapshot_date: feedback.criadoEm.toISOString(),
      synthetic: feedback.versaoModelo.startsWith(SYNTHETIC_PREFIX) ||
        feedback.item.mlb.startsWith(SYNTHETIC_ITEM_PREFIX),
    });
  }

  const registros = [...porAnuncio.values()].reverse();
  return res.json({ total: registros.length, registros });
}

export async function classificar(req, res) {
    try {
        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                error: "ID inválido.",
            });
        }

        const item = await prisma.item.findFirst({
            where: {
                id,
                userId: req.user.id,
            },
        });

        if (!item) {
            return res.status(404).json({
                error: "Anúncio não encontrado.",
            });
        }

        const { resultado, predicaoId } = await classificarItem(
            item,
            req.user.id
        );

        return res.json({
            ...resultado,
            predicaoId,
        });

    } catch (error) {
        console.error("[ML CLASSIFIER]", error);

        return res.status(error.status === 503 ? 503 : 500).json({
            error: "Não foi possível classificar o anúncio.",
        });
    }
}

export async function classificarLote(req, res) {
    try {
        const ids = req.body?.ids;

        if (
            !Array.isArray(ids) ||
            ids.length === 0 ||
            ids.length > 100 ||
            !ids.every(
                (id) => Number.isInteger(Number(id)) && Number(id) > 0
            )
        ) {
            return res.status(400).json({
                error: "Envie de 1 a 100 IDs válidos.",
            });
        }

        const unicos = [...new Set(ids.map(Number))];
        if (!ml.info()) {
            return res.status(503).json({
                error: "Modelo indisponível.",
                code: "MODELO_INDISPONIVEL",
            });
        }


        const itens = await buscarItensParaClassificar(
            unicos,
            req.user.id
        );

        const porId = new Map(
            itens.map((item) => [item.id, item])
        );

        const saida = {};

        for (const id of unicos) {
            const item = porId.get(id);

            if (!item) {
                saida[id] = null;
                continue;
            }

            try {
                const { resultado, predicaoId } = await classificarItem(
                    item,
                    req.user.id
                );

                saida[id] = {
                    ...resultado,
                    predicaoId,
                };
            } catch (error) {
                if (error.status === 503) {
                    throw error;
                }

                console.error(
                    `[ML CLASSIFIER] Falha no anúncio ${id}:`,
                    error
                );

                saida[id] = null;
            }
        }

        return res.json(saida);
    } catch (error) {
        console.error("[ML CLASSIFIER]", error);

        return res.status(error.status === 503 ? 503 : 500).json({
            error: "Falha ao classificar anúncios.",
        });
    }
}

export async function enviarFeedback(req, res) {
    try {
        const id = Number(req.params.id);

        const { concorda, classeCorreta, predicaoId, manual } = req.body || {};

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                error: "ID inválido.",
            });
        }

        if (typeof concorda !== "boolean") {
            return res.status(400).json({
                error: "Informe se concorda com a classificação.",
            });
        }

        if (!concorda && !CLASSES.includes(classeCorreta)) {
            return res.status(400).json({
                error: "Classe correta inválida.",
            });
        }

        const item = await prisma.item.findFirst({
            where: {
                id,
                userId: req.user.id,
            },
        });

        if (!item) {
            return res.status(404).json({
                error: "Anúncio não encontrado.",
            });
        }

        if (manual === true) {
            if (concorda || predicaoId !== undefined) {
                return res.status(400).json({ error: "Informe apenas a classe escolhida." });
            }
            if (ml.info()) {
                return res.status(409).json({ error: "O modelo já está disponível. Atualize a página." });
            }

            const rules = await getBusinessRules(req.user.id);
            await prisma.classificacaoFeedback.create({
                data: {
                    itemId: item.id,
                    usuarioId: req.user.id,
                    versaoModelo: "manual-v1",
                    classePrevista: "SEM_MODELO",
                    classeCorreta,
                    concordou: false,
                    features: JSON.stringify(buildFeatures(item, rules)),
                    probabilidades: "{}",
                },
            });
            return res.json({ ok: true, classeRegistrada: classeCorreta });
        }

        let classificacao;
        let features;
        if (predicaoId === undefined) {
            // Compatibilidade com clientes que ainda não enviam a previsão.
            const registro = await classificarItem(item, req.user.id);
            classificacao = registro.resultado;
            features = registro.features;
        } else {
            if (!Number.isInteger(predicaoId) || predicaoId <= 0) {
                return res.status(400).json({ error: "ID de previsão inválido." });
            }
            const predicao = await prisma.classificacaoPredicao.findFirst({
                where: { id: predicaoId, itemId: item.id, usuarioId: req.user.id },
            });
            if (!predicao) {
                return res.status(404).json({ error: "Previsão não encontrada." });
            }
            classificacao = {
                classe: predicao.classePrevista,
                versao: predicao.versaoModelo,
                probabilidades: JSON.parse(predicao.probabilidades),
            };
            features = JSON.parse(predicao.features);
        }

        await registrarFeedback({
            itemId: item.id,
            usuarioId: req.user.id,
            concorda,
            classeCorreta,
            predicaoId,
            classificacao,
            features,
        });

        return res.json({
            ok: true,
            classeRegistrada: concorda
                ? classificacao.classe
                : classeCorreta,
        });
    } catch (error) {
        console.error("[ML FEEDBACK]", error);

        return res.status(error.status === 503 ? 503 : 500).json({
            error: "Não foi possível registrar o feedback.",
        });
    }
}
