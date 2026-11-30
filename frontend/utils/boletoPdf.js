// Gera PDFs (boleto e contrato de empréstimo) e abre o "compartilhar" do celular
// (salvar, WhatsApp, e-mail, imprimir...).
//
// O banco monta o documento (layout, código de barras, CPF mascarado, contrato conferido)
// e devolve o HTML. Aqui ele vira PDF dentro do próprio celular (expo-print) e é compartilhado
// (expo-sharing). O PDF fica só no aparelho de quem pediu.

import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Alert } from "react-native";

import { apiRequest } from "../services/api";

// Pede o HTML ao servidor, transforma em PDF (A4) e compartilha.
async function shareDocument(endpoint, body, title) {
  try {
    const { html } = await apiRequest(endpoint, { method: "POST", body: JSON.stringify(body) });

    // A4 em pontos (72 por polegada): 595 x 842.
    const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });

    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: title, UTI: "com.adobe.pdf" });
    } else {
      Alert.alert("PDF gerado", "O compartilhamento não está disponível neste aparelho.");
    }
  } catch (err) {
    Alert.alert("Não foi possível gerar o PDF", err.message || "Tente novamente.");
  }
}

// Boleto, pela linha digitável.
export const shareBoletoPdf = (digitableLine) =>
  shareDocument("/api/boletos/documento", { code: digitableLine }, "Boleto Parabon Bank");

// Contrato (CCB) de um empréstimo meu.
export const shareContractPdf = (loanId) =>
  shareDocument(`/api/credito/emprestimos/${loanId}/contrato`, {}, "Contrato de empréstimo");

// Apólice de um seguro meu (o servidor confere a impressão digital antes de montar).
export const sharePolicyPdf = (policyId) =>
  shareDocument(`/api/seguros/${policyId}/apolice`, {}, "Apólice de seguro");

// Extrato oficial do período (com os mesmos filtros da tela e código de autenticação).
// Com "companyId": o relatório da empresa, tirado pelo dono (acesso de leitura).
export const shareStatementPdf = (filters, companyId) =>
  shareDocument(companyId ? `/api/empresas/${companyId}/extrato/documento` : "/api/extrato/documento", filters, "Extrato Parabon Bank");

// Comprovante de uma movimentação.
export const shareReceiptPdf = (transactionId) =>
  shareDocument(`/api/extrato/${transactionId}/comprovante`, {}, "Comprovante Parabon Bank");
