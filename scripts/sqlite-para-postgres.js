// Copia todos os dados de um banco SQLite antigo (prisma/dev.db, /data/prod.db...)
// para o Postgres do DATABASE_URL. Uso único, na virada de SQLite para Postgres.
//
//   npm run db:migrar-sqlite -- caminho/do/banco.db
//
// Antes: o Postgres de destino precisa estar com as migrations aplicadas
// (npx prisma migrate deploy) e VAZIO. O script se recusa a gravar por cima.
//
// Modo automático (--auto), usado no start:prod do Railway: lê o caminho da
// variável SQLITE_MIGRAR_DE. A conclusão é registrada na mesma transação da
// cópia, inclusive quando o SQLite não tem usuários.
//
// Como funciona: lê cada tabela do SQLite com o node:sqlite (Node 22.5+), converte
// cada coluna pelo tipo do schema.prisma (no SQLite o Prisma grava datas como
// milissegundos e booleanos como 0/1) e insere no Postgres na ordem das chaves
// estrangeiras, mantendo os ids. No fim, acerta as sequences dos ids e confere a
// contagem de linhas de cada tabela.
import "dotenv/config";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient, Prisma } from "@prisma/client";

// Pais antes dos filhos (ordem das chaves estrangeiras).
const ORDEM = [
  "User",
  "AuthToken",
  "MlConnection",
  "MlOAuthAttempt",
  "Settings",
  "BusinessRule",
  "AliquotaTributaria",
  "Item",
  "ShippingHistory",
];
const LOTE = 500;
const MARCADOR = { id: 1 };
const SQLITE_PRODUCAO = "/data/prod.db";

const AUTO = process.argv.includes("--auto");
const caminho = AUTO ? process.env.SQLITE_MIGRAR_DE : process.argv[2];
const volumeLegado = AUTO && process.env.NODE_ENV === "production" && fs.existsSync(SQLITE_PRODUCAO);
if (!caminho && !volumeLegado) {
  if (AUTO) process.exit(0);
  console.error("Uso: npm run db:migrar-sqlite -- caminho/do/banco.db");
  process.exit(1);
}
if (!/^postgres(ql)?:\/\//.test(process.env.DATABASE_URL || "")) {
  console.error("DATABASE_URL precisa apontar para o Postgres de destino (postgresql://...).");
  process.exit(1);
}

const modelos = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
// O protocolo de balança com sessões foi introduzido depois da migração para PostgreSQL.
const somentePostgres = new Set(["ScaleDevice", "ScaleSession", "SqliteMigration"]);
const faltando = [...modelos.keys()].filter((n) => !ORDEM.includes(n) && !somentePostgres.has(n));
if (faltando.length) {
  console.error(`Modelos sem lugar na ORDEM do script: ${faltando.join(", ")}. Atualize o script.`);
  process.exit(1);
}

// Datas: o Prisma grava milissegundos; linhas criadas por SQL de migration
// (DEFAULT CURRENT_TIMESTAMP) podem ter texto "AAAA-MM-DD HH:MM:SS" em UTC.
function paraData(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "bigint") return new Date(Number(v));
  const s = String(v);
  if (/^\d+$/.test(s)) return new Date(Number(s));
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) return new Date(s.replace(" ", "T") + "Z");
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new Error(`Data inválida: ${s}`);
  return d;
}

function converter(campo, v) {
  if (v === null || v === undefined) return null;
  switch (campo.type) {
    case "DateTime":
      return paraData(v);
    case "Boolean":
      return v === 1 || v === 1n || v === true || v === "1" || v === "true";
    case "Int":
      return Number(v);
    case "Float":
      return Number(v);
    default:
      return typeof v === "bigint" ? v.toString() : v;
  }
}

const prisma = new PrismaClient();

let sqlite;

try {
  const copiou = await prisma.$transaction(
    async (tx) => {
      // Serializa a conferência do destino e a cópia entre processos de startup.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('marketplace-helper:sqlite-copy'))`;
      const concluida = await tx.sqliteMigration.findUnique({ where: MARCADOR });
      if (concluida) {
        if (!AUTO) throw new Error("A migração do SQLite já foi concluída neste Postgres.");
        console.log("[migrar-sqlite] Cópia já concluída, pulando.");
        return false;
      }
      if (AUTO && await tx.user.count() > 0) {
        // Compatibilidade com ambientes já preenchidos antes da criação do marcador.
        console.log("[migrar-sqlite] Postgres já tem usuários, pulando a cópia automática.");
        return false;
      }
      if (!caminho) {
        throw new Error(`SQLite legado encontrado em ${SQLITE_PRODUCAO}. Configure SQLITE_MIGRAR_DE para iniciar a cópia.`);
      }
      if (!fs.existsSync(caminho)) throw new Error(`Arquivo não encontrado: ${caminho}`);

      for (const nome of ORDEM) {
        const [{ n }] = await tx.$queryRawUnsafe(`SELECT COUNT(*)::int AS n FROM "${nome}"`);
        if (n > 0) {
          throw new Error(`O Postgres de destino já tem dados em "${nome}" (${n} linhas). Use um banco vazio.`);
        }
      }

      sqlite = new DatabaseSync(caminho, { readOnly: true });
      const tabelasSqlite = new Set(
        sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name),
      );
      if (!tabelasSqlite.has("User")) throw new Error("O SQLite informado não contém a tabela User.");

      for (const nome of ORDEM) {
        if (!tabelasSqlite.has(nome)) {
          console.warn(`- ${nome}: não existe no SQLite, pulando.`);
          continue;
        }
        const modelo = modelos.get(nome);
        const escalares = modelo.fields.filter((f) => f.kind === "scalar" || f.kind === "enum");
        const colunas = new Set(sqlite.prepare(`PRAGMA table_info("${nome}")`).all().map((c) => c.name));
        const ausentes = escalares.filter((f) => !colunas.has(f.name)).map((f) => f.name);
        if (ausentes.length) console.warn(`- ${nome}: colunas ausentes no SQLite (ficam com o padrão): ${ausentes.join(", ")}`);
        const campos = escalares.filter((f) => colunas.has(f.name));

        const linhas = sqlite.prepare(`SELECT * FROM "${nome}" ORDER BY id`).all();
        const dados = linhas.map((l) => Object.fromEntries(campos.map((f) => [f.name, converter(f, l[f.name])])));

        const delegate = tx[nome.charAt(0).toLowerCase() + nome.slice(1)];
        for (let i = 0; i < dados.length; i += LOTE) {
          await delegate.createMany({ data: dados.slice(i, i + LOTE) });
        }
        // Próximo id = maior id copiado + 1
        await tx.$executeRawUnsafe(
          `SELECT setval(pg_get_serial_sequence('"${nome}"', 'id'), COALESCE((SELECT MAX(id) FROM "${nome}"), 1), (SELECT MAX(id) FROM "${nome}") IS NOT NULL)`,
        );
        const copiados = await delegate.count();
        if (copiados !== dados.length) {
          throw new Error(`Contagens diferentes em ${nome}: SQLite ${dados.length}, Postgres ${copiados}.`);
        }
        console.log(`- ${nome}: ${copiados} linha(s)`);
      }
      await tx.sqliteMigration.create({ data: MARCADOR });
      return true;
    },
    { timeout: 15 * 60 * 1000, maxWait: 30 * 1000 },
  );

  if (copiou) console.log("\nCópia concluída e conferida.");
} catch (err) {
  console.error(`\nFalhou: ${err.message}`);
  console.error("Nada foi gravado (a cópia roda numa transação única).");
  process.exitCode = 1;
} finally {
  sqlite?.close();
  await prisma.$disconnect();
}
