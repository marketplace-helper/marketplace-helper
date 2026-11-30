// A geometria segue a medição do app mobile: uma homografia por face,
// usando a orientação e o lado de 50 mm do quadrado preto do ArUco.
const TAMANHO_MARCADOR_MM = 50;
const TOLERANCIA_COMPRIMENTO = 0.12;
const EPSILON = 1e-10;

function resolverSistema(linhas) {
  const size = linhas.length;
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let row = col + 1; row < size; row++) {
      if (Math.abs(linhas[row][col]) > Math.abs(linhas[pivot][col])) pivot = row;
    }
    const divisor = linhas[pivot][col];
    if (Math.abs(divisor) < EPSILON) {
      throw new Error("Não foi possível corrigir a perspectiva. Escolha uma foto menos inclinada.");
    }
    [linhas[col], linhas[pivot]] = [linhas[pivot], linhas[col]];
    for (let cell = col; cell <= size; cell++) linhas[col][cell] /= divisor;

    for (let row = 0; row < size; row++) {
      if (row === col) continue;
      const factor = linhas[row][col];
      for (let cell = col; cell <= size; cell++) linhas[row][cell] -= factor * linhas[col][cell];
    }
  }
  return linhas.map((row) => row[size]);
}

function homografia(marcador) {
  const lado = TAMANHO_MARCADOR_MM;
  const alvo = [[0, 0], [lado, 0], [lado, lado], [0, lado]];
  const linhas = marcador.flatMap(({ x, y }, index) => {
    const [u, v] = alvo[index];
    return [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v],
    ];
  });
  return resolverSistema(linhas);
}

function medirFace({ marcador, cantos }) {
  const h = homografia(marcador);
  const denominador = ({ x, y }) => h[6] * x + h[7] * y + 1;
  const ladoVisivel = Math.sign(denominador(marcador[0]));
  const pontos = cantos.map(({ x, y }) => {
    const escala = denominador({ x, y });
    if (Math.abs(escala) < EPSILON || Math.sign(escala) !== ladoVisivel) {
      throw new Error("Não foi possível corrigir a perspectiva. Escolha uma foto menos inclinada.");
    }
    return {
      x: (h[0] * x + h[1] * y + h[2]) / escala,
      y: (h[3] * x + h[4] * y + h[5]) / escala,
    };
  });
  const lados = pontos.map(({ x, y }, index) => {
    const proximo = pontos[(index + 1) % 4];
    return { x: proximo.x - x, y: proximo.y - y };
  });
  const giros = lados.map(({ x, y }, index) => {
    const proximo = lados[(index + 1) % 4];
    return x * proximo.y - y * proximo.x;
  });
  if (giros.some((giro) => Math.abs(giro) < 1e-6 || Math.sign(giro) !== Math.sign(giros[0]))) {
    throw new Error("Marque os quatro cantos contornando a face da caixa, em sentido horário.");
  }

  const medirPar = (a, b) => {
    const soma = Math.hypot(a.x, a.y) + Math.hypot(b.x, b.y);
    return { medida: soma / 2, alinhamento: (Math.abs(a.x) + Math.abs(b.x)) / soma };
  };
  const parA = medirPar(lados[0], lados[2]);
  const parB = medirPar(lados[1], lados[3]);
  // Os lados mais alinhados ao eixo horizontal do marcador definem o comprimento.
  const [comprimento, outro] = parA.alinhamento >= parB.alinhamento ? [parA, parB] : [parB, parA];
  if (![comprimento.medida, outro.medida].every((valor) => Number.isFinite(valor) && valor > 0)) {
    throw new Error("Não foi possível medir a face. Confira os cantos marcados.");
  }
  return { comprimento: comprimento.medida, outro: outro.medida };
}

export function medirCaixa(fotoSuperior, fotoLateral) {
  const [superior, lateral] = [fotoSuperior, fotoLateral].map((foto, index) => {
    const vista = index === 0 ? "Vista superior" : "Vista lateral";
    if (foto.marcador?.length !== 4 || foto.cantos.length !== 4) {
      throw new Error(`${vista}: selecione uma foto com o marcador e marque os quatro cantos.`);
    }
    try {
      return medirFace(foto);
    } catch (erro) {
      throw new Error(`${vista}: ${erro.message}`);
    }
  });
  const comprimento = (superior.comprimento + lateral.comprimento) / 2;
  if (Math.abs(superior.comprimento - lateral.comprimento) / comprimento > TOLERANCIA_COMPRIMENTO) {
    throw new Error("O comprimento divergiu entre as fotos. Confira os cantos e o alinhamento do marcador nas duas vistas.");
  }
  return { largura: superior.outro / 10, altura: lateral.outro / 10, comprimento: comprimento / 10 };
}
