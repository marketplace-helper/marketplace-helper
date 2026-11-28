
import prisma from "../../config/prisma.js";

export const CLASSES = [
  "CAMPEAO",
  "POTENCIAL",
  "ALERTA",
  "PREJUIZO",
];

export async function registrarFeedback({
  itemId,
  usuarioId,
  concorda,
  classeCorreta,
  predicaoId,
  classificacao,
  features,
}) {
  if (!classificacao || !CLASSES.includes(classificacao.classe)) {
    throw new Error("Classe prevista inválida.");
  }

  if (!classificacao.versao) {
    throw new Error("Versão do modelo não informada.");
  }

  if (typeof concorda !== "boolean") {
    throw new Error("Feedback inválido.");
  }

  if (!concorda && !CLASSES.includes(classeCorreta)) {
    throw new Error("Classe corrigida inválida.");
  }

  const item = await prisma.item.findFirst({
    where: {
      id: itemId,
      userId: usuarioId,
    },
    select: {
      id: true,
    },
  });

  if (!item) {
    throw new Error("Anúncio não encontrado.");
  }

  const classeFinal = concorda
    ? classificacao.classe
    : classeCorreta;

  const data = {
    itemId,
    usuarioId,
    versaoModelo: classificacao.versao,
    classePrevista: classificacao.classe,
    classeCorreta: classeFinal,
    concordou: concorda,
    features: JSON.stringify(features),
    probabilidades: JSON.stringify(classificacao.probabilidades ?? {}),
  };

  if (predicaoId === undefined) {
    return prisma.classificacaoFeedback.create({ data });
  }

  return prisma.classificacaoFeedback.upsert({
    where: { predicaoId },
    create: { ...data, predicaoId },
    update: { classeCorreta: classeFinal, concordou: concorda, criadoEm: new Date() },
  });
}
