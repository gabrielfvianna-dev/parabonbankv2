// Regras de CNPJ usadas no cadastro, no login e no "Esqueci minha senha".
//
// Desde julho de 2026 a Receita Federal emite CNPJ com letras (alfanumérico):
// 12 caracteres (números ou letras A-Z) + 2 dígitos verificadores no final.
// Exemplo: 12.ABC.345/01DE-35. Os CNPJs antigos, só com números, continuam valendo.

// Tira pontos, barra, traço e espaços e põe as letras em maiúsculas.
export const normalizeCNPJ = (value) => value.replace(/[\s./-]/g, "").toUpperCase();

// Confere os dois dígitos verificadores.
// Cada caractere vale seu código menos 48: assim "0".."9" valem 0..9 e "A" vale 17.
export const validateCNPJ = (value) => {
  const cnpj = normalizeCNPJ(value);

  // 12 letras/números + 2 números, e não pode ser tudo igual (00.000.000/0000-00).
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) {
    return false;
  }

  const values = [...cnpj].map((char) => char.charCodeAt(0) - 48);
  const weights = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  // Primeiro dígito usa os 12 primeiros caracteres; o segundo, os 13 primeiros.
  for (const size of [12, 13]) {
    const usedWeights = weights.slice(13 - size);
    const sum = values
      .slice(0, size)
      .reduce((total, value, index) => total + value * usedWeights[index], 0);
    const remainder = sum % 11;
    const digit = remainder < 2 ? 0 : 11 - remainder;

    if (digit !== values[size]) {
      return false;
    }
  }

  return true;
};

// Coloca a máscara enquanto a pessoa digita: 00.000.000/0000-00 (aceita letras).
export const formatCNPJ = (value) => {
  const clean = normalizeCNPJ(value).replace(/[^0-9A-Z]/g, "").slice(0, 14);

  if (clean.length <= 2) return clean;
  if (clean.length <= 5) return `${clean.slice(0, 2)}.${clean.slice(2)}`;
  if (clean.length <= 8) return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5)}`;
  if (clean.length <= 12) {
    return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8)}`;
  }
  return `${clean.slice(0, 2)}.${clean.slice(2, 5)}.${clean.slice(5, 8)}/${clean.slice(8, 12)}-${clean.slice(12)}`;
};

// Um campo só para CPF ou CNPJ: até 11 números vira máscara de CPF (000.000.000-00);
// mais que isso, ou com letra (CNPJ novo), vira máscara de CNPJ.
export const formatDocument = (value) => {
  const clean = normalizeCNPJ(value).replace(/[^0-9A-Z]/g, "");
  if (clean.length <= 11 && /^\d*$/.test(clean)) {
    if (clean.length <= 3) return clean;
    if (clean.length <= 6) return `${clean.slice(0, 3)}.${clean.slice(3)}`;
    if (clean.length <= 9) return `${clean.slice(0, 3)}.${clean.slice(3, 6)}.${clean.slice(6)}`;
    return `${clean.slice(0, 3)}.${clean.slice(3, 6)}.${clean.slice(6, 9)}-${clean.slice(9)}`;
  }
  return formatCNPJ(clean);
};

// Data de abertura da empresa (DD-MM-AAAA): precisa existir e não pode ser no futuro.
export const validateOpeningDate = (value) => {
  if (!/^\d{2}-\d{2}-\d{4}$/.test(value)) return false;

  const [day, month, year] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);

  const exists =
    date.getFullYear() === year &&
    date.getMonth() + 1 === month &&
    date.getDate() === day;

  return exists && year >= 1800 && date <= new Date();
};
