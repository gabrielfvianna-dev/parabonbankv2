// Tela "Lembretes" (abre pela setinha do bloco "Próximos 7 dias" na tela inicial).
//
// No modelo do Nubank, no visual do Parabon:
//   - Janela: 3, 7, 15 ou 30 dias (fica salva).
//   - Total a pagar no período e a lista em ordem de data: boletos no seu nome, parcelas de empréstimo
//     (com aviso de débito automático), mensalidades de seguro, fatura do cartão e lembretes seus.
//     Tocar abre o lugar certo para pagar (Pagar, Fatura, Seguro) ou, no lembrete seu, "Já paguei"/"Apagar".
//   - "Novo lembrete": nome, valor (opcional), data e se repete todo mês. O nome vai cifrado para o banco.
//   - "O que aparece aqui": liga e desliga cada tipo e se mostra o que já venceu.

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import Button from "../components/Button";
import Icon from "../components/Icon";
import Input from "../components/Input";
import { Sheet } from "../components/cartoes";
import { formatCurrency, formatDateInput, moneyToApi, onlyMoney } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

// Ícone e nome de cada tipo de lembrete.
const KINDS = {
  BOLETO: { icon: "barcode-outline", name: "Boleto" },
  LOAN_INSTALLMENT: { icon: "cash-outline", name: "Parcela de empréstimo" },
  INSURANCE: { icon: "shield-checkmark-outline", name: "Seguro" },
  INVOICE: { icon: "card-outline", name: "Fatura do cartão" },
  PERSONAL: { icon: "notifications-outline", name: "Lembrete seu" },
};

const SETTINGS = [
  { key: "includeBoletos", label: "Boletos e parcelas de empréstimo" },
  { key: "includeInvoice", label: "Fatura do cartão" },
  { key: "includeInsurance", label: "Mensalidades de seguro" },
  { key: "includePersonal", label: "Lembretes que eu criei" },
  { key: "showOverdue", label: "Mostrar o que já venceu" },
];

const whenText = (r) =>
  r.overdue ? `Venceu em ${r.date}` : r.daysLeft === 0 ? "Vence hoje" : r.daysLeft === 1 ? "Vence amanhã" : `Vence em ${r.date} (${r.daysLeft} dias)`;

export default function Lembretes() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [personal, setPersonal] = useState(null); // lembrete pessoal aberto

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      setData(await apiRequest("/api/lembretes"));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Muda uma configuração e recarrega a lista.
  async function saveSetting(change) {
    try {
      await apiRequest("/api/lembretes/config", { method: "POST", body: JSON.stringify(change) });
      await load();
    } catch (e) {
      Alert.alert("Lembretes", e.message);
    }
  }

  // Abre o lugar certo para pagar cada coisa.
  function open(r) {
    if (r.kind === "PERSONAL") return setPersonal(r);
    if (r.kind === "INVOICE") return router.push({ pathname: "/fatura", params: { reference: r.action.reference } });
    if (r.kind === "INSURANCE") return router.push({ pathname: "/seguro", params: { id: String(r.action.id) } });
    return router.push("/pagar");
  }

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>Lembretes</Text>
        <Text style={styles.subtitle}>Tudo o que vence nos próximos dias, num lugar só.</Text>

        {loading && !data ? (
          <ActivityIndicator size="large" color={theme.colors.burgundy} />
        ) : !data ? (
          <View style={styles.section}>
            <Text style={styles.error}>{error || "Não foi possível carregar os lembretes."}</Text>
            <Button title="Tentar novamente" variant="secondary" onPress={load} />
          </View>
        ) : (
          <>
            {/* Janela de dias */}
            <View style={styles.chips}>
              {data.settings.windowOptions.map((d) => (
                <Pressable
                  key={d}
                  onPress={() => saveSetting({ windowDays: d })}
                  style={[styles.chip, data.windowDays === d && styles.chipOn]}
                >
                  <Text style={[styles.chipText, data.windowDays === d && styles.chipTextOn]}>{d} dias</Text>
                </Pressable>
              ))}
            </View>

            {/* Total do período */}
            <View style={styles.hero}>
              <Text style={styles.heroLabel}>A pagar nos próximos {data.windowDays} dias</Text>
              <Text style={styles.heroValue}>{formatCurrency(data.total)}</Text>
              <Text style={styles.heroNote}>{data.items.length} lembrete(s)</Text>
            </View>

            {/* Lista */}
            <Text style={styles.groupTitle}>O que vem por aí</Text>
            {data.items.length === 0 ? (
              <View style={styles.section}>
                <Text style={styles.muted}>Nada para pagar neste período.</Text>
              </View>
            ) : (
              data.items.map((r, i) => {
                const kind = KINDS[r.kind] || KINDS.PERSONAL;
                return (
                  <Pressable
                    key={`${r.kind}${r.id || ""}${r.date}${i}`}
                    onPress={() => open(r)}
                    style={({ pressed }) => [styles.row, r.overdue && styles.rowLate, pressed && styles.pressed]}
                  >
                    <View style={styles.rowIcon}>
                      <Icon name={kind.icon} size={18} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle} numberOfLines={1}>{r.title}</Text>
                      <Text style={[styles.muted, r.overdue && styles.late]}>{whenText(r)}</Text>
                      <View style={styles.badges}>
                        <Text style={styles.badge}>{kind.name}</Text>
                        {r.automaticDebit && <Text style={styles.badge}>Débito automático</Text>}
                        {r.repeat === "MONTHLY" && <Text style={styles.badge}>Todo mês</Text>}
                        {r.suspended && <Text style={[styles.badge, styles.badgeLate]}>Cobertura suspensa</Text>}
                      </View>
                    </View>
                    {r.amount !== null && <Text style={styles.rowValue}>{formatCurrency(r.amount)}</Text>}
                    <Icon name="chevron-forward" size={16} />
                  </Pressable>
                );
              })
            )}

            <Button title="Novo lembrete" onPress={() => setCreating(true)} />

            {/* Configurações */}
            <Text style={[styles.groupTitle, { marginTop: theme.spacing.lg }]}>O que aparece aqui</Text>
            <View style={styles.section}>
              {SETTINGS.map((s, i) => (
                <View key={s.key} style={[styles.settingRow, i > 0 && styles.settingBorder]}>
                  <Text style={styles.settingText}>{s.label}</Text>
                  <Switch
                    value={data.settings[s.key]}
                    onValueChange={(on) => saveSetting({ [s.key]: on })}
                    trackColor={{ true: theme.colors.burgundy, false: theme.colors.roseDust }}
                    thumbColor={theme.colors.white}
                  />
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>

      <CreateModal
        visible={creating}
        onClose={() => setCreating(false)}
        onCreated={async () => {
          setCreating(false);
          await load();
        }}
      />
      <PersonalModal
        reminder={personal}
        onClose={() => setPersonal(null)}
        onDone={async (message) => {
          setPersonal(null);
          if (message) Alert.alert("Lembrete", message);
          await load();
        }}
      />
    </View>
  );
}

// Novo lembrete pessoal.
function CreateModal({ visible, onClose, onCreated }) {
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [monthly, setMonthly] = useState(false);
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);

  async function save() {
    try {
      setSending(true);
      setErrors({});
      await apiRequest("/api/lembretes", {
        method: "POST",
        body: JSON.stringify({ title, amount: amount ? moneyToApi(amount) : null, date, repeat: monthly ? "MONTHLY" : "ONCE" }),
      });
      setTitle("");
      setAmount("");
      setDate("");
      setMonthly(false);
      onCreated();
    } catch (e) {
      setErrors(e.errors || { general: e.message });
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title="Novo lembrete">
      <Input label="Nome (ex.: Aluguel)" value={title} onChangeText={setTitle} autoCapitalize="sentences" error={errors.title} maxLength={60} />
      <Input label="Valor (opcional)" value={amount} onChangeText={(t) => setAmount(onlyMoney(t))} keyboardType="decimal-pad" error={errors.amount} />
      <Input label="Data (DD-MM-AAAA)" value={date} onChangeText={(t) => setDate(formatDateInput(t))} keyboardType="number-pad" error={errors.date} maxLength={10} />
      <View style={styles.settingRow}>
        <Text style={styles.settingText}>Repetir todo mês</Text>
        <Switch
          value={monthly}
          onValueChange={setMonthly}
          trackColor={{ true: theme.colors.burgundy, false: theme.colors.roseDust }}
          thumbColor={theme.colors.white}
        />
      </View>
      {errors.general ? <Text style={styles.error}>{errors.general}</Text> : null}
      <Button title="Criar lembrete" onPress={save} loading={sending} />
    </Sheet>
  );
}

// Lembrete pessoal aberto: "Já paguei" ou "Apagar".
function PersonalModal({ reminder, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  if (!reminder) return null;

  async function act(path) {
    try {
      setBusy(true);
      const r = await apiRequest(`/api/lembretes/${reminder.id}/${path}`, { method: "POST", body: "{}" });
      onDone(r.message);
    } catch (e) {
      Alert.alert("Lembrete", e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={Boolean(reminder)} onClose={onClose} title={reminder.title}>
      <Text style={styles.muted}>{whenText(reminder)}</Text>
      {reminder.amount !== null && <Text style={styles.sheetValue}>{formatCurrency(reminder.amount)}</Text>}
      <View style={{ height: theme.spacing.md }} />
      <Button title={reminder.repeat === "MONTHLY" ? "Já paguei este mês" : "Já paguei"} onPress={() => act("concluir")} loading={busy} />
      <View style={{ height: theme.spacing.sm }} />
      <Button title="Apagar lembrete" variant="secondary" onPress={() => act("apagar")} />
    </Sheet>
  );
}

// Mesmos tamanhos e cores das outras telas do app.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large, marginBottom: theme.spacing.md },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: theme.spacing.sm, opacity: 0.7 },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginTop: 2 },
  late: { color: theme.colors.wine, opacity: 1, fontWeight: "700" },
  error: { color: theme.colors.wine, fontSize: 13, marginVertical: 6 },
  pressed: { opacity: 0.7 },

  chips: { flexDirection: "row", gap: theme.spacing.sm, marginBottom: theme.spacing.md },
  chip: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: theme.radius.pill, backgroundColor: theme.colors.white },
  chipOn: { backgroundColor: theme.colors.burgundy },
  chipText: { color: theme.colors.burgundy, fontWeight: "700" },
  chipTextOn: { color: theme.colors.white },

  hero: { backgroundColor: theme.colors.burgundy, borderRadius: 20, padding: theme.spacing.lg, marginBottom: theme.spacing.lg },
  heroLabel: { color: theme.colors.roseDust, fontSize: 13 },
  heroValue: { color: theme.colors.white, fontSize: 30, fontWeight: "700", marginVertical: 4 },
  heroNote: { color: theme.colors.cream, fontSize: 12 },

  row: {
    flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.sm,
  },
  rowLate: { borderWidth: 1, borderColor: theme.colors.wine },
  rowIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: theme.colors.cream, alignItems: "center", justifyContent: "center" },
  rowTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  rowValue: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4 },
  badge: {
    color: theme.colors.burgundy, fontSize: 10, fontWeight: "700", backgroundColor: theme.colors.cream,
    paddingHorizontal: 8, paddingVertical: 2, borderRadius: theme.radius.pill, overflow: "hidden",
  },
  badgeLate: { color: theme.colors.white, backgroundColor: theme.colors.wine },

  settingRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 10, gap: 12 },
  settingBorder: { borderTopWidth: 1, borderTopColor: theme.colors.cream },
  settingText: { color: theme.colors.espresso, fontSize: 14, flex: 1 },
  sheetValue: { color: theme.colors.burgundy, fontSize: 24, fontWeight: "700", marginTop: 8 },
});
