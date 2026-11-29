import assert from "node:assert/strict";
import test from "node:test";
import { medirCaixa } from "../../public/js/medir-geometria.js";

function foto(comprimento, outroLado, projetar) {
  const retangulo = (x, y, largura, altura) => [
    projetar(x, y),
    projetar(x + largura, y),
    projetar(x + largura, y + altura),
    projetar(x, y + altura),
  ];
  return {
    marcador: retangulo(35, 25, 50, 50),
    cantos: retangulo(0, 0, comprimento, outroLado),
  };
}

const superior = (x, y) => {
  const escala = 1 + 0.001 * x + 0.0008 * y;
  return { x: (0.18 + 0.002 * x + 0.0002 * y) / escala, y: (0.2 + 0.0004 * x + 0.002 * y) / escala };
};
const lateral = (x, y) => {
  const escala = 1 + 0.0012 * x + 0.0004 * y;
  return { x: (0.75 - 0.0003 * x - 0.002 * y) / escala, y: (0.12 + 0.0025 * x - 0.0002 * y) / escala };
};

test("mede as duas faces em centímetros com perspectiva e orientação diferentes", () => {
  const topo = foto(300, 200, superior);
  // Os cantos da lateral podem ser marcados a partir de outra quina.
  const lado = foto(300, 150, lateral);
  lado.cantos.push(lado.cantos.shift());
  const medidas = medirCaixa(topo, lado);
  for (const [dimensao, esperado] of Object.entries({ largura: 20, altura: 15, comprimento: 30 })) {
    assert.ok(Math.abs(medidas[dimensao] - esperado) < 0.001, dimensao);
  }
});

test("rejeita divergência de comprimento acima de 12% entre as vistas", () => {
  assert.throws(() => medirCaixa(foto(300, 200, superior), foto(350, 150, lateral)), /comprimento divergiu/);
});

test("rejeita cantos marcados fora da ordem em que contornam a face", () => {
  const topo = foto(300, 200, superior);
  const [a, b, c, d] = topo.cantos;
  topo.cantos = [a, c, b, d];
  assert.throws(() => medirCaixa(topo, foto(300, 150, lateral)), /Vista superior.*contornando/);
});
