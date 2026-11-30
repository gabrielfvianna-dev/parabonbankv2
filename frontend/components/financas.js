// Peças comuns das telas de dinheiro: Fatura, Lembretes, Conta e Extrato.
//
// Só aparência: ícones por categoria, nomes e formatação. Todo valor, saldo, limite e
// cálculo vem pronto do servidor (a tela nunca soma dinheiro por conta própria).

export const formatCurrency = (value) =>
  Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Ícone de cada categoria de compra no cartão (fatura).
export const PURCHASE_CATEGORIES = {
  MERCADO: { name: "Mercado", icon: "cart-outline" },
  RESTAURANTE: { name: "Restaurante", icon: "restaurant-outline" },
  TRANSPORTE: { name: "Transporte", icon: "car-outline" },
  COMBUSTIVEL: { name: "Combustível", icon: "flame-outline" },
  SAUDE: { name: "Saúde", icon: "medkit-outline" },
  LAZER: { name: "Lazer", icon: "game-controller-outline" },
  SERVICOS: { name: "Serviços", icon: "construct-outline" },
  COMPRAS: { name: "Compras", icon: "bag-outline" },
  EDUCACAO: { name: "Educação", icon: "school-outline" },
  VIAGEM: { name: "Viagem", icon: "airplane-outline" },
  OUTROS: { name: "Outros", icon: "ellipsis-horizontal" },
};

// Linhas da fatura que não são compras.
export const INVOICE_ITEM_ICONS = {
  PAGAMENTO: "checkmark-done-outline",
  SALDO_ANTERIOR: "time-outline",
  SALDO_TRANSFERIDO: "arrow-forward-outline",
  JUROS_ROTATIVO: "trending-up-outline",
  IOF: "receipt-outline",
  MULTA: "alert-circle-outline",
  MORA: "alert-circle-outline",
  ESTORNO: "arrow-undo-outline",
};

// Categoria das movimentações da conta (extrato).
export const STATEMENT_CATEGORIES = {
  PIX: { icon: "swap-horizontal" },
  BOLETO: { icon: "barcode-outline" },
  CARTAO: { icon: "card-outline" },
  EMPRESTIMO: { icon: "cash-outline" },
  SEGURO: { icon: "shield-checkmark-outline" },
  DEPOSITO: { icon: "wallet-outline" },
  OUTROS: { icon: "ellipsis-horizontal" },
};

export const INVOICE_STATUS = {
  OPEN: "Aberta",
  CLOSED: "Fechada",
  PAID: "Paga",
  ROLLED: "Saldo levado para a próxima",
};

// Etiquetas do contexto (as mesmas que o servidor aceita; ele confere).
export const TAGS = {
  TRABALHO: "Trabalho", CASA: "Casa", FAMILIA: "Família", ALIMENTACAO: "Alimentação", TRANSPORTE: "Transporte",
  SAUDE: "Saúde", LAZER: "Lazer", EDUCACAO: "Educação", PRESENTE: "Presente", CONTAS: "Contas", OUTROS: "Outros",
};

// Data enquanto a pessoa digita: DD-MM-AAAA.
export const formatDateInput = (value) => {
  const d = value.replace(/\D/g, "").slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}-${d.slice(2)}`;
  return `${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4)}`;
};

// Date -> "DD-MM-AAAA" (o formato que o servidor recebe).
export const toApiDate = (date) =>
  `${String(date.getDate()).padStart(2, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${date.getFullYear()}`;

// Só números e uma vírgula.
export const onlyMoney = (text) => text.replace(/[^\d,]/g, "").replace(/(,.*?),/g, "$1");
export const moneyToApi = (text) => String(text || "").replace(/\./g, "").replace(",", ".");

// "2026-11-29T14:03:00" -> "14:03"
export const timeOf = (dateTime) => (dateTime ? String(dateTime).slice(11, 16) : "");
