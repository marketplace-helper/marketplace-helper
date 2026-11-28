
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const USER_EMAIL = process.env.SEED_USER_EMAIL || "guilerme@email.com";
const SEED_PREFIX = "MLBSEED-";
const TOTAL = 400;

const CLASSES = [
  "CAMPEAO",
  "POTENCIAL",
  "ALERTA",
  "PREJUIZO",
];

const CATEGORIES = [
  "Eletrônicos",
  "Informática",
  "Casa e Decoração",
  "Ferramentas",
  "Acessórios",
  "Eletrodomésticos",
  "Esportes",
  "Automotivo",
];

const TYPES = [
  "gold_special",
  "gold_pro",
  "gold",
  "free",
];

const TITLES = {
  "Eletrônicos": [
    "Fone Bluetooth sem fio",
    "Carregador rápido USB",
    "Smartwatch digital",
    "Caixa de som portátil",
    "Câmera de segurança Wi-Fi",
  ],
  "Informática": [
    "Teclado mecânico gamer",
    "Mouse óptico sem fio",
    "Monitor LED Full HD",
    "SSD de alta velocidade",
    "Hub USB multifuncional",
  ],
  "Casa e Decoração": [
    "Luminária de mesa moderna",
    "Organizador multiuso",
    "Kit de utensílios domésticos",
    "Prateleira decorativa",
    "Lixeira de aço inox",
  ],
  "Ferramentas": [
    "Kit de ferramentas profissional",
    "Furadeira elétrica",
    "Chave de impacto",
    "Alicate universal",
    "Trena profissional",
  ],
  "Acessórios": [
    "Mochila casual resistente",
    "Carteira masculina",
    "Óculos de proteção",
    "Suporte articulado",
    "Bolsa organizadora",
  ],
  "Eletrodomésticos": [
    "Liquidificador compacto",
    "Ventilador de mesa",
    "Cafeteira elétrica",
    "Aspirador portátil",
    "Sanduicheira elétrica",
  ],
  "Esportes": [
    "Garrafa térmica esportiva",
    "Kit de treino funcional",
    "Colchonete para exercícios",
    "Bola de treinamento",
    "Mochila esportiva",
  ],
  "Automotivo": [
    "Suporte veicular universal",
    "Kit de limpeza automotiva",
    "Capa para banco automotivo",
    "Compressor portátil",
    "Organizador para porta-malas",
  ],
};

const MARGIN_RANGES = {
  CAMPEAO: [30, 48],
  POTENCIAL: [18, 30],
  ALERTA: [5, 18],
  PREJUIZO: [-18, 5],
};

// Gerador pseudoaleatório determinístico.
let randomSeed = 20261127;

function random() {
  randomSeed =
    (randomSeed * 1664525 + 1013904223) % 4294967296;

  return randomSeed / 4294967296;
}

function between(min, max) {
  return min + random() * (max - min);
}

function pick(array) {
  return array[Math.floor(random() * array.length)];
}

function round(value, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function addDays(date, days) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

function buildRecord(index, userId, rules, startDate) {
  const classe = CLASSES[index % CLASSES.length];
  const categoria = pick(CATEGORIES);
  const titulo = pick(TITLES[categoria]);

  const date = addDays(
    startDate,
    Math.floor(index * 690 / TOTAL),
  );

  const precoVenda = round(between(60, 1800));
  const margemDesejada = between(...MARGIN_RANGES[classe]);

  const comissaoPct = between(11, 19);
  const freteSobrePreco = between(0.02, 0.14);

  const comissao = round(precoVenda * comissaoPct / 100);
  const frete = round(precoVenda * freteSobrePreco);

  const impostosPct =
    rules.icms +
    rules.ipi +
    rules.difal +
    rules.custoOperacional;

  const custoProduto = round(
    precoVenda * (
      1 -
      comissaoPct / 100 -
      freteSobrePreco * 100 / 100 -
      impostosPct / 100 -
      margemDesejada / 100
    ),
  );

  const largura = round(between(5, 60));
  const altura = round(between(3, 50));
  const comprimento = round(between(5, 70));
  const peso = round(between(0.1, 12), 3);

  const lucro =
    precoVenda -
    custoProduto -
    comissao -
    frete -
    precoVenda * impostosPct / 100;

  const margemPct = lucro / precoVenda * 100;

  const tipoAnuncio = pick(TYPES);

  const features = {
    preco_venda: precoVenda,
    preco_custo: custoProduto,
    margem_pct: round(margemPct),
    margem_rs: round(lucro),
    comissao_pct: round(comissaoPct),
    custo_frete: frete,
    frete_sobre_preco: round(frete / precoVenda, 4),
    peso_kg: peso,
    cubagem_m3: round(
      largura * altura * comprimento / 1000000,
      6,
    ),
    tamanho_titulo: titulo.length,
    mes: date.getUTCMonth() + 1,
    categoria,
    tipo_anuncio: tipoAnuncio,
  };

  const item = {
    userId,
    mlb: `${SEED_PREFIX}${String(index + 1).padStart(5, "0")}`,
    proprio: true,
    sku: `SEED-${String(index + 1).padStart(5, "0")}`,
    marca: `Marca ${Math.floor(random() * 20) + 1}`,
    titulo,
    largura,
    altura,
    comprimento,
    pesoReal: peso,
    custoProduto,
    precoDe: precoVenda,
    precoPor: precoVenda,
    frete,
    freteAnterior: frete,
    freteMudou: false,
    comissao,
    comissaoPct,
    status: "active",
    dataCriacao: date.toISOString(),
    tipoAnuncio,
    visitas: Math.floor(between(10, 5000)),
    vendas: Math.floor(between(0, 250)),
    estoque: Math.floor(between(0, 150)),
    catalogo: random() > 0.7,
    full: random() > 0.65,
    categoria1: categoria,
    createdAt: date,
    updatedAt: date,
  };

  return {
    item,
    features,
    classe,
    date,
  };
}

function noisyPrediction(correctClass) {
  if (random() > 0.15) {
    return correctClass;
  }

  return pick(
    CLASSES.filter((classe) => classe !== correctClass),
  );
}

async function main() {
  console.log("[seed] Iniciando...");

  // Usa exclusivamente a conta já existente.
  const user = await prisma.user.findUnique({
    where: {
      email: USER_EMAIL,
    },
  });

  if (!user) {
    throw new Error(
      `Usuário ${USER_EMAIL} não encontrado. ` +
      "Crie a conta antes de executar o seed.",
    );
  }

  console.log(`[seed] Usuário encontrado: ${user.email} (ID ${user.id})`);

  // Recupera regras existentes sem sobrescrever as configurações da conta.
  let rules = await prisma.businessRule.findUnique({
    where: {
      userId: user.id,
    },
  });

  if (!rules) {
    rules = await prisma.businessRule.create({
      data: {
        userId: user.id,
        icms: 4,
        ipi: 2,
        difal: 1,
        custoOperacional: 3,
      },
    });
  }

  // Identifica exclusivamente anúncios criados por este seed.
  const previousItems = await prisma.item.findMany({
    where: {
      userId: user.id,
      mlb: {
        startsWith: SEED_PREFIX,
      },
    },
    select: {
      id: true,
    },
  });

  const previousIds = previousItems.map((item) => item.id);

  if (previousIds.length > 0) {
    console.log(
      `[seed] Removendo ${previousIds.length} anúncios anteriores do seed...`,
    );

    // Exclui feedbacks e previsões vinculados somente aos anúncios do seed.
    await prisma.classificacaoFeedback.deleteMany({
      where: {
        itemId: {
          in: previousIds,
        },
      },
    });

    await prisma.classificacaoPredicao.deleteMany({
      where: {
        itemId: {
          in: previousIds,
        },
      },
    });

    await prisma.item.deleteMany({
      where: {
        id: {
          in: previousIds,
        },
        userId: user.id,
      },
    });
  }

  const startDate = new Date("2025-01-01T12:00:00.000Z");

  const records = Array.from(
    { length: TOTAL },
    (_, index) => buildRecord(
      index,
      user.id,
      rules,
      startDate,
    ),
  );

  console.log("[seed] Criando anúncios...");

  // Inserção em lotes.
  const batchSize = 100;

  for (let index = 0; index < records.length; index += batchSize) {
    await prisma.item.createMany({
      data: records
        .slice(index, index + batchSize)
        .map((record) => record.item),
    });
  }

  const mlbs = records.map((record) => record.item.mlb);

  const createdItems = await prisma.item.findMany({
    where: {
      userId: user.id,
      mlb: {
        in: mlbs,
      },
    },
    select: {
      id: true,
      mlb: true,
    },
  });

  const itemIdByMlb = new Map(
    createdItems.map((item) => [item.mlb, item.id]),
  );

  console.log(`[seed] ${createdItems.length} anúncios criados.`);

  console.log("[seed] Criando feedbacks sintéticos...");

  const feedbacks = records.map((record) => {
    const itemId = itemIdByMlb.get(record.item.mlb);

    if (!itemId) {
      throw new Error(
        `Não foi possível localizar o anúncio ${record.item.mlb}.`,
      );
    }

    const classePrevista = noisyPrediction(record.classe);

    return {
      itemId,
      usuarioId: user.id,
      versaoModelo: "synthetic-seed-v1",
      classePrevista,
      classeCorreta: record.classe,
      concordou: classePrevista === record.classe,
      features: JSON.stringify(record.features),
      probabilidades: JSON.stringify({
        CAMPEAO: record.classe === "CAMPEAO" ? 0.85 : 0.05,
        POTENCIAL: record.classe === "POTENCIAL" ? 0.85 : 0.05,
        ALERTA: record.classe === "ALERTA" ? 0.85 : 0.05,
        PREJUIZO: record.classe === "PREJUIZO" ? 0.85 : 0.05,
      }),
      criadoEm: record.date,
    };
  });

  for (let index = 0; index < feedbacks.length; index += batchSize) {
    await prisma.classificacaoFeedback.createMany({
      data: feedbacks.slice(index, index + batchSize),
    });
  }

  console.log(`[seed] ${feedbacks.length} feedbacks criados.`);

  console.log("\n[seed] Distribuição:");

  for (const classe of CLASSES) {
    const count = records.filter(
      (record) => record.classe === classe,
    ).length;

    console.log(`  ${classe}: ${count}`);
  }

  console.log("\n[seed] Finalizado!");
  console.log(`  Conta: ${user.email}`);
  console.log(`  Anúncios: ${createdItems.length}`);
  console.log(`  Feedbacks: ${feedbacks.length}`);
  console.log("  Dados: sintéticos, exclusivos para desenvolvimento.");
}

main()
  .catch((error) => {
    console.error("[seed] Erro:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
