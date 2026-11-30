// Peças da área de seguros, usadas por app/seguros.js (lista), app/seguro-contratar.js e app/seguro.js.
//
// Só aparência: símbolo e cor de cada seguro, nome dos estados e formatação de dinheiro.
// Preço, cobertura, carência e franquia vêm sempre prontos do servidor (a tela nunca calcula preço).

import theme from "../constants/theme";

export const formatCurrency = (value) =>
  Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Ícone (nome do Ionicons, ver components/Icon.js), cor e ilustração de cada seguro.
//
// Ilustrações: unDraw (https://undraw.co), de Katerina Limpitsouni. Licença do unDraw: uso livre,
// inclusive comercial, sem precisar dar crédito (não pode revender as imagens em pacote).
// A cor de destaque original (roxo) foi trocada pelo vinho do Parabon (#5B0F18).
// Ficam em assets/seguros e vão junto no app: nenhuma imagem é baixada da internet na hora de abrir.
export const PRODUCT_INFO = {
  LIFE: { symbol: "heart-outline", color: theme.colors.burgundy, image: require("../assets/seguros/seguro-vida.svg") },
  PHONE: { symbol: "phone-portrait-outline", color: theme.colors.wine, image: require("../assets/seguros/seguro-celular.svg") },
  CARD_PIX: { symbol: "shield-checkmark-outline", color: theme.colors.burgundy, image: require("../assets/seguros/seguro-cartao-pix.svg") },
  BUSINESS: { symbol: "business-outline", color: theme.colors.espresso, image: require("../assets/seguros/seguro-empresa.svg") },
};

export const POLICY_STATUS = {
  ACTIVE: { text: "Ativo" },
  SUSPENDED: { text: "Suspenso", dark: true },
  CANCELED: { text: "Cancelado", dark: true },
};

export const CLAIM_STATUS = {
  IN_REVIEW: "Em análise",
  APPROVED: "Aprovado",
  DENIED: "Negado",
  PAID: "Indenização paga",
};

export const PLAN_NAMES = { BASIC: "Básico", COMPLETE: "Completo", SINGLE: "Único", CUSTOM: "Personalizado" };

// Data enquanto a pessoa digita: DD-MM-AAAA.
export const formatDate = (value) => {
  const d = value.replace(/\D/g, "").slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}-${d.slice(2)}`;
  return `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}`;
};

// Só números e uma vírgula (valores em reais).
export const onlyMoney = (text) => text.replace(/[^\d,]/g, "").replace(/(,.*?),/g, "$1");

// "1.234,56" ou "1234,5" -> "1234.56" para mandar ao servidor.
export const moneyToApi = (text) => String(text || "").replace(/\./g, "").replace(",", ".");
