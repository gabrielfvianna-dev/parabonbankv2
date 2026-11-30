// Tela de uma empresa vista pelo dono (SOMENTE LEITURA).
//
// O que o dono vê: nome e CNPJ, saldo, "Para usar / Usado" do mês (gastos por categoria comparados
// com o mês anterior), fatura do cartão da empresa e as últimas movimentações por dia.
// Relatórios: extrato completo (com todos os filtros), PDF oficial do mês (com código de autenticação)
// e planilha (dentro do extrato). Nenhum botão faz operação: o servidor nem tem rota para isso aqui.
// "Sair da empresa" encerra o acesso (com a senha).

import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import Icon from "../components/Icon";
import { TransactionRow, TransactionSheet } from "../components/Movimentacao";
import { PasswordModal } from "../components/cartoes";
import { STATEMENT_CATEGORIES, formatCurrency, toApiDate } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";
import { shareStatementPdf } from "../utils/boletoPdf";

export default function Empresa() {
  const router = useRouter();
  const { id, linkId } = useLocalSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("USED");
  const [item, setItem] = useState(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [passwordAsk, setPasswordAsk] = useState(null);

  const load = useCallback(async () => {
    try {
      setError("");
      setData(await apiRequest(`/api/empresas/${id}/resumo`));
    } catch (e) {
      setError(e.message);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Relatório do mês atual em PDF (do dia 1 até hoje).
  async function monthReport() {
    const hoje = new Date();
    setPdfBusy(true);
    await shareStatementPdf({ from: toApiDate(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), to: toApiDate(hoje) }, id);
    setPdfBusy(false);
  }

  function leave() {
    setPasswordAsk({
      title: "Sair da empresa",
      action: async (pwd) => {
        const r = await apiRequest(`/api/empresas/vinculos/${linkId}/encerrar`, { method: "POST", body: JSON.stringify({ password: pwd }) });
        Alert.alert("Empresas", r.message);
        router.back();
      },
    });
  }

  const toUse = data?.month.toUse;
  const used = data?.month.used;
  const maxCat = used ? Math.max(1, ...used.byCategory.map((c) => c.out)) : 1;

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>

        {!data ? (
          error ? (
            <View style={styles.section}>
              <Text style={styles.error}>{error}</Text>
              <Button title="Tentar novamente" variant="secondary" onPress={load} />
            </View>
          ) : (
            <ActivityIndicator size="large" color={theme.colors.burgundy} />
          )
        ) : (
          <>
            <Text style={styles.title}>{data.company.name}</Text>
            <Text style={styles.subtitle}>CNPJ {data.company.cnpj} · Ag. {data.recent.account.agency} · Conta {data.recent.account.number}</Text>
            <View style={styles.readOnly}>
              <Icon name="eye-outline" size={16} color={theme.colors.burgundy} />
              <Text style={styles.readOnlyText}>Somente leitura: você vê e tira relatórios, sem fazer operações.</Text>
            </View>

            {/* Saldo */}
            <View style={styles.hero}>
              <Text style={styles.heroLabel}>Saldo da empresa</Text>
              <Text style={styles.heroValue}>{formatCurrency(toUse.balance)}</Text>
            </View>

            {/* Usado / Para usar */}
            <View style={styles.tabs}>
              {[{ k: "USED", t: "Usado no mês" }, { k: "TO_USE", t: "Para usar" }].map((x) => (
                <Pressable key={x.k} onPress={() => setTab(x.k)} style={[styles.tab, tab === x.k && styles.tabOn]}>
                  <Text style={[styles.tabText, tab === x.k && styles.tabTextOn]}>{x.t}</Text>
                </Pressable>
              ))}
            </View>
            {tab === "TO_USE" ? (
              <View style={styles.section}>
                <Line label="Saldo em conta" value={formatCurrency(toUse.balance)} />
                <Line label="Limite da conta" value={formatCurrency(toUse.overdraft)} />
                {toUse.card && <Line label="Limite disponível do cartão" value={formatCurrency(toUse.card.available)} />}
                <Line label="Total para usar" value={formatCurrency(toUse.total)} strong />
              </View>
            ) : (
              <View style={styles.section}>
                <Text style={styles.muted}>Saiu da conta</Text>
                <Text style={styles.usedValue}>{formatCurrency(used.out)}</Text>
                <Text style={styles.muted}>Entrou {formatCurrency(used.in)} · mês anterior saiu {formatCurrency(used.previousOut)}</Text>
                {used.byCategory.filter((c) => c.out > 0).map((c) => (
                  <View key={c.category} style={styles.catRow}>
                    <Icon name={(STATEMENT_CATEGORIES[c.category] || STATEMENT_CATEGORIES.OUTROS).icon} size={16} />
                    <View style={{ flex: 1 }}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.catName}>{c.name}</Text>
                        <Text style={styles.catName}>{formatCurrency(c.out)}</Text>
                      </View>
                      <View style={styles.track}>
                        <View style={[styles.fill, { width: `${(c.out / maxCat) * 100}%` }]} />
                      </View>
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* Fatura do cartão da empresa */}
            {data.invoice && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Fatura do cartão da empresa</Text>
                <Line label={`Fatura ${(data.invoice.toPay || data.invoice.current).monthName}`} value={formatCurrency((data.invoice.toPay || data.invoice.current).total)} />
                <Line label="Vence em" value={(data.invoice.toPay || data.invoice.current).dueDate} />
                <Line label="Próximas faturas" value={formatCurrency(data.invoice.upcomingTotal)} />
                <Line label="Limite disponível" value={formatCurrency(data.invoice.limit.available)} />
              </View>
            )}

            {/* Relatórios */}
            <Text style={styles.groupTitle}>Relatórios</Text>
            <View style={styles.actions}>
              <ActionButton icon="document-text-outline" label="Extrato completo"
                onPress={() => router.push({ pathname: "/extrato", params: { company: String(id), companyName: data.company.name } })} />
              <ActionButton icon="download-outline" label="PDF do mês" loading={pdfBusy} onPress={monthReport} />
            </View>

            {/* Últimas movimentações */}
            <Text style={styles.groupTitle}>Movimentações (últimos 30 dias)</Text>
            {data.recent.days.length === 0 ? (
              <View style={styles.section}><Text style={styles.muted}>Nenhuma movimentação nos últimos 30 dias.</Text></View>
            ) : (
              data.recent.days.map((d) => (
                <View key={d.day} style={styles.section}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.catName}>{d.date}</Text>
                    <Text style={styles.muted}>Saldo do dia {formatCurrency(d.endBalance)}</Text>
                  </View>
                  {d.items.map((it) => <TransactionRow key={it.id} item={it} onPress={setItem} />)}
                </View>
              ))
            )}

            <Pressable onPress={leave} style={styles.leave}>
              <Icon name="exit-outline" size={16} color={theme.colors.wine} />
              <Text style={styles.leaveText}>Sair da empresa</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
      <TransactionSheet item={item} onClose={() => setItem(null)} readOnly />
      <PasswordModal ask={passwordAsk} onClose={() => setPasswordAsk(null)} />
    </View>
  );
}

function Line({ label, value, strong }) {
  return (
    <View style={styles.line}>
      <Text style={[styles.lineLabel, strong && styles.strong]}>{label}</Text>
      <Text style={[styles.lineValue, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

function ActionButton({ icon, label, onPress, loading }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={loading} style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <View style={styles.actionCircle}>
        {loading ? <ActivityIndicator color={theme.colors.burgundy} /> : <Icon name={icon} size={22} />}
      </View>
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  );
}

// Mesmos tamanhos e cores das outras telas do app.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 28, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 13, marginTop: 6 },
  readOnly: {
    flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: theme.colors.white,
    borderRadius: theme.radius.pill, paddingVertical: 6, paddingHorizontal: 12, marginVertical: theme.spacing.md, alignSelf: "flex-start",
  },
  readOnlyText: { color: theme.colors.burgundy, fontSize: 12, fontWeight: "700" },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large, marginBottom: theme.spacing.md },
  sectionTitle: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700", marginBottom: 6 },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: theme.spacing.sm, opacity: 0.7 },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginTop: 2 },
  error: { color: theme.colors.wine, fontSize: 13, marginBottom: theme.spacing.sm },
  pressed: { opacity: 0.7 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  hero: { backgroundColor: theme.colors.espresso, borderRadius: 20, padding: theme.spacing.lg, marginBottom: theme.spacing.md },
  heroLabel: { color: theme.colors.roseDust, fontSize: 13 },
  heroValue: { color: theme.colors.white, fontSize: 30, fontWeight: "700", marginTop: 4 },
  tabs: { flexDirection: "row", backgroundColor: theme.colors.white, borderRadius: theme.radius.pill, padding: 4, marginBottom: theme.spacing.md },
  tab: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: theme.radius.pill },
  tabOn: { backgroundColor: theme.colors.burgundy },
  tabText: { color: theme.colors.burgundy, fontWeight: "700" },
  tabTextOn: { color: theme.colors.white },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, gap: 12 },
  lineLabel: { color: theme.colors.espresso, fontSize: 14, flexShrink: 1 },
  lineValue: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  strong: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 15 },
  usedValue: { color: theme.colors.wine, fontSize: 26, fontWeight: "700", marginVertical: 2 },
  catRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 10 },
  catName: { color: theme.colors.espresso, fontSize: 13, fontWeight: "700" },
  track: { height: 6, borderRadius: 3, backgroundColor: theme.colors.cream, overflow: "hidden", marginTop: 4 },
  fill: { height: 6, borderRadius: 3, backgroundColor: theme.colors.wine },
  actions: { flexDirection: "row", justifyContent: "space-around", marginBottom: theme.spacing.md },
  action: { alignItems: "center", width: 110 },
  actionCircle: { width: 54, height: 54, borderRadius: 27, backgroundColor: theme.colors.white, alignItems: "center", justifyContent: "center", marginBottom: 6 },
  actionLabel: { color: theme.colors.espresso, fontSize: 12, fontWeight: "500", textAlign: "center" },
  leave: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: theme.spacing.md },
  leaveText: { color: theme.colors.wine, fontWeight: "700" },
});
