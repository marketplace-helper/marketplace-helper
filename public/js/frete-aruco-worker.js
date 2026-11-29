/* global AR, importScripts */
importScripts("/vendor/js-aruco2/cv.js", "/vendor/js-aruco2/aruco.js");

const detector = new AR.Detector({ dictionaryName: "ARUCO", maxHammingDistance: 2 });

function* amostras(image) {
  // A resolução maior preserva a posição dos cantos usada para calcular a escala.
  yield image;
  const maxSide = Math.max(image.width, image.height);
  if (maxSide > 720) {
    const scale = 720 / maxSide;
    const source = new OffscreenCanvas(image.width, image.height);
    source.getContext("2d").putImageData(image, 0, 0);
    const small = new OffscreenCanvas(
      Math.max(1, Math.round(image.width * scale)),
      Math.max(1, Math.round(image.height * scale)),
    );
    const ctx = small.getContext("2d");
    ctx.drawImage(source, 0, 0, small.width, small.height);
    yield ctx.getImageData(0, 0, small.width, small.height);
  }
}

self.onmessage = ({ data: image }) => {
  const otherIds = new Set();
  for (const sample of amostras(image)) {
    for (const marker of detector.detect(sample)) {
      if (marker.id === 0) {
        self.postMessage({
          corners: marker.corners.map(({ x, y }) => ({ x: x / sample.width, y: y / sample.height })),
        });
        return;
      }
      otherIds.add(marker.id);
    }
  }

  self.postMessage({
    error: otherIds.size
      ? `Marcadores detectados: ${[...otherIds].join(", ")}. Use o ArUco ID 0 disponível acima.`
      : "ArUco ID 0 não encontrado. Escolha uma foto mais nítida, com o marcador inteiro e a margem branca visíveis.",
  });
};
