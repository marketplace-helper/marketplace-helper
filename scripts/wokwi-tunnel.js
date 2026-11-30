import { spawn } from "node:child_process";
import "dotenv/config";

const port = Number(process.env.PORT) || 3333;
const tunnel = spawn("cloudflared", ["tunnel", "--url", `http://127.0.0.1:${port}`], {
  stdio: "inherit",
});

tunnel.on("error", (error) => {
  console.error(error.code === "ENOENT"
    ? "Instale o cloudflared e deixe o executável disponível no PATH. Veja docs/INTEGRACAO.md."
    : error.message);
  process.exitCode = 1;
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => tunnel.kill(signal));
}
tunnel.on("exit", (code) => { process.exitCode = code ?? 0; });
