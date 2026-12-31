// Foreground do ícone adaptativo Android a partir do ícone KMZ atual.
//
// O ícone novo (assets/icon.svg) é um raster full-bleed opaco: o escudo
// verde já vem sobre o fundo escuro #222126, sem transparência. Se ele for
// usado como foreground do adaptive-icon do jeito que está, o launcher
// mostra um quadrado escuro encolhido dentro da máscara, sobre a cor de
// background antiga — o ícone parece o antigo mesmo com os PNGs novos.
//
// A correção é separar as camadas de verdade:
// - background do adaptive-icon = #222126 (a cor de fundo do ícone novo);
// - foreground = só o desenho (escudo/lente/KMZ), com o fundo escuro
//   removido por keying de cor, sobre transparente.
//
// O interior do escudo tem a mesma cor do fundo, então ele também fica
// transparente e mostra o background — visualmente idêntico ao ícone
// aprovado, sem a borda do quadrado e com alpha de verdade para a
// máscara/parallax/ícone temático do Android.

export const ICON_BACKGROUND = '#222126';

// Distância de cor (RGB) abaixo da qual o pixel é fundo (alpha 0) e acima
// da qual é desenho (alpha 255). Entre os dois, alpha parcial para o
// anti-aliasing e o brilho verde/vermelho não criarem franja dura.
const KEY_LOW = 14;
const KEY_HIGH = 52;

// Recebe um buffer RGBA cru (sharp .raw()) e devolve o mesmo buffer com o
// alpha recalculado. A cor de fundo é amostrada dos 4 cantos, então a
// função acompanha o ícone se a arte mudar de tom.
export function keyOutIconBackground(data, width, height) {
  const corners = [
    0,
    (width - 1) * 4,
    (height - 1) * width * 4,
    ((height - 1) * width + width - 1) * 4,
  ];
  const bg = [0, 1, 2].map(
    (channel) =>
      corners.reduce((sum, offset) => sum + data[offset + channel], 0) /
      corners.length,
  );

  for (let i = 0; i < data.length; i += 4) {
    const dr = data[i] - bg[0];
    const dg = data[i + 1] - bg[1];
    const db = data[i + 2] - bg[2];
    const distance = Math.sqrt(dr * dr + dg * dg + db * db);
    const factor = Math.min(
      1,
      Math.max(0, (distance - KEY_LOW) / (KEY_HIGH - KEY_LOW)),
    );
    data[i + 3] = Math.round(255 * factor);
  }
  return data;
}
