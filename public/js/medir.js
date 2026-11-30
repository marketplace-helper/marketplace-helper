// Recebe o peso da balança e salva as medidas do SKU.
(function () {
  const $ = (id) => document.getElementById(id);
  const btnBalanca = $("btnBalanca");
  const labelBalanca = btnBalanca.innerHTML; // para restaurar depois da espera
  const btnSalvar = $("btnSalvarMedicao");
  const labelSalvar = btnSalvar.innerHTML;
  const inputSku = $("medSku");
  const fotos = $("medFotos");
  const inputPeso = $("medPeso");
  const scale = $("medScale");
  const status = $("medScaleStatus");

  const brl = (v) => "R$ " + Number(v).toFixed(2).replace(".", ",");
  const numv = (id) => parseFloat(String($(id).value).replace(",", "."));
  const esc = (s) => String(s).replace(/[&<>]/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[m]));

  let scaleJob = null;
  let skuPesoRecebido;

  function limparPesoRecebido() {
    if (skuPesoRecebido) inputPeso.value = "";
    skuPesoRecebido = null;
    scale.classList.remove("done");
    status.textContent = "Aguardando início da pesagem";
  }

  function atualizarSku() {
    const sku = inputSku.value.trim();
    fotos.disabled = !sku;
    if (scaleJob && scaleJob.sku !== sku) scaleJob.cancelled = true;
    if (skuPesoRecebido && skuPesoRecebido !== sku) limparPesoRecebido();
  }

  inputSku.addEventListener("input", atualizarSku);
  window.addEventListener("pageshow", atualizarSku);
  atualizarSku();
  inputPeso.addEventListener("input", () => {
    if (skuPesoRecebido) {
      skuPesoRecebido = null;
      limparPesoRecebido();
    }
  });

  async function consultarPeso(sku) {
    const response = await fetch("/medir/peso?sku=" + encodeURIComponent(sku), {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (response.redirected || response.status === 401) {
      throw Object.assign(new Error("Entre novamente para usar a balança."), { status: 401 });
    }
    const dados = await response.json().catch(() => null);
    if (!response.ok || !dados?.ok) {
      throw Object.assign(new Error(dados?.error || "Não foi possível consultar o peso do SKU."),
        { status: response.status });
    }
    return dados;
  }

  btnBalanca.addEventListener("click", async () => {
    if (scaleJob) {
      scaleJob.cancelled = true;
      status.textContent = "Encerrando a espera…";
      return;
    }
    if (btnSalvar.disabled) return;

    const sku = inputSku.value.trim();
    if (!sku) {
      status.textContent = "Informe o SKU antes de pesar.";
      inputSku.focus();
      return;
    }

    const job = { sku, cancelled: false };
    scaleJob = job;
    limparPesoRecebido();
    scale.classList.add("scanning");
    status.textContent = "Consultando o peso do SKU…";
    btnBalanca.innerHTML = '<i class="bi bi-x-circle"></i> Cancelar espera';
    btnSalvar.disabled = true;

    try {
      const { pesagemId: pesagemAnterior } = await consultarPeso(sku);
      if (!job.cancelled) status.textContent = "Aguardando pesagem. Pressione ENVIAR no Wokwi.";
      const limite = performance.now() + 60000;
      while (!job.cancelled && performance.now() < limite) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (job.cancelled) break;
        let leitura;
        try {
          leitura = await consultarPeso(sku);
        } catch (erro) {
          if (erro.status && erro.status < 500) throw erro;
          continue;
        }
        if (job.cancelled) break;
        const { pesoReal: peso, pesagemId } = leitura;
        if (pesagemId && pesagemId !== pesagemAnterior && Number.isFinite(peso) && peso > 0) {
          inputPeso.value = String(peso).replace(".", ",");
          skuPesoRecebido = sku;
          scale.classList.add("done");
          status.textContent = "Peso recebido";
          return;
        }
      }
      status.textContent = job.cancelled
        ? "Espera encerrada."
        : "Nenhuma pesagem chegou. Confira o SKU e o resultado do envio no Wokwi.";
    } catch (erro) {
      status.textContent = job.cancelled ? "Espera encerrada." : erro.message;
    } finally {
      scale.classList.remove("scanning");
      scaleJob = null;
      btnBalanca.innerHTML = labelBalanca;
      btnSalvar.disabled = false;
    }
  });

  // --- Salvar + comparar ---
  btnSalvar.addEventListener("click", async function () {
    const sku = inputSku.value.trim();
    if (!sku) {
      alert("Informe o SKU do produto.");
      inputSku.focus();
      return;
    }
    if (!(numv("medL") > 0 && numv("medA") > 0 && numv("medC") > 0 && numv("medPeso") > 0)) {
      alert("Preencha as dimensões e o peso (meça ou digite).");
      return;
    }
    btnSalvar.disabled = true;
    btnSalvar.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Salvando…';
    try {
      const r = await fetch("/produtos/medidas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku,
          largura: $("medL").value,
          altura: $("medA").value,
          comprimento: $("medC").value,
          pesoReal: $("medPeso").value,
        }),
      });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || "falha");
      renderResult(data, sku);
    } catch (e) {
      alert("Erro ao salvar: " + e.message);
    } finally {
      btnSalvar.disabled = false;
      btnSalvar.innerHTML = labelSalvar;
    }
  });

  function kpi(label, val) {
    return '<div class="col"><div class="kpi-label">' + label + "</div><div class=\"fw-bold fs-5\">" + val + "</div></div>";
  }

  function renderResult(data, sku) {
    const res = $("medResult");
    const body = $("medResultBody");
    const cub = (data.largura * data.altura * data.comprimento) / 6000;
    const cons = Math.max(data.pesoReal, cub);

    let html = '<div class="fw-semibold mb-2"><i class="bi bi-rulers text-primary"></i> Resultado — SKU ' + esc(sku) + "</div>";
    html += '<div class="row text-center g-2 mb-2">';
    html += kpi("Cubagem", cub.toFixed(3).replace(".", ",") + " kg");
    html += kpi("Peso considerado", cons.toFixed(3).replace(".", ",") + " kg");
    html += "</div>";

    const cmp = data.comparacao;
    if (data.afetados === 0) {
      html += '<div class="alert alert-warning mb-0"><i class="bi bi-exclamation-triangle"></i> Nenhum anúncio com o SKU <strong>' + esc(sku) + "</strong>. As medidas não foram vinculadas — escolha um SKU existente.</div>";
    } else if (!cmp || cmp.freteCobrado == null) {
      html += '<div class="alert alert-secondary mb-0">Medidas salvas em <strong>' + data.afetados + "</strong> anúncio(s). Ainda sem frete cobrado para comparar (rode um <strong>Atualizar</strong> em Anúncios).</div>";
    } else {
      const delta = cmp.delta;
      html += '<div class="row text-center g-2">';
      html += kpi("Frete cobrado", brl(cmp.freteCobrado));
      html += kpi("Frete real", brl(cmp.freteReal));
      html += "</div>";
      html += '<div class="text-center mt-3">';
      if (cmp.divergente) {
        const dir = delta > 0 ? "acima" : "abaixo";
        html += '<span class="badge text-bg-danger fs-6"><i class="bi bi-exclamation-triangle"></i> Frete divergente — real ' + dir + " do cobrado em " + brl(Math.abs(delta)) + "</span>";
      } else {
        html += '<span class="badge text-bg-success fs-6"><i class="bi bi-check-circle"></i> Frete coerente (Δ ' + brl(Math.abs(delta)) + ")</span>";
      }
      html += "</div>";
      html += '<p class="text-muted small text-center mt-2 mb-0">Aplicado a ' + data.afetados + ' anúncio(s) do SKU. Veja todos em <a href="/produtos">Produtos</a>.</p>';
    }
    body.innerHTML = html;
    res.classList.remove("d-none");
    res.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
})();
