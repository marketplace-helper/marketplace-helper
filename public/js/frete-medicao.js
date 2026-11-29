import { medirCaixa } from "./frete-geometria.js";

const aplicar = document.getElementById("fc-aplicar-medidas");
const resultado = document.getElementById("fc-medicao-status");
const formato = new Intl.NumberFormat("pt-BR", { useGrouping: false, maximumFractionDigits: 2 });

function mensagem(elemento, texto, cor = "muted") {
  elemento.textContent = texto;
  elemento.className = `small mt-2 mb-0 text-${cor}`;
}

const fotos = Array.from(document.querySelectorAll("[data-fc-foto]"), configurarFoto);

function atualizarAplicar() {
  aplicar.disabled = !fotos.every((foto) => foto.marcador && foto.cantos.length === 4);
  mensagem(resultado, "");
}

function configurarFoto(painel) {
  const input = painel.querySelector('input[type="file"]');
  const status = painel.querySelector("[data-foto-status]");
  const preview = painel.querySelector("[data-foto-preview]");
  const canvas = painel.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const desfazer = painel.querySelector("[data-foto-desfazer]");
  const foto = { marcador: null, cantos: [] };
  let imagem;
  let worker;
  let revisao = 0;
  let arraste;
  let cursor;

  function desenhar() {
    if (!foto.marcador) return;
    const { width, height } = canvas;
    const raio = Math.max(width, height) / 85;
    ctx.drawImage(imagem, 0, 0);

    function contorno(pontos, cor, fechar) {
      ctx.beginPath();
      pontos.forEach(({ x, y }, index) => {
        if (index === 0) ctx.moveTo(x * width, y * height);
        else ctx.lineTo(x * width, y * height);
      });
      if (fechar) ctx.closePath();
      ctx.lineWidth = raio / 2;
      ctx.strokeStyle = "#111";
      ctx.stroke();
      ctx.lineWidth = raio / 4;
      ctx.strokeStyle = cor;
      ctx.stroke();
    }

    contorno(foto.marcador, "#72ffb0", true);
    contorno(foto.cantos, "#ffda6a", foto.cantos.length === 4);
    foto.cantos.forEach(({ x, y }, index) => {
      ctx.beginPath();
      ctx.arc(x * width, y * height, raio, 0, 2 * Math.PI);
      ctx.fillStyle = "#ffda6a";
      ctx.fill();
      ctx.strokeStyle = "#111";
      ctx.stroke();
      ctx.font = `bold ${raio * 1.45}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#111";
      ctx.fillText(String(index + 1), x * width, y * height);
    });

    if (cursor) {
      const dx = raio / width;
      const dy = raio / height;
      contorno([{ x: cursor.x - dx, y: cursor.y }, { x: cursor.x + dx, y: cursor.y }], "#fff", false);
      contorno([{ x: cursor.x, y: cursor.y - dy }, { x: cursor.x, y: cursor.y + dy }], "#fff", false);
    }
  }

  function atualizarCantos() {
    const total = foto.cantos.length;
    desfazer.disabled = total === 0;
    mensagem(status, `ArUco ID 0 detectado. ${total} de 4 cantos marcados.`, total === 4 ? "success" : "muted");
    atualizarAplicar();
    desenhar();
  }

  function falha(texto) {
    worker?.terminate();
    worker = null;
    imagem = null;
    input.value = "";
    mensagem(status, texto, "danger");
  }

  input.addEventListener("change", async () => {
    const arquivo = input.files[0];
    if (!arquivo) return;
    const atual = ++revisao;
    worker?.terminate();
    worker = null;
    imagem = null;
    arraste = cursor = null;
    foto.marcador = null;
    foto.cantos = [];
    preview.hidden = true;
    atualizarAplicar();
    mensagem(status, "Analisando foto…");

    let bitmap;
    try {
      bitmap = await createImageBitmap(arquivo);
    } catch {
      if (atual === revisao) falha("Não foi possível abrir a imagem. Tente um arquivo JPG, PNG ou WebP.");
      return;
    }
    try {
      if (atual !== revisao) return;
      imagem = document.createElement("canvas");
      const escala = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
      imagem.width = Math.max(1, Math.round(bitmap.width * escala));
      imagem.height = Math.max(1, Math.round(bitmap.height * escala));
      const pixels = imagem.getContext("2d", { willReadFrequently: true });
      pixels.fillStyle = "#fff";
      pixels.fillRect(0, 0, imagem.width, imagem.height);
      pixels.drawImage(bitmap, 0, 0, imagem.width, imagem.height);

      const amostra = pixels.getImageData(0, 0, imagem.width, imagem.height);
      worker = new Worker("/js/frete-aruco-worker.js");
      worker.onmessage = ({ data }) => {
        if (atual !== revisao) return;
        if (data.error) {
          falha(data.error);
          return;
        }
        worker.terminate();
        worker = null;
        foto.marcador = data.corners;
        canvas.width = imagem.width;
        canvas.height = imagem.height;
        preview.hidden = false;
        atualizarCantos();
      };
      worker.onerror = () => {
        if (atual === revisao) falha("Não foi possível analisar a foto. Tente selecioná-la novamente.");
      };
      worker.postMessage(amostra, [amostra.data.buffer]);
    } catch {
      falha("Não foi possível analisar a foto. Tente selecioná-la novamente.");
    } finally {
      bitmap.close();
    }
  });

  const limitar = (valor) => Math.min(1, Math.max(0, valor));

  function posicao(evento) {
    const area = canvas.getBoundingClientRect();
    return {
      x: limitar((evento.clientX - area.left - canvas.clientLeft) / canvas.clientWidth),
      y: limitar((evento.clientY - area.top - canvas.clientTop) / canvas.clientHeight),
    };
  }

  function marcar(ponto) {
    if (foto.cantos.length === 4) return;
    foto.cantos.push(ponto);
    atualizarCantos();
  }

  canvas.addEventListener("pointerdown", (evento) => {
    if (evento.button !== 0 || !evento.isPrimary) return;
    cursor = null;
    const ponto = posicao(evento);
    const indice = foto.cantos.findIndex(({ x, y }) =>
      Math.hypot((x - ponto.x) * canvas.clientWidth, (y - ponto.y) * canvas.clientHeight) <= 12);
    if (indice < 0) {
      marcar(ponto);
      return;
    }
    arraste = { indice, pointerId: evento.pointerId };
    canvas.setPointerCapture(evento.pointerId);
    desenhar();
  });

  canvas.addEventListener("pointermove", (evento) => {
    if (arraste?.pointerId !== evento.pointerId) return;
    foto.cantos[arraste.indice] = posicao(evento);
    mensagem(resultado, "");
    desenhar();
  });

  canvas.addEventListener("lostpointercapture", () => { arraste = null; });

  canvas.addEventListener("keydown", (evento) => {
    const movimentos = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (evento.key === "Enter") {
      evento.preventDefault();
      marcar(cursor ?? { x: 0.5, y: 0.5 });
      return;
    }
    const movimento = movimentos[evento.key];
    if (!movimento) return;
    evento.preventDefault();
    const anterior = cursor ?? { x: 0.5, y: 0.5 };
    const passo = evento.shiftKey ? 10 : 1;
    cursor = {
      x: limitar(anterior.x + movimento[0] * passo / canvas.clientWidth),
      y: limitar(anterior.y + movimento[1] * passo / canvas.clientHeight),
    };
    desenhar();
  });

  canvas.addEventListener("blur", () => {
    cursor = null;
    desenhar();
  });

  desfazer.addEventListener("click", () => {
    foto.cantos.pop();
    atualizarCantos();
    canvas.focus();
  });

  return foto;
}

aplicar.addEventListener("click", () => {
  try {
    const medidas = medirCaixa(...fotos);
    const campos = Object.entries(medidas).map(([nome, valor]) => {
      const campo = document.getElementById(`fc-${nome}`);
      campo.value = formato.format(valor);
      return campo;
    });
    campos[0].dispatchEvent(new Event("input", { bubbles: true }));
    mensagem(resultado, "Largura, altura e comprimento preenchidos abaixo. Você pode ajustar as medidas no formulário.", "success");
  } catch (erro) {
    mensagem(resultado, erro.message, "danger");
  }
});
