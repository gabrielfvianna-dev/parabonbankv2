// Tela "Cobrar": emitir boleto para outra pessoa do Parabon Bank.
//
// A pessoa informa o CPF ou CNPJ de quem vai pagar, o valor, o vencimento e uma descrição.
// O banco gera o boleto (linha digitável de 47 números) e a tela permite compartilhar o código.
// O boleto também aparece para quem vai pagar, na tela "Pagar".
// Embaixo ficam os boletos emitidos, com a situação de cada um (e cancelar os que estão em aberto).

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import Input from "../components/Input";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";
import { shareBoletoPdf } from "../utils/boletoPdf";
import { formatDocument } from "../utils/documentos";

const formatCurrency = (value) =>
  Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Coloca os traços na data enquanto a pessoa digita: DD-MM-AAAA.
const formatDate = (value) => {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
};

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

// Abre o "compartilhar" do celular com a linha digitável (WhatsApp, e-mail, copiar...).
async function shareBoleto(item) {
  try {
    await Share.share({
      message:
        `Boleto Parabon Bank - ${formatCurrency(item.amount)}, vencimento ${item.dueDate}\n` +
        `Linha digitável: ${item.digitableLine}`,
    });
  } catch {
    // a pessoa fechou o compartilhamento: nada a fazer
  }
}

export default function Cobrar() {
  const router = useRouter();

  // Formulário.
  const [payerDocument, setPayerDocument] = useState("");
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null); // boleto que acabou de ser gerado

  // Boletos que emiti.
  const [sent, setSent] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadSent = useCallback(async () => {
    try {
      const result = await apiRequest("/api/boletos?role=emitidos");
      setSent(result.boletos || []);
    } catch (err) {
      Alert.alert("Erro", err.message || "Não foi possível carregar seus boletos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadSent();
    }, [loadSent])
  );

  async function create() {
    try {
      setCreating(true);
      const result = await apiRequest("/api/boletos", {
        method: "POST",
        body: JSON.stringify({
          payerDocument,
          amount: amount.replace(",", "."),
          dueDate,
          description: description.trim(),
        }),
      });
      setCreated(result.boleto);
      setPayerDocument("");
      setAmount("");
      setDueDate("");
      setDescription("");
      await loadSent();
    } catch (err) {
      Alert.alert("Não foi possível gerar o boleto", err.message);
    } finally {
      setCreating(false);
    }
  }

  function cancel(item) {
    Alert.alert("Cancelar boleto", `Cancelar o boleto de ${formatCurrency(item.amount)} para ${item.otherParty}?`, [
      { text: "Voltar", style: "cancel" },
      {
        text: "Cancelar boleto",
        style: "destructive",
        onPress: async () => {
          try {
            const result = await apiRequest(`/api/boletos/${item.id}/cancelar`, { method: "POST" });
            Alert.alert("Pronto", result.message);
            await loadSent();
          } catch (err) {
            Alert.alert("Erro", err.message);
          }
        },
      },
    ]);
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Pressable onPress={() => router.back()}>
        <Text style={styles.back}>← Voltar</Text>
      </Pressable>

      <Text style={styles.title}>Cobrar</Text>
      <Text style={styles.subtitle}>Emita um boleto para outra pessoa ou empresa pagar.</Text>

      {/* Formulário do boleto */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Novo boleto</Text>
        <Input
          label="CPF ou CNPJ de quem vai pagar"
          value={payerDocument}
          onChangeText={(value) => setPayerDocument(formatDocument(value))}
          placeholder="CPF ou CNPJ"
          autoCapitalize="characters"
        />
        <Input label="Valor" value={amount} onChangeText={setAmount} placeholder="Ex.: 150,00" keyboardType="decimal-pad" />
        <Input
          label="Vencimento"
          value={dueDate}
          onChangeText={(value) => setDueDate(formatDate(value))}
          placeholder="DD-MM-AAAA"
          keyboardType="numeric"
        />
        <Input
          label="Descrição (opcional)"
          value={description}
          onChangeText={setDescription}
          placeholder="Ex.: mensalidade de dezembro"
          autoCapitalize="sentences"
          maxLength={140}
        />
        <Button
          title="Gerar boleto"
          onPress={create}
          loading={creating}
          disabled={creating || !payerDocument || !amount || dueDate.length !== 10}
        />

        {/* Boleto recém-gerado: código para copiar (toque longo) ou compartilhar */}
        {created && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Boleto gerado para {created.payer}</Text>
            <Text style={styles.amount}>{formatCurrency(created.amount)}</Text>
            <Text style={styles.detail}>Vencimento: {created.dueDate}</Text>
            <Text style={styles.cardLabel}>Linha digitável (toque e segure para copiar)</Text>
            <Text selectable style={styles.line}>{created.digitableLine}</Text>
            {/* PDF no layout de boleto bancário, com código de barras */}
            <Button title="Baixar PDF do boleto" onPress={() => shareBoletoPdf(created.digitableLine)} />
            <View style={styles.gap} />
            <Button title="Compartilhar só o código" variant="secondary" onPress={() => shareBoleto(created)} />
          </View>
        )}
      </View>

      {/* Boletos que emiti */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Boletos que emiti</Text>
        {loading ? (
          <ActivityIndicator color={theme.colors.burgundy} />
        ) : sent.length === 0 ? (
          <Text style={styles.empty}>Você ainda não emitiu boletos.</Text>
        ) : (
          sent.map((item) => {
            const info = statusInfo(item);
            return (
              <View key={`emitido-${item.id}`} style={styles.item}>
                <View style={styles.itemHeader}>
                  <Text style={styles.itemTitle}>Para {item.otherParty}</Text>
                  <Text style={[styles.badge, { color: info.color, borderColor: info.color }]}>{info.label}</Text>
                </View>
                <Text style={styles.itemAmount}>{formatCurrency(item.amount)}</Text>
                <Text style={styles.detail}>Vencimento: {item.dueDate}</Text>
                {item.description ? <Text style={styles.detail}>{item.description}</Text> : null}
                <Text selectable style={styles.lineSmall}>{item.digitableLine}</Text>
                <View style={styles.actions}>
                  {/* PDF disponível sempre (pago ou cancelado sai com marca d'água) */}
                  <Pressable onPress={() => shareBoletoPdf(item.digitableLine)} style={styles.linkButton}>
                    <Text style={styles.linkTextMain}>PDF</Text>
                  </Pressable>
                  {item.status === "PENDENTE" && (
                    <>
                      <Pressable onPress={() => shareBoleto(item)} style={styles.linkButton}>
                        <Text style={styles.linkTextMain}>Compartilhar código</Text>
                      </Pressable>
                      <Pressable onPress={() => cancel(item)} style={styles.linkButton}>
                        <Text style={styles.linkText}>Cancelar</Text>
                      </Pressable>
                    </>
                  )}
                </View>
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

  // Quadro do boleto recém-gerado.
  card: {
    backgroundColor: theme.colors.cream,
    borderRadius: theme.radius.medium,
    padding: theme.spacing.md,
    marginTop: theme.spacing.md,
  },

  cardTitle: {
    color: theme.colors.espresso,
    fontSize: 15,
    fontWeight: "700",
  },

  cardLabel: {
    color: theme.colors.espresso,
    fontSize: 12,
    opacity: 0.7,
    marginTop: theme.spacing.md,
  },

  // Linha digitável em letra de máquina, fácil de conferir número a número.
  line: {
    color: theme.colors.burgundy,
    fontFamily: "monospace",
    fontSize: 15,
    fontWeight: "700",
    marginVertical: theme.spacing.sm,
  },

  lineSmall: {
    color: theme.colors.espresso,
    fontFamily: "monospace",
    fontSize: 12,
    marginTop: theme.spacing.sm,
  },

  amount: {
    color: theme.colors.burgundy,
    fontSize: 24,
    fontWeight: "700",
    marginTop: theme.spacing.xs,
  },

  detail: {
    color: theme.colors.espresso,
    fontSize: 13,
    marginTop: theme.spacing.xs,
  },

  badge: {
    fontSize: 12,
    fontWeight: "700",
    borderWidth: 1,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
  },

  empty: {
    color: theme.colors.espresso,
    fontSize: 14,
  },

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

  actions: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: theme.spacing.sm,
  },

  linkButton: {
    paddingVertical: theme.spacing.sm,
  },

  // Espaço entre os dois botões do boleto recém-gerado.
  gap: {
    height: theme.spacing.sm,
  },

  linkTextMain: {
    color: theme.colors.burgundy,
    fontWeight: "700",
    textDecorationLine: "underline",
  },

  linkText: {
    color: theme.colors.wine,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
});
