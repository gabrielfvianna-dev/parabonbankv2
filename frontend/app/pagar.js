// Tela "Pagar": pagamento de boleto.
//
// A pessoa digita ou cola a linha digitável (47 números), o app consulta o boleto
// e mostra para quem vai o dinheiro, o valor e o vencimento. Ela confere e paga com a senha.
// Embaixo ficam os boletos emitidos no CPF/CNPJ dela, para pagar com um toque (ou recusar).
// O valor que vale é o do banco: a tela não manda valor nenhum no pagamento.

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import Input from "../components/Input";
import FaceButton from "../components/FaceButton";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";
import { shareBoletoPdf } from "../utils/boletoPdf";

// R$ no padrão brasileiro.
const formatCurrency = (value) =>
  Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Máscara da linha digitável enquanto a pessoa digita: 99999.99999 99999.999999 99999.999999 9 99999999999999
const formatBoletoCode = (value) => {
  const d = value.replace(/\D/g, "").slice(0, 47);
  const parts = [
    d.slice(0, 5), d.slice(5, 10), d.slice(10, 15), d.slice(15, 21),
    d.slice(21, 26), d.slice(26, 32), d.slice(32, 33), d.slice(33),
  ];
  let text = parts[0];
  if (parts[1]) text += `.${parts[1]}`;
  if (parts[2]) text += ` ${parts[2]}`;
  if (parts[3]) text += `.${parts[3]}`;
  if (parts[4]) text += ` ${parts[4]}`;
  if (parts[5]) text += `.${parts[5]}`;
  if (parts[6]) text += ` ${parts[6]}`;
  if (parts[7]) text += ` ${parts[7]}`;
  return text;
};

// Texto e cor da situação do boleto.
const statusInfo = (item) => {
  if (item.status === "PENDENTE" && item.overdue) return { label: "Vencido", color: theme.colors.wine };
  const map = {
    PENDENTE: { label: "Em aberto", color: theme.colors.burgundy },
    PAGA: { label: "Pago", color: "#247A45" },
    RECUSADA: { label: "Recusado", color: theme.colors.espresso },
    CANCELADA: { label: "Cancelado", color: theme.colors.espresso },
  };
  return map[item.status] || { label: item.status, color: theme.colors.espresso };
};

export default function Pagar() {
  const router = useRouter();

  // Pagamento pelo código.
  const [code, setCode] = useState("");
  const [boleto, setBoleto] = useState(null); // resultado da consulta
  const [password, setPassword] = useState("");
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);

  // Boletos emitidos no meu CPF/CNPJ.
  const [mine, setMine] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadMine = useCallback(async () => {
    try {
      const result = await apiRequest("/api/boletos?role=pagar");
      setMine(result.boletos || []);
    } catch (err) {
      Alert.alert("Erro", err.message || "Não foi possível carregar seus boletos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadMine();
    }, [loadMine])
  );

  // Mudar o código apaga a consulta anterior: sempre se paga o boleto que está na tela.
  function changeCode(value) {
    setCode(formatBoletoCode(value));
    setBoleto(null);
    setPassword("");
  }

  async function check(codeToCheck = code) {
    try {
      setChecking(true);
      const result = await apiRequest("/api/boletos/consultar", {
        method: "POST",
        body: JSON.stringify({ code: codeToCheck }),
      });
      setBoleto(result.boleto);
    } catch (err) {
      setBoleto(null);
      Alert.alert("Boleto não encontrado", err.message);
    } finally {
      setChecking(false);
    }
  }

  // Tocar em "Pagar" num boleto da lista preenche o código e já consulta.
  function payFromList(item) {
    const formatted = formatBoletoCode(item.digitableLine);
    setCode(formatted);
    setPassword("");
    check(formatted);
  }

  async function pay() {
    if (!password) {
      Alert.alert("Senha necessária", "Digite sua senha para pagar.");
      return;
    }
    try {
      setPaying(true);
      const result = await apiRequest("/api/boletos/pagar", {
        method: "POST",
        body: JSON.stringify({ code, password }),
      });
      Alert.alert("Boleto pago", result.message);
      setCode("");
      setBoleto(null);
      setPassword("");
      await loadMine();
    } catch (err) {
      Alert.alert("Não foi possível pagar", err.message);
    } finally {
      setPaying(false);
    }
  }

  function refuse(item) {
    Alert.alert("Recusar boleto", `Recusar o boleto de ${formatCurrency(item.amount)} de ${item.otherParty}?`, [
      { text: "Voltar", style: "cancel" },
      {
        text: "Recusar",
        style: "destructive",
        onPress: async () => {
          try {
            const result = await apiRequest(`/api/boletos/${item.id}/recusar`, { method: "POST" });
            Alert.alert("Pronto", result.message);
            await loadMine();
          } catch (err) {
            Alert.alert("Erro", err.message);
          }
        },
      },
    ]);
  }

  const digits = code.replace(/\D/g, "");

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => router.back()}>
        <Text style={styles.back}>← Voltar</Text>
      </Pressable>

      <Text style={styles.title}>Pagar</Text>
      <Text style={styles.subtitle}>Pague boletos digitando ou colando o código.</Text>

      {/* Código do boleto e consulta */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Pagar boleto</Text>
        <Input
          label="Código do boleto (linha digitável)"
          value={code}
          onChangeText={changeCode}
          placeholder="Digite os 47 números"
          keyboardType="numeric"
        />
        <Button
          title="Consultar boleto"
          variant="secondary"
          onPress={() => check()}
          loading={checking}
          disabled={checking || (digits.length !== 47 && digits.length !== 44)}
        />

        {/* Dados do boleto para conferir antes de pagar */}
        {boleto && (
          <View key={`boleto-${boleto.id}`} style={styles.card}>
            <Text style={styles.cardLabel}>Beneficiário</Text>
            <Text style={styles.cardValue}>{boleto.beneficiary}</Text>
            <Text style={styles.cardLabel}>Pagador</Text>
            <Text style={styles.cardValue}>{boleto.payer}</Text>
            <Text style={styles.cardLabel}>Vencimento</Text>
            <Text style={[styles.cardValue, boleto.overdue && styles.late]}>
              {boleto.dueDate}{boleto.overdue ? " (vencido)" : ""}
            </Text>
            {boleto.description ? (
              <>
                <Text style={styles.cardLabel}>Descrição</Text>
                <Text style={styles.cardValue}>{boleto.description}</Text>
              </>
            ) : null}
            {boleto.installment && (
              <>
                <Text style={styles.cardLabel}>Parcela</Text>
                <Text style={styles.cardValue}>
                  {boleto.installment.number} de {boleto.installment.total} · {boleto.installment.product}
                </Text>
              </>
            )}
            <Text style={styles.amount}>{formatCurrency(boleto.amountDue ?? boleto.amount)}</Text>
            {/* Parcela vencida: o valor já vem com multa de 2% e juros de 1% ao mês. */}
            {boleto.amountDue > boleto.amount && (
              <Text style={styles.late}>
                Valor original {formatCurrency(boleto.amount)} + multa e juros de atraso
              </Text>
            )}
            {boleto.installment?.automaticDebit && boleto.status === "PENDENTE" && (
              <Text style={styles.programmed}>
                Débito automático programado para {boleto.dueDate}. Pagar agora substitui o débito.
              </Text>
            )}

            {/* PDF do boleto consultado (para guardar ou imprimir) */}
            <Pressable onPress={() => shareBoletoPdf(boleto.digitableLine)} style={styles.pdfLink}>
              <Text style={styles.pdfText}>Baixar PDF do boleto</Text>
            </Pressable>

            {boleto.status === "PENDENTE" ? (
              <View style={styles.spaced}>
                <Input
                  label="Sua senha"
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Digite sua senha"
                  secureTextEntry
                />
                <FaceButton action="BOLETO" onToken={setPassword} />
                <Button title="Pagar boleto" onPress={pay} loading={paying} disabled={paying} />
              </View>
            ) : (
              <Text style={[styles.badge, { color: statusInfo(boleto).color, borderColor: statusInfo(boleto).color }]}>
                {statusInfo(boleto).label}
              </Text>
            )}
          </View>
        )}
      </View>

      {/* Boletos emitidos no CPF/CNPJ da pessoa */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Boletos no seu nome</Text>
        {loading ? (
          <ActivityIndicator color={theme.colors.burgundy} />
        ) : mine.length === 0 ? (
          <Text style={styles.empty}>Nenhum boleto emitido para você.</Text>
        ) : (
          mine.map((item) => {
            const info = statusInfo(item);
            return (
              <View key={`meu-${item.id}`} style={styles.item}>
                <View style={styles.itemHeader}>
                  <Text style={styles.itemTitle}>
                    {item.otherParty}
                    {item.installment ? ` · Parcela ${item.installment.number}/${item.installment.total}` : ""}
                  </Text>
                  <Text style={[styles.badge, { color: info.color, borderColor: info.color }]}>{info.label}</Text>
                </View>
                {item.installment && <Text style={styles.detail}>{item.installment.product}</Text>}
                <Text style={styles.itemAmount}>{formatCurrency(item.amountDue ?? item.amount)}</Text>
                {item.installment?.automaticDebit && item.status === "PENDENTE" && (
                  <Text style={styles.programmed}>Débito automático programado</Text>
                )}
                <Text style={styles.detail}>Vencimento: {item.dueDate}</Text>
                {item.description ? <Text style={styles.detail}>{item.description}</Text> : null}
                {item.status === "PENDENTE" && (
                  <View style={styles.actions}>
                    <View style={styles.actionMain}>
                      <Button title="Pagar" onPress={() => payFromList(item)} />
                    </View>
                    {/* Boleto de parcela do banco não se recusa. */}
                    {!item.installment && (
                      <Pressable onPress={() => refuse(item)} style={styles.linkButton}>
                        <Text style={styles.linkText}>Recusar</Text>
                      </Pressable>
                    )}
                  </View>
                )}
                {/* PDF sempre disponível (pago ou recusado sai com marca d'água) */}
                <Pressable onPress={() => shareBoletoPdf(item.digitableLine)} style={styles.pdfLink}>
                  <Text style={styles.pdfText}>PDF do boleto</Text>
                </Pressable>
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.cream,
  },

  content: {
    padding: theme.spacing.lg,
    paddingTop: 55,
  },

  back: {
    color: theme.colors.burgundy,
    fontSize: 16,
    fontWeight: "700",
    marginBottom: theme.spacing.lg,
  },

  title: {
    color: theme.colors.burgundy,
    fontSize: 30,
    fontWeight: "700",
  },

  subtitle: {
    color: theme.colors.espresso,
    fontSize: 15,
    marginTop: 6,
    marginBottom: theme.spacing.lg,
  },

  // Bloco branco de cada parte da tela.
  section: {
    backgroundColor: theme.colors.white,
    padding: theme.spacing.md,
    borderRadius: theme.radius.large,
    marginBottom: theme.spacing.lg,
  },

  sectionTitle: {
    color: theme.colors.espresso,
    fontSize: 19,
    fontWeight: "700",
    marginBottom: theme.spacing.md,
  },

  // Quadro com os dados do boleto consultado.
  card: {
    backgroundColor: theme.colors.cream,
    borderRadius: theme.radius.medium,
    padding: theme.spacing.md,
    marginTop: theme.spacing.md,
  },

  cardLabel: {
    color: theme.colors.espresso,
    fontSize: 12,
    opacity: 0.7,
    marginTop: theme.spacing.sm,
  },

  cardValue: {
    color: theme.colors.espresso,
    fontSize: 15,
    fontWeight: "700",
  },

  amount: {
    color: theme.colors.burgundy,
    fontSize: 26,
    fontWeight: "700",
    marginTop: theme.spacing.md,
  },

  late: {
    color: theme.colors.wine,
  },

  spaced: {
    marginTop: theme.spacing.md,
  },

  // Etiqueta de situação (Em aberto, Vencido, Pago...).
  badge: {
    alignSelf: "flex-start",
    fontSize: 12,
    fontWeight: "700",
    borderWidth: 1,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
    marginTop: theme.spacing.sm,
  },

  empty: {
    color: theme.colors.espresso,
    fontSize: 14,
  },

  // Um boleto da lista.
  item: {
    backgroundColor: theme.colors.cream,
    borderRadius: theme.radius.medium,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },

  itemHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: theme.spacing.sm,
  },

  itemTitle: {
    flex: 1,
    color: theme.colors.espresso,
    fontSize: 15,
    fontWeight: "700",
  },

  itemAmount: {
    color: theme.colors.burgundy,
    fontSize: 20,
    fontWeight: "700",
    marginTop: theme.spacing.xs,
  },

  detail: {
    color: theme.colors.espresso,
    fontSize: 13,
    marginTop: theme.spacing.xs,
  },

  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing.md,
    marginTop: theme.spacing.md,
  },

  actionMain: {
    flex: 1,
  },

  linkButton: {
    alignSelf: "center",
    paddingVertical: theme.spacing.sm,
  },

  linkText: {
    color: theme.colors.wine,
    fontWeight: "700",
    textDecorationLine: "underline",
  },

  // Etiqueta "Débito automático programado" (boleto de parcela).
  programmed: {
    color: theme.colors.burgundy,
    fontSize: 12,
    fontWeight: "700",
    marginTop: theme.spacing.xs,
  },

  // Link "PDF do boleto", na cor da marca.
  pdfLink: {
    alignSelf: "flex-start",
    paddingVertical: theme.spacing.sm,
  },

  pdfText: {
    color: theme.colors.burgundy,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
});
